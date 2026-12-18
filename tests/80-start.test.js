// @ts-check
// [模块职责] 块 G（开局内容）的整合测试：按 index.html 的真实顺序载入除 99-boot 外的全部真实脚本，逐条验收 G.feature 的场景。
// [怎么跑] 仓库根目录运行 node --test "tests/80-start.test.js"；每个 test 名＝G.feature 的 Scenario 标题。
// [跳过规则] 只有三种跳过，都会在输出里写明原因：
//   1. index.html 列出的脚本有的还不在仓库里（A–E 没合全）：整合场景全部跳过，只跑静态的「开局登记清单…」；
//   2. 别块的高档接口不存在（如 dss.job、dss.build.scan）：依赖它的场景跳过；
//   3. js/80-start.js 文件头「本棒未写的档」声明没写某档：该档的场景与子断言跳过。
// [覆盖与扩展点] 后人改了开局内容导致本文件变红时，受 0 删除约束，只能用 if (0) { … } 包起旧测试再在文末加新测试。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');
const { load, plain, ROOT } = require('./_harness.js');

const START = path.join(ROOT, 'js', '80-start.js');

/** index.html 里除 99-boot 外的脚本名（真实入口的真实顺序）。 */
const FILES = Array.from(
  fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="js\/([^"]+)\.js"><\/script>/g),
).map((m) => m[1]).filter((n) => n !== '99-boot');

/** index.html 列了但仓库里还没有的脚本。 */
const MISSING = FILES.filter((n) => !fs.existsSync(path.join(ROOT, 'js', n + '.js')));

/**
 * 本块写了哪几档：读 js/80-start.js 文件头「本棒未写的档」一行。
 * 该行只有两种写法（final/handover.md）：「无（P0/P1/P2 全完成）」或「未写 P2：原因…」。
 * 只看标签之后、第一个冒号之前的那段：标签自己含「未写」二字，冒号后的原因里也可能提到别的档，都不算。
 * @returns {{ P1: boolean, P2: boolean }}
 */
function tiers() {
  const label = '// [本棒未写的档]';
  const head = fs.readFileSync(START, 'utf8').split('\n').find((l) => l.startsWith(label));
  assert.ok(head, 'js/80-start.js 文首缺「本棒未写的档」一行');
  const said = head.slice(label.length).trim().split(/[：:]/)[0];
  assert.ok(/^(无|未写)/.test(said), '「本棒未写的档」一行须以「无」或「未写」开头，实际：' + said);
  const all = said.startsWith('无');
  return {
    P1: all || !said.includes('P1'),
    P2: all || !said.includes('P2'),
  };
}

/**
 * A–E 没合全时跳过本场景。
 * @param {any} t
 * @returns {boolean} 为真＝已跳过，调用方直接返回
 */
function notMerged(t) {
  if (MISSING.length === 0) {
    return false;
  }
  t.skip('未运行：index.html 列出的脚本尚未全部合入，缺 ' + MISSING.map((n) => 'js/' + n + '.js').join('、'));
  return true;
}

/**
 * 逐条检查前置条件，第一条不满足就跳过本场景。
 * @param {any} t
 * @param {Array<[boolean, string]>} needs [条件, 不满足时的说明]
 * @returns {boolean} 为真＝已跳过
 */
function lacks(t, needs) {
  for (const [ok, why] of needs) {
    if (!ok) {
      t.skip('未运行：' + why);
      return true;
    }
  }
  return false;
}

const EVENTS = [
  'taskdone',
  'placestate',
  'placeopen',
  'wormhole',
  'build',
  'buildready',
  'buildupgrade',
  'buildmaintain',
  'unbuild',
  'jobdone',
  'overdraft',
  'avatarrepair',
];

/**
 * 载入全部脚本并记录事件。
 * @returns {{ dss: any, logs: { warn: any[][], error: any[][] }, events: Array<{ name: string, p: any }> }}
 */
function fresh() {
  const h = load(FILES, { storage: true });
  /** @type {Array<{ name: string, p: any }>} */
  const events = [];
  for (const name of EVENTS) {
    h.dss.on(name, (p) => {
      events.push({ name, p: plain(p) });
    });
  }
  return {
    dss: h.dss,
    logs: h.logs,
    events,
  };
}

/** 新开局：reset 后发 newgame（等同 boot 在无存档时做的事）。 */
function newGame() {
  const g = fresh();
  g.dss.save.reset();
  g.dss.emit('newgame', {});
  return g;
}

/** 发过名为 name、且 part 里每个键都深相等的事件。 */
function seen(events, name, part) {
  return events.some((e) => e.name === name && Object.keys(part || {}).every((k) => util.isDeepStrictEqual(e.p[k], part[k])));
}

/** 区块虫洞核心的容器。 */
function coreBox(dss, block) {
  return dss.build.container(dss.wormhole.coreOf(block));
}

/** 区块核心里某物品的个数。 */
function have(dss, block, id) {
  return dss.item.count(coreBox(dss, block), id);
}

/** 把区块核心里某物品补或取到恰好 n 个。 */
function setHave(dss, block, id, n) {
  const c = coreBox(dss, block);
  const d = n - dss.item.count(c, id);
  if (d > 0) {
    assert.equal(dss.item.add(c, id, d), 0, '夹具放不进核心：' + id);
  }
  if (d < 0) {
    assert.equal(dss.item.remove(c, id, -d), true, '夹具取不出：' + id);
  }
}

/** 区块核心的全部物品清单。 */
function stock(dss, block) {
  return plain(dss.item.contents(coreBox(dss, block)));
}

/** 空间站里唯一一座 type 的地址。 */
function only(dss, type) {
  const l = dss.build.list({ block: 'station_core', type });
  assert.equal(l.length, 1, '开局应恰有一座 ' + type);
  return {
    block: 'station_core',
    x: l[0].x,
    y: l[0].y,
  };
}

/** 机器当前的作业。 */
function jobOf(dss, addr) {
  return plain(dss.build.get(addr).obj.job);
}

/** 下一个月第 1 天的 day 值。 */
function nextMonth(dss) {
  return (Math.floor(dss.time.day / dss.cfg.daysPerMonth) + 1) * dss.cfg.daysPerMonth;
}

/** 在中央 30×20（x 14–43、y 14–33）里经 dss.grid.canPlace 找一处 w×h 空位。 */
function spot(dss, w, h) {
  for (let y = 14; y + h - 1 <= 33; y += 1) {
    for (let x = 14; x + w - 1 <= 43; x += 1) {
      if (dss.grid.canPlace('station_core', x, y, w, h)) {
        return {
          x,
          y,
        };
      }
    }
  }
  return assert.fail('中央找不到 ' + w + '×' + h + ' 的空位');
}

/** 夹具免费放核心打开岩石行星地表 1，并往该核心放物品。 */
function openS1(dss, items) {
  const r = dss.build.place('rock_planet_s1', 'wormhole_core', 60, 60, { free: true });
  assert.equal(r.ok, true, '夹具打开 rock_planet_s1 失败');
  assert.equal(dss.place.state('rock_planet_s1'), 'open');
  for (const [id, n] of Object.entries(items)) {
    assert.equal(dss.item.add(coreBox(dss, 'rock_planet_s1'), id, n), 0, '夹具放不进核心：' + id);
  }
}

/** 夹具登记 (40, 40) 起 3×2 的矿脉。 */
function layOre(dss) {
  dss.area.register('fx_ore', { block: 'rock_planet_s1', x: 40, y: 40, w: 3, h: 2, floor: 'ore_vein' });
  assert.equal(dss.grid.get('rock_planet_s1', 40, 40, 'floor'), 'ore_vein');
  assert.equal(dss.grid.get('rock_planet_s1', 39, 39, 'floor'), 'plain');
}

/**
 * 从开局核心远程建虫洞核心并等到工期到期，打开岩石行星上 available 的地表区块。
 * @returns {{ r: string, c: any, placed: any }} r＝被打开的区块，c＝开局核心地址，placed＝place 的返回
 */
