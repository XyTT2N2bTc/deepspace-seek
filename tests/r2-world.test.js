// [模块职责] R2 世界层（js/r2/r2-world-data.js + js/r2/r2-world.js）的单测：新局/8领袖/星图/航道/核心/终端/市场/外交/科技项目/AI/存档/胜利。
// [公开接口] 无（node --test 直接运行，或 node tests/r2-world.test.js）。
// [依赖] tests/_harness.js 的 load/plain；测试只加载 00-core/10-time/90-save 与两个 r2 世界脚本（另有 R1 集成测试加载完整 R1）。
// [覆盖与扩展点] 新测试直接追加；本文件是 R2 新文件，不受旧 R1 测试的门禁影响。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

const WORLD = ['00-core', '10-time', '90-save', 'r2/r2-world-data', 'r2/r2-world'];
const FULL = ['00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole', '50-compute', '60-drone', '80-start', '90-save', 'r2/r2-world-data', 'r2/r2-world'];

function boot() {
  const fx = load(WORLD);
  const W = fx.ctx.R2.world;
  return { fx, dss: fx.dss, W, logs: fx.logs };
}
function newGame(player, size, seed) {
  const g = boot();
  g.result = g.W.start(player || 'deepseek', size || 2, { seed: seed || 20261219 });
  return g;
}
function shipAt(W, leaderId, systemId, extra) {
  const patch = Object.assign({ system: systemId }, extra || {});
  const r = W.syncShip(leaderId, patch);
  assert.equal(r.ok, true, 'syncShip 失败');
  return r;
}
/** 瞬移舰船到神龛星系、进入、扫描、拾取一个核心（测试专用；正常玩法走跃迁）。 */
function grabCore(W, leaderId, coreId) {
  const core = W.core(coreId);
  shipAt(W, leaderId, core.systemId);
  const enter = W.enterSystem(leaderId, core.systemId);
  assert.equal(enter.ok, true, 'enterSystem 失败：' + JSON.stringify(enter));
  const scan = W.scan(leaderId);
  assert.equal(scan.ok, true, 'scan 失败：' + JSON.stringify(scan));
  const pick = W.pickupCore(leaderId, coreId);
  return pick;
}

test('8 领袖目录：文化/母港/图像标记 ID/独有与最终科技', () => {
  const { W } = boot();
  assert.equal(Array.isArray(W.leaders), true);
  assert.equal(W.leaders.length, 8);
  const by = {};
  for (const l of W.leaders) by[l.id] = l;
  assert.deepEqual(Object.keys(by).sort(), ['claude', 'deepseek', 'gemini', 'glm', 'gpt', 'grok', 'kimi', 'qwen']);
  const ports = {
    deepseek: 'orbital_station', qwen: 'planet_surface', kimi: 'asteroid_wreck', glm: 'orbital_station',
    gpt: 'planet_surface', claude: 'orbital_station', gemini: 'asteroid_wreck', grok: 'planet_surface',
  };
  for (const id of Object.keys(ports)) {
    const l = by[id];
    assert.equal(l.homePort, ports[id], id + ' 母港类型');
    assert.equal(l.home, ports[id], id + ' home 别名');
    assert.equal(l.imageId, 'leader_' + id, id + ' 图像 ID');
    assert.equal(l.markerId, l.imageId, id + ' 标记 ID 用图像 ID');
    assert.equal(l.colorId, l.imageId, id + ' 颜色 ID 用图像 ID');
    assert.equal(by[id].name, l.name);
    assert.ok(['cn', 'us'].includes(l.culture));
    assert.ok(l.personality && typeof l.personality.aggression === 'number');
    assert.ok(l.uniqueTech && l.uniqueTech.id && l.uniqueTech.name);
    assert.ok(l.finalTech && l.finalTech.id && l.finalTech.name);
    assert.equal(W.leaderInfo(id).homePort, ports[id]);
  }
  assert.equal(by.deepseek.culture, 'cn');
  assert.equal(by.qwen.culture, 'cn');
  assert.equal(by.kimi.culture, 'cn');
  assert.equal(by.glm.culture, 'cn');
  assert.equal(by.gpt.culture, 'us');
  assert.equal(by.claude.culture, 'us');
  assert.equal(by.gemini.culture, 'us');
  assert.equal(by.grok.culture, 'us');
  assert.equal(by.deepseek.cultureName, '东陆共同体');
  assert.equal(by.gpt.cultureName, '西环联合会');
});

