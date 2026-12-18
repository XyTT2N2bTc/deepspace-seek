// @ts-check
// [模块职责] 块 B 算力 js/50-compute.js 的单测；载入 00-core、10-time、50-compute，dss.build 用替身（final/interfaces.md §17）。
// [公开接口] 无（node --test 直接运行）；test 名＝tmp/plan/acceptance/B.feature 的 Scenario 标题。
// [覆盖与扩展点] 算力行为变了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

/**
 * 断言 fn 抛出指定名字的错误且消息带 [dss.compute] 前缀（vm 上下文里的错误类与本上下文不同，按 name 判）。
 * @param {() => any} fn
 * @param {string} name 'RangeError' 或 'TypeError'
 */
function throwsNamed(fn, name) {
  assert.throws(fn, (err) => {
    assert.equal(err.name, name);
    assert.ok(String(err.message).startsWith('[dss.compute] '), String(err.message));
    return true;
  });
}

/**
 * 记录若干事件，返回 [事件名, payload] 列表（按收到顺序）。
 * @param {any} dss
 * @param {string[]} names
 * @returns {Array<[string, any]>}
 */
function record(dss, names) {
  /** @type {Array<[string, any]>} */
  const got = [];
  for (const name of names) {
    dss.on(name, (p) => {
      got.push([name, plain(p)]);
    });
  }
  return got;
}

/**
 * 给 dss.build 装替身：list/isWorking/field 按 rows 这张表答；表可在测试中途改（模拟建筑停工）。
 * 每座建筑的 def 是一读就抛的陷阱；对停工建筑的类型调 field 会记进 badFieldReads。
 * @param {any} dss
 * @param {Array<{ type: string, working: boolean, fields: Record<string, number> }>} rows
 * @returns {{ rows: typeof rows, badFieldReads: string[] }}
 */
function stubBuild(dss, rows) {
  const state = {
    rows,
    /** @type {string[]} */
    badFieldReads: [],
  };
  dss.build = {
    list: () => state.rows.map((r, i) => {
      const it = {
        block: 'b',
        x: i,
        y: 0,
        type: r.type,
        obj: {},
      };
      Object.defineProperty(it, 'def', {
        enumerable: true,
        get() {
          throw new Error('不得读 list 返回的 def 字段');
        },
      });
      return it;
    }),
    isWorking: (addr) => {
      assert.equal(addr.block, 'b');
      assert.equal(addr.y, 0);
      return state.rows[addr.x].working;
    },
    field: (type, key) => {
      const r = state.rows.find((x) => x.type === type);
      if (!r || !r.working) {
        state.badFieldReads.push(type + '.' + key);
        return 0;
      }
      return Object.prototype.hasOwnProperty.call(r.fields, key) ? r.fields[key] : 0;
    },
  };
  return state;
}

/**
 * 载入并装一份「容量 capacity、基础消耗 base」的替身：一座计算阵列加一座耗算力的建筑。
 * @param {number} capacity
 * @param {number} base
 */
function setup(capacity, base) {
  const env = load(['00-core', '10-time', '50-compute']);
  const stub = stubBuild(env.dss, [
    { type: 'array', working: true, fields: { compute: capacity } },
    { type: 'eater', working: true, fields: { load: base } },
  ]);
  return {
    dss: env.dss,
    logs: env.logs,
    stub,
  };
}

test('算力容量与基础消耗只汇总在工作的建筑', () => {
  const { dss, logs } = load(['00-core', '10-time', '50-compute']);
  const stub = stubBuild(dss, [
    { type: 'array', working: true, fields: { compute: 10 } },
    { type: 'old_array', working: false, fields: { compute: 5 } },
    { type: 'eater', working: true, fields: { load: 3 } },
  ]);
  assert.equal(dss.compute.capacity(), 10);
  assert.equal(dss.compute.base(), 3);
  assert.equal(dss.compute.tokens(), 7);
  assert.equal(dss.compute.overdraft(), 0);
  assert.equal(dss.compute.spent(), 0);
  assert.equal(dss.compute.planned(), 0);
  assert.deepEqual(stub.badFieldReads, []);
  assert.equal(logs.error.length, 0);
  // 停工的修好后计入；基础消耗超过容量时剩余算力不为负
  stub.rows[1].working = true;
  assert.equal(dss.compute.capacity(), 15);
  stub.rows[2].fields.load = 99;
  assert.equal(dss.compute.tokens(), 0);
  assert.equal(dss.compute.overdraft(), 0);
});

test('花 token 不够时挪用基础消耗直到用尽', () => {
  const { dss } = setup(10, 3);
  const got = record(dss, ['computespend', 'computeplan']);
  assert.equal(dss.compute.spend(7, 'drone'), true);
  assert.equal(dss.compute.tokens(), 0);
  assert.equal(dss.compute.overdraft(), 0);
  assert.deepEqual(got[0], ['computespend', { n: 7, reason: 'drone', tokens: 0, overdraft: 0 }]);
  assert.equal(dss.compute.spend(2, 'drone'), true);
  assert.equal(dss.compute.overdraft(), 2);
  assert.deepEqual(got[1], ['computespend', { n: 2, reason: 'drone', tokens: 0, overdraft: 2 }]);
  assert.equal(dss.compute.spend(2, 'build'), false);
  assert.equal(dss.compute.spent(), 9);
  assert.equal(got.length, 2);
  // 恰好花到容量用尽可以
  assert.equal(dss.compute.spend(1, 'build'), true);
  assert.equal(dss.compute.spent(), 10);
  assert.equal(dss.compute.spend(1, 'build'), false);
  throwsNamed(() => dss.compute.spend(0, 'x'), 'RangeError');
  throwsNamed(() => dss.compute.spend(-1, 'x'), 'RangeError');
  throwsNamed(() => dss.compute.spend(Infinity, 'x'), 'RangeError');
  throwsNamed(() => dss.compute.spend(1), 'TypeError');
  assert.equal(dss.compute.spent(), 10);
});

