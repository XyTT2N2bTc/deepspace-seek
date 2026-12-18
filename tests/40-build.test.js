// [模块职责] 块 D 建筑 js/40-build.js 的单测，并导出替身世界 world() 供 tests/45-wormhole.test.js 共用（替身只此一份）。
// [对照] 每个 test 名＝验收场景标题（规划者的 D.feature），档位见 scenario 的第一个参数。
// [替身] 载入真实的 00-core、30-item、40-build、45-wormhole；dss.grid、dss.place、dss.floor、dss.layer、dss.compute、dss.time、dss.task、dss.drone 用替身。
// [单一入口] 文末另有一个结构测试「块 D 单一入口邻接表与源码一致」：邻接表 SINGLE_ENTRY 逐行写明本块每个语义的唯一入口与全部调用方，
//   扫描 js/30-item.js、js/40-build.js、js/45-wormhole.js 的源文本核对；表与源码不一致即红。
// [覆盖与扩展点] 测试同受 0 删除约束：行为改了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废。
//   后人在本块三个文件里给某个入口加了调用方：在本文件末尾追加一行 SINGLE_ENTRY.find((r) => r.entry === '入口').callers.push('新调用方');
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, ROOT } = require('./_harness.js');

/** 记录的事件名（块 D 发出的全部事件）。 */
const EVENTS = [
  'build',
  'buildready',
  'wormhole',
  'unbuild',
  'buildmove',
  'blockremove',
  'buildstop',
  'buildmaintain',
  'buildupgrade',
  'buildcharge',
];

/**
 * 登记一个验收场景；档位只作标记（grep 用），测试名就是场景标题。
 * @param {'@P0'|'@P1'|'@P2'} tier
 * @param {string} title
 * @param {() => void} fn
 */
function scenario(tier, title, fn) {
  test(title, fn);
}

/** 拒绝结果取原因，其余原样返回（场景里「返回 'x'」的简写）。 */
function reason(r) {
  return r && r.ok === false ? r.reason : r;
}

/** 地址简写。 */
function at(block, x, y) {
  return { block, x, y };
}

/**
 * 造一个替身世界并完成场景 Background：
 * 标签 vacuum、low_gravity、station、powered；物品 ore（stack 10）与 metal；建筑 core_t 与 mill；
 * 区块 b、b2（天体 P，已开，各有一座 core_t：b 在 (9,9)，b2 在 (0,0)）、a（P，available，无核心）、h（P，hidden）；dss.time.day 为 10。
 * @returns {any} fx：dss、logs、calls（替身收到的调用）、timeline（事件与 open/close 的先后）与各项可调的替身数据
 */
function world() {
  const env = load(['00-core', '30-item', '40-build', '45-wormhole']);
  const dss = env.dss;
  /** @type {any} */
  const fx = {
    dss,
    logs: env.logs,
    calls: {},
    timeline: [],
    places: {},
    state: {},
    touched: new Set(),
    sizes: {},
    cells: {},
    noFloor: {},
    floorAt: {},
    floors: { deck: {} },
    placeTags: {},
    cellTags: {},
    tagsAtOverride: {},
    spendResult: true,
    tasks: [],
    droneWork: {},
    droneCargo: {},
  };
  const CALLS = ['canPlace', 'put', 'clear', 'match', 'tagsAt', 'open', 'close', 'spend', 'taskAdd', 'work', 'cargo', 'workNeed', 'cargoNeed'];

  /** 清空调用记录、事件先后与日志（Background 做完后调一次，测试里也可再调）。 */
  fx.reset = function () {
    for (const k of CALLS) {
      fx.calls[k] = [];
    }
    fx.timeline.length = 0;
    fx.logs.warn.length = 0;
    fx.logs.error.length = 0;
  };
  fx.reset();

  /** 某事件的全部 payload（按发出顺序）。 */
  fx.events = function (name) {
    return fx.timeline.filter((t) => t.ev === name).map((t) => t.p);
  };
  for (const name of EVENTS) {
    dss.on(name, (p) => {
      fx.timeline.push({ ev: name, p: plain(p) });
    });
  }

  // —— 地点替身：登记表 get/list、状态、标签、open/close、node（只留块 D 产品代码与本块测试用到的成员）——
  fx.addPlace = function (id, def) {
    fx.places[id] = { state: 'hidden', ...def };
  };
  const key = (x, y) => x + ',' + y;
  const sizeOf = (block) => fx.sizes[block] || { w: 32, h: 32 };
  const needBlock = (id) => {
    if (!fx.places[id] || fx.places[id].kind !== 'block') {
      throw new TypeError('[替身] 不是区块：' + id);
    }
  };
  dss.place = {
    get: (id) => fx.places[id],
    list: (filter) => {
      const f = filter || {};
      return Object.keys(fx.places).filter((id) => {
        const d = fx.places[id];
        return (f.kind === undefined || d.kind === f.kind) && (f.parent === undefined || d.parent === f.parent);
      });
    },
    state: (id) => {
      if (!fx.places[id]) {
        throw new Error('[替身] 地点未登记：' + id);
      }
      return fx.state[id] || fx.places[id].state;
    },
    tags: (id) => (fx.placeTags[id] || []).slice(),
    node: (id) => (fx.touched.has(id) ? { state: dss.place.state(id) } : undefined),
    open: (id) => {
      fx.calls.open.push(id);
      fx.timeline.push({ call: 'open', id });
      if (dss.place.state(id) !== 'available' || dss.wormhole.coreOf(id) === null) {
        return false;
      }
      fx.touched.add(id);
      fx.state[id] = 'open';
      return true;
    },
    close: (id) => {
      fx.calls.close.push(id);
      fx.timeline.push({ call: 'close', id });
      if (dss.place.state(id) !== 'open') {
        return false;
      }
      fx.state[id] = 'available';
      delete fx.cells[id];
      return true;
    },
  };

  // —— 地板种类替身：缺省只有 deck，不带 yields ——
  dss.floor = {
    has: (id) => Object.prototype.hasOwnProperty.call(fx.floors, id),
    get: (id) => fx.floors[id],
  };

  // —— 网格替身：按 §7.3 语义的稀疏内存矩阵，cells[区块][层] 是 'x,y' → 格值 的 Map ——
  const layerMap = (block, layer, create) => {
    const byLayer = fx.cells[block] || (create ? (fx.cells[block] = {}) : {});
    return byLayer[layer] || (create ? (byLayer[layer] = new Map()) : new Map());
  };
  const inside = (block, x, y) => {
    const s = sizeOf(block);
    return x >= 0 && y >= 0 && x < s.w && y < s.h;
  };
  const hasFloor = (block, x, y) => inside(block, x, y) && !(fx.noFloor[block] && fx.noFloor[block].has(key(x, y)));
  const owner = (block, x, y, layer) => {
    const v = layerMap(block, layer, false).get(key(x, y));
    if (v === undefined || v === null) {
      return null;
    }
    return Array.isArray(v) ? { x: v[0], y: v[1] } : { x, y };
  };
  const canPlace = (block, x, y, w, h, opts) => {
    const o = opts || {};
    const layer = o.layer || 'building';
    for (let cy = y; cy < y + h; cy += 1) {
      for (let cx = x; cx < x + w; cx += 1) {
        if (!hasFloor(block, cx, cy)) {
          return false;
        }
        const own = owner(block, cx, cy, layer);
        if (own && !(o.ignore && own.x === o.ignore[0] && own.y === o.ignore[1])) {
          return false;
        }
      }
    }
    return true;
  };
  dss.grid = {
    get: (block, x, y, layer) => {
      needBlock(block);
      if (!inside(block, x, y)) {
        return undefined;
      }
      if (layer === 'floor') {
        return hasFloor(block, x, y) ? ((fx.floorAt[block] && fx.floorAt[block][key(x, y)]) || 'deck') : null;
      }
      if (!hasFloor(block, x, y)) {
        return undefined;
      }
      const v = layerMap(block, layer || 'building', false).get(key(x, y));
      return v === undefined ? null : v;
    },
    at: (block, x, y, layer) => {
      needBlock(block);
      const l = layer || 'building';
      const own = hasFloor(block, x, y) ? owner(block, x, y, l) : null;
      return own ? { x: own.x, y: own.y, obj: layerMap(block, l, false).get(key(own.x, own.y)) } : null;
    },
    canPlace: (block, x, y, w, h, opts) => {
      needBlock(block);
      fx.calls.canPlace.push({ block, x, y, w, h, layer: opts && opts.layer, ignore: opts && plain(opts.ignore) });
      if (![x, y, w, h].every(Number.isInteger) || w < 1 || h < 1) {
        throw new RangeError('[替身] canPlace 的参数须为整数且 w、h ≥ 1');
      }
      return canPlace(block, x, y, w, h, opts);
    },
    put: (block, x, y, w, h, obj, layer) => {
      needBlock(block);
      fx.calls.put.push({ block, x, y, w, h, layer });
      const l = layer || 'building';
      if (!canPlace(block, x, y, w, h, { layer: l })) {
        throw new Error('[替身] put 的位置放不下');
      }
      fx.touched.add(block);
      const m = layerMap(block, l, true);
      for (let cy = y; cy < y + h; cy += 1) {
        for (let cx = x; cx < x + w; cx += 1) {
          m.set(key(cx, cy), cx === x && cy === y ? obj : [x, y]);
        }
      }
    },
    clear: (block, x, y, layer) => {
      needBlock(block);
      fx.calls.clear.push({ block, x, y, layer });
      const l = layer || 'building';
      const own = owner(block, x, y, l);
      if (!own) {
        return null;
      }
      const m = layerMap(block, l, false);
      const obj = m.get(key(own.x, own.y));
      for (const [k, v] of Array.from(m.entries())) {
        if (v === obj || (Array.isArray(v) && v[0] === own.x && v[1] === own.y)) {
          m.delete(k);
        }
      }
      return obj;
    },
    each: (block, fn, layer) => {
      needBlock(block);
      const tops = [];
      for (const [k, v] of layerMap(block, layer || 'building', false).entries()) {
        if (!Array.isArray(v)) {
          const [x, y] = k.split(',').map(Number);
          tops.push({ x, y, obj: v });
        }
      }
      tops.sort((p, q) => p.y - q.y || p.x - q.x);
      for (const t of tops) {
        fn(t.obj, t.x, t.y);
      }
    },
    distance: (x1, y1, x2, y2) => Math.hypot(x1 - x2, y1 - y2),
  };

  // —— 层替身：整块同一组格子标签（缺省 ['station', 'low_gravity']），match 转调真实的 dss.tag.match ——
  const LAYERS = { floor: { tag: 'floor', generated: true }, building: { tag: 'building', generated: false } };
  const tagsOf = (block) => fx.cellTags[block] || ['station', 'low_gravity'];
  dss.layer = {
    has: (id) => Object.prototype.hasOwnProperty.call(LAYERS, id),
    get: (id) => LAYERS[id],
    match: (block, layers, x, y, w, h, rule) => {
      fx.calls.match.push({ block, layers: plain(layers), x, y, w, h, rule: plain(rule) });
      return dss.tag.match(tagsOf(block), { requires: [...rule.requires, ...rule.requiresAny], forbids: rule.forbids });
    },
    tagsAt: (block, layer, x, y) => {
      fx.calls.tagsAt.push({ block, layer, x, y });
      const over = fx.tagsAtOverride[block] && fx.tagsAtOverride[block][key(x, y)];
      return (over || [LAYERS[layer].tag, ...tagsOf(block)]).slice();
    },
  };

  // —— 算力、时间、任务、无人机替身 ——
  dss.compute = {
    spend: (n, why) => {
      fx.calls.spend.push([n, why]);
      return fx.spendResult;
    },
  };
  dss.time = { day: 10 };
  const taskFilter = (f) => (t) => (!f || f.kind === undefined || t.kind === f.kind)
    && (!f || f.at === undefined || (t.at[0] === f.at[0] && t.at[1] === f.at[1]));
  dss.task = {
    add: (block, spec) => {
      fx.calls.taskAdd.push({ block, spec: plain(spec) });
      const id = 'task_' + fx.calls.taskAdd.length;
      fx.tasks.push({ id, block, ...plain(spec), startDay: dss.time.day, endDay: dss.time.day + spec.days });
      return id;
    },
    list: (block, filter) => fx.tasks.filter((t) => t.block === block).filter(taskFilter(filter)),
    all: (filter) => fx.tasks.filter(taskFilter(filter)),
  };
  const plenty = { total: 99, used: 0, free: 99 };
  dss.drone = {
    work: (block) => {
      fx.calls.work.push(block);
      return { ...(fx.droneWork[block] || plenty) };
    },
    cargo: (block) => {
      fx.calls.cargo.push(block);
      return { ...(fx.droneCargo[block] || plenty) };
    },
    workNeed: (type) => {
      fx.calls.workNeed.push(type);
      return dss.build.field(type, 'core') ? 0 : dss.build.field(type, 'w') * dss.build.field(type, 'h');
    },
    cargoNeed: (type, items) => {
      fx.calls.cargoNeed.push([type, plain(items)]);
      if (dss.build.field(type, 'core')) {
        return 0;
      }
      const n = Object.values(items).reduce((s, v) => s + (v || 0), 0);
      return Math.max(1, Math.ceil(n / Math.max(1, dss.build.field(type, 'buildDays'))));
    },
  };

  // —— 小工具 ——
  /** 某区块虫洞核心的容器。 */
  fx.core = function (block) {
    return dss.build.container(dss.wormhole.coreOf(block));
  };
  /** 某格建筑的状态对象（活的，可直接改）。 */
  fx.obj = function (block, x, y) {
    return dss.build.get(at(block, x, y)).obj;
  };
  /** 免费放置并断言成功。 */
  fx.free = function (block, type, x, y) {
    const r = dss.build.place(block, type, x, y, { free: true });
    assert.equal(r.ok, true, '免费放置 ' + type + ' 应成功：' + JSON.stringify(r));
    return at(block, x, y);
  };
  /** 把容器填满 metal（每格 999）。 */
  fx.fill = function (c) {
    assert.equal(dss.item.add(c, 'metal', dss.item.space(c, 'metal')), 0);
  };
  /** 区块的全部建筑快照（比较「不变」用）。 */
  fx.snap = function (block) {
    return plain(dss.build.list({ block }).map((e) => ({ x: e.x, y: e.y, obj: e.obj })));
  };
  /** 把区块某一列（全部 y）的地板改成 id。 */
  fx.floorColumn = function (block, x, id) {
    fx.floorAt[block] = fx.floorAt[block] || {};
    for (let y = 0; y < sizeOf(block).h; y += 1) {
      fx.floorAt[block][key(x, y)] = id;
    }
  };
  /** 覆盖或恢复（tags 为 null）某格的 tagsAt 结果。 */
  fx.tagsAtCell = function (block, x, y, tags) {
    fx.tagsAtOverride[block] = fx.tagsAtOverride[block] || {};
    if (tags === null) {
      delete fx.tagsAtOverride[block][key(x, y)];
    } else {
      fx.tagsAtOverride[block][key(x, y)] = tags;
    }
  };
  /** 令某格没有地板（on 为假时恢复）。 */
  fx.hole = function (block, x, y, on) {
    fx.noFloor[block] = fx.noFloor[block] || new Set();
    if (on === false) {
      fx.noFloor[block].delete(key(x, y));
    } else {
      fx.noFloor[block].add(key(x, y));
    }
  };
  /** 日志里含某段文字的 warn 条数。 */
  fx.warns = function (text) {
    return fx.logs.warn.filter((a) => a.join(' ').includes(text)).length;
  };

  // —— Background ——
  dss.tag.register('vacuum', { name: '真空' });
  dss.tag.register('low_gravity', { name: '低重力' });
  dss.tag.register('station', { name: '空间站内部' });
  dss.tag.register('powered', { name: '电网整块覆盖' });
  dss.item.register('ore', { name: '矿石', stack: 10 });
  dss.item.register('metal', { name: '金属' });
  dss.build.extend('building_template', 'core_t', {
    cat: 'logistics',
    core: true,
    noRemove: true,
    hp: 0,
    slots: 4,
    cost: {
      metal: 3,
    },
    tokens: 1,
  });
  dss.build.extend('building_template', 'mill', {
    cat: 'processing',
    w: 2,
    h: 2,
    slots: 2,
    hp: 5,
    cost: {
      ore: 2,
    },
    tokens: 1,
    buildDays: 2,
  });
  fx.addPlace('s1', { kind: 'sector', parent: null });
  fx.addPlace('y1', { kind: 'system', parent: 's1' });
  fx.addPlace('P', { kind: 'body', parent: 'y1' });
  fx.addPlace('Q', { kind: 'body', parent: 'y1' });
  fx.addPlace('b', { kind: 'block', parent: 'P', state: 'open' });
  fx.addPlace('b2', { kind: 'block', parent: 'P', state: 'open' });
  fx.addPlace('a', { kind: 'block', parent: 'P', state: 'available' });
  fx.addPlace('h', { kind: 'block', parent: 'P', state: 'hidden' });
  fx.free('b', 'core_t', 9, 9);
  fx.free('b2', 'core_t', 0, 0);
  assert.equal(dss.cfg.buildFactorTiles, 64);
  fx.reset();
  return fx;
}