function buildRemoteCore(g) {
  const dss = g.dss;
  const r = dss.place.list({ kind: 'block', parent: 'rock_planet', zone: 'surface' }).find((id) => dss.place.state(id) === 'available');
  assert.ok(r, '岩石行星上应有一块 available 的地表区块');
  const c = dss.wormhole.coreOf('station_core');
  const cost = plain(dss.build.field('wormhole_core', 'cost'));
  const freight = dss.wormhole.freight('station_core', r);
  for (const [id, n] of Object.entries(cost)) {
    const need = n + (id === dss.cfg.energyItem ? freight : 0);
    if (have(dss, 'station_core', id) < need) {
      setHave(dss, 'station_core', id, need);
    }
  }
  const placed = plain(dss.build.place(r, 'wormhole_core', 0, 0, { from: c }));
  return {
    r,
    c,
    placed,
  };
}

// —— 以下三段是 final/interfaces.md §13.1 三个代码块的原文（地点地板区域、物品配方、建筑），供「开局登记清单…」逐行比对 ——
const SPEC_PLACES = `
// [P0]
dss.place.register('start_sector', { kind: 'sector', parent: null, name: '起始星区', state: 'open' });
dss.place.register('start_system', { kind: 'system', parent: 'start_sector', name: '起始恒星系', state: 'open' });
dss.place.register('rock_planet', { kind: 'body', parent: 'start_system', name: '岩石行星', state: 'open', size: 3, tags: ['vacuum', 'rock'] });
dss.place.register('station_core', { kind: 'block', parent: 'rock_planet', zone: 'orbit', name: '轨道空间站', state: 'open', w: 58, h: 48, floor: null, tags: ['vacuum', 'powered', 'no_remove_block'] });
dss.floor.register('station_deck', { name: '空间站地板', tags: ['station', 'low_gravity'] });
dss.floor.register('station_vacuum', { name: '舱外真空', tags: ['vacuum', 'low_gravity'] });
dss.area.register('station_space_h', { block: 'station_core', name: '舱外真空（横）', x: 0, y: 10, w: 58, h: 28, floor: 'station_vacuum' });
dss.area.register('station_space_v', { block: 'station_core', name: '舱外真空（纵）', x: 10, y: 0, w: 38, h: 48, floor: 'station_vacuum' });
dss.area.register('station_deck_h', { block: 'station_core', name: '甲板（横）', x: 4, y: 14, w: 50, h: 20, floor: 'station_deck' });
dss.area.register('station_deck_v', { block: 'station_core', name: '甲板（纵）', x: 14, y: 4, w: 30, h: 40, floor: 'station_deck' });
for (let i = 1; i <= dss.place.surfaceCount('rock_planet'); i++) dss.place.register('rock_planet_s' + i, { kind: 'block', parent: 'rock_planet', zone: 'surface', name: '岩石行星地表 ' + i, state: i === 1 ? 'available' : 'hidden' });
// [P1]
dss.tag.register('vein', { name: '矿脉（任一种）' });
dss.floor.register('ore_vein', { name: '矿脉', tags: ['vacuum', 'rock', 'vein'], yields: { ore: 1 } });
dss.area.register('rock_planet_s1_ore', { block: 'rock_planet_s1', name: '矿脉（手动测试）', x: 20, y: 20, w: 6, h: 4, floor: 'ore_vein' });
// [P2]
dss.tag.register('rare_vein', { name: '稀有矿脉' });
dss.floor.register('rare_ore_vein', { name: '稀有矿脉', tags: ['vacuum', 'rock', 'vein', 'rare_vein'], yields: { rare_ore: 1 } });
dss.area.register('rock_planet_s1_rare', { block: 'rock_planet_s1', name: '稀有矿脉（手动测试）', x: 26, y: 20, w: 3, h: 4, floor: 'rare_ore_vein' });
`;

const SPEC_ITEMS = `
// [P0]
dss.item.register('ore', { name: '矿石' });
dss.item.register('metal', { name: '金属' });
// [P2]
dss.item.register('rare_ore', { name: '稀有矿石' });
dss.item.register('rare_metal', { name: '稀有金属' });
// [P1]
dss.recipe.register('metal_smelter', { mode: 'timer', days: 3, tokens: 10000, in: { ore: 4 }, out: { metal: 2 } });
dss.recipe.register('drone_factory', { tokens: 20000, in: { metal: 2 }, out: { cargo_drone: 1, work_drone: 1 } });
dss.recipe.register('asteroid_catcher', { tokens: 5000, in: {}, out: { ore: 4 } });
dss.recipe.register('rock_miner', { tokens: 5000, in: {}, out: {} });
// [P2]
dss.recipe.register('refinery', { mode: 'timer', days: 3, tokens: 10000, in: { rare_ore: 4 }, out: { rare_metal: 1 } });
`;

const SPEC_BUILDS = `
// [P0]
dss.build.extend('building_template', 'wormhole_core', {
  cat: 'logistics',
  name: '虫洞核心',
  w: 3,
  h: 3,
  core: true,
  noRemove: true,
  hp: 0,
  slots: 20,
  cost: {
    metal: 10,
    energy_block: 50,
  },
  tokens: 400000,
  buildDays: 10,
});
dss.build.extend('building_template', 'solar_panel', {
  cat: 'production',
  name: '太阳能板',
  w: 2,
  h: 2,
  cost: {
    metal: 5,
  },
  buildDays: 3,
  powerGen: 1000,
  requires: ['vacuum'],
  forbids: ['station'],
});
dss.build.extend('building_template', 'drone_factory', {
  cat: 'logistics',
  name: '无人机工厂',
  w: 3,
  h: 2,
  cost: {
    metal: 20,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'asteroid_catcher', {
  cat: 'production',
  name: '小行星捕获器',
  w: 3,
  h: 3,
  cost: {
    metal: 15,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'metal_smelter', {
  cat: 'processing',
  name: '金属冶炼炉',
  w: 2,
  h: 2,
  cost: {
    metal: 10,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'basic_compute_array', {
  cat: 'compute',
  name: '基础计算阵列',
  w: 2,
  h: 2,
  compute: 1000000,
  load: 200000,
  cost: {
    metal: 10,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'basic_scan_array', {
  cat: 'transport',
  name: '基础扫描阵列',
  w: 2,
  h: 2,
  scan: true,
  cost: {
    metal: 10,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'damaged_segment', {
  template: true,
  cat: 'decor',
  name: '未修舱段',
  hp: 0,
  noRemove: true,
  tokens: 0,
  upgrade: {
    cost: {
      metal: 10,
    },
    tokens: 500000,
    days: 90,
    to: null,
  },
});
dss.build.extend('damaged_segment', 'damaged_segment_h', {
  name: '未修舱段（南北）',
  w: 30,
  h: 10,
});
dss.build.extend('damaged_segment', 'damaged_segment_v', {
  name: '未修舱段（东西）',
  w: 10,
  h: 20,
});
// [P1]
dss.build.extend('building_template', 'rock_miner', {
  cat: 'production',
  name: '采矿机',
  w: 2,
  h: 2,
  cost: {
    metal: 10,
  },
  buildDays: 5,
  requiresAny: ['vein'],
  yieldTag: 'vein',
});
// [P2]
dss.build.extend('building_template', 'power_tower', {
  cat: 'logistics',
  name: '电力塔',
  w: 1,
  h: 1,
  cost: {
    metal: 5,
  },
  buildDays: 2,
  powerRange: 16,
});
dss.build.extend('building_template', 'battery_bank', {
  cat: 'production',
  name: '电池',
  w: 2,
  h: 1,
  cost: {
    metal: 10,
  },
  buildDays: 3,
  powerCap: 10000,
  battery: true,
});
dss.build.extend('building_template', 'power_packer', {
  cat: 'processing',
  name: '打包机',
  w: 2,
  h: 2,
  cost: {
    metal: 15,
  },
  buildDays: 5,
  pack: 10,
});
dss.build.extend('building_template', 'power_unpacker', {
  cat: 'processing',
  name: '解包机',
  w: 2,
  h: 2,
  cost: {
    metal: 15,
  },
  buildDays: 5,
  unpack: 10,
});
dss.build.extend('building_template', 'laser_station', {
  cat: 'logistics',
  name: '激光发射站',
  w: 3,
  h: 3,
  cost: {
    metal: 30,
  },
  tokens: 20000,
  buildDays: 10,
  laserRate: 10000,
});
dss.build.extend('building_template', 'refinery', {
  cat: 'processing',
  name: '精炼炉',
  w: 2,
  h: 2,
  cost: {
    metal: 10,
  },
  buildDays: 5,
  requires: ['vacuum', 'low_gravity'],
});
`;

