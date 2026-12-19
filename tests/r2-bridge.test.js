// @ts-check
// [模块职责] R2 桥接（js/r2/r2-bridge.js）的单测：世界开局同步科技玩家、科技造船事件激活世界舰船、启动/读档补同步、无世界/无科技时安静降级。
// [公开接口] 无（node --test tests/r2-bridge.test.js）。
// [依赖] tests/_harness.js 的 load/plain；只加载 00-core 与 r2/r2-bridge，R2.tech/R2.world 用最小 fake（桥接只按运行时接口调用）。
// [覆盖与扩展点] 后续桥接若新增钩子，在末尾追加测试；不要改旧测试。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load, plain } = require('./_harness.js');

const FILES = ['00-core', 'r2/r2-bridge'];

/**
 * 载入桥接（不载入 tech/world），返回上下文；随后由各测试挂 fake。
 * @returns {{ fx: any, dss: any, R2: any, logs: any }}
 */
function loadBridge() {
  const fx = load(FILES);
  return { fx, dss: fx.dss, R2: fx.ctx.R2, logs: fx.logs };
}

/** 记录调用的假科技模块；setPlayer 返回成功对象。 */
function fakeTech(calls) {
  return {
    setPlayer(input) {
      calls.push({ fn: 'setPlayer', args: [input] });
      return { leaderId: String(input), culture: 'cn' };
    },
  };
}

/** 记录调用的假世界模块；enableShip 会真实把假舰船置为 active。 */
function fakeWorld(calls, leader, shipState) {
  const ship = shipState || { active: false, destroyed: false };
  return {
    playerLeader() {
      return leader === undefined ? null : leader;
    },
    ship() {
      return ship;
    },
    enableShip(leaderId, opts) {
      calls.push({ fn: 'enableShip', args: [leaderId, opts] });
      ship.active = true;
      ship.destroyed = false;
      return { ok: true, ship: Object.assign({}, ship) };
    },
    syncShip(leaderId, patch) {
      calls.push({ fn: 'syncShip', args: [leaderId, patch] });
      return { ok: true, ship: Object.assign({}, ship) };
    },
    refreshPlayerTech() {
      calls.push({ fn: 'refreshPlayerTech', args: [] });
    },
  };
}

test('桥接加载：公开接口与 installed 标记存在，重复载入不重复挂钩', () => {
  const g = loadBridge();
  assert.ok(g.R2 && g.R2.bridge, 'R2.bridge 应存在');
  assert.equal(g.R2.bridge.installed, true);
  assert.equal(typeof g.R2.bridge.syncPlayer, 'function');
  assert.equal(typeof g.R2.bridge.activatePlayerShip, 'function');
  assert.equal(g.logs.error.length, 0, '加载期不应报错');
  // 再执行一次同一脚本：install 应因 installed 直接返回。
  const file = path.join(__dirname, '..', 'js', 'r2', 'r2-bridge.js');
  assert.doesNotThrow(() => vm.runInContext(fs.readFileSync(file, 'utf8'), g.fx.ctx, { filename: file }));
  assert.equal(g.logs.error.length, 0, '重复载入不应报错');
  assert.equal(g.R2.bridge.installed, true);
});

test('无世界/无科技：同步玩家与激活舰船都安静返回，不抛错也不污染 console.error', () => {
  const g = loadBridge();
  assert.equal(g.R2.bridge.syncPlayer(), null);
  const r = g.R2.bridge.activatePlayerShip({ id: 's1', owner: 'deepseek', stats: {} });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no_bridge');
  assert.doesNotThrow(() => g.dss.emit('r2_world_start', {}));
  assert.doesNotThrow(() => g.dss.emit('r2_ship_built', { ship: { id: 's1', owner: 'deepseek', stats: {} } }));
  assert.doesNotThrow(() => g.dss.emit('r2_research_done', { nodeId: 't2_shipyard_hull' }));
  assert.doesNotThrow(() => g.dss.emit('boot'));
  assert.equal(g.logs.error.length, 0, '无世界时桥接不应走 console.error');
});

test('世界开局：r2_world_start / boot 把世界玩家同步到 R2.tech.setPlayer', () => {
  const calls = [];
  const g = loadBridge();
  g.R2.tech = fakeTech(calls);
  g.R2.world = fakeWorld(calls, 'kimi');
  const result = g.R2.bridge.syncPlayer();
  assert.deepEqual(plain(result), { leaderId: 'kimi', culture: 'cn' }, 'syncPlayer 应返回 setPlayer 的结果');
  calls.length = 0;
  g.dss.emit('r2_world_start', {});
  const targets = calls.filter((c) => c.fn === 'setPlayer').map((c) => c.args[0]);
  assert.deepEqual(targets, ['kimi'], 'r2_world_start 后应调用 setPlayer(kimi)：' + JSON.stringify(targets));
  // boot 也会同步一次玩家。
  calls.length = 0;
  g.dss.emit('boot');
  assert.ok(calls.some((c) => c.fn === 'setPlayer' && c.args[0] === 'kimi'));
  assert.equal(g.logs.error.length, 0);
});