test('预支下月算力且预支超过下月可用被拒', () => {
  const { dss, stub } = setup(10, 3);
  assert.equal(dss.compute.spend(2, 'build'), true);
  const got = record(dss, ['computespend', 'computeplan']);
  assert.equal(dss.compute.plan(5, 'job'), true);
  assert.equal(dss.compute.planned(), 5);
  assert.equal(dss.compute.spent(), 2);
  assert.equal(dss.compute.tokens(), 5);
  assert.deepEqual(got, [['computeplan', { n: 5, reason: 'job', planned: 5, available: 7 }]]);
  assert.equal(dss.compute.plan(3, 'job'), false);
  assert.equal(dss.compute.planned(), 5);
  assert.equal(got.length, 1);
  assert.equal(dss.compute.plan(2, 'job'), true);
  assert.equal(dss.compute.planned(), 7);
  assert.equal(dss.compute.plan(1, 'job'), false);
  assert.equal(dss.compute.spend(5, 'build'), true);
  assert.equal(dss.compute.spent(), 7);
  assert.equal(dss.compute.planned(), 7);
  throwsNamed(() => dss.compute.plan(0, 'x'), 'RangeError');
  throwsNamed(() => dss.compute.plan(-1, 'x'), 'RangeError');
  throwsNamed(() => dss.compute.plan(1), 'TypeError');
  assert.equal(dss.compute.planned(), 7);

  const zero = setup(3, 3);
  assert.equal(zero.dss.compute.plan(1, 'job'), false);
  assert.equal(zero.dss.compute.planned(), 0);
  // 基础消耗超过容量时下月可用按 0 算，不是负数
  zero.stub.rows[1].fields.load = 9;
  assert.equal(zero.dss.compute.plan(1, 'job'), false);
  assert.deepEqual(stub.badFieldReads, []);
});

test('月初先发透支事件再把预支转为本月已花', () => {
  const { dss, stub, logs } = setup(10, 3);
  assert.equal(dss.compute.spend(9, 'drone'), true);
  assert.equal(dss.compute.plan(4, 'job'), true);
  assert.equal(dss.compute.overdraft(), 2);
  /** @type {Array<{ payload: any, spent: number, planned: number }>} */
  const seen = [];
  dss.on('overdraft', (p) => {
    seen.push({
      payload: plain(p),
      spent: dss.compute.spent(),
      planned: dss.compute.planned(),
    });
  });
  dss.emit('month', { day: 30, year: 2401, month: 2 });
  assert.deepEqual(seen, [{ payload: { amount: 2, day: 30 }, spent: 9, planned: 4 }]);
  assert.equal(dss.compute.spent(), 4);
  assert.equal(dss.compute.planned(), 0);
  assert.equal(dss.compute.tokens(), 3);

  dss.emit('month', { day: 60, year: 2401, month: 3 });
  assert.equal(seen.length, 1);
  assert.equal(dss.compute.spent(), 0);
  assert.equal(dss.compute.planned(), 0);

  assert.equal(dss.compute.plan(7, 'job'), true);
  stub.rows[0].fields.compute = 5;
  dss.emit('month', { day: 90, year: 2401, month: 4 });
  assert.equal(seen.length, 1);
  assert.equal(dss.compute.spent(), 7);
  assert.equal(dss.compute.planned(), 0);
  assert.equal(dss.compute.overdraft(), 5);

  // 真实入口：时间推进到月初发的 month 也触发月结，透支事件的 day 取 month 事件的 day
  dss.time.day = 119;
  dss.time.advance(1);
  assert.deepEqual(seen[1], { payload: { amount: 5, day: 120 }, spent: 7, planned: 0 });
  assert.equal(dss.compute.spent(), 0);
  assert.equal(logs.error.length, 0);
});

test('算力存档存本月已花与下月已预支', () => {
  const a = setup(10, 3);
  assert.equal(a.dss.compute.spend(4, 'build'), true);
  assert.equal(a.dss.compute.plan(6, 'job'), true);
  const saved = plain(a.dss.save.get('compute').save());
  assert.deepEqual(saved, { spent: 4, planned: 6 });

  const b = setup(10, 3);
  const provider = b.dss.save.get('compute');
  provider.load({ spent: 4, planned: 6 });
  assert.equal(b.dss.compute.spent(), 4);
  assert.equal(b.dss.compute.planned(), 6);
  provider.load(undefined);
  assert.equal(b.dss.compute.spent(), 0);
  assert.equal(b.dss.compute.planned(), 0);
  provider.load({ spent: 4 });
  assert.equal(b.dss.compute.spent(), 4);
  assert.equal(b.dss.compute.planned(), 0);
  // 存档提供者按登记顺序读写：time 先于 compute
  const ids = plain(b.dss.save.ids());
  assert.ok(ids.indexOf('time') >= 0 && ids.indexOf('time') < ids.indexOf('compute'));
});
