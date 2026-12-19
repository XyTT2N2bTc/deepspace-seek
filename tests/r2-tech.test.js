// @ts-check
// R2 科技/研究/船坞自测：按 index.html 的 R1 顺序加载 00..90 + js/r2/r2-tech-*.js，不载入 99-boot。
// 运行：node --test tests/r2-tech.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

const FILES = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build',
  '45-wormhole', '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-tech-data', 'r2/r2-tech-research', 'r2/r2-tech-shipyard',
];

/** 建一个带 R1 开局空间站、假 base 建筑（assembler/research_station/shipyard）和假电力接口的测试世界。 */
function setupWorld(opts) {
  const o = opts || {};
  const env = load(FILES);
  const dss = env.dss;
  dss.emit('newgame', {});
  for (let i = 1; i <= 5; i += 1) {
    if (!dss.item.known('research_data_' + i)) {
      dss.item.register('research_data_' + i, { name: '研究数据 ' + i });
    }
  }
  if (!dss.build.known('assembler')) {
    dss.build.extend('building_template', 'assembler', {
      cat: 'production',
      name: '装配厂',
      w: 3,
      h: 2,
      tokens: 0,
      buildDays: 5,
      hp: 0,
      cost: { metal: 20 },
      slots: 10,
    });
  }
  if (!dss.build.known('research_station')) {
    dss.build.extend('building_template', 'research_station', {
      cat: 'research',
      name: '研究站 I',
      w: 2,
      h: 2,
      tokens: 0,
      buildDays: 5,
      hp: 0,
      cost: { metal: 20 },
    });
  }
  if (!dss.build.known('shipyard')) {
    dss.build.extend('building_template', 'shipyard', {
      cat: 'transport',
      name: '船坞',
      w: 4,
      h: 3,
      tokens: 0,
      buildDays: 8,
      hp: 0,
      cost: { metal: 40 },
    });
  }
  if (o.place !== false) {
    const a = dss.build.place('station_core', 'assembler', 14, 26, { free: true });
    assert.equal(a.ok, true, '放装配厂：' + JSON.stringify(a));
    const r = dss.build.place('station_core', 'research_station', 17, 26, { free: true });
    assert.equal(r.ok, true, '放研究站：' + JSON.stringify(r));
  }
  if (o.power !== false) {
    env.ctx.R2.base = {
      _power: o.power === undefined ? 10000 : o.power,
      powerAvailable(n) {
        return this._power >= n;
      },
      powerSpend(n) {
        if (this._power < n) {
          return false;
        }
        this._power -= n;
        return true;
      },
      powerRefund(n) {
        this._power += n;
        return true;
      },
      getPower() {
        return this._power;
      },
    };
  }
  if (o.adapter) {
    env.ctx.R2.tech.setPowerAdapter(o.adapter);
  }
  return env;
}

function coreBox(dss) {
  return dss.build.container(dss.wormhole.coreOf('station_core'));
}

function grant(env, item, n) {
  const left = env.dss.item.add(coreBox(env.dss), item, n);
  assert.equal(left, 0, '核心放不下 ' + item + ' × ' + n);
}

function completeResearch(env, nodeId) {
  const T = env.ctx.R2.tech;
  const r = T.startResearch(nodeId);
  assert.equal(r.ok, true, '开始研究失败：' + nodeId + ' → ' + JSON.stringify(r) + ' / ' + JSON.stringify(T.canResearch(nodeId)));
  env.dss.time.advance(r.days);
  assert.equal(T.isUnlocked(nodeId), true, '研究未完成：' + nodeId);
  return r;
}

/** 通过真实研究流程完成 T2 四个共享节点（需要装配厂与研究站已建）。 */
function completeT2(env) {
  grant(env, 'research_data_1', 8);
  for (const id of ['t2_shipyard_hull', 't2_basic_turrets', 't2_research_station_ii', 't2_energy_storage']) {
    completeResearch(env, id);
  }
}