test('载入期登记开局地点、地板种类与区域', (t) => {
  if (notMerged(t)) {
    return;
  }
  const T = tiers();
  const { dss, logs } = fresh();
  const floorAt = (b, x, y) => dss.grid.get(b, x, y, 'floor');
  const tagsAt = (b, x, y) => plain(dss.layer.tagsAt(b, 'floor', x, y));

  assert.equal(dss.place.get('start_sector').kind, 'sector');
  assert.equal(dss.place.get('start_system').kind, 'system');
  assert.equal(dss.place.get('start_system').parent, 'start_sector');
  assert.equal(dss.place.get('rock_planet').kind, 'body');
  assert.equal(dss.place.get('rock_planet').parent, 'start_system');
  assert.equal(dss.place.get('rock_planet').size, 3);
  assert.deepEqual(plain(dss.place.tags('rock_planet')), ['vacuum', 'rock']);

  const station = dss.place.get('station_core');
  assert.equal(station.kind, 'block');
  assert.equal(station.parent, 'rock_planet');
  assert.equal(station.zone, 'orbit');
  assert.equal(station.floor, null);
  assert.equal(dss.place.state('station_core'), 'open');
  assert.deepEqual(plain(dss.grid.size('station_core')), { w: 58, h: 48 });
  assert.deepEqual(plain(dss.place.tags('station_core')), ['vacuum', 'powered', 'no_remove_block']);

  assert.deepEqual(plain(dss.floor.get('station_deck').tags), ['station', 'low_gravity']);
  assert.deepEqual(plain(dss.floor.get('station_vacuum').tags), ['vacuum', 'low_gravity']);
  assert.deepEqual(plain(dss.area.list('station_core')), ['station_space_h', 'station_space_v', 'station_deck_h', 'station_deck_v']);

  for (const [x, y] of [[14, 14], [43, 33], [20, 5], [5, 20]]) {
    assert.equal(floorAt('station_core', x, y), 'station_deck', '甲板 ' + x + ',' + y);
  }
  assert.deepEqual(tagsAt('station_core', 14, 14), ['floor', 'station', 'low_gravity']);
  for (const [x, y] of [[0, 12], [12, 0], [57, 37], [10, 10]]) {
    assert.equal(floorAt('station_core', x, y), 'station_vacuum', '舱外真空 ' + x + ',' + y);
  }
  assert.deepEqual(tagsAt('station_core', 0, 12), ['floor', 'vacuum', 'low_gravity']);
  for (const [x, y] of [[0, 0], [9, 9], [57, 0], [48, 47]]) {
    assert.equal(floorAt('station_core', x, y), null, '无地板 ' + x + ',' + y);
    assert.equal(dss.layer.tagsAt('station_core', 'floor', x, y), null, '无地板 ' + x + ',' + y);
  }

  const surface = dss.place.list({ kind: 'block', parent: 'rock_planet', zone: 'surface' });
  assert.equal(surface.length, dss.place.surfaceCount('rock_planet'));
  assert.ok(surface.length > 1);
  assert.equal(surface.filter((id) => dss.place.state(id) === 'available').length, 1);
  assert.equal(surface.filter((id) => dss.place.state(id) === 'hidden').length, surface.length - 1);
  for (const id of surface) {
    assert.deepEqual(plain(dss.grid.size(id)), { w: 128, h: 128 }, id);
    assert.deepEqual(plain(dss.place.tags(id)), ['vacuum', 'rock'], id);
    assert.equal(floorAt(id, 0, 0), 'plain', id);
    assert.deepEqual(tagsAt(id, 0, 0), ['floor', 'vacuum', 'rock'], id);
  }
  assert.deepEqual(plain(dss.place.list({ kind: 'block', parent: 'rock_planet', zone: 'orbit' })), ['station_core']);
  assert.deepEqual(plain(dss.place.list({ kind: 'body' })), ['rock_planet']);

  assert.equal(dss.tag.has('metal_ore'), false);
  assert.equal(dss.floor.has('metal_ore_vein'), false);
  if (T.P1) {
    assert.equal(dss.tag.has('vein'), true);
    const ore = dss.floor.get('ore_vein');
    assert.equal(ore.name, '矿脉');
    assert.deepEqual(plain(ore.tags), ['vacuum', 'rock', 'vein']);
    assert.deepEqual(plain(ore.yields), { ore: 1 });
    for (const [x, y] of [[20, 20], [25, 23]]) {
      assert.equal(floorAt('rock_planet_s1', x, y), 'ore_vein', '矿脉 ' + x + ',' + y);
    }
    for (const [x, y] of [[19, 20], [29, 23], [20, 24]]) {
      assert.equal(floorAt('rock_planet_s1', x, y), 'plain', '地面 ' + x + ',' + y);
    }
    assert.deepEqual(tagsAt('rock_planet_s1', 20, 20), ['floor', 'vacuum', 'rock', 'vein']);
  }
  if (T.P2) {
    assert.equal(dss.tag.has('rare_vein'), true);
    const rare = dss.floor.get('rare_ore_vein');
    assert.equal(rare.name, '稀有矿脉');
    assert.deepEqual(plain(rare.tags), ['vacuum', 'rock', 'vein', 'rare_vein']);
    assert.deepEqual(plain(rare.yields), { rare_ore: 1 });
    for (const [x, y] of [[26, 20], [28, 23]]) {
      assert.equal(floorAt('rock_planet_s1', x, y), 'rare_ore_vein', '稀有矿脉 ' + x + ',' + y);
    }
    assert.deepEqual(tagsAt('rock_planet_s1', 26, 20), ['floor', 'vacuum', 'rock', 'vein', 'rare_vein']);
  }
  const areas = [];
  if (T.P1) {
    areas.push('rock_planet_s1_ore');
  }
  if (T.P2) {
    areas.push('rock_planet_s1_rare');
  }
  assert.deepEqual(plain(dss.area.list('rock_planet_s1')), areas);

  assert.deepEqual(plain(logs.error), []);
  assert.deepEqual(plain(logs.warn), []);
});

