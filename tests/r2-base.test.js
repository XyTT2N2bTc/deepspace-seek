// @ts-check
// [模块职责] R2 base（生产/开局/建造/电力/自动循环）测试：按真实顺序载入 R1 全部脚本 + js/r2/r2-base-content.js、r2-base-start.js、r2-base-power.js、r2-base-auto.js。
// [怎么跑] 仓库根目录运行 node --test "tests/r2-base.test.js"。
// [说明] 旧 R1 测试不载入本文件的新脚本；这里用 tests/_harness.js 的 load 自行追加 r2/* 脚本，用 dss.boot() 走真实 newgame/存档流程。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

/** 真实加载顺序：R1 全部脚本（除 99-boot）→ R2 base 四个脚本（content → start → power → auto）。 */
const FILES = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole',
  '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-base-content', 'r2/r2-base-start', 'r2/r2-base-power', 'r2/r2-base-auto',
];

/**
 * 起一个新上下文并执行 dss.boot()（无存档→reset→newgame→boot；测试用内存 localStorage）。
 * @param {(ctx: any, dss: any, R2: any) => void} [setup] boot 之前的额外准备（如假 R2.tech）
 * @returns {{ h: any, dss: any, R2: any, ctx: any }}
 */
function fresh(setup) {
  const h = load(FILES, { storage: true });
  if (typeof setup === 'function') {
    setup(h.ctx, h.dss, h.ctx.R2);
  }
  h.dss.boot();
  return { h, dss: h.dss, R2: h.ctx.R2, ctx: h.ctx };
}

/**
 * 免费放一座建筑（测试准备用，绕过材料/无人机/算力与解锁门槛；仍受几何与地块标签限制）。
 * @param {any} dss
 * @param {string} type
 * @param {number} x
 * @param {number} y
 * @returns {{ block: string, x: number, y: number }}
 */
function freePlace(dss, type, x, y) {
  const r = dss.build.place('station_core', type, x, y, { free: true });
  assert.equal(r.ok, true, '免费放置失败：' + type + ' @(' + x + ',' + y + ') ' + JSON.stringify(r));
  return { block: 'station_core', x, y };
}

/**
 * 核心地址。
 * @param {any} dss
 * @returns {{ block: string, x: number, y: number }}
 */
function core(dss) {
  const c = dss.wormhole.coreOf('station_core');
  assert.ok(c, 'station_core 应有虫洞核心');
  return c;
}

/**
 * 往 station_core 核心容器加物品。
 * @param {any} dss
 * @param {Record<string, number>} items
 * @returns {void}
 */
function addCore(dss, items) {
  const left = dss.item.addMany(dss.build.container(core(dss)), items);
  assert.deepEqual(plain(left), {}, '核心放不下：' + JSON.stringify(left));
}

/** 站内常用位置：中央甲板空格（核心 20..22,20..22 之外）。 */
const DECK = { x: 23, y: 20 };

// ===================== 1. 新开局 =====================

test('R2 新开局：只保留虫洞核心与 4 节未修舱体，核心容器 20 格，初始物资与核心算力接入 dss.compute', () => {
  const { h, dss, R2 } = fresh();
  const list = dss.build.list({ block: 'station_core' });
  const types = list.map((e) => e.type).sort();
  assert.deepEqual(plain(types), ['damaged_segment_h', 'damaged_segment_h', 'damaged_segment_v', 'damaged_segment_v', 'wormhole_core']);
  for (const legacy of ['solar_panel', 'drone_factory', 'asteroid_catcher', 'metal_smelter', 'basic_compute_array', 'basic_scan_array']) {
    assert.equal(list.some((e) => e.type === legacy), false, 'R1 旧开局建筑应被移除：' + legacy);
  }
  assert.deepEqual(plain(R2.base.coreOf('station_core')), { block: 'station_core', x: 20, y: 20 });
  const inv = R2.base.inventory('station_core');
  assert.equal(inv.slots, 20);
  assert.deepEqual(plain(inv.items), { metal: 100, ore: 50, energy_block: 5, cargo_drone: 4, work_drone: 16 });
  assert.equal(dss.compute.capacity(), 100000);
  assert.equal(dss.compute.base(), 0);
  assert.equal(dss.compute.available(), 100000);
  assert.equal(dss.compute.tokens(), 100000);
  assert.equal(dss.R2, undefined, 'R2 不应挂到 dss 上（独立命名空间）');
  assert.equal(dss.avatar.get().block, 'station_core');
  assert.equal(h.logs.error.length, 0);
});