test('加载不抛错，科技/船体/模块数据与 API 存在', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  assert.equal(env.logs.error.length, 0, '加载/开局出现 error：' + JSON.stringify(env.logs.error));
  for (const name of ['getNodes', 'isUnlocked', 'canResearch', 'startResearch', 'currentResearch', 'cancelResearch',
    'listHulls', 'listModules', 'startShipBuild', 'buildShip', 'shipyardProgress', 'listAssemblies',
    'isBuildingUnlocked', 'isRecipeUnlocked', 'towerTierUnlocked', 'researchStationLevel', 'getEffects', 'tier', 'isUnlocked']) {
    assert.equal(typeof T[name], 'function', '缺少 API ' + name);
  }
  assert.equal(T.hullOrder.length, 7);
  assert.equal(T.hullOrder.includes('hull_t2_explorer'), true);
  assert.equal(T.hullOrder.includes('hull_t5_us'), true);
  assert.equal(T.moduleOrder.length, 22);
  for (const id of ['module_engine_basic', 'module_engine_advanced', 'module_survey_pod', 'module_cargo_bay', 'module_fuel_tank',
    'module_pulse_cannon', 'module_swarm_drone_bay', 'module_point_defense_pulse', 'module_railgun_precision',
    'module_point_defense_laser', 'module_shield_deflector', 'module_pulse_cannon_heavy', 'module_drone_bay_hive',
    'module_shield_swarm', 'module_high_energy_cannon', 'module_composite_shield', 'module_heavy_swarm_cannon',
    'module_ultimate_swarm_bay', 'module_swarm_heavy_shield', 'module_railgun_ultimate', 'module_quantum_shield']) {
    assert.equal(T.getModule(id) !== null, true, '缺模块 ' + id);
    assert.equal(env.dss.item.known(id), true, '未登记物品 ' + id);
    assert.equal(env.dss.recipe.has('make_' + id), true, '未登记配方 make_' + id);
  }
  assert.equal(T.nodeOrder.length, 48);
  assert.equal(env.dss.item.known('hull_t2_explorer'), true);
  assert.equal(env.dss.recipe.has('make_hull_t2_explorer'), true);
});

test('T1 开局已掌握，T2 未解锁；getNodes 字段与 canonical ID', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  for (const id of ['t1_energy_extraction', 't1_logistics_storage', 't1_basic_compute', 't1_assembly_research']) {
    assert.equal(T.isUnlocked(id), true, 'T1 未解锁：' + id);
  }
  assert.equal(T.isUnlocked('t2_shipyard_hull'), false);
  assert.equal(T.tier(), 1);
  assert.equal(T.tier >= 1, true);
  grant(env, 'research_data_1', 2);
  const nodes = T.getNodes();
  assert.equal(nodes.length, 48);
  const t1 = T.getNodes({ tier: 1 });
  assert.equal(t1.length, 4);
  assert.equal(t1.every((n) => n.unlocked === true), true);
  const shipyardNode = nodes.find((n) => n.id === 't2_shipyard_hull');
  assert.ok(shipyardNode);
  assert.equal(shipyardNode.culture, 'shared');
  assert.equal(shipyardNode.tier, 2);
  assert.deepEqual(plain(shipyardNode.requires), ['t1_energy_extraction', 't1_logistics_storage', 't1_basic_compute', 't1_assembly_research']);
  assert.deepEqual(plain(shipyardNode.cost), { research_data_1: 2 });
  assert.equal(shipyardNode.days, 1);
  assert.equal(shipyardNode.power, 100);
  assert.equal(shipyardNode.unlocked, false);
  assert.equal(shipyardNode.canResearch, true);
  const cn3 = nodes.find((n) => n.id === 'east_t3_drone_swarm');
  assert.equal(cn3.culture, 'cn');
  const us3 = nodes.find((n) => n.id === 'west_t3_precision_weapons_shields');
  assert.equal(us3.culture, 'us');
  for (const id of ['east_t5_planetary_industry', 'east_t5_database_interface', 'west_t5_ultimate_engineering', 'west_t5_cognitive_network']) {
    const n = nodes.find((x) => x.id === id);
    assert.ok(n, '缺 T5 项目节点 ' + id);
    assert.equal(n.tier, 5);
  }
  const finalNode = nodes.find((n) => n.id === 'final_deepseek_compute_tide');
  assert.equal(finalNode.isFinal, true);
  assert.equal(finalNode.tier, 5);
  assert.equal(finalNode.requires.includes('t3_specialty_deepseek_open_workshop'), true);
});