test('载入期登记开局物品配方与建筑', (t) => {
  if (notMerged(t)) {
    return;
  }
  const T = tiers();
  const { dss } = fresh();
  const f = (id, key) => plain(dss.build.field(id, key));

  const items = ['energy_block', 'cargo_drone', 'work_drone', 'ore', 'metal'].concat(T.P2 ? ['rare_ore', 'rare_metal'] : []);
  assert.deepEqual(plain(dss.item.ids()).sort(), items.slice().sort());
  assert.equal(dss.item.known('metal_ore'), false);

  if (T.P1) {
    assert.deepEqual(plain(dss.recipe.ids()).slice(0, 3), ['metal_smelter', 'drone_factory', 'asteroid_catcher']);
    const smelt = plain(dss.recipe.of('metal_smelter'));
    assert.deepEqual([smelt.in, smelt.out, smelt.mode, smelt.days, smelt.tokens], [{ ore: 4 }, { metal: 2 }, 'timer', 3, 10000]);
    const fac = plain(dss.recipe.of('drone_factory'));
    assert.deepEqual([fac.in, fac.out, fac.mode, fac.tokens], [{ metal: 2 }, { cargo_drone: 1, work_drone: 1 }, 'month', 20000]);
    const cat = plain(dss.recipe.of('asteroid_catcher'));
    assert.deepEqual([cat.in, cat.out, cat.mode, cat.tokens], [{}, { ore: 4 }, 'month', 5000]);
  }

  const cats = {
    solar_panel: 'production',
    wormhole_core: 'logistics',
    drone_factory: 'logistics',
    asteroid_catcher: 'production',
    metal_smelter: 'processing',
    basic_compute_array: 'compute',
    basic_scan_array: 'transport',
  };
  for (const [id, cat] of Object.entries(cats)) {
    assert.equal(f(id, 'cat'), cat, id);
  }
  assert.equal(dss.build.known('drone_hangar'), false);

  const seven = Object.keys(cats);
  for (const id of seven.concat(['damaged_segment'])) {
    assert.equal(dss.build.source(id).from, 'building_template', id);
  }
  for (const id of ['damaged_segment_h', 'damaged_segment_v']) {
    assert.equal(dss.build.source(id).from, 'damaged_segment', id);
  }
  for (const id of seven.concat(['damaged_segment', 'damaged_segment_h', 'damaged_segment_v'])) {
    assert.equal(f(id, 'sprite'), 'placeholder', id);
    assert.equal(f(id, 'layer'), 'building', id);
    assert.deepEqual(f(id, 'readLayers'), ['floor'], id);
    assert.equal('pop' in dss.build.def(id), false, id);
  }

  assert.equal(f('wormhole_core', 'core'), true);
  assert.equal(f('wormhole_core', 'noRemove'), true);
  assert.equal(f('wormhole_core', 'hp'), 0);
  assert.equal(f('wormhole_core', 'slots'), 20);
  assert.deepEqual(f('wormhole_core', 'cost'), { metal: 10, energy_block: 50 });
  assert.equal(f('wormhole_core', 'tokens'), 400000);
  assert.equal(f('wormhole_core', 'buildDays'), 10);
  for (const id of seven.filter((x) => x !== 'wormhole_core')) {
    assert.ok(f(id, 'hp') > 0, id + ' 要磨损');
  }
  for (const id of ['drone_factory', 'asteroid_catcher', 'metal_smelter']) {
    assert.equal(f(id, 'slots'), 0, id);
    assert.equal('slots' in dss.build.def(id), false, id);
    assert.equal('factory' in dss.build.def(id), false, id);
  }
  assert.equal(f('basic_compute_array', 'compute'), 1000000);
  assert.equal(f('basic_compute_array', 'load'), 200000);
  assert.equal(f('basic_scan_array', 'scan'), true);
  assert.ok(f('solar_panel', 'powerGen') > 0);
  assert.deepEqual(f('solar_panel', 'requires'), ['vacuum']);
  assert.deepEqual(f('solar_panel', 'forbids'), ['station']);
  assert.deepEqual(f('metal_smelter', 'requires'), []);
  assert.deepEqual(f('metal_smelter', 'forbids'), []);

  assert.equal(f('damaged_segment', 'template'), true);
  for (const [id, w, h] of [['damaged_segment_h', 30, 10], ['damaged_segment_v', 10, 20]]) {
    assert.deepEqual([f(id, 'w'), f(id, 'h')], [w, h], id);
    assert.equal(f(id, 'template'), false, id);
    assert.equal(f(id, 'noRemove'), true, id);
    assert.equal(f(id, 'hp'), 0, id);
    assert.deepEqual(f(id, 'upgrade'), { cost: { metal: 10 }, tokens: 500000, days: 90, to: null }, id);
  }
  assert.equal(dss.drone.workNeed('damaged_segment_h'), 300);
  assert.equal(dss.drone.workNeed('damaged_segment_v'), 200);
  assert.equal(dss.drone.workNeed('metal_smelter'), 4);
  assert.equal(dss.drone.cargoNeed('metal_smelter', { metal: 10 }), 2);
  for (const id of seven.concat(['damaged_segment_h', 'damaged_segment_v'])) {
    assert.ok(f(id, 'buildDays') >= 1, id);
  }
});

test('第十轮新增建筑与采矿机配方的登记', (t) => {
  if (notMerged(t)) {
    return;
  }
  if (lacks(t, [[tiers().P2, 'js/80-start.js 文件头声明未写 P2']])) {
    return;
  }
  const { dss } = newGame();
  const f = (id, key) => plain(dss.build.field(id, key));

  assert.ok(dss.recipe.ids().indexOf('rock_miner') >= 3);
  const r = plain(dss.recipe.of('rock_miner'));
  assert.deepEqual([r.in, r.out, r.mode, r.tokens], [{}, {}, 'month', 5000]);

  const cats = {
    rock_miner: 'production',
    battery_bank: 'production',
    power_packer: 'processing',
    power_unpacker: 'processing',
    power_tower: 'logistics',
    laser_station: 'logistics',
  };
  const six = Object.keys(cats);
  for (const id of six) {
    assert.equal(dss.build.source(id).from, 'building_template', id);
    assert.equal(f(id, 'sprite'), 'placeholder', id);
    assert.equal(f(id, 'layer'), 'building', id);
    assert.equal(f(id, 'hp'), 30, id);
    assert.equal(f(id, 'cat'), cats[id], id);
    assert.deepEqual(f(id, 'requires'), [], id);
    assert.deepEqual(f(id, 'forbids'), [], id);
    assert.equal(f(id, 'powerUse'), 0, id);
    if (id !== 'rock_miner') {
      assert.deepEqual(f(id, 'requiresAny'), [], id);
    }
  }
  assert.deepEqual([f('rock_miner', 'w'), f('rock_miner', 'h')], [2, 2]);
  assert.deepEqual(f('rock_miner', 'requiresAny'), ['vein']);
  assert.equal(f('rock_miner', 'yieldTag'), 'vein');
  assert.deepEqual(f('rock_miner', 'cost'), { metal: 10 });
  assert.equal(f('power_tower', 'powerRange'), 16);
  assert.equal(f('battery_bank', 'battery'), true);
  assert.equal(f('battery_bank', 'powerCap'), 10000);
  assert.equal(f('power_packer', 'pack'), 10);
  assert.equal(f('power_unpacker', 'unpack'), 10);
  assert.equal(f('laser_station', 'laserRate'), 10000);
  assert.equal(f('laser_station', 'tokens'), 20000);

  const placed = dss.build.list({ block: 'station_core' }).map((b) => b.type);
  assert.ok(placed.length > 0);
  for (const id of six) {
    assert.equal(placed.includes(id), false, '开局不放 ' + id);
  }
});

test('新增建筑按白名单黑名单放置且采矿机至少压一格矿脉产量按矿格数', (t) => {
  if (notMerged(t)) {
    return;
  }
  const T = tiers();
  const { dss, logs } = newGame();
  if (lacks(t, [
    [T.P1, 'js/80-start.js 文件头声明未写 P1'],
    [!!dss.job && !!dss.recipe, 'E 的 P1（dss.job、dss.recipe）未实现'],
    [typeof dss.build.yieldOut === 'function', 'D 的 P1（dss.build.yieldOut）未实现'],
  ])) {
    return;
  }
  const free = { free: true };
  const noVein = { ok: false, reason: 'tags', missing: ['vein'], forbidden: [] };
  openS1(dss, { metal: 200, cargo_drone: 4, work_drone: 16 });
  layOre(dss);

  const p = spot(dss, 2, 2);
  assert.deepEqual(plain(dss.build.place('station_core', 'rock_miner', p.x, p.y, free)), noVein);
  assert.equal(dss.build.place('station_core', 'rock_miner', 0, 20, free).reason, 'tags');
  assert.deepEqual(plain(dss.build.place('rock_planet_s1', 'rock_miner', 50, 50, free)), noVein);

  if (T.P2) {
    let first = true;
    for (const id of ['power_tower', 'battery_bank', 'power_packer', 'power_unpacker', 'laser_station']) {
      const at = first ? p : spot(dss, dss.build.field(id, 'w'), dss.build.field(id, 'h'));
      first = false;
      assert.equal(dss.build.place('station_core', id, at.x, at.y, free).ok, true, id);
    }
    assert.equal(dss.build.place('rock_planet_s1', 'laser_station', 10, 10, free).ok, true);
  }

  const one = { block: 'rock_planet_s1', x: 39, y: 39 };
  const four = { block: 'rock_planet_s1', x: 41, y: 40 };
  assert.equal(dss.build.place('rock_planet_s1', 'rock_miner', 39, 39, free).ok, true);
  assert.equal(dss.build.yieldCount({ block: 'rock_planet_s1', x: 39, y: 40 }), 1);
  assert.equal(dss.build.place('rock_planet_s1', 'rock_miner', 41, 40, free).ok, true);
  assert.equal(dss.build.yieldCount({ block: 'rock_planet_s1', x: 42, y: 41 }), 4);

  const before = stock(dss, 'rock_planet_s1');
  const planned = dss.compute.planned();
  const end = nextMonth(dss);
  const a = plain(dss.job.operate(one));
  const b = plain(dss.job.operate(four));
  assert.deepEqual([a.ok, a.end, b.ok, b.end], [true, end, true, end]);
  assert.deepEqual(jobOf(dss, one).out, { ore: 1 });
  assert.deepEqual(jobOf(dss, four).out, { ore: 4 });
  assert.deepEqual(jobOf(dss, one).in, {});
  assert.deepEqual(jobOf(dss, four).in, {});
  assert.deepEqual(stock(dss, 'rock_planet_s1'), before);
  assert.equal(dss.compute.planned(), planned + 10000);

  dss.time.advance(end - dss.time.day);
  assert.deepEqual(plain(dss.job.operate(one)).collected, { ore: 1 });
  assert.deepEqual(plain(dss.job.operate(four)).collected, { ore: 4 });
  assert.equal(have(dss, 'rock_planet_s1', 'ore'), (before.ore || 0) + 5);
  assert.deepEqual(plain(logs.error), []);
});