test('R2.base 库存 API：按核心读/取/放与跨区块核心汇总', () => {
  const { dss, R2 } = fresh();
  assert.equal(R2.base.count('station_core', 'metal'), 100);
  assert.equal(R2.base.hasItems('station_core', { metal: 10, ore: 10 }), true);
  assert.equal(R2.base.hasItems('station_core', { metal: 1000 }), false);
  assert.equal(R2.base.takeItems('station_core', { metal: 10 }), true);
  assert.equal(R2.base.count('station_core', 'metal'), 90);
  assert.deepEqual(plain(R2.base.addItems('station_core', { metal: 10 })), {});
  assert.equal(R2.base.count('station_core', 'metal'), 100);
  assert.deepEqual(plain(R2.base.networkInventory()).metal, 100);
  assert.equal(R2.base.networkCount('metal'), 100);
  assert.equal(R2.base.networkHas({ metal: 100 }), true);
  assert.equal(R2.base.networkTake({ metal: 30, ore: 10 }), true);
  assert.equal(R2.base.count('station_core', 'metal'), 70);
  assert.equal(R2.base.count('station_core', 'ore'), 40);
  assert.deepEqual(plain(R2.base.networkAdd({ metal: 5 })), {});
  assert.equal(R2.base.count('station_core', 'metal'), 75);
  assert.equal(R2.base.storageCapacity('station_core').coreSlots, 20);
  assert.equal(R2.base.storageCapacity('station_core').warehouseSlots, 0);
  freePlace(dss, 'warehouse', 14, 24);
  assert.equal(R2.base.storageCapacity('station_core').warehouseSlots, 20);
  assert.equal(R2.base.storageCapacity('station_core').totalSlots, 40);
  assert.ok(R2.base.coreContainer('station_core'));
});

// ===================== 2. 自动循环与 R1 手动兼容 =====================

test('自动循环：金属冶炼炉自动开工、到期自动收货并续产；单机关闭与 R1 手动 API 兼容', () => {
  const { dss, R2 } = fresh();
  const m = freePlace(dss, 'metal_smelter', DECK.x, DECK.y);
  addCore(dss, { ore: 20 });
  // 单机关闭：不自动开工
  assert.deepEqual(plain(R2.base.setAuto(m, false)), { ok: true, auto: false });
  assert.equal(R2.base.auto.runAll(), 0);
  assert.equal(R2.base.jobStatus(m).job, null);
  assert.equal(R2.base.setAuto(m, true).ok, true);

  // 自动开工（restart 的位置是中央甲板上的普通位置，距离系数使 3 天配方变成 4 天）
  const ran = R2.base.auto.runAll();
  assert.ok(ran >= 1);
  let st = R2.base.jobStatus(m);
  assert.equal(st.job.start, 0);
  assert.equal(st.job.end, 4);
  assert.deepEqual(plain(st.job.out), { metal: 2 });
  assert.equal(R2.base.count('station_core', 'ore'), 66);
  assert.equal(dss.compute.planned(), 10000);

  // 未到期不动
  dss.time.advance(3);
  assert.equal(R2.base.count('station_core', 'metal'), 100);
  assert.equal(R2.base.jobStatus(m).job.start, 0);

  // 到期自动收货并立刻续产
  dss.time.advance(1);
  assert.equal(dss.time.day, 4);
  assert.equal(R2.base.count('station_core', 'metal'), 102);
  assert.equal(R2.base.count('station_core', 'ore'), 62);
  st = R2.base.jobStatus(m);
  assert.equal(st.job.start, 4);
  assert.equal(dss.compute.planned(), 20000);

  // R1 手动 API 兼容：关闭自动后，到期只能手动点；dss.job.operate 仍可用
  R2.base.setAutoEnabled(false);
  dss.time.advance(4);
  assert.equal(R2.base.count('station_core', 'metal'), 102, '自动关闭后不应自动收货');
  const res = dss.job.operate(m);
  assert.equal(res.ok, true);
  assert.deepEqual(plain(res.collected), { metal: 2 });
  assert.equal(R2.base.count('station_core', 'metal'), 104);
  assert.equal(R2.base.count('station_core', 'ore'), 58);
  assert.equal(R2.base.jobStatus(m).job.start, 8);

  dss.time.advance(4);
  const res2 = R2.base.operate(m);
  assert.equal(res2.ok, true);
  assert.deepEqual(plain(res2.collected), { metal: 2 });
  assert.equal(R2.base.count('station_core', 'metal'), 106);
  assert.equal(R2.base.count('station_core', 'ore'), 54);
  assert.equal(R2.base.autoEnabled(), false);
});

// ===================== 3. 研究站与秒级研究数据 =====================

