// @ts-check
// [模块职责] 块 E（js/60-drone.js）的单测：任务表、两种无人机占用、点击机器作业、维护、升级与配方。
// [写法] 每个 test 名＝验收场景标题；只载入 00-core 与 60-drone，别块（place、build、item、wormhole、compute、time、grid）一律用下面 world() 里的替身。
// [覆盖与扩展点] 后人改了 E 的行为导致旧测试变红时，用 if (0) { 与 } 把旧 test 包起来，再在文件末尾追加新 test；不要改写旧行（0 删除）。
// 档位分组：describe('@P0' / '@P1' / '@P2')，可用 node --test --test-name-pattern="@P0" "tests/60-drone.test.js" 单跑一档。
// 文件末尾的 describe('@结构') 不对应验收场景：它按邻接表（ENTRIES）与允许的依赖边（EDGES）逐行查 js/60-drone.js 的源文本；
//   给 E 加了新路径或新依赖导致它变红时，改源码走已有入口，或同批改那两张表并说明出处。
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, plain, ROOT } = require('./_harness.js');

/** 本块发出的全部事件名（world() 统一记录）。 */
const EVENTS = [
  'taskstart',
  'taskdone',
  'taskblocked',
  'taskcancel',
  'jobcollect',
  'jobstart',
  'jobdone',
];

/** build 替身的零值表（照 final/interfaces.md §9.1 的 dss.build.zero；表里没有的键零值为 0）。 */
const ZERO = {
  cost: {},
  core: false,
  noRemove: false,
  upgrade: null,
  'upgrade.cost': {},
  'upgrade.to': null,
  yieldTag: '',
};

/** 替身容器的堆叠上限。 */
const STACK = 999;

/**
 * 断言 fn 抛出指定名字的错误且消息以 [dss. 开头（产品代码在 vm 的另一个 realm 里，不能用 instanceof）。
 * @param {() => any} fn
 * @param {string} name 'Error' | 'TypeError' | 'RangeError'
 */