test('矿脉采不完多月后产量不变', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, logs } = newGame();
  if (lacks(t, [
    [tiers().P1, 'js/80-start.js 文件头声明未写 P1'],
    [!!dss.job && !!dss.recipe, 'E 的 P1（dss.job、dss.recipe）未实现'],
    [typeof dss.build.yieldOut === 'function', 'D 的 P1（dss.build.yieldOut）未实现'],
  ])) {
    return;
  }
  openS1(dss, { metal: 200, cargo_drone: 4, work_drone: 16 });
  layOre(dss);
  const m = { block: 'rock_planet_s1', x: 41, y: 40 };
  assert.equal(dss.build.place('rock_planet_s1', 'rock_miner', 41, 40, { free: true }).ok, true);
  const ore0 = have(dss, 'rock_planet_s1', 'ore');

  assert.equal(dss.job.operate(m).ok, true);
  for (let i = 0; i < 3; i += 1) {
    dss.time.advance(nextMonth(dss) - dss.time.day);
    const r = plain(dss.job.operate(m));
    assert.equal(r.ok, true, '第 ' + (i + 1) + ' 个月');
    assert.deepEqual(r.collected, { ore: 4 }, '第 ' + (i + 1) + ' 个月');
    assert.deepEqual(jobOf(dss, m).out, { ore: 4 }, '第 ' + (i + 1) + ' 个月');
  }
  assert.equal(dss.build.yieldCount(m), 4);
  for (const [x, y] of [[41, 40], [42, 40], [41, 41], [42, 41]]) {
    assert.equal(dss.grid.get('rock_planet_s1', x, y, 'floor'), 'ore_vein');
  }
  assert.equal(have(dss, 'rock_planet_s1', 'ore'), ore0 + 12);
  assert.deepEqual(plain(logs.error), []);
});

test('采矿机按格判定产出混压两样都出且只压稀有矿脉只出稀有矿石', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, logs } = newGame();
  if (lacks(t, [
    [tiers().P2, 'js/80-start.js 文件头声明未写 P2'],
    [!!dss.job && !!dss.recipe, 'E 的 P1（dss.job、dss.recipe）未实现'],
    [typeof dss.build.yieldOut === 'function', 'D 的 P1（dss.build.yieldOut）未实现'],
  ])) {
    return;
  }
  openS1(dss, { metal: 200, cargo_drone: 4, work_drone: 16 });
  dss.area.register('fx_ore2', { block: 'rock_planet_s1', x: 40, y: 50, w: 2, h: 2, floor: 'ore_vein' });
  dss.area.register('fx_rare', { block: 'rock_planet_s1', x: 42, y: 50, w: 4, h: 2, floor: 'rare_ore_vein' });
  const mix = { block: 'rock_planet_s1', x: 41, y: 50 };
  const rare = { block: 'rock_planet_s1', x: 44, y: 50 };
  assert.equal(dss.build.place('rock_planet_s1', 'rock_miner', 41, 50, { free: true }).ok, true);
  assert.equal(dss.build.place('rock_planet_s1', 'rock_miner', 44, 50, { free: true }).ok, true);
  assert.equal(dss.build.yieldCount(mix), 4);
  assert.equal(dss.build.yieldCount(rare), 4);

  const ore0 = have(dss, 'rock_planet_s1', 'ore');
  const rare0 = have(dss, 'rock_planet_s1', 'rare_ore');
  const planned = dss.compute.planned();
  assert.equal(dss.job.operate(mix).ok, true);
  assert.equal(dss.job.operate(rare).ok, true);
  assert.deepEqual(jobOf(dss, mix).out, { ore: 2, rare_ore: 2 });
  assert.deepEqual(jobOf(dss, rare).out, { rare_ore: 4 });
  assert.deepEqual(jobOf(dss, mix).in, {});
  assert.deepEqual(jobOf(dss, rare).in, {});
  assert.equal(dss.compute.planned(), planned + 10000);

  dss.time.advance(nextMonth(dss) - dss.time.day);
  assert.deepEqual(plain(dss.job.operate(mix)).collected, { ore: 2, rare_ore: 2 });
  assert.deepEqual(plain(dss.job.operate(rare)).collected, { rare_ore: 4 });
  assert.equal(have(dss, 'rock_planet_s1', 'ore'), ore0 + 2);
  assert.equal(have(dss, 'rock_planet_s1', 'rare_ore'), rare0 + 6);
  assert.deepEqual(plain(logs.error), []);
});

test('精炼炉只能建在真空加低重力的格上并把四稀有矿石炼成一稀有金属', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, logs } = newGame();
  if (lacks(t, [
    [tiers().P2, 'js/80-start.js 文件头声明未写 P2'],
    [!!dss.job && !!dss.recipe, 'E 的 P1（dss.job、dss.recipe）未实现'],
  ])) {
    return;
  }
  const free = { free: true };
  const f = (key) => plain(dss.build.field('refinery', key));
  openS1(dss, { metal: 200 });
  layOre(dss);

  const ids = plain(dss.recipe.ids());
  assert.ok(ids.indexOf('refinery') > ids.indexOf('rock_miner') && ids.indexOf('rock_miner') >= 0);
  const r = plain(dss.recipe.of('refinery'));
  assert.deepEqual([r.in, r.out, r.mode, r.days, r.tokens], [{ rare_ore: 4 }, { rare_metal: 1 }, 'timer', 3, 10000]);
  assert.equal(dss.build.source('refinery').from, 'building_template');
  assert.deepEqual([f('cat'), f('w'), f('h'), f('cost'), f('buildDays')], ['processing', 2, 2, { metal: 10 }, 5]);
  assert.deepEqual(f('requires'), ['vacuum', 'low_gravity']);
  assert.deepEqual(f('forbids'), []);
  assert.deepEqual(f('requiresAny'), []);
  assert.equal(dss.build.list({ block: 'station_core', type: 'refinery' }).length, 0);

  const p = spot(dss, 2, 2);
  assert.deepEqual(plain(dss.build.place('station_core', 'refinery', p.x, p.y, free)), { ok: false, reason: 'tags', missing: ['vacuum'], forbidden: [] });
  const noGravity = { ok: false, reason: 'tags', missing: ['low_gravity'], forbidden: [] };
  assert.deepEqual(plain(dss.build.place('rock_planet_s1', 'refinery', 50, 50, free)), noGravity);
  assert.deepEqual(plain(dss.build.place('rock_planet_s1', 'refinery', 40, 40, free)), noGravity);

  const at = { block: 'station_core', x: 0, y: 20 };
  assert.equal(dss.build.place('station_core', 'refinery', 0, 20, free).ok, true);
  setHave(dss, 'station_core', 'rare_ore', 4);
  const end = dss.time.day + Math.max(1, Math.ceil(3 * dss.build.distanceFactor('station_core', 0, 20)));
  const started = plain(dss.job.operate(at));
  assert.deepEqual([started.ok, started.end], [true, end]);
  assert.deepEqual(jobOf(dss, at).in, { rare_ore: 4 });
  assert.deepEqual(jobOf(dss, at).out, { rare_metal: 1 });
  assert.equal(have(dss, 'station_core', 'rare_ore'), 0);

  dss.time.advance(end - dss.time.day);
  assert.deepEqual(plain(dss.job.operate(at)), { ok: false, reason: 'missing_items', collected: { rare_metal: 1 } });
  assert.equal(have(dss, 'station_core', 'rare_metal'), 1);
  assert.deepEqual(plain(logs.error), []);
});