test('研究站：读取 tech 选中等级（默认 1），按 10 秒产出研究数据 I 并自动续产，单次耗电先吃自带储电', () => {
  const { dss, R2 } = fresh();
  const rs = freePlace(dss, 'research_station', DECK.x, DECK.y);
  addCore(dss, { metal: 5 });
  assert.equal(dss.build.charge(rs, 1000), 1000);
  assert.equal(R2.base.researchLevel(), 1);

  const ran = R2.base.auto.runAll();
  assert.ok(ran >= 1);
  let st = R2.base.jobStatus(rs);
  assert.equal(st.job.totalMs, 10000);
  assert.equal(st.job.leftMs, 10000);
  assert.deepEqual(plain(st.job.out), { research_data_1: 1 });
  assert.equal(dss.build.get(rs).obj.power, 900, '开工扣 100 电');
  assert.equal(R2.base.count('station_core', 'metal'), 104);
  assert.equal(dss.compute.planned(), 0, '研究站不预支算力');
  // 运行中手动点：busy
  assert.equal(dss.job.operate(rs).reason, 'busy');

  dss.emit('tick', { dt: 6000 });
  st = R2.base.jobStatus(rs);
  assert.equal(st.job.leftMs, 4000);
  assert.ok(Math.abs(R2.base.jobProgress(rs) - 0.6) < 1e-9);
  assert.equal(R2.base.count('station_core', 'research_data_1'), 0);
  assert.equal(dss.time.day, 0, '6000ms 不足一天');

  dss.emit('tick', { dt: 4000 });
  assert.equal(R2.base.count('station_core', 'research_data_1'), 1);
  assert.equal(dss.build.get(rs).obj.power, 800);
  assert.equal(R2.base.count('station_core', 'metal'), 103);
  st = R2.base.jobStatus(rs);
  assert.equal(st.job.leftMs, 10000, '已自动续产下一批');
  assert.equal(st.job.start, 0);
});

test('研究数据等级由 tech 权威选择：研究站只生产选中等级，等级不被支持就闲置', () => {
  const state = { level: 2 };
  const { dss, R2 } = fresh((ctx) => {
    ctx.R2.tech = {
      getSelectedResearchDataLevel: () => state.level,
      setResearchDataLevel: (n) => {
        state.level = n;
      },
      isUnlocked: (id) => id === 't2_research_station_ii',
    };
  });
  const rs = freePlace(dss, 'research_station', DECK.x, DECK.y);
  addCore(dss, { metal: 5 });
  dss.build.charge(rs, 1000);
  assert.equal(R2.base.researchLevel(), 2);
  assert.equal(R2.base.recipeOf(rs), null, '研究站 I 不支持数据 II');
  R2.base.auto.runAll();
  assert.equal(R2.base.jobStatus(rs).job, null);
  assert.equal(R2.base.count('station_core', 'metal'), 105);
  assert.equal(dss.build.get(rs).obj.power, 1000);

  // R2.base.setResearchDataLevel 委派给 tech
  assert.equal(R2.base.setResearchDataLevel(1), 1);
  assert.equal(state.level, 1);
  R2.base.auto.runAll();
  let st = R2.base.jobStatus(rs);
  assert.deepEqual(plain(st.job.out), { research_data_1: 1 });

  // selectRecipe 选研究数据配方＝切换 tech 等级
  const sel = R2.base.selectRecipe(rs, 'research_data_1');
  assert.equal(sel.ok, true);
  assert.equal(sel.level, 1);

  // 选到当前研究站不支持的数据配方：拒绝
  assert.equal(R2.base.selectRecipe(rs, 'research_data_2').reason, 'not_for_building');

  // 中途把等级切到 2：当前这批照常收，下一批不续产（不偷产低等级）
  R2.base.setResearchDataLevel(2);
  dss.emit('tick', { dt: 10000 });
  assert.equal(R2.base.count('station_core', 'research_data_1'), 1);
  assert.equal(R2.base.jobStatus(rs).job, null);
});

// ===================== 4. 装配厂多配方 =====================

