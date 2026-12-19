// [模块职责] R2 世界层 ↔ 真实 AI 实例集成测试：用真实 R1 + R2 base/tech 脚本在独立 vm 上下文里搭出 AI 实例（与 r2-ai-runtime 的 SCRIPTS 同列表），
//   验证世界层只从真实实例读取库存/科技/终端/核心、真实市场扣款/入库、真实终端移除与真实核心关闭并淘汰。
// [公开接口] 无（node --test 直接运行）。
// [依赖] tests/_harness.js 的 load；真实 js/00..90、r2-base-*/r2-tech-*、r2-world-data/world。不加载 UI/不依赖 iframe DOM（iframe 冒烟由 lead 在浏览器执行）。
// [覆盖与扩展点] 世界层或 AI 实例接口变更时追加断言；本文件是 R2 新文件，不受旧 R1 测试门禁影响。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

const WORLD_FULL = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole',
  '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-base-content', 'r2/r2-base-start', 'r2/r2-base-power', 'r2/r2-base-auto',
  'r2/r2-tech-data', 'r2/r2-tech-research', 'r2/r2-tech-shipyard',
  'r2/r2-world-data', 'r2/r2-world',
];
// 与 r2-ai-runtime.js 的 SCRIPTS 保持一致（不含 world/bridge/UI）。
const AI_SCRIPTS = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole',
  '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-base-content', 'r2/r2-base-start', 'r2/r2-base-power', 'r2/r2-base-auto',
  'r2/r2-tech-data', 'r2/r2-tech-research', 'r2/r2-tech-shipyard',
  'r2/r2-ai-brain',
];