test('科技门禁：T2 建筑未解锁时 place 被拦截，T1 组装厂可放；开关可关', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  const dss = env.dss;
  assert.equal(T.isBuildingUnlocked('assembler'), true);
  assert.equal(T.isBuildingUnlocked('research_station'), true);
  assert.equal(T.isBuildingUnlocked('shipyard'), false);
  assert.equal(T.isBuildingUnlocked('basic_turret'), false);
  assert.equal(T.isBuildingUnlocked('not_a_real_building'), true);
  const blocked = dss.build.place('station_core', 'shipyard', 14, 28, { free: true });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'tech_locked');
  assert.deepEqual(plain(blocked.requiredNodes), ['t2_shipyard_hull']);
  assert.equal(T.isPlacementGateEnabled(), true);
  T.setPlacementGate(false);
  const allowed = dss.build.place('station_core', 'shipyard', 20, 28, { free: true });
  assert.equal(allowed.ok, true, JSON.stringify(allowed));
  T.setPlacementGate(true);
  assert.equal(dss.build.place('station_core', 'shipyard', 24, 28, { free: true }).reason, 'tech_locked');
});

test('无 base 电力时研究不被拦截并只告警一次；有 R2.base 电力时扣费', () => {
  const env = setupWorld({ power: false });
  const T = env.ctx.R2.tech;
  grant(env, 'research_data_1', 2);
  assert.equal(T.powerSource(), 'none');
  const can = T.canResearch('t2_shipyard_hull');
  assert.equal(can.ok, true, JSON.stringify(can));
  const r = T.startResearch('t2_shipyard_hull');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.powerSpent, 0);
  assert.equal(env.logs.warn.some((e) => e.join(' ').includes('没有可用的电力接口')), true);
  env.dss.time.advance(1);
  assert.equal(T.isUnlocked('t2_shipyard_hull'), true);
});

test('真实研究 T2：消耗研究数据与电力、按天推进、解锁船坞与船体', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  const dss = env.dss;
  const core = coreBox(dss);
  grant(env, 'research_data_1', 4);
  assert.equal(dss.item.count(core, 'research_data_1'), 4);
  const poolBefore = env.ctx.R2.base.getPower();
  const start = T.startResearch('t2_shipyard_hull');
  assert.equal(start.ok, true, JSON.stringify(start));
  assert.equal(start.days, 1);
  assert.equal(start.endDay, start.startDay + 1);
  assert.equal(dss.item.count(core, 'research_data_1'), 2);
  assert.equal(env.ctx.R2.base.getPower(), poolBefore - 100);
  assert.equal(T.currentResearch().nodeId, 't2_shipyard_hull');
  assert.equal(T.researchProgress(), 0);
  // 第二个节点同时开始会被拒
  assert.equal(T.startResearch('t2_basic_turrets').reason, 'busy');
  dss.time.advance(1);
  assert.equal(T.isUnlocked('t2_shipyard_hull'), true);
  assert.equal(T.currentResearch(), null);
  assert.equal(T.researchProgress(), null);
  assert.equal(T.isBuildingUnlocked('shipyard'), true);
  assert.equal(T.isHullUnlocked('hull_t2_explorer'), true);
  assert.equal(T.isModuleUnlocked('module_engine_basic'), true);
  assert.equal(T.isModuleUnlocked('module_survey_pod'), true);
  assert.equal(T.isRecipeUnlocked('make_hull_t2_explorer'), true);
  assert.equal(T.isRecipeUnlocked('make_module_engine_basic'), true);
  assert.equal(T.isRecipeUnlocked('research_data_2'), false);
  // 剩余的 2 个数据 I 足够研究基础防御塔
  const r2 = T.startResearch('t2_basic_turrets');
  assert.equal(r2.ok, true, JSON.stringify(r2));
  // 取消：数据与已扣电力都退回
  const poolAfterStart = env.ctx.R2.base.getPower();
  const cancel = T.cancelResearch();
  assert.equal(cancel.ok, true, JSON.stringify(cancel));
  assert.deepEqual(plain(cancel.refundedData), { item: 'research_data_1', count: 2 });
  assert.equal(cancel.powerRefunded, 100);
  assert.equal(dss.item.count(core, 'research_data_1'), 2);
  assert.equal(env.ctx.R2.base.getPower(), poolAfterStart + 100);
  assert.equal(T.currentResearch(), null);
});

