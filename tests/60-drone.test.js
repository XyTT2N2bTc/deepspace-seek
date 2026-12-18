// @ts-check
// [模块职责] 块 E（js/60-drone.js）的单测：任务表、两种无人机占用、点击机器作业、维护、升级与配方。
// [写法] 每个 test 名＝验收场景标题；只载入 00-core 与 60-drone，别块（place、build、item、wormhole、compute、time、grid）一律用下面 world() 里的替身。
// [覆盖与扩展点] 后人改了 E 的行为导致旧测试变红时，用 if (0) { 与 } 把旧 test 包起来，再在文件末尾追加新 test；不要改写旧行（0 删除）。
// 档位分组：describe('@P0' / '@P1' / '@P2')，可用 node --test --test-name-pattern="@P0" "tests/60-drone.test.js" 单跑一档。
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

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

const K_ADDR = {
  block: 'b',
  x: 9,
  y: 9,
};
const M_ADDR = {
  block: 'b',
  x: 6,
  y: 1,
};
const T_ADDR = {
  block: 'b',
  x: 12,
  y: 1,
};
const S_ADDR = {
  block: 'b',
  x: 0,
  y: 5,
};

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
    const id = dss.task.add('b', {
      kind: 'probe',
      at: [6, 1],
      days: 3,
    });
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
    const t = dss.task.add('b', {
      kind: 'probe',
      at: [6, 1],
      days: 4,
    });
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
    const t = dss.task.add('b', {
      kind: 'probe',
      at: [6, 1],
      days: 2,
    });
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
    const mk = (days) => w2.dss.task.add('b', {
      kind: 'probe',
      at: [6, 1],
      days,
    });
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
    dss.task.add('b', {
      kind: 'monthly',
      at: [6, 1],
      days: 20,
    });
    w.day(30);
    assert.equal(n, 0);
    assert.equal(dss.task.list('b').length, 1);
    // 按日的任务不在 month 事件里结算
    dss.task.add('b', {
      kind: 'probe',
      at: [6, 1],
      days: 1,
    });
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

    const mk = (kind, at, days) => dss.task.add('b', {
      kind,
      at,
      days,
    });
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

    const mk = (kind, at) => dss.task.add('b', {
      kind,
      at,
      days: 50,
    });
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
    const mk = (kind, at) => dss.task.add('b', {
      kind,
      at,
      days: 50,
    });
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
    dss.task.add('b', {
      kind: 'build',
      at: [3, 3],
      days: 2,
    });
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
      {
        block: 'b',
        x: 3,
        y: 3,
      },
    ]);
    assert.deepEqual(w.calls.reveal, ['h']);
    assert.deepEqual(plain(dss.task.list('b')), []);
    assert.deepEqual(w.of('taskdone').map((p) => p.kind), ['build', 'scan']);
  });
});
