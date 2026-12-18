// @ts-check
// [模块职责] 块 B 算力 js/50-compute.js 的单测；载入 00-core、10-time、50-compute，dss.build 用替身（final/interfaces.md §17）。
// [公开接口] 无（node --test 直接运行）；行为测试的 test 名＝tmp/plan/acceptance/B.feature 的 Scenario 标题；
//   另有一个不在 B.feature 里的行为测试「读算力存档时不合用的值按 0 读且不抛」（独立审查 F3，协调者派工备注 7）；
//   另有两个读源码的结构测试：邻接表「算力模块同一语义只走一条路径」与依赖检查「50-compute.js 只依赖核心、自身模块与建筑的三个读入口」。
// [覆盖与扩展点] 算力行为变了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）。
//   给 js/50-compute.js 加新路径（新函数读写两根条、读建筑、发事件）时，先在下面的 PATHS 表里加一行或加一个入口名，否则邻接表测试判红。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, ROOT } = require('./_harness.js');

/**
 * 读 js/<name>.js 的代码行：整行注释（// 与 JSDoc）换成空行，行号不变。
 * @param {string} name 文件名去 .js
 * @returns {string[]}
 */
function codeLines(name) {
  const text = fs.readFileSync(path.join(ROOT, 'js', name + '.js'), 'utf8');
  return text.split('\n').map((line) => (/^\s*(\/\/|\/\*\*|\*)/.test(line) ? '' : line));
}

/**
 * 第 i 行属于哪个公开函数：往上找最近的顶格语句开头，是 dss.<模块>.<名> = function 就取 <名>，否则算 '(顶层)'。
 * @param {string[]} lines codeLines 的结果
 * @param {number} i 行下标
 * @returns {string}
 */
function ownerOf(lines, i) {
  let j = i;
  while (j > 0 && !/^[^\s}]/.test(lines[j])) {
    j -= 1;
  }
  const m = /^dss\.\w+\.(\w+) = function/.exec(lines[j]);
  return m ? m[1] : '(顶层)';
}

/**
 * 邻接表：[语义, 这个语义在源码里的写法, 允许出现这种写法的函数（即入口）]。
 * @type {Array<[string, RegExp, string[]]>}
 */