test('T2 全部完成后研究站等级/研究数据选择与 T3 文化、专长、效果、层级', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  completeT2(env);
  assert.equal(T.researchStationLevel(), 2);
  assert.equal(T.energyLevel(), 1);
  assert.equal(T.isBuildingUnlocked('research_station_2'), true);
  assert.equal(T.isBuildingUnlocked('basic_turret'), true);
  assert.equal(T.isBuildingUnlocked('basic_turret_2'), false);
  assert.equal(T.getSelectedResearchDataLevel(), 1);
  assert.deepEqual(plain(T.setResearchDataLevel(2)), { ok: true, level: 2, item: 'research_data_2' });
  assert.equal(T.setResearchDataLevel(3).reason, 'locked');
  assert.equal(T.getSelectedResearchDataLevel(), 2);
  assert.equal(T.isRecipeUnlocked('research_data_2'), true);
  assert.equal(T.isRecipeUnlocked('electronics'), true);
  assert.equal(T.isRecipeUnlocked('assembler_electronics'), true);
  assert.equal(T.isRecipeUnlocked('research_data_3'), false);
  // 未选文化/领袖前，东陆 T3 节点不可研
  assert.equal(T.canResearch('east_t3_drone_swarm').reason, 'wrong_culture');
  assert.equal(T.setPlayer('deepseek').ok, true);
  assert.deepEqual(plain(T.getPlayer()), { leaderId: 'deepseek', culture: 'cn' });
  grant(env, 'research_data_2', 2);
  const canT3 = T.canResearch('east_t3_drone_swarm');
  assert.equal(canT3.ok, true, JSON.stringify(canT3));
  // 西环节点对东陆领袖是 wrong_culture
  assert.equal(T.canResearch('west_t3_precision_weapons_shields').reason, 'wrong_culture');
  // 别人的专长 wrong_leader（文化对）
  assert.equal(T.canResearch('t3_specialty_qwen_parallel_assembly').reason, 'wrong_leader');
  completeResearch(env, 't3_specialty_deepseek_open_workshop');
  assert.equal(T.isUnlocked('t3_specialty_deepseek_open_workshop'), true);
  assert.equal(T.tier(), 3);
  assert.equal(T.getEffects().research_data_output_bonus, 0.25);
  // 研究数据 V 只用于最终科技：这里直接补全 T5 前置后验证最终科技数据 V 消耗
  for (const id of ['east_t5_planetary_industry', 'east_t5_swarm_flagship', 'east_t5_database_interface', 'east_t5_ultimate_mass_production']) {
    T.state.completed[id] = true;
  }
  grant(env, 'research_data_5', 3);
  const finalStart = T.startResearch('final_deepseek_compute_tide');
  assert.equal(finalStart.ok, true, JSON.stringify(finalStart));
  assert.equal(finalStart.dataItem, 'research_data_5');
  assert.equal(finalStart.dataCount, 3);
  assert.equal(finalStart.days, 4);
  env.dss.time.advance(4);
  assert.equal(T.isUnlocked('final_deepseek_compute_tide'), true);
  assert.equal(T.getEffects().research_time_reduction, 0.2);
  assert.equal(T.getEffects().research_station_output_bonus, 0.5);
});