test('装配厂多配方：默认结构件、锁定配方不可选、tech 经 dss.recipe.register 注册的配方被接收并自动生产', () => {
  const { dss, R2 } = fresh();
  const asm = freePlace(dss, 'assembler', DECK.x, DECK.y);
  addCore(dss, { metal: 20 });
  const keys = R2.base.recipesFor('assembler').map((r) => r.key);
  for (const k of ['structure', 'electronics', 'hive_core', 'hive_matrix', 'hive_singularity', 'precision_component', 'quantum_processor', 'adaptive_shield_core']) {
    assert.ok(keys.includes(k), '装配厂配方应包含 ' + k);
  }
  assert.equal(R2.base.recipeOf(asm).key, 'structure');
  assert.equal(R2.base.selectRecipe(asm, 'hive_core').reason, 'locked');
  assert.equal(R2.base.selectRecipe(asm, 'structure').ok, true);

  R2.base.auto.runAll();
  let st = R2.base.jobStatus(asm);
  assert.deepEqual(plain(st.job.out), { structure: 1 });
  assert.equal(st.job.end, 2);
  assert.equal(R2.base.count('station_core', 'metal'), 118);
  dss.time.advance(2);
  assert.equal(R2.base.count('station_core', 'structure'), 1);
  assert.equal(R2.base.count('station_core', 'metal'), 116);
  assert.equal(R2.base.jobStatus(asm).job.start, 2);

  // tech 运行时用 dss.recipe.register 注册到 assembler 的额外配方
  const reg = dss.recipe.register('tech_hull_test', { name: '测试船体', building: 'assembler', mode: 'timer', days: 2, tokens: 0, in: { metal: 5 }, out: { structure: 2 } });
  assert.ok(reg);
  assert.ok(R2.base.recipesFor('assembler').some((r) => r.key === 'tech_hull_test'), 'R2 多配方表应接收 tech 的注册');
  R2.base.setAutoEnabled(false);
  assert.equal(R2.base.selectRecipe(asm, 'tech_hull_test').ok, true);
  R2.base.setAutoEnabled(true);

  dss.time.advance(2);
  assert.equal(dss.time.day, 4);
  assert.equal(R2.base.count('station_core', 'structure'), 2, '旧作业收货后再按新配方续产');
  st = R2.base.jobStatus(asm);
  assert.deepEqual(plain(st.job.in), { metal: 5 });
  assert.deepEqual(plain(st.job.out), { structure: 2 });
  assert.equal(st.job.start, 4);
  assert.equal(st.job.end, 7);
  assert.equal(R2.base.count('station_core', 'metal'), 111);

  dss.time.advance(3);
  assert.equal(R2.base.count('station_core', 'structure'), 4);
  assert.equal(R2.base.count('station_core', 'metal'), 106);
  assert.equal(R2.base.jobStatus(asm).job.start, 7);
});

// ===================== 5. 可建建筑与解锁/前置筛选 =====================

test('可建建筑筛选：前置链、模板/隐藏排除、解锁覆盖与 tech.isUnlocked 口径；R2.base.place 检查前置', () => {
  const { dss, R2, ctx } = fresh();
  const ids = R2.base.listBuildable().map((b) => b.id);
  assert.deepEqual(plain(ids.slice().sort()), ['power_tower', 'solar_panel', 'wormhole_core']);
  assert.ok(!ids.includes('assembler'), '前置未满足不出现');
  assert.ok(!ids.includes('shipyard'), '未解锁不出现');
  assert.ok(!ids.includes('basic_turret'));
  assert.ok(!ids.includes('battery_bank'));
  assert.ok(!ids.includes('assembler_2'), '升级目标型是模板，不进建造菜单');
  assert.ok(!ids.includes('damaged_segment_h'), '未修舱段是隐藏项');
  assert.deepEqual(plain(R2.base.missingPrereq('assembler')), { all: ['metal_smelter'], any: ['drone_factory', 'basic_compute_array'] });
  assert.equal(R2.base.place('station_core', 'assembler', DECK.x, DECK.y, { free: true }).reason, 'prereq');
  assert.equal(R2.base.isUnlocked('shipyard'), false);
  assert.equal(R2.base.isUnlocked('basic_turret'), false);
  assert.ok(R2.base.buildingInfo('shipyard').reasons.includes('locked'));
  assert.ok(R2.base.buildingInfo('shipyard').reasons.includes('prereq'));

  // 覆盖成已解锁后仍受前置约束
  R2.base.setUnlockOverride('shipyard', true);
  assert.equal(R2.base.isUnlocked('shipyard'), true);
  assert.deepEqual(plain(R2.base.buildingInfo('shipyard').reasons), ['prereq']);
  freePlace(dss, 'assembler', DECK.x, DECK.y);
  freePlace(dss, 'research_station', 26, 20);
  assert.equal(R2.base.prereqMet('shipyard'), true);
  assert.ok(R2.base.listBuildable().map((b) => b.id).includes('shipyard'));
  R2.base.setUnlockOverride('shipyard', null);
  assert.equal(R2.base.isUnlocked('shipyard'), false);

  // 模板不可直接放
  assert.equal(R2.base.buildingInfo('research_station_2').template, true);
  assert.equal(R2.base.buildingInfo('research_station_2').buildable, false);

  // R1 既有建筑 ID 不变，且补了前置/耗电/升级字段
  assert.equal(dss.build.known('metal_smelter'), true);
  assert.equal(dss.build.field('metal_smelter', 'powerUse'), 100);
  assert.equal(dss.build.field('wormhole_core', 'compute'), 100000);
  assert.equal(dss.build.field('battery_bank', 'upgrade.to'), 'battery_bank_2');
  assert.equal(dss.build.field('power_packer', 'upgrade.to'), 'power_packer_2');
  assert.equal(dss.build.field('power_unpacker', 'upgrade.to'), 'power_unpacker_2');
  assert.equal(dss.build.field('refinery', 'upgrade.to'), 'refinery_2');

  // tech.isUnlocked 口径
  ctx.R2.tech = { isUnlocked: (id) => id === 't2_basic_turrets' };
  assert.equal(R2.base.isUnlocked('basic_turret'), true);
  assert.equal(R2.base.isUnlocked('battery_bank'), false);
  assert.ok(R2.base.listBuildable().map((b) => b.id).includes('basic_turret'));
  assert.equal(R2.base.isUpgradeUnlocked('research_station'), false);
  ctx.R2.tech = { isUnlocked: (id) => id === 't2_research_station_ii' };
  assert.equal(R2.base.isUpgradeUnlocked('research_station'), true);
});

