// @ts-check
// [模块职责] R2 AI 同流程操作器回归：真实新局里只按玩家同口径的 dss 公开 API 操作。
//   - 用例 1：真实实例 base/tech 的 T2 首船竞速（不接世界，诚实断言真实建造/研究/造船）。
//   - 用例 2：真实“非玩家 AI”实例语义：世界玩家是 qwen，deepseek 是 AI；AI 在独立 vm 实例里跑真实 base/tech/brain，
//     世界层通过真实 R2.ai.get 实例接口走 syncAILeader/aiTradeTick/aiMarketTrade/aiShipIdle/aiTryStartIndustryProject 等真实 AI 路径。
//     Node 没有 iframe：这里用独立 vm 上下文 + 给 R2.ai.get 提供真实实例记录来替代 iframe 传输（不跳过任何世界 AI 逻辑、不注入资源）。
//     工业胜利/探索胜利以真实 AI 路径结果为准；若探索先赢，记录为策略结果，不把 AI 当玩家伪造工业胜利。
// [公开接口] 无（node --test tests/r2-ai-brain.test.js）。
// [依赖] tests/_harness.js 的 load；世界脚本列表与世界 AI 集成路径；AI 实例脚本列表与 runtime iframe 相同（不含 world/runtime）。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./_harness.js');

const AI_SCRIPTS = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole',
  '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-base-content', 'r2/r2-base-start', 'r2/r2-base-power', 'r2/r2-base-auto',
  'r2/r2-tech-data', 'r2/r2-tech-research', 'r2/r2-tech-shipyard',
  'r2/r2-ai-brain',
];
// 世界上下文：真实 R1 + R2 base/tech + world/bridge/gameover；玩家 qwen 的基地不参与生产。
const WORLD_SCRIPTS = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole',
  '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-base-content', 'r2/r2-base-start', 'r2/r2-base-power', 'r2/r2-base-auto',
  'r2/r2-tech-data', 'r2/r2-tech-research', 'r2/r2-tech-shipyard',
  'r2/r2-world-data', 'r2/r2-world', 'r2/r2-bridge', 'r2/r2-gameover',
];

/**
 * 模拟 runtime 的逐日推进：advance(1) 触发全部 day 钩子（含 brain），再像 runtime 的 advanceOne 补一次 base.auto.tick。
 * @param {any} dss
 * @param {any} R2
 */
function stepDay(dss, R2) {
  dss.time.advance(1);
  const was = dss.time.paused;
  dss.time.paused = false;
  try {
    if (R2.base && R2.base.auto && typeof R2.base.auto.tick === 'function') {
      R2.base.auto.tick({ dt: 30000 });
    }
  } finally {
    dss.time.paused = was;
  }
}

/**
 * 挂一个免费放置探测器：brain 若用 free 放置就会计数。
 * @param {any} dss
 * @returns {{ freeCalls: number }}
 */
function spyFreePlace(dss) {
  const stats = { freeCalls: 0 };
  const original = dss.build.place;
  dss.build.place = function (block, type, x, y, opts) {
    if (opts && opts.free) {
      stats.freeCalls += 1;
    }
    return original.apply(this, arguments);
  };
  return stats;
}

/** 校验 brain.status() 的固定 schema。 */
function assertStatusSchema(status) {
  assert.deepEqual(Object.keys(status).sort(), ['blockers', 'buildings', 'day', 'inventory', 'needs', 'ships', 'tech']);
  assert.equal(typeof status.day, 'number');
  assert.ok(status.inventory && typeof status.inventory === 'object' && !Array.isArray(status.inventory));
  assert.ok(Array.isArray(status.buildings));
  for (const b of status.buildings) {
    assert.equal(typeof b.type, 'string');
    assert.equal(typeof b.block, 'string');
    assert.equal(typeof b.built, 'boolean');
  }
  assert.ok(Array.isArray(status.ships));
  assert.equal(typeof status.tech.tier, 'number');
  assert.ok(Array.isArray(status.tech.nodes));
  assert.equal(typeof status.tech.projects.industry, 'boolean');
  assert.equal(typeof status.tech.projects.exploration, 'boolean');
  assert.ok(status.needs && typeof status.needs === 'object' && !Array.isArray(status.needs));
  assert.ok(Array.isArray(status.blockers));
  const codes = ['waiting_market', 'waiting_items', 'waiting_power', 'waiting_drone', 'waiting_tick',
    'waiting_research', 'waiting_tech', 'waiting_building', 'waiting_space'];
  for (const b of status.blockers) {
    assert.equal(typeof b.code, 'string');
    assert.ok(codes.includes(b.code), 'unknown blocker code ' + b.code);
  }
}

