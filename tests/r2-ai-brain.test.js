// @ts-check
// [模块职责] R2 AI 同流程操作器回归：真实新局里只按玩家同口径的 dss 公开 API 操作，验证 T2 首船竞速与整局 T1-T5/多船/终端/真实市场/工业项目。
// [公开接口] 无（node --test tests/r2-ai-brain.test.js）。
// [依赖] tests/_harness.js 的 load；按真实顺序载入全部 R1 与 R2 base/tech/world/bridge/gameover，再载入 js/r2/r2-ai-brain.js。
//   本测试不注入资源、不 free 放置、不直接改内部状态；只推进时间（dss.time.advance）与 runtime 同口径的 auto.tick 秒级推进。
//   世界市场在 Node 里没有 iframe AI 实例：集成用例用 R2.world 的真实玩家 R1 库存路径调用真实 marketBuy/marketSell/startIndustryProject，
//   并按 world 的 aiTradeTick 规则（读取 brain.status().needs、真实价格、真实库存、20 能量块保留、每周期限 10）驱动市场；不会绕过真实库存。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./_harness.js');

const BASE = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole',
  '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-base-content', 'r2/r2-base-start', 'r2/r2-base-power', 'r2/r2-base-auto',
  'r2/r2-tech-data', 'r2/r2-tech-research', 'r2/r2-tech-shipyard',
  'r2/r2-ai-brain',
];
const FULL = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole',
  '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-base-content', 'r2/r2-base-start', 'r2/r2-base-power', 'r2/r2-base-auto',
  'r2/r2-tech-data', 'r2/r2-tech-research', 'r2/r2-tech-shipyard',
  'r2/r2-world-data', 'r2/r2-world', 'r2/r2-bridge', 'r2/r2-gameover',
  'r2/r2-ai-brain',
];
const S = 'station_core';

/**
 * 模拟 runtime 的逐日推进：advance(1) 触发全部 day 钩子（含 brain），然后像 runtime 的 advanceOne 一样补一次 base.auto.tick。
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

/**
 * 世界层（玩家 R1 路径）按月真实交易：完全按 R2.world 的 aiTradeTick 口径用真实库存与真实价买卖，输入是 brain.status().needs。
 * 返回本周期是否观察到 waiting_market。
 * @param {any} R2
 * @param {any} W
 */
function worldMarketTick(R2, W) {
  const status = R2.aiBrain.status();
  const st = R2.base;
  assertStatusSchema(status);
  const hasComm = status.buildings.some((b) => b.built && b.type === 'comm_station');
  if (!hasComm) {
    return false;
  }
  const needs = status.needs || {};
  const cfg = W.cfg || {};
  const buyLimit = Number.isInteger(cfg.aiMarketBuyLimit) && cfg.aiMarketBuyLimit > 0 ? cfg.aiMarketBuyLimit : 10;
  const sellLimit = Number.isInteger(cfg.aiMarketSellLimit) && cfg.aiMarketSellLimit > 0 ? cfg.aiMarketSellLimit : 10;
  const energyReserve = Number.isFinite(cfg.aiMarketEnergyReserve) ? cfg.aiMarketEnergyReserve : 20;
  const energyItem = 'energy_block';
  let inv = st.networkInventory();
  // 1) 超过 needs 目标的库存按真实市场价卖
  for (const g of W.marketGoods()) {
    const itemId = g.id;
    if (Number.isFinite(Number(needs[itemId]))) {
      const target = Math.max(0, Number(needs[itemId]));
      const have = Number(inv[itemId]) || 0;
      const surplus = have - target;
      if (surplus > 0) {
        const qty = Math.min(surplus, sellLimit);
        const r = W.marketSell('deepseek', itemId, qty);
        if (r && r.ok) inv = st.networkInventory();
      }
    }
  }
  // 2) 按 needs 目标补缺：waiting_market 的 items 优先，其余按 needs 顺序；能量块是货币不买，且保留能量下限
  const priority = [];
  const blockerNeeds = {};
  for (const b of status.blockers) {
    if (!b || b.code !== 'waiting_market' || !b.items) continue;
    for (const itemId of Object.keys(b.items)) {
      const qty = Number(b.items[itemId]);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      if (!priority.includes(itemId)) priority.push(itemId);
      blockerNeeds[itemId] = (blockerNeeds[itemId] || 0) + qty;
    }
  }
  const goodsSet = new Set(W.marketGoods().map((g) => g.id));
  const items = Object.keys(needs).filter((id) => goodsSet.has(id));
  for (const id of Object.keys(blockerNeeds)) {
    if (!items.includes(id) && goodsSet.has(id)) items.push(id);
  }
  items.sort((a, b) => (priority.includes(a) ? 0 : 1) - (priority.includes(b) ? 0 : 1));
  for (const itemId of items) {
    const have = Number(inv[itemId]) || 0;
    const targetRaw = Number(needs[itemId]);
    const target = Number.isFinite(targetRaw) ? Math.max(0, targetRaw) : have + (blockerNeeds[itemId] || 0);
    const missing = Math.max(0, Math.ceil(target - have));
    if (missing <= 0) continue;
    const price = W.marketPrice(itemId);
    if (price === null) continue;
    let qty = Math.min(missing, buyLimit);
    while (qty > 0) {
      const cost = Math.ceil(price * qty);
      if ((Number(inv[energyItem]) || 0) - cost >= energyReserve) break;
      qty -= 1;
    }
    if (qty <= 0) continue;
    const r = W.marketBuy('deepseek', itemId, qty);
    if (r && r.ok) inv = st.networkInventory();
  }
  void S;
  return priority.length > 0;
}