// ===================== 6. 电力 =====================

test('电力：月度发电/用电/电池充放；缺电整网停工且不振荡，增建发电后恢复', () => {
  const { dss, R2 } = fresh();
  freePlace(dss, 'solar_panel', 0, 12);
  const bat = freePlace(dss, 'battery_bank', 24, 30);
  const smelter = freePlace(dss, 'metal_smelter', DECK.x, DECK.y);
  addCore(dss, { ore: 200 });
  R2.base.auto.runAll();
  assert.ok(R2.base.jobStatus(smelter).job, '冶炼炉应在运行');

  dss.time.advance(30);
  let last = R2.base.powerLast('station_core');
  assert.equal(last.failed, false);
  assert.equal(last.gen, 1000);
  assert.equal(last.demand, 100);
  assert.equal(last.stored, 0, '没有电池储电：发电余量先充进建筑自带储电');
  assert.equal(last.buffers, 900, '发电余量充进冶炼炉自带储电（powerCap 1000）');
  assert.equal(dss.build.get(smelter).obj.power, 900);
  assert.equal(dss.build.get(bat).obj.power, 0);
  assert.equal(R2.base.powerStatus('station_core').gen, 1000);
  assert.equal(R2.base.powerStatus('station_core').demand, 100);

  dss.time.advance(30);
  last = R2.base.powerLast('station_core');
  assert.equal(last.failed, false);
  assert.equal(last.buffers, 1000, '自带储电先充满');
  assert.equal(last.stored, 800, '充完自带储电后的余电进电池');
  assert.equal(dss.build.get(bat).obj.power, 800);

  // 20 座炮塔（powerAlways，60 电/座）→ 需求 1300；抽干电池与自带储电 → 发电 1000 不够 → 整网停工
  for (let i = 0; i < 20; i += 1) {
    assert.equal(dss.build.place('station_core', 'basic_turret', 14 + (i % 10), 24 + Math.floor(i / 10), { free: true }).ok, true);
  }
  dss.build.drain(bat, 10000);
  dss.build.drain(smelter, 10000);
  dss.time.advance(30);
  last = R2.base.powerLast('station_core');
  assert.equal(last.failed, true);
  assert.equal(last.demand, 1300);
  assert.equal(last.gen, 1000);
  assert.equal(last.stored, 0);
  assert.equal(last.buffers, 0);
  const turret = { block: 'station_core', x: 14, y: 24 };
  assert.equal(dss.build.get(turret).obj.stop.power, true);
  assert.equal(dss.build.get(smelter).obj.stop.power, true);
  assert.equal(dss.build.get(bat).obj.power, 0);

  // 下月仍不足 → 继续停工（不振荡），且仍把在自动循环里的冶炼炉算进需求
  dss.time.advance(30);
  last = R2.base.powerLast('station_core');
  assert.equal(last.failed, true);
  assert.equal(dss.build.get(turret).obj.stop.power, true);
  assert.equal(last.stored, 0);
  assert.equal(last.buffers, 0);

  // 增建两块太阳能板 → 3000 ≥ 1300 → 恢复并充电
  freePlace(dss, 'solar_panel', 0, 16);
  freePlace(dss, 'solar_panel', 0, 20);
  dss.time.advance(30);
  last = R2.base.powerLast('station_core');
  assert.equal(last.failed, false);
  assert.equal(last.gen, 3000);
  assert.equal(last.demand, 1300);
  assert.equal(last.buffers, 1700, '余电先轮流充进电网内建筑自带储电');
  assert.equal(last.stored, 0);
  assert.equal(R2.base.powerAvailable(), 1700);
  assert.ok(!dss.build.get(turret).obj.stop.power);
  assert.ok(!dss.build.get(smelter).obj.stop.power);
  assert.ok(R2.base.jobStatus(smelter).job, '恢复供电的当月即自动续产');
});