function throwsName(fn, name) {
  assert.throws(fn, (e) => {
    assert.equal(e.name, name);
    assert.match(e.message, /^\[dss\./);
    return true;
  });
}

/**
 * 新建一个内存容器并放进物品。
 * @param {number} slots
 * @param {Record<string, number>} items
 */
function box(slots, items) {
  const c = {
    slots,
    items: new Array(slots).fill(null),
  };
  Object.keys(items).forEach((id, i) => {
    c.items[i] = {
      id,
      n: items[id],
    };
  });
  return c;
}

/**
 * 区块 b 里的一个地址。
 * @param {number} x
 * @param {number} y
 */
function addrAt(x, y) {
  return {
    block: 'b',
    x,
    y,
  };
}

/** 一种 1×1、会磨损、一天建成的普通机器的类型定义（测试里临时登记用）。 */
function unitType() {
  return {
    w: 1,
    h: 1,
    hp: 5,
    buildDays: 1,
  };
}

/**
 * 排一条不带 data 的任务。
 * @param {any} dss
 * @param {string} block
 * @param {string} kind
 * @param {number[]} at
 * @param {number} days
 * @returns {string} 任务 ID
 */
function addTask(dss, block, kind, at, days) {
  return dss.task.add(block, {
    kind,
    at,
    days,
  });
}

/**
 * 一单冶炼作业（4 ore → 2 metal）。
 * @param {number} start
 * @param {number} end
 */
function smeltJob(start, end) {
  return {
    start,
    end,
    in: {
      ore: 4,
    },
    out: {
      metal: 2,
    },
  };
}

/**
 * 期望的拒绝结果。
 * @param {string} reason
 * @param {object} [extra] 附带的键，如 { collected }
 */
function refused(reason, extra) {
  return {
    ok: false,
    reason,
    ...extra,
  };
}

/**
 * 载入 00-core 与 60-drone 并装上全部替身，摆好 E.feature 的 Background。
 * @returns {any} w：dss、logs、events、calls（各替身的调用记录）与改替身用的开关
 */
function world() {
  const { dss, logs } = load(['00-core', '60-drone']);
  /** @type {any} */
  const w = {
    dss,
    logs,
    /** @type {Array<[string, any]>} */
    events: [],
    calls: {
      finish: [],
      maintain: [],
      finishUpgrade: [],
      wear: [],
      buildDays: [],
      yieldOut: [],
      reveal: [],
      send: [],
      spend: [],
      plan: [],
      distance: [],
      take: [],
    },
    // 世界树：区块 id → 节点（只含动过的）
    tree: {},
    // 已登记的区块 id → 登记的缺省状态
    places: {
      b: 'open',
      c: 'open',
      h: 'hidden',
      x_untouched: 'hidden',
    },
    // 建筑定义表
    types: {
      core_t: {
        core: true,
        w: 3,
        h: 3,
        hp: 0,
        slots: 8,
      },
      smelter: {
        w: 2,
        h: 2,
        hp: 5,
        buildDays: 5,
        cost: {
          metal: 10,
        },
        upgrade: null,
      },
      kiln: {
        w: 1,
        h: 1,
        hp: 5,
        buildDays: 2,
        cost: {
          metal: 2,
        },
      },
      seg_t: {
        w: 3,
        h: 2,
        hp: 0,
        noRemove: true,
        upgrade: {
          cost: {
            metal: 2,
          },
          tokens: 500000,
          days: 90,
          to: null,
        },
      },
    },
    // 建筑表：{ block, x, y, obj }，类型在 obj.type
    builds: [],
    // 'b:12,1' → 距离系数
    factor: {},
    // 'b:6,1' → buildDays 的返回值
    days: {},
    // 'b:20,1' → yieldOut 的返回值（可为 null）
    yields: {},
    spendOk: true,
    planOk: true,
    sendResult: (opts) => ({
      ok: true,
      freight: 0,
    }),
  };
  const key = (block, x, y) => block + ':' + x + ',' + y;
  const size = (type) => (w.types[type] ? w.types[type] : {
    w: 1,
    h: 1,
  });
  const find = (addr) => w.builds.find((b) => {
    const s = size(b.obj.type);
    return b.block === addr.block && addr.x >= b.x && addr.x < b.x + s.w && addr.y >= b.y && addr.y < b.y + s.h;
  });
  const row = (b) => ({
    block: b.block,
    x: b.x,
    y: b.y,
    type: b.obj.type,
    def: w.types[b.obj.type] || null,
    obj: b.obj,
  });

  dss.time = {
    day: 10,
  };
  dss.cfg.daysPerMonth = 30;
  dss.cfg.cargoDroneItem = 'cargo_drone';
  dss.cfg.workDroneItem = 'work_drone';

  dss.place = {
    list() {
      return Object.keys(w.places);
    },
    node(id) {
      return w.tree[id];
    },
    touch(id) {
      if (!(id in w.places)) {
        throw new Error('[stub.place] 未登记：' + id);
      }
      if (!w.tree[id]) {
        w.tree[id] = {
          state: w.places[id],
          children: {},
          layers: {},
        };
      }
      return w.tree[id];
    },
    state(id) {
      return w.tree[id] ? w.tree[id].state : w.places[id];
    },
    reveal(id) {
      w.calls.reveal.push(id);
      return true;
    },
  };

  dss.grid = {
    distance(...a) {
      w.calls.distance.push(a);
      return 0;
    },
  };

  dss.build = {
    get(addr) {
      const b = find(addr);
      return b ? row(b) : null;
    },
    list(filter) {
      const f = filter || {};
      return w.builds.filter((b) => (f.block === undefined || b.block === f.block) && (f.type === undefined || b.obj.type === f.type)).map(row);
    },
    known(type) {
      return Object.prototype.hasOwnProperty.call(w.types, type);
    },
    field(type, path) {
      let v = w.types[type];
      for (const seg of path.split('.')) {
        v = v === undefined || v === null ? undefined : v[seg];
      }
      if (v !== undefined && v !== null) {
        return v;
      }
      const z = path in ZERO ? ZERO[path] : 0;
      return z !== null && typeof z === 'object' ? {} : z;
    },
    container(addr) {
      const b = find(addr);
      return b && b.obj.inv ? b.obj.inv : null;
    },
    isWorking(addr) {
      const b = find(addr);
      return !!b && dss.build.known(b.obj.type) && Object.keys(b.obj.stop).length === 0;
    },
    isBuilt(addr) {
      const b = find(addr);
      return !!b && b.obj.stop.build !== true;
    },
    finish(addr) {
      w.calls.finish.push(plain(addr));
      return true;
    },
    maintain(addr) {
      w.calls.maintain.push(plain(addr));
      return true;
    },
    finishUpgrade(addr) {
      w.calls.finishUpgrade.push(plain(addr));
      return true;
    },
    wear(...a) {
      w.calls.wear.push(a);
      return true;
    },
    distanceFactor(block, x, y) {
      const k = key(block, x, y);
      return k in w.factor ? w.factor[k] : 1;
    },
    buildDays(block, type, x, y) {
      w.calls.buildDays.push([block, type, x, y]);
      const k = key(block, x, y);
      if (k in w.days) {
        return w.days[k];
      }
      return Math.max(1, Math.ceil(dss.build.field(type, 'buildDays') * dss.build.distanceFactor(block, x, y)));
    },
    yieldOut(addr, perCell) {
      w.calls.yieldOut.push([plain(addr), plain(perCell)]);
      const k = key(addr.block, addr.x, addr.y);
      return k in w.yields ? w.yields[k] : {
        ...perCell,
      };
    },
  };

  const add = (c, id, n) => {
    let rest = n;
    for (const it of c.items) {
      if (it && it.id === id && rest > 0) {
        const put = Math.min(rest, STACK - it.n);
        it.n += put;
        rest -= put;
      }
    }
    for (let i = 0; i < c.items.length && rest > 0; i += 1) {
      if (c.items[i] === null) {
        const put = Math.min(rest, STACK);
        c.items[i] = {
          id,
          n: put,
        };
        rest -= put;
      }
    }
    return rest;
  };
  dss.item = {
    count(c, id) {
      return c.items.reduce((s, it) => s + (it && it.id === id ? it.n : 0), 0);
    },
    contents(c) {
      const out = {};
      for (const it of c.items) {
        if (it) {
          out[it.id] = (out[it.id] || 0) + it.n;
        }
      }
      return out;
    },
    has(c, demand) {
      return Object.keys(demand).every((id) => demand[id] === undefined || dss.item.count(c, id) >= demand[id]);
    },
    take(c, demand) {
      w.calls.take.push(plain(demand));
      if (!dss.item.has(c, demand)) {
        return false;
      }
      for (const id of Object.keys(demand)) {
        let rest = demand[id] === undefined ? 0 : demand[id];
        for (let i = c.items.length - 1; i >= 0 && rest > 0; i -= 1) {
          const it = c.items[i];
          if (it && it.id === id) {
            const cut = Math.min(rest, it.n);
            it.n -= cut;
            rest -= cut;
            if (it.n === 0) {
              c.items[i] = null;
            }
          }
        }
      }
      return true;
    },
    remove(c, id, n) {
      return dss.item.take(c, {
        [id]: n,
      });
    },
    addMany(c, items, opts) {
      const target = opts && opts.dryRun ? JSON.parse(JSON.stringify(c)) : c;
      const over = {};
      for (const id of Object.keys(items)) {
        if (items[id] === undefined) {
          continue;
        }
        const rest = add(target, id, items[id]);
        if (rest > 0) {
          over[id] = rest;
        }
      }
      return over;
    },
  };

  dss.wormhole = {
    coreOf(block) {
      const b = w.builds.find((x) => x.block === block && dss.build.field(x.obj.type, 'core') === true);
      return b ? {
        block: b.block,
        x: b.x,
        y: b.y,
      } : null;
    },
    send(src, dst, items, opts) {
      w.calls.send.push(plain([src, dst, items, opts]));
      return w.sendResult(opts);
    },
  };

  dss.compute = {
    spend(n, reason) {
      w.calls.spend.push([n, reason]);
      return w.spendOk;
    },
    plan(n, reason) {
      w.calls.plan.push([n, reason]);
      return w.planOk;
    },
  };

  for (const name of EVENTS) {
    dss.on(name, (p) => {
      w.events.push([name, plain(p)]);
    });
  }

  /** 放一座建筑，返回它的 obj。 */
  w.put = (block, type, x, y, extra) => {
    const def = w.types[type] || {};
    const obj = {
      type,
      hp: def.hp || 0,
      power: 0,
      stop: {},
      ...(extra || {}),
    };
    w.builds.push({
      block,
      x,
      y,
      obj,
    });
    return obj;
  };
  /** 拿掉左上角在 (x, y) 的建筑。 */
  w.drop = (block, x, y) => {
    w.builds = w.builds.filter((b) => !(b.block === block && b.x === x && b.y === y));
  };
  /** 某事件至今的全部 payload。 */
  w.of = (name) => w.events.filter((e) => e[0] === name).map((e) => e[1]);
  /** 置日期并发 day 事件。 */
  w.day = (n) => {
    dss.time.day = n;
    dss.emit('day', {
      day: n,
    });
  };
  /** 核心 K 里某物品的个数。 */
  w.has = (id) => dss.item.count(w.K.inv, id);
  /** 直接往区块节点写一条任务（不经 dss.task.add）。 */
  w.rawTask = (block, id, task) => {
    const node = dss.place.touch(block);
    node.tasks = node.tasks || {};
    node.tasks[id] = task;
  };
  /** 世界树与建筑表 JSON 往返（模拟存档再读档）。 */
  w.roundtrip = () => {
    w.tree = JSON.parse(JSON.stringify(w.tree));
    w.builds = JSON.parse(JSON.stringify(w.builds));
    w.K = find(K_ADDR).obj;
    w.M = find(M_ADDR).obj;
    w.T = find(T_ADDR).obj;
    w.S = find(S_ADDR).obj;
  };

  dss.place.touch('b');
  w.K = w.put('b', 'core_t', 9, 9, {
    inv: box(8, {
      ore: 10,
      cargo_drone: 3,
      work_drone: 20,
    }),
  });
  w.M = w.put('b', 'smelter', 6, 1);
  w.T = w.put('b', 'kiln', 12, 1);
  w.S = w.put('b', 'seg_t', 0, 5);
  w.factor['b:12,1'] = 1.5;
  return w;
}

const K_ADDR = addrAt(9, 9);
const M_ADDR = addrAt(6, 1);
const T_ADDR = addrAt(12, 1);
const S_ADDR = addrAt(0, 5);

describe('@P0', () => {
  test('任务种类登记与排任务带开始日与到期日', () => {
    const w = world();
    const { dss } = w;
    for (const k of ['build', 'scan', 'maintain', 'upgrade']) {
      assert.equal(dss.task.known(k), true, k);
      assert.equal('pop' in dss.task.def(k), false, k);
    }
    for (const k of ['supply', 'return', 'repair']) {
      assert.equal(dss.task.known(k), false, k);
    }
    const flags = (k) => {
      const d = dss.task.def(k);
      return [d.settle, d.anchored, d.work, d.cargo];
    };
    assert.deepEqual(flags('build'), ['day', true, true, true]);
    assert.deepEqual(flags('maintain'), ['day', true, true, false]);
    assert.deepEqual(flags('upgrade'), ['day', true, true, false]);
    assert.deepEqual(flags('scan'), ['day', true, false, false]);
    assert.deepEqual(plain(dss.task.ids()), ['build', 'scan', 'maintain', 'upgrade']);
    throwsName(() => dss.task.register('no_done', {}), 'TypeError');
    throwsName(() => dss.task.register('bad_settle', { settle: 'week', done: () => true }), 'TypeError');
    assert.equal(dss.task.known('no_done'), false);
    assert.equal(dss.task.known('bad_settle'), false);

    dss.task.register('probe', { done: () => true });
    const mine = [6, 1];
    const id = addTask(dss, 'b', 'probe', mine, 3);
    // 存下的 at 是自己的一份：调用方事后改数组不影响任务
    mine[0] = 99;
    assert.equal(id, 'task_1');
    assert.deepEqual(plain(w.tree.b.tasks.task_1), {
      kind: 'probe',
      startDay: 10,
      endDay: 13,
      at: [6, 1],
    });
    assert.deepEqual(w.of('taskstart'), [
      {
        block: 'b',
        task: 'task_1',
        kind: 'probe',
        at: [6, 1],
        startDay: 10,
        endDay: 13,
      },
    ]);
    const bad = (over) => () => dss.task.add('b', {
      kind: 'probe',
      at: [6, 1],
      days: 1,
      ...over,
    });
    throwsName(bad({ days: 0 }), 'RangeError');
    throwsName(bad({ days: 1.5 }), 'RangeError');
    throwsName(bad({ kind: 'nope', at: [0, 0] }), 'Error');
    throwsName(bad({ at: [6] }), 'TypeError');
    throwsName(bad({ at: [6, 1.5] }), 'TypeError');
    throwsName(bad({ at: '6,1' }), 'TypeError');
    assert.deepEqual(Object.keys(w.tree.b.tasks), ['task_1']);
    assert.equal(w.of('taskstart').length, 1);

    assert.equal(dss.task.get('b', 'task_1').id, 'task_1');
    assert.equal(dss.task.get('b', 'task_999'), undefined);
    assert.equal(dss.task.get('x_untouched', 'task_1'), undefined);
    assert.equal(dss.task.list('b', { kind: 'probe' }).length, 1);
    assert.equal(dss.task.list('b', { kind: 'build' }).length, 0);
    assert.equal(dss.task.list('b', { at: [6, 1] }).length, 1);
    assert.equal(dss.task.list('b', { at: [6, 2] }).length, 0);
    assert.deepEqual(plain(dss.task.list('x_untouched')), []);
    assert.equal(w.tree.x_untouched, undefined);
    assert.equal(typeof dss.task.cargoOf, 'undefined');

    // 带 data 的任务原样存下；all 带 block，按区块登记顺序
    const scanId = dss.task.add('c', {
      kind: 'scan',
      at: [0, 0],
      days: 2,
      data: {
        target: 'h',
      },
    });
    assert.deepEqual(plain(w.tree.c.tasks[scanId].data), {
      target: 'h',
    });
    assert.deepEqual(plain(dss.task.all()).map((t) => [t.block, t.id]), [
      ['b', 'task_1'],
      ['c', scanId],
    ]);
    assert.deepEqual(plain(dss.task.all({ kind: 'scan' })).map((t) => t.id), [scanId]);

    // 取消：删任务并发 taskcancel；不存在返回 false
    assert.equal(dss.task.cancel('b', 'task_1', 'manual'), true);
    assert.equal(dss.task.get('b', 'task_1'), undefined);
    assert.deepEqual(w.of('taskcancel'), [
      {
        block: 'b',
        task: 'task_1',
        kind: 'probe',
        reason: 'manual',
      },
    ]);
    assert.equal(dss.task.cancel('b', 'task_1', 'manual'), false);
    assert.equal(dss.task.cancel('x_untouched', 'task_1', 'manual'), false);
    assert.equal(w.of('taskcancel').length, 1);
  });

  test('任务读条进度按天推进', () => {
    const w = world();
    const { dss } = w;
    dss.task.register('probe', { done: () => true });
    const t = addTask(dss, 'b', 'probe', [6, 1], 4);
    const at = (day) => {
      dss.time.day = day;
      return dss.task.progress('b', t);
    };
    assert.equal(at(10), 0);
    assert.equal(at(11), 0.25);
    assert.equal(at(14), 1);
    assert.equal(at(20), 1);
    assert.equal(at(5), 0);
    assert.equal(dss.task.progress('b', 'task_999'), null);
    assert.equal(dss.task.progress('x_untouched', t), null);
  });

  test('按日结算到期任务且办不成的留到次日', () => {
    const w = world();
    const { dss } = w;
    const results = [false, true];
    const seen = [];
    dss.task.register('probe', { done: (block, id, task) => { seen.push([block, id, task.kind]); return results.shift(); } });
    const t = addTask(dss, 'b', 'probe', [6, 1], 2);
    const hit = {
      block: 'b',
      task: t,
      kind: 'probe',
    };
    w.day(11);
    assert.equal(dss.task.get('b', t).endDay, 12);
    assert.equal(seen.length, 0);
    w.day(12);
    assert.equal(dss.task.get('b', t).endDay, 13);
    assert.deepEqual(seen, [['b', t, 'probe']]);
    assert.deepEqual(w.of('taskblocked'), [hit]);
    assert.deepEqual(w.of('taskdone'), []);
    w.day(13);
    assert.equal(dss.task.get('b', t), undefined);
    assert.deepEqual(w.of('taskdone'), [hit]);
    assert.equal(w.of('taskblocked').length, 1);

    // 同一天到期的多条：先按 endDay，再按 id 生成顺序；补跑时过期的也一并结算
    const w2 = world();
    const order = [];
    w2.dss.task.register('probe', { done: (block, id) => { order.push(id); return true; } });
    const mk = (days) => addTask(w2.dss, 'b', 'probe', [6, 1], days);
    const late = mk(3);
    const early1 = mk(2);
    const early2 = mk(2);
    const future = mk(9);
    w2.day(13);
    assert.deepEqual(order, [early1, early2, late]);
    assert.deepEqual(plain(w2.dss.task.list('b')).map((x) => x.id), [future]);
  });

  test('按月结算的任务只在 month 事件结算', () => {
    const w = world();
    const { dss } = w;
    let n = 0;
    dss.task.register('monthly', { settle: 'month', done: () => { n += 1; return true; } });
    let daily = 0;
    dss.task.register('probe', { done: () => { daily += 1; return true; } });
    addTask(dss, 'b', 'monthly', [6, 1], 20);
    w.day(30);
    assert.equal(n, 0);
    assert.equal(dss.task.list('b').length, 1);
    // 按日的任务不在 month 事件里结算
    addTask(dss, 'b', 'probe', [6, 1], 1);
    dss.time.day = 31;
    dss.emit('month', {
      day: 31,
    });
    assert.equal(n, 1);
    assert.equal(daily, 0);
    assert.deepEqual(plain(dss.task.list('b')).map((t) => t.kind), ['probe']);
    assert.equal(w.of('taskdone').length, 1);
  });

  test('种类未登记的任务留着不结算并只告警一次', () => {
    const w = world();
    const { dss, logs } = w;
    w.rawTask('b', 'task_77', {
      kind: 'gone',
      startDay: 1,
      endDay: 5,
      at: [6, 1],
    });
    w.day(10);
    // 结算自己就会告警，不等读档
    assert.equal(logs.warn.length, 1);
    dss.emit('load', {
      version: 1,
    });
    w.day(10);
    assert.deepEqual(plain(w.tree.b.tasks.task_77), {
      kind: 'gone',
      startDay: 1,
      endDay: 5,
      at: [6, 1],
    });
    assert.deepEqual(w.of('taskdone'), []);
    assert.deepEqual(w.of('taskblocked'), []);
    assert.equal(logs.warn.length, 1);
    assert.match(String(logs.warn[0][0]), /gone/);
    assert.deepEqual(logs.error, []);

    // 读档钩子自己也会告警：只发 load、不过日
    const w2 = world();
    w2.rawTask('b', 'task_78', {
      kind: 'gone2',
      startDay: 1,
      endDay: 50,
      at: [6, 1],
    });
    w2.dss.emit('load', {
      version: 1,
    });
    assert.equal(w2.logs.warn.length, 1);
    assert.match(String(w2.logs.warn[0][0]), /gone2/);
  });

  test('工程无人机一单按建筑格数占用且未修舱段一节占三百架', () => {
    const w = world();
    const { dss } = w;
    assert.equal(dss.drone.workNeed('smelter'), 4);
    assert.equal(dss.drone.workNeed('seg_t'), 6);
    assert.equal(dss.drone.workNeed('core_t'), 0);
    w.types.seg_big = {
      w: 30,
      h: 10,
      upgrade: {
        days: 90,
        to: null,
      },
    };
    w.types.seg_tall = {
      w: 10,
      h: 20,
    };
    assert.equal(dss.drone.workNeed('seg_big'), 300);
    assert.equal(dss.drone.workNeed('seg_tall'), 200);
    throwsName(() => dss.drone.workNeed('nope'), 'Error');
    assert.deepEqual(plain(dss.drone.work('b')), {
      total: 20,
      used: 0,
      free: 20,
    });

    const mk = (kind, at, days) => addTask(dss, 'b', kind, at, days);
    const maintainId = mk('maintain', [6, 1], 1);
    mk('upgrade', [0, 5], 50);
    mk('build', [12, 1], 50);
    mk('build', [9, 9], 50);
    w.rawTask('b', 'task_gone', {
      kind: 'gone',
      startDay: 10,
      endDay: 60,
      at: [6, 1],
    });
    mk('maintain', [40, 40], 50);
    assert.deepEqual(plain(dss.drone.work('b')), {
      total: 20,
      used: 11,
      free: 9,
    });
    assert.equal(w.has('work_drone'), 20);
    assert.deepEqual(w.calls.take, []);

    w.put('b', 'seg_big', 20, 0);
    mk('upgrade', [20, 0], 50);
    assert.deepEqual(plain(dss.drone.work('b')), {
      total: 20,
      used: 311,
      free: 0,
    });

    w.day(11);
    assert.equal(dss.task.get('b', maintainId), undefined);
    assert.equal(dss.drone.work('b').used, 307);

    w.drop('b', 9, 9);
    assert.equal(dss.drone.work('b').total, 0);
    assert.deepEqual(plain(dss.drone.work('x_untouched')), {
      total: 0,
      used: 0,
      free: 0,
    });
    assert.equal(w.tree.x_untouched, undefined);
  });

  test('货运无人机一单按材料件数除以建筑天数占用且至少一架', () => {
    const w = world();
    const { dss } = w;
    assert.equal(dss.drone.cargoNeed('smelter', { metal: 10 }), 2);
    assert.equal(dss.drone.cargoNeed('smelter', { metal: 11 }), 3);
    assert.equal(dss.drone.cargoNeed('smelter', { ore: 4 }), 1);
    assert.equal(dss.drone.cargoNeed('smelter', {}), 1);
    assert.equal(dss.drone.cargoNeed('kiln', { metal: 5 }), 3);
    assert.equal(dss.drone.cargoNeed('smelter', { ore: 4, metal: undefined }), 1);
    assert.equal(dss.drone.cargoNeed('smelter', { ore: 4, metal: 7 }), 3);
    w.types.zero_t = {
      w: 1,
      h: 1,
      buildDays: 0,
    };
    assert.equal(dss.drone.cargoNeed('zero_t', { ore: 3 }), 3);
    assert.equal(dss.drone.cargoNeed('core_t', { metal: 10, energy_block: 50 }), 0);
    throwsName(() => dss.drone.cargoNeed('nope', { ore: 1 }), 'Error');
    throwsName(() => dss.drone.cargoNeed('smelter', { ore: -1 }), 'RangeError');
    throwsName(() => dss.drone.cargoNeed('smelter', { ore: 1.5 }), 'RangeError');
    assert.deepEqual(plain(dss.drone.cargo('b')), {
      total: 3,
      used: 0,
      free: 3,
    });

    const mk = (kind, at) => addTask(dss, 'b', kind, at, 50);
    mk('build', [6, 1]);
    w.T.job = {
      start: 10,
      end: 15,
      in: {
        ore: 2,
      },
      out: {
        metal: 1,
      },
    };
    assert.deepEqual(plain(dss.drone.cargo('b')), {
      total: 3,
      used: 3,
      free: 0,
    });
    mk('upgrade', [0, 5]);
    mk('maintain', [12, 1]);
    // 未登记种类的任务与锚格没有建筑的 cargo 任务都不计
    w.rawTask('b', 'task_gone', {
      kind: 'gone',
      startDay: 10,
      endDay: 60,
      at: [6, 1],
    });
    mk('build', [40, 40]);
    assert.equal(dss.drone.cargo('b').used, 3);

    dss.time.day = 14;
    assert.equal(dss.drone.cargo('b').used, 3);
    dss.time.day = 15;
    assert.equal(dss.drone.cargo('b').used, 2);
    assert.equal(w.has('cargo_drone'), 3);
    assert.deepEqual(w.calls.take, []);

    w.drop('b', 9, 9);
    assert.equal(dss.drone.cargo('b').total, 0);
    assert.deepEqual(plain(dss.drone.cargo('x_untouched')), {
      total: 0,
      used: 0,
      free: 0,
    });
    assert.equal(w.tree.x_untouched, undefined);
  });

  test('拆建筑时以它为锚的任务被取消且占用的无人机空出', () => {
    const w = world();
    const { dss } = w;
    w.types.mill = {
      w: 2,
      h: 2,
      hp: 5,
      buildDays: 5,
      cost: {
        metal: 10,
      },
    };
    w.put('b', 'mill', 3, 3);
    dss.task.register('probe', { done: () => true });
    const mk = (kind, at) => addTask(dss, 'b', kind, at, 50);
    const gone = [mk('build', [3, 3]), mk('scan', [3, 3]), mk('upgrade', [3, 3]), mk('maintain', [3, 3])];
    // 最近反例：不带 anchored 的种类、锚在别处的任务都不动
    const loose = mk('probe', [3, 3]);
    const other = mk('scan', [6, 1]);
    assert.equal(dss.drone.work('b').used, 12);
    assert.equal(dss.drone.cargo('b').used, 2);

    w.drop('b', 3, 3);
    dss.emit('unbuild', {
      block: 'b',
      x: 3,
      y: 3,
      type: 'mill',
      returned: {},
      destroyed: {},
      via: 'single',
    });
    assert.deepEqual(plain(dss.task.list('b')).map((t) => t.id), [loose, other]);
    assert.deepEqual(w.of('taskcancel'), [
      {
        block: 'b',
        task: gone[0],
        kind: 'build',
        reason: 'anchor',
      },
      {
        block: 'b',
        task: gone[1],
        kind: 'scan',
        reason: 'anchor',
      },
      {
        block: 'b',
        task: gone[2],
        kind: 'upgrade',
        reason: 'anchor',
      },
      {
        block: 'b',
        task: gone[3],
        kind: 'maintain',
        reason: 'anchor',
      },
    ]);
    assert.equal(dss.drone.work('b').used, 0);
    assert.equal(dss.drone.cargo('b').used, 0);
  });

  test('建造与扫描任务到期分别建成工地与揭示区块', () => {
    const w = world();
    const { dss } = w;
    addTask(dss, 'b', 'build', [3, 3], 2);
    dss.task.add('b', {
      kind: 'scan',
      at: [0, 0],
      days: 2,
      data: {
        target: 'h',
      },
    });
    w.day(11);
    assert.deepEqual(w.calls.finish, []);
    assert.deepEqual(w.calls.reveal, []);
    w.day(12);
    assert.deepEqual(w.calls.finish, [
      addrAt(3, 3),
    ]);
    assert.deepEqual(w.calls.reveal, ['h']);
    assert.deepEqual(plain(dss.task.list('b')), []);
    assert.deepEqual(w.of('taskdone').map((p) => p.kind), ['build', 'scan']);
  });
});

/**
 * 登记 Background 的两条配方（P1 起才有 dss.recipe）。
 * @param {any} w world() 的返回值
 * @returns {any} 原样返回 w
 */
function withRecipes(w) {
  w.dss.recipe.register('smelter', { tokens: 10000, in: { ore: 4 }, out: { metal: 2 } });
  w.dss.recipe.register('kiln', { mode: 'timer', days: 3, tokens: 3000, in: { ore: 2 }, out: { metal: 1 } });
  return w;
}

/** 一单已结束、产出还没收走的冶炼作业。 */
function endedJob() {
  return smeltJob(0, 10);
}

/** 把核心 K 里的 ore 改成 n 个。 */
function setOre(w, n) {
  w.K.inv.items[0].n = n;
}

/** 把核心 K 里的某种无人机改成 n 架（0＝拿光）。 */
function setDrones(w, id, n) {
  const i = w.K.inv.items.findIndex((it) => it && it.id === id);
  w.K.inv.items[i] = n > 0 ? {
    id,
    n,
  } : null;
}

describe('@P1', () => {
  test('点一下机器取货补货开工且月作业到下月初结束', () => {
    const w = withRecipes(world());
    const { dss } = w;
    const first = dss.job.operate(addrAt(7, 2));
    assert.deepEqual(plain(first), {
      ok: true,
      collected: {},
      end: 30,
    });
    const job1 = smeltJob(10, 30);
    assert.deepEqual(plain(w.M.job), job1);
    assert.equal(w.has('ore'), 6);
    assert.equal(w.M.inv, undefined);
    assert.equal(w.has('metal'), 0);
    assert.deepEqual(w.calls.plan, [[10000, 'job']]);
    assert.deepEqual(w.calls.spend, []);
    assert.deepEqual(w.of('jobstart'), [
      {
        block: 'b',
        x: 6,
        y: 1,
        type: 'smelter',
        ...job1,
      },
    ]);
    assert.deepEqual(w.calls.wear, []);
    assert.deepEqual(plain(dss.task.list('b')), []);
    assert.equal(dss.drone.cargo('b').used, 1);
    assert.equal(dss.job.progress(M_ADDR), 0);
    dss.time.day = 20;
    assert.equal(dss.job.progress(M_ADDR), 0.5);
    assert.equal(dss.job.progress(T_ADDR), null);
    assert.equal(dss.job.progress(addrAt(40, 40)), null);

    w.day(29);
    assert.deepEqual(w.of('jobdone'), []);
    w.day(30);
    const stock = plain(dss.item.contents(w.K.inv));
    dss.emit('month', {
      day: 30,
    });
    assert.deepEqual(w.of('jobdone'), [
      {
        block: 'b',
        x: 6,
        y: 1,
        type: 'smelter',
        out: {
          metal: 2,
        },
      },
    ]);
    assert.equal(w.has('metal'), 0);
    assert.deepEqual(plain(w.M.job), job1);
    assert.deepEqual(plain(dss.item.contents(w.K.inv)), stock);
    assert.equal(dss.job.progress(M_ADDR), 1);
    w.day(31);
    assert.equal(w.of('jobdone').length, 1);

    const second = dss.job.operate(M_ADDR);
    assert.deepEqual(plain(second), {
      ok: true,
      collected: {
        metal: 2,
      },
      end: 60,
    });
    assert.equal(w.has('metal'), 2);
    assert.equal(w.has('ore'), 2);
    assert.deepEqual(w.events.slice(-2).map((e) => e[0]), ['jobcollect', 'jobstart']);
    assert.deepEqual(w.of('jobcollect'), [
      {
        block: 'b',
        x: 6,
        y: 1,
        type: 'smelter',
        items: {
          metal: 2,
        },
      },
    ]);
    assert.deepEqual(plain(w.M.job), {
      ...job1,
      start: 31,
      end: 60,
    });
    // 月作业的结束日：下一个月第 1 天，今天正好是月初也要到下个月
    assert.equal(dss.job.monthEnd(0), 30);
    assert.equal(dss.job.monthEnd(29), 30);
    assert.equal(dss.job.monthEnd(30), 60);
  });

  test('点击开工按配方算力预支下月且只取货不预支', () => {
    const w = withRecipes(world());
    const { dss } = w;
    assert.equal(dss.job.operate(M_ADDR).ok, true);
    assert.deepEqual(w.calls.plan, [[10000, 'job']]);
    assert.deepEqual(w.calls.spend, []);
    assert.equal(dss.job.operate(T_ADDR).ok, true);
    assert.deepEqual(w.calls.plan, [[10000, 'job'], [3000, 'job']]);
    w.types.free_m = unitType();
    const F = w.put('b', 'free_m', 15, 1);
    dss.recipe.register('free_m', { in: {}, out: { ore: 1 } });
    assert.equal(dss.job.operate(addrAt(15, 1)).ok, true);
    assert.deepEqual(plain(F.job.out), {
      ore: 1,
    });
    assert.equal(w.calls.plan.length, 2);
    assert.deepEqual(w.calls.spend, []);

    // 只取货不预支
    const w2 = withRecipes(world());
    w2.M.job = endedJob();
    setOre(w2, 3);
    assert.deepEqual(plain(w2.dss.job.operate(M_ADDR)), refused('missing_items', { collected: { metal: 2 } }));
    w2.types.box_t = unitType();
    w2.put('b', 'box_t', 15, 1, {
      job: endedJob(),
    });
    assert.deepEqual(plain(w2.dss.job.operate(addrAt(15, 1))), refused('no_recipe', { collected: { metal: 2 } }));
    assert.deepEqual(w2.calls.plan, []);
    assert.deepEqual(w2.calls.spend, []);

    // 预支被拒：算力是最后一个检查，什么都不动
    const w3 = withRecipes(world());
    w3.planOk = false;
    assert.deepEqual(plain(w3.dss.job.operate(M_ADDR)), refused('compute', { collected: {} }));
    assert.deepEqual(w3.calls.plan, [[10000, 'job']]);
    assert.equal(w3.has('ore'), 10);
    assert.deepEqual(w3.calls.take, []);
    assert.equal(w3.dss.drone.cargo('b').used, 0);
    assert.equal(w3.M.job, undefined);
    assert.deepEqual(w3.of('jobstart'), []);
  });

  test('计时作业按配方天数乘距离系数到期且产出留在机器里', () => {
    const w = withRecipes(world());
    const { dss } = w;
    assert.deepEqual(plain(dss.job.operate(T_ADDR)), {
      ok: true,
      collected: {},
      end: 15,
    });
    assert.deepEqual(plain(w.T.job.in), {
      ore: 2,
    });
    assert.equal(w.has('ore'), 8);
    dss.time.day = 12;
    w.T.stop.wear = true;
    w.day(14);
    assert.deepEqual(w.of('jobdone'), []);
    assert.equal(dss.job.progress(T_ADDR), 0.8);
    w.day(15);
    assert.deepEqual(w.of('jobdone'), [
      {
        block: 'b',
        x: 12,
        y: 1,
        type: 'kiln',
        out: {
          metal: 1,
        },
      },
    ]);
    assert.equal(w.has('metal'), 0);

    w.types.kiln0 = unitType();
    w.put('b', 'kiln0', 15, 1);
    dss.recipe.register('kiln0', { mode: 'timer', days: 0, in: {}, out: { ore: 1 } });
    assert.equal(dss.job.operate(addrAt(15, 1)).end, 16);

    delete w.T.stop.wear;
    w.factor['b:12,1'] = 1;
    dss.time.day = 16;
    assert.deepEqual(plain(dss.job.operate(T_ADDR)), {
      ok: true,
      collected: {
        metal: 1,
      },
      end: 19,
    });
    w.day(18);
    assert.equal(w.of('jobdone').filter((p) => p.type === 'kiln').length, 1);
    w.day(19);
    assert.equal(w.of('jobdone').filter((p) => p.type === 'kiln').length, 2);
  });

  test('取货时核心放不下就整单不补且不丢东西', () => {
    const w = withRecipes(world());
    const { dss } = w;
    w.M.job = endedJob();
    w.K.inv = box(8, {
      ore: 10,
      cargo_drone: 3,
      work_drone: 20,
      junk_a: 1,
      junk_b: 1,
      junk_c: 1,
      junk_d: 1,
      junk_e: 1,
    });
    const stock = plain(w.K.inv);
    assert.deepEqual(plain(dss.job.operate(M_ADDR)), refused('no_room', { overflow: { metal: 2 }, collected: {} }));
    assert.deepEqual(plain(w.M.job), endedJob());
    assert.deepEqual(plain(w.K.inv), stock);

    // 只放得下一部分也算放不下：整单不取
    w.K.inv.items[7] = {
      id: 'metal',
      n: STACK - 1,
    };
    const stock2 = plain(w.K.inv);
    assert.deepEqual(plain(dss.job.operate(M_ADDR)), refused('no_room', { overflow: { metal: 1 }, collected: {} }));
    assert.deepEqual(plain(w.M.job), endedJob());
    assert.deepEqual(plain(w.K.inv), stock2);
    assert.deepEqual(w.calls.plan, []);
    assert.deepEqual(w.calls.spend, []);
    assert.deepEqual(w.of('jobcollect'), []);
    assert.deepEqual(w.of('jobstart'), []);

    // 区块没有核心：没地方放，同样整单不取
    w.drop('b', 9, 9);
    assert.deepEqual(plain(dss.job.operate(M_ADDR)), refused('no_room', { overflow: { metal: 2 }, collected: {} }));
    assert.deepEqual(plain(w.M.job), endedJob());
  });

  test('开工的拒绝原因依序且已取的货照样进核心', () => {
    const w = withRecipes(world());
    const { dss } = w;
    assert.deepEqual(plain(dss.job.operate(addrAt(40, 40))), refused('no_building'));
    w.put('b', 'ghost_t', 30, 30);
    assert.deepEqual(plain(dss.job.operate(addrAt(30, 30))), refused('no_building'));
    w.M.stop.build = true;
    assert.deepEqual(plain(dss.job.operate(M_ADDR)), refused('not_ready'));
    delete w.M.stop.build;

    const running = {
      ...endedJob(),
      end: 11,
    };
    w.M.job = running;
    const stock = plain(w.K.inv);
    assert.deepEqual(plain(dss.job.operate(M_ADDR)), refused('busy'));
    assert.deepEqual(plain(w.M.job), running);
    assert.deepEqual(plain(w.K.inv), stock);

    // 磨损停工：货照取，不开工；停工排在原料之前
    w.M.job = endedJob();
    w.M.stop.wear = true;
    setOre(w, 3);
    assert.deepEqual(plain(dss.job.operate(M_ADDR)), refused('not_working', { collected: { metal: 2 } }));
    assert.equal(w.has('metal'), 2);
    assert.equal(w.M.job, undefined);
    assert.equal(w.of('jobcollect').length, 1);
    assert.deepEqual(w.of('jobstart'), []);
    assert.deepEqual(w.calls.plan, []);
    delete w.M.stop.wear;

    // 原料不够：整单不开工；原料排在无人机之前
    setDrones(w, 'cargo_drone', 0);
    assert.deepEqual(plain(dss.job.operate(M_ADDR)), refused('missing_items', { collected: {} }));
    assert.equal(w.has('ore'), 3);
    assert.deepEqual(w.calls.take, []);
    setOre(w, 10);
    assert.deepEqual(plain(dss.job.operate(M_ADDR)), refused('no_drone', { collected: {} }));
    assert.equal(w.has('ore'), 10);
    assert.equal(w.M.job, undefined);

    // 三架都被占：一条 build 任务占 2、T 的作业占 1
    const w2 = withRecipes(world());
    w2.put('b', 'smelter', 15, 5, {
      stop: {
        build: true,
      },
    });
    addTask(w2.dss, 'b', 'build', [15, 5], 50);
    w2.T.job = {
      ...endedJob(),
      end: 15,
    };
    assert.equal(w2.dss.drone.cargo('b').free, 0);
    assert.deepEqual(plain(w2.dss.job.operate(M_ADDR)), refused('no_drone', { collected: {} }));
    assert.deepEqual(w2.calls.plan, []);

    // 没有配方、也没有作业：不告警
    const w3 = withRecipes(world());
    w3.types.box_t = unitType();
    w3.put('b', 'box_t', 15, 1);
    assert.deepEqual(plain(w3.dss.job.operate(K_ADDR)), refused('no_recipe', { collected: {} }));
    assert.deepEqual(plain(w3.dss.job.operate(addrAt(15, 1))), refused('no_recipe', { collected: {} }));
    assert.deepEqual(w3.logs.warn, []);

    // 批量逐台独立：只有 1 架空闲时先点的开工、后点的被拒
    const w4 = withRecipes(world());
    setDrones(w4, 'cargo_drone', 1);
    assert.equal(w4.dss.job.operate(M_ADDR).ok, true);
    const mJob = plain(w4.M.job);
    assert.deepEqual(plain(w4.dss.job.operate(T_ADDR)), refused('no_drone', { collected: {} }));
    assert.deepEqual(plain(w4.M.job), mJob);
    assert.equal(w4.T.job, undefined);
  });

  test('配方被注释掉时点击只取货并只告警一次', () => {
    const w = world();
    const { dss, logs } = w;
    w.types.old_m = unitType();
    const old = () => ({
      job: {
        start: 0,
        end: 5,
        in: {
          ore: 2,
        },
        out: {
          metal: 3,
        },
      },
    });
    const a = w.put('b', 'old_m', 15, 1, old());
    const b = w.put('b', 'old_m', 16, 1, old());
    const want = refused('no_recipe', { collected: { metal: 3 } });
    assert.deepEqual(plain(dss.job.operate(addrAt(15, 1))), want);
    assert.deepEqual(plain(dss.job.operate(addrAt(16, 1))), want);
    assert.equal(w.has('metal'), 6);
    assert.equal(a.job, undefined);
    assert.equal(b.job, undefined);
    assert.equal(logs.warn.length, 1);
    assert.match(String(logs.warn[0][0]), /old_m/);
    assert.deepEqual(logs.error, []);
  });

  test('维护任务天数为建造工期一成向上取整至少一天并按格数占工程无人机', () => {
    const w = world();
    const { dss } = w;
    assert.equal(dss.cfg.maintainTokensPerDay, 1000);
    assert.equal(dss.cfg.maintainDaysPercent, 10);
    const daysFor = (n) => {
      w.days['b:6,1'] = n;
      return dss.drone.maintainDays(M_ADDR);
    };
    assert.deepEqual([1, 5, 10, 11, 19, 70].map(daysFor), [1, 1, 1, 2, 2, 7]);
    w.calls.buildDays.length = 0;
    w.days['b:6,1'] = 5;
    dss.cfg.maintainDaysPercent = 50;
    assert.equal(dss.drone.maintainDays(addrAt(7, 2)), 3);
    assert.deepEqual(w.calls.buildDays, [['b', 'smelter', 6, 1]]);
    // 先乘后除：100 天的 7% 恰为 7（写成乘 0.07 会得 7.000000000000001 再进成 8）
    dss.cfg.maintainDaysPercent = 7;
    assert.equal(daysFor(100), 7);
    dss.cfg.maintainDaysPercent = 10;
    // 工期读作 0 时也至少 1 天
    assert.equal(daysFor(0), 1);
    throwsName(() => dss.drone.maintainDays(addrAt(40, 40)), 'Error');
    w.put('b', 'ghost_t', 30, 30);
    throwsName(() => dss.drone.maintainDays(addrAt(30, 30)), 'Error');

    w.days['b:6,1'] = 25;
    const r = dss.drone.maintain(addrAt(7, 2));
    assert.equal(r.ok, true);
    assert.deepEqual(plain(dss.task.get('b', r.task)), {
      kind: 'maintain',
      startDay: 10,
      endDay: 13,
      at: [6, 1],
      id: r.task,
    });
    assert.deepEqual(w.calls.spend, [[5000, 'drone']]);
    assert.deepEqual(w.calls.plan, []);
    assert.deepEqual(w.calls.wear, []);
    assert.equal(dss.drone.work('b').used, 4);
    w.day(12);
    assert.deepEqual(w.calls.maintain, []);
    w.day(13);
    assert.deepEqual(w.calls.maintain, [M_ADDR]);
    assert.deepEqual(w.of('taskdone'), [
      {
        block: 'b',
        task: r.task,
        kind: 'maintain',
      },
    ]);
    assert.equal(dss.drone.work('b').used, 0);
    assert.deepEqual(w.calls.distance, []);
  });

  test('维护的拒绝原因依序', () => {
    /** 新开一个世界，摆好后对 addr 派维护，断言被拒且没有排出任务。 */
    const refuse = (setup, reason, addr) => {
      const w = world();
      setup(w);
      const before = w.dss.task.list('b').length;
      assert.deepEqual(plain(w.dss.drone.maintain(addr || M_ADDR)), refused(reason));
      assert.equal(w.dss.task.list('b').length, before);
      return w;
    };
    const siteM = (w) => {
      w.M.stop.build = true;
    };
    const taskOnM = (w) => {
      addTask(w.dss, 'b', 'maintain', [6, 1], 5);
    };
    refuse(() => {}, 'no_building', addrAt(40, 40));
    refuse((w) => w.put('b', 'ghost_t', 30, 30), 'no_building', addrAt(30, 30));
    refuse(siteM, 'not_ready');
    refuse(() => {}, 'no_wear', K_ADDR);
    refuse(taskOnM, 'already');
    // 工地排在已有任务之前；已有任务排在无人机之前
    refuse((w) => { siteM(w); taskOnM(w); }, 'not_ready');
    refuse((w) => { taskOnM(w); setDrones(w, 'work_drone', 3); }, 'already');
    // 别处的 maintain 任务、本机的别种任务都不算「已有」
    const other = world();
    addTask(other.dss, 'b', 'maintain', [12, 1], 5);
    addTask(other.dss, 'b', 'scan', [6, 1], 5);
    assert.equal(other.dss.drone.maintain(M_ADDR).ok, true);

    const few = refuse((w) => { setDrones(w, 'work_drone', 3); w.spendOk = false; }, 'no_work_drone');
    assert.deepEqual(few.calls.spend, []);
    const enough = world();
    setDrones(enough, 'work_drone', 4);
    assert.equal(enough.dss.drone.maintain(M_ADDR).ok, true);
    const broke = refuse((w) => { w.spendOk = false; }, 'compute');
    assert.deepEqual(broke.calls.spend, [[5000, 'drone']]);
  });

  test('升级交材料后排读条任务并按格数占工程无人机', () => {
    const w = world();
    const { dss } = w;
    const r = dss.drone.upgrade(addrAt(2, 6), K_ADDR);
    assert.equal(r.ok, true);
    const cost = {
      metal: 2,
    };
    const dst = {
      block: 'b',
    };
    assert.deepEqual(w.calls.send, [
      [K_ADDR, dst, cost, { purpose: 'upgrade', dryRun: true }],
      [K_ADDR, dst, cost, { purpose: 'upgrade' }],
    ]);
    assert.deepEqual(plain(dss.task.get('b', r.task)), {
      kind: 'upgrade',
      startDay: 10,
      endDay: 100,
      at: [0, 5],
      id: r.task,
    });
    assert.equal(dss.drone.work('b').used, 6);
    assert.equal(dss.drone.cargo('b').used, 0);
    assert.deepEqual(w.calls.spend, [[500000, 'drone']]);
    assert.deepEqual(w.calls.plan, []);
    w.day(99);
    assert.deepEqual(w.calls.finishUpgrade, []);
    w.day(100);
    assert.deepEqual(w.calls.finishUpgrade, [S_ADDR]);
    assert.equal(dss.task.get('b', r.task), undefined);
    assert.deepEqual(w.of('taskdone'), [
      {
        block: 'b',
        task: r.task,
        kind: 'upgrade',
      },
    ]);
    assert.equal(dss.drone.work('b').used, 0);
  });

  test('升级的拒绝原因依序且拒绝时不扣任何东西', () => {
    /** 断言这个世界里没有正式（非 dryRun）的 send，也没有多出 upgrade 任务。 */
    const untouched = (w, before) => {
      assert.deepEqual(w.calls.send.filter((c) => c[3].dryRun !== true), []);
      assert.equal(w.dss.task.list('b', { kind: 'upgrade' }).length, before);
    };
    /** 新开一个世界，摆好后升级 target，断言被拒。 */
    const refuse = (setup, reason, target, from) => {
      const w = world();
      setup(w);
      const before = w.dss.task.list('b', { kind: 'upgrade' }).length;
      const src = from === null ? undefined : (from || K_ADDR);
      assert.deepEqual(plain(w.dss.drone.upgrade(target || S_ADDR, src)), refused(reason));
      untouched(w, before);
      return w;
    };
    /** 新开一个世界，把 seg_t 的升级目标改成 to，断言升级 S 抛 Error。 */
    const throwsFor = (to, def) => {
      const w = world();
      w.types.seg_t.upgrade.to = to;
      if (def) {
        w.types[to] = def;
      }
      throwsName(() => w.dss.drone.upgrade(S_ADDR, K_ADDR), 'Error');
      untouched(w, 0);
      assert.deepEqual(w.calls.spend, []);
    };
    const taskOnS = (w) => {
      addTask(w.dss, 'b', 'upgrade', [0, 5], 5);
    };
    refuse(() => {}, 'no_building', addrAt(40, 40));
    refuse((w) => w.put('b', 'ghost_t', 30, 30), 'no_building', addrAt(30, 30));
    refuse(() => {}, 'no_upgrade', M_ADDR);
    refuse((w) => { w.S.stop.build = true; }, 'not_ready');
    throwsFor('nope');
    throwsFor('seg_wide', {
      w: 4,
      h: 2,
    });
    throwsFor('seg_high', {
      w: 3,
      h: 3,
    });
    throwsFor('seg_box', {
      w: 3,
      h: 2,
      slots: 4,
    });
    // 目标已登记且尺寸、格数都相同：放行
    const same = world();
    same.types.seg_t.upgrade.to = 'seg_done';
    same.types.seg_done = {
      w: 3,
      h: 2,
    };
    assert.equal(same.dss.drone.upgrade(S_ADDR, K_ADDR).ok, true);

    refuse((w) => { w.tree.b.state = 'available'; }, 'not_open');
    refuse(taskOnS, 'already');
    // 区块没开排在已有任务之前；已有任务排在来源之前
    refuse((w) => { taskOnS(w); w.tree.b.state = 'available'; }, 'not_open');
    refuse(taskOnS, 'already', S_ADDR, null);
    const noSource = refuse(() => {}, 'no_source', S_ADDR, null);
    assert.deepEqual(noSource.calls.send, []);
    const missing = refuse((w) => {
      w.sendResult = (opts) => (opts.dryRun ? {
        ok: false,
        reason: 'missing_items',
      } : {
        ok: true,
        freight: 0,
      });
      setDrones(w, 'work_drone', 5);
    }, 'missing_items');
    assert.deepEqual(missing.calls.spend, []);
    const few = refuse((w) => { setDrones(w, 'work_drone', 5); w.spendOk = false; }, 'no_work_drone');
    assert.deepEqual(few.calls.spend, []);
    const broke = refuse((w) => { w.spendOk = false; }, 'compute');
    assert.deepEqual(broke.calls.spend, [[500000, 'drone']]);

    // 定义写错（读条天数不是正整数）：在动任何东西之前就抛
    const zeroDays = world();
    zeroDays.types.seg_t.upgrade.days = 0;
    throwsName(() => zeroDays.dss.drone.upgrade(S_ADDR, K_ADDR), 'RangeError');
    untouched(zeroDays, 0);
    assert.deepEqual(zeroDays.calls.send, []);
    assert.deepEqual(zeroDays.calls.spend, []);

    // 试算通过、正式付材料却被拒：不排任务，原因交回
    const lost = world();
    lost.sendResult = (opts) => (opts.dryRun ? {
      ok: true,
      freight: 0,
    } : {
      ok: false,
      reason: 'missing_items',
    });
    assert.deepEqual(plain(lost.dss.drone.upgrade(S_ADDR, K_ADDR)), refused('missing_items'));
    assert.deepEqual(plain(lost.dss.task.list('b')), []);

    // 不要材料也不要算力的升级：不给 from 也行，不调 send 与 spend
    const free = world();
    free.types.seg_free = {
      w: 1,
      h: 1,
      upgrade: {
        cost: {},
        tokens: 0,
        days: 3,
        to: null,
      },
    };
    free.put('b', 'seg_free', 20, 20);
    const r = free.dss.drone.upgrade(addrAt(20, 20));
    assert.equal(r.ok, true);
    assert.equal(free.dss.task.get('b', r.task).endDay, 13);
    assert.deepEqual(free.calls.send, []);
    assert.deepEqual(free.calls.spend, []);
  });

  test('任务与作业随存档往返并读档后照常结算', () => {
    const w = withRecipes(world());
    const { dss } = w;
    addTask(dss, 'b', 'maintain', [6, 1], 3);
    assert.equal(dss.job.operate(T_ADDR).end, 15);
    const work = plain(dss.drone.work('b'));
    const cargo = plain(dss.drone.cargo('b'));
    assert.equal(work.used, 4);
    assert.equal(cargo.used, 1);

    w.roundtrip();
    dss.emit('load', {
      version: 1,
    });
    assert.deepEqual(w.of('jobdone'), []);
    assert.deepEqual(plain(dss.drone.work('b')), work);
    assert.deepEqual(plain(dss.drone.cargo('b')), cargo);
    w.day(13);
    assert.deepEqual(w.calls.maintain, [M_ADDR]);
    assert.deepEqual(w.of('jobdone'), []);
    w.day(15);
    assert.deepEqual(w.of('jobdone').map((p) => p.type), ['kiln']);
    assert.deepEqual(plain(w.T.job.out), {
      metal: 1,
    });
  });

  test('开工产出取按格产出', () => {
    const w = withRecipes(world());
    const { dss } = w;
    w.types.miner_t = {
      w: 2,
      h: 2,
      hp: 5,
      buildDays: 5,
      cost: {
        metal: 10,
      },
      yieldTag: 'vein',
    };
    const R = w.put('b', 'miner_t', 20, 1);
    const R_ADDR = addrAt(20, 1);
    dss.recipe.register('miner_t', { tokens: 5000, in: {}, out: {} });
    const mixed = {
      ore: 2,
      rare_ore: 2,
    };
    w.yields['b:20,1'] = {
      ...mixed,
    };
    assert.equal(dss.job.operate(addrAt(21, 2)).ok, true);
    assert.deepEqual(plain(R.job.out), mixed);
    assert.deepEqual(plain(R.job.in), {});
    assert.deepEqual(w.of('jobstart')[0].out, mixed);
    assert.deepEqual(w.calls.yieldOut, [[R_ADDR, {}]]);
    assert.deepEqual(w.calls.plan, [[5000, 'job']]);
    assert.equal(dss.drone.cargo('b').used, 1);

    // 对照：没有按格产出的机器，产出就是配方 out
    assert.equal(dss.job.operate(M_ADDR).ok, true);
    assert.deepEqual(plain(w.M.job.out), {
      metal: 2,
    });
    assert.deepEqual(w.calls.yieldOut[1], [M_ADDR, { metal: 2 }]);
    assert.equal(w.calls.plan.length, 2);

    dss.time.day = 30;
    w.yields['b:20,1'] = null;
    assert.deepEqual(plain(dss.job.operate(R_ADDR)), refused('no_yield', { collected: mixed }));
    assert.equal(R.job, undefined);
    assert.equal(w.has('rare_ore'), 2);
    assert.equal(w.calls.plan.length, 2);
    assert.deepEqual(w.calls.take, [{}, { ore: 4 }]);
  });

  test('配方的 ID 就是机器类型且带运行方式', () => {
    const w = withRecipes(world());
    const { dss, logs } = w;
    const pick = (r) => [r.id, r.mode, r.days, r.tokens];
    assert.equal(dss.recipe.of('smelter'), dss.recipe.get('smelter'));
    assert.deepEqual(pick(dss.recipe.of('smelter')), ['smelter', 'month', 0, 10000]);
    assert.deepEqual(pick(dss.recipe.of('kiln')), ['kiln', 'timer', 3, 3000]);
    assert.equal(dss.recipe.register('free_m', { out: { ore: 1 } }).tokens, 0);
    assert.equal(dss.recipe.has('free_m'), true);
    assert.equal(dss.recipe.has('no_such_machine'), false);

    // 改配方之前先开工：配方只在开工时读
    assert.equal(dss.job.operate(M_ADDR).ok, true);
    const mJob = plain(w.M.job);

    assert.deepEqual(logs.warn, []);
    dss.recipe.register('smelter', { in: { ore: 1 }, out: { metal: 1 } });
    assert.deepEqual(plain(dss.recipe.of('smelter').in), {
      ore: 1,
    });
    assert.deepEqual(plain(dss.recipe.ids()), ['smelter', 'kiln', 'free_m']);
    assert.equal(logs.warn.filter((a) => String(a[0]).includes('smelter')).length, 1);
    assert.equal(dss.recipe.of('no_such_machine'), undefined);
    assert.deepEqual(plain(dss.recipe.register('future_machine', { out: { ore: 1 } }).in), {});

    throwsName(() => dss.recipe.register('r_bad1', { out: [1] }), 'TypeError');
    throwsName(() => dss.recipe.register('r_bad2', { in: 3 }), 'TypeError');
    throwsName(() => dss.recipe.register('r_bad3', { mode: 'weekly' }), 'TypeError');
    throwsName(() => dss.recipe.register('r_bad4', { mode: 'timer', days: 'x' }), 'TypeError');
    throwsName(() => dss.recipe.register('r_bad5', { tokens: 'x' }), 'TypeError');
    throwsName(() => dss.recipe.register('r_bad6', { tokens: -1 }), 'RangeError');
    throwsName(() => dss.recipe.register('r_bad7', { tokens: 1.5 }), 'RangeError');
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      assert.equal(dss.recipe.has('r_bad' + n), false, 'r_bad' + n);
    }

    dss.recipe.set('smelter', 'mode', 'timer');
    dss.recipe.set('smelter', 'days', 2);
    dss.recipe.set('smelter', 'tokens', 8000);
    assert.deepEqual(pick(dss.recipe.of('smelter')), ['smelter', 'timer', 2, 8000]);
    assert.deepEqual(plain(w.M.job), mJob);
    assert.deepEqual(mJob, smeltJob(10, 30));
  });
});