/**
 * 世界层工业项目（AI 的 aiTryStartIndustryProject 同口径）：真实 tech 解锁 + 真实库存支付时发起。
 * @param {any} W
 * @returns {any}
 */
function worldIndustryTick(W) {
  const ip = W.industryProgress('deepseek');
  if (!ip.unlocked || ip.active || ip.doneDay !== null) {
    return null;
  }
  return W.startIndustryProject('deepseek');
}

test('AI 真实新局竞速：从初始库存真实建造/研究/造船到 T2 首艘船，无 free/注入', { timeout: 120000 }, (t) => {
  const h = load(BASE, { storage: true });
  const dss = h.dss;
  dss.boot();
  const R2 = h.ctx.R2;
  const T = R2.tech;
  T.setPlayer('deepseek');
  dss.time.pauseUnlocked = true;
  dss.time.setPaused(true);

  const initial = R2.base.inventory(S).items;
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
  const shipyard = status.buildings.filter((b) => b.type === 'shipyard' && b.built);
  assert.ok(shipyard.length >= 1, '世界/基地应真实建有船坞');
  t.diagnostic('T2 首艘船真实天数=' + firstShipDay);
});

test('AI 真实新局整局：T1-T5、研究数据 I-V、多艘船、通讯站/市场、终端、工业项目真实结算', { timeout: 600000 }, (t) => {
  const h = load(FULL, { storage: true });
  const dss = h.dss;
  dss.boot();
  const R2 = h.ctx.R2;
  const T = R2.tech;
  const W = R2.world;
  assert.ok(W, '集成用例需要 R2.world');
  W.start('deepseek', 2, { seed: 20261219 });
  T.setPlayer('deepseek');
  dss.time.pauseUnlocked = true;
  dss.time.setPaused(true);
  const free = spyFreePlace(dss);

  let firstShipDay = null;
  let commDay = null;
  let t3ShipDay = null;
  let t4ShipDay = null;
  let t5ShipDay = null;
  let terminalDay = null;
  let finalTechDay = null;
  let industryStartDay = null;
  let sawWaitingMarket = false;
  let sellCount = 0;

  for (let day = 1; day <= 6500; day += 1) {
    stepDay(dss, R2);
    // 世界层每月结算一次真实市场/工业项目（与 R2.world 的月事件同频）
    if (day % 30 === 0) {
      if (worldMarketTick(R2, W)) {
        sawWaitingMarket = true;
      }
      const ipBefore = W.industryProgress('deepseek');
      const startRes = worldIndustryTick(W);
      if (ipBefore.doneDay === null) {
        const ipAfter = W.industryProgress('deepseek');
        if (ipAfter.active && industryStartDay === null) {
          industryStartDay = day;
        }
        void startRes;
      }
    }
    const shipDays = T.getShips().map((s) => s.hullId);
    if (firstShipDay === null && shipDays.length > 0) firstShipDay = day;
    if (t3ShipDay === null && shipDays.includes('hull_t3_cn')) t3ShipDay = day;
    if (t4ShipDay === null && shipDays.includes('hull_t4_cn')) t4ShipDay = day;
    if (t5ShipDay === null && shipDays.includes('hull_t5_cn')) t5ShipDay = day;
    if (commDay === null && W.hasCommStation('deepseek')) commDay = day;
    if (terminalDay === null && W.terminal('deepseek')) terminalDay = day;
    if (finalTechDay === null && T.isUnlocked('final_deepseek_compute_tide')) finalTechDay = day;
    if (W.winner()) break;
  }

  const status = R2.aiBrain.status();
  t.diagnostic('运行结束：首船=' + firstShipDay + ' 通讯站=' + commDay + ' T3船=' + t3ShipDay
    + ' T4船=' + t4ShipDay + ' T5船=' + t5ShipDay + ' 终端=' + terminalDay
    + ' 最终科技=' + finalTechDay + ' 工业发起=' + industryStartDay
    + ' 胜利=' + JSON.stringify(W.winner()) + ' 舰船=' + JSON.stringify(T.getShips().map((s) => s.hullId))
    + ' blockers=' + JSON.stringify(status.blockers));
  assertStatusSchema(status);
  assert.equal(free.freeCalls, 0, '不得使用 free 放置');
  assert.ok(firstShipDay !== null && firstShipDay <= 650, 'T2 首船太慢：' + firstShipDay);
  assert.ok(commDay !== null, '通讯站未真实建成');
  assert.equal(W.hasCommStation('deepseek'), true, '世界层读不到真实通讯站');
  assert.ok(t3ShipDay !== null, 'T3 舰船未真实建造');
  assert.ok(t4ShipDay !== null, 'T4 舰船未真实建造');
  assert.ok(t5ShipDay !== null, 'T5 舰船未真实建造');
  const ships = T.getShips();
  assert.ok(ships.length >= 4, '应保留多艘真实舰船：' + ships.length);
  for (const hullId of ['hull_t2_explorer', 'hull_t3_cn', 'hull_t4_cn', 'hull_t5_cn']) {
    assert.ok(ships.some((s) => s.hullId === hullId), '缺少真实舰船：' + hullId);
  }

  for (const nodeId of [
    'east_t3_efficient_energy', 'east_t3_drone_swarm', 'east_t3_deep_scan', 'east_t3_mass_production',
    'east_t4_scaled_energy', 'east_t4_swarm_carrier', 'east_t4_deep_network', 'east_t4_smart_swarm',
    'east_t5_planetary_industry', 'east_t5_swarm_flagship', 'east_t5_database_interface', 'east_t5_ultimate_mass_production',
    't3_specialty_deepseek_open_workshop', 'final_deepseek_compute_tide',
  ]) {
    assert.equal(T.isUnlocked(nodeId), true, '科技节点未解锁：' + nodeId);
  }
  assert.equal(status.tech.projects.industry, true);
  assert.equal(status.tech.projects.exploration, true);
  assert.ok(finalTechDay !== null, '最终科技未研究完成');

  // 真实终端：世界层读到真实 database_terminal 建筑
  const terminal = W.terminal('deepseek');
  assert.ok(terminal, '世界层未读到真实终端');
  assert.equal(terminal.built, true);
  assert.ok(terminal.buildingAddr, '终端应关联真实建筑地址');
  const termBuilding = dss.build.get(terminal.buildingAddr);
  assert.ok(termBuilding, '终端建筑不存在');
  assert.equal(termBuilding.type, 'database_terminal');
  assert.equal(dss.build.isBuilt(terminal.buildingAddr), true, '终端建筑未真实建成');
  assert.ok(status.buildings.some((b) => b.type === 'database_terminal' && b.built));
  assert.ok(terminalDay !== null, '终端出现天数缺失');

  // 真实市场：确有按真实库存/真实价格成交的记录；rare_metal 由市场买入后用于真实研究/舰船
  const history = W.marketHistory();
  const myTrades = history.filter((x) => x && x.leaderId === 'deepseek');
  const rareBuys = myTrades.filter((x) => x.side === 'buy' && x.itemId === 'rare_metal');
  const rareBuyQty = rareBuys.reduce((n, x) => n + (Number(x.qty) || 0), 0);
  assert.ok(rareBuyQty > 0, '没有真实市场买入 rare_metal');
  assert.ok(rareBuys.some((x) => Number(x.price) > 0), '市场成交价应为真实价');
  sellCount = myTrades.filter((x) => x.side === 'sell').length;
  void sellCount;
  assert.ok(sawWaitingMarket, '整局应出现过等待市场的 waiting_market blocker');

  // 工业项目：世界层用真实科技 + 真实库存发起并 60 天完成真实工业胜利
  const ip = W.industryProgress('deepseek');
  assert.equal(ip.unlocked, true);
  assert.notEqual(ip.doneDay, null, '工业项目未完成');
  assert.ok(industryStartDay !== null, '工业项目未发起');
  const winner = W.winner();
  assert.ok(winner, '对局应已产生胜利者');
  assert.equal(winner.leaderId, 'deepseek');
  assert.equal(winner.line, 'industry');

  assert.equal(h.logs.error.length, 0, '整局真实路径不应有 console.error');
  assert.equal(h.logs.warn.length, 0, '整局真实路径不应有 console.warn');
  assert.deepEqual(JSON.parse(JSON.stringify(status.inventory)), JSON.parse(JSON.stringify(R2.base.networkInventory())));

  t.diagnostic('真实天数：首船=' + firstShipDay + ' 通讯站=' + commDay + ' T3船=' + t3ShipDay
    + ' T4船=' + t4ShipDay + ' T5船=' + t5ShipDay + ' 终端=' + terminalDay
    + ' 最终科技=' + finalTechDay + ' 工业发起=' + industryStartDay
    + ' 胜利=' + (winner ? winner.day : 'null') + ' 真实市场买入rare_metal=' + rareBuyQty);
});
