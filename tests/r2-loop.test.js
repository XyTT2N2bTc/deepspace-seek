// @ts-check
// [模块职责] R2 整局闭环回归：新局真实建造链→研究数据→T2 研究（电力修复后不再缺电）；首艘船（诊断前置）全链路；探索胜利世界层闭环。
// [说明] 测试按真实加载顺序载入 R1 12 个脚本与 R2 数据/逻辑脚本（不载 UI、不载 99-boot），dss.boot() 走真实新局。
//   “诊断前置”用免费放置/注入材料跳过漫长积累，只用于验证后续真实 API 链路；每条用例的断言值来自真实流程。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

const FULL = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole',
  '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-base-content', 'r2/r2-base-start', 'r2/r2-base-power', 'r2/r2-base-auto',
  'r2/r2-tech-data', 'r2/r2-tech-research', 'r2/r2-tech-shipyard',
  'r2/r2-world-data', 'r2/r2-world', 'r2/r2-bridge', 'r2/r2-gameover',
];
const WORLD_ONLY = ['00-core', '10-time', '90-save', 'r2/r2-world-data', 'r2/r2-world'];
const J = (x) => JSON.stringify(x);

function freshAll(player, size, seed) {
  const h = load(FULL, { storage: true });
  h.dss.boot();
  const R2 = h.ctx.R2;
  R2.world.start(player || 'deepseek', size || 2, { seed: seed || 20261219 });
  return { h, dss: h.dss, R2, B: R2.base, T: R2.tech, W: R2.world };
}
function addr(x, y) { return { block: 'station_core', x, y }; }
function invOf(B) { return B.inventory('station_core').items; }
function freeAt(dss, type, x, y) {
  const r = dss.build.place('station_core', type, x, y, { free: true, ignoreTech: true });
  assert.equal(r.ok, true, '免费放置失败 ' + type + ' ' + J(r));
  return addr(x, y);
}
// ————— 1. 真正新局：不注入任何资源，从初始物资造到研究站，产出研究数据 I，并能开始 T2 研究 —————
test('新局真实路径：无电池的太阳能余电支撑研究数据 I 与 T2 研究（不再 missing_power）', () => {
  const { dss, R2, B, T } = freshAll('deepseek', 2, 20261219);
  const core = dss.wormhole.coreOf('station_core');
  const box = B.coreContainer('station_core');
  const sets = (type, on) => { for (const e of dss.build.list({ block: 'station_core', type })) B.setAuto(addr(e.x, e.y), on); };

  B.setAutoEnabled(false);
  function build(type, x, y) {
    const r = B.place('station_core', type, x, y, { from: core });
    assert.equal(r.ok, true, '放置失败 ' + type + ' ' + J(r));
    dss.drone.work('station_core');
    dss.time.advance(dss.build.buildDays('station_core', type, x, y));
    assert.equal(dss.build.isBuilt(addr(x, y)), true, '未按期建成 ' + type);
  }
  build('solar_panel', 0, 12);
  build('solar_panel', 0, 16);
  build('asteroid_catcher', 24, 14);
  build('metal_smelter', 14, 14);
  build('drone_factory', 16, 14);
  build('assembler', 28, 14);
  sets('assembler', false); sets('metal_smelter', false); sets('drone_factory', false); sets('asteroid_catcher', false);

  // 装配厂手动做 2 个结构件（研究站造价）
  B.operate(addr(28, 14));
  for (let i = 0; i < 8 && dss.item.count(box, 'structure') < 2; i += 1) {
    dss.time.advance(2);
    B.operate(addr(28, 14));
  }
  sets('assembler', false);
  assert.ok(dss.item.count(box, 'structure') >= 2, '结构件不足');

  // 无人机工厂自动产 2 个月货运/工程无人机；冶炼炉自动炼金属
  B.setAutoEnabled(true);
  B.setAuto(addr(16, 14), true);
  B.setAuto(addr(14, 14), true);
  const targetDay = ((Math.floor(dss.time.day / 30) + 2) * 30) + 1;
  while (dss.time.day < targetDay) dss.time.advance(1);
  assert.ok(dss.item.count(box, 'cargo_drone') >= 6, '货运无人机未增长');
  sets('drone_factory', false); sets('metal_smelter', false);
  for (let i = 0; i < 12; i += 1) { dss.time.advance(1); if (dss.drone.cargo('station_core').free >= 5) break; }

  build('research_station', 32, 14);
  sets('research_station', false);
  const station = addr(32, 14);
  assert.ok(dss.item.count(box, 'metal') >= 1, '金属不足，研究站无法开工');
  // 只开研究站自动；依赖太阳能月度余电充入建筑自带储电（无电池）
  for (const e of dss.build.list({ block: 'station_core' })) B.setAuto(addr(e.x, e.y), false);
  B.setAuto(station, true);
  for (const e of dss.build.list({ block: 'station_core', type: 'basic_compute_array' })) B.setAuto(addr(e.x, e.y), true);
  if (!dss.build.get(station).obj.job) B.operate(station);
  for (let i = 0; i < 80 && T.countItem('research_data_1') < 2; i += 1) {
    dss.emit('tick', { dt: 10000 });
    if (i % 20 === 19) dss.time.advance(1); // 推进月度余电补充
  }
  B.setAuto(station, false);
  assert.ok(T.countItem('research_data_1') >= 2, '未产出研究数据 I：' + T.countItem('research_data_1'));
  // 研究数据到手、装配厂已建：T2 研究应可开始（修复前这里是 missing_power）
  const pre = T.canResearch('t2_shipyard_hull');
  assert.equal(pre.ok, true, 'T2 研究仍不可开始：' + J(pre));
  const started = T.startResearch('t2_shipyard_hull');
  assert.equal(started.ok, true, 'T2 研究开始失败：' + J(started));
});