module.exports = {
  world,
  scenario,
  reason,
  at,
};

/** 本文件的全部验收场景；被 tests/45-wormhole.test.js 当作替身库载入时不登记（见文末）。 */
function scenarios() {
  scenario('@P0', '框架模板只列非零缺省与描述字段且直接登记的定义原样存入', () => {
    const { dss } = world();
    const build = dss.build;
    const tpl = plain(build.def('building_template'));
    assert.deepEqual(tpl, {
      id: 'building_template',
      template: true,
      sprite: 'placeholder',
      cat: 'production',
      name: '建筑模板',
      desc: '',
      w: 1,
      h: 1,
      tokens: 5000,
      buildDays: 1,
      hp: 30,
      wear: 1,
      layer: 'building',
      readLayers: ['floor'],
    });
    const absent = [
      'cost', 'slots', 'noRemove', 'core', 'scan', 'compute', 'load', 'powerCap', 'powerUse', 'powerGen', 'battery', 'powerRange', 'laserRate',
      'pack', 'unpack', 'tags', 'requires', 'forbids', 'upgrade', 'yieldTag', 'input', 'taskWear', 'droneSlots', 'factory', 'icon', 'pop',
    ];
    for (const k of absent) {
      assert.equal(Object.prototype.hasOwnProperty.call(tpl, k), false, k);
    }
    assert.equal(dss.tag.has('no_remove_block'), true);
    const box = build.register('box', { template: true, cat: 'logistics', slots: 4 });
    assert.equal(box, build.registry.get('box'));
    assert.deepEqual(plain(build.def('box')), { id: 'box', template: true, cat: 'logistics', slots: 4 });
    assert.throws(() => build.register('bad', { cat: 'magic' }), { name: 'TypeError' });
    assert.throws(() => build.register('bad2', { cat: 'decor', w: 0, h: 1 }), { name: 'TypeError' });
    assert.throws(() => build.register('bad3', { cat: 'decor', w: 1, h: 1, upgrade: 3 }), { name: 'TypeError' });
    assert.throws(() => build.register('bad4', { cat: 'decor', yieldTag: 3 }), { name: 'TypeError' });
    assert.equal(build.known('bad'), false);
    assert.throws(() => build.register('bad_days', { upgrade: { days: 0, to: null } }), { name: 'TypeError' });
    assert.equal(build.extend('building_template', 'deco_x', { cat: 'decor', comfort: 3 }).comfort, 3);
    assert.equal(build.known('deco_x'), true);
    assert.deepEqual(plain(build.ids()), ['building_template', 'core_t', 'mill', 'box', 'deco_x']);
  });

  scenario('@P0', '没写的字段经唯一入口读作零值', () => {
    const { dss } = world();
    const build = dss.build;
    build.extend('building_template', 'plain_b', { cat: 'decor' });
    assert.equal(build.field('plain_b', 'hp'), 30);
    for (const k of ['slots', 'compute', 'load', 'powerRange', 'laserRate', 'pack', 'unpack']) {
      assert.equal(build.field('plain_b', k), 0, k);
    }
    assert.equal(build.field('plain_b', 'tokens'), 5000);
    for (const k of ['core', 'noRemove', 'scan', 'battery']) {
      assert.equal(build.field('plain_b', k), false, k);
    }
    for (const k of ['tags', 'requires', 'forbids']) {
      assert.deepEqual(plain(build.field('plain_b', k)), [], k);
    }
    assert.deepEqual(plain(build.field('plain_b', 'cost')), {});
    assert.equal(build.field('plain_b', 'upgrade'), null);
    assert.equal(build.field('plain_b', 'yieldTag'), '');
    assert.equal(build.field('plain_b', 'desc'), '');
    assert.equal(Object.prototype.hasOwnProperty.call(build.def('plain_b'), 'desc'), true);
    assert.equal(build.def('plain_b').desc, '');
    build.set('plain_b', 'desc', '旧站的残骸');
    assert.equal(build.field('plain_b', 'desc'), '旧站的残骸');
    assert.equal(build.field('building_template', 'desc'), '');
    assert.equal(build.field('plain_b', 'cost.metal'), 0);
    assert.equal(build.field('plain_b', 'upgrade.days'), 0);
    assert.deepEqual(plain(build.field('plain_b', 'upgrade.cost')), {});
    assert.equal(build.field('plain_b', 'upgrade.to'), null);
    assert.equal(build.field('nope', 'hp'), 0);
    assert.deepEqual(plain(build.field('nope', 'tags')), []);
    assert.equal(build.field('plain_b', 'comfort'), 0);
    const t1 = build.field('plain_b', 'tags');
    const t2 = build.field('plain_b', 'tags');
    assert.notEqual(t1, t2);
    t1.push('x');
    assert.deepEqual(plain(build.field('plain_b', 'tags')), []);
    assert.deepEqual(plain(build.field('mill', 'cost')), { ore: 2 });
    assert.equal(build.field('mill', 'cost.ore'), 2);
    assert.equal(build.field('core_t', 'core'), true);
    assert.throws(() => build.field('plain_b', ''), { name: 'TypeError' });
    assert.throws(() => build.field('plain_b', 3), { name: 'TypeError' });
    dss.build.zero.shield = false;
    build.extend('building_template', 'plain_c', { cat: 'decor' });
    assert.equal(build.field('plain_c', 'shield'), false);
    assert.equal(build.field('mill', 'shield'), false);
    build.register('raw_b', { cat: 'decor', w: 1, h: 1, layer: 'building', readLayers: ['floor'] });
    assert.equal(build.field('raw_b', 'hp'), 0);
    assert.equal(build.field('raw_b', 'tokens'), 0);
    assert.deepEqual(plain(build.field('raw_b', 'cost')), {});
    assert.equal(build.field('raw_b', 'desc'), '');
  });

  scenario('@P0', '写零的字段不生效', () => {
    const fx = world();
    const { dss } = fx;
    dss.build.extend('building_template', 'z_b', {
      cat: 'decor',
      hp: 0,
      tokens: 0,
      slots: 0,
      scan: false,
      cost: {},
    });
    const sent = [];
    dss.wormhole.send = ((old) => function (...a) {
      sent.push(plain(a[3]));
      return old.apply(this, a);
    })(dss.wormhole.send);
    const r = dss.build.place('b', 'z_b', 0, 0, { from: dss.wormhole.coreOf('b') });
    assert.equal(r.ok, true);
    assert.equal(fx.calls.spend.length, 0);
    assert.deepEqual(sent.filter((o) => o.purpose === 'build'), []);
    const z = at('b', 0, 0);
    assert.equal(dss.build.finish(z), true);
    assert.equal(dss.build.container(z), null);
    assert.equal(dss.build.wear(z, 1), false);
    assert.equal(fx.obj('b', 0, 0).hp, 0);
    assert.equal(dss.build.maintain(z), false);
    assert.equal(reason(dss.build.scan(z, 'h')), 'not_scanner');
    assert.equal(dss.build.finishUpgrade(z), false);
    // 对照（最近反例）：写了非零值的照常生效
    const mill = fx.free('b', 'mill', 4, 4);
    assert.equal(dss.build.wear(mill, 1), true);
    assert.equal(fx.obj('b', 4, 4).hp, 4);
    assert.notEqual(fx.core('b'), null);
    assert.equal(fx.core('b').slots, 4);
  });

  scenario('@P0', '宽高读作零时放置抛错', () => {
    const fx = world();
    const { dss } = fx;
    dss.build.register('nowh', { cat: 'decor', layer: 'building', readLayers: ['floor'] });
    assert.throws(() => dss.build.place('b', 'nowh', 0, 0, { free: true }), { name: 'Error' });
    assert.equal(fx.calls.put.length, 0);
    dss.build.register('okwh', { cat: 'decor', layer: 'building', readLayers: ['floor'], w: 1, h: 1 });
    assert.equal(dss.build.place('b', 'okwh', 0, 0, { free: true }).ok, true);
  });

  /** 第十三轮的采矿机与对照机器：miner_t 读 vein，mill2 不写 yieldTag；区块 b 的格子标签改为 ['rock', 'vein']。 */
  function miners(fx) {
    const { dss } = fx;
    dss.build.extend('building_template', 'miner_t', {
      cat: 'production',
      w: 2,
      h: 2,
      requiresAny: ['vein'],
      yieldTag: 'vein',
    });
    dss.build.extend('building_template', 'mill2', {
      cat: 'processing',
      w: 2,
      h: 2,
    });
    fx.cellTags.b = ['rock', 'vein'];
    fx.free('b', 'miner_t', 20, 20);
    fx.free('b', 'mill2', 24, 20);
  }
  const MINER_CELLS = [[20, 20], [21, 20], [20, 21], [21, 21]];

  scenario('@P1', '产量倍数按占格中带指定标签的格数', () => {
    const fx = world();
    const { dss } = fx;
    miners(fx);
    fx.reset();
    assert.equal(dss.build.yieldCount(at('b', 21, 21)), 4);
    const seen = fx.calls.tagsAt.map((c) => [c.block, c.layer, c.x, c.y].join(' ')).sort();
    assert.deepEqual(seen, ['b floor 20 20', 'b floor 20 21', 'b floor 21 20', 'b floor 21 21']);
    assert.equal(dss.build.yieldCount(at('b', 24, 20)), 1);
    for (const [x, y] of MINER_CELLS.slice(0, 3)) {
      fx.tagsAtCell('b', x, y, ['floor', 'rock']);
    }
    assert.equal(dss.build.yieldCount(at('b', 20, 20)), 1);
    fx.tagsAtCell('b', 21, 21, ['floor', 'rock']);
    fx.tagsAtCell('b', 21, 20, null);
    assert.deepEqual(plain(dss.build.yieldCells(at('b', 20, 20))), [[21, 20]]);
    assert.equal(dss.build.yieldCount(at('b', 0, 0)), 0);
  });

  scenario('@P1', '按格产出取每格地板的产出相加且混压两样都出', () => {
    const fx = world();
    const { dss } = fx;
    fx.floors.vein_a = { yields: { ore: 1 } };
    fx.floors.vein_b = { yields: { rare_ore: 1 } };
    fx.floors.bare_v = {};
    fx.floorColumn('b', 20, 'vein_a');
    fx.floorColumn('b', 21, 'vein_b');
    miners(fx);
    fx.reset();
    const before = fx.snap('b');
    const miner = at('b', 20, 20);
    assert.deepEqual(plain(dss.build.yieldOut(at('b', 21, 21), {})), { ore: 2, rare_ore: 2 });
    fx.floorColumn('b', 20, 'vein_b');
    assert.deepEqual(plain(dss.build.yieldOut(miner, {})), { rare_ore: 4 });
    fx.floorColumn('b', 20, 'bare_v');
    assert.deepEqual(plain(dss.build.yieldOut(miner, { ore: 3 })), { ore: 6, rare_ore: 2 });
    assert.deepEqual(plain(dss.build.yieldOut(miner, {})), { rare_ore: 2 });
    for (const [x, y] of MINER_CELLS) {
      fx.tagsAtCell('b', x, y, ['floor', 'rock']);
    }
    assert.equal(dss.build.yieldOut(miner, { ore: 1 }), null);
    for (const [x, y] of MINER_CELLS) {
      fx.tagsAtCell('b', x, y, null);
    }
    fx.floorColumn('b', 21, 'bare_v');
    assert.equal(dss.build.yieldOut(miner, {}), null);
    const out = dss.build.yieldOut(at('b', 24, 20), { metal: 2 });
    assert.deepEqual(plain(out), { metal: 2 });
    out.metal = 99;
    assert.deepEqual(plain(dss.build.yieldOut(at('b', 24, 20), { metal: 2 })), { metal: 2 });
    assert.equal(dss.build.yieldOut(at('b', 0, 0), { ore: 1 }), null);
    assert.deepEqual(fx.snap('b'), before);
    assert.equal(fx.calls.put.length + fx.calls.clear.length, 0);
    assert.deepEqual(fx.timeline, []);
    assert.deepEqual(fx.logs.error, []);
  });

  scenario('@P0', '从模板抄录全部字段并逐个覆盖且之后互不影响', () => {
    const { dss } = world();
    const build = dss.build;
    build.extend('building_template', 'box2', {
      cat: 'logistics',
      cost: {
        metal: 1,
      },
    });
    assert.deepEqual(plain(build.def('box2')), {
      ...plain(build.def('building_template')),
      id: 'box2',
      template: false,
      cat: 'logistics',
      cost: { metal: 1 },
    });
    assert.deepEqual(plain(build.source('box2')), { from: 'building_template', fields: ['cat', 'cost'] });
    assert.equal(build.source('building_template').from, null);
    build.source('box2').fields.pop();
    assert.deepEqual(plain(build.source('box2').fields), ['cat', 'cost']);
    assert.equal(build.source('nope'), undefined);
    build.extend('box2', 'box3', {
      cost: {
        ore: 2,
      },
    });
    assert.deepEqual(plain(build.def('box3').cost), { ore: 2 });
    assert.equal(build.def('box3').cat, 'logistics');
    build.set('building_template', 'hp', 50);
    assert.equal(build.def('box2').hp, 30);
    assert.equal(build.def('building_template').hp, 50);
    assert.equal(build.extend('building_template', 'box4', { cat: 'decor' }).hp, 50);
    assert.equal(build.extend('building_template', 'tpl2', { template: true, cat: 'decor' }).template, true);
    assert.throws(() => build.extend('nope', 'x_1', {}), { name: 'Error' });
    build.def('box3').cost.ore = 9;
    assert.deepEqual(plain(build.def('box2').cost), { metal: 1 });
    assert.deepEqual(plain(build.registry.get('box3').cost), { ore: 2 });
  });

  scenario('@P0', '生效定义预先算好且只从初始副本重算', () => {
    const fx = world();
    const { dss } = fx;
    const build = dss.build;
    assert.deepEqual(plain(build.def('mill')), plain(build.registry.get('mill')));
    assert.notEqual(build.def('mill'), build.registry.get('mill'));
    assert.equal(build.def('mill'), build.def('mill'));
    build.def('mill').hp = 99;
    build.recompute('mill');
    assert.throws(() => build.recompute('missing'), { name: 'Error', message: /\[dss\.build\]/ });
    assert.equal(build.def('mill').hp, 5);
    build.def('mill').hp = 99;
    dss.emit('load', { version: 1 });
    assert.equal(build.def('mill').hp, 5);
    build.set('mill', 'cost.ore', 3);
    assert.deepEqual(plain(build.registry.get('mill').cost), { ore: 3 });
    assert.deepEqual(plain(build.def('mill').cost), { ore: 3 });
    assert.equal(fx.warns('mill'), 0);
    build.set('mill', 'speed', 2);
    assert.equal(build.def('mill').speed, 2);
    assert.equal(fx.warns('mill'), 1);
    dss.booted = true;
    assert.throws(() => build.set('mill', 'hp', 1), { name: 'Error' });
    assert.deepEqual(fx.logs.error, []);
  });

  scenario('@P0', '免费放置当场建成并发事件', () => {
    const fx = world();
    const { dss } = fx;
    const r = dss.build.place('b', 'mill', 0, 0, { free: true });
    assert.deepEqual(plain(r), { ok: true, addr: { block: 'b', x: 0, y: 0 }, task: null });
    const g = dss.build.get(at('b', 1, 1));
    assert.deepEqual([g.block, g.x, g.y, g.type], ['b', 0, 0, 'mill']);
    assert.equal(g.def, dss.build.def('mill'));
    assert.deepEqual(plain(g.obj), { type: 'mill', hp: 5, power: 0, stop: {}, inv: { slots: 2, items: [null, null] } });
    assert.equal(dss.build.isWorking(at('b', 1, 0)), true);
    assert.equal(dss.build.isBuilt(at('b', 0, 1)), true);
    assert.equal(fx.calls.taskAdd.length, 0);
    assert.deepEqual(fx.timeline.filter((t) => t.ev === 'build' || t.ev === 'buildready'), [
      { ev: 'build', p: { block: 'b', x: 0, y: 0, type: 'mill', from: null, task: null, endDay: null } },
      { ev: 'buildready', p: { block: 'b', x: 0, y: 0, type: 'mill' } },
    ]);
    assert.ok(fx.calls.canPlace.length > 0);
    assert.deepEqual(fx.calls.canPlace.map((c) => c.layer), fx.calls.canPlace.map(() => 'building'));
    assert.deepEqual(fx.calls.put, [{ block: 'b', x: 0, y: 0, w: 2, h: 2, layer: 'building' }]);
    assert.equal(fx.calls.work.length + fx.calls.cargo.length, 0);
    assert.equal(fx.calls.spend.length, 0);
    assert.throws(() => dss.build.place('b', 'nope', 4, 0), { name: 'Error' });
    dss.build.extend('building_template', 'rug', { cat: 'decor', layer: 'floor' });
    assert.throws(() => dss.build.place('b', 'rug', 4, 0, { free: true }), { name: 'Error' });
    dss.build.extend('building_template', 'odd', { cat: 'decor', layer: 'nope_layer' });
    assert.throws(() => dss.build.place('b', 'odd', 4, 0, { free: true }), { name: 'Error' });
    assert.equal(dss.build.get(at('b', 4, 0)), null);
    assert.equal(dss.build.isWorking(at('b', 4, 0)), false);
    assert.equal(dss.build.isBuilt(at('b', 4, 0)), false);
    assert.throws(() => dss.build.get(at('b', 4, 0.5)), { name: 'TypeError', message: /\[dss\.build\]/ });
  });

  scenario('@P0', '非免费放置成为工地并按到核心的距离排工期', () => {
    const fx = world();
    const { dss } = fx;
    dss.item.add(fx.core('b'), 'ore', 2);
    const r = dss.build.place('b', 'mill', 0, 0, { from: dss.wormhole.coreOf('b') });
    assert.deepEqual(plain(r), { ok: true, addr: { block: 'b', x: 0, y: 0 }, task: 'task_1' });
    assert.deepEqual(plain(fx.obj('b', 0, 0).stop), { build: true });
    assert.equal(dss.build.isWorking(at('b', 0, 0)), false);
    assert.equal(dss.build.isBuilt(at('b', 0, 0)), false);
    assert.equal(dss.build.buildDays('b', 'mill', 0, 0), 3);
    assert.deepEqual(fx.calls.taskAdd, [{ block: 'b', spec: { kind: 'build', at: [0, 0], days: 3 } }]);
    assert.deepEqual(fx.events('build'), [{ block: 'b', x: 0, y: 0, type: 'mill', from: 'b', task: 'task_1', endDay: 13 }]);
    assert.deepEqual(fx.events('buildready'), []);
    assert.deepEqual(fx.events('buildstop'), []);
    assert.equal(dss.build.finish(at('b', 1, 1)), true);
    assert.deepEqual(plain(fx.obj('b', 0, 0).stop), {});
    assert.equal(dss.build.isWorking(at('b', 0, 0)), true);
    assert.deepEqual(fx.events('buildstop'), [{ block: 'b', x: 0, y: 0, reason: 'build', on: false }]);
    assert.deepEqual(fx.events('buildready'), [{ block: 'b', x: 0, y: 0, type: 'mill' }]);
    assert.equal(dss.build.finish(at('b', 1, 1)), false);
    assert.equal(dss.build.finish(at('b', 5, 5)), false);
    assert.equal(dss.build.setStop(at('b', 5, 5), 'build', false), false);
    assert.equal(dss.build.distanceFactor('b', 73, 9), 2);
    assert.equal(dss.build.buildDays('b', 'mill', 73, 9), 4);
    assert.equal(dss.build.distanceFactor('a', 4, 4), 1);
    assert.equal(dss.build.buildDays('a', 'mill', 4, 4), 2);
    dss.build.extend('building_template', 'quick', { cat: 'decor', buildDays: 0.4 });
    assert.equal(dss.build.buildDays('b', 'quick', 9, 10), 1);
    assert.throws(() => dss.build.buildDays('b', 'nope', 0, 0), { name: 'Error' });
    dss.build.distanceFactor = () => 3;
    assert.equal(dss.build.buildDays('b', 'mill', 0, 0), 6);
  });

  scenario('@P0', '放置的模板、区块状态、几何与建筑声明的层上的地块特征拒绝', () => {
    const fx = world();
    const { dss } = fx;
    const free = { free: true };
    fx.sizes.b = { w: 21, h: 32 };
    assert.deepEqual(plain(dss.build.place('b', 'building_template', 0, 0, free)), { ok: false, reason: 'template' });
    assert.equal(reason(dss.build.place('a', 'mill', 0, 0, free)), 'not_open');
    assert.equal(reason(dss.build.place('h', 'core_t', 0, 0, free)), 'not_available');
    assert.equal(reason(dss.build.place('b', 'core_t', 0, 0, free)), 'core_exists');
    fx.hole('b', 1, 1);
    assert.equal(reason(dss.build.place('b', 'mill', 0, 0, free)), 'blocked');
    fx.hole('b', 1, 1, false);
    assert.equal(reason(dss.build.place('b', 'mill', 20, 0, free)), 'blocked');
    assert.equal(fx.calls.put.length, 0);
    dss.build.extend('building_template', 'lab', { cat: 'processing', requires: ['vacuum', 'low_gravity'], forbids: ['station'] });
    assert.deepEqual(plain(dss.build.place('b', 'lab', 0, 0, free)), { ok: false, reason: 'tags', missing: ['vacuum'], forbidden: ['station'] });
    assert.deepEqual(fx.calls.match.at(-1), {
      block: 'b',
      layers: ['floor'],
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      rule: { requires: ['vacuum', 'low_gravity'], forbids: ['station'], requiresAny: [] },
    });
    dss.build.extend('building_template', 'pit', { cat: 'production', requiresAny: ['vein'] });
    dss.build.place('b', 'pit', 2, 0, free);
    assert.deepEqual(fx.calls.match.at(-1).rule, { requires: [], forbids: [], requiresAny: ['vein'] });
    dss.build.extend('lab', 'lab2', { readLayers: ['floor', 'building'] });
    assert.equal(reason(dss.build.place('b', 'lab2', 0, 0, free)), 'tags');
    assert.deepEqual(fx.calls.match.at(-1).layers, ['floor', 'building']);
    fx.cellTags.b = ['vacuum', 'low_gravity'];
    assert.equal(dss.build.place('b', 'lab2', 0, 0, free).ok, true);
    dss.build.extend('building_template', 'any', { cat: 'decor' });
    fx.cellTags.b = ['station', 'low_gravity'];
    assert.equal(dss.build.place('b', 'any', 3, 0, free).ok, true);
    fx.cellTags.b = ['vacuum', 'low_gravity'];
    assert.equal(dss.build.place('b', 'any', 4, 0, free).ok, true);
    fx.cellTags.b = [];
    assert.equal(dss.build.place('b', 'any', 5, 0, free).ok, true);
    dss.build.extend('building_template', 'typo', { cat: 'decor', requires: ['vacum'] });
    assert.equal(fx.warns('vacum'), 0);
    assert.equal(dss.build.place('b', 'typo', 6, 0, free).ok, true);
    assert.equal(fx.warns('vacum'), 1);
    // 几何检查先于地块特征：没有地板且标签也不满足时报 blocked
    fx.hole('b', 7, 0);
    assert.equal(reason(dss.build.place('b', 'lab', 7, 0, free)), 'blocked');
    assert.equal(reason(dss.build.place('b', 'lab', 8, 0, free)), 'tags');
    // 区块状态检查先于几何
    fx.hole('a', 0, 0);
    assert.equal(reason(dss.build.place('a', 'mill', 0, 0, free)), 'not_open');
  });

  scenario('@P0', '材料只从虫洞核心取且拒绝时不改任何状态', () => {
    const fx = world();
    const { dss } = fx;
    const core = dss.wormhole.coreOf('b');
    dss.item.add(fx.core('b'), 'ore', 1);
    dss.build.extend('building_template', 'box', { cat: 'logistics', slots: 4 });
    const box = fx.free('b', 'box', 5, 5);
    dss.item.add(dss.build.container(box), 'ore', 5);
    fx.reset();
    assert.equal(reason(dss.build.place('b', 'mill', 8, 8, { from: core })), 'blocked');
    assert.equal(reason(dss.build.place('b', 'mill', 0, 0)), 'no_source');
    assert.equal(reason(dss.build.place('b', 'mill', 0, 0, { from: box })), 'source_not_core');
    assert.equal(dss.item.count(dss.build.container(box), 'ore'), 5);
    assert.deepEqual(plain(dss.build.place('b', 'mill', 0, 0, { from: core })), { ok: false, reason: 'missing_items' });
    assert.equal(dss.item.count(fx.core('b'), 'ore'), 1);
    assert.equal(fx.calls.spend.length, 0);
    assert.equal(fx.calls.taskAdd.length, 0);
    dss.item.add(fx.core('b'), 'ore', 1);
    fx.spendResult = false;
    assert.equal(reason(dss.build.place('b', 'mill', 0, 0, { from: core })), 'compute');
    assert.equal(dss.item.count(fx.core('b'), 'ore'), 2);
    assert.equal(fx.calls.put.length, 0);
    assert.equal(fx.calls.taskAdd.length, 0);
    assert.deepEqual(fx.timeline, []);
    fx.spendResult = true;
    fx.calls.spend.length = 0;
    assert.equal(dss.build.place('b', 'mill', 0, 0, { from: core }).ok, true);
    assert.equal(dss.item.count(fx.core('b'), 'ore'), 0);
    assert.deepEqual(fx.events('wormhole'), []);
    assert.deepEqual(fx.calls.spend, [[1, 'build']]);
    dss.item.add(fx.core('b'), 'ore', 2);
    dss.compute.spend = () => dss.item.remove(fx.core('b'), 'ore', 2);
    assert.throws(() => dss.build.place('b', 'mill', 4, 0, { from: core }), /\[dss\.build\].*正式取料失败/);
    assert.equal(dss.build.get(at('b', 4, 0)), null);
    assert.equal(fx.calls.taskAdd.length, 1);
  });

  scenario('@P0', '非免费放置检查两种无人机且建核心不检查', () => {
    const fx = world();
    const { dss } = fx;
    const core = dss.wormhole.coreOf('b');
    const c = fx.core('b');
    dss.item.add(c, 'ore', 2);
    fx.droneWork.b = { total: 3, used: 0, free: 3 };
    assert.equal(reason(dss.build.place('b', 'mill', 0, 0, { from: core })), 'no_work_drone');
    assert.deepEqual(fx.calls.workNeed, ['mill']);
    assert.equal(dss.item.count(c, 'ore'), 2);
    assert.equal(fx.calls.spend.length, 0);
    assert.equal(fx.calls.taskAdd.length, 0);
    fx.droneWork.b = { total: 4, used: 0, free: 4 };
    fx.droneCargo.b = { total: 0, used: 0, free: 0 };
    assert.equal(reason(dss.build.place('b', 'mill', 0, 0, { from: core })), 'no_drone');
    assert.deepEqual(fx.calls.cargoNeed, [['mill', { ore: 2 }]]);
    assert.equal(dss.item.count(c, 'ore'), 2);
    // 检查顺序：材料先于无人机
    assert.equal(dss.item.remove(c, 'ore', 1), true);
    assert.equal(reason(dss.build.place('b', 'mill', 0, 0, { from: core })), 'missing_items');
    dss.item.add(c, 'ore', 1);
    // 检查顺序：算力最后
    fx.droneCargo.b = { total: 1, used: 0, free: 1 };
    fx.spendResult = false;
    assert.equal(reason(dss.build.place('b', 'mill', 0, 0, { from: core })), 'compute');
    fx.spendResult = true;
    assert.equal(dss.build.place('b', 'mill', 0, 0, { from: core }).ok, true);
    // 建虫洞核心不检查、不占无人机
    dss.item.add(c, 'metal', 3);
    dss.item.add(c, dss.cfg.energyItem, 5);
    fx.droneWork.a = { total: 0, used: 0, free: 0 };
    fx.droneCargo.a = { total: 0, used: 0, free: 0 };
    fx.reset();
    assert.equal(dss.build.place('a', 'core_t', 0, 0, { from: core }).ok, true);
    assert.equal(fx.calls.work.length + fx.calls.cargo.length + fx.calls.workNeed.length + fx.calls.cargoNeed.length, 0);
  });

  scenario('@P0', '远程从别的区块的虫洞核心取材料并由来源核心付运费', () => {
    const fx = world();
    const { dss } = fx;
    const from = dss.wormhole.coreOf('b2');
    const c2 = fx.core('b2');
    dss.item.add(c2, 'ore', 2);
    assert.equal(dss.wormhole.freight('b2', 'b'), 2);
    const before = plain(c2);
    assert.equal(reason(dss.build.place('b', 'mill', 0, 0, { from })), 'freight');
    assert.deepEqual(plain(c2), before);
    dss.item.add(c2, dss.cfg.energyItem, 2);
    assert.equal(dss.build.place('b', 'mill', 0, 0, { from }).ok, true);
    assert.deepEqual(plain(dss.item.contents(c2)), {});
    assert.deepEqual(fx.timeline.filter((t) => t.ev === 'wormhole' || t.ev === 'build'), [
      { ev: 'wormhole', p: { from: 'b2', to: 'b', items: { ore: 2 }, freight: 2, purpose: 'build' } },
      { ev: 'build', p: { block: 'b', x: 0, y: 0, type: 'mill', from: 'b2', task: 'task_1', endDay: 13 } },
    ]);
    assert.deepEqual(fx.calls.taskAdd, [{ block: 'b', spec: { kind: 'build', at: [0, 0], days: 3 } }]);
  });

  scenario('@P0', '远程建虫洞核心在建成时打开区块', () => {
    const fx = world();
    const { dss } = fx;
    const from = dss.wormhole.coreOf('b');
    dss.item.add(fx.core('b'), 'metal', 6);
    dss.item.add(fx.core('b'), dss.cfg.energyItem, 10);
    assert.equal(dss.build.place('a', 'core_t', 0, 0, { from }).ok, true);
    assert.equal(fx.calls.open.length, 0);
    assert.deepEqual(plain(dss.wormhole.coreOf('a')), { block: 'a', x: 0, y: 0 });
    assert.deepEqual(fx.calls.taskAdd, [{ block: 'a', spec: { kind: 'build', at: [0, 0], days: 1 } }]);
    assert.equal(reason(dss.build.place('a', 'core_t', 2, 2, { from })), 'core_exists');
    assert.equal(dss.place.state('a'), 'available');
    assert.equal(dss.build.finish(at('a', 0, 0)), true);
    assert.deepEqual(fx.calls.open, ['a']);
    const order = fx.timeline.map((t) => t.ev || t.call);
    assert.ok(order.indexOf('buildready') >= 0 && order.indexOf('buildready') < order.indexOf('open'));
    assert.equal(dss.place.state('a'), 'open');
  });

  scenario('@P0', '拆除全额返还材料与货物到本区块核心', () => {
    const fx = world();
    const { dss } = fx;
    assert.deepEqual(plain(dss.build.refund(at('b', 20, 20))), {});
    const mill = fx.free('b', 'mill', 0, 0);
    dss.item.add(dss.build.container(mill), 'metal', 3);
    fx.reset();
    assert.deepEqual(plain(dss.build.remove(at('b', 1, 1))), { ok: true, returned: { metal: 3, ore: 2 }, destroyed: {} });
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      assert.equal(dss.grid.get('b', x, y), null);
    }
    assert.deepEqual(plain(dss.item.contents(fx.core('b'))), { metal: 3, ore: 2 });
    assert.deepEqual(fx.events('unbuild'), [
      { block: 'b', x: 0, y: 0, type: 'mill', returned: { metal: 3, ore: 2 }, destroyed: {}, via: 'single' },
    ]);
    assert.deepEqual(fx.calls.clear, [{ block: 'b', x: 0, y: 0, layer: 'building' }]);
    assert.equal(fx.calls.spend.length, 0);
    assert.equal(fx.calls.taskAdd.length, 0);
    // 合法物品 ID 也可以与普通对象的内置成员同名。
    dss.item.register('constructor', { stack: 2 });
    const next = fx.free('b', 'mill', 0, 0);
    dss.item.add(dss.build.container(next), 'constructor', 3);
    assert.deepEqual(plain(dss.build.remove(next)), { ok: true, returned: { constructor: 3, ore: 2 }, destroyed: {} });
    assert.equal(dss.item.count(fx.core('b'), 'constructor'), 3);
  });

  scenario('@P1', '拆除时作业的原料与产出都不退', () => {
    const fx = world();
    const { dss } = fx;
    fx.free('b', 'mill', 0, 0);
    fx.free('b', 'mill', 4, 0);
    fx.obj('b', 0, 0).job = { start: 0, end: 30, in: { ore: 4 }, out: { metal: 2 } };
    fx.obj('b', 4, 0).job = { start: 0, end: 5, in: { ore: 4 }, out: { metal: 2 } };
    assert.deepEqual(plain(dss.build.remove(at('b', 0, 0))), { ok: true, returned: { ore: 2 }, destroyed: {} });
    assert.deepEqual(plain(dss.build.remove(at('b', 4, 0))), { ok: true, returned: { ore: 2 }, destroyed: {} });
    assert.deepEqual(plain(dss.item.contents(fx.core('b'))), { ore: 4 });
  });

  scenario('@P0', '拆工地与免费放置的建筑同样全额返还', () => {
    const fx = world();
    const { dss } = fx;
    dss.item.add(fx.core('b'), 'ore', 2);
    assert.equal(dss.build.place('b', 'mill', 0, 0, { from: dss.wormhole.coreOf('b') }).ok, true);
    fx.free('b', 'mill', 4, 0);
    assert.equal(dss.build.isBuilt(at('b', 0, 0)), false);
    assert.deepEqual(plain(dss.build.remove(at('b', 0, 0))), { ok: true, returned: { ore: 2 }, destroyed: {} });
    assert.equal(fx.events('unbuild').length, 1);
    assert.deepEqual(plain(dss.build.remove(at('b', 4, 0))), { ok: true, returned: { ore: 2 }, destroyed: {} });
    assert.deepEqual(plain(dss.item.contents(fx.core('b'))), { ore: 4 });
  });

  scenario('@P0', '核心装不下时先拒绝并附溢出清单再按显式选项销毁', () => {
    const fx = world();
    const { dss } = fx;
    const c = fx.core('b');
    dss.item.add(c, 'metal', 999 * 3);
    dss.item.add(c, 'ore', 9);
    assert.equal(dss.item.space(c, 'ore'), 1);
    fx.free('b', 'mill', 0, 0);
    fx.reset();
    const before = plain(c);
    assert.deepEqual(plain(dss.build.remove(at('b', 0, 0))), { ok: false, reason: 'overflow', returns: { ore: 2 }, overflow: { ore: 1 } });
    assert.notEqual(dss.build.get(at('b', 0, 0)), null);
    assert.deepEqual(plain(c), before);
    assert.deepEqual(fx.events('unbuild'), []);
    assert.deepEqual(plain(dss.build.remove(at('b', 0, 0), { destroyOverflow: true })), { ok: true, returned: { ore: 1 }, destroyed: { ore: 1 } });
    assert.equal(dss.build.get(at('b', 0, 0)), null);
    assert.equal(dss.item.count(c, 'ore'), 10);
    assert.deepEqual(fx.events('unbuild').map((p) => p.destroyed), [{ ore: 1 }]);
  });

  scenario('@P1', '磨损见底停工且维护恢复而工地不磨损', () => {
    const fx = world();
    const { dss } = fx;
    dss.build.extend('mill', 'mill_w', { hp: 2 });
    dss.item.add(fx.core('b'), 'ore', 2);
    assert.equal(dss.build.place('b', 'mill', 0, 0, { from: dss.wormhole.coreOf('b') }).ok, true);
    const mill = fx.free('b', 'mill_w', 4, 0);
    fx.reset();
    dss.emit('month', { day: 31, year: 2401, month: 2 });
    assert.equal(fx.obj('b', 4, 0).hp, 1);
    assert.equal(dss.build.isWorking(mill), true);
    assert.equal(fx.obj('b', 0, 0).hp, 5);
    dss.emit('month', { day: 61, year: 2401, month: 3 });
    dss.emit('month', { day: 91, year: 2401, month: 4 });
    assert.equal(fx.obj('b', 4, 0).hp, 0);
    assert.equal(fx.obj('b', 4, 0).stop.wear, true);
    assert.equal(dss.build.isWorking(mill), false);
    assert.deepEqual(fx.events('buildstop'), [{ block: 'b', x: 4, y: 0, reason: 'wear', on: true }]);
    assert.equal(dss.build.maintain(at('b', 5, 1)), true);
    assert.equal(fx.obj('b', 4, 0).hp, 2);
    assert.equal(dss.build.isWorking(mill), true);
    assert.deepEqual(fx.events('buildmaintain'), [{ block: 'b', x: 4, y: 0 }]);
    assert.deepEqual(fx.timeline.slice(-2), [
      { ev: 'buildstop', p: { block: 'b', x: 4, y: 0, reason: 'wear', on: false } },
      { ev: 'buildmaintain', p: { block: 'b', x: 4, y: 0 } },
    ]);
    assert.equal(dss.build.wear(mill, 1), true);
    assert.equal(fx.obj('b', 4, 0).hp, 1);
    assert.throws(() => dss.build.wear(mill, -1), { name: 'RangeError' });
    const core = dss.wormhole.coreOf('b');
    assert.equal(dss.build.maintain(core), false);
    assert.equal(dss.build.wear(core, 1), false);
    assert.equal(dss.build.wear(at('b', 20, 20), 1), false);
    dss.build.extend('building_template', 'plain', { cat: 'decor' });
    fx.free('b', 'plain', 8, 0);
    assert.equal(fx.obj('b', 8, 0).hp, 30);
    dss.emit('month', { day: 121, year: 2401, month: 5 });
    assert.equal(fx.obj('b', 8, 0).hp, 29);
    assert.equal(fx.obj('b', 0, 0).hp, 5);
    assert.deepEqual(fx.logs.error, []);
  });

  scenario('@P0', '类型未登记的建筑转为空闲且只返还容器内容', () => {
    const fx = world();
    const { dss } = fx;
    const inv = dss.item.container(2);
    dss.item.add(inv, 'metal', 1);
    dss.grid.put('b', 4, 4, 1, 1, { type: 'old_mill', hp: 3, power: 0, stop: {}, inv }, 'building');
    fx.free('b', 'mill', 0, 0);
    fx.reset();
    const old = at('b', 4, 4);
    const g = dss.build.get(old);
    assert.equal(g.type, 'old_mill');
    assert.equal(g.def, null);
    assert.equal(dss.build.isWorking(old), false);
    assert.equal(dss.build.isBuilt(old), true);
    assert.equal(dss.build.container(old), inv);
    assert.ok(dss.build.list({ block: 'b' }).some((e) => e.type === 'old_mill' && e.def === null));
    assert.deepEqual(plain(dss.build.list({ cat: 'processing' }).map((e) => e.type)), ['mill']);
    assert.deepEqual(plain(dss.build.list({ type: 'old_mill' }).map((e) => [e.block, e.x, e.y])), [['b', 4, 4]]);
    dss.emit('month', { day: 31, year: 2401, month: 2 });
    assert.equal(fx.obj('b', 4, 4).hp, 3);
    dss.emit('load', { version: 1 });
    dss.emit('load', { version: 1 });
    assert.equal(fx.logs.warn.length, 1);
    assert.equal(fx.warns('old_mill'), 1);
    assert.deepEqual(plain(dss.build.remove(old)), { ok: true, returned: { metal: 1 }, destroyed: {} });
    assert.deepEqual(fx.events('unbuild'), [
      { block: 'b', x: 4, y: 4, type: 'old_mill', returned: { metal: 1 }, destroyed: {}, via: 'single' },
    ]);
    assert.deepEqual(fx.logs.error, []);
  });

  scenario('@P1', '升级到期移除建筑或原地换成同尺寸的类型', () => {
    const fx = world();
    const { dss } = fx;
    dss.build.extend('building_template', 'seg_u', {
      cat: 'decor',
      w: 2,
      h: 1,
      hp: 0,
      noRemove: true,
      upgrade: {
        cost: {
          metal: 10,
        },
        tokens: 500000,
        days: 90,
        to: null,
      },
    });
    fx.free('b', 'seg_u', 4, 0);
    const coreBefore = plain(fx.core('b'));
    fx.reset();
    assert.equal(dss.build.finishUpgrade(at('b', 5, 0)), true);
    assert.equal(dss.grid.get('b', 4, 0), null);
    assert.equal(dss.grid.get('b', 5, 0), null);
    assert.deepEqual(fx.events('buildupgrade'), [{ block: 'b', x: 4, y: 0, type: 'seg_u', to: null }]);
    assert.deepEqual(fx.events('unbuild'), []);
    assert.deepEqual(plain(fx.core('b')), coreBefore);
    assert.equal(fx.calls.spend.length, 0);
    const machine = { cat: 'processing', w: 2, h: 2, slots: 2, hp: 8 };
    dss.build.extend('building_template', 'mk2', machine);
    dss.build.extend('building_template', 'mk1', {
      ...machine,
      hp: 5,
      upgrade: {
        cost: {},
        tokens: 0,
        days: 3,
        to: 'mk2',
      },
    });
    const mk1 = fx.free('b', 'mk1', 0, 0);
    dss.item.add(dss.build.container(mk1), 'metal', 1);
    dss.build.setStop(mk1, 'wear', true);
    const job = { start: 0, end: 30, in: { ore: 4 }, out: { metal: 2 } };
    fx.obj('b', 0, 0).job = job;
    fx.reset();
    assert.equal(dss.build.finishUpgrade(mk1), true);
    const obj = fx.obj('b', 0, 0);
    assert.equal(obj.type, 'mk2');
    assert.equal(obj.hp, 8);
    assert.equal(obj.stop.wear, undefined);
    assert.equal(dss.item.count(obj.inv, 'metal'), 1);
    assert.deepEqual(plain(obj.job), job);
    assert.deepEqual(fx.events('buildupgrade'), [{ block: 'b', x: 0, y: 0, type: 'mk1', to: 'mk2' }]);
    dss.build.extend('building_template', 'mk3', { ...machine, w: 3 });
    dss.build.extend('mk1', 'mk1b', {
      upgrade: {
        cost: {},
        tokens: 0,
        days: 3,
        to: 'mk3',
      },
    });
    const mk1b = fx.free('b', 'mk1b', 12, 0);
    const before = plain(fx.obj('b', 12, 0));
    assert.equal(fx.logs.error.length, 0);
    assert.equal(dss.build.finishUpgrade(mk1b), false);
    assert.equal(fx.logs.error.length, 1);
    assert.deepEqual(plain(fx.obj('b', 12, 0)), before);
    assert.equal(dss.build.finishUpgrade(fx.free('b', 'mill', 16, 0)), false);
    assert.equal(dss.build.place('b', 'mk1', 20, 0, {}).ok, true);
    assert.equal(dss.build.finishUpgrade(at('b', 20, 0)), false);
    assert.equal(fx.obj('b', 20, 0).type, 'mk1');
    assert.equal(dss.build.finishUpgrade(at('b', 0, 20)), false);
  });

  scenario('@P2', '自带储电的充电与取电封顶', () => {
    const fx = world();
    const { dss } = fx;
    dss.build.extend('building_template', 'bat', { cat: 'production', powerCap: 500 });
    const addr = fx.free('b', 'bat', 0, 0);
    fx.reset();
    assert.equal(fx.obj('b', 0, 0).power, 0);
    assert.equal(dss.build.charge(addr, 800), 500);
    assert.equal(dss.build.charge(addr, 1), 0);
    assert.deepEqual(fx.events('buildcharge'), [{ block: 'b', x: 0, y: 0, amount: 500 }]);
    assert.equal(dss.build.drain(addr, 300), 300);
    assert.equal(dss.build.drain(addr, 300), 200);
    assert.equal(fx.obj('b', 0, 0).power, 0);
    assert.throws(() => dss.build.charge(addr, -1), { name: 'RangeError' });
    assert.throws(() => dss.build.charge(addr, 1.5), { name: 'RangeError' });
    assert.throws(() => dss.build.drain(addr, -1), { name: 'RangeError' });
  });

  scenario('@P0', '建筑列表跨区块并可过滤且不创建节点', () => {
    const fx = world();
    const { dss } = fx;
    dss.build.extend('building_template', 'box', { cat: 'logistics', slots: 4 });
    // 场景的 Then 写总数 5：b 里除核心、mill 与 box 外再放一座 mill 凑足（Given 只列了 4 座，见报告的保留判断）
    fx.free('b', 'mill', 0, 0);
    fx.free('b', 'mill', 4, 0);
    fx.free('b', 'box', 5, 5);
    fx.addPlace('b3', { kind: 'block', parent: 'P', state: 'available' });
    assert.equal(dss.build.list().length, 5);
    assert.equal(dss.build.list({ cat: 'logistics' }).length, 3);
    assert.equal(dss.build.list({ block: 'b2' }).length, 1);
    assert.deepEqual(plain(dss.build.list({ type: 'mill' }).map((e) => [e.block, e.x, e.y])), [['b', 0, 0], ['b', 4, 0]]);
    assert.deepEqual(plain(dss.build.list({ block: 'b3' })), []);
    assert.equal(dss.place.node('b3'), undefined);
    assert.equal(dss.place.node('a'), undefined);
    assert.notEqual(dss.place.node('b'), undefined);
  });

  scenario('@P1', '扫描阵列排三十天扫描任务且检查依序', () => {
    const fx = world();
    const { dss } = fx;
    assert.equal(dss.cfg.scanDays, 30);
    assert.equal(dss.cfg.scanSlots, 1);
    dss.build.extend('building_template', 'scanner', { cat: 'transport', scan: true });
    const scanner = fx.free('b', 'scanner', 0, 0);
    const other = fx.free('b', 'scanner', 2, 0);
    fx.addPlace('hq', { kind: 'block', parent: 'Q', state: 'hidden' });
    fx.addPlace('h2', { kind: 'block', parent: 'P', state: 'hidden' });
    fx.addPlace('h3', { kind: 'block', parent: 'P', state: 'hidden' });
    const coreBefore = plain(fx.core('b'));
    fx.reset();
    assert.deepEqual(plain(dss.build.scan(scanner, 'h')), { ok: true, task: 'task_1' });
    assert.deepEqual(fx.calls.taskAdd, [{ block: 'b', spec: { kind: 'scan', at: [0, 0], days: 30, data: { target: 'h' } } }]);
    assert.equal(fx.calls.spend.length, 0);
    assert.deepEqual(plain(fx.core('b')), coreBefore);
    assert.equal(reason(dss.build.scan(dss.wormhole.coreOf('b'), 'h')), 'not_scanner');
    assert.equal(reason(dss.build.scan(at('b', 20, 20), 'h')), 'not_scanner');
    assert.equal(reason(dss.build.scan(scanner, 'b')), 'not_hidden');
    assert.equal(reason(dss.build.scan(scanner, 'hq')), 'out_of_range');
    // 任务表里已有一条 data.target 为 'h'、at 为 [0, 0] 的 scan 任务（上面排的）
    assert.equal(reason(dss.build.scan(other, 'h')), 'scanning');
    assert.equal(reason(dss.build.scan(scanner, 'h2')), 'busy');
    assert.equal(dss.build.scan(other, 'h2').ok, true);
    // 工地或停工的扫描阵列
    assert.equal(dss.build.place('b', 'scanner', 4, 0, {}).ok, true);
    assert.equal(reason(dss.build.scan(at('b', 4, 0), 'h3')), 'not_working');
    const third = fx.free('b', 'scanner', 6, 0);
    dss.build.setStop(third, 'wear', true);
    assert.equal(reason(dss.build.scan(third, 'h3')), 'not_working');
    dss.build.setStop(third, 'wear', false);
    assert.equal(dss.build.scan(third, 'h3').ok, true);
    assert.throws(() => dss.build.scan(scanner, 'P'), { name: 'TypeError' });
    assert.throws(() => dss.build.scan(scanner, 'nope'), { name: 'TypeError' });
  });

  scenario('@P2', '虫洞核心在区块内转移位置', () => {
    const fx = world();
    const { dss } = fx;
    dss.item.add(fx.core('b'), 'ore', 2);
    const mill = fx.free('b', 'mill', 0, 0);
    fx.reset();
    assert.deepEqual(plain(dss.build.move(at('b', 9, 9), 5, 5)), { ok: true, addr: { block: 'b', x: 5, y: 5 } });
    assert.deepEqual(plain(dss.wormhole.coreOf('b')), { block: 'b', x: 5, y: 5 });
    assert.equal(dss.item.count(fx.core('b'), 'ore'), 2);
    assert.equal(dss.grid.get('b', 9, 9), null);
    assert.deepEqual(fx.events('buildmove'), [{ block: 'b', type: 'core_t', from: [9, 9], to: [5, 5] }]);
    assert.deepEqual(fx.calls.canPlace.at(-1), { block: 'b', x: 5, y: 5, w: 1, h: 1, layer: 'building', ignore: [9, 9] });
    assert.equal(reason(dss.build.move(at('b', 5, 5), 0, 0)), 'blocked');
    dss.build.set('core_t', 'requires', ['vacuum']);
    fx.cellTags.b = ['station'];
    assert.deepEqual(plain(dss.build.move(at('b', 5, 5), 7, 7)), { ok: false, reason: 'tags', missing: ['vacuum'], forbidden: [] });
    assert.deepEqual(fx.calls.match.at(-1).layers, ['floor']);
    assert.deepEqual(fx.calls.match.at(-1).rule, { requires: ['vacuum'], forbids: [], requiresAny: [] });
    assert.deepEqual(plain(dss.wormhole.coreOf('b')), { block: 'b', x: 5, y: 5 });
    assert.equal(reason(dss.build.move(mill, 3, 3)), 'not_movable');
    assert.equal(reason(dss.build.move(at('b', 20, 20), 1, 1)), 'no_building');
    assert.equal(fx.events('buildmove').length, 1);
  });

  /** 拆区块场景的 Given：b 的核心放 energy 个能量块与 1 ore，另有一座带作业、容器 2 ore 的 mill。 */
  function blockToRemove(fx, energy) {
    const { dss } = fx;
    dss.item.add(fx.core('b'), dss.cfg.energyItem, energy);
    dss.item.add(fx.core('b'), 'ore', 1);
    const mill = fx.free('b', 'mill', 0, 0);
    dss.item.add(dss.build.container(mill), 'ore', 2);
    fx.obj('b', 0, 0).job = { start: 0, end: 30, in: { ore: 4 }, out: { metal: 2 } };
    fx.reset();
  }

  scenario('@P2', '拆除整个区块两步确认并经虫洞送到指定核心', () => {
    const fx = world();
    const { dss } = fx;
    blockToRemove(fx, 5);
    const to = dss.wormhole.coreOf('b2');
    assert.equal(dss.wormhole.freight('b', 'b2'), 2);
    const before = fx.snap('b');
    const items = { energy_block: 3, ore: 5, metal: 3 };
    const r1 = plain(dss.build.removeBlock('b', to));
    assert.equal(r1.ok, false);
    assert.equal(r1.reason, 'confirm');
    assert.equal(r1.manifest.freight, 2);
    assert.deepEqual(r1.manifest.items, items);
    assert.deepEqual(r1.manifest.buildings, [{ x: 0, y: 0, type: 'mill' }, { x: 9, y: 9, type: 'core_t' }]);
    assert.deepEqual(fx.snap('b'), before);
    assert.deepEqual(fx.timeline, []);
    assert.deepEqual(plain(dss.build.removeBlock('b', to, { confirm: true })), { ok: true, items, freight: 2 });
    assert.deepEqual(plain(dss.item.contents(fx.core('b2'))), items);
    assert.deepEqual(plain(dss.build.list({ block: 'b' })), []);
    assert.deepEqual(fx.calls.close, ['b']);
    assert.deepEqual(fx.events('unbuild').map((p) => [p.type, p.via]), [['mill', 'block'], ['core_t', 'block']]);
    assert.deepEqual(fx.events('wormhole'), [{ from: 'b', to: 'b2', items, freight: 2, purpose: 'unbuild_block' }]);
    assert.deepEqual(fx.timeline.at(-1), { ev: 'blockremove', p: { block: 'b', to: 'b2', items, freight: 2 } });
    assert.deepEqual(fx.timeline.map((t) => t.ev || t.call), ['unbuild', 'unbuild', 'wormhole', 'close', 'blockremove']);
    assert.equal(reason(dss.build.removeBlock('b2', to)), 'bad_target');
    assert.equal(reason(dss.build.removeBlock('b2', at('b2', 5, 5))), 'bad_target');
    assert.equal(reason(dss.build.removeBlock('a', to)), 'not_open');
    // 运输已发生时，关闭失败须带来源回报，不能再广播拆除完成。
    const interrupted = world();
    blockToRemove(interrupted, 5);
    const target = interrupted.dss.wormhole.coreOf('b2');
    interrupted.dss.on('wormhole', () => interrupted.dss.place.close('b'));
    assert.throws(() => interrupted.dss.build.removeBlock('b', target, { confirm: true }), /\[dss\.build\].*关闭失败/);
    assert.equal(interrupted.events('wormhole').length, 1);
    assert.deepEqual(interrupted.events('blockremove'), []);
    delete dss.place.close;
    assert.throws(() => dss.build.removeBlock('b2', to), /\[dss\.build\].*close/);
  });

  scenario('@P2', '带不能拆标签的区块拒绝整块拆除', () => {
    const fx = world();
    const { dss } = fx;
    blockToRemove(fx, 5);
    const to = dss.wormhole.coreOf('b2');
    fx.placeTags.b = ['vacuum', 'no_remove_block'];
    const rules = [];
    dss.tag.match = ((old) => function (have, rule) {
      rules.push(plain(rule));
      return old.call(this, have, rule);
    })(dss.tag.match);
    const before = fx.snap('b');
    assert.deepEqual(plain(dss.build.removeBlock('b', to)), { ok: false, reason: 'protected' });
    assert.deepEqual(plain(dss.build.removeBlock('b', to, { confirm: true })), { ok: false, reason: 'protected' });
    assert.deepEqual(fx.snap('b'), before);
    assert.deepEqual(fx.timeline, []);
    assert.equal(reason(dss.build.removeBlock('b', dss.wormhole.coreOf('b'))), 'protected');
    assert.ok(rules.some((r) => JSON.stringify(r) === JSON.stringify({ forbids: ['no_remove_block'] })));
    fx.placeTags.b = ['vacuum'];
    assert.equal(reason(dss.build.removeBlock('b', to)), 'confirm');
  });

  scenario('@P2', '拆区块运费或空间不够则拒绝且不改任何状态', () => {
    const fx = world();
    const { dss } = fx;
    blockToRemove(fx, 1);
    const to = dss.wormhole.coreOf('b2');
    const before = fx.snap('b');
    assert.deepEqual(plain(dss.build.removeBlock('b', to, { confirm: true })), { ok: false, reason: 'freight' });
    assert.deepEqual(fx.snap('b'), before);
    dss.item.add(fx.core('b'), dss.cfg.energyItem, 4);
    fx.fill(fx.core('b2'));
    const before1 = fx.snap('b');
    const before2 = fx.snap('b2');
    assert.deepEqual(plain(dss.build.removeBlock('b', to, { confirm: true })), {
      ok: false,
      reason: 'no_room',
      overflow: { energy_block: 3, ore: 5, metal: 3 },
    });
    assert.deepEqual(fx.snap('b'), before1);
    assert.deepEqual(fx.snap('b2'), before2);
    assert.deepEqual(fx.calls.close, []);
    assert.deepEqual(fx.timeline, []);
    assert.equal(dss.place.state('b'), 'open');
    // 预演有空间，但同步的 unbuild 订阅者在正式运输前占用了目标核心。
    const late = world();
    blockToRemove(late, 5);
    const target = late.dss.wormhole.coreOf('b2');
    const source = late.snap('b');
    late.dss.on('unbuild', () => late.fill(late.core('b2')));
    assert.deepEqual(plain(late.dss.build.removeBlock('b', target, { confirm: true })), {
      ok: false,
      reason: 'no_room',
      overflow: { energy_block: 3, ore: 5, metal: 3 },
    });
    assert.deepEqual(late.snap('b'), source);
    assert.deepEqual(late.calls.close, []);
    assert.deepEqual(late.events('blockremove'), []);
    assert.deepEqual(late.events('wormhole'), []);

    const moved = world();
    blockToRemove(moved, 5);
    const oldTarget = moved.dss.wormhole.coreOf('b2');
    moved.dss.on('unbuild', () => moved.dss.build.move(oldTarget, 2, 3));
    assert.deepEqual(plain(moved.dss.build.removeBlock('b', oldTarget, { confirm: true })), { ok: false, reason: 'bad_target' });
    assert.deepEqual(moved.calls.close, []);
    assert.deepEqual(moved.events('blockremove'), []);
  });
}