describe('@P2', () => {
  test('拆区块时不动任务', () => {
    const w = world();
    const { dss } = w;
    addTask(dss, 'b', 'maintain', [6, 1], 5);
    addTask(dss, 'b', 'build', [0, 0], 5);
    const before = plain(dss.task.list('b'));
    dss.emit('unbuild', {
      block: 'b',
      x: 0,
      y: 0,
      type: 'factory_t',
      returned: {},
      destroyed: {},
      via: 'block',
    });
    assert.deepEqual(plain(dss.task.list('b')), before);
    assert.equal(before.length, 2);
    assert.deepEqual(w.of('taskcancel'), []);
    assert.equal(w.of('taskstart').length, 2);
  });

  test('核心转移后任务坐标随之改写', () => {
    const w = world();
    const { dss } = w;
    dss.task.register('probe', { done: () => true });
    const mk = (block, kind, at) => addTask(dss, block, kind, at, 20);
    const build = mk('b', 'build', [9, 9]);
    const maintain = mk('b', 'maintain', [6, 1]);
    const upgrade = mk('b', 'upgrade', [0, 5]);
    // 最近反例：别的区块里坐标相同的任务不动
    const far = mk('c', 'probe', [9, 9]);
    w.M.job = smeltJob(10, 30);
    const to = [5, 5];
    dss.emit('buildmove', {
      block: 'b',
      type: 'core_t',
      from: [9, 9],
      to,
    });
    to[0] = 99;
    const at = (block, id) => plain(dss.task.get(block, id).at);
    assert.deepEqual(at('b', build), [5, 5]);
    assert.deepEqual(at('b', maintain), [6, 1]);
    assert.deepEqual(at('b', upgrade), [0, 5]);
    assert.deepEqual(at('c', far), [9, 9]);
    for (const id of [build, maintain, upgrade]) {
      assert.equal(dss.task.get('b', id).endDay, 30, id);
    }
    assert.equal(w.M.job.end, 30);
    // 改写的是存档里的任务本身，且不与事件 payload 共用数组
    assert.deepEqual(plain(w.tree.b.tasks[build].at), [5, 5]);
    assert.deepEqual(w.of('taskcancel'), []);
    assert.equal(w.of('taskstart').length, 4);
  });

  test('无人机的特殊标签与区块标签共用一套登记', () => {
    const base = load(['00-core']);
    const { dss } = load(['00-core', '60-drone']);
    assert.equal(base.dss.tag.has('off_grid'), false);
    assert.equal(dss.tag.has('off_grid'), true);
    assert.equal(typeof dss.tag.get('off_grid').name, 'string');
    for (const name of ['register', 'add', 'list', 'slots', 'repair', 'pop', 'supply']) {
      assert.equal(typeof dss.drone[name], 'undefined', 'dss.drone.' + name);
    }
    assert.equal(typeof dss.recipe.produce, 'undefined');
    assert.equal(typeof dss.job.operate, 'function');
    assert.equal(typeof dss.job.progress, 'function');
    const added = Object.keys(dss.cfg).filter((k) => !(k in base.dss.cfg)).sort();
    assert.deepEqual(added, ['maintainDaysPercent', 'maintainTokensPerDay']);
  });
});