test('AI 真实实例 base/tech 竞速：从初始库存真实建造/研究/造船到 T2 首艘船，无 free/注入', { timeout: 120000 }, (t) => {
  const h = load(AI_SCRIPTS, { storage: true });
  const dss = h.dss;
  dss.boot();
  const R2 = h.ctx.R2;
  const T = R2.tech;
  T.setPlayer('deepseek');
  dss.time.pauseUnlocked = true;
  dss.time.setPaused(true);

  const initial = R2.base.inventory('station_core').items;
  assert.deepEqual(JSON.parse(JSON.stringify(initial)), { metal: 100, ore: 50, energy_block: 5, cargo_drone: 4, work_drone: 16 });
  const free = spyFreePlace(dss);
  assert.equal(typeof R2.aiBrain.tick, 'function');
  assert.equal(typeof R2.aiBrain.status, 'function');

  let firstShipDay = null;
  for (let day = 1; day <= 1500; day += 1) {
    stepDay(dss, R2);
    if (T.getShips().length > 0) {
      firstShipDay = day;
      break;
    }
  }
  assert.ok(firstShipDay !== null, '1500 天内没有造出首艘船');
  assert.ok(firstShipDay >= 300, '首船天数过短，疑似跳步：' + firstShipDay);
  assert.ok(firstShipDay <= 650, '首船太慢，竞速不达标：' + firstShipDay);
  assert.equal(free.freeCalls, 0, '不得使用 free 放置');
  const ships = T.getShips();
  assert.equal(ships.length, 1);
  assert.equal(ships[0].hullId, 'hull_t2_explorer');
  assert.deepEqual(Array.from(ships[0].moduleIds), ['module_engine_basic', 'module_cargo_bay']);
  for (const nodeId of ['t2_shipyard_hull', 't2_energy_storage', 't2_research_station_ii', 't2_basic_turrets']) {
    assert.equal(T.isUnlocked(nodeId), true, 'T2 节点未解锁：' + nodeId);
  }
  assert.equal(h.logs.error.length, 0, '首船路径不应有 console.error');
  assert.equal(h.logs.warn.length, 0, '首船路径不应有告警');

  const status = R2.aiBrain.status();
  assertStatusSchema(status);
  assert.deepEqual(JSON.parse(JSON.stringify(status.inventory)), JSON.parse(JSON.stringify(R2.base.networkInventory())));
  assert.ok(status.ships.some((s) => s.hullId === 'hull_t2_explorer'));
  assert.ok(status.buildings.some((b) => b.type === 'shipyard' && b.built), '应真实建有船坞');
  t.diagnostic('T2 首艘船真实天数=' + firstShipDay);
});