test('研究状态与舰船存档：saveState/loadState 往返，dss.save 提供者 r2_tech 存在', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  grant(env, 'research_data_1', 2);
  const started = T.startResearch('t2_shipyard_hull');
  assert.equal(started.ok, true, JSON.stringify(started));
  T.setPlayer('glm');
  const dumped = env.dss.save.dump();
  assert.equal(Object.prototype.hasOwnProperty.call(dumped.global, 'r2_tech'), true);
  const saved = T.saveState();
  assert.equal(saved.current.nodeId, 't2_shipyard_hull');
  assert.equal(saved.leaderId, 'glm');
  assert.equal(saved.culture, 'east');
  // 破坏当前状态再装回
  T.cancelResearch();
  T.state.completed.t2_shipyard_hull = true;
  T.loadState(saved);
  assert.equal(T.currentResearch().nodeId, 't2_shipyard_hull');
  assert.equal(T.isUnlocked('t2_shipyard_hull'), false);
  assert.equal(T.isUnlocked('t1_energy_extraction'), true);
  assert.deepEqual(plain(T.getPlayer()), { leaderId: 'glm', culture: 'cn' });
  const restored = T.loadState(undefined);
  assert.equal(restored, undefined);
  assert.equal(T.currentResearch(), null);
  assert.equal(T.isUnlocked('t1_assembly_research'), true);
  assert.equal(T.isUnlocked('t2_shipyard_hull'), false);
});

test('船体/模块配方与列表：装配厂配方可枚举、物品 ID/槽位/数值完整', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  const recipes = T.getAssemblerRecipes();
  assert.equal(recipes.length, 29);
  assert.equal(recipes.every((r) => r.building === 'assembler' && r.mode === 'timer' && r.tokens === 0), true);
  const hullRecipe = env.dss.recipe.get('make_hull_t2_explorer');
  assert.deepEqual(plain(hullRecipe.in), { metal: 20, structure: 4, electronics: 2 });
  assert.deepEqual(plain(hullRecipe.out), { hull_t2_explorer: 1 });
  assert.equal(hullRecipe.days, 2);
  const hulls = T.listHulls();
  assert.equal(hulls.length, 7);
  const t2 = hulls.find((h) => h.id === 'hull_t2_explorer');
  assert.equal(t2.culture, 'shared');
  assert.equal(t2.unlocked, false);
  assert.deepEqual(plain(t2.slots), { engine: 1, weapon: 0, defense: 0, function: 1 });
  assert.deepEqual(plain(t2.slotLayout), ['engine', 'function']);
  assert.equal(t2.baseShield, 40);
  assert.equal(t2.baseArmor, 100);
  const mods = T.listModules({ ship: true });
  assert.equal(mods.length, 21);
  assert.equal(T.listModules().length, 22);
  assert.equal(T.listModules({ slot: 'engine' }).length, 2);
  const pulse = mods.find((m) => m.id === 'module_pulse_cannon');
  assert.equal(pulse.attackType, 'energy');
  assert.equal(pulse.damage, 24);
  assert.equal(pulse.range, 18);
  assert.equal(pulse.cooldown, 1);
  assert.equal(pulse.arc, 90);
  assert.equal(pulse.pd, false);
  assert.equal(pulse.interceptable, false);
  const rail = mods.find((m) => m.id === 'module_railgun_precision');
  assert.equal(rail.attackType, 'kinetic');
  assert.equal(rail.range, 28);
  assert.equal(rail.cooldown, 2);
  assert.equal(rail.arc, 60);
  assert.equal(rail.tracking, 'weak');
  assert.equal(rail.interceptable, true);
  const pd = mods.find((m) => m.id === 'module_point_defense_laser');
  assert.equal(pd.pd, true);
  assert.equal(pd.instant, true);
  assert.equal(pd.interceptable, false);
  assert.equal(pd.range, 9);
  assert.equal(pd.cooldown, 0.25);
  const bay = mods.find((m) => m.id === 'module_swarm_drone_bay');
  assert.equal(bay.slot, 'function');
  assert.equal(bay.attackType, 'kinetic');
  assert.equal(bay.shots, 3);
  assert.equal(bay.damage, 8);
  assert.equal(bay.tracking, 'guided');
  assert.equal(bay.interceptable, true);
});