/**
 * 邻接表：一个语义只有一个入口。每行＝[语义, 允许出现这种写法的函数（入口）, 判据（对非注释源码行逐行匹配）, 反例（写在别的函数里即红）]。
 * 改了路径就同批改这张表：表里没列的函数用了这种写法＝红；表里列了、函数里已经没有这种写法＝红。
 */
const ENTRIES = [
  ['读写区块任务表本体', ['dss.task.rows', 'dss.task.add'], /\.tasks\b/, 'return dss.place.node(block).tasks;'],
  ['读写任务种类登记表', ['dss.task.register', 'dss.task.def', 'dss.task.known', 'dss.task.ids'], /dss\.task\.table\./, 'return dss.task.table.get(kind);'],
  ['对未登记的任务种类告警', ['dss.task.checkKinds'], /warnOnce\('task:/, "dss.warnOnce('task:' + kind, kind);"],
  ['算读条进度', ['dss.task.elapsed'], /Math\.min\(1, Math\.max\(0/, 'return Math.min(1, Math.max(0, a / b));'],
  ['按锚格比对任务', ['dss.task.list'], /\.at\[[01]\] [!=]==/, 'if (t.at[0] === x) {}'],
  ['发 taskstart', ['dss.task.add'], /emit\('taskstart'/, "dss.emit('taskstart', {});"],
  ['发 taskcancel', ['dss.task.cancel'], /emit\('taskcancel'/, "dss.emit('taskcancel', {});"],
  ['发 taskdone 与 taskblocked', ['dss.task.settle'], /emit\('task(done|blocked)'/, "dss.emit('taskdone', {});"],
  ['发 jobcollect', ['dss.job.collectFrom'], /emit\('jobcollect'/, "dss.emit('jobcollect', {});"],
  ['发 jobstart', ['dss.job.startOn'], /emit\('jobstart'/, "dss.emit('jobstart', {});"],
  ['发 jobdone', ['dss.job.announce'], /emit\('jobdone'/, "dss.emit('jobdone', {});"],
  ['写入与删除作业', ['dss.job.startOn', 'dss.job.collectFrom'], /\.obj\.job = |delete \w+\.obj\.job/, 'delete b.obj.job;'],
  ['算月作业结束日', ['dss.job.monthEnd'], /dss\.cfg\.daysPerMonth/, 'return day + dss.cfg.daysPerMonth;'],
  ['预支下月算力', ['dss.job.startOn'], /dss\.compute\.plan\(/, "dss.compute.plan(1, 'job');"],
  ['当场花本月算力', ['dss.drone.payTokens'], /dss\.compute\.spend\(/, "dss.compute.spend(1, 'drone');"],
  ['拼地址', ['dss.drone.addr'], /^\s*x[,:]/, '    x: b.x,'],
  ['按地址取建筑记录', ['dss.drone.site', 'dss.job.progress'], /dss\.build\.get\(/, 'const b = dss.build.get(addr);'],
  ['取本区块核心', ['dss.drone.coreBox'], /dss\.wormhole\.coreOf\(/, 'const core = dss.wormhole.coreOf(block);'],
  ['抄清单去 undefined', ['dss.drone.copyItems'], /items\[id\]/, 'if (items[id] !== undefined) {}'],
  ['拼拒绝结果', ['dss.drone.refusal'], /ok: false/, '    ok: false,'],
  ['拼无人机占用三元组', ['dss.drone.fleet'], /^\s*free: /, '    free: Math.max(0, total - used),'],
  ['按任务求无人机占用', ['dss.drone.taskNeed'], /dss\.drone\.anchorType\(/, 'const type = dss.drone.anchorType(block, t.at);'],
  ['算维护天数', ['dss.drone.maintainDays'], /dss\.cfg\.maintainDaysPercent(?! =)/, 'return n * dss.cfg.maintainDaysPercent;'],
  ['算维护算力', ['dss.drone.maintain'], /dss\.cfg\.maintainTokensPerDay(?! =)/, 'return n * dss.cfg.maintainTokensPerDay;'],
  ['校验升级定义', ['dss.drone.upgradeDays'], /'upgrade\.(to|days)'/, "return dss.build.field(type, 'upgrade.days');"],
  ['经虫洞付材料', ['dss.drone.upgrade'], /dss\.wormhole\.send\(/, 'dss.wormhole.send(from, dst, cost, {});'],
  ['读写配方登记表', ['dss.recipe.register', 'dss.recipe.get', 'dss.recipe.has', 'dss.recipe.ids', 'dss.recipe.set'], /dss\.recipe\.table\./, 'return dss.recipe.table.get(id);'],
  ['按机器取配方', ['dss.recipe.of'], /dss\.recipe\.get\(/, 'return dss.recipe.get(type);'],
];

/**
 * 跨块依赖的允许边（定义集合，不是豁免）：模块 → 允许的成员，'*' 为整个模块。
 * 出处：final/interfaces.md §11.6「依赖」一行，加 §1 的全局件（cfg、registry、on、emit）。
 * place.list 不在 §11.6 那一行里：§11.1 的 dss.task.all 要「按地点登记顺序」枚举区块，只有 dss.place.list 能枚举；已交协调者裁。
 */
const EDGES = {
  place: ['node', 'touch', 'reveal', 'state', 'list'],
  build: ['get', 'list', 'known', 'field', 'container', 'isWorking', 'isBuilt', 'finish', 'maintain', 'finishUpgrade', 'distanceFactor', 'buildDays', 'yieldOut'],
  item: '*',
  wormhole: ['coreOf', 'send'],
  compute: ['spend', 'plan'],
  time: ['day'],
  tag: '*',
  cfg: '*',
  task: '*',
  drone: '*',
  job: '*',
  recipe: '*',
};

/** dss 上直接挂的全局函数里，本块可以调的。 */
const GLOBALS = ['registry', 'on', 'emit', 'uid', 'warnOnce'];

/**
 * 把源文件切成非注释的代码行，每行带所在的公开函数名（不在任何公开函数里的记 '（顶层）'）。
 * @param {string} text
 * @returns {Array<{ n: number, fn: string, code: string }>}
 */
function codeLines(text) {
  const out = [];
  let fn = '（顶层）';
  text.split('\n').forEach((raw, i) => {
    const open = raw.match(/^(dss\.\w+\.\w+) = function\b/);
    if (open) {
      fn = open[1];
    }
    if (!/^\s*(\/\/|\/\*|\*)/.test(raw)) {
      out.push({
        n: i + 1,
        fn,
        code: raw,
      });
    }
    if (raw === '};') {
      fn = '（顶层）';
    }
  });
  return out;
}

/**
 * 按邻接表查源文件。
 * @param {string} text
 * @returns {string[]} 违规清单，空＝源码与表一致
 */
function checkEntries(text) {
  const bad = [];
  const lines = codeLines(text);
  for (const [name, allowed, re] of ENTRIES) {
    const users = lines.filter((l) => re.test(l.code));
    for (const l of users) {
      if (!allowed.includes(l.fn)) {
        bad.push('语义「' + name + '」绕过入口：' + l.fn + ' 第 ' + l.n + ' 行');
      }
    }
    for (const fn of allowed) {
      if (!users.some((l) => l.fn === fn)) {
        bad.push('语义「' + name + '」表有源无：' + fn);
      }
    }
  }
  return bad;
}

/**
 * 查源文件里对 dss 的调用是否都在允许边内。
 * @param {string} text
 * @returns {string[]} 违规清单
 */
function checkEdges(text) {
  const bad = [];
  for (const l of codeLines(text)) {
    for (const m of l.code.matchAll(/\bdss\.([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*))?/g)) {
      const [, mod, member] = m;
      const allowed = Object.prototype.hasOwnProperty.call(EDGES, mod) ? EDGES[mod] : null;
      const ok = allowed === null ? GLOBALS.includes(mod) && member === undefined : allowed === '*' || member === undefined || allowed.includes(member);
      if (!ok) {
        bad.push('不在允许边内：dss.' + mod + (member ? '.' + member : '') + ' 第 ' + l.n + ' 行');
      }
    }
  }
  return bad;
}

describe('@结构', () => {
  const text = fs.readFileSync(path.join(ROOT, 'js', '60-drone.js'), 'utf8');

  test('同一语义只走一条路径', () => {
    assert.deepEqual(checkEntries(text), []);
    for (const [name, allowed, re, sample] of ENTRIES) {
      assert.match(sample, re, '反例不合判据：' + name);
      // 在别的函数里再写一遍：必红
      const bypass = checkEntries(text + '\ndss.drone.intruder = function () {\n' + sample + '\n};\n');
      assert.equal(bypass.filter((b) => b.startsWith('语义「' + name + '」绕过入口：dss.drone.intruder')).length, 1, '绕过未被报出：' + name);
      // 入口改了名而表没跟着改：必红
      for (const fn of allowed) {
        const moved = checkEntries(text.replace('\n' + fn + ' = function', '\n' + fn + 'Moved = function'));
        assert.ok(moved.includes('语义「' + name + '」表有源无：' + fn), '表源不一致未被报出：' + name + ' ' + fn);
      }
    }
    // 注释里提到这些写法不算
    assert.deepEqual(checkEntries(text + "\n// dss.compute.spend(1, 'drone');\n/**\n * { ok: false }\n */\n"), []);
  });

  test('跨块调用只走约定的依赖边', () => {
    assert.deepEqual(checkEdges(text), []);
    const bads = [
      'dss.grid.distance(a, b);',
      'dss.build.wear(addr);',
      'dss.build.def(type);',
      'dss.place.open(block);',
      'dss.compute.refund(1);',
      'dss.save.write();',
      'dss.boot();',
    ];
    for (const line of bads) {
      assert.equal(checkEdges(line).length, 1, '反例未被报出：' + line);
    }
    const goods = [
      "dss.build.field(type, 'w');",
      'dss.item.addMany(box, items);',
      "dss.emit('jobdone', {});",
      'if (dss.time.day < job.end && dss.cfg.anything) {}',
      '// dss.grid.distance(a, b);',
    ];
    for (const line of goods) {
      assert.deepEqual(checkEdges(line), [], '正例误报：' + line);
    }
  });
});