test('真实非玩家 AI 语义：deepseek AI 实例经真实世界 AI 路径走到 T5/四舰/终端，记录真实市场与工业包等待（不伪造工业胜利）', { timeout: 600000 }, (t) => {
  // 世界上下文：玩家是 qwen，deepseek 是非玩家 AI。
  const world = load(WORLD_SCRIPTS, { storage: true });
  const wdss = world.dss;
  wdss.boot();
  const WR2 = world.ctx.R2;
  const W = WR2.world;
  assert.ok(W, '集成用例需要 R2.world');

  // 真实 AI 实例（独立 vm 上下文，脚本与 runtime iframe 相同；不含 world/runtime/UI）。
  const ai = load(AI_SCRIPTS, { storage: true });
  const adss = ai.dss;
  adss.boot();
  const AR2 = ai.ctx.R2;
  const AT = AR2.tech;
  AT.setPlayer('deepseek');
  adss.time.pauseUnlocked = true;
  adss.time.setPaused(true);
  wdss.time.pauseUnlocked = true;
  wdss.time.setPaused(true);
  const free = spyFreePlace(adss);

  // Node 无 iframe：给世界层的 R2.ai.get 提供一个真实实例记录（win=AI 上下文，含 R2.base/tech/aiBrain、dss）。
  // 世界层会按真实 AI 路径读取实例库存/科技/建筑/舰船并执行真实市场买卖/工业支付/终端同步；不会调用任何测试专用的市场 helper。
  const aiRecord = { ready: true, win: ai.ctx };
  WR2.ai = WR2.ai || {};
  WR2.ai.get = function (leaderId) {
    return leaderId === 'deepseek' ? aiRecord : null;
  };

  W.start('qwen', 8, { seed: 20261219 });
  assert.equal(W.playerLeader(), 'qwen', '测试玩家必须是 qwen，deepseek 必须是非玩家 AI');
  assert.equal(W.leader('deepseek').ai, true, 'deepseek 必须是世界 AI');
  assert.equal(W.leader('deepseek').eliminated, false);

  let firstShipDay = null;
  let commDay = null;
  let t3ShipDay = null;
  let t4ShipDay = null;
  let t5ShipDay = null;
  let terminalDay = null;
  let finalTechDay = null;
  let industryUnlockDay = null;
  let industryStartDay = null;
  let sawWaitingMarket = false;
  let sawIndustryPackageNeed = false;

  for (let day = 1; day <= 8000; day += 1) {
    // runtime 在父页面 day 钩子里先推进 AI 实例，再让世界 processDay 读取新状态；这里同顺序。
    stepDay(adss, AR2);
    stepDay(wdss, WR2);

    const shipDays = AT.getShips().map((s) => s.hullId);
    if (firstShipDay === null && shipDays.length > 0) firstShipDay = day;
    if (t3ShipDay === null && shipDays.includes('hull_t3_cn')) t3ShipDay = day;
    if (t4ShipDay === null && shipDays.includes('hull_t4_cn')) t4ShipDay = day;
    if (t5ShipDay === null && shipDays.includes('hull_t5_cn')) t5ShipDay = day;
    if (commDay === null && W.hasCommStation('deepseek')) commDay = day;
    if (terminalDay === null && W.terminal('deepseek')) terminalDay = day;
    if (finalTechDay === null && AT.isUnlocked('final_deepseek_compute_tide')) finalTechDay = day;
    const ip = W.industryProgress('deepseek');
    if (industryUnlockDay === null && ip.unlocked) industryUnlockDay = day;
    if (industryStartDay === null && ip.active) industryStartDay = day;
    if (day % 30 === 0) {
      const st = AR2.aiBrain.status();
      assertStatusSchema(st);
      if (st.blockers.some((b) => b.code === 'waiting_market')) sawWaitingMarket = true;
      if (st.blockers.some((b) => b.code === 'waiting_market' && typeof b.detail === 'string' && b.detail.indexOf('industry package') >= 0)) {
        sawIndustryPackageNeed = true;
      }
    }
    if (W.winner()) break;
  }

  const status = AR2.aiBrain.status();
  assertStatusSchema(status);
  const winner = W.winner();
  assert.ok(winner, '真实 AI 对局应产生胜利者');
  assert.equal(winner.leaderId, 'deepseek', '应是我们驱动的真实 AI 实例获胜（而不是玩家/无实例 AI）');
  assert.ok(winner.line === 'explore' || winner.line === 'industry', '胜利线：' + winner.line);
  assert.equal(free.freeCalls, 0, '不得使用 free 放置');
  assert.ok(firstShipDay !== null && firstShipDay <= 650, 'T2 首船太慢：' + firstShipDay);
  assert.ok(commDay !== null, '通讯站未真实建成');
  assert.equal(W.hasCommStation('deepseek'), true, '世界层读不到 AI 真实通讯站');
  assert.ok(t3ShipDay !== null, 'T3 舰船未真实建造');
  assert.ok(t4ShipDay !== null, 'T4 舰船未真实建造');
  assert.ok(t5ShipDay !== null, 'T5 舰船未真实建造');
  const ships = AT.getShips();
  assert.ok(ships.length >= 4, '应保留多艘真实舰船：' + ships.length);
  for (const hullId of ['hull_t2_explorer', 'hull_t3_cn', 'hull_t4_cn', 'hull_t5_cn']) {
    assert.ok(ships.some((s) => s.hullId === hullId), '缺少真实舰船：' + hullId);
  }
  for (const nodeId of [
    'east_t3_efficient_energy', 'east_t3_drone_swarm', 'east_t3_deep_scan', 'east_t3_mass_production',
    'east_t4_scaled_energy', 'east_t4_swarm_carrier', 'east_t4_deep_network', 'east_t4_smart_swarm',
    'east_t5_planetary_industry', 'east_t5_swarm_flagship', 'east_t5_database_interface', 'east_t5_ultimate_mass_production',
    't3_specialty_deepseek_open_workshop',
  ]) {
    assert.equal(AT.isUnlocked(nodeId), true, '科技节点未解锁：' + nodeId);
  }

  // 真实 AI 世界市场：只有真实 aiMarketTrade 路径；市场记录应包含 deepseek（AI）的真实交易。
  const history = W.marketHistory();
  const myTrades = history.filter((x) => x && x.leaderId === 'deepseek');
  const rareBuys = myTrades.filter((x) => x.side === 'buy' && x.itemId === 'rare_metal');
  const rareBuyQty = rareBuys.reduce((n, x) => n + (Number(x.qty) || 0), 0);
  assert.ok(rareBuyQty > 0, '真实 AI 市场未买入 rare_metal');
  assert.ok(rareBuys.some((x) => Number(x.price) > 0), '市场成交价应为真实价');
  // AI 的 status.inventory 与世界层读取到的真实实例库存必须一致。
  assert.deepEqual(JSON.parse(JSON.stringify(status.inventory)), JSON.parse(JSON.stringify(W.resources('deepseek'))));

  // 真实终端：只有数据库终端真实建筑由世界层同步后才有 W.terminal；探索胜利必有真实终端。
  if (winner.line === 'explore') {
    assert.ok(terminalDay !== null, '探索胜利应来自真实数据库终端');
    const terminal = W.terminal('deepseek');
    assert.ok(terminal, '世界层未读到真实终端');
    assert.equal(terminal.built, true);
    assert.ok(terminal.buildingAddr, '终端应关联真实建筑地址');
    const termBuilding = adss.build.get(terminal.buildingAddr);
    assert.ok(termBuilding, '终端建筑不存在');
    assert.equal(termBuilding.type, 'database_terminal');
    assert.equal(adss.build.isBuilt(terminal.buildingAddr), true, '终端建筑未真实建成');
  } else {
    // 工业胜利：工业项目必须由世界层用真实科技 + 真实 AI 库存发起并完成。
    const ip = W.industryProgress('deepseek');
    assert.equal(ip.doneDay !== null, true, '工业胜利但工业项目未完成');
  }

  // 工业项目解锁后必须把真实工业包缺口体现在 status.needs / blockers.waiting_market，而不偷偷花掉或造假。
  assert.ok(industryUnlockDay !== null, 'T5 工业节点未解锁');
  if (industryStartDay === null) {
    // 本策略若先被探索胜利截断：诚实记录工业包等待；不能宣称工业胜利。
    assert.ok(sawWaitingMarket, '应出现过真实市场等待');
    assert.ok(sawIndustryPackageNeed, '工业节点解锁后应通过 waiting_market 暴露工业包缺口');
    assert.ok(status.needs.metal >= 150 || (status.inventory.metal || 0) < 150, '工业预留 metal 目标不对');
    assert.ok(status.needs.rare_metal >= 20 || (status.inventory.rare_metal || 0) < 20, '工业预留 rare_metal 目标不对');
  }

  assert.equal(world.logs.error.length, 0, '世界真实 AI 路径不应有 console.error');
  assert.equal(world.logs.warn.length, 0, '世界真实 AI 路径不应有 console.warn');
  assert.equal(ai.logs.error.length, 0, 'AI 实例真实路径不应有 console.error');
  assert.equal(ai.logs.warn.length, 0, 'AI 实例真实路径不应有 console.warn');

  t.diagnostic('真实非玩家 AI 实例（deepseek）天数：首船=' + firstShipDay + ' 通讯站=' + commDay
    + ' T3船=' + t3ShipDay + ' T4船=' + t4ShipDay + ' T5船=' + t5ShipDay
    + ' 终端=' + terminalDay + ' 最终科技=' + finalTechDay + ' 工业解锁=' + industryUnlockDay
    + ' 工业发起=' + industryStartDay + ' 胜利=' + winner.line + '@' + winner.day
    + ' 真实市场买入rare_metal=' + rareBuyQty);
});