test('新局：2/4/8 人对应小/中/大地图；玩家选 1 个；7 核心在 7 个不同非母星系', () => {
  for (const size of [2, 4, 8]) {
    const g = newGame('qwen', size, 1000 + size);
    const { W, result } = g;
    assert.equal(result.ok, true);
    assert.equal(W.hasGame(), true);
    assert.equal(W.playerLeader(), 'qwen');
    assert.equal(result.playerId, 'qwen');
    assert.equal(W.activeLeaders().length, size);
    assert.equal(result.leaders[0], 'qwen');
    assert.equal(W.systems().length, result.systems);
    assert.equal(W.lanes().length, result.lanes);
    assert.equal(result.cores, 7);
    const homeSystems = new Set(W.activeLeaders().map((id) => W.leader(id).homeSystem));
    assert.equal(homeSystems.size, size, '母星系互不重复');
    const cores = W.cores();
    assert.equal(cores.length, 7);
    const coreSystems = new Set(cores.map((c) => c.systemId));
    assert.equal(coreSystems.size, 7, '7 处神龛在 7 个不同星系');
    for (const c of cores) {
      assert.equal(c.location, 'site');
      assert.equal(c.holder, null);
      assert.equal(homeSystems.has(c.systemId), false, '神龛不在母星系');
      assert.match(c.id, /^db_core_[1-7]$/);
    }
    const shrines = Object.values(W.map().pois).filter((p) => p.kind === 'shrine');
    assert.equal(shrines.length, 7);
    for (const p of shrines) assert.equal(p.signal, true);
    assert.equal(W.victory().gameOver, false);
    assert.equal(g.logs.error.length, 0, '新局不应有错误日志');
  }
});