const PATHS = [
  ['零状态与存档读入：整个换掉 state', /dss\.compute\.state\s*=(?!=)/, ['loadState']],
  ['载入期初值与存档读入都经 loadState', /dss\.compute\.loadState\(/, ['(顶层)']],
  ['读两根条', /dss\.compute\.state\.(spent|planned)\b(?!\s*\+?=(?!=))/, ['planned', 'spent']],
  ['写本月已花：当场花或月结转入', /dss\.compute\.state\.spent\s*\+?=(?!=)/, ['settle', 'spend']],
  ['写下月已预支：预支或月结归 0', /dss\.compute\.state\.planned\s*\+?=(?!=)/, ['plan', 'settle']],
  ['读在工作的建筑', /dss\.build\./, ['sum']],
  ['基础消耗只进每月可用', /dss\.compute\.base\(\)/, ['available']],
  ['容量只进每月可用与挪用上限', /dss\.compute\.capacity\(\)/, ['available', 'spend']],
  ['数量与用途的参数校验', /throw new /, ['checkCost']],
  ['发 computespend 事件', /emit\('computespend'/, ['spend']],
  ['发 computeplan 事件', /emit\('computeplan'/, ['plan']],
  ['发 overdraft 事件', /emit\('overdraft'/, ['settle']],
  ['月结只由 month 钩子调', /dss\.compute\.settle\(/, ['(顶层)']],
];

/**
 * 断言 fn 抛出指定名字的错误，且消息以 [dss.compute] 加出错的函数名开头（§1 第 6 条消息前缀；§6 spend/plan 的参数校验；vm 上下文里的错误类与本上下文不同，按 name 判）。
 * @param {() => any} fn
 * @param {string} name 'RangeError' 或 'TypeError'
 * @param {string} who 消息里报的函数名：'spend' 或 'plan'
 */
function throwsNamed(fn, name, who) {
  assert.throws(fn, (err) => {
    assert.equal(err.name, name);
    assert.ok(String(err.message).startsWith('[dss.compute] ' + who + ' '), String(err.message));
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
 * 载入被测模块（00-core、10-time、50-compute）并按 rows 装 dss.build 替身。
 * @param {Parameters<typeof stubBuild>[1]} rows
 */
function setupRows(rows) {
  const env = load(['00-core', '10-time', '50-compute']);
  const stub = stubBuild(env.dss, rows);
  return {
    dss: env.dss,
    logs: env.logs,
    stub,
  };
}

/**
 * 载入并装一份「容量 capacity、基础消耗 base」的替身：一座计算阵列加一座耗算力的建筑。
 * @param {number} capacity
 * @param {number} base
 */
function setup(capacity, base) {
  return setupRows([
    { type: 'array', working: true, fields: { compute: capacity } },
    { type: 'eater', working: true, fields: { load: base } },
  ]);
}

test('算力容量与基础消耗只汇总在工作的建筑', () => {
  const { dss, logs, stub } = setupRows([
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
  throwsNamed(() => dss.compute.spend(0, 'x'), 'RangeError', 'spend');
  throwsNamed(() => dss.compute.spend(-1, 'x'), 'RangeError', 'spend');
  throwsNamed(() => dss.compute.spend(Infinity, 'x'), 'RangeError', 'spend');
  // 数量只收正有限数，非数也抛 RangeError 而不是当成够花或 0（§6 @param n；§1 第 6 条）
  throwsNamed(() => dss.compute.spend('1', 'x'), 'RangeError', 'spend');
  throwsNamed(() => dss.compute.spend(1), 'TypeError', 'spend');
  // 数量与用途都错时先报数量（§6 参数表先 n 后 reason）
  throwsNamed(() => dss.compute.spend(0), 'RangeError', 'spend');
  assert.equal(dss.compute.spent(), 10);

  // computespend 事件里的剩余是扣完之后的量（不恰好是 0 的情形；§6/§15 computespend 的 tokens、overdraft）
  const part = setup(10, 3);
  const partGot = record(part.dss, ['computespend']);
  assert.equal(part.dss.compute.spend(3, 'build'), true);
  assert.deepEqual(partGot, [['computespend', { n: 3, reason: 'build', tokens: 4, overdraft: 0 }]]);

  // 容量读不出数（建筑字段配错，汇总成 NaN）时拒绝，不得当成「够花」放行（§6：spent + n <= capacity() 时才扣）
  const broken = setup(NaN, 3);
  const none = record(broken.dss, ['computespend']);
  assert.equal(broken.dss.compute.spend(1, 'build'), false);
  assert.equal(broken.dss.compute.spent(), 0);
  assert.equal(none.length, 0);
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
  // computeplan 事件里的 planned 是记下之后的累计量，不是这一笔（§6/§15 computeplan）
  assert.deepEqual(got[1], ['computeplan', { n: 2, reason: 'job', planned: 7, available: 7 }]);
  assert.equal(dss.compute.plan(1, 'job'), false);
  assert.equal(dss.compute.spend(5, 'build'), true);
  assert.equal(dss.compute.spent(), 7);
  assert.equal(dss.compute.planned(), 7);
  throwsNamed(() => dss.compute.plan(0, 'x'), 'RangeError', 'plan');
  throwsNamed(() => dss.compute.plan(-1, 'x'), 'RangeError', 'plan');
  throwsNamed(() => dss.compute.plan(1), 'TypeError', 'plan');
  assert.equal(dss.compute.planned(), 7);

  const zero = setup(3, 3);
  assert.equal(zero.dss.compute.plan(1, 'job'), false);
  assert.equal(zero.dss.compute.planned(), 0);
  // 基础消耗超过容量时下月可用按 0 算，不是负数
  zero.stub.rows[1].fields.load = 9;
  assert.equal(zero.dss.compute.plan(1, 'job'), false);
  assert.deepEqual(stub.badFieldReads, []);

  // 下月可用读不出数（建筑字段配错，汇总成 NaN）时拒绝，不得当成「够用」放行（§6：planned + n <= 下月可用 时才记）
  const broken = setup(NaN, 3);
  const none = record(broken.dss, ['computeplan']);
  assert.equal(broken.dss.compute.plan(1, 'job'), false);
  assert.equal(broken.dss.compute.planned(), 0);
  assert.equal(none.length, 0);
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

  // 月结做不成（建筑模块没载入，读不到容量）时不得装作结过：钩子不吞错，由 emit 记一条错误（§1 第 6 条第三档），两根条原样不动；保留判断「未载 D 时 capacity/base 抛 TypeError」经独立审查接受（review-b §6 第 4 条）
  const lone = load(['00-core', '10-time', '50-compute']);
  lone.dss.save.get('compute').load({ spent: 1, planned: 2 });
  lone.dss.emit('month', { day: 30, year: 2401, month: 2 });
  assert.equal(lone.logs.error.length, 1);
  assert.deepEqual(plain(lone.dss.save.get('compute').save()), { spent: 1, planned: 2 });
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
  // 合用的存档（含缺键、两根条为 0）读入不告警
  provider.load({ spent: 0, planned: 0 });
  provider.load({});
  assert.equal(b.logs.warn.length, 0);
});

// 防的真实失败：独立审查 F3（compute 读档把负数、字符串原样收下：spent 为 -5 时凭空多出 5 点算力，spent 为 '5' 时 spend 变成字符串拼接；
// 协调者派工备注 7：畸形存档设防并 warnOnce，不抛）。
test('读算力存档时不合用的值按 0 读且不抛', () => {
  for (const bad of [-5, '5', NaN, Infinity, null, true]) {
    const { dss, logs } = setup(10, 3);
    const provider = dss.save.get('compute');
    provider.load({ spent: bad, planned: 2 });
    assert.deepEqual(plain(provider.save()), { spent: 0, planned: 2 }, String(bad));
    assert.equal(dss.compute.tokens(), 7, String(bad));
    assert.deepEqual(Object.keys(dss.warnedKeys), ['compute:load:spent'], String(bad));
    provider.load({ spent: 3, planned: bad });
    assert.deepEqual(plain(provider.save()), { spent: 3, planned: 0 }, String(bad));
    assert.deepEqual(Object.keys(dss.warnedKeys).sort(), ['compute:load:planned', 'compute:load:spent'], String(bad));
    // 同一个键只告警一次，消息带模块前缀
    provider.load({ spent: bad, planned: bad });
    assert.equal(logs.warn.length, 2, String(bad));
    assert.ok(logs.warn.every((w) => String(w[0]).startsWith('[dss.compute] ')), String(logs.warn[0][0]));
    // 读完照常能花
    assert.equal(dss.compute.spend(10, 'build'), true, String(bad));
    assert.equal(dss.compute.spent(), 10, String(bad));
  }
  // 整份 compute 不是对象：按新开局读，告警一次
  for (const data of [null, 7, 'x']) {
    const { dss, logs } = setup(10, 3);
    const provider = dss.save.get('compute');
    provider.load({ spent: 4, planned: 6 });
    provider.load(data);
    assert.deepEqual(plain(provider.save()), { spent: 0, planned: 0 }, String(data));
    assert.deepEqual(Object.keys(dss.warnedKeys), ['compute:load'], String(data));
    assert.equal(logs.warn.length, 1, String(data));
  }
});

test('算力模块同一语义只走一条路径', () => {
  const lines = codeLines('50-compute');
  for (const [what, pattern, owners] of PATHS) {
    /** @type {Set<string>} */
    const found = new Set();
    lines.forEach((line, i) => {
      if (pattern.test(line)) {
        found.add(ownerOf(lines, i));
      }
    });
    assert.deepEqual(Array.from(found).sort(), owners.slice().sort(), what);
  }
});

test('50-compute.js 只依赖核心、自身模块与建筑的三个读入口', () => {
  /** @type {Set<string>} */
  const used = new Set();
  /** @type {Set<string>} */
  const usedBuild = new Set();
  for (const line of codeLines('50-compute')) {
    for (const m of line.matchAll(/\bdss\.(\w+)/g)) {
      used.add(m[1]);
    }
    for (const m of line.matchAll(/\bdss\.build\.(\w+)/g)) {
      usedBuild.add(m[1]);
    }
  }
  assert.deepEqual(Array.from(used).sort(), ['build', 'compute', 'emit', 'on', 'save', 'warnOnce']);
  assert.deepEqual(Array.from(usedBuild).sort(), ['field', 'isWorking', 'list']);
});