test('开局登记清单按约定逐行写在源文件里', () => {
  const T = tiers();
  const lines = fs.readFileSync(START, 'utf8').split('\n');
  const isComment = (l) => l.trim().startsWith('//');
  // 字段行（缩进开头）行尾可多一段 // 说明，其余行须一字不差。
  const same = (line, exp) => line === exp || (/^\s/.test(exp) && line.startsWith(exp) && /^\s+\/\/ /.test(line.slice(exp.length)));

  let at = 0;
  let checked = 0;
  for (const [name, spec] of [['地点地板区域', SPEC_PLACES], ['物品配方', SPEC_ITEMS], ['建筑', SPEC_BUILDS]]) {
    let tier = '';
    let inBlock = false;
    for (const exp of spec.split('\n').filter((l) => l !== '')) {
      const mark = exp.match(/^\/\/ \[(P[012])\]$/);
      if (mark) {
        tier = mark[1];
      }
      assert.notEqual(tier, '', name + ' 代码块须以档位标记行开头');
      if (tier !== 'P0' && !T[tier]) {
        continue;
      }
      let found = -1;
      for (let i = at; i < lines.length; i += 1) {
        if (same(lines[i], exp)) {
          found = i;
          break;
        }
        // 同一个代码块里，两条登记行之间只许夹 // 注释行与空行。
        assert.ok(!inBlock || isComment(lines[i]) || lines[i].trim() === '', name + ' 代码块中间夹了别的代码（第 ' + (i + 1) + ' 行），其后才该是：' + exp);
      }
      assert.ok(found >= 0, name + ' 缺行或顺序不对：' + exp);
      at = found + 1;
      inBlock = true;
      checked += 1;
    }
  }
  assert.ok(checked > 100, '只比对了 ' + checked + ' 行，清单不该这么短');

  const code = lines.filter((l) => !isComment(l));
  assert.deepEqual(code.filter((l) => /dss\.cfg\.[\w$]+\s*=(?!=)/.test(l)), [], '内容数值写字面量，不写 cfg 赋值行');
  assert.deepEqual(code.filter((l) => /dss\.(dialogue|dialog|story|plot|quest)\b/.test(l)), [], '剧情只写注释，不登记');

  const headEnd = lines.findIndex((l) => !isComment(l));
  const head = lines.slice(0, headEnd).join('\n');
  assert.equal(lines[0], '// @ts-check');
  assert.ok(head.includes('后人怎么扩展本文件'));
});

test('新开局预置开局设施', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, logs } = newGame();
  const all = dss.build.list({ block: 'station_core' });
  const count = (type) => all.filter((b) => b.type === type).length;
  const isSeg = (type) => type === 'damaged_segment_h' || type === 'damaged_segment_v';
  const central = (x, y) => x >= 14 && x <= 43 && y >= 14 && y <= 33;

  assert.equal(count('solar_panel'), 2);
  for (const type of ['wormhole_core', 'drone_factory', 'asteroid_catcher', 'metal_smelter', 'basic_compute_array', 'basic_scan_array']) {
    assert.equal(count(type), 1, type);
  }
  assert.equal(count('damaged_segment_h'), 2);
  assert.equal(count('damaged_segment_v'), 2);
  assert.equal(all.length, 12);
  for (const b of all) {
    assert.equal(dss.build.isBuilt({ block: 'station_core', x: b.x, y: b.y }), true, b.type);
  }

  // all 是 vm 上下文里的数组，filter、map 出来的数组原型也在那边，先用 plain 转回本上下文再比。
  const corners = (type) => plain(all.filter((b) => b.type === type).map((b) => [b.x, b.y])).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  assert.deepEqual(corners('damaged_segment_h'), [[14, 4], [14, 34]]);
  assert.deepEqual(corners('damaged_segment_v'), [[4, 14], [44, 14]]);
  let segCells = 0;
  for (let y = 0; y < 48; y += 1) {
    for (let x = 0; x < 58; x += 1) {
      const hit = dss.grid.at('station_core', x, y);
      const onSeg = !!hit && isSeg(hit.obj.type);
      const arm = dss.grid.get('station_core', x, y, 'floor') === 'station_deck' && !central(x, y);
      assert.equal(onSeg, arm, '舱段格与十字四臂的甲板格应一一对应：' + x + ',' + y);
      segCells += onSeg ? 1 : 0;
    }
  }
  assert.equal(segCells, 1000);

  for (const b of all) {
    const w = dss.build.field(b.type, 'w');
    const h = dss.build.field(b.type, 'h');
    if (b.type === 'solar_panel') {
      assert.deepEqual(plain(dss.layer.match('station_core', ['floor'], b.x, b.y, w, h, { requires: ['vacuum'], forbids: ['station'] })), { ok: true });
    } else if (!isSeg(b.type)) {
      assert.ok(central(b.x, b.y) && central(b.x + w - 1, b.y + h - 1), b.type + ' 应整座在中央内');
    }
  }

  assert.notEqual(dss.wormhole.coreOf('station_core'), null);
  assert.deepEqual(stock(dss, 'station_core'), { metal: 200, ore: 200, energy_block: 20, cargo_drone: 4, work_drone: 16 });
  assert.deepEqual(plain(dss.drone.work('station_core')), { total: 16, used: 0, free: 16 });
  assert.deepEqual(plain(dss.drone.cargo('station_core')), { total: 4, used: 0, free: 4 });
  assert.deepEqual(plain(dss.task.all()), []);
  assert.equal(all.filter((b) => b.obj.job !== undefined).length, 0);
  assert.deepEqual(Object.keys(plain(dss.place.node('station_core').layers)), ['building']);

  const me = plain(dss.avatar.get());
  assert.equal(me.block, 'station_core');
  assert.ok(central(me.x, me.y));
  assert.equal(dss.compute.tokens(), 800000);
  assert.equal(dss.compute.spent(), 0);
  assert.equal(dss.compute.planned(), 0);
  assert.equal(dss.time.day, 0);
  assert.deepEqual(plain(logs.error), []);
});

test('未修舱段挡住放置且不能单独拆', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss } = newGame();
  const c = dss.wormhole.coreOf('station_core');
  assert.deepEqual(plain(dss.build.place('station_core', 'metal_smelter', 20, 6, { from: c })), { ok: false, reason: 'blocked' });
  assert.deepEqual(plain(dss.build.remove({ block: 'station_core', x: 20, y: 6 })), { ok: false, reason: 'no_remove' });
  assert.equal(dss.build.place('station_core', 'metal_smelter', 0, 0, { from: c }).reason, 'blocked');
  const p = spot(dss, 2, 2);
  assert.deepEqual(plain(dss.build.place('station_core', 'solar_panel', p.x, p.y, { from: c })), { ok: false, reason: 'tags', missing: ['vacuum'], forbidden: ['station'] });

  assert.equal(dss.build.place('station_core', 'metal_smelter', 0, 20, { from: c }).ok, true);
  assert.equal(dss.build.isBuilt({ block: 'station_core', x: 0, y: 20 }), false);
  assert.equal(dss.drone.work('station_core').used, 4);
  assert.equal(dss.drone.cargo('station_core').used, 2);
});

test('开局扫描阵列三十天后揭示岩石行星的隐藏区块', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, events } = newGame();
  if (lacks(t, [
    [typeof dss.build.scan === 'function', 'D 的 P1（dss.build.scan）未实现'],
    [dss.task.known('scan'), 'E 的 P1（scan 任务种类）未实现'],
    [typeof dss.place.reveal === 'function', 'C 的 P1（dss.place.reveal）未实现'],
  ])) {
    return;
  }
  const h = dss.place.list({ kind: 'block', parent: 'rock_planet', zone: 'surface' }).find((id) => dss.place.state(id) === 'hidden');
  assert.ok(h);
  const r = plain(dss.build.scan(only(dss, 'basic_scan_array'), h));
  assert.equal(r.ok, true);
  assert.equal(dss.place.state(h), 'hidden');
  assert.equal(dss.task.progress('station_core', r.task), 0);
  assert.equal(dss.drone.work('station_core').used, 0);
  assert.equal(dss.drone.cargo('station_core').used, 0);

  dss.time.advance(dss.cfg.scanDays - 1);
  assert.equal(dss.place.state(h), 'hidden');
  dss.time.advance(1);
  assert.equal(dss.place.state(h), 'available');
  assert.ok(seen(events, 'taskdone', { kind: 'scan' }));
  assert.ok(seen(events, 'placestate', { id: h, from: 'hidden', to: 'available' }));
});