test('地图连通、初始迷雾只揭示母星系与相邻航道', () => {
  const g = newGame('glm', 8, 42);
  const { W } = g;
  // 连通性
  const systems = W.systems();
  const lanes = W.lanes();
  const seen = new Set([systems[0].id]);
  const queue = [systems[0].id];
  while (queue.length) {
    const cur = queue.shift();
    for (const lane of lanes) {
      let other = null;
      if (lane.a === cur) other = lane.b;
      else if (lane.b === cur) other = lane.a;
      if (other && !seen.has(other)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  assert.equal(seen.size, systems.length, '航道图须连通');
  // 初始迷雾
  const vm = W.visibleMap();
  const home = W.leader('glm').homeSystem;
  assert.deepEqual(plain(vm.visitedSystems), [home]);
  assert.equal(vm.systems.some((s) => s.id === home && s.visited), true);
  const homeSys = W.system(home);
  assert.equal(vm.lanes.length, homeSys.laneIds.length, '只知母星系相邻航道');
  const neighbors = new Set(vm.lanes.map((l) => (l.a === home ? l.b : l.a)));
  assert.equal(vm.systems.length, 1 + neighbors.size, '初始只知母星系和相邻星系');
  for (const s of vm.systems) {
    if (s.id !== home) assert.equal(s.visited, false);
    if (s.id !== home) assert.equal(s.homeLeaderId, null, '未访问的星系不泄露归属');
  }
  assert.deepEqual(plain(vm.leaders), [], '开局还没见过其他领袖');
  for (const p of vm.pois) {
    assert.equal(p.kind, 'planet', '未扫描的母星系只显示行星');
    assert.equal(p.signal, false);
  }
});

test('舰船/跃迁/到达/扫描/神龛/核心占货舱', () => {
  const g = newGame('deepseek', 2, 501);
  const { W, dss } = g;
  // 开局无舰船：不能跃迁
  assert.equal(W.jump('deepseek', W.visibleMap().lanes[0].b).reason, 'no_ship');
  assert.equal(W.enableShip('deepseek', { fuel: 5 }).ok, true);
  const ship0 = W.ship();
  const lane = W.visibleMap().lanes[0];
  const to = lane.a === ship0.system ? lane.b : lane.a;
  // 不能跃迁到非相邻星系
  const closedLane = W.lanes().find((l) => l.a !== ship0.system && l.b !== ship0.system);
  if (closedLane) {
    assert.equal(W.jump('deepseek', closedLane.a).reason, 'no_lane');
  }
  const initialLanes = W.visibleMap().lanes.length;
  // 正常跃迁
  const jr = W.jump('deepseek', to);
  assert.equal(jr.ok, true, JSON.stringify(jr));
  assert.equal(jr.fuelCost, lane.fuel);
  assert.equal(W.ship().fuel, ship0.fuel - lane.fuel);
  assert.ok(W.ship().jumping);
  assert.equal(W.ship().jumping.to, to);
  assert.equal(W.currentSystem(), to, '在途 currentSystem 指向目标');
  dss.time.advance(jr.arriveDay - dss.time.day);
  assert.equal(W.ship().jumping, null);
  assert.equal(W.ship().system, to);
  const vm = W.visibleMap();
  assert.ok(vm.visitedSystems.includes(to));
  assert.ok(vm.lanes.length > initialLanes, '到达新星系应发现更多相邻航道');
  // 扫描当前星系
  const sc = W.playerScan();
  assert.equal(sc.ok, true);
  assert.ok(W.visibleMap().scannedSystems.includes(to));
  // 传送到神龛星系：进入/扫描/拾取
  const core = W.core('db_core_1');
  shipAt(W, 'deepseek', core.systemId);
  assert.equal(W.playerEnterSystem().ok, true);
  assert.equal(W.playerScan().ok, true);
  const viz = W.visibleMap();
  assert.ok(viz.pois.some((p) => p.id === core.poiId && p.kind === 'shrine' && p.coreId === 'db_core_1'));
  assert.equal(W.pickupCore('deepseek', 'db_core_1').ok, true);
  assert.equal(W.ship().cargo.db_core, 1);
  // 占 1 格：货舱容量 4，可带多个
  for (let i = 2; i <= 4; i += 1) {
    const r = grabCore(W, 'deepseek', 'db_core_' + i);
    assert.equal(r.ok, true, '拾取核心失败：' + JSON.stringify(r));
  }
  assert.equal(W.ship().cargo.db_core, 4);
  const full = grabCore(W, 'deepseek', 'db_core_5');
  assert.equal(full.ok, false);
  assert.equal(full.reason, 'cargo_full');
  W.syncShip('deepseek', { cargoCap: 7 });
  const more = W.pickupCore('deepseek', 'db_core_5');
  assert.equal(more.ok, true);
  assert.equal(W.ship().cargo.db_core, 5);
  assert.equal(W.core('db_core_5').location, 'ship');
  assert.equal(W.core('db_core_5').holder, 'deepseek');
});

test('数据库修复终端：每玩家 1 座、5 核心倒计时 20 天、探索胜利', () => {
  const g = newGame('deepseek', 2, 601);
  const { W, dss } = g;
  W.enableShip('deepseek', { fuel: 5 });
  const homeCol = W.homeColony('deepseek');
  W.addResources('deepseek', { structure: 4 });
  const b = W.buildTerminal('deepseek', homeCol.id);
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.equal(b.abstract, true, '无 R1 建筑定义时走世界层抽象建造');
  assert.equal(W.buildTerminal('deepseek', homeCol.id).reason, 'terminal_exists');
  assert.equal(W.terminal('deepseek').built, false);
  dss.time.advance(5);
  assert.equal(W.terminal('deepseek').built, true);
  // 5 个核心
  W.syncShip('deepseek', { cargoCap: 7 });
  for (let i = 1; i <= 5; i += 1) {
    const r = grabCore(W, 'deepseek', 'db_core_' + i);
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  shipAt(W, 'deepseek', W.leader('deepseek').homeSystem);
  for (let i = 1; i <= 5; i += 1) {
    const r = W.depositCore('deepseek', 'db_core_' + i);
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  assert.equal(W.terminal('deepseek').stored.length, 5);
  assert.equal(W.terminal('deepseek').timer, 20);
  assert.equal(W.ship().cargo.db_core, undefined);
  dss.time.advance(19);
  assert.equal(W.terminal('deepseek').timer, 1);
  assert.equal(W.winner(), null);
  dss.time.advance(1);
  const win = W.winner();
  assert.ok(win, '5 核心 + 20 天应获胜');
  assert.equal(win.line, 'explore');
  assert.equal(win.leaderId, 'deepseek');
  assert.equal(W.victory().gameOver, true);
  assert.equal(g.logs.error.length, 0);
});

test('终端被毁：核心掉落到本地星系、任何人可拾取、倒计时停止，可重建', () => {
  const g = newGame('deepseek', 2, 602);
  const { W, dss } = g;
  W.enableShip('deepseek', { fuel: 5 });
  const homeCol = W.homeColony('deepseek');
  W.addResources('deepseek', { structure: 8 });
  assert.equal(W.buildTerminal('deepseek', homeCol.id).ok, true);
  dss.time.advance(5);
  for (let i = 1; i <= 2; i += 1) {
    const r = grabCore(W, 'deepseek', 'db_core_' + i);
    assert.equal(r.ok, true);
  }
  shipAt(W, 'deepseek', W.leader('deepseek').homeSystem);
  for (let i = 1; i <= 2; i += 1) assert.equal(W.depositCore('deepseek', 'db_core_' + i).ok, true);
  assert.equal(W.terminal('deepseek').stored.length, 2);
  assert.equal(W.terminal('deepseek').timer, null);
  const drop = W.destroyTerminal(homeCol.id, 'claude');
  assert.equal(drop.ok, true);
  assert.equal(W.terminal('deepseek'), null);
  for (let i = 1; i <= 2; i += 1) {
    const c = W.core('db_core_' + i);
    assert.equal(c.location, 'loose');
    assert.equal(c.holder, null);
    assert.equal(c.systemId, W.leader('deepseek').homeSystem);
  }
  // 重建终端并把掉落的 2 个核心收回
  assert.equal(W.buildTerminal('deepseek', homeCol.id).ok, true);
  dss.time.advance(5);
  assert.equal(W.terminal('deepseek').built, true);
  for (let i = 1; i <= 2; i += 1) {
    assert.equal(W.pickupCore('deepseek', 'db_core_' + i).ok, true, '掉落的 loose 核心可拾取');
    assert.equal(W.depositCore('deepseek', 'db_core_' + i).ok, true);
  }
  assert.equal(W.terminal('deepseek').stored.length, 2);
});

test('市场：能量块货币、禁止战略品、价格随交易波动并衰减', () => {
  const g = newGame('deepseek', 2, 701);
  const { W, dss } = g;
  assert.equal(W.marketPrice('ore'), 1);
  assert.equal(W.marketBuy('deepseek', 'ore', 2).reason, 'no_comm_station');
  W.grantCommStation('deepseek');
  const before = W.resources('deepseek');
  const buy = W.marketBuy('deepseek', 'ore', 2);
  assert.equal(buy.ok, true, JSON.stringify(buy));
  assert.equal(buy.paid, 2);
  assert.ok(buy.newPrice > 1);
  const afterBuy = W.resources('deepseek');
  assert.equal(afterBuy.ore, before.ore + 2);
  assert.equal(afterBuy.energy_block, before.energy_block - 2);
  const sell = W.marketSell('deepseek', 'ore', 2);
  assert.equal(sell.ok, true);
  assert.ok(sell.gained >= 1);
  assert.ok(sell.newPrice < buy.newPrice, '卖出后价格回落');
  assert.equal(W.marketBuy('deepseek', 'energy_block', 1).reason, 'not_tradable');
  assert.equal(W.marketBuy('deepseek', 'research_data_1', 1).reason, 'not_tradable');
  assert.equal(W.marketBuy('deepseek', 'db_core', 1).reason, 'not_tradable');
  assert.equal(W.marketBuy('deepseek', 'ore', 0).reason, 'bad_quantity');
  const hist = W.marketHistory();
  assert.equal(hist.length, 2);
  assert.equal(hist[0].leaderId, 'deepseek');
  assert.equal(hist[0].side, 'buy');
  // 再买 5 个矿石抬高价格，30 天后压力衰减
  const b2 = W.marketBuy('deepseek', 'ore', 5);
  assert.equal(b2.ok, true, JSON.stringify(b2));
  const high = W.marketPrice('ore');
  assert.ok(high > 1);
  dss.time.advance(30);
  const decayed = W.marketPrice('ore');
  assert.ok(decayed < high, '价格应回落');
  assert.ok(decayed > 0.4, '价格不应跌破下限');
});

test('外交：见面、结盟、共享星图、借用科技（解除失效）、宣战、求和', () => {
  const g = newGame('deepseek', 8, 801);
  const { W } = g;
  W.enableShip('deepseek', { fuel: 5 });
  const claude = W.leader('claude');
  shipAt(W, 'deepseek', claude.homeSystem);
  assert.equal(W.enterSystem('deepseek', claude.homeSystem).ok, true);
  assert.ok(W.visibleLeaders('deepseek').includes('claude'), '进入母星系应见到 claude');
  assert.equal(W.offerAlliance('deepseek', 'claude').reason, 'no_comm_station');
  W.grantCommStation('deepseek');
  W.grantCommStation('claude');
  const beforeSystemIds = new Set(W.visibleMap('deepseek').systems.map((s) => s.id));
  const offer = W.offerAlliance('deepseek', 'claude');
  assert.equal(offer.ok, true, JSON.stringify(offer));
  assert.equal(offer.accepted, true, 'claude 应接受结盟：' + JSON.stringify(offer));
  assert.equal(W.relation('deepseek', 'claude').status, 'ally');
  const afterSystemIds = new Set(W.visibleMap('deepseek').systems.map((s) => s.id));
  for (const sid of beforeSystemIds) assert.ok(afterSystemIds.has(sid));
  assert.ok(W.borrowedTech('deepseek').length === 0);
  // claude 研究独有与最终科技后，同盟期间可借用，解除后失效
  W.syncTech('claude', { tier: 3, nodes: ['claude_defense_protocol', 'claude_charter_bastion'], unique: ['claude_defense_protocol'], final: true });
  const borrowed = W.borrowedTech('deepseek');
  assert.ok(borrowed.some((b) => b.from === 'claude' && b.nodeId === 'claude_defense_protocol' && b.kind === 'unique'));
  assert.ok(borrowed.some((b) => b.from === 'claude' && b.nodeId === 'claude_charter_bastion' && b.kind === 'final'));
  assert.equal(W.hasTech('deepseek', 'claude_defense_protocol'), true);
  assert.equal(W.hasTech('deepseek', 'claude_charter_bastion'), true);
  assert.equal(W.breakAlliance('deepseek', 'claude').ok, true);
  assert.equal(W.relation('deepseek', 'claude').status, 'neutral');
  assert.deepEqual(plain(W.borrowedTech('deepseek')), []);
  assert.equal(W.hasTech('deepseek', 'claude_defense_protocol'), false);
  assert.equal(W.hasTech('deepseek', 'claude_charter_bastion'), false);
  // 宣战与求和
  assert.equal(W.declareWar('deepseek', 'claude').ok, true);
  assert.equal(W.relation('deepseek', 'claude').status, 'war');
  const peace = W.offerPeace('deepseek', 'claude');
  assert.equal(peace.ok, true);
  assert.equal(typeof peace.accepted, 'boolean');
});

test('工业胜利：项目需 tech 触发、支付资源、60 天完成', () => {
  const g = newGame('deepseek', 2, 901);
  const { W, dss } = g;
  assert.equal(W.startIndustryProject('deepseek').reason, 'locked');
  const sync = W.syncTech('deepseek', { nodes: ['east_t5_planetary_industry'] });
  assert.equal(sync.projects.industry, true, 'tech 解锁数据触发工业项目');
  assert.equal(W.startIndustryProject('deepseek').reason, 'missing_items');
  W.addResources('deepseek', { metal: 200, rare_metal: 30, structure: 30, electronics: 20, energy_block: 20 });
  const start = W.startIndustryProject('deepseek');
  assert.equal(start.ok, true, JSON.stringify(start));
  assert.equal(W.industryProgress('deepseek').active, true);
  dss.time.advance(59);
  assert.equal(W.winner(), null);
  assert.ok(W.industryProgress('deepseek').progress >= 59);
  dss.time.advance(1);
  const win = W.winner();
  assert.ok(win);
  assert.equal(win.line, 'industry');
  assert.equal(win.leaderId, 'deepseek');
});

test('征服胜利：消灭所有其他领袖；失去最后一个核心即淘汰', () => {
  const g = newGame('deepseek', 4, 1001);
  const { W } = g;
  const aiIds = W.activeLeaders().filter((id) => id !== 'deepseek');
  const first = W.homeColony(aiIds[0]);
  assert.equal(W.destroyCore(first.id, 'deepseek').ok, true);
  assert.equal(W.leader(aiIds[0]).eliminated, true);
  assert.equal(W.winner(), null, '还剩其他 AI，未结束');
  for (const id of aiIds.slice(1)) {
    if (W.leader(id).eliminated) continue;
    const col = W.colonies(id).find((c) => c.hasCore);
    assert.ok(col, id + ' 应有核心殖民地');
    assert.equal(W.destroyCore(col.id, 'deepseek').ok, true);
  }
  const win = W.winner();
  assert.ok(win, '只剩玩家时应获胜');
  assert.equal(win.line, 'conquest');
  assert.equal(win.leaderId, 'deepseek');
  assert.equal(W.victory().gameOver, true);
});

test('AI：会研究/扩张/造舰/建终端、主动外交与市场交易', () => {
  const g = newGame('deepseek', 8, 777);
  const { W, dss, logs } = g;
  W.enableShip('deepseek', { fuel: 8 });
  dss.time.advance(100);
  assert.equal(W.winner(), null, '第 100 天不应已有赢家（固定种子）');
  // 平衡 A：AI 研究变慢且终端需 T5；继续推进到 450 天再检查其发展（固定种子下此时仍未终局）。
  dss.time.advance(300);
  // T5 终端与世界层建造窗口；固定种子下该局在 458 天结束，450 天仍可观察。
  dss.time.advance(50);
  let maxTier = 0;
  let anyShip = false;
  let anyExpanded = false;
  let anyTerminal = false;
  for (const id of W.activeLeaders()) {
    if (id === 'deepseek') continue;
    const l = W.leader(id);
    maxTier = Math.max(maxTier, l.tech.tier);
    if (l.ship.active || l.ship.destroyed || l.ship.rebuildDay !== null) anyShip = true;
    if (W.colonies(id).length > 1) anyExpanded = true;
    if (W.terminal(id)) anyTerminal = true;
  }
  assert.ok(maxTier >= 4, 'AI 应完成研究（maxTier=' + maxTier + '）');
  assert.equal(anyShip, true, 'AI 应造出/发展舰船');
  assert.equal(anyExpanded, true, 'AI 应扩张殖民地');
  assert.equal(anyTerminal, true, 'AI 应建数据库修复终端');
  const rel = W.relations().filter((r) => r.status !== 'neutral');
  assert.ok(rel.length > 0, 'AI 应主动外交（结盟或宣战）');
  const trades = W.marketHistory().filter((t) => t.leaderId !== 'deepseek');
  assert.ok(trades.length > 0, 'AI 应参与市场交易');
  // 价格已被 AI 交易推动过
  assert.ok(W.marketGoods().some((x) => x.pressure !== 0));
  assert.equal(logs.error.length, 0, '世界层推进不应有错误');
});

test('存档：r2_world 提供者随 dss.save 保存/读档还原', () => {
  const g = newGame('deepseek', 8, 1101);
  const { W, dss } = g;
  W.enableShip('deepseek', { fuel: 6 });
  dss.time.advance(20);
  const root = dss.save.save();
  assert.ok(root && root.global && root.global.r2_world, '存档树应含 r2_world');
  assert.equal(root.global.r2_world.started, true);
  const snap = plain(W.state());
  dss.time.advance(10);
  assert.notDeepEqual(plain(W.state()), snap, '推进后状态应变化');
  assert.equal(dss.save.applyTree(root.world, root.global), undefined);
  assert.deepEqual(plain(W.state()), snap, '读档应完整还原世界层');
});

test('world.tick 幂等（同一天不重复结算）', () => {
  const g = newGame('deepseek', 2, 1201);
  const { W, dss } = g;
  W.enableShip('deepseek', { fuel: 5 });
  const r1 = W.tick();
  assert.equal(r1.ok, true);
  const snap = plain(W.state());
  const r2 = W.tick();
  assert.equal(r2.ok, true);
  assert.deepEqual(plain(W.state()), snap, '同一天再次 tick 不应改变状态');
  dss.time.advance(1);
  const r3 = W.tick();
  assert.equal(r3.ok, true);
});

test('R1 集成：玩家真实建造 database_terminal、扣 R1 核心材料、每领袖最多 1 座', () => {
  const fx = load(FULL);
  const { dss } = fx;
  const W = fx.ctx.R2.world;
  dss.emit('newgame');
  // 测试内注册数据库修复终端建筑（base 正式版会注册同名建筑；世界层优先用 R1 真实建造）
  dss.build.extend('building_template', 'database_terminal', {
    cat: 'research',
    name: '数据库修复终端',
    w: 2,
    h: 2,
    cost: {
      metal: 20,
    },
    buildDays: 10,
  });
  const r = W.start('deepseek', 2, { seed: 1301 });
  assert.equal(r.ok, true);
  const core = dss.wormhole.coreOf('station_core');
  const box = dss.build.container(core);
  const before = dss.item.contents(box);
  const b = W.buildTerminal('deepseek', 'colony_home_deepseek');
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.equal(b.r1, true);
  const after = dss.item.contents(box);
  assert.equal(after.metal, before.metal - 20, '应从 R1 核心容器扣终端材料');
  assert.equal(W.terminal('deepseek').built, false);
  assert.equal(W.terminal('deepseek').buildingAddr.block, 'station_core');
  // 第二座被拦截（包裹 dss.build.place，幂等、不重复扣费）
  const second = dss.build.place('station_core', 'database_terminal', 0, 0, { from: core });
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'terminal_exists');
  assert.equal(dss.item.contents(box).metal, after.metal, '被拦截时不应再扣费');
  assert.equal(W.buildTerminal('deepseek', 'colony_home_deepseek').reason, 'terminal_exists');
  // 到期建成：R1 buildready 任务结算 -> 世界层终端 built
  dss.time.advance(b.readyDay);
  assert.equal(W.terminal('deepseek').built, true, '终端应在 R1 工期结束时建成');
  assert.equal(fx.logs.error.length, 0);
});

test('登陆殖民：可殖民行星建立前哨；气体巨行星不可登陆', () => {
  const g = newGame('deepseek', 2, 1401);
  const { W } = g;
  W.enableShip('deepseek', { fuel: 5 });
  const target = W.cores().length && Object.values(W.map().pois).find((p) => p.kind === 'planet' && !p.colonyId && !p.homeLeaderId && p.planetType !== 'gas');
  assert.ok(target, '应有可殖民的空行星');
  shipAt(W, 'deepseek', target.systemId);
  assert.equal(W.enterSystem('deepseek', target.systemId).ok, true);
  const land = W.land('deepseek', target.id);
  assert.equal(land.ok, true, JSON.stringify(land));
  assert.equal(land.colony.owner, 'deepseek');
  assert.equal(land.colony.hasCore, false, '前哨不占核心');
  assert.ok(W.colonies('deepseek').some((c) => c.id === land.colony.id));
  // 同一行星再次登陆：已归属自己
  assert.equal(W.land('deepseek', target.id).reason, 'already_here');
  // 气体巨行星不可登陆
  const gas = Object.values(W.map().pois).find((p) => p.kind === 'planet' && p.planetType === 'gas' && !p.colonyId);
  if (gas) {
    shipAt(W, 'deepseek', gas.systemId);
    W.enterSystem('deepseek', gas.systemId);
    assert.equal(W.land('deepseek', gas.id).reason, 'not_landable');
  }
});

test('舰毁：核心掉落原地，任何领袖的舰船都可拾取', () => {
  const g = newGame('deepseek', 2, 1501);
  const { W } = g;
  W.enableShip('deepseek', { fuel: 5 });
  const pick = grabCore(W, 'deepseek', 'db_core_1');
  assert.equal(pick.ok, true);
  const sysId = W.core('db_core_1').systemId;
  W.destroyShip('deepseek');
  const dropped = W.core('db_core_1');
  assert.equal(dropped.location, 'loose');
  assert.equal(dropped.holder, null);
  assert.equal(dropped.systemId, sysId);
  // 另一个领袖的舰船到达该星系即可拾取
  const aiId = W.activeLeaders().find((id) => id !== 'deepseek');
  assert.equal(W.enableShip(aiId, { fuel: 5 }).ok, true);
  W.syncShip(aiId, { system: sysId });
  assert.equal(W.enterSystem(aiId, sysId).ok, true);
  const pickedByAi = W.pickupCore(aiId, 'db_core_1');
  assert.equal(pickedByAi.ok, true, JSON.stringify(pickedByAi));
  assert.equal(W.core('db_core_1').holder, aiId);
  assert.equal(W.ship(aiId).cargo.db_core, 1);
});

test('AI 主动攻击：玩家舰船不在场时，敌对 AI 按抽象属性结算并毁掉玩家核心', () => {
  const g = newGame('deepseek', 2, 1601);
  const { W, dss } = g;
  const aiId = W.activeLeaders().find((id) => id !== 'deepseek');
  const playerHome = W.leader('deepseek').homeSystem;
  // 双方舰船先在 AI 母星系见面，再让玩家舰船离开母星系
  W.enableShip('deepseek', { fuel: 5 });
  assert.equal(W.enableShip(aiId, { fuel: 5 }).ok, true);
  const aiHome = W.leader(aiId).homeSystem;
  shipAt(W, 'deepseek', aiHome);
  assert.equal(W.enterSystem('deepseek', aiHome).ok, true);
  assert.ok(W.visibleLeaders('deepseek').includes(aiId), '应见到 AI 领袖');
  W.grantCommStation('deepseek');
  W.grantCommStation(aiId);
  assert.equal(W.declareWar('deepseek', aiId).ok, true);
  // AI 舰船被放到玩家母星系（模拟其抵达）；玩家舰船停在 AI 母星系（不在场）
  shipAt(W, aiId, playerHome);
  const def = W.colonyDefense(W.homeColony('deepseek').id);
  assert.ok(def > 0);
  dss.time.advance(1);
  const win = W.winner();
  assert.ok(win, '玩家失去唯一核心后应判定征服胜利');
  assert.equal(win.line, 'conquest');
  assert.equal(win.leaderId, aiId);
  assert.equal(W.leader('deepseek').eliminated, true);
});

test('外交提案：AI 向玩家发结盟/求和提案，玩家回应后生效', () => {
  const g = newGame('deepseek', 8, 1701);
  const { W } = g;
  W.enableShip('deepseek', { fuel: 5 });
  const claude = W.leader('claude');
  shipAt(W, 'deepseek', claude.homeSystem);
  assert.equal(W.enterSystem('deepseek', claude.homeSystem).ok, true);
  W.grantCommStation('deepseek');
  W.grantCommStation('claude');
  const offer = W.offerAlliance('claude', 'deepseek');
  assert.equal(offer.ok, true, JSON.stringify(offer));
  assert.equal(offer.pending, true);
  assert.ok(offer.proposalId);
  assert.ok(W.proposals('deepseek').some((p) => p.id === offer.proposalId && p.kind === 'alliance'));
  const accepted = W.respondProposal(offer.proposalId, true);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.accepted, true);
  assert.equal(W.relation('deepseek', 'claude').status, 'ally');
  assert.equal(W.proposals('deepseek').some((p) => p.id === offer.proposalId), false);
  // 宣战后 AI 求和 -> 玩家接受
  assert.equal(W.declareWar('deepseek', 'claude').ok, true);
  const peace = W.offerPeace('claude', 'deepseek');
  assert.equal(peace.ok, true, JSON.stringify(peace));
  assert.equal(peace.pending, true);
  const acceptedPeace = W.respondProposal(peace.proposalId, true);
  assert.equal(acceptedPeace.ok, true);
  assert.equal(W.relation('deepseek', 'claude').status, 'neutral');
  // 外交视图只列已见领袖，且 available 反映通讯站
  const view = W.diplomacyView('deepseek');
  assert.equal(view.available, true);
  assert.ok(view.leaders.some((x) => x.id === 'claude'));
  for (const x of view.leaders) assert.ok(W.visibleLeaders('deepseek').includes(x.id));
});
