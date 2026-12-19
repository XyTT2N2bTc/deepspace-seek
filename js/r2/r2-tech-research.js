// @ts-check
// [模块职责] R2 研究系统（r2-tech）：全局一次研究一个节点；消耗研究数据与（可选的）电力、按全局时钟推进；
//   科技节点状态、解锁查询（建筑/配方/塔体/研究站等级/船体/模块/胜利项目）、玩家文化/领袖上下文、
//   研究数据库存读取/扣除、最终科技效果汇总、存档提供者 r2_tech、dss.build.place 的科技门禁包装。
// [公开接口]
//   玩家：setPlayer(leaderOrObject[, culture])、setCulture(culture)、getPlayer()、syncPlayerFromWorld()、tier(leaderId?)（可当数字比较）
//   世界：syncWorld()、victoryTechNodes()（向 R2.world.setVictoryTechNodes 同步工业/探索项目节点）
//   节点：getNodes([filter])、getNodeState(nodeId)、isUnlocked(nodeId)、canResearch(nodeId)、startResearch(nodeId)、
//         currentResearch()、researchProgress()、cancelResearch()、refresh()、researchDays(nodeId)
//   研究数据选择：getSelectedResearchDataLevel()、setResearchDataLevel(level)、maxResearchDataLevel()、isResearchDataLevelUnlocked(level)
//   库存：countItem(itemId)、getItemCount(itemId)（别名）、researchDataStock()、inventorySource()、setInventoryAdapter(adapter)
//   解锁：isBuildingUnlocked(type)、isRecipeUnlocked(recipeId)、isHullUnlocked(hullId)、isModuleUnlocked(moduleId)、
//         isItemUnlocked(itemId)、isProjectUnlocked(projectId)、unlockedRecipeKeys()、buildingUnlockNodes(type)、
//         researchStationLevel()、assemblerLevel()、refineryLevel()、energyLevel()、getTowerTier(type)、towerTierUnlocked(...)、
//         getEffects()、effect(name, fallback)
//   电力：setPowerAdapter({available, spend, refund})；优先使用 base 的 R2.base.powerAvailable/powerSpend/powerRefund
//   门禁：setPlacementGate(on)、isPlacementGateEnabled()
//   存档：saveState()、loadState(data)（dss.save.register('r2_tech', …)）；事件 r2_research_start/research_done/research_cancel/
//         r2_research_data_selected
// [约定]
//   - 对外 culture 值：'shared' | 'cn' | 'us'；内部用 east/west。setPlayer/setCulture 同时接受 east/west/cn/us/东陆/西环。
//   - research_data_1..5 的物品与配方由 base 注册，本文件不登记；库存优先用可用的 base 共享库存接口，
//     否则扫描所有建筑容器（核心、仓库等）兜底。
//   - 节点研究时间：设计秒数 ÷ cfg.secondsPerDay（30 秒 = 1 游戏日），向上取整至少 1 天；DeepSeek 最终科技 -20%。
//   - 电力：base 接口 > 注入的 adapter > 无（不拦截，warnOnce 一次）；开始时扣一次，取消时退回，完成不再扣。
// [依赖] js/r2/r2-tech-data.js（必须先加载）；R1 的 dss.time/build/item/recipe/save/on；R2.base 全部在运行时探测，缺失不抛错。