test('开局后远程建虫洞核心工期到期打开岩石行星区块', (t) => {
  if (notMerged(t)) {
    return;
  }
  const g = newGame();
  const { dss, events } = g;
  const { r, placed } = buildRemoteCore(g);
  assert.equal(placed.ok, true);
  assert.equal(dss.place.state(r), 'available');
  assert.notEqual(dss.wormhole.coreOf(r), null);
  assert.equal(dss.compute.spent(), 400000);
  assert.ok(seen(events, 'wormhole', { from: 'station_core', to: r, purpose: 'build' }));
  assert.ok(seen(events, 'build', { block: r, type: 'wormhole_core', endDay: 10 }));

  dss.time.advance(10);
  assert.equal(dss.place.state(r), 'open');
  assert.ok(seen(events, 'buildready', { block: r, type: 'wormhole_core' }));
  assert.ok(seen(events, 'placeopen', { id: r }));

  // 放置先查材料再查无人机（§9.3 第 6、7 步），所以先只补材料，才轮得到「没有工程无人机」这条拒绝。
  const rc = dss.wormhole.coreOf(r);
  for (const [id, n] of Object.entries(plain(dss.build.field('metal_smelter', 'cost')))) {
    setHave(dss, r, id, n);
  }
  assert.equal(dss.build.place(r, 'metal_smelter', 10, 10, { from: rc }).reason, 'no_work_drone');
  setHave(dss, r, 'work_drone', 4);
  setHave(dss, r, 'cargo_drone', 2);
  assert.equal(dss.build.place(r, 'metal_smelter', 10, 10, { from: rc }).ok, true);
  assert.equal(dss.build.isBuilt({ block: r, x: 10, y: 10 }), false);
});

test('开局后修舱段九十天后移除舱段其格子可建造', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, events } = newGame();
  if (lacks(t, [
    [typeof dss.drone.upgrade === 'function', 'E 的 P1（dss.drone.upgrade）未实现'],
    [typeof dss.build.finishUpgrade === 'function', 'D 的 P1（dss.build.finishUpgrade）未实现'],
  ])) {
    return;
  }
  const c = dss.wormhole.coreOf('station_core');
  const n = { block: 'station_core', x: 14, y: 4 };
  const west = { block: 'station_core', x: 4, y: 14 };

  setHave(dss, 'station_core', 'work_drone', 200);
  const before = stock(dss, 'station_core');
  const spent = dss.compute.spent();
  assert.equal(dss.drone.upgrade(n, c).reason, 'no_work_drone');
  assert.deepEqual(stock(dss, 'station_core'), before);
  assert.equal(dss.compute.spent(), spent);

  setHave(dss, 'station_core', 'work_drone', 300);
  assert.equal(dss.drone.upgrade(n, c).ok, true);
  assert.equal(have(dss, 'station_core', 'metal'), 190);
  assert.deepEqual(plain(dss.drone.work('station_core')), { total: 300, used: 300, free: 0 });
  assert.equal(dss.compute.spent(), 500000);
  assert.equal(dss.drone.upgrade(west, c).reason, 'no_work_drone');

  dss.time.advance(89);
  assert.equal(dss.build.get(n).type, 'damaged_segment_h');
  dss.time.advance(1);
  for (let y = 4; y < 14; y += 1) {
    for (let x = 14; x < 44; x += 1) {
      assert.equal(dss.grid.get('station_core', x, y, 'building'), null, '舱段格应已清空：' + x + ',' + y);
      assert.equal(dss.grid.get('station_core', x, y, 'floor'), 'station_deck');
    }
  }
  assert.ok(seen(events, 'buildupgrade', { block: 'station_core', x: 14, y: 4, type: 'damaged_segment_h', to: null }));
  assert.ok(seen(events, 'taskdone', { kind: 'upgrade' }));
  assert.equal(events.filter((e) => e.name === 'unbuild').length, 0);
  assert.deepEqual(stock(dss, 'station_core'), { metal: 190, ore: 200, energy_block: 20, cargo_drone: 4, work_drone: 300 });
  assert.equal(dss.drone.work('station_core').used, 0);

  assert.equal(dss.build.place('station_core', 'metal_smelter', 20, 6, { from: c }).ok, true);
  for (const [x, y, type] of [[14, 34, 'damaged_segment_h'], [4, 14, 'damaged_segment_v'], [44, 14, 'damaged_segment_v']]) {
    assert.equal(dss.build.get({ block: 'station_core', x, y }).type, type);
  }
});

test('开局后点冶炼炉计时作业到期再点收回产出且预支在月初转为本月已花', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, events } = newGame();
  if (lacks(t, [
    [tiers().P1, 'js/80-start.js 文件头声明未写 P1'],
    [!!dss.job && !!dss.recipe, 'E 的 P1（dss.job、dss.recipe）未实现'],
  ])) {
    return;
  }
  const m = only(dss, 'metal_smelter');
  const E = Math.max(1, Math.ceil(3 * dss.build.distanceFactor('station_core', m.x, m.y)));
  const energy = have(dss, 'station_core', 'energy_block');

  assert.deepEqual(plain(dss.job.operate(m)), { ok: true, collected: {}, end: E });
  assert.ok(E >= 3);
  assert.equal(have(dss, 'station_core', 'ore'), 196);
  assert.equal(dss.compute.spent(), 0);
  assert.equal(dss.compute.planned(), 10000);
  assert.deepEqual(plain(dss.drone.cargo('station_core')), { total: 4, used: 1, free: 3 });

  setHave(dss, 'station_core', 'cargo_drone', 1);
  assert.deepEqual(plain(dss.job.operate(only(dss, 'asteroid_catcher'))), { ok: false, reason: 'no_drone', collected: {} });
  assert.equal(dss.compute.planned(), 10000);
  assert.deepEqual(plain(dss.job.operate(m)), { ok: false, reason: 'busy' });

  dss.time.advance(E - 1);
  assert.equal(events.filter((e) => e.name === 'jobdone').length, 0);
  assert.equal(have(dss, 'station_core', 'metal'), 200);
  dss.time.advance(1);
  assert.ok(seen(events, 'jobdone', { type: 'metal_smelter', out: { metal: 2 } }));
  assert.equal(have(dss, 'station_core', 'metal'), 200);
  assert.equal(dss.drone.cargo('station_core').used, 0);
  assert.equal(have(dss, 'station_core', 'energy_block'), energy);

  dss.time.advance(10);
  assert.equal(jobOf(dss, m).end, E);
  assert.deepEqual(plain(dss.job.operate(m)), { ok: true, collected: { metal: 2 }, end: 2 * E + 10 });
  assert.equal(have(dss, 'station_core', 'metal'), 202);
  assert.equal(have(dss, 'station_core', 'ore'), 192);
  assert.equal(dss.compute.planned(), 20000);
  assert.equal(dss.compute.spent(), 0);

  const first = nextMonth(dss);
  assert.equal(first, 30, '本场景要求两单都开在第一个月内');
  dss.time.advance(first - dss.time.day);
  assert.equal(dss.compute.spent(), 20000);
  assert.equal(dss.compute.planned(), 0);
  assert.equal(events.filter((e) => e.name === 'overdraft').length, 0);
});