test('电力：解包/打包、全局可用电力池 API 与 tech 电力适配器注入', () => {
  let adapter = null;
  const { dss, R2 } = fresh((ctx) => {
    ctx.R2.tech = {
      setPowerAdapter: (a) => {
        adapter = a;
      },
    };
  });
  assert.ok(adapter, 'boot 时应向 R2.tech.setPowerAdapter 注入适配器');
  assert.equal(typeof adapter.available, 'function');
  assert.equal(typeof adapter.spend, 'function');
  assert.equal(typeof adapter.refund, 'function');
  assert.equal(adapter.available, R2.base.powerAvailable);
  assert.equal(adapter.spend, R2.base.powerSpend);
  assert.equal(adapter.refund, R2.base.powerRefund);

  const bat = freePlace(dss, 'battery_bank', 24, 30);
  freePlace(dss, 'power_unpacker', 14, 24);
  freePlace(dss, 'power_packer', 16, 24);
  dss.time.advance(30);
  const last = R2.base.powerLast('station_core');
  assert.equal(last.unpacked, 5, '5 个能量块全部解包');
  assert.equal(last.packed, 4, '4500 电打包 4 块（4400 电），余 100');
  assert.equal(dss.build.get(bat).obj.power, 100);
  assert.deepEqual(plain(R2.base.inventory('station_core').items).energy_block, 4);
  assert.equal(R2.base.powerAvailable(), 100);
  assert.equal(R2.base.powerAvailable(100), true);
  assert.equal(R2.base.powerAvailable(101), false);
  assert.equal(R2.base.powerSpend(50), true);
  assert.equal(R2.base.powerAvailable(), 50);
  assert.equal(R2.base.powerSpend(60), false, '全有或全无');
  assert.equal(R2.base.powerAvailable(), 50);
  assert.equal(R2.base.powerRefund(300), 300);
  assert.equal(R2.base.powerAvailable(), 350);
  assert.equal(adapter.spend(50), true);
  assert.equal(adapter.available(), 300);
  assert.equal(adapter.refund(200), 200);
  assert.equal(adapter.available(), 500);
  assert.throws(() => R2.base.powerSpend(-1), /数量须为非负整数/);
});

test('电力：同天体真空区块激光输电只充接收方电池', () => {
  const { dss, R2 } = fresh();
  // 打开岩石行星地表 1（R1 注册为 available，放核心即可 open）
  assert.equal(dss.build.place('rock_planet_s1', 'wormhole_core', 10, 10, { free: true }).ok, true);
  assert.equal(dss.place.state('rock_planet_s1'), 'open');
  assert.equal(dss.build.place('rock_planet_s1', 'battery_bank', 10, 13, { free: true }).ok, true);
  const srcBat = freePlace(dss, 'battery_bank', 24, 30);
  freePlace(dss, 'laser_station', 0, 24);
  dss.build.charge(srcBat, 500);
  dss.time.advance(30);
  const last = R2.base.powerLast('station_core');
  assert.equal(last.failed, false);
  assert.deepEqual(plain(last.lasers), [{ from: 'station_core', to: 'rock_planet_s1', amount: 500 }]);
  assert.equal(dss.build.get(srcBat).obj.power, 0);
  assert.equal(dss.build.get({ block: 'rock_planet_s1', x: 10, y: 13 }).obj.power, 500);
  const targetLast = R2.base.powerLast('rock_planet_s1');
  assert.ok(targetLast);
});

// ===================== 7. 升级 =====================