test('真实 AI 实例集成：world 只从真实 base/tech 读取并真实扣款/移除终端与核心', () => {
  // —— 世界侧（玩家 + 世界层）——
  const w = load(WORLD_FULL, { storage: true });
  w.dss.boot();
  const W = w.ctx.R2.world;
  W.start('deepseek', 2, { seed: 401 });
  const aiId = W.activeLeaders().find((id) => id !== 'deepseek');
  assert.ok(aiId, '应有参战 AI');

  // —— 真实 AI 实例：真实 R1 + R2 base/tech（等价于 iframe 里的脚本集）——
  const ai = load(AI_SCRIPTS, { storage: true });
  ai.dss.boot();
  assert.equal(ai.dss.booted, true);
  ai.ctx.R2.tech.setPlayer(aiId);
  const B = ai.ctx.R2.base;
  const T = ai.ctx.R2.tech;
  const realInventory = () => B.networkInventory();
  // 只用于集成测试搭场景：真实放置（free/ignoreTech）通讯站与数据库修复终端，后续全部走真实建筑读取/真实移除。
  const comm = ai.dss.build.place('station_core', 'comm_station', 24, 16, { free: true, ignoreTech: true });
  assert.equal(comm.ok, true, '真实 AI 实例放置 comm_station 失败：' + JSON.stringify(comm));
  const term = ai.dss.build.place('station_core', 'database_terminal', 28, 16, { free: true, ignoreTech: true });
  assert.equal(term.ok, true, '真实 AI 实例放置 database_terminal 失败：' + JSON.stringify(term));
  const termAddr = { block: 'station_core', x: 28, y: 16 };

  // —— 等价于 r2-ai-runtime 的 R2.ai.get(id) 形状；win 是真实实例的 base/tech/R1 ——
  const brain = {
    status: function () {
      return {
        day: ai.dss.time.day,
        inventory: realInventory(),
        needs: { rare_ore: 2, energy_block: 5 },
        blockers: [{ code: 'waiting_market', items: { rare_ore: 2 } }],
      };
    },
  };
  const win = {
    R2: { base: B, tech: T, aiBrain: brain },
    dss: ai.dss,
  };
  const AIH = {
    instances: {},
    destroyed: [],
    get: function (id) { return AIH.instances[id] || null; },
    destroy: function (id) {
      if (AIH.instances[id]) {
        delete AIH.instances[id];
        AIH.destroyed.push(id);
      }
    },
  };
  AIH.instances[aiId] = { leaderId: aiId, ready: true, win };
  w.ctx.R2.ai = AIH;

  // 1) 真实库存/科技/终端/核心同步
  const sync = W.syncAI(aiId);
  assert.equal(sync.results[aiId].ok, true, JSON.stringify(sync));
  assert.deepEqual(plain(W.resources(aiId)), plain(realInventory()), 'world.resources 应等于真实 base.networkInventory');
  assert.equal(W.leader(aiId).aiReady, true);
  assert.equal(W.leader(aiId).tech.tier, T.getTier());
  assert.deepEqual(plain(W.leader(aiId).tech.nodes), plain(Object.fromEntries(T.getCompletedNodes().map((id) => [id, true]))));
  assert.equal(W.leader(aiId).realCoreCount, 1, '真实实例起始有 1 个 wormhole_core');
  const home = W.homeColony(aiId);
  assert.equal(home.hasCore, true);
  assert.equal(home.aiCoreBlock, 'station_core');
  const worldTerm = W.terminal(aiId);
  assert.ok(worldTerm && worldTerm.built === true, '真实 database_terminal 应同步成世界终端');
  assert.deepEqual(plain(worldTerm.buildingAddr), termAddr);
  assert.equal(W.hasCommStation(aiId), true, '真实 comm_station 应解锁外交/贸易');

  // 2) 真实市场交易：AI 用真实库存能量买真实 rare_ore（world 市场价、真实 networkTake/Add）
  W.cfg.aiMarketEnergyReserve = 1; // 该真实实例初始能量只有 5，测试下调用低保留线；不改变真实结算
  const energyBefore = B.networkCount('energy_block');
  const rareBefore = B.networkCount('rare_ore');
  w.dss.time.advance(30);
  const energyAfter = B.networkCount('energy_block');
  const rareAfter = B.networkCount('rare_ore');
  assert.equal(rareAfter, rareBefore + 1, '应通过世界市场真实买入 1 个 rare_ore');
  assert.equal(energyAfter, energyBefore - 3, '应按真实市场价（rare_ore 基础价 3）从真实实例扣除能量块');
  assert.deepEqual(plain(W.resources(aiId)), plain(realInventory()), '交易后 world.resources 仍等于真实库存');
  const buys = W.marketHistory().filter((t) => t.leaderId === aiId && t.side === 'buy');
  assert.ok(buys.some((t) => t.itemId === 'rare_ore' && t.qty === 1), '世界市场应记录 AI 真实买入');

  // 3) 真实终端移除：world.destroyTerminal → 实例 dss.build.remove
  const td = W.destroyTerminal(home.id, 'deepseek');
  assert.equal(td.ok, true, JSON.stringify(td));
  assert.equal(W.terminal(aiId), null);
  assert.equal(ai.dss.build.isBuilt(termAddr), false, '真实实例 database_terminal 应已移除');
  assert.equal(T.isProjectUnlocked('ring_megastructure'), false);

  // 4) 真实核心移除 + 淘汰：world.destroyCore → 实例 place.close(station_core) → R2.ai.destroy
  const cd = W.destroyCore(home.id, 'deepseek');
  assert.equal(cd.ok, true, JSON.stringify(cd));
  assert.equal(ai.dss.place.state('station_core'), 'available', '真实核心所在区块应被关闭');
  assert.equal(ai.dss.wormhole.coreOf('station_core'), null, '真实 wormhole_core 应已不存在');
  assert.equal(W.leader(aiId).eliminated, true);
  assert.deepEqual(plain(AIH.destroyed), [aiId], '淘汰应调用真实 runtime destroy');
  const winState = W.winner();
  assert.ok(winState);
  assert.equal(winState.line, 'conquest');
  assert.equal(winState.leaderId, 'deepseek');
  assert.equal(w.logs.error.length, 0, '真实实例集成路径不应有错误日志');
});