test('小行星捕获器无原料月作业产四矿', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, events } = newGame();
  if (lacks(t, [
    [tiers().P1, 'js/80-start.js 文件头声明未写 P1'],
    [!!dss.job && !!dss.recipe, 'E 的 P1（dss.job、dss.recipe）未实现'],
  ])) {
    return;
  }
  const a = only(dss, 'asteroid_catcher');
  const month = dss.cfg.daysPerMonth;
  const before = stock(dss, 'station_core');

  assert.deepEqual(plain(dss.job.operate(a)), { ok: true, collected: {}, end: month });
  assert.deepEqual(stock(dss, 'station_core'), before);
  assert.equal(dss.compute.planned(), 5000);
  assert.deepEqual(plain(dss.drone.cargo('station_core')), { total: 4, used: 1, free: 3 });

  dss.time.advance(month - 1);
  assert.equal(events.filter((e) => e.name === 'jobdone').length, 0);
  dss.time.advance(1);
  assert.ok(seen(events, 'jobdone', { type: 'asteroid_catcher', out: { ore: 4 } }));
  assert.equal(have(dss, 'station_core', 'ore'), 200);
  assert.equal(dss.compute.spent(), 5000);
  assert.equal(dss.compute.planned(), 0);

  assert.deepEqual(plain(dss.job.operate(a)), { ok: true, collected: { ore: 4 }, end: 2 * month });
  assert.equal(have(dss, 'station_core', 'ore'), 204);
});

test('无人机工厂按配方造出两种无人机', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, events } = newGame();
  if (lacks(t, [
    [tiers().P1, 'js/80-start.js 文件头声明未写 P1'],
    [!!dss.job && !!dss.recipe, 'E 的 P1（dss.job、dss.recipe）未实现'],
  ])) {
    return;
  }
  const f = only(dss, 'drone_factory');
  const month = dss.cfg.daysPerMonth;

  assert.deepEqual(plain(dss.job.operate(f)), { ok: true, collected: {}, end: month });
  assert.equal(dss.compute.planned(), 20000);
  assert.equal(have(dss, 'station_core', 'metal'), 198);

  dss.time.advance(month);
  assert.ok(seen(events, 'jobdone', { type: 'drone_factory', out: { cargo_drone: 1, work_drone: 1 } }));
  assert.equal(dss.drone.cargo('station_core').total, 4);
  assert.equal(dss.drone.work('station_core').total, 16);

  assert.deepEqual(plain(dss.job.operate(f)), { ok: true, collected: { cargo_drone: 1, work_drone: 1 }, end: 2 * month });
  assert.equal(have(dss, 'station_core', 'metal'), 196);
  assert.deepEqual(plain(dss.drone.cargo('station_core')), { total: 5, used: 1, free: 4 });
  assert.equal(dss.drone.work('station_core').total, 17);
});

test('计算阵列磨损停工后由 DS 娘亲手维修恢复算力', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss, events } = newGame();
  if (lacks(t, [
    [typeof dss.build.wear === 'function' && typeof dss.build.maintain === 'function', 'D 的 P1（dss.build.wear、maintain）未实现'],
    [typeof dss.drone.maintain === 'function' && typeof dss.drone.maintainDays === 'function', 'E 的 P1（dss.drone.maintain、maintainDays）未实现'],
    [typeof dss.avatar.repair === 'function', 'C 的 P1（dss.avatar.repair）未实现'],
  ])) {
    return;
  }
  const a = only(dss, 'basic_compute_array');
  dss.build.wear(a, 30);
  assert.equal(dss.build.isWorking(a), false);
  assert.equal(dss.compute.capacity(), 0);
  assert.equal(dss.drone.maintain(a).reason, 'compute');
  assert.equal(dss.drone.work('station_core').used, 0);
  assert.ok(dss.build.buildDays('station_core', 'basic_compute_array', a.x, a.y) <= 10);
  assert.equal(dss.drone.maintainDays(a), 1);

  const spent = dss.compute.spent();
  const p = spot(dss, 1, 1);
  assert.equal(dss.avatar.teleport('station_core', p.x, p.y), true);
  assert.deepEqual(plain(dss.avatar.repair(a)), { ok: true });
  assert.equal(dss.build.isWorking(a), true);
  assert.equal(dss.compute.capacity(), 1000000);
  assert.equal(dss.compute.spent(), spent);
  assert.ok(seen(events, 'buildmaintain', { block: 'station_core', x: a.x, y: a.y }));
  assert.ok(seen(events, 'avatarrepair', { block: 'station_core', x: a.x, y: a.y }));
});

test('开局空间站不能被整块拆除', (t) => {
  if (notMerged(t)) {
    return;
  }
  const g = newGame();
  const { dss } = g;
  if (lacks(t, [[typeof dss.build.removeBlock === 'function', 'D 的 P2（dss.build.removeBlock）未实现']])) {
    return;
  }
  const { r, placed } = buildRemoteCore(g);
  assert.equal(placed.ok, true);
  dss.time.advance(10);
  assert.equal(dss.place.state(r), 'open');

  const before = plain(dss.place.serialize());
  assert.deepEqual(plain(dss.build.removeBlock('station_core', dss.wormhole.coreOf(r), { confirm: true })), { ok: false, reason: 'protected' });
  assert.equal(dss.place.state('station_core'), 'open');
  assert.deepEqual(plain(dss.place.serialize()), before);
});

test('开局存档往返后状态一致', (t) => {
  if (notMerged(t)) {
    return;
  }
  const { dss } = newGame();
  if (lacks(t, [
    [tiers().P1, 'js/80-start.js 文件头声明未写 P1'],
    [!!dss.job && !!dss.recipe, 'E 的 P1（dss.job、dss.recipe）未实现'],
    [typeof dss.drone.upgrade === 'function', 'E 的 P1（dss.drone.upgrade）未实现'],
  ])) {
    return;
  }
  const c = dss.wormhole.coreOf('station_core');
  const m = only(dss, 'metal_smelter');
  const E = Math.max(1, Math.ceil(3 * dss.build.distanceFactor('station_core', m.x, m.y)));
  setHave(dss, 'station_core', 'work_drone', 300);
  assert.equal(dss.job.operate(m).ok, true);
  assert.equal(dss.drone.upgrade({ block: 'station_core', x: 14, y: 4 }, c).ok, true);
  dss.time.advance(1);

  const root = plain(dss.save.dump());
  const g2 = fresh();
  const d2 = g2.dss;
  assert.equal(d2.save.restore(plain(root)), true);
  assert.deepEqual(plain(d2.save.dump()), root);
  assert.deepEqual(plain(g2.logs.warn), []);
  assert.deepEqual(plain(g2.logs.error), []);

  assert.deepEqual(Object.keys(root.world), ['children']);
  assert.deepEqual(Object.keys(root.world.children), ['start_sector']);
  assert.equal('dialogue' in root.global, false);
  const planet = root.world.children.start_sector.children.start_system.children.rock_planet;
  assert.deepEqual(Object.keys(planet.children), ['station_core'], '没动过的地表区块不进存档');
  const station = planet.children.station_core;
  const grid = station.layers.building;
  assert.ok(Array.isArray(grid));
  assert.equal('floor' in station.layers, false);
  assert.equal('cells' in station, false);
  assert.equal('repaired' in station, false);
  assert.deepEqual(Object.values(station.tasks).map((x) => x.kind), ['upgrade']);
  assert.deepEqual(grid[m.y][m.x].job, { start: 0, end: E, in: { ore: 4 }, out: { metal: 2 } });
  assert.deepEqual(root.global.compute, { spent: 500000, planned: 10000 });

  let pointers = 0;
  for (const row of grid) {
    for (const cell of row) {
      if (cell === null || !Array.isArray(cell)) {
        continue;
      }
      pointers += 1;
      assert.equal(cell.length, 2);
      const head = grid[cell[1]][cell[0]];
      assert.ok(head !== null && typeof head === 'object' && !Array.isArray(head), '指针格须指向本区块某建筑的左上角');
    }
  }
  assert.ok(pointers > 0);

  assert.deepEqual(plain(d2.build.def('metal_smelter')), plain(dss.build.def('metal_smelter')));
  assert.deepEqual(plain(d2.drone.work('station_core')), plain(dss.drone.work('station_core')));
  assert.deepEqual(plain(d2.drone.cargo('station_core')), plain(dss.drone.cargo('station_core')));

  d2.time.advance(E - 1);
  assert.ok(seen(g2.events, 'jobdone', { type: 'metal_smelter', out: { metal: 2 } }));
  const metal = have(d2, 'station_core', 'metal');
  assert.deepEqual(plain(d2.job.operate(m)).collected, { metal: 2 });
  assert.equal(have(d2, 'station_core', 'metal'), metal + 2);

  d2.time.advance(90 - d2.time.day);
  assert.equal(d2.grid.get('station_core', 14, 4, 'building'), null);
});