(function () {
  'use strict';
  var root = globalThis;
  root.R2 = root.R2 || {};
  var T = root.R2.tech = root.R2.tech || {};
  var dss = root.dss || {};

  if (!T.nodeDefs || !T.nodeOrder) {
    console.error('[r2.tech] 缺少科技数据模块 js/r2/r2-tech-data.js，研究模块不加载');
    return;
  }

  T.cfg = T.cfg || {};
  T.cfg.secondsPerDay = 30;

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }
  function warnOnce(key, msg) {
    if (dss && typeof dss.warnOnce === 'function') {
      dss.warnOnce(key, msg);
    } else {
      console.warn(msg);
    }
  }
  function cloneJson(v) {
    if (v === undefined) {
      return undefined;
    }
    try {
      return JSON.parse(JSON.stringify(v));
    } catch (err) {
      return null;
    }
  }

  // ———————————————————————————— 状态与默认值 ————————————————————————————

  /** 新开局/读档缺省的研究状态：T1 四个节点已掌握。 */
  function freshState() {
    var completed = {};
    for (var i = 0; i < T.T1_NODES.length; i += 1) {
      completed[T.T1_NODES[i]] = true;
    }
    return {
      version: 1,
      culture: null,
      leaderId: null,
      completed: completed,
      current: null,
      selectedDataLevel: 1,
      ships: [],
    };
  }

  T.state = freshState();

  // ———————————————————————————— 玩家文化与领袖 ————————————————————————————

  /** 接受 east/west/cn/us/东陆/西环，返回内部 east/west；其他返回 null。 */
  function cultureKey(value) {
    if (value === 'east' || value === 'cn' || value === '东陆' || value === 'east_commonwealth') {
      return 'east';
    }
    if (value === 'west' || value === 'us' || value === '西环' || value === 'western_ring') {
      return 'west';
    }
    return null;
  }

  /** 内部 east/west → 对外 cn/us；shared 原样。 */
  function cultureOut(value) {
    if (value === 'east') {
      return 'cn';
    }
    if (value === 'west') {
      return 'us';
    }
    return value;
  }

  /** 领袖名（大小写、前缀、连字符都容忍）→ 规范 ID；未知返回 null。 */
  function leaderKey(value) {
    if (typeof value !== 'string') {
      return null;
    }
    var v = value.toLowerCase().replace(/[^a-z0-9]/g, '');
    var ids = ['deepseek', 'qwen', 'kimi', 'glm', 'gpt', 'claude', 'gemini', 'grok'];
    for (var i = 0; i < ids.length; i += 1) {
      if (v === ids[i]) {
        return ids[i];
      }
    }
    for (var j = 0; j < ids.length; j += 1) {
      if (v.indexOf(ids[j]) >= 0) {
        return ids[j];
      }
    }
    return null;
  }

  function cultureOfLeader(leaderId) {
    return leaderId && hasOwn(T.leaderCultures, leaderId) ? T.leaderCultures[leaderId] : null;
  }

  /** 尝试从 R2.world 读玩家（各种常见形状都试；失败返回 null）。 */
  function detectPlayer() {
    var r2 = root.R2;
    var world = r2 && r2.world;
    if (!world) {
      return null;
    }
    var p = null;
    var names = ['getPlayer', 'currentPlayer', 'player', 'me', 'getMe', 'getLocalPlayer'];
    for (var i = 0; i < names.length; i += 1) {
      var v = world[names[i]];
      if (typeof v === 'function') {
        try {
          v = v.call(world);
        } catch (err) {
          v = null;
        }
      }
      if (v && typeof v === 'object') {
        p = v;
        break;
      }
    }
    if (!p) {
      return null;
    }
    var lid = leaderKey(p.leaderId || p.leader_id || p.leader || p.id || p.name || '');
    var c = cultureKey(p.culture || p.cultureKey || p.camp);
    if (!c && lid) {
      c = cultureOfLeader(lid);
    }
    if (!lid && !c) {
      return null;
    }
    return { leaderId: lid, culture: c };
  }

  /** 当前玩家上下文（显式设置优先；否则尝试 R2.world）。返回内部 culture。 */
  function playerContext() {
    var st = T.state;
    var leaderId = st.leaderId || null;
    var culture = st.culture || cultureOfLeader(leaderId);
    if (!leaderId && !culture) {
      var d = detectPlayer();
      if (d) {
        leaderId = d.leaderId || null;
        culture = d.culture || cultureOfLeader(leaderId);
      }
    }
    if (!culture && leaderId) {
      culture = cultureOfLeader(leaderId);
    }
    return { leaderId: leaderId, culture: culture || null };
  }

  /**
   * 设置当前玩家：setPlayer('deepseek')、setPlayer({ leaderId:'deepseek' })、setPlayer({ culture:'west' })。
   * @returns {{ok: true, player: {leaderId: string|null, culture: string|null}} | {ok: false, reason: string}}
   */
  T.setPlayer = function (input, cultureArg) {
    var leaderId = null;
    var culture = null;
    if (input && typeof input === 'object') {
      leaderId = leaderKey(input.leaderId || input.leader_id || input.leader || input.id || input.name || '');
      culture = cultureKey(input.culture || input.cultureKey || input.camp);
      if (!leaderId && !culture) {
        return { ok: false, reason: 'unknown_leader' };
      }
    } else if (typeof input === 'string') {
      leaderId = leaderKey(input);
      if (!leaderId) {
        culture = cultureKey(input);
      }
      if (!leaderId && !culture) {
        return { ok: false, reason: 'unknown_leader' };
      }
    } else if (input !== undefined && input !== null) {
      return { ok: false, reason: 'unknown_leader' };
    }
    if (cultureArg !== undefined) {
      var c1 = cultureKey(cultureArg);
      if (!c1) {
        return { ok: false, reason: 'unknown_culture' };
      }
      culture = c1;
    }
    if (leaderId) {
      var lc = cultureOfLeader(leaderId);
      if (culture && lc && culture !== lc) {
        return { ok: false, reason: 'culture_conflict', leaderId: leaderId };
      }
      T.state.leaderId = leaderId;
      T.state.culture = lc || culture || T.state.culture || null;
    } else if (culture) {
      T.state.culture = culture;
    }
    syncWorldVictoryNodes();
    return { ok: true, player: T.getPlayer() };
  };

  /** 只设置文化（不改领袖）；接受 east/west/cn/us。 */
  T.setCulture = function (culture) {
    var c = cultureKey(culture);
    if (!c) {
      return { ok: false, reason: 'unknown_culture' };
    }
    T.state.culture = c;
    return { ok: true, culture: cultureOut(c), player: T.getPlayer() };
  };

  /** 当前玩家：{ leaderId, culture('cn'|'us'|null) }。 */
  T.getPlayer = function () {
    var p = playerContext();
    return {
      leaderId: p.leaderId,
      culture: p.culture ? cultureOut(p.culture) : null,
    };
  };

  /** 从 R2.world 同步玩家（如果 tech 还没设置）；返回当前玩家。 */
  T.syncPlayerFromWorld = function () {
    var d = detectPlayer();
    if (d) {
      if (!T.state.leaderId && d.leaderId) {
        T.state.leaderId = d.leaderId;
      }
      if (!T.state.culture && d.culture) {
        T.state.culture = d.culture;
      }
    }
    return T.getPlayer();
  };

  // ———————————————————————————— 物品库存（研究数据/通用物品） ————————————————————————————

  function pickFn(obj, names) {
    if (!obj) {
      return null;
    }
    for (var i = 0; i < names.length; i += 1) {
      if (typeof obj[names[i]] === 'function') {
        return (function (fn) {
          return function () {
            return fn.apply(obj, arguments);
          };
        })(obj[names[i]]);
      }
    }
    return null;
  }

  /** 找 R2.base 的共享库存接口（若 base 提供）；找不到返回 null。 */
  function baseInventoryAdapter() {
    var r2 = root.R2;
    var base = r2 && r2.base;
    if (!base) {
      return null;
    }
    var objs = [base.inventory, base.sharedInventory, base.stock, base.sharedStorage, base.inventoryApi];
    for (var i = 0; i < objs.length; i += 1) {
      var o = objs[i];
      if (!o || typeof o !== 'object') {
        continue;
      }
      var count = pickFn(o, ['count', 'countItem', 'getCount', 'amount', 'have']);
      var take = pickFn(o, ['take', 'remove', 'spend', 'consume', 'use']);
      var add = pickFn(o, ['add', 'give', 'put', 'refund', 'deposit']);
      var space = pickFn(o, ['space', 'spaceOf', 'capacityFor', 'room']);
      if (count || take || add) {
        return { source: 'R2.base.' + (base.inventory === o ? 'inventory' : base.sharedInventory === o ? 'sharedInventory' : base.stock === o ? 'stock' : base.sharedStorage === o ? 'sharedStorage' : 'inventoryApi'), count: count, take: take, add: add, space: space };
      }
      if (Array.isArray(o.items)) {
        return {
          source: 'R2.base.' + (base.inventory === o ? 'inventory' : base.sharedInventory === o ? 'sharedInventory' : base.stock === o ? 'stock' : base.sharedStorage === o ? 'sharedStorage' : 'inventoryApi') + '(container)',
          count: function (id) {
            return dss.item.count(o, id);
          },
          take: function (id, n) {
            return dss.item.remove(o, id, n);
          },
          add: function (id, n) {
            return dss.item.add(o, id, n) === 0;
          },
          space: function (id) {
            return dss.item.space(o, id);
          },
        };
      }
    }
    var countF = pickFn(base, ['countItem', 'itemCount', 'inventoryCount', 'countResource', 'getItemCount']);
    var takeF = pickFn(base, ['takeItem', 'spendItem', 'removeItem', 'consumeItem', 'useItem']);
    var addF = pickFn(base, ['addItem', 'giveItem', 'refundItem', 'putItem']);
    if (countF || takeF || addF) {
      return { source: 'R2.base', count: countF, take: takeF, add: addF, space: null };
    }
    return null;
  }

  T.setInventoryAdapter = function (adapter) {
    if (adapter && typeof adapter === 'object' && (typeof adapter.count === 'function' || typeof adapter.take === 'function' || typeof adapter.add === 'function')) {
      T._inventoryAdapter = adapter;
      return true;
    }
    T._inventoryAdapter = null;
    return false;
  };

  function inventoryAdapter() {
    if (T._inventoryAdapter) {
      return T._inventoryAdapter;
    }
    return baseInventoryAdapter();
  }

  function buildingContainers() {
    var out = [];
    if (!dss.build || typeof dss.build.list !== 'function') {
      return out;
    }
    var list;
    try {
      list = dss.build.list();
    } catch (err) {
      return out;
    }
    for (var i = 0; i < list.length; i += 1) {
      var e = list[i];
      if (e && e.obj && e.obj.inv && Array.isArray(e.obj.inv.items)) {
        out.push(e.obj.inv);
      }
    }
    return out;
  }

  function countInContainers(itemId) {
    var invs = buildingContainers();
    var n = 0;
    for (var i = 0; i < invs.length; i += 1) {
      n += dss.item.count(invs[i], itemId);
    }
    return n;
  }

  function resultOk(r) {
    if (r === false) {
      return false;
    }
    if (r && typeof r === 'object' && r.ok === false) {
      return false;
    }
    return true;
  }

  /** R2.base 共享库存或所有建筑容器里的某物品数量。 */
  function countItemAnywhere(itemId) {
    if (typeof itemId !== 'string' || itemId === '') {
      return 0;
    }
    var a = inventoryAdapter();
    if (a && typeof a.count === 'function') {
      try {
        var v = a.count(itemId);
        if (typeof v === 'number' && Number.isFinite(v)) {
          return Math.max(0, Math.floor(v));
        }
      } catch (err) {
        warnOnce('r2_tech:inventory_count', '[r2.tech] base 共享库存 count 出错，改用建筑容器统计：' + itemId);
        console.error('[r2.tech] inventory count', err);
      }
    }
    return countInContainers(itemId);
  }

  /** 从库存扣除 n 个物品（全有或全无）；base 共享库存优先，否则从建筑容器扣。 */
  function takeItemAnywhere(itemId, n) {
    if (!(n > 0)) {
      return true;
    }
    var a = inventoryAdapter();
    if (a && typeof a.take === 'function') {
      try {
        return resultOk(a.take(itemId, n));
      } catch (err) {
        warnOnce('r2_tech:inventory_take', '[r2.tech] base 共享库存 take 出错，改用建筑容器扣除：' + itemId);
        console.error('[r2.tech] inventory take', err);
      }
    }
    if (countInContainers(itemId) < n) {
      return false;
    }
    var invs = buildingContainers();
    var left = n;
    for (var i = 0; i < invs.length && left > 0; i += 1) {
      var has = dss.item.count(invs[i], itemId);
      if (has > 0) {
        var cut = Math.min(has, left);
        if (!dss.item.remove(invs[i], itemId, cut)) {
          return false;
        }
        left -= cut;
      }
    }
    return left === 0;
  }

  /** 退回 n 个物品：base 共享库存优先，否则放进任意有空间的建筑容器；返回 {ok, left}。 */
  function addItemAnywhere(itemId, n) {
    if (!(n > 0)) {
      return { ok: true, left: 0 };
    }
    var a = inventoryAdapter();
    if (a && typeof a.add === 'function') {
      try {
        if (resultOk(a.add(itemId, n))) {
          return { ok: true, left: 0 };
        }
        return { ok: false, left: n };
      } catch (err) {
        warnOnce('r2_tech:inventory_add', '[r2.tech] base 共享库存 add 出错，改用建筑容器退回：' + itemId);
        console.error('[r2.tech] inventory add', err);
      }
    }
    var invs = buildingContainers();
    var left = n;
    for (var i = 0; i < invs.length && left > 0; i += 1) {
      left = dss.item.add(invs[i], itemId, left);
    }
    return { ok: left === 0, left: left };
  }

  /** 还能放进多少某物品（base 没给容量信息且支持 add 时按无限处理）。 */
  function spaceForItem(itemId) {
    var a = inventoryAdapter();
    if (a && typeof a.space === 'function') {
      try {
        var v = a.space(itemId);
        if (typeof v === 'number' && Number.isFinite(v)) {
          return Math.max(0, Math.floor(v));
        }
      } catch (err) {
        console.error('[r2.tech] inventory space', err);
      }
    }
    if (a && typeof a.add === 'function' && typeof a.space !== 'function') {
      return Infinity;
    }
    var invs = buildingContainers();
    var n = 0;
    for (var i = 0; i < invs.length; i += 1) {
      n += dss.item.space(invs[i], itemId);
    }
    return n;
  }

  /** 当前库存来源描述：base 共享库存 / 注入的 adapter / R1 建筑容器。 */
  T.inventorySource = function () {
    var a = inventoryAdapter();
    if (a) {
      return a.source || 'adapter';
    }
    return 'r1_containers';
  };

  /** 某物品当前可用的总数（base 共享库存优先，否则所有建筑容器/核心/仓库的总和）。 */
  T.countItem = function (itemId) {
    return countItemAnywhere(itemId);
  };
  T.getItemCount = function (itemId) {
    return countItemAnywhere(itemId);
  };

  /** 研究数据 I–V 的库存快照：{ research_data_1: n, … research_data_5: n }。 */
  T.researchDataStock = function () {
    var out = {};
    for (var level = 1; level <= 5; level += 1) {
      out['research_data_' + level] = countItemAnywhere('research_data_' + level);
    }
    return out;
  };

  // ———————————————————————————— 电力适配 ————————————————————————————

  function basePowerAdapter() {
    var r2 = root.R2;
    var base = r2 && r2.base;
    if (!base) {
      return null;
    }
    var spendF = pickFn(base, ['powerSpend']);
    var availF = pickFn(base, ['powerAvailable']);
    var refundF = pickFn(base, ['powerRefund']);
    if (!availF && typeof base.powerAvailable === 'number') {
      availF = function (amount) {
        return base.powerAvailable >= amount;
      };
    } else if (!availF && typeof base.powerAvailable === 'boolean') {
      availF = function () {
        return base.powerAvailable;
      };
    }
    if (spendF || availF || refundF) {
      return { mode: 'base', available: availF, spend: spendF, refund: refundF };
    }
    var p = base.power;
    if (p && typeof p === 'object') {
      var a2 = pickFn(p, ['available', 'canSpend', 'check', 'has']);
      var s2 = pickFn(p, ['spend', 'consume', 'use', 'take']);
      var r2f = pickFn(p, ['refund', 'add', 'restore', 'give']);
      if (a2 || s2 || r2f) {
        return { mode: 'base.power', available: a2, spend: s2, refund: r2f };
      }
    }
    return null;
  }

  function injectedPowerAdapter() {
    var a = T._powerAdapter;
    if (!a || typeof a !== 'object') {
      return null;
    }
    var avail = typeof a.available === 'function' ? function (n) { return a.available(n); } : null;
    var spend = typeof a.spend === 'function' ? function (n, p) { return a.spend(n, p); } : null;
    var refund = typeof a.refund === 'function' ? function (n, p) { return a.refund(n, p); } : (typeof a.give === 'function' ? function (n, p) { return a.give(n, p); } : null);
    if (!avail && !spend && !refund) {
      return null;
    }
    return { mode: 'adapter', available: avail, spend: spend, refund: refund };
  }

  /** 电力适配优先顺序：base.powerAvailable/powerSpend/powerRefund → 注入的 adapter → base.power 对象。 */
  function powerAdapter() {
    var b = basePowerAdapter();
    if (b) {
      return b;
    }
    var a = injectedPowerAdapter();
    if (a) {
      return a;
    }
    return null;
  }

  /** 注入电力适配器；传 null 清除。adapter: { available?(amount), spend?(amount, purpose), refund?(amount, purpose) }。 */
  T.setPowerAdapter = function (adapter) {
    T._powerAdapter = adapter && typeof adapter === 'object' ? adapter : null;
    return !!T._powerAdapter;
  };

  /** 当前电力来源：'base' | 'base.power' | 'adapter' | 'none'。 */
  T.powerSource = function () {
    var a = powerAdapter();
    return a ? a.mode : 'none';
  };

  function boolAvailable(v, amount) {
    if (typeof v === 'boolean') {
      return v;
    }
    if (typeof v === 'number') {
      return v >= amount;
    }
    if (v && typeof v === 'object') {
      if (typeof v.available === 'number') {
        return v.available >= amount;
      }
      if (typeof v.ok === 'boolean') {
        return v.ok;
      }
    }
    return !!v;
  }

  function spendPower(adapter, amount, purpose) {
    if (!(amount > 0)) {
      return { ok: true, spent: 0, metered: false, mode: adapter ? adapter.mode : 'none' };
    }
    if (!adapter) {
      warnOnce('r2_tech:power_unmetered', '[r2.tech] 没有可用的电力接口（R2.base.powerSpend 或 setPowerAdapter），研究电力 ' + amount + ' 未扣除');
      return { ok: true, spent: 0, metered: false, mode: 'none' };
    }
    if (typeof adapter.spend !== 'function') {
      warnOnce('r2_tech:power_nospend', '[r2.tech] 电力适配器只有查询接口，无法扣费；研究电力 ' + amount + ' 未扣除');
      return { ok: true, spent: 0, metered: false, mode: adapter.mode };
    }
    try {
      if (!resultOk(adapter.spend(amount, purpose))) {
        return { ok: false, spent: 0, metered: true, mode: adapter.mode };
      }
      return { ok: true, spent: amount, metered: true, mode: adapter.mode };
    } catch (err) {
      console.error('[r2.tech] 电力扣费出错', err);
      return { ok: false, spent: 0, metered: true, mode: adapter.mode };
    }
  }

  function refundPower(adapter, amount, purpose) {
    if (!(amount > 0)) {
      return { ok: true, refunded: 0 };
    }
    if (!adapter || typeof adapter.refund !== 'function') {
      return { ok: false, refunded: 0 };
    }
    try {
      if (!resultOk(adapter.refund(amount, purpose))) {
        return { ok: false, refunded: 0 };
      }
      return { ok: true, refunded: amount };
    } catch (err) {
      console.error('[r2.tech] 电力退款出错', err);
      return { ok: false, refunded: 0 };
    }
  }

  function checkPowerPreview(adapter, amount) {
    if (!(amount > 0)) {
      return { ok: true, mode: adapter ? adapter.mode : 'none' };
    }
    if (!adapter) {
      warnOnce('r2_tech:power_unmetered', '[r2.tech] 没有可用的电力接口（R2.base.powerSpend 或 setPowerAdapter），研究电力 ' + amount + ' 未扣除');
      return { ok: true, mode: 'none' };
    }
    if (typeof adapter.available === 'function') {
      try {
        if (!boolAvailable(adapter.available(amount), amount)) {
          return { ok: false, reason: 'missing_power', mode: adapter.mode };
        }
      } catch (err) {
        console.error('[r2.tech] 电力查询出错', err);
        return { ok: false, reason: 'missing_power', mode: adapter.mode };
      }
    }
    return { ok: true, mode: adapter.mode };
  }

  // ———————————————————————————— 节点解锁、等级与效果 ————————————————————————————

  function completedIds() {
    var st = T.state;
    var out = [];
    for (var i = 0; i < T.nodeOrder.length; i += 1) {
      var id = T.nodeOrder[i];
      if (T.T1_NODES.indexOf(id) >= 0 || (st.completed && st.completed[id] === true)) {
        out.push(id);
      }
    }
    return out;
  }

  /** 节点是否已掌握（T1 恒为真）。 */
  T.isUnlocked = function (nodeId) {
    if (typeof nodeId !== 'string') {
      return false;
    }
    nodeId = T.canonicalNodeId ? T.canonicalNodeId(nodeId) : nodeId;
    if (T.T1_NODES.indexOf(nodeId) >= 0) {
      return true;
    }
    return !!(T.state.completed && T.state.completed[nodeId] === true);
  };

  /** 所有已完成节点 ID（按定义顺序）。 */
  T.getCompletedNodes = function () {
    return completedIds();
  };

  /** 玩家已完成的最高科技层级（T1..T5）；传了别的领袖 ID 且不是当前玩家时返回 0。 */
  function computeTier(leaderId) {
    if (leaderId !== undefined && leaderId !== null) {
      var lid = leaderKey(leaderId);
      if (lid) {
        var p = playerContext();
        if (p.leaderId && p.leaderId !== lid) {
          return 0;
        }
        if (!p.leaderId && p.culture && T.leaderCultures[lid] && T.leaderCultures[lid] !== p.culture) {
          return 0;
        }
      }
    }
    var ids = completedIds();
    var max = 0;
    for (var i = 0; i < ids.length; i += 1) {
      var node = T.nodeDefs[ids[i]];
      if (node && node.tier <= 5 && node.tier > max) {
        max = node.tier;
      }
    }
    return max;
  }

  /** 已到达的科技层级；既可调用 `R2.tech.tier()`，也可直接当数字比较（valueOf 返回当前层级）。 */
  function tierFn(leaderId) {
    return computeTier(leaderId);
  }
  tierFn.valueOf = function () {
    return computeTier();
  };
  tierFn.toString = function () {
    return String(computeTier());
  };
  T.tier = tierFn;
  T.getTier = tierFn;

  /** 把胜利项目节点 ID 同步给 R2.world（若它已加载并提供 setVictoryTechNodes）。 */
  T.victoryTechNodes = function () {
    return {
      cn: {
        industry: ['east_t5_planetary_industry'],
        exploration: ['east_t5_database_interface'],
      },
      us: {
        industry: ['west_t5_ultimate_engineering'],
        exploration: ['west_t5_cognitive_network'],
      },
    };
  };

  function syncWorldVictoryNodes() {
    var world = root.R2 && root.R2.world;
    if (!world || typeof world.setVictoryTechNodes !== 'function') {
      return false;
    }
    try {
      world.setVictoryTechNodes(T.victoryTechNodes());
      return true;
    } catch (err) {
      console.error('[r2.tech] R2.world.setVictoryTechNodes 出错', err);
      return false;
    }
  }
  T.syncWorld = syncWorldVictoryNodes;

  function maxUnlockLevel(field) {
    var ids = completedIds();
    var m = 0;
    for (var i = 0; i < ids.length; i += 1) {
      var u = T.nodeDefs[ids[i]].unlocks;
      if (u && typeof u[field] === 'number' && u[field] > m) {
        m = u[field];
      }
    }
    return m;
  }

  /** 研究站最高等级（T1 = 1）。 */
  T.researchStationLevel = function () {
    return maxUnlockLevel('researchStationLevel');
  };
  /** 装配厂最高等级（T1 = 1）。 */
  T.assemblerLevel = function () {
    return maxUnlockLevel('assemblerLevel');
  };
  /** 精炼炉最高等级（T1 = 1）。 */
  T.refineryLevel = function () {
    return maxUnlockLevel('refineryLevel');
  };
  /** 能源建筑等级（电池/打包/解包；T2 能源节点才到 1，最高 3）。 */
  T.energyLevel = function () {
    return maxUnlockLevel('energyLevel');
  };

  var ROMAN = { ii: 2, iii: 3, iv: 4, v: 5 };

  /** 解析 foo_2 / foo_ii 形式的升级类型；不认识返回 null。 */
  function parseTieredBuilding(type) {
    var m = /^(.*?)_(ii|iii|iv|v|2|3|4|5|1|i)$/.exec(type);
    if (!m) {
      return null;
    }
    var suffix = m[2];
    var level = suffix === 'i' || suffix === '1' ? 1 : (ROMAN[suffix] || Number(suffix));
    return { base: m[1], level: level };
  }

  function towerTierFor(towerType) {
    var ids = completedIds();
    var m = 0;
    for (var i = 0; i < ids.length; i += 1) {
      var u = T.nodeDefs[ids[i]].unlocks;
      if (!u) {
        continue;
      }
      if (u.towerTiers && hasOwn(u.towerTiers, towerType) && u.towerTiers[towerType] > m) {
        m = u.towerTiers[towerType];
      }
      if (u.towerTier > m) {
        m = u.towerTier;
      }
    }
    return m;
  }

  /** 某塔体当前最高等级（basic_turret / barrier_tower）；未知塔体按 0。 */
  T.getTowerTier = function (towerType) {
    return towerTierFor(towerType);
  };
  T.towerTier = function (towerType) {
    return towerTierFor(towerType);
  };

  /**
   * 塔体等级是否已解锁：towerTierUnlocked('basic_turret', 2)；或 towerTierUnlocked(2) 同时查两种塔；
   * 只传塔体名时返回当前最高等级（数字）。
   */
  T.towerTierUnlocked = function (towerType, tier) {
    if (typeof towerType === 'number') {
      var want = towerType;
      return towerTierFor('basic_turret') >= want && towerTierFor('barrier_tower') >= want;
    }
    if (tier === undefined) {
      return towerTierFor(towerType);
    }
    return towerTierFor(towerType) >= tier;
  };

  function semanticBuildingUnlocked(type) {
    var parsed = parseTieredBuilding(type);
    if (!parsed) {
      return null;
    }
    var base = parsed.base;
    var lv = parsed.level;
    if (base === 'research_station') {
      return T.researchStationLevel() >= lv;
    }
    if (base === 'assembler') {
      return T.assemblerLevel() >= lv;
    }
    if (base === 'refinery') {
      return T.refineryLevel() >= lv;
    }
    if (base === 'battery_bank' || base === 'power_packer' || base === 'power_unpacker') {
      return T.energyLevel() >= lv;
    }
    if (base === 'basic_turret' || base === 'barrier_tower') {
      return towerTierFor(base) >= lv;
    }
    return null;
  }

  /** 返回解锁某建筑类型的节点 ID 列表（直接引用；语义等级解锁的节点也会被列出）。 */
  T.buildingUnlockNodes = function (type) {
    var out = [];
    for (var i = 0; i < T.nodeOrder.length; i += 1) {
      var node = T.nodeDefs[T.nodeOrder[i]];
      var u = node.unlocks;
      if (u && u.buildings && u.buildings.indexOf(type) >= 0 && out.indexOf(node.id) < 0) {
        out.push(node.id);
      }
    }
    return out;
  };

  /**
   * 建筑类型是否已被科技解锁。只对 tech 数据明确引用/可语义识别的升级类型门禁；
   * 数据里没出现过的类型（如 base 新增且未登记的）默认放行。
   */
  T.isBuildingUnlocked = function (type) {
    if (typeof type !== 'string' || type === '') {
      return false;
    }
    if (type === 'building_template') {
      return true;
    }
    var ids = completedIds();
    var referenced = false;
    for (var i = 0; i < T.nodeOrder.length; i += 1) {
      var node = T.nodeDefs[T.nodeOrder[i]];
      var u = node.unlocks;
      if (u && u.buildings && u.buildings.indexOf(type) >= 0) {
        referenced = true;
        if (ids.indexOf(node.id) >= 0) {
          return true;
        }
      }
    }
    var semantic = semanticBuildingUnlocked(type);
    if (semantic !== null) {
      return semantic;
    }
    return !referenced;
  };
  T.buildingUnlocked = T.isBuildingUnlocked;

  function recipeVariants(recipeId) {
    var set = [recipeId];
    var cur = recipeId;
    var prefixes = ['recipe_', 'make_', 'assembler_', 'factory_'];
    var suffixes = ['_recipe', '_make', '_assembly', '_craft'];
    var changed = true;
    while (changed) {
      changed = false;
      for (var i = 0; i < prefixes.length; i += 1) {
        if (cur.indexOf(prefixes[i]) === 0) {
          cur = cur.slice(prefixes[i].length);
          if (set.indexOf(cur) < 0) {
            set.push(cur);
          }
          changed = true;
        }
      }
      for (var j = 0; j < suffixes.length; j += 1) {
        if (cur.length > suffixes[j].length && cur.slice(-suffixes[j].length) === suffixes[j]) {
          cur = cur.slice(0, -suffixes[j].length);
          if (set.indexOf(cur) < 0) {
            set.push(cur);
          }
          changed = true;
        }
      }
    }
    return set;
  }

  function recipeTokenSets() {
    var unlocked = {};
    var all = {};
    var ids = completedIds();
    for (var i = 0; i < T.nodeOrder.length; i += 1) {
      var node = T.nodeDefs[T.nodeOrder[i]];
      var list = node.unlocks && node.unlocks.recipes ? node.unlocks.recipes : [];
      for (var j = 0; j < list.length; j += 1) {
        all[list[j]] = true;
        if (ids.indexOf(node.id) >= 0) {
          unlocked[list[j]] = true;
        }
      }
    }
    return { unlocked: unlocked, all: all };
  }

  /**
   * 配方是否已解锁。支持：
   *   自身船体/模块配方（make_<物品 ID>）、节点 unlocks.recipes 里的语义键（research_data_2、electronics、hive_core…）、
   *   以及 R1 配方 ID 等于建筑 ID 的情形（按建筑解锁查询）。
   */
  T.isRecipeUnlocked = function (recipeId) {
    if (typeof recipeId !== 'string' || recipeId === '') {
      return false;
    }
    if (hasOwn(T.hullDefs, recipeId)) {
      return T.isHullUnlocked(recipeId);
    }
    if (hasOwn(T.moduleDefs, recipeId)) {
      return T.isModuleUnlocked(recipeId);
    }
    if (hasOwn(T.itemRecipe, recipeId)) {
      return T.isItemUnlocked(recipeId);
    }
    var ownerItem = null;
    for (var itemId in T.itemRecipe) {
      if (hasOwn(T.itemRecipe, itemId) && T.itemRecipe[itemId] === recipeId) {
        ownerItem = itemId;
        break;
      }
    }
    if (ownerItem) {
      return T.isItemUnlocked(ownerItem);
    }
    var sets = recipeTokenSets();
    var variants = recipeVariants(recipeId);
    for (var i = 0; i < variants.length; i += 1) {
      if (sets.unlocked[variants[i]]) {
        return true;
      }
    }
    for (var j = 0; j < variants.length; j += 1) {
      if (sets.all[variants[j]]) {
        return false;
      }
    }
    if (dss.build && typeof dss.build.known === 'function' && dss.build.known(recipeId)) {
      return T.isBuildingUnlocked(recipeId);
    }
    return true;
  };
  T.recipeUnlocked = T.isRecipeUnlocked;

  /** 当前已解锁的配方语义键/配方 ID（供 base/UI 展示；不含未解锁的）。 */
  T.unlockedRecipeKeys = function () {
    var out = [];
    var sets = recipeTokenSets();
    for (var k in sets.unlocked) {
      if (hasOwn(sets.unlocked, k)) {
        out.push(k);
      }
    }
    for (var itemId in T.itemRecipe) {
      if (hasOwn(T.itemRecipe, itemId) && T.isItemUnlocked(itemId)) {
        var rid = T.itemRecipe[itemId];
        if (out.indexOf(rid) < 0) {
          out.push(rid);
        }
      }
    }
    return out;
  };

  function itemUnlockNodes(id, field) {
    var out = [];
    for (var i = 0; i < T.nodeOrder.length; i += 1) {
      var node = T.nodeDefs[T.nodeOrder[i]];
      var list = node.unlocks && node.unlocks[field] ? node.unlocks[field] : [];
      if (list.indexOf(id) >= 0) {
        out.push(node.id);
      }
    }
    return out;
  }
  T.hullUnlockNodes = function (hullId) {
    return itemUnlockNodes(hullId, 'hulls');
  };
  T.moduleUnlockNodes = function (moduleId) {
    return itemUnlockNodes(moduleId, 'modules');
  };

  /** 船体是否已解锁。 */
  T.isHullUnlocked = function (hullId) {
    if (typeof hullId !== 'string' || !hasOwn(T.hullDefs, hullId)) {
      return false;
    }
    var nodes = itemUnlockNodes(hullId, 'hulls');
    for (var i = 0; i < nodes.length; i += 1) {
      if (T.isUnlocked(nodes[i])) {
        return true;
      }
    }
    return false;
  };

  /** 模块是否已解锁。 */
  T.isModuleUnlocked = function (moduleId) {
    if (typeof moduleId !== 'string' || !hasOwn(T.moduleDefs, moduleId)) {
      return false;
    }
    var nodes = itemUnlockNodes(moduleId, 'modules');
    for (var i = 0; i < nodes.length; i += 1) {
      if (T.isUnlocked(nodes[i])) {
        return true;
      }
    }
    return false;
  };

  /** 物品是否已解锁：船体/模块查对应解锁；其他物品（base 物品）默认可用。 */
  T.isItemUnlocked = function (itemId) {
    if (hasOwn(T.hullDefs, itemId)) {
      return T.isHullUnlocked(itemId);
    }
    if (hasOwn(T.moduleDefs, itemId)) {
      return T.isModuleUnlocked(itemId);
    }
    return true;
  };

  /** 胜利项目（ring_megastructure / human_database_repair）是否已解锁。 */
  T.isProjectUnlocked = function (projectId) {
    var ids = completedIds();
    for (var i = 0; i < ids.length; i += 1) {
      var u = T.nodeDefs[ids[i]].unlocks;
      if (u && u.victoryProjects && u.victoryProjects.indexOf(projectId) >= 0) {
        return true;
      }
    }
    return false;
  };

  /** 当前玩家已解锁的特殊标记（如 star_killer_cannon）列表。 */
  T.unlockedSpecials = function () {
    var out = [];
    var ids = completedIds();
    for (var i = 0; i < ids.length; i += 1) {
      var u = T.nodeDefs[ids[i]].unlocks;
      if (u && u.special) {
        for (var j = 0; j < u.special.length; j += 1) {
          if (out.indexOf(u.special[j]) < 0) {
            out.push(u.special[j]);
          }
        }
      }
    }
    return out;
  };

  /** 汇总当前玩家已完成节点的 effects（专长/最终科技只算自己领袖的）。数值相加。 */
  T.getEffects = function () {
    var out = {};
    var p = playerContext();
    var ids = completedIds();
    for (var i = 0; i < ids.length; i += 1) {
      var node = T.nodeDefs[ids[i]];
      if (!node || !node.effects) {
        continue;
      }
      if (node.leaderId && leaderKey(p.leaderId) !== node.leaderId) {
        continue;
      }
      for (var k in node.effects) {
        if (hasOwn(node.effects, k)) {
          var v = Number(node.effects[k]);
          if (Number.isFinite(v)) {
            out[k] = (out[k] || 0) + v;
          }
        }
      }
    }
    return out;
  };

  /** 读单个效果数值，没有就用 fallback（缺省 0）。 */
  T.effect = function (name, fallback) {
    var eff = T.getEffects();
    return hasOwn(eff, name) ? eff[name] : (fallback === undefined ? 0 : fallback);
  };

  // ———————————————————————————— 研究数据选择 ————————————————————————————

  /** 某等级研究数据的物品 ID。 */
  T.researchDataItem = function (level) {
    return 'research_data_' + level;
  };

  /** 当前选定研究站生产的研究数据等级（1..5）；不会超过当前研究站等级。 */
  T.getSelectedResearchDataLevel = function () {
    var max = Math.max(1, T.researchStationLevel());
    var lv = T.state.selectedDataLevel;
    if (!Number.isInteger(lv) || lv < 1 || lv > max) {
      return Math.min(max, Math.max(1, Number.isInteger(lv) ? lv : 1));
    }
    return lv;
  };

  /** 选择研究站生产哪种研究数据（1..5）；等级未解锁返回 {ok:false, reason:'locked'}。 */
  T.setResearchDataLevel = function (level) {
    var n = Number(level);
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      return { ok: false, reason: 'invalid_level', level: level };
    }
    var max = Math.max(1, T.researchStationLevel());
    if (n > max) {
      return { ok: false, reason: 'locked', level: n, max: max };
    }
    T.state.selectedDataLevel = n;
    var item = 'research_data_' + n;
    if (dss.emit) {
      dss.emit('r2_research_data_selected', { level: n, item: item, culture: T.getPlayer().culture });
    }
    return { ok: true, level: n, item: item };
  };

  /** 当前研究站等级可生产的最高研究数据等级（1..5）。 */
  T.maxResearchDataLevel = function () {
    return Math.min(5, Math.max(1, T.researchStationLevel()));
  };

  /** 某等级研究数据是否已解锁（研究站等级够）。 */
  T.isResearchDataLevelUnlocked = function (level) {
    return Number.isInteger(level) && level >= 1 && level <= T.maxResearchDataLevel();
  };

  // ———————————————————————————— 研究时长/检查/开始/完成/取消 ————————————————————————————

  function researchDaysForNode(node) {
    if (!node || node.tier === 1 || !(node.seconds > 0)) {
      return 0;
    }
    var perDay = Number(T.cfg.secondsPerDay);
    if (!(perDay > 0)) {
      perDay = 30;
    }
    var reduction = Math.max(0, Math.min(0.95, Number(T.getEffects().research_time_reduction) || 0));
    return Math.max(1, Math.ceil((node.seconds / perDay) * (1 - reduction)));
  }

  /** 节点研究需要的游戏天数（已含 DeepSeek 最终科技 -20% 效果）；T1 返回 0。 */
  T.researchDays = function (nodeId) {
    return researchDaysForNode(T.getNode(nodeId));
  };

  function nodeCostObject(node) {
    var cost = {};
    if (node && node.dataLevel > 0 && node.dataCount > 0) {
      cost['research_data_' + node.dataLevel] = node.dataCount;
    }
    return cost;
  }

  /** 判断某节点能否开始研究（不含“全局已有研究”这项时用 ignoreBusy）。 */
  function evaluateNode(nodeId, ignoreBusy) {
    var node = T.getNode(nodeId);
    if (!node) {
      return { ok: false, reason: 'unknown_node', nodeId: nodeId };
    }
    if (T.isUnlocked(nodeId)) {
      return { ok: false, reason: 'already_unlocked', nodeId: nodeId };
    }
    if (!ignoreBusy && T.state.current) {
      return { ok: false, reason: 'busy', nodeId: nodeId, current: T.state.current.nodeId };
    }
    var p = playerContext();
    if (node.culture && node.culture !== 'shared') {
      var pc = cultureKey(p.culture);
      if (pc !== node.culture) {
        return { ok: false, reason: 'wrong_culture', nodeId: nodeId, culture: cultureOut(node.culture) };
      }
    }
    if (node.leaderId && leaderKey(p.leaderId) !== node.leaderId) {
      return { ok: false, reason: 'wrong_leader', nodeId: nodeId, leaderId: node.leaderId };
    }
    var missingNodes = [];
    for (var i = 0; i < node.prereqNodes.length; i += 1) {
      if (!T.isUnlocked(node.prereqNodes[i])) {
        missingNodes.push(node.prereqNodes[i]);
      }
    }
    if (missingNodes.length > 0) {
      return { ok: false, reason: 'missing_prereq', nodeId: nodeId, missingNodes: missingNodes };
    }
    var missingBuildings = [];
    for (var j = 0; j < node.requiresBuildings.length; j += 1) {
      if (!hasBuiltBuilding(node.requiresBuildings[j])) {
        missingBuildings.push(node.requiresBuildings[j]);
      }
    }
    if (missingBuildings.length > 0) {
      return { ok: false, reason: 'missing_building', nodeId: nodeId, missingBuildings: missingBuildings };
    }
    var item = node.dataLevel > 0 ? 'research_data_' + node.dataLevel : null;
    var need = node.dataCount || 0;
    if (need > 0) {
      var have = countItemAnywhere(item);
      if (have < need) {
        return { ok: false, reason: 'missing_data', nodeId: nodeId, dataItem: item, need: need, have: have };
      }
    }
    var powerCost = node.power || 0;
    var pcheck = checkPowerPreview(powerAdapter(), powerCost);
    if (!pcheck.ok) {
      return { ok: false, reason: 'missing_power', nodeId: nodeId, powerCost: powerCost, powerSource: pcheck.mode };
    }
    return {
      ok: true,
      nodeId: nodeId,
      days: researchDaysForNode(node),
      dataItem: item,
      dataCount: need,
      powerCost: powerCost,
      powerSource: pcheck.mode,
      cost: nodeCostObject(node),
    };
  }

  function hasBuiltBuilding(type) {
    if (!dss.build || typeof dss.build.list !== 'function' || typeof dss.build.isBuilt !== 'function') {
      return false;
    }
    var list;
    try {
      list = dss.build.list({ type: type });
    } catch (err) {
      return false;
    }
    for (var i = 0; i < list.length; i += 1) {
      if (dss.build.isBuilt(list[i])) {
        return true;
      }
    }
    return false;
  }

  /** 某节点现在能否开始研究；返回 {ok:true, …} 或 {ok:false, reason, …}。 */
  T.canResearch = function (nodeId) {
    nodeId = T.canonicalNodeId ? T.canonicalNodeId(nodeId) : nodeId;
    return evaluateNode(nodeId, false);
  };

  /** 研究读条进度 0..1；当前没有研究返回 null。 */
  function progressForCurrent() {
    var cur = T.state.current;
    if (!cur) {
      return null;
    }
    var span = cur.endDay - cur.startDay;
    if (!(span > 0)) {
      return 1;
    }
    var day = dss.time && typeof dss.time.day === 'number' ? dss.time.day : cur.startDay;
    return Math.min(1, Math.max(0, (day - cur.startDay) / span));
  }

  /** 开始研究：扣电力、扣研究数据（全有或全无），排入全局唯一研究位。返回 {ok, reason?}。 */
  T.startResearch = function (nodeId) {
    nodeId = T.canonicalNodeId ? T.canonicalNodeId(nodeId) : nodeId;
    T.refresh();
    var check = evaluateNode(nodeId, false);
    if (!check.ok) {
      return check;
    }
    var node = T.getNode(nodeId);
    var adapter = powerAdapter();
    var powerCost = node.power || 0;
    var purpose = 'research:' + nodeId;
    var pre = checkPowerPreview(adapter, powerCost);
    if (!pre.ok) {
      return { ok: false, reason: 'missing_power', nodeId: nodeId, powerCost: powerCost, powerSource: pre.mode };
    }
    var spent = spendPower(adapter, powerCost, purpose);
    if (!spent.ok) {
      return { ok: false, reason: 'missing_power', nodeId: nodeId, powerCost: powerCost, powerSource: spent.mode };
    }
    var item = node.dataLevel > 0 ? 'research_data_' + node.dataLevel : null;
    var need = node.dataCount || 0;
    if (need > 0 && !takeItemAnywhere(item, need)) {
      if (spent.spent > 0) {
        refundPower(adapter, spent.spent, purpose);
      }
      return { ok: false, reason: 'missing_data', nodeId: nodeId, dataItem: item, need: need, have: countItemAnywhere(item) };
    }
    var startDay = dss.time && typeof dss.time.day === 'number' ? dss.time.day : 0;
    var days = researchDaysForNode(node);
    var endDay = startDay + days;
    T.state.current = {
      nodeId: nodeId,
      startDay: startDay,
      endDay: endDay,
      days: days,
      dataLevel: node.dataLevel || 0,
      dataCount: need,
      powerCost: powerCost,
      powerSpent: spent.spent,
      powerSource: spent.mode,
    };
    if (dss.emit) {
      dss.emit('r2_research_start', {
        nodeId: nodeId,
        name: node.name,
        startDay: startDay,
        endDay: endDay,
        days: days,
        dataItem: item,
        dataCount: need,
        powerCost: powerCost,
        powerSpent: spent.spent,
      });
    }
    return {
      ok: true,
      nodeId: nodeId,
      startDay: startDay,
      endDay: endDay,
      days: days,
      dataItem: item,
      dataCount: need,
      powerCost: powerCost,
      powerSpent: spent.spent,
      powerSource: spent.mode,
    };
  };

  /**
   * 完成到期研究（day/load/boot 事件与查询都会调用；幂等）。
   * @returns {string|null} 本次完成的节点 ID；没有到期的返回 null。
   */
  T.refresh = function () {
    var cur = T.state.current;
    if (!cur) {
      return null;
    }
    var today = dss.time && typeof dss.time.day === 'number' ? dss.time.day : 0;
    if (today < cur.endDay) {
      return null;
    }
    var node = T.getNode(cur.nodeId);
    T.state.current = null;
    if (!node) {
      return null;
    }
    T.state.completed[cur.nodeId] = true;
    var p = T.getPlayer();
    var payload = {
      nodeId: cur.nodeId,
      name: node.name,
      tier: node.tier,
      culture: cultureOut(node.culture),
      leaderId: node.leaderId || null,
      unlocks: node.unlocks,
      effects: node.effects,
    };
    if (dss.emit) {
      dss.emit('r2_research_done', payload);
    }
    var base = root.R2 && root.R2.base;
    if (base && typeof base.onTechResearched === 'function') {
      try {
        base.onTechResearched(cur.nodeId, node);
      } catch (err) {
        console.error('[r2.tech] R2.base.onTechResearched 出错', err);
      }
    }
    return cur.nodeId;
  };

  /** 当前研究信息；没有返回 null。已到期时会先完成。 */
  T.currentResearch = function () {
    T.refresh();
    var cur = T.state.current;
    if (!cur) {
      return null;
    }
    var node = T.getNode(cur.nodeId);
    if (!node) {
      return null;
    }
    var today = dss.time && typeof dss.time.day === 'number' ? dss.time.day : cur.startDay;
    return {
      nodeId: cur.nodeId,
      name: node.name,
      tier: node.tier,
      tierLabel: node.tierLabel,
      culture: cultureOut(node.culture),
      leaderId: node.leaderId || null,
      startDay: cur.startDay,
      endDay: cur.endDay,
      days: cur.days,
      progress: progressForCurrent(),
      remainingDays: Math.max(0, cur.endDay - today),
      dataLevel: cur.dataLevel,
      dataCount: cur.dataCount,
      dataItem: cur.dataLevel > 0 ? 'research_data_' + cur.dataLevel : null,
      powerCost: cur.powerCost,
      powerSpent: cur.powerSpent,
      powerSource: cur.powerSource || 'none',
    };
  };

  /** 当前研究进度 0..1；没有研究返回 null。 */
  T.researchProgress = function () {
    var info = T.currentResearch();
    return info ? info.progress : null;
  };

  /**
   * 取消当前研究：退回已扣的研究数据（放不下则拒绝并保持研究）与已扣电力（适配器支持退款时）。
   * @returns {{ok:true, nodeId:string, refundedData:{item:string, count:number}|null, powerRefunded:number}
   *          | {ok:false, reason:string}}
   */
  T.cancelResearch = function () {
    T.refresh();
    var cur = T.state.current;
    if (!cur) {
      return { ok: false, reason: 'no_research' };
    }
    var item = cur.dataLevel > 0 ? 'research_data_' + cur.dataLevel : null;
    var need = cur.dataCount || 0;
    if (need > 0) {
      var space = spaceForItem(item);
      if (space < need) {
        return { ok: false, reason: 'no_room', dataItem: item, need: need, space: space };
      }
      var added = addItemAnywhere(item, need);
      if (!added.ok) {
        return { ok: false, reason: 'no_room', dataItem: item, need: need, left: added.left };
      }
    }
    var refundedPower = 0;
    if (cur.powerSpent > 0) {
      var rp = refundPower(powerAdapter(), cur.powerSpent, 'research_cancel:' + cur.nodeId);
      refundedPower = rp.refunded;
    }
    T.state.current = null;
    if (dss.emit) {
      dss.emit('r2_research_cancel', {
        nodeId: cur.nodeId,
        refundedData: item && need > 0 ? { item: item, count: need } : null,
        powerRefunded: refundedPower,
      });
    }
    return {
      ok: true,
      nodeId: cur.nodeId,
      refundedData: item && need > 0 ? { item: item, count: need } : null,
      powerRefunded: refundedPower,
    };
  };

  /** 节点状态（含前置结构原因与环境判断）；未知节点返回 null。 */
  T.getNodeState = function (nodeId) {
    nodeId = T.canonicalNodeId ? T.canonicalNodeId(nodeId) : nodeId;
    T.refresh();
    var node = T.getNode(nodeId);
    if (!node) {
      return null;
    }
    var completed = T.isUnlocked(nodeId);
    var researching = !!(T.state.current && T.state.current.nodeId === nodeId);
    var ev = completed ? { ok: false, reason: 'already_unlocked' } : evaluateNode(nodeId, true);
    var reason = researching ? 'researching' : completed ? 'already_unlocked' : (T.state.current && ev.ok ? 'busy' : ev.reason);
    return {
      nodeId: nodeId,
      id: nodeId,
      name: node.name,
      tier: node.tier,
      tierLabel: node.tierLabel,
      culture: cultureOut(node.culture),
      leaderId: node.leaderId || null,
      category: node.category,
      column: node.column,
      unlocked: completed,
      researching: researching,
      available: !completed && ev.ok && !T.state.current,
      reason: reason,
      missingNodes: ev.missingNodes || [],
      missingBuildings: ev.missingBuildings || [],
      dataItem: ev.dataItem || (node.dataLevel > 0 ? 'research_data_' + node.dataLevel : null),
      dataCount: ev.dataCount !== undefined ? ev.dataCount : node.dataCount,
      dataHave: node.dataLevel > 0 ? countItemAnywhere('research_data_' + node.dataLevel) : 0,
      powerCost: node.power,
      days: researchDaysForNode(node),
      progress: researching ? progressForCurrent() : 0,
    };
  };

  /**
   * UI 用节点数组（T1 也列出并标记 unlocked）。字段：
   * { id, name, tier(1..5), tierLabel, culture('shared'|'cn'|'us'), leaderId, category, column,
   *   requires:[nodeId], requiresBuildings:[buildingId], cost:{itemId:n}, days, seconds, power,
   *   unlocked, researching, available, canResearch, reason, progress, unlocks, effects, desc, isFinal }
   * @param {{tier?: number, culture?: string, category?: string, leaderId?: string, completed?: boolean}} [filter]
   */
  T.getNodes = function (filter) {
    T.refresh();
    var f = filter || {};
    var fTier = f.tier === undefined ? null : Number(f.tier);
    var fCulture = f.culture === undefined ? null : cultureKey(f.culture);
    var fLeader = f.leaderId === undefined ? null : leaderKey(f.leaderId);
    var out = [];
    for (var i = 0; i < T.nodeOrder.length; i += 1) {
      var id = T.nodeOrder[i];
      var node = T.nodeDefs[id];
      if (fTier !== null && node.tier !== fTier) {
        continue;
      }
      if (fCulture !== null && node.culture !== fCulture) {
        continue;
      }
      if (f.category !== undefined && node.category !== f.category) {
        continue;
      }
      if (fLeader !== null && node.leaderId !== fLeader) {
        continue;
      }
      var completed = T.isUnlocked(id);
      if (f.completed !== undefined && completed !== !!f.completed) {
        continue;
      }
      var researching = !!(T.state.current && T.state.current.nodeId === id);
      var ev = completed ? { ok: false, reason: 'already_unlocked' } : evaluateNode(id, true);
      var reason = researching ? 'researching' : completed ? 'already_unlocked' : (T.state.current && ev.ok ? 'busy' : ev.reason);
      var cost = nodeCostObject(node);
      out.push({
        id: node.id,
        name: node.name,
        tier: node.tier,
        tierLabel: node.tierLabel,
        culture: cultureOut(node.culture),
        cultureKey: node.culture,
        leaderId: node.leaderId || null,
        category: node.category,
        column: node.column,
        requires: node.prereqNodes.slice(),
        requiresBuildings: node.requiresBuildings.slice(),
        cost: cost,
        days: researchDaysForNode(node),
        seconds: node.seconds,
        power: node.power,
        unlocked: completed,
        researching: researching,
        available: !completed && ev.ok && !T.state.current,
        canResearch: !completed && ev.ok,
        reason: reason,
        progress: researching ? progressForCurrent() : 0,
        dataLevel: node.dataLevel,
        dataCount: node.dataCount,
        unlocks: node.unlocks,
        effects: node.effects,
        desc: node.desc,
        isFinal: node.tierLabel === '最终',
      });
    }
    return out;
  };

  // ———————————————————————————— 存档 ————————————————————————————

  /** 生成 r2_tech 存档值（纯 JSON 可序列化）。 */
  T.saveState = function () {
    var st = T.state;
    var completed = {};
    for (var i = 0; i < T.T1_NODES.length; i += 1) {
      completed[T.T1_NODES[i]] = true;
    }
    for (var id in st.completed) {
      if (hasOwn(st.completed, id) && st.completed[id] === true && T.nodeDefs[id]) {
        completed[id] = true;
      }
    }
    return {
      version: 1,
      culture: st.culture || null,
      leaderId: st.leaderId || null,
      completed: completed,
      current: st.current ? cloneJson(st.current) : null,
      selectedDataLevel: st.selectedDataLevel || 1,
      ships: cloneJson(Array.isArray(st.ships) ? st.ships : []) || [],
    };
  };

  /** 装回 r2_tech 存档值；非法字段按缺省/丢弃处理（不抛错）。 */
  T.loadState = function (data) {
    if (data === undefined || data === null) {
      T.state = freshState();
      return;
    }
    if (typeof data !== 'object' || Array.isArray(data)) {
      console.error('[r2.tech] r2_tech 存档不是对象，按新开局处理');
      T.state = freshState();
      return;
    }
    var next = freshState();
    var lid = leaderKey(data.leaderId);
    if (lid) {
      next.leaderId = lid;
    }
    var ck = cultureKey(data.culture);
    if (ck) {
      next.culture = ck;
    }
    if (next.leaderId && cultureOfLeader(next.leaderId)) {
      next.culture = cultureOfLeader(next.leaderId) || next.culture;
    }
    var rawCompleted = data.completed && typeof data.completed === 'object' ? data.completed : null;
    if (rawCompleted) {
      for (var id in rawCompleted) {
        if (hasOwn(rawCompleted, id) && rawCompleted[id] === true && hasOwn(T.nodeDefs, id)) {
          next.completed[id] = true;
        }
      }
    }
    if (data.current && typeof data.current === 'object') {
      var cur = data.current;
      var curId = T.canonicalNodeId ? T.canonicalNodeId(cur.nodeId) : cur.nodeId;
      var node = T.getNode(curId);
      if (node && !T.T1_NODES.includes(curId) && !next.completed[curId]
        && Number.isInteger(cur.startDay) && Number.isInteger(cur.endDay) && cur.endDay > cur.startDay) {
        next.current = {
          nodeId: curId,
          startDay: cur.startDay,
          endDay: cur.endDay,
          days: cur.endDay - cur.startDay,
          dataLevel: Number.isInteger(cur.dataLevel) ? cur.dataLevel : node.dataLevel,
          dataCount: Number.isInteger(cur.dataCount) ? cur.dataCount : node.dataCount,
          powerCost: Number.isFinite(cur.powerCost) ? cur.powerCost : node.power,
          powerSpent: Number.isFinite(cur.powerSpent) ? cur.powerSpent : 0,
          powerSource: typeof cur.powerSource === 'string' ? cur.powerSource : 'none',
        };
      }
    }
    if (Number.isInteger(data.selectedDataLevel)) {
      next.selectedDataLevel = data.selectedDataLevel;
    }
    if (Array.isArray(data.ships)) {
      for (var s = 0; s < data.ships.length; s += 1) {
        var ship = data.ships[s];
        if (!ship || typeof ship !== 'object' || typeof ship.id !== 'string' || !hasOwn(T.hullDefs, ship.hullId) || !Array.isArray(ship.moduleIds)) {
          continue;
        }
        var copy = cloneJson(ship);
        if (copy && typeof T.shipStats === 'function') {
          var stats = T.shipStats(copy.hullId, copy.moduleIds);
          if (stats) {
            copy.stats = stats;
          }
        }
        next.ships.push(copy);
      }
    }
    T.state = next;
    var maxLevel = Math.max(1, T.researchStationLevel());
    if (!Number.isInteger(T.state.selectedDataLevel) || T.state.selectedDataLevel < 1) {
      T.state.selectedDataLevel = 1;
    } else if (T.state.selectedDataLevel > maxLevel) {
      T.state.selectedDataLevel = maxLevel;
    }
  };

  // ———————————————————————————— 研究数据库存读取的 UI 辅助 ————————————————————————————

  /** 当前研究数据库存快照，与 researchDataStock 相同的别名。 */
  T.getResearchDataStock = function () {
    return T.researchDataStock();
  };

  // ———————————————————————————— 科技门禁（包裹 dss.build.place） ————————————————————————————

  T._placementGate = true;

  /** 开关建筑放置的科技门禁；默认开。 */
  T.setPlacementGate = function (on) {
    T._placementGate = on !== false;
    return T._placementGate;
  };
  T.isPlacementGateEnabled = function () {
    return T._placementGate !== false;
  };

  function installPlacementGate() {
    if (!dss.build || typeof dss.build.place !== 'function' || dss.build._r2TechGateWrapped) {
      return;
    }
    var original = dss.build.place;
    dss.build.place = function (block, type, x, y, opts) {
      if (T._placementGate !== false && !(opts && opts.ignoreTech) && !T.isBuildingUnlocked(type)) {
        return {
          ok: false,
          reason: 'tech_locked',
          building: type,
          requiredNodes: T.buildingUnlockNodes(type),
        };
      }
      return original.apply(this, arguments);
    };
    dss.build._r2TechGateWrapped = true;
  }

  // ———————————————————————————— 载入期挂钩子与存档提供者 ————————————————————————————

  installPlacementGate();

  if (dss.boot && typeof dss.on === 'function') {
    dss.on('newgame', function () {
      var detected = detectPlayer();
      T.state = freshState();
      if (detected) {
        if (detected.leaderId) {
          T.state.leaderId = detected.leaderId;
        }
        if (detected.culture) {
          T.state.culture = detected.culture;
        }
      }
      syncWorldVictoryNodes();
    });
    dss.on('day', function () {
      T.refresh();
      syncWorldVictoryNodes();
    });
    dss.on('boot', function () {
      T.syncPlayerFromWorld();
      syncWorldVictoryNodes();
      T.refresh();
    });
    dss.on('load', function () {
      T.refresh();
    });
  }

  if (dss.save && typeof dss.save.register === 'function' && !T._saveRegistered) {
    dss.save.register('r2_tech', {
      save: function () {
        return T.saveState();
      },
      load: function (data) {
        T.loadState(data);
      },
    });
    T._saveRegistered = true;
  }

  syncWorldVictoryNodes();
  T.version = 1;
})();