test('升级：仓库扩容型升级（槽位 20→40）；科技未解锁的升级被 R2.base.upgrade 拒绝', () => {
  const { dss, R2, ctx } = fresh();
  const c = core(dss);
  const wh = freePlace(dss, 'warehouse', 14, 24);
  addCore(dss, { metal: 80, structure: 8, electronics: 4, research_data_1: 2 });
  assert.equal(R2.base.isUpgradeUnlocked('warehouse'), true);
  const up = dss.drone.upgrade(wh, c);
  assert.equal(up.ok, true, JSON.stringify(up));
  dss.time.advance(5);
  assert.equal(dss.build.get(wh).type, 'warehouse_2');
  assert.equal(dss.build.get(wh).obj.inv.slots, 40);
  assert.equal(R2.base.inventory('station_core').items.structure, 6);
  assert.equal(R2.base.inventory('station_core').items.metal, 160);

  const rs = freePlace(dss, 'research_station', DECK.x, DECK.y);
  assert.equal(R2.base.isUpgradeUnlocked('research_station'), false);
  const locked = R2.base.upgrade(rs, c);
  assert.equal(locked.reason, 'locked');
  assert.equal(dss.task.list('station_core', { kind: 'upgrade', at: [rs.x, rs.y] }).length, 0);
  assert.equal(dss.build.get(rs).type, 'research_station');

  // tech 解锁 t2_research_station_ii 后可升级到 research_station_2
  ctx.R2.tech = { isUnlocked: (id) => id === 't2_research_station_ii' };
  assert.equal(R2.base.isUpgradeUnlocked('research_station'), true);
  const okUp = R2.base.upgrade(rs, c);
  assert.equal(okUp.ok, true, JSON.stringify(okUp));
  dss.time.advance(10);
  assert.equal(dss.build.get(rs).type, 'research_station_2');
  assert.equal(dss.build.field('research_station_2', 'powerUse'), 250);
});

// ===================== 8. 存档 =====================

test('存档：r2_base 提供者保存自动开关/研究数据等级/电力快照，restore 后恢复', () => {
  const { dss, R2 } = fresh();
  assert.ok(dss.save.ids().includes('r2_base'));
  R2.base.setAutoEnabled(false);
  R2.base.setResearchDataLevel(4);
  const bat = freePlace(dss, 'battery_bank', 24, 30);
  freePlace(dss, 'solar_panel', 0, 12);
  dss.build.charge(bat, 5000);
  dss.time.advance(30);
  assert.equal(R2.base.powerLast('station_core').failed, false);
  const root = dss.save.save();
  assert.ok(root, 'save 应成功');
  assert.equal(root.global.r2_base.auto.enabled, false);
  assert.equal(root.global.r2_base.researchLevel, 4);
  assert.equal(root.global.r2_base.power.last.station_core.gen, 1000);
  assert.ok(dss.save.ids().includes('r2_base'));

  R2.base.setAutoEnabled(true);
  R2.base.setResearchDataLevel(1);
  const restored = dss.save.restore(JSON.parse(JSON.stringify(root)));
  assert.equal(restored, true);
  assert.equal(R2.base.autoEnabled(), false);
  assert.equal(R2.base.researchLevel(), 4);
  assert.equal(R2.base.powerLast('station_core').gen, 1000);
  assert.equal(dss.build.get(bat).obj.power, 6000);

  // newgame 重置 R2 状态
  dss.save.reset();
  dss.emit('newgame', {});
  assert.equal(R2.base.autoEnabled(), true);
  assert.equal(R2.base.researchLevel(), 1);
  assert.equal(R2.base.powerLast('station_core'), null);
  assert.deepEqual(plain(R2.base.inventory('station_core').items), { metal: 100, ore: 50, energy_block: 5, cargo_drone: 4, work_drone: 16 });
  assert.deepEqual(plain(dss.build.list({ block: 'station_core' }).map((e) => e.type).sort()), ['damaged_segment_h', 'damaged_segment_h', 'damaged_segment_v', 'damaged_segment_v', 'wormhole_core']);
});

// ===================== 9. 真实资源建造 =====================

test('真实资源建造：新局用初始金属经 R2.base.place 造太阳能板，扣金属与算力、占无人机、到期建成并解锁后续建筑', () => {
  const { h, dss, R2 } = fresh();
  const c = core(dss);
  const r = R2.base.place('station_core', 'solar_panel', 0, 12, { from: c });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(dss.build.isBuilt({ block: 'station_core', x: 0, y: 12 }), false);
  assert.equal(R2.base.count('station_core', 'metal'), 95);
  assert.equal(dss.compute.tokens(), 95000, '太阳能板造价 5000 算力');
  assert.equal(dss.drone.work('station_core').used, 4);
  assert.equal(dss.drone.cargo('station_core').used, 2);
  assert.ok(!R2.base.listBuildable().map((b) => b.id).includes('asteroid_catcher'), '施工中不算已建成前置');
  const days = dss.build.buildDays('station_core', 'solar_panel', 0, 12);
  dss.time.advance(days);
  assert.equal(dss.build.isBuilt({ block: 'station_core', x: 0, y: 12 }), true);
  assert.ok(R2.base.listBuildable().map((b) => b.id).includes('asteroid_catcher'));
  assert.equal(dss.drone.work('station_core').used, 0);
  assert.equal(dss.drone.cargo('station_core').used, 0);
  assert.equal(h.logs.error.length, 0);
});

// ===================== 10. P0 电力死锁回归（无电池的 T1 路径） =====================