test('真实 AI 实例工业路径：世界采购补足真实 industryCost，下一天由真实库存启动并完成工业胜利', () => {
  const w = load(WORLD_FULL, { storage: true });
  w.dss.boot();
  const W = w.ctx.R2.world;
  W.start('deepseek', 2, { seed: 401 });
  const aiId = W.activeLeaders().find((id) => id !== 'deepseek');
  assert.ok(aiId);

  const ai = load(AI_SCRIPTS, { storage: true });
  ai.dss.boot();
  const B = ai.ctx.R2.base;
  const T = ai.ctx.R2.tech;
  // 场景 setup：用真实 tech.loadState 注入 T5 工业项目节点、真实 base.addItems 给初始能量；不构造任何世界层捷径。
  T.loadState({
    version: 1,
    culture: null,
    leaderId: aiId,
    completed: { east_t5_planetary_industry: true, west_t5_ultimate_engineering: true },
    current: null,
    selectedDataLevel: 1,
    ships: [],
  });
  T.setPlayer(aiId);
  assert.equal(T.isProjectUnlocked('ring_megastructure'), true);
  assert.equal(T.getTier(), 5);
  B.addItems('station_core', { energy_block: 10000 });
  const comm = ai.dss.build.place('station_core', 'comm_station', 24, 16, { free: true, ignoreTech: true });
  assert.equal(comm.ok, true, JSON.stringify(comm));
  const energyInitial = B.networkCount('energy_block');
  assert.ok(energyInitial >= 10000);

  const win = {
    R2: {
      base: B,
      tech: T,
      aiBrain: { status: function () { return { day: ai.dss.time.day, inventory: B.networkInventory(), needs: {}, blockers: [] }; } },
    },
    dss: ai.dss,
  };
  const AIH = {
    instances: {},
    destroyed: [],
    get: function (id) { return AIH.instances[id] || null; },
    destroy: function (id) {
      if (AIH.instances[id]) {
        delete AIH.instances[id];
        AIH.destroyed.push(id);
      }
    },
  };
  AIH.instances[aiId] = { leaderId: aiId, ready: true, win };
  w.ctx.R2.ai = AIH;
  assert.equal(W.syncAI(aiId).results[aiId].ok, true);
  assert.equal(W.leader(aiId).projects.industry, true);
  assert.equal(W.leader(aiId).industry.active, false);
  assert.equal(B.networkCount('metal'), 100, '开局真实金属 100');
  assert.equal(B.networkCount('rare_metal'), 0);

  // 第 30 天月市场：needs 留空也必须按 T5 工业包有效目标真实补足（不造假）。
  w.dss.time.advance(30);
  assert.equal(W.leader(aiId).industry.active, false, 'day30 日事件时仍缺料，月市场之后才补齐');
  assert.equal(B.networkCount('metal'), 150);
  assert.equal(B.networkCount('rare_metal'), 20);
  assert.equal(B.networkCount('structure'), 20);
  assert.equal(B.networkCount('electronics'), 15);
  assert.ok(B.networkCount('energy_block') < energyInitial, '工业包采购必须消耗真实实例能量');
  const buys = W.marketHistory().filter((t) => t.leaderId === aiId && t.side === 'buy');
  assert.ok(buys.some((t) => t.itemId === 'metal' && t.qty === 50 && t.price === 2), '价格应为真实市场价');
  assert.deepEqual(plain(W.resources(aiId)), plain(B.networkInventory()));

  // 第 31 天：世界层用真实库存 payCost 启动工业项目（不是玩家路径）。
  w.dss.time.advance(1);
  assert.equal(W.leader(aiId).industry.active, true);
  assert.equal(B.networkCount('metal'), 0, '真实 metal 已支付给工业项目');
  assert.equal(B.networkCount('rare_metal'), 0);
  assert.equal(W.industryProgress(aiId).startedDay, 31);

  // 60 天后由世界层工业项目宣布真实 AI 工业胜利；此期间不靠抽象资源。
  w.dss.time.advance(60);
  const winState = W.winner();
  assert.ok(winState);
  assert.equal(winState.line, 'industry');
  assert.equal(winState.leaderId, aiId);
  assert.equal(W.industryProgress(aiId).doneDay, 90);
  assert.equal(W.leader(aiId).eliminated, false);
  assert.equal(w.logs.error.length, 0, '真实 AI 工业路径不应有错误日志');
});