test('世界未开局（playerLeader 为空）：不调用 setPlayer，也不报错', () => {
  const calls = [];
  const g = loadBridge();
  g.R2.tech = fakeTech(calls);
  g.R2.world = fakeWorld(calls, null);
  assert.equal(g.R2.bridge.syncPlayer(), null);
  g.dss.emit('r2_world_start', {});
  assert.equal(calls.length, 0, '世界未开局不应调用 setPlayer');
  assert.equal(g.logs.error.length, 0);
});

test('造船完成事件：调用 world.enableShip 并带上换算后的属性，ship.active 变为 true', () => {
  const calls = [];
  const g = loadBridge();
  g.R2.tech = fakeTech(calls);
  g.R2.world = fakeWorld(calls, 'deepseek');
  const ship = {
    id: 'ship_test_1',
    owner: 'deepseek',
    stats: { dps: 12.4, maxShield: 40, maxArmor: 100, fuel: 20.2, cargo: 6.9 },
  };
  g.dss.emit('r2_ship_built', { shipId: ship.id, ship });
  const enable = calls.filter((c) => c.fn === 'enableShip');
  assert.equal(enable.length, 1, '应调用一次 world.enableShip');
  assert.equal(enable[0].args[0], 'deepseek');
  assert.deepEqual(plain(enable[0].args[1]), { attack: 12, defense: 140, fuelCap: 20, cargoCap: 7 });
  assert.equal(g.R2.world.ship().active, true, '世界舰船应被激活');
  const sync = calls.filter((c) => c.fn === 'syncShip');
  assert.equal(sync.length, 1, '若世界提供 syncShip，应同步同一组属性');
  assert.deepEqual(plain(sync[0].args[1]), { attack: 12, defense: 140, fuelCap: 20, cargoCap: 7 });
  assert.equal(g.logs.error.length, 0);
});

test('造船事件：owner 不是当前玩家时拒绝激活，不调用 enableShip', () => {
  const calls = [];
  const g = loadBridge();
  g.R2.tech = fakeTech(calls);
  g.R2.world = fakeWorld(calls, 'deepseek');
  const ship = { id: 'ship_ai', owner: 'qwen', stats: { dps: 99 } };
  const r = g.R2.bridge.activatePlayerShip(ship);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'not_player_ship');
  assert.equal(calls.filter((c) => c.fn === 'enableShip').length, 0);
  g.dss.emit('r2_ship_built', { ship });
  assert.equal(calls.filter((c) => c.fn === 'enableShip').length, 0);
  assert.equal(g.R2.world.ship().active, false);
});

test('造船事件：世界尚未开局时不激活，不抛错', () => {
  const calls = [];
  const g = loadBridge();
  g.R2.tech = fakeTech(calls);
  g.R2.world = fakeWorld(calls, null);
  const r = g.R2.bridge.activatePlayerShip({ id: 's1', owner: 'deepseek', stats: {} });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no_world_start');
  assert.equal(calls.filter((c) => c.fn === 'enableShip').length, 0);
  assert.equal(g.logs.error.length, 0);
});

test('启动/读档补同步：科技里已有玩家舰、世界中该舰未激活时，boot 会重新激活', () => {
  const calls = [];
  const g = loadBridge();
  const ship = { active: false, destroyed: false };
  g.R2.world = fakeWorld(calls, 'deepseek', ship);
  g.R2.tech = Object.assign(fakeTech(calls), {
    getShips() {
      return [
        { id: 'ship_old', owner: 'qwen', stats: { dps: 1 } },
        { id: 'ship_saved', owner: 'deepseek', stats: { dps: 30, maxShield: 55, maxArmor: 120, fuel: 8, cargo: 4 } },
      ];
    },
  });
  g.dss.emit('boot');
  const enable = calls.filter((c) => c.fn === 'enableShip');
  assert.equal(enable.length, 1, 'boot 应补激活一次玩家舰');
  assert.deepEqual(plain(enable[0].args[1]), { attack: 30, defense: 175, fuelCap: 8, cargoCap: 4 });
  assert.equal(ship.active, true);
  // 舰船已激活时再次 boot 不应重复激活。
  calls.length = 0;
  g.dss.emit('boot');
  assert.equal(calls.filter((c) => c.fn === 'enableShip').length, 0);
  assert.equal(g.logs.error.length, 0);
});

test('科技完成事件：通知世界层刷新科技（refreshPlayerTech）；缺失该接口时不报错', () => {
  const calls = [];
  const g = loadBridge();
  g.R2.world = fakeWorld(calls, 'deepseek');
  g.R2.tech = fakeTech(calls);
  g.dss.emit('r2_research_done', { nodeId: 't2_shipyard_hull' });
  assert.equal(calls.filter((c) => c.fn === 'refreshPlayerTech').length, 1);
  // 世界没有 refreshPlayerTech 时也不应抛错。
  delete g.R2.world.refreshPlayerTech;
  assert.doesNotThrow(() => g.dss.emit('r2_research_done', { nodeId: 't2_shipyard_hull' }));
  assert.equal(g.logs.error.length, 0);
});