test('P0 回归：无电池时只靠太阳能余电自充建筑缓冲即可产出研究数据 I，T2 研究电力可查询/扣除', () => {
  const { h, dss, R2 } = fresh();
  const c = core(dss);
  // 研究站前置与材料准备：免费放一座装配厂并单机关掉它的自动循环（只跳过 T1 生产链等待，不改变电力路径）；
  // 结构件与 1 架额外货运无人机为测试预置（真实玩家需先造无人机工厂：研究站造价 22 件 → 需 5 架货运无人机，开局 4 架）。
  const asm = freePlace(dss, 'assembler', DECK.x, DECK.y);
  assert.deepEqual(plain(R2.base.setAuto(asm, false)), { ok: true, auto: false });
  addCore(dss, { structure: 2, cargo_drone: 1 });
  R2.base.setAutoEnabled(false); // 施工期间关自动循环（避免自动作业占无人机）

  // 真实资源造太阳能板：扣金属 5 + 算力 5000，占 4 工程无人机 + 2 货运无人机，走工期
  const solar = R2.base.place('station_core', 'solar_panel', 0, 12, { from: c });
  assert.equal(solar.ok, true, JSON.stringify(solar));
  dss.time.advance(dss.build.buildDays('station_core', 'solar_panel', 0, 12));
  assert.equal(dss.build.isBuilt({ block: 'station_core', x: 0, y: 12 }), true);

  // 真实资源造研究站：扣金属 20 + 结构件 2 + 算力 5000，占 4 工程无人机 + 5 货运无人机，走工期
  const rs = R2.base.place('station_core', 'research_station', 26, 20, { from: c });
  assert.equal(rs.ok, true, JSON.stringify(rs));
  dss.time.advance(dss.build.buildDays('station_core', 'research_station', 26, 20));
  const rsAddr = { block: 'station_core', x: 26, y: 20 };
  assert.equal(dss.build.isBuilt(rsAddr), true);

  // 新局没有电池建筑，也没有做任何手动充电
  const types = dss.build.list({ block: 'station_core' }).map((e) => e.type);
  assert.equal(types.some((t) => t.indexOf('battery_bank') === 0), false, '不应有电池建筑');
  assert.equal(dss.build.get(rsAddr).obj.power, 0);
  assert.equal(R2.base.powerAvailable(100), false, '月初结算前没有任何储电');

  // 恢复自动循环，跨过下一个月初：发电余量先充进建筑自带储电
  R2.base.setAutoEnabled(true);
  const today = dss.time.day;
  const nextMonth = (Math.floor(today / dss.cfg.daysPerMonth) + 1) * dss.cfg.daysPerMonth;
  assert.ok(nextMonth > today);
  dss.time.advance(nextMonth - today);
  const last = R2.base.powerLast('station_core');
  assert.equal(dss.time.day, nextMonth);
  assert.equal(last.failed, false);
  assert.equal(last.gen, 1000);
  assert.equal(last.demand, 200);
  assert.equal(last.stored, 0, '没有电池');
  assert.equal(last.buffers, 800, '发电余量先充进建筑自带储电（装配厂 400 + 研究站 400）');
  assert.ok(dss.build.get(rsAddr).obj.power > 0, '研究站自带储电已被月度余电自充');

  // 月初电力结算后的自动循环月钩子已用自带储电开工
  let st = R2.base.jobStatus(rsAddr);
  assert.ok(st.job, '研究站应已自动开工');
  assert.deepEqual(plain(st.job.out), { research_data_1: 1 });
  assert.equal(R2.base.count('station_core', 'research_data_1'), 0);

  // 两批 10 秒研究数据：开工各扣 100 电（自带储电），到期自动收货并续产
  dss.emit('tick', { dt: 10000 });
  dss.emit('tick', { dt: 10000 });
  assert.equal(R2.base.count('station_core', 'research_data_1'), 2);
  st = R2.base.jobStatus(rsAddr);
  assert.ok(st.job, '收完两批后仍自动续产');

  // tech 侧 T2 研究（research_data_1×2 + 100 电）走同一组 R2.base 电力 API（powerAvailable/powerSpend）
  assert.equal(R2.base.powerAvailable(100), true);
  const before = R2.base.powerAvailable();
  assert.ok(before >= 100);
  assert.equal(R2.base.powerSpend(100), true);
  assert.equal(R2.base.powerAvailable(), before - 100);
  assert.equal(R2.base.powerAvailable(100), true);
  // 扣电后研究站仍在运行（未破坏开工/续产）
  assert.ok(R2.base.jobStatus(rsAddr).job);
  assert.equal(h.logs.error.length, 0);
});