// ————— 2. 首艘船全链路（诊断前置：免费电池/装配厂/研究站 + 注入材料，验证真实 API 与桥接）—————
test('首艘船（诊断前置）：T2 研究→船坞→装配厂造件→组装→桥接世界舰船→加注扣库存→跃迁', () => {
  const { dss, R2, B, T, W } = freshAll('deepseek', 2, 20261219);
  const core = dss.wormhole.coreOf('station_core');
  const box = B.coreContainer('station_core');
  B.setAutoEnabled(false);
  freeAt(dss, 'battery_bank', 36, 14);
  freeAt(dss, 'assembler', 28, 14);
  freeAt(dss, 'research_station', 32, 14);
  dss.build.charge(addr(36, 14), 20000);
  const left = dss.item.addMany(box, { metal: 800, structure: 300, electronics: 100, energy_block: 50, cargo_drone: 30, work_drone: 60, research_data_1: 8 });
  assert.deepEqual(plain(left), {});
  for (const id of ['t2_shipyard_hull', 't2_energy_storage']) {
    const r = T.startResearch(id);
    assert.equal(r.ok, true, '研究失败 ' + id + ' ' + J(r));
    dss.time.advance(r.days || 1);
  }
  const shipyard = addr(24, 28);
  const sp = B.place('station_core', 'shipyard', 24, 28, { from: core });
  assert.equal(sp.ok, true, '船坞放置失败 ' + J(sp));
  dss.drone.work('station_core');
  dss.time.advance(dss.build.buildDays('station_core', 'shipyard', 24, 28));
  assert.equal(dss.build.isBuilt(shipyard), true);
  assert.equal(B.selectedRecipeKey(addr(28, 14)), 'structure', '装配厂默认配方是结构件；船体/模块需先 selectRecipe（母港 UI 自 6340fc7 起有选择器）');

  function craft(key, item, days) {
    dss.time.advance(6);
    assert.equal(B.selectRecipe(addr(28, 14), key).ok, true, '选配方失败 ' + key);
    B.operate(addr(28, 14));
    dss.time.advance(days);
    B.operate(addr(28, 14));
    assert.ok(dss.item.count(box, item) >= 1, '未造出 ' + item + '（' + key + '）');
  }
  craft('make_hull_t2_explorer', 'hull_t2_explorer', 4);
  craft('make_module_engine_basic', 'module_engine_basic', 3);
  craft('make_module_cargo_bay', 'module_cargo_bay', 3);

  const design = { hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic', 'module_cargo_bay'] };
  assert.equal(T.canAssemble(shipyard, design).ok, true, 'canAssemble 失败');
  const start = T.startAssembly(shipyard, design, { from: core });
  assert.equal(start.ok, true, 'startAssembly 失败 ' + J(start));
  dss.time.advance(start.days);
  assert.equal(T.getShips().length, 1);
  const ship = W.ship('deepseek');
  assert.equal(ship.active, true, '桥接未激活世界舰船');
  assert.equal(ship.fuelCap, 100);
  assert.equal(ship.cargoCap, 40);
  assert.ok(ship.defense >= 140);
  // 加注：扣的是 R1 核心容器里的真实能量块
  const before = B.inventory('station_core').items.energy_block;
  const fuel = W.refuel('deepseek', 5);
  assert.equal(fuel.ok, true, '加注失败 ' + J(fuel));
  assert.equal(B.inventory('station_core').items.energy_block, before - 5, '加注未扣真实库存');
  // 跃迁：沿已发现航道
  const vm = W.visibleMap('deepseek');
  const here = W.ship('deepseek').system;
  const lane = vm.lanes.find((l) => l.a === here || l.b === here);
  assert.ok(lane, '没有已知航道');
  const target = lane.a === here ? lane.b : lane.a;
  const jr = W.jump('deepseek', target);
  assert.equal(jr.ok, true, '跃迁失败 ' + J(jr));
  dss.time.advance(jr.days);
  assert.equal(W.ship('deepseek').system, target);
  assert.equal(W.scan('deepseek').ok, true);
});

// ————— 3. 世界层探索胜利闭环（诊断前置：世界层抽象模式、瞬移舰船、注入结构件）—————
test('探索胜利（诊断前置）：终端→5 核心→20 天倒计时→victory 事件', () => {
  const h = load(WORLD_ONLY, { storage: true });
  h.dss.boot();
  const W = h.ctx.R2.world;
  W.start('deepseek', 2, { seed: 20261219 });
  const home = W.homeColony('deepseek');
  W.addResources('deepseek', { structure: 4 });
  const bt = W.buildTerminal('deepseek', home.id);
  assert.equal(bt.ok, true, '终端开建失败 ' + J(bt));
  h.dss.time.advance(6);
  assert.equal(W.terminal('deepseek').built, true);
  assert.equal(W.enableShip('deepseek', { fuel: 100, cargoCap: 10 }).ok, true);
  const events = [];
  h.dss.on('r2_world_victory', (p) => events.push(p));
  let deposited = 0;
  for (const core of W.cores()) {
    if (deposited >= 5) break;
    W.syncShip('deepseek', { system: core.systemId }); // 诊断：直接放到核心星系（跳过航行）
    assert.equal(W.enterSystem('deepseek', core.systemId).ok, true);
    assert.equal(W.scan('deepseek', core.systemId).ok, true);
    const pick = W.pickupCore('deepseek', core.id);
    assert.equal(pick.ok, true, '拾取失败 ' + J(pick));
    W.syncShip('deepseek', { system: home.systemId });
    const dep = W.depositCore('deepseek', core.id);
    assert.equal(dep.ok, true, '存入失败 ' + J(dep));
    deposited += 1;
  }
  assert.equal(W.terminal('deepseek').stored.length, 5);
  assert.equal(W.terminal('deepseek').timer, 20, '5 核心后应开始 20 天倒计时');
  for (let i = 0; i < 25 && !W.victory().gameOver; i += 1) h.dss.time.advance(1);
  assert.deepEqual(plain(W.victory().winner), { leaderId: 'deepseek', line: 'explore', day: W.victory().winner.day });
  assert.equal(events.length >= 1, true, '胜利事件未发出');
});

// ————— 4. 已知缺陷（todo）：研究站升级后，以 research_station 为前置的建筑被误判缺前置 —————
test('研究站升级为 II 后仍应满足 research_station 前置（当前被误判，todo）', { todo: true }, () => {
  const { dss, B } = freshAll('deepseek', 2, 20261219);
  const core = dss.wormhole.coreOf('station_core');
  B.setAutoEnabled(false);
  const box = B.coreContainer('station_core');
  freeAt(dss, 'research_station', 32, 14);
  dss.item.addMany(box, { metal: 30, structure: 4, electronics: 2, research_data_1: 2 });
  const up = dss.drone.upgrade(addr(32, 14), core);
  assert.equal(up.ok, true, '升级失败 ' + J(up));
  dss.time.advance(12);
  assert.equal(dss.build.get(addr(32, 14)).type, 'research_station_2');
  // 缺陷：base._builtTypes 只记精确类型，research_station_2 不再满足 'research_station' 前置。
  const missing = B.missingPrereq('database_terminal').all;
  assert.equal(missing.includes('research_station'), false, 'research_station_2 应满足 research_station 前置：' + J(missing));
});