test('设计校验与舰船属性：槽位精确、锁定拦截、护盾/装甲/速度/武器字段', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  const design = { hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic', 'module_survey_pod'] };
  assert.equal(T.validateDesign(design).reason, 'hull_locked');
  completeT2(env);
  const ok = T.validateDesign(design);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(plain(ok.cost), { hull_t2_explorer: 1, module_engine_basic: 1, module_survey_pod: 1 });
  assert.equal(T.validateDesign({ hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic'] }).reason, 'missing_modules');
  assert.equal(T.validateDesign({ hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic', 'module_cargo_bay', 'module_survey_pod'] }).reason, 'too_many_modules');
  assert.equal(T.validateDesign({ hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic', 'module_pulse_cannon'] }).reason, 'module_locked');
  assert.equal(T.validateDesign({ hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic', 'module_auto_cannon_basic'] }).reason, 'module_not_ship');
  assert.equal(T.validateDesign({ hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic', 'module_x'] }).reason, 'unknown_module');
  const s2 = T.shipStats(design);
  assert.equal(s2.maxShield, 40);
  assert.equal(s2.maxArmor, 100);
  assert.equal(s2.scan, 1.5);
  assert.equal(s2.speed, 1.0);
  assert.equal(s2.weapons.length, 0);
  assert.equal(s2.pointDefense.length, 0);
  const us3 = T.shipStats('hull_t3_us', ['module_engine_basic', 'module_railgun_precision', 'module_shield_deflector']);
  assert.equal(us3.maxShield, 180);
  assert.equal(us3.maxArmor, 170);
  assert.equal(us3.weapons.length, 1);
  assert.equal(us3.weapons[0].range, 28);
  assert.equal(us3.weapons[0].arcDegrees, 60);
  assert.equal(us3.weapons[0].tracking, 'weak');
  assert.equal(us3.weapons[0].interceptable, true);
  assert.equal(us3.weapons[0].vsShield, 0.75);
  assert.equal(us3.weapons[0].vsArmor, 1.5);
  const cn5 = T.shipStats('hull_t5_cn', ['module_engine_advanced', 'module_heavy_swarm_cannon', 'module_pulse_cannon_heavy', 'module_swarm_heavy_shield', 'module_ultimate_swarm_bay']);
  assert.equal(cn5.maxShield, 300);
  assert.equal(cn5.maxArmor, 420);
  assert.equal(cn5.speed, 0.95 * 1.5);
  assert.equal(cn5.weapons.length, 3);
  assert.equal(cn5.pointDefense.length, 0);
  const cannon = cn5.weapons.find((w) => w.moduleId === 'module_heavy_swarm_cannon');
  assert.equal(cannon.attackType, 'kinetic');
  assert.equal(cannon.damage, 62);
  assert.equal(cannon.range, 28);
  assert.equal(cannon.cooldown, 2.5);
  assert.equal(cannon.arcDegrees, 120);
  assert.equal(cannon.interceptable, true);
  const laser = cn5.weapons.find((w) => w.moduleId === 'module_pulse_cannon_heavy');
  assert.equal(laser.attackType, 'energy');
  assert.equal(laser.damage, 42);
  assert.equal(laser.instant, true);
  assert.equal(laser.interceptable, false);
  assert.equal(laser.vsShield, 1.5);
  assert.equal(laser.vsArmor, 0.75);
  const us5 = T.shipStats('hull_t5_us', ['module_engine_basic', 'module_railgun_ultimate', 'module_high_energy_cannon', 'module_quantum_shield', 'module_cargo_bay']);
  assert.equal(us5.maxShield, 320 + 160);
  assert.equal(us5.maxArmor, 460);
  assert.equal(us5.cargo, 40 + 20);
  assert.equal(us5.weapons.length, 2);
});

test('船坞组装：扣物品、占用任务、计时完成造船、取消退款、重复开工拒绝', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  const dss = env.dss;
  completeT2(env);
  const placed = dss.build.place('station_core', 'shipyard', 14, 28, { free: true });
  assert.equal(placed.ok, true, JSON.stringify(placed));
  const yard = { block: 'station_core', x: 14, y: 28 };
  const core = dss.wormhole.coreOf('station_core');
  const box = dss.build.container(core);
  dss.item.add(box, 'hull_t2_explorer', 1);
  dss.item.add(box, 'module_engine_basic', 1);
  dss.item.add(box, 'module_survey_pod', 1);
  const design = { hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic', 'module_survey_pod'] };
  assert.equal(T.canAssemble(yard, design).ok, true, JSON.stringify(T.canAssemble(yard, design)));
  const started = T.buildShip(yard, design, { from: core });
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.days, 2);
  assert.equal(dss.item.count(box, 'hull_t2_explorer'), 0);
  assert.equal(dss.item.count(box, 'module_engine_basic'), 0);
  assert.equal(dss.item.count(box, 'module_survey_pod'), 0);
  assert.equal(dss.task.all({ kind: 'r2_ship_assembly' }).length, 1);
  const info = T.getAssembly(yard);
  assert.ok(info);
  assert.equal(info.hullId, 'hull_t2_explorer');
  assert.equal(info.taskId, started.task);
  assert.equal(T.shipyardProgress(yard).progress, 0);
  assert.equal(T.listAssemblies().length, 1);
  // 重复开工
  dss.item.add(box, 'hull_t2_explorer', 1);
  dss.item.add(box, 'module_engine_basic', 1);
  dss.item.add(box, 'module_survey_pod', 1);
  const busy = T.startShipBuild(yard, design, { from: core });
  assert.equal(busy.ok, false);
  assert.equal(busy.reason, 'busy');
  // 取消并退回
  const cancelled = T.cancelShipBuild(yard);
  assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
  assert.equal(dss.item.count(box, 'hull_t2_explorer'), 2);
  assert.equal(dss.item.count(box, 'module_engine_basic'), 2);
  assert.equal(dss.item.count(box, 'module_survey_pod'), 2);
  assert.equal(T.getAssembly(yard), null);
  assert.equal(dss.task.all({ kind: 'r2_ship_assembly' }).length, 0);
  // 再开工并推进 2 天
  const again = T.startShipBuild(yard, design, { from: core });
  assert.equal(again.ok, true, JSON.stringify(again));
  let builtEvent = null;
  dss.on('r2_ship_built', (p) => {
    builtEvent = p;
  });
  dss.time.advance(2);
  assert.equal(T.getAssembly(yard), null);
  const ships = T.getShips();
  assert.equal(ships.length, 1);
  assert.equal(ships[0].hullId, 'hull_t2_explorer');
  assert.deepEqual(plain(ships[0].moduleIds), ['module_engine_basic', 'module_survey_pod']);
  assert.equal(ships[0].stats.maxShield, 40);
  assert.equal(ships[0].stats.maxArmor, 100);
  assert.equal(ships[0].shield, 40);
  assert.equal(ships[0].armor, 100);
  assert.equal(ships[0].shipyard.block, 'station_core');
  assert.ok(builtEvent);
  assert.equal(builtEvent.shipId, ships[0].id);
  assert.equal(dss.task.all({ kind: 'r2_ship_assembly' }).length, 0);
  assert.equal(T.getShip(ships[0].id).id, ships[0].id);
  assert.equal(T.removeShip(ships[0].id), true);
  assert.equal(T.getShips().length, 0);
});

test('船坞组装拒绝：未建船坞、未解锁船体、材料不足、缺来源', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  const design = { hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic', 'module_survey_pod'] };
  assert.equal(T.canAssemble({ block: 'station_core', x: 14, y: 28 }, design).reason, 'hull_locked');
  completeT2(env);
  assert.equal(T.canAssemble({ block: 'station_core', x: 20, y: 28 }, design).reason, 'no_shipyard');
  const r = env.dss.build.place('station_core', 'shipyard', 14, 28, { free: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  const yard = { block: 'station_core', x: 14, y: 28 };
  const core = env.dss.wormhole.coreOf('station_core');
  assert.equal(T.canAssemble(yard, design, { from: core }).reason, 'missing_items');
  grant(env, 'hull_t2_explorer', 1);
  grant(env, 'module_engine_basic', 1);
  grant(env, 'module_survey_pod', 1);
  assert.equal(T.startShipBuild(yard, design, { from: { block: 'no_such_block', x: 0, y: 0 } }).reason, 'source_not_core');
  const wrong = T.startShipBuild(yard, design);
  assert.equal(wrong.ok, true, JSON.stringify(wrong));
});

test('世界胜利项目节点同步与 tier/isUnlocked 供 world.refreshPlayerTech 使用', () => {
  const env = setupWorld();
  const T = env.ctx.R2.tech;
  let captured = null;
  env.ctx.R2.world = {
    setVictoryTechNodes(cfg) {
      captured = cfg;
      return true;
    },
  };
  assert.equal(T.syncWorld(), true);
  assert.deepEqual(plain(captured), {
    cn: { industry: ['east_t5_planetary_industry'], exploration: ['east_t5_database_interface'] },
    us: { industry: ['west_t5_ultimate_engineering'], exploration: ['west_t5_cognitive_network'] },
  });
  T.setPlayer('kimi');
  assert.equal(T.getPlayer().culture, 'cn');
  assert.equal(T.tier(), 1);
  assert.equal(T.isUnlocked('t1_basic_compute'), true);
  assert.equal(T.isUnlocked('cn_t5_planetary_industry'), false);
  T.state.completed.east_t5_planetary_industry = true;
  assert.equal(T.isUnlocked('cn_t5_planetary_industry'), true);
  assert.equal(T.isUnlocked('east_t5_planetary_industry'), true);
  assert.equal(T.tier('kimi'), 5);
  assert.equal(T.tier('deepseek'), 0);
  assert.equal(T.tier('gpt'), 0);
});

test('基地共享库存接口优先：R2.base.inventory count/take/add 与电力 adapter', () => {
  const env = setupWorld({ power: false });
  const T = env.ctx.R2.tech;
  const stock = { research_data_1: 5 };
  env.ctx.R2.base = {
    inventory: {
      count(id) {
        return stock[id] || 0;
      },
      take(id, n) {
        if ((stock[id] || 0) < n) {
          return false;
        }
        stock[id] -= n;
        return true;
      },
      add(id, n) {
        stock[id] = (stock[id] || 0) + n;
        return true;
      },
    },
  };
  assert.equal(T.inventorySource(), 'R2.base.inventory');
  assert.equal(T.countItem('research_data_1'), 5);
  assert.deepEqual(plain(T.researchDataStock()), { research_data_1: 5, research_data_2: 0, research_data_3: 0, research_data_4: 0, research_data_5: 0 });
  let power = 500;
  T.setPowerAdapter({
    available(n) {
      return power >= n;
    },
    spend(n) {
      if (power < n) {
        return false;
      }
      power -= n;
      return true;
    },
    refund(n) {
      power += n;
      return true;
    },
  });
  assert.equal(T.powerSource(), 'adapter');
  const started = T.startResearch('t2_shipyard_hull');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(stock.research_data_1, 3);
  assert.equal(power, 400);
  const cancelled = T.cancelResearch();
  assert.equal(cancelled.ok, true);
  assert.equal(stock.research_data_1, 5);
  assert.equal(power, 500);
});