/** 本块产品文件（单一入口邻接表的扫描范围）。 */
const DOMAIN_FILES = ['js/30-item.js', 'js/40-build.js', 'js/45-wormhole.js'];

/** 调用方一栏里代表「函数体之外的载入期代码」的写法。 */
const LOAD_TIME = '(载入期)';

/**
 * 单一入口邻接表：一行一个语义。
 *  - entry：这个语义的唯一入口（稳定符号）；
 *  - callers：本块三个产品文件里调用 entry 的全部函数（边），多一个少一个都红；
 *  - raw：这个语义的内联写法（绕过入口的第二条路径）；files 是它的扫描范围，only 是允许出现它的函数（入口自身的实现）；
 *    raw 为 null 表示内联写法由别处的门禁判（见 note）；
 *  - bad：一行会被 raw 判红的反例（自检用）。
 * @type {Array<{ semantic: string, entry: string, callers: string[], raw: RegExp | null, files: string[], only: string[], bad: string, note?: string }>}
 */
const SINGLE_ENTRY = [
  {
    semantic: '读建筑定义字段',
    entry: 'dss.build.field',
    callers: [
      'dss.build.buildDays', 'dss.build.charge', 'dss.build.finish', 'dss.build.finishUpgrade', 'dss.build.fit', 'dss.build.list',
      'dss.build.maintain', 'dss.build.move', 'dss.build.place', 'dss.build.prepay', 'dss.build.refund', 'dss.build.remove', 'dss.build.scan',
      'dss.build.wear', 'dss.build.wearAll', 'dss.build.yieldCells', 'dss.build.yieldCount', 'dss.build.yieldOut', 'dss.wormhole.isCoreType',
    ],
    raw: null,
    files: [],
    only: [],
    bad: '',
    note: '内联写法由 tests/00-core.test.js「源文件读建筑字段只经 dss.build.field」判',
  },
  {
    semantic: '需求单规范化（值为 undefined 的键当作没有、件数须为非负整数）',
    entry: 'dss.item.demand',
    callers: ['dss.build.place', 'dss.build.prepay', 'dss.build.refund', 'dss.build.yieldOut', 'dss.item.addMany', 'dss.item.has', 'dss.item.take', 'dss.wormhole.send'],
    raw: /dss\.item\.checkCount\(/,
    files: DOMAIN_FILES,
    only: ['dss.item.add', 'dss.item.demand', 'dss.item.remove'],
    bad: '  dss.item.checkCount(list[id], id);',
  },
  {
    semantic: '几份物品清单按物品相加',
    entry: 'dss.item.sum',
    callers: ['dss.build.refund', 'dss.build.removeBlock', 'dss.build.yieldOut'],
    raw: /\((?:\w+\[id\] \|\| 0|Object\.hasOwn\(\w+, id\) \? \w+\[id\] : 0)\) \+ \w+(?:\.\w+)*\[id\]/,
    files: DOMAIN_FILES,
    only: ['dss.item.sum'],
    bad: '  pool[id] = (pool[id] || 0) + p.returned[id];',
  },
  {
    semantic: '物品堆叠上限（未登记的按 stackMax 并告警一次）',
    entry: 'dss.item.stackOf',
    callers: ['dss.build.onLoad', 'dss.build.removeBlock', 'dss.item.add', 'dss.item.space'],
    raw: /\.stack\b|dss\.cfg\.stackMax(?!\s*=[^=])/,
    files: DOMAIN_FILES,
    only: ['dss.item.register', 'dss.item.stackOf'],
    bad: '  const max = dss.item.get(id) ? dss.item.get(id).stack : dss.cfg.stackMax;',
  },
  {
    semantic: '建筑能不能落在某格（几何与地块特征）',
    entry: 'dss.build.fit',
    callers: ['dss.build.move', 'dss.build.place'],
    raw: /dss\.grid\.canPlace\(|dss\.layer\.match\(/,
    files: DOMAIN_FILES,
    only: ['dss.build.fit'],
    bad: '  if (!dss.grid.canPlace(block, x, y, w, h, { layer })) {',
  },
  {
    semantic: '建筑的量（磨损量、电量）须为非负整数',
    entry: 'dss.build.checkAmount',
    callers: ['dss.build.charge', 'dss.build.drain', 'dss.build.wear'],
    raw: /Number\.isInteger\(/,
    files: ['js/40-build.js'],
    only: ['dss.build.checkAddr', 'dss.build.checkAmount', 'dss.build.checkDef'],
    bad: '  if (!Number.isInteger(amount) || amount < 0) {',
  },
  {
    semantic: '是不是工地（停工原因里有 build）',
    entry: 'dss.build.isBuilt',
    callers: ['dss.build.finish', 'dss.build.finishUpgrade', 'dss.build.wearAll'],
    raw: /\.stop\.build\b/,
    files: DOMAIN_FILES,
    only: ['dss.build.isBuilt'],
    bad: '  if (g.obj.stop.build !== true) {',
  },
  {
    semantic: '设或清停工原因',
    entry: 'dss.build.setStop',
    callers: ['dss.build.finish', 'dss.build.finishUpgrade', 'dss.build.maintain', 'dss.build.wear'],
    raw: /\.stop\[|delete [\w.]+\.stop\b/,
    files: DOMAIN_FILES,
    only: ['dss.build.setStop'],
    bad: '  g.obj.stop[reason] = true;',
  },
  {
    semantic: '拆一座建筑该返还的东西（容器内容加造价，作业不退）',
    entry: 'dss.build.refund',
    callers: ['dss.build.remove', 'dss.build.removeBlock'],
    raw: /dss\.item\.contents\(/,
    files: ['js/40-build.js'],
    only: ['dss.build.onLoad', 'dss.build.refund'],
    bad: '  const back = dss.item.contents(g.obj.inv);',
  },
  {
    semantic: '生效定义的写入（从初始副本重算）',
    entry: 'dss.build.recompute',
    callers: [LOAD_TIME, 'dss.build.onLoad', 'dss.build.register'],
    raw: /dss\.build\.defs\[/,
    files: DOMAIN_FILES,
    only: ['dss.build.def', 'dss.build.recompute'],
    bad: '  dss.build.defs[id] = dss.build.clone(def);',
  },
  {
    semantic: '建筑类型是不是虫洞核心（虫洞文件内）',
    entry: 'dss.wormhole.isCoreType',
    callers: ['dss.wormhole.coresIn', 'dss.wormhole.isCore'],
    raw: /'core'\)/,
    files: ['js/45-wormhole.js'],
    only: ['dss.wormhole.isCoreType'],
    bad: '  return dss.build.field(g.type, \'core\') === true;',
  },
  {
    semantic: '枚举虫洞核心',
    entry: 'dss.wormhole.coresIn',
    callers: ['dss.wormhole.coreOf', 'dss.wormhole.cores'],
    raw: /dss\.build\.list\(/,
    files: ['js/45-wormhole.js'],
    only: ['dss.wormhole.coresIn'],
    bad: '  for (const e of dss.build.list({ block })) {',
  },
  {
    semantic: '从别的容器扣物品（虫洞运输唯一入口）',
    entry: 'dss.wormhole.send',
    callers: ['dss.build.place', 'dss.build.prepay', 'dss.build.removeBlock'],
    raw: /dss\.item\.(?:take|remove)\(/,
    files: ['js/40-build.js', 'js/45-wormhole.js'],
    only: ['dss.wormhole.send'],
    bad: '  dss.item.take(dss.build.container(o.from), cost);',
  },
  {
    semantic: '跨区块运费',
    entry: 'dss.wormhole.freight',
    callers: ['dss.build.removeBlock', 'dss.wormhole.send'],
    raw: /dss\.cfg\.freight(?:Base|PerHop)(?!\s*=[^=])/,
    files: DOMAIN_FILES,
    only: ['dss.wormhole.freight'],
    bad: '  const fee = dss.cfg.freightBase + dss.cfg.freightPerHop;',
  },
];

/**
 * 去掉一行的行尾 // 注释（引号内的不算）；整行注释（//、JSDoc 的开头与星号行）返回空串。
 * @param {string} line
 * @returns {string}
 */
function codeOf(line) {
  const t = line.trim();
  if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')) {
    return '';
  }
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = '';
      }
    } else if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
    } else if (ch === '/' && line[i + 1] === '/') {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * 把源文本切成「所属函数 → 代码行」：顶层 dss.a.b = function 起到行首 }; 止算该函数，其余算载入期。
 * @param {string} text
 * @returns {Array<{ owner: string, line: number, code: string }>}
 */
function ownedLines(text) {
  const out = [];
  let owner = LOAD_TIME;
  text.split('\n').forEach((raw, i) => {
    const head = raw.match(/^(dss(?:\.[A-Za-z_$][\w$]*)+)\s*=\s*function\b/);
    if (head) {
      owner = head[1];
    }
    const code = codeOf(raw);
    if (code.trim() !== '') {
      out.push({ owner, line: i + 1, code });
    }
    if (owner !== LOAD_TIME && raw.startsWith('};')) {
      owner = LOAD_TIME;
    }
  });
  return out;
}

/**
 * 拿邻接表核对源码。
 * @param {Record<string, string>} texts 文件名 → 源文本（须含 DOMAIN_FILES 全部）
 * @param {typeof SINGLE_ENTRY} table
 * @returns {string[]} 问题列表，空＝表与源码一致
 */
function checkSingleEntry(texts, table) {
  const bad = [];
  /** @type {Record<string, Array<{ owner: string, line: number, code: string }>>} */
  const owned = {};
  for (const file of DOMAIN_FILES) {
    owned[file] = ownedLines(texts[file]);
  }
  const all = DOMAIN_FILES.flatMap((file) => owned[file]);
  for (const row of table) {
    if (!all.some((l) => l.owner === row.entry)) {
      bad.push(row.entry + ' 表里有、源码里没有这个入口');
      continue;
    }
    const call = new RegExp(row.entry.replace(/[.$]/g, '\\$&') + '(?:\\.call)?\\(');
    const actual = Array.from(new Set(all.filter((l) => call.test(l.code)).map((l) => l.owner))).sort();
    const declared = row.callers.slice().sort();
    for (const c of actual.filter((x) => !declared.includes(x))) {
      bad.push(row.entry + ' 源码里有、表里没有的调用方：' + c);
    }
    for (const c of declared.filter((x) => !actual.includes(x))) {
      bad.push(row.entry + ' 表里有、源码里没有的调用方：' + c);
    }
    if (row.raw === null) {
      continue;
    }
    const raw = row.raw;
    let inside = 0;
    for (const file of row.files) {
      for (const l of owned[file]) {
        if (raw.test(l.code)) {
          if (row.only.includes(l.owner)) {
            inside += 1;
          } else {
            bad.push(file + ':' + l.line + ' 绕过唯一入口 ' + row.entry + '（' + row.semantic + '），出现在 ' + l.owner);
          }
        }
      }
    }
    if (inside === 0) {
      bad.push(row.entry + ' 的内联写法在入口自身里也找不到，判据已失效：' + String(raw));
    }
  }
  return bad;
}

/** 登记结构测试：邻接表与源码一致，且每一行判据都能判红（自检）。 */
function singleEntry() {
  test('块 D 单一入口邻接表与源码一致', () => {
    /** @type {Record<string, string>} */
    const texts = {};
    for (const file of DOMAIN_FILES) {
      texts[file] = fs.readFileSync(path.join(ROOT, file), 'utf8');
    }
    assert.deepEqual(checkSingleEntry(texts, SINGLE_ENTRY), []);
    // 自检：每一行的判据都得能判红，否则这张表只是摆设
    for (const row of SINGLE_ENTRY) {
      const file = row.files[0] || 'js/40-build.js';
      // 多一条绕过入口的内联写法 → 红
      if (row.raw !== null) {
        const inline = { ...texts, [file]: texts[file] + 'dss.build.zzBypass = function () {\n' + row.bad + '\n};\n' };
        assert.ok(checkSingleEntry(inline, [row]).some((p) => p.includes('绕过唯一入口 ' + row.entry + '（') && p.includes('dss.build.zzBypass')), '内联反例未被报出：' + row.semantic);
      }
      // 源码多一个表里没有的调用方 → 红
      const extra = { ...texts, [file]: texts[file] + 'dss.build.zzCaller = function () {\n  return ' + row.entry + '();\n};\n' };
      assert.ok(checkSingleEntry(extra, [row]).includes(row.entry + ' 源码里有、表里没有的调用方：dss.build.zzCaller'), '多出的调用方未被报出：' + row.entry);
      // 表里多一个源码没有的调用方 → 红
      const stale = { ...row, callers: [...row.callers, 'dss.build.zzGone'] };
      assert.ok(checkSingleEntry(texts, [stale]).includes(row.entry + ' 表里有、源码里没有的调用方：dss.build.zzGone'), '过期的调用方未被报出：' + row.entry);
      // 表里的入口在源码里不存在 → 红
      assert.deepEqual(checkSingleEntry(texts, [{ ...row, entry: row.entry + 'Gone' }]), [row.entry + 'Gone 表里有、源码里没有这个入口'], '不存在的入口未被报出：' + row.entry);
    }
  });
}

// tests/45-wormhole.test.js 载入本文件只为取 world() 时先置 globalThis.dssFixtureOnly，此时不登记上面的场景（否则会在它的进程里重跑一遍）。
if (!globalThis.dssFixtureOnly) {
  scenarios();
  singleEntry();
}
