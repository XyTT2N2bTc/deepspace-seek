// [模块职责] R2 AI 同流程自动操作器（每个 AI iframe 内加载）：只通过 R1/R2 公开 API 驱动真实基地、科技、船坞，
//   从真实新局库存出发走到 T1-T5、研究数据 I-V、阵营中间品、通讯站、数据库终端、多艘舰船与最终科技。
//   - 不调用 R2.world（iframe 内没有世界层）；世界市场/地图/工业项目由世界层按真实库存与真实建筑读取后发起。
//   - 不 free 放置、不注入资源、不改内部状态、不直接改资源/科技/建筑；只做与玩家相同的点击（建造/升级/选配方/开工/收货/研究/组装/维护/开关自动）。
//   - 阶段完全由当前建筑/科技/库存/舰船推导，读档后可恢复；不自己推进时间（day 事件由 runtime 的 dss.time.advance 触发）。
// [公开接口] R2.aiBrain.tick()（逐日驱动；也自动挂 dss.on('day')）、R2.aiBrain.status()（真实状态/缺口/阻塞，供世界层市场与等待判断）、version
// [状态机] 建筑缺口 → 研究数据缺口 → 科技顺序 → 研究站升级 → 装配厂选配方 → 船坞组装 → 维护 → 打包机能量开关；全部幂等。
// [世界接口] status(): { day, inventory, buildings, ships, tech:{tier,nodes,projects}, needs:{rare_ore,rare_metal,energy_block,metal,structure,electronics,...}, blockers:[...] }
//   世界层用真实库存按真实市场价买入 rare_ore/rare_metal/energy_block 等并写入本实例真实 core；本操作器不凭空产 rare，只真实精炼 rare_ore。
// [依赖] R1 00-90（dss.build/drone/job/recipe/item/compute/time/task）、R2.base、R2.tech；载入期只做判定与挂钩子，不碰 DOM。
(function () {
  'use strict';
  if (typeof globalThis === 'undefined') {
    return;
  }
  var root = globalThis;
  var R2 = root.R2 = root.R2 || {};
  var dss = root.dss;
  if (!dss || !R2.base || !R2.tech) {
    if (typeof console !== 'undefined') {
      console.error('[R2.aiBrain] 缺少 R1/R2 base/tech，操作器不加载');
    }
    return;
  }
  var B = R2.base;
  var T = R2.tech;
  var BRAIN = R2.aiBrain = R2.aiBrain || {};
  if (BRAIN.__installed) {
    return;
  }

  var BLOCK = 'station_core';
  var VERSION = 1;
  // 与 R2.world.cfg.industryCost 对齐的 T5 工业项目真实预留（不读 world；如 cfg 改动，可在外层设 R2.aiBrain.industryCost 覆盖）
  var DEFAULT_INDUSTRY_COST = { metal: 150, rare_metal: 20, structure: 20, electronics: 15, energy_block: 15 };
  function industryCost() {
    var c = BRAIN && BRAIN.industryCost;
    if (c && typeof c === 'object') {
      return {
        metal: Math.max(0, num(c.metal)),
        rare_metal: Math.max(0, num(c.rare_metal)),
        structure: Math.max(0, num(c.structure)),
        electronics: Math.max(0, num(c.electronics)),
        energy_block: Math.max(0, num(c.energy_block)),
      };
    }
    return DEFAULT_INDUSTRY_COST;
  }
  var ENERGY_CAP = 150;          // 能量块库存上限：达到后手动停工打包机，低于下限再复工（防止超过 999 堆叠占格）
  var ENERGY_RESUME = 120;
  var ENERGY_MARKET_FLOOR = 8;   // 建好通讯站后给世界市场留的最低能量块，电子件/中间品开工不低于它
  var ORE_CAP = 300;
  var METAL_CAP = 700;           // 金属堆叠上限保护（<999）
  var MAX_PLACEMENTS_PER_TICK = 2;
  var MAX_MAINT_PER_TICK = 4;

  // ===================== 基础工具 =====================

  function num(v) {
    return typeof v === 'number' && isFinite(v) ? v : 0;
  }
  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }
  function addrOf(e) {
    return { block: e.block, x: e.x, y: e.y };
  }
  function typeOf(e) {
    return e && typeof e.type === 'string' ? e.type : '';
  }
  function itemAvail(st, id) {
    return num(st.inv[id]) + num(st.pending[id]);
  }
  function invCount(st, id) {
    return num(st.inv[id]);
  }
  function hasAll(inv, need) {
    var keys = Object.keys(need || {});
    for (var i = 0; i < keys.length; i += 1) {
      if (num(inv[keys[i]]) < num(need[keys[i]])) {
        return false;
      }
    }
    return true;
  }
  function subItems(inv, need) {
    var keys = Object.keys(need || {});
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i];
      var left = num(inv[k]) - num(need[k]);
      if (left > 0) {
        inv[k] = left;
      } else {
        delete inv[k];
      }
    }
  }
  function addItems(map, add) {
    var keys = Object.keys(add || {});
    for (var i = 0; i < keys.length; i += 1) {
      map[keys[i]] = num(map[keys[i]]) + num(add[keys[i]]);
    }
  }
  function copyMap(m) {
    var out = {};
    var keys = Object.keys(m || {});
    for (var i = 0; i < keys.length; i += 1) {
      out[keys[i]] = m[keys[i]];
    }
    return out;
  }
  function demandOf(obj) {
    try {
      return dss.item && typeof dss.item.demand === 'function' ? dss.item.demand(obj || {}) : copyMap(obj || {});
    } catch (err) {
      return copyMap(obj || {});
    }
  }

  function playerInfo() {
    var p = {};
    try {
      p = T.getPlayer ? T.getPlayer() : {};
    } catch (err) {
      p = {};
    }
    var leaderId = p.leaderId || '';
    var cultureRaw = p.culture || '';
    var culture = '';
    if (cultureRaw === 'cn' || cultureRaw === 'east' || cultureRaw === '东陆') {
      culture = 'east';
    } else if (cultureRaw === 'us' || cultureRaw === 'west' || cultureRaw === '西环') {
      culture = 'west';
    }
    var def = leaderId && T.leaders && T.leaders[leaderId] ? T.leaders[leaderId] : null;
    if (!culture && def) {
      culture = def.culture;
    }
    if (!culture) {
      culture = 'east';
    }
    return {
      leaderId: leaderId || (def ? def.id : ''),
      culture: culture,
      specialtyNode: def && def.specialtyNode ? def.specialtyNode : null,
      finalNode: def && def.finalNode ? def.finalNode : null,
    };
  }

  // ===================== 科技路径 =====================

  function pathNodes() {
    var p = playerInfo();
    var shared = ['t2_shipyard_hull', 't2_energy_storage', 't2_research_station_ii', 't2_basic_turrets'];
    var t3 = p.culture === 'east'
      ? ['east_t3_deep_scan', 'east_t3_mass_production', 'east_t3_efficient_energy', 'east_t3_drone_swarm']
      : ['west_t3_info_network', 'west_t3_modular_design', 'west_t3_precision_manufacturing', 'west_t3_precision_weapons_shields'];
    var t4 = p.culture === 'east'
      ? ['east_t4_deep_network', 'east_t4_scaled_energy', 'east_t4_smart_swarm', 'east_t4_swarm_carrier']
      : ['west_t4_deep_observation', 'west_t4_advanced_manufacturing', 'west_t4_adaptive_modules', 'west_t4_elite_ships'];
    // T5 先军用（解锁 T5 船体/模块）再探索/阵营/工业：保证 T5 多舰在工业胜利/探索胜利之前真实下水
    var t5 = p.culture === 'east'
      ? ['east_t5_swarm_flagship', 'east_t5_database_interface', 'east_t5_ultimate_mass_production', 'east_t5_planetary_industry']
      : ['west_t5_elite_flagship', 'west_t5_cognitive_network', 'west_t5_quantum_modules', 'west_t5_ultimate_engineering'];
    var out = shared.concat(t3);
    if (p.specialtyNode) {
      out.push(p.specialtyNode);
    }
    out = out.concat(t4).concat(t5);
    if (p.finalNode) {
      out.push(p.finalNode);
    }
    return out;
  }

  function industryNodeId() {
    return playerInfo().culture === 'east' ? 'east_t5_planetary_industry' : 'west_t5_ultimate_engineering';
  }
  function exploreNodeId() {
    return playerInfo().culture === 'east' ? 'east_t5_database_interface' : 'west_t5_cognitive_network';
  }
  function t3ExploreNodeId() {
    return playerInfo().culture === 'east' ? 'east_t3_deep_scan' : 'west_t3_info_network';
  }

  function nextResearchNode() {
    if (T.currentResearch && T.currentResearch()) {
      return null;
    }
    var path = pathNodes();
    for (var i = 0; i < path.length; i += 1) {
      var id = path[i];
      if (T.getNode && !T.getNode(id)) {
        continue;
      }
      if (!T.isUnlocked(id)) {
        // T5 工业项目节点排在 T5 舰船之后：先让真实 T5 多舰下水，再解锁工业胜利项目，避免世界层在 T5 舰船前就工业胜利
        if (id === industryNodeId()) {
          var t5Hull = playerInfo().culture === 'east' ? 'hull_t5_cn' : 'hull_t5_us';
          if (!hasHullBuilt(t5Hull)) {
            return null;
          }
          // 数据库终端先真实建成，再解锁工业项目节点，保证终端/探索链路在多舰之后、工业预留之前落地
          if (builtTypeCountOf('database_terminal') <= 0) {
            return null;
          }
        }
        return id;
      }
    }
    return null;
  }

  function isPrereqResearched(nodeId) {
    var node = T.getNode ? T.getNode(nodeId) : null;
    if (!node) {
      return false;
    }
    var pre = Array.isArray(node.prereqNodes) ? node.prereqNodes : [];
    for (var i = 0; i < pre.length; i += 1) {
      if (!T.isUnlocked(pre[i])) {
        return false;
      }
    }
    return true;
  }

  // ===================== 建筑/配方查询 =====================

  function stationLevelOfType(type) {
    if (typeof type !== 'string') {
      return 0;
    }
    if (type === 'research_station') {
      return 1;
    }
    var m = /^research_station_(\d)$/.exec(type);
    return m ? Number(m[1]) : 0;
  }

  function buildingCost(type) {
    try {
      return demandOf(dss.build.field(type, 'cost'));
    } catch (err) {
      return {};
    }
  }

  function buildingCargoNeed(type, cost) {
    try {
      return dss.drone.cargoNeed(type, cost || buildingCost(type));
    } catch (err) {
      return 0;
    }
  }
  function buildingWorkNeed(type) {
    try {
      return dss.drone.workNeed(type);
    } catch (err) {
      return 0;
    }
  }

  function recipeDef(key, type) {
    if (!key) {
      if (type && dss.recipe && typeof dss.recipe.of === 'function') {
        try {
          return dss.recipe.of(type) || null;
        } catch (err) {
          return null;
        }
      }
      return null;
    }
    var r = null;
    try {
      r = B.recipe ? B.recipe(key) : null;
    } catch (err) {
      r = null;
    }
    if (!r && dss.recipe && typeof dss.recipe.get === 'function') {
      try {
        r = dss.recipe.get(key) || null;
      } catch (err) {
        r = null;
      }
    }
    return r;
  }
  function recipeInputs(key, type) {
    var r = recipeDef(key, type);
    return r ? demandOf(r.in || {}) : {};
  }
  function recipeOutputs(key, type) {
    var r = recipeDef(key, type);
    return r ? demandOf(r.out || {}) : {};
  }
  function recipeUnlocked(key) {
    if (T.isRecipeUnlocked) {
      try {
        return !!T.isRecipeUnlocked(key);
      } catch (err) {
        return false;
      }
    }
    return true;
  }

  /** 研究数据 I/II 是通用配方键；III/IV/V 分东陆/西环。 */
  function researchDataRecipeKey(level) {
    if (level >= 3) {
      return 'research_data_' + level + (playerInfo().culture === 'east' ? '_east' : '_west');
    }
    return 'research_data_' + level;
  }

  function isBuildingUnlocked(type) {
    if (!dss.build.known(type)) {
      return false;
    }
    try {
      if (T.isBuildingUnlocked && !T.isBuildingUnlocked(type)) {
        return false;
      }
    } catch (err) {
      /* 保守：按 base 判断 */
    }
    try {
      if (B.prereqMet && !B.prereqMet(type)) {
        return false;
      }
    } catch (err) {
      /* 忽略 */
    }
    return true;
  }

  function findSpot(type) {
    var size;
    try {
      size = dss.grid.size(BLOCK);
    } catch (err) {
      return null;
    }
    var w = size.w;
    var h = size.h;
    for (var y = 0; y < h; y += 1) {
      for (var x = 0; x < w; x += 1) {
        try {
          var fit = dss.build.fit(BLOCK, type, x, y);
          if (fit && fit.ok) {
            return { x: x, y: y };
          }
        } catch (err) {
          /* 跳过越界/标签失败 */
        }
      }
    }
    return null;
  }

  // ===================== 状态快照 =====================

  function readState() {
    var inv = {};
    var core = null;
    try {
      var data = B.inventory(BLOCK);
      inv = data && data.items ? data.items : {};
      core = data && data.core ? data.core : null;
    } catch (err) {
      inv = {};
    }
    var list = [];
    try {
      list = dss.build.list({ block: BLOCK }) || [];
    } catch (err) {
      list = [];
    }
    var buildings = [];
    var pending = {};
    var typeCount = {};
    var builtTypeCount = {};
    for (var i = 0; i < list.length; i += 1) {
      var e = list[i];
      var built = false;
      try {
        built = dss.build.isBuilt(addrOf(e));
      } catch (err) {
        built = false;
      }
      var job = e && e.obj && e.obj.job ? e.obj.job : null;
      if (job && job.out) {
        addItems(pending, demandOf(job.out));
      }
      var type = typeOf(e);
      typeCount[type] = num(typeCount[type]) + 1;
      if (built) {
        builtTypeCount[type] = num(builtTypeCount[type]) + 1;
      }
      buildings.push({
        block: e.block,
        x: e.x,
        y: e.y,
        type: type,
        built: built,
        job: job,
        obj: e.obj || {},
      });
    }
    var tasks = [];
    try {
      tasks = dss.task.list(BLOCK) || [];
    } catch (err) {
      tasks = [];
    }
    var cargo = { total: 0, used: 0, free: 0 };
    var work = { total: 0, used: 0, free: 0 };
    try {
      cargo = dss.drone.cargo(BLOCK);
    } catch (err) { /* 忽略 */ }
    try {
      work = dss.drone.work(BLOCK);
    } catch (err) { /* 忽略 */ }
    var power = {
      gen: 0, demand: 0, stored: 0, batteryCap: 0, buffers: 0, unpowered: 0,
    };
    try {
      power = B.powerStatus(BLOCK) || power;
    } catch (err) { /* 忽略 */ }
    var compute = { capacity: 0, base: 0, available: 0, planned: 0, spent: 0 };
    try {
      compute = {
        capacity: dss.compute.capacity(),
        base: dss.compute.base(),
        available: dss.compute.available(),
        planned: dss.compute.planned(),
        spent: dss.compute.spent(),
      };
    } catch (err) { /* 忽略 */ }
    return {
      day: dss.time ? dss.time.day : 0,
      inv: inv,
      core: core,
      pending: pending,
      buildings: buildings,
      typeCount: typeCount,
      builtTypeCount: builtTypeCount,
      tasks: tasks,
      cargo: cargo,
      work: work,
      power: power,
      compute: compute,
    };
  }

  function findTaskAt(st, kind, addr) {
    for (var i = 0; i < st.tasks.length; i += 1) {
      var t = st.tasks[i];
      if (t.kind !== kind) {
        continue;
      }
      if (t.at && t.at[0] === addr.x && t.at[1] === addr.y) {
        return t;
      }
    }
    return null;
  }

  // ===================== 分析：科技/数据/船 =====================

  function stationInfo(st) {
    var bestLevel = 0;
    var bestAddr = null;
    var bestType = null;
    var bestBuilding = null;
    for (var i = 0; i < st.buildings.length; i += 1) {
      var b = st.buildings[i];
      if (!b.built) {
        continue;
      }
      var lv = stationLevelOfType(b.type);
      if (lv > bestLevel) {
        bestLevel = lv;
        bestAddr = addrOf(b);
        bestType = b.type;
        bestBuilding = b;
      }
    }
    var effective = bestLevel;
    var activeUpgrade = false;
    if (bestBuilding) {
      var task = findTaskAt(st, 'upgrade', bestAddr);
      if (task) {
        activeUpgrade = true;
        var upg = dss.build.field(bestType, 'upgrade');
        if (upg && typeof upg.to === 'string') {
          effective = Math.max(effective, stationLevelOfType(upg.to));
        }
      }
    }
    if (effective < 1) {
      effective = 1; // 还没建站时按计划的一级站算后续升级数据需求
    }
    return {
      builtLevel: bestLevel,
      level: bestLevel,
      effectiveLevel: effective,
      addr: bestAddr,
      type: bestType,
      building: bestBuilding,
      activeUpgrade: activeUpgrade,
    };
  }

  function computeDataNeed(path, currentId, station) {
    var need = [0, 0, 0, 0, 0, 0];
    for (var i = 0; i < path.length; i += 1) {
      var id = path[i];
      if (T.isUnlocked(id) || id === currentId) {
        continue;
      }
      var node = T.getNode ? T.getNode(id) : null;
      if (node && node.dataLevel > 0 && node.dataLevel <= 5 && node.dataCount > 0) {
        need[node.dataLevel] += node.dataCount;
      }
    }
    for (var L = station.effectiveLevel; L <= 4; L += 1) {
      need[L] += 2; // 研究站 L → L+1 的升级费用 research_data_L ×2
    }
    return need;
  }

  function designForHull(hullId) {
    var hull = T.getHull ? T.getHull(hullId) : null;
    if (!hull) {
      return { ok: false, reason: 'unknown_hull', hullId: hullId };
    }
    if (!T.isHullUnlocked(hullId)) {
      return { ok: false, reason: 'hull_locked', hullId: hullId };
    }
    var modules = [];
    var layout = hull.slotLayout || [];
    var allMods = T.listModules ? T.listModules() : [];
    for (var i = 0; i < layout.length; i += 1) {
      var slot = layout[i];
      var cands = [];
      for (var j = 0; j < allMods.length; j += 1) {
        var m = allMods[j];
        if (m.slot !== slot || m.ship === false || !T.isModuleUnlocked(m.id)) {
          continue;
        }
        cands.push(m);
      }
      if (cands.length === 0) {
        return { ok: false, reason: 'module_locked', hullId: hullId, slot: slot };
      }
      cands.sort(function (a, b) {
        // 功能槽优先货舱（多装数据库核心，利于探索胜利）；其余取最高已解锁等级，再取便宜
        if (slot === 'function') {
          var ac = a.id === 'module_cargo_bay' ? 1 : 0;
          var bc = b.id === 'module_cargo_bay' ? 1 : 0;
          if (ac !== bc) {
            return bc - ac;
          }
        }
        if (num(b.tier) !== num(a.tier)) {
          return num(b.tier) - num(a.tier);
        }
        var ca = 0;
        var cb = 0;
        var ka = Object.keys(a.cost || {});
        var kb = Object.keys(b.cost || {});
        for (var x = 0; x < ka.length; x += 1) ca += num(a.cost[ka[x]]);
        for (var y = 0; y < kb.length; y += 1) cb += num(b.cost[kb[y]]);
        return ca - cb;
      });
      modules.push(cands[0].id);
    }
    var design = { hullId: hullId, moduleIds: modules };
    var valid = T.validateDesign ? T.validateDesign(design) : { ok: true };
    if (!valid || !valid.ok) {
      return { ok: false, reason: valid && valid.reason ? valid.reason : 'invalid_design', hullId: hullId };
    }
    return { ok: true, hullId: hullId, moduleIds: modules, design: design };
  }

  function shipQueue() {
    var c = playerInfo().culture;
    return ['hull_t2_explorer', c === 'east' ? 'hull_t3_cn' : 'hull_t3_us', c === 'east' ? 'hull_t4_cn' : 'hull_t4_us', c === 'east' ? 'hull_t5_cn' : 'hull_t5_us'];
  }

  function builtShipsInfo() {
    var list = [];
    try {
      list = T.getShips ? T.getShips() : [];
    } catch (err) {
      list = [];
    }
    return list || [];
  }

  function hasHullBuilt(hullId) {
    var list = builtShipsInfo();
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].hullId === hullId) {
        return true;
      }
    }
    return false;
  }

  function activeAssemblies() {
    var list = [];
    try {
      list = T.listAssemblies ? T.listAssemblies() : [];
    } catch (err) {
      list = [];
    }
    return list || [];
  }

  function currentShipPlan() {
    var ships = builtShipsInfo();
    var asms = activeAssemblies();
    var queue = shipQueue();
    for (var i = 0; i < queue.length; i += 1) {
      var hullId = queue[i];
      var built = false;
      for (var j = 0; j < ships.length; j += 1) {
        if (ships[j] && ships[j].hullId === hullId) {
          built = true;
          break;
        }
      }
      if (built) {
        continue;
      }
      var assembling = false;
      for (var k = 0; k < asms.length; k += 1) {
        if (asms[k] && asms[k].hullId === hullId) {
          assembling = true;
          break;
        }
      }
      if (assembling) {
        return { status: 'assembling', hullId: hullId };
      }
      if (!T.isHullUnlocked(hullId)) {
        return { status: 'hull_locked', hullId: hullId };
      }
      var design = designForHull(hullId);
      if (!design.ok) {
        return { status: 'modules_locked', hullId: hullId, reason: design.reason, slot: design.slot };
      }
      return { status: 'parts', hullId: hullId, design: design.design, moduleIds: design.moduleIds };
    }
    return { status: 'all_built' };
  }

  // ===================== 分析：数量目标 =====================

  function computeNumbers(st, doneNodes, mode) {
    var cargoTarget;
    var workTarget;
    var droneFactoryTarget;
    var assemblerTarget;
    var energyUnlocked = T.isUnlocked('t2_energy_storage');
    var packerTarget;
    var energyStock = invCount(st, 'energy_block');
    var energyLow = energyStock < ENERGY_RESUME;
    var desiredSurplus;
    var catcherTarget;
    var catcherNow = num(st.typeCount.asteroid_catcher);
    var smelterTarget;
    var earlyMode = mode === 'rush';
    var growMode = mode === 'grow';
    if (earlyMode) {
      // T2 首船竞速阶段：只保留最小产能，别把首船资金压在后期扩张上
      cargoTarget = 8;
      workTarget = 24;
      droneFactoryTarget = 1;
      assemblerTarget = 1;
      packerTarget = energyUnlocked ? 1 : 0;
      desiredSurplus = 2000;
      catcherTarget = 1;
      smelterTarget = 1;
    } else if (growMode) {
      // 首船后先补到 8 台捕获器 / 3 座无人机工厂，再让研究站升级/通讯站等门槛推进
      cargoTarget = 32;
      workTarget = 32;
      droneFactoryTarget = 4;
      assemblerTarget = 2;
      packerTarget = energyUnlocked ? 2 : 0;
      desiredSurplus = 12000;
      catcherTarget = 8;
      smelterTarget = Math.max(1, Math.ceil((catcherNow + 4) / 8));
    } else {
      cargoTarget = Math.min(64, 12 + doneNodes * 2);
      workTarget = Math.min(64, 16 + doneNodes * 2);
      droneFactoryTarget = Math.min(8, 1 + Math.ceil(doneNodes / 3));
      assemblerTarget = doneNodes < 2 ? 1 : (doneNodes < 9 ? 2 : 3);
      packerTarget = energyUnlocked ? Math.min(4, 1 + Math.floor(doneNodes / 5)) : 0;
      desiredSurplus = 4000 + (energyLow ? 6000 * packerTarget : 0);
      var overhead = droneFactoryTarget + assemblerTarget * 3 + 9;
      var baseCatchers = Math.max(0, cargoTarget - overhead);
      catcherTarget = Math.max(2, Math.min(80, Math.floor(baseCatchers * 0.88)));
      smelterTarget = Math.max(1, Math.ceil((catcherNow + 4) / 8));
    }

    var solarEntries = num(st.typeCount.solar_panel);
    var builtSolar = num(st.builtTypeCount.solar_panel);
    var solarSites = Math.max(0, solarEntries - builtSolar);
    var neededGen = num(st.power.demand) + desiredSurplus;
    var projectedGen = num(st.power.gen) + solarSites * 1000;
    var solarTarget = solarEntries + Math.max(0, Math.ceil((neededGen - projectedGen) / 1000));
    if (solarTarget < 1) {
      solarTarget = 1;
    }

    var monthlyTokens = catcherTarget * 5000 + smelterTarget * 80000 + droneFactoryTarget * 20000;
    var desiredAvail = monthlyTokens + 600000;
    var arraysEntries = num(st.typeCount.basic_compute_array);
    var builtArrays = num(st.builtTypeCount.basic_compute_array);
    var arraySites = Math.max(0, arraysEntries - builtArrays);
    var currentAvail = num(st.compute.available);
    var needMoreAvail = desiredAvail - currentAvail - arraySites * 800000;
    var computeTarget = Math.max(1, arraysEntries + Math.max(0, Math.ceil(needMoreAvail / 800000)));

    // 电池目标：给盈余一个月的储能容量（建筑自带储电先算进去）
    var desiredStoredCap = desiredSurplus + 3000;
    var bufferCap = 0;
    var batteryBuiltCap = 0;
    var batteryBuilt = 0;
    for (var i = 0; i < st.buildings.length; i += 1) {
      var b = st.buildings[i];
      if (!b.built) {
        continue;
      }
      var cap = num(dss.build.field(b.type, 'powerCap'));
      if (cap <= 0) {
        continue;
      }
      var isBattery = dss.build.field(b.type, 'battery') === true;
      if (isBattery) {
        batteryBuiltCap += cap;
        batteryBuilt += 1;
      } else {
        bufferCap += cap;
      }
    }
    var batteryEntries = num(st.typeCount.battery_bank);
    var batterySites = Math.max(0, batteryEntries - batteryBuilt);
    var haveStoredCap = bufferCap + batteryBuiltCap + batterySites * 10000;
    var batteryTarget = batteryEntries + Math.max(0, Math.ceil(Math.max(0, desiredStoredCap - haveStoredCap) / 10000));
    if (!energyUnlocked || earlyMode) {
      batteryTarget = 0;
    }
    if (growMode) {
      // 成长阶段把电池目标压到实际盈余所需即可（建筑自带储电会算入 bufferCap）
    }

    return {
      cargoTarget: cargoTarget,
      workTarget: workTarget,
      droneFactoryTarget: droneFactoryTarget,
      assemblerTarget: assemblerTarget,
      packerTarget: packerTarget,
      desiredSurplus: desiredSurplus,
      energyLow: energyLow,
      energyUnlocked: energyUnlocked,
      catcherTarget: catcherTarget,
      smelterTarget: smelterTarget,
      solarTarget: solarTarget,
      computeTarget: computeTarget,
      batteryTarget: batteryTarget,
      monthlyTokens: monthlyTokens,
    };
  }

  function makeUpgradeGate(st, station) {
    if (!station || !station.addr || station.activeUpgrade || station.builtLevel < 1 || station.builtLevel >= 5) {
      return null;
    }
    var upField = null;
    try {
      upField = dss.build.field(station.type, 'upgrade');
    } catch (err) {
      upField = null;
    }
    if (!upField || !upField.to) {
      return null;
    }
    try {
      if (B.isUpgradeUnlocked && !B.isUpgradeUnlocked(station.type)) {
        return null;
      }
    } catch (err2) {
      return null;
    }
    return { type: '__upgrade__', target: 1, tag: 'gate', cargoNeed: 0, workNeed: 0, upgrade: true };
  }

  function buildWants(st, nums, upGate, mode) {
    var list = [];
    var energyUnlocked = nums.energyUnlocked;
    var earlyMode = mode === 'rush';
    var growMode = mode === 'grow';
    function add(type, target, tag) {
      if (!dss.build.known(type)) {
        return;
      }
      var targetN = Math.max(0, num(target));
      var cost = buildingCost(type);
      list.push({
        type: type,
        target: targetN,
        tag: tag || '',
        cargoNeed: buildingCargoNeed(type, cost),
        workNeed: buildingWorkNeed(type),
      });
    }
    add('solar_panel', 1, 'boot');
    add('asteroid_catcher', 1, 'boot');
    add('metal_smelter', 1, 'boot');
    add('basic_compute_array', 1, 'boot');
    add('assembler', 1, 'boot');
    add('drone_factory', 1, 'boot');
    add('research_station', 1, 'gate');
    if (energyUnlocked) {
      add('power_packer', nums.packerTarget, 'gate');
      add('battery_bank', nums.batteryTarget, 'gate');
    }
    if (earlyMode) {
      // T2 首船前：最小太阳能/采集/冶炼/无人机/计算，船坞一解锁就建；研究站升级与扩张都等首船下水
      add('drone_factory', 1, 'grow');
      add('assembler', 1, 'grow');
      add('solar_panel', nums.solarTarget, 'grow');
      add('metal_smelter', 1, 'grow');
      add('asteroid_catcher', 1, 'grow');
      add('basic_compute_array', 1, 'grow');
      if (energyUnlocked) {
        add('power_packer', 1, 'grow');
      }
      if (energyUnlocked && T.isUnlocked('t2_shipyard_hull')) {
        add('shipyard', 1, 'gate');
      }
      return list;
    }
    if (growMode) {
      // 首船后经济成长阶段：先补捕获器/工厂/电力，再升级研究站、开通讯站市场
      add('drone_factory', nums.droneFactoryTarget, 'grow');
      add('assembler', nums.assemblerTarget, 'grow');
      add('solar_panel', nums.solarTarget, 'grow');
      add('metal_smelter', nums.smelterTarget, 'grow');
      add('asteroid_catcher', nums.catcherTarget, 'grow');
      add('basic_compute_array', nums.computeTarget, 'grow');
      if (energyUnlocked) {
        add('power_packer', nums.packerTarget, 'grow');
        add('battery_bank', nums.batteryTarget, 'grow');
      }
      add('refinery', 1, 'grow');
      return list;
    }
    // 成长达标后：研究站升级 → 通讯站 → 数据库终端 → 继续经济成长
    if (upGate) {
      list.push(upGate);
    }
    if (energyUnlocked && T.isUnlocked('t2_shipyard_hull')) {
      add('shipyard', 1, 'gate');
    }
    if (T.isBuildingUnlocked('comm_station')) {
      add('comm_station', 1, 'gate');
    }
    if (T.isBuildingUnlocked('database_terminal') && hasHullBuilt(playerInfo().culture === 'east' ? 'hull_t5_cn' : 'hull_t5_us')) {
      add('database_terminal', 1, 'gate');
    }
    // 先补金属产能（冶炼炉/捕获器），再补太阳能/装配/无人机工厂；避免先造一堆工厂把金属花光却没人采矿
    add('metal_smelter', nums.smelterTarget, 'grow');
    add('asteroid_catcher', nums.catcherTarget, 'grow');
    add('solar_panel', nums.solarTarget, 'grow');
    add('assembler', nums.assemblerTarget, 'grow');
    add('drone_factory', nums.droneFactoryTarget, 'grow');
    add('basic_compute_array', nums.computeTarget, 'grow');
    if (energyUnlocked) {
      add('power_packer', nums.packerTarget, 'grow');
      add('battery_bank', nums.batteryTarget, 'grow');
    }
    add('refinery', 1, 'grow');
    return list;
  }

  function haveForWant(st, type) {
    if (type === 'research_station') {
      return num(st.builtTypeCount.research_station) + num(st.builtTypeCount.research_station_2)
        + num(st.builtTypeCount.research_station_3) + num(st.builtTypeCount.research_station_4)
        + num(st.builtTypeCount.research_station_5) + num(st.typeCount.research_station_2)
        + num(st.typeCount.research_station_3) + num(st.typeCount.research_station_4) + num(st.typeCount.research_station_5);
    }
    return num(st.typeCount[type]);
  }

  /** 下一门槛（建筑/升级）是否只差金属：是则暂停成长并把金属严格留下，否则允许用剩余资源继续补经济。 */
  function gateReadiness(st, station, want) {
    if (!want) {
      return { isGate: false, readyExceptMetal: false, metalCost: 0 };
    }
    var isUpgrade = want.type === '__upgrade__';
    var isGate = isUpgrade || want.tag === 'gate' || want.tag === 'boot';
    if (!isGate) {
      return { isGate: false, readyExceptMetal: false, metalCost: 0 };
    }
    if (isUpgrade) {
      if (!station || !station.addr || station.activeUpgrade) {
        return { isGate: true, readyExceptMetal: false, metalCost: 0 };
      }
      var info = null;
      try {
        info = dss.build.field(station.type, 'upgrade');
      } catch (err) {
        info = null;
      }
      if (!info || !info.cost) {
        return { isGate: true, readyExceptMetal: false, metalCost: 0 };
      }
      var costU = demandOf(info.cost);
      var nonMetalU = copyMap(costU);
      delete nonMetalU.metal;
      var readyU = hasAll(st.inv, nonMetalU);
      try {
        if (B.isUpgradeUnlocked && !B.isUpgradeUnlocked(station.type)) {
          readyU = false;
        }
      } catch (errU) {
        readyU = false;
      }
      return { isGate: true, readyExceptMetal: readyU, metalCost: num(costU.metal) };
    }
    var costB = buildingCost(want.type);
    var nonMetalB = copyMap(costB);
    delete nonMetalB.metal;
    return { isGate: true, readyExceptMetal: hasAll(st.inv, nonMetalB), metalCost: num(costB.metal) };
  }

  function chooseBuild(st, wants) {
    var firstEligible = null;
    var next = null;
    var nextGrowth = null;
    for (var i = 0; i < wants.length; i += 1) {
      var w = wants[i];
      var isUpgrade = w.type === '__upgrade__';
      var have = isUpgrade ? 0 : haveForWant(st, w.type);
      if (have >= w.target) {
        continue;
      }
      if (!isUpgrade && !isBuildingUnlocked(w.type)) {
        continue;
      }
      if (!firstEligible) {
        firstEligible = w;
      }
      if (num(st.cargo.total) < w.cargoNeed || num(st.work.total) < w.workNeed) {
        continue;
      }
      if (!next) {
        next = w;
      }
      if (!nextGrowth && w.tag === 'grow') {
        nextGrowth = w;
      }
    }
    return { prep: next || firstEligible, next: next, nextGrowth: nextGrowth };
  }

  // ===================== 分析：材料需求 =====================

  function interList(culture) {
    return culture === 'east'
      ? ['hive_core', 'hive_matrix', 'hive_singularity']
      : ['precision_component', 'quantum_processor', 'adaptive_shield_core'];
  }

  function analyze(st) {
    var p = playerInfo();
    var path = pathNodes();
    var currentResearch = null;
    try {
      currentResearch = T.currentResearch ? T.currentResearch() : null;
    } catch (err) {
      currentResearch = null;
    }
    var currentId = currentResearch ? currentResearch.nodeId : null;
    var doneNodes = 0;
    for (var i = 0; i < path.length; i += 1) {
      if (T.isUnlocked(path[i])) {
        doneNodes += 1;
      }
    }
    var station = stationInfo(st);
    var dataNeed = computeDataNeed(path, currentId, station);
    var dataProduce = [0, 0, 0, 0, 0, 0];
    for (var L = 1; L <= 5; L += 1) {
      dataProduce[L] = Math.max(0, dataNeed[L] - itemAvail(st, 'research_data_' + L));
    }
    // 当前真正能生产/正在生产的研究数据等级：最低的有缺口且当前研究站等级支持的等级
    var dataLevel = 0;
    for (var D = 1; D <= 5; D += 1) {
      if (dataProduce[D] > 0 && station.builtLevel >= D) {
        dataLevel = D;
        break;
      }
    }
    var activeDataJobs = dataLevel > 0 ? dataProduce[dataLevel] : 0;

    var ship = currentShipPlan();
    var partNeed = {};
    var partProduce = {};
    var anyPart = false;
    if (ship.status === 'parts') {
      partNeed[ship.hullId] = 1;
      for (var m = 0; m < ship.moduleIds.length; m += 1) {
        partNeed[ship.moduleIds[m]] = num(partNeed[ship.moduleIds[m]]) + 1;
      }
      var partKeys = Object.keys(partNeed);
      for (var pk = 0; pk < partKeys.length; pk += 1) {
        var pid = partKeys[pk];
        var left = Math.max(0, partNeed[pid] - itemAvail(st, pid));
        partProduce[pid] = left;
        if (left > 0) {
          anyPart = true;
        }
      }
    }

    // 船体/模块配方对阵营中间品的直接需求（只算还没生产出来的部件）
    var inter = interList(p.culture);
    var baseInter = {};
    for (var ii = 0; ii < inter.length; ii += 1) {
      baseInter[inter[ii]] = 0;
    }
    var partKeys2 = Object.keys(partProduce);
    for (var pp = 0; pp < partKeys2.length; pp += 1) {
      var partId = partKeys2[pp];
      var count = partProduce[partId];
      if (count <= 0) {
        continue;
      }
      var partRecipe = partId === ship.hullId ? (T.hullRecipeId ? T.hullRecipeId(partId) : null) : (T.moduleRecipeId ? T.moduleRecipeId(partId) : null);
      var pin = recipeInputs(partRecipe, 'assembler');
      for (var pi = 0; pi < inter.length; pi += 1) {
        var iname = inter[pi];
        baseInter[iname] = num(baseInter[iname]) + num(pin[iname]) * count;
      }
    }

    // 当前活跃研究数据等级需要的中间品（递归展开）
    var totalInter = {};
    for (var ti = 0; ti < inter.length; ti += 1) {
      totalInter[inter[ti]] = 0;
    }
    if (p.culture === 'east') {
      var sing = num(baseInter.hive_singularity);
      var matrix = num(baseInter.hive_matrix);
      var core = num(baseInter.hive_core);
      if (dataLevel === 3) {
        core += activeDataJobs;
      } else if (dataLevel === 4) {
        matrix += activeDataJobs;
        core += activeDataJobs;
      } else if (dataLevel === 5) {
        sing += activeDataJobs;
        matrix += activeDataJobs;
        core += activeDataJobs * 2;
      }
      totalInter.hive_singularity = sing;
      totalInter.hive_matrix = matrix;
      totalInter.hive_core = core;
    } else {
      var adaptive = num(baseInter.adaptive_shield_core);
      var quantum = num(baseInter.quantum_processor);
      var precision = num(baseInter.precision_component);
      if (dataLevel === 3) {
        precision += activeDataJobs;
      } else if (dataLevel === 4) {
        quantum += activeDataJobs;
        precision += activeDataJobs;
      } else if (dataLevel === 5) {
        adaptive += activeDataJobs;
        quantum += activeDataJobs;
        precision += activeDataJobs;
      }
      totalInter.adaptive_shield_core = adaptive;
      totalInter.quantum_processor = quantum;
      totalInter.precision_component = precision;
    }
    var interProduce = {};
    for (var ip = 0; ip < inter.length; ip += 1) {
      var iname2 = inter[ip];
      interProduce[iname2] = Math.max(0, num(totalInter[iname2]) - itemAvail(st, iname2));
    }

    var hasT2Ship = hasHullBuilt('hull_t2_explorer');
    var mode = hasT2Ship ? 'full' : 'rush';
    var earlyMode = mode === 'rush';
    var growMode = false;
    var fullMode = mode === 'full';
    var nums = computeNumbers(st, doneNodes, mode);
    var upGate = fullMode ? makeUpgradeGate(st, station) : null;
    var wants = buildWants(st, nums, upGate, mode);
    var selection = chooseBuild(st, wants);
    var gateRead = gateReadiness(st, station, selection.next);
    var blockGrowth = fullMode && gateRead.isGate && gateRead.readyExceptMetal;

    // 结构件/电子件需求：中间品生产 + 船体模块部件 + 研究站升级链 + 下一建筑
    var structureNeed = 0;
    var electronicsNeed = 0;
    for (var ip2 = 0; ip2 < inter.length; ip2 += 1) {
      var it = inter[ip2];
      var makeN = num(interProduce[it]);
      if (makeN <= 0) {
        continue;
      }
      var iin = recipeInputs(it, 'assembler');
      structureNeed += num(iin.structure) * makeN;
      electronicsNeed += num(iin.electronics) * makeN;
    }
    for (var pp2 = 0; pp2 < partKeys2.length; pp2 += 1) {
      var pid2 = partKeys2[pp2];
      var cnt2 = num(partProduce[pid2]);
      if (cnt2 <= 0) {
        continue;
      }
      var prId = pid2 === ship.hullId ? (T.hullRecipeId ? T.hullRecipeId(pid2) : null) : (T.moduleRecipeId ? T.moduleRecipeId(pid2) : null);
      var pin2 = recipeInputs(prId, 'assembler');
      structureNeed += num(pin2.structure) * cnt2;
      electronicsNeed += num(pin2.electronics) * cnt2;
    }
    // 研究站升级：只准备“当前下一级且已解锁”的那一步结构件/电子件，避免开局把未来四级全提前造出来
    if (fullMode && station.builtLevel >= 1 && station.builtLevel < 5 && !station.activeUpgrade) {
      var stType0 = station.type;
      var upField0 = null;
      try {
        upField0 = dss.build.field(stType0, 'upgrade');
      } catch (errUp0) {
        upField0 = null;
      }
      var upUnlocked0 = false;
      try {
        upUnlocked0 = B.isUpgradeUnlocked ? !!B.isUpgradeUnlocked(stType0) : true;
      } catch (errUp1) {
        upUnlocked0 = false;
      }
      if (upField0 && upField0.to && upUnlocked0 && upField0.cost) {
        var uc0 = demandOf(upField0.cost);
        structureNeed += num(uc0.structure);
        electronicsNeed += num(uc0.electronics);
      }
    }
    // 下一座想建/预准备的建筑（按真实建筑成本准备结构件/电子件；升级门槛的直接原料已在上方按升级定义计入）
    if (selection.prep && selection.prep.type !== '__upgrade__') {
      var pcost = buildingCost(selection.prep.type);
      structureNeed += num(pcost.structure);
      electronicsNeed += num(pcost.electronics);
    }
    // T5 工业项目给世界层留的真实库存目标（status 显示；不直接发起）
    var industryUnlocked = T.isUnlocked(industryNodeId());
    var industryReserveActive = industryUnlocked;
    var indCost = industryCost();
    var reserveItems = industryReserveActive
      ? { metal: indCost.metal, rare_metal: indCost.rare_metal, structure: indCost.structure, electronics: indCost.electronics, energy_block: indCost.energy_block }
      : null;
    if (industryUnlocked) {
      structureNeed += indCost.structure;
      electronicsNeed += indCost.electronics;
    }
    var structureProduce = Math.max(0, Math.ceil(structureNeed - itemAvail(st, 'structure')));
    var electronicsProduce = Math.max(0, Math.ceil(electronicsNeed - itemAvail(st, 'electronics')));

    // 能量块需求（电子件生产 + 中间品配方里的能量块 + 工业项目预留）
    var energyNeed = electronicsProduce;
    for (var ip3 = 0; ip3 < inter.length; ip3 += 1) {
      var it2 = inter[ip3];
      var mn2 = num(interProduce[it2]);
      if (mn2 > 0) {
        var iin2 = recipeInputs(it2, 'assembler');
        energyNeed += num(iin2.energy_block) * mn2;
      }
    }
    if (industryUnlocked) {
      energyNeed += indCost.energy_block;
    }
    var energyProduce = Math.max(0, Math.ceil(energyNeed - itemAvail(st, 'energy_block')));

    // 稀有金属：当前活跃数据等级的需求 + 部件需求 + 工业预留；另给总剩余需求供市场参考
    var rareImmediate = 0;
    if (dataLevel >= 3) {
      rareImmediate += activeDataJobs * (dataLevel === 3 ? 2 : (dataLevel === 4 ? 3 : 4));
    }
    for (var pp3 = 0; pp3 < partKeys2.length; pp3 += 1) {
      var pid3 = partKeys2[pp3];
      var cnt3 = num(partProduce[pid3]);
      if (cnt3 <= 0) {
        continue;
      }
      var prId3 = pid3 === ship.hullId ? (T.hullRecipeId ? T.hullRecipeId(pid3) : null) : (T.moduleRecipeId ? T.moduleRecipeId(pid3) : null);
      var pin3 = recipeInputs(prId3, 'assembler');
      rareImmediate += num(pin3.rare_metal) * cnt3;
    }
    var industryRare = industryUnlocked ? indCost.rare_metal : 0;
    var rareStock = itemAvail(st, 'rare_metal') + Math.floor(itemAvail(st, 'rare_ore') / 4);
    var rareGap = Math.max(0, rareImmediate + industryRare - rareStock);

    // 总剩余稀有金属（所有未来数据等级 + 部件 + 工业），供世界市场参考
    var rareTotal = 0;
    for (var RL = 3; RL <= 5; RL += 1) {
      var per = RL === 3 ? 2 : (RL === 4 ? 3 : 4);
      rareTotal += num(dataProduce[RL]) * per;
    }
    for (var pp4 = 0; pp4 < partKeys2.length; pp4 += 1) {
      var pid4 = partKeys2[pp4];
      var cnt4 = num(partProduce[pid4]);
      if (cnt4 <= 0) {
        continue;
      }
      var prId4 = pid4 === ship.hullId ? (T.hullRecipeId ? T.hullRecipeId(pid4) : null) : (T.moduleRecipeId ? T.moduleRecipeId(pid4) : null);
      var pin4 = recipeInputs(prId4, 'assembler');
      rareTotal += num(pin4.rare_metal) * cnt4;
    }
    rareTotal += industryUnlocked ? 20 : 0;
    var rareTotalGap = Math.max(0, rareTotal - rareStock);

    // 金属需求（给 status 参考）：数据作业 + 部件 + 升级 + 下一建筑 + 工业 + 由结构件/电子件反推
    var metalNeed = 0;
    for (var DL = 1; DL <= 5; DL += 1) {
      var dJobs = num(dataProduce[DL]);
      if (dJobs > 0) {
        var din = recipeInputs(researchDataRecipeKey(DL), 'research_station');
        metalNeed += num(din.metal) * dJobs;
      }
    }
    for (var pp5 = 0; pp5 < partKeys2.length; pp5 += 1) {
      var pid5 = partKeys2[pp5];
      var cnt5 = num(partProduce[pid5]);
      if (cnt5 <= 0) {
        continue;
      }
      var prId5 = pid5 === ship.hullId ? (T.hullRecipeId ? T.hullRecipeId(pid5) : null) : (T.moduleRecipeId ? T.moduleRecipeId(pid5) : null);
      var pin5 = recipeInputs(prId5, 'assembler');
      metalNeed += num(pin5.metal) * cnt5;
    }
    if (fullMode && station.builtLevel >= 1 && station.builtLevel < 5 && !station.activeUpgrade) {
      var stTypeM = station.type;
      var upFieldM = null;
      try {
        upFieldM = dss.build.field(stTypeM, 'upgrade');
      } catch (errM) {
        upFieldM = null;
      }
      var upUnlockedM = false;
      try {
        upUnlockedM = B.isUpgradeUnlocked ? !!B.isUpgradeUnlocked(stTypeM) : true;
      } catch (errM2) {
        upUnlockedM = false;
      }
      if (upFieldM && upFieldM.to && upUnlockedM && upFieldM.cost) {
        var ucM = demandOf(upFieldM.cost);
        metalNeed += num(ucM.metal);
      }
    }
    if (selection.prep && selection.prep.type !== '__upgrade__') {
      metalNeed += num(buildingCost(selection.prep.type).metal);
    }
    if (industryUnlocked) {
      metalNeed += indCost.metal;
    }
    metalNeed += structureProduce * 2 + electronicsProduce * 1;
    var metalGap = Math.max(0, Math.ceil(metalNeed - itemAvail(st, 'metal')));

    // 市场目标库存（只列市场可交易物；世界层按真实库存补缺不超过目标，并把超过目标的库存卖掉）。
    // 我们不希望世界层卖掉自己生产/消耗中的物资：不需要它买的物资把目标定成“当前真实库存”，
    // 这样超目标库存为 0（不卖）且缺口为 0（不买）；只有 rare_metal 与 T5 工业项目预留会主动补缺。
    var invNow = st.inv;
    function keepAt(id, extra) {
      return Math.max(num(invNow[id]), num(extra));
    }
    var rareOreHelp = Math.floor(num(invNow.rare_ore) / 4);
    // 工业包预留启动后，rare 目标只保留工业包所需（不让市场继续为已暂停的最终数据 V 抢能量采购）
    var rareMetalTarget = industryReserveActive
      ? Math.max(num(invNow.rare_metal), indCost.rare_metal)
      : Math.max(num(invNow.rare_metal), rareTotal - rareOreHelp);
    var marketNeeds = {
      ore: keepAt('ore', 0),
      metal: keepAt('metal', industryUnlocked ? indCost.metal : 0),
      rare_ore: keepAt('rare_ore', 0),
      rare_metal: rareMetalTarget,
      structure: keepAt('structure', industryUnlocked ? indCost.structure : 0),
      electronics: keepAt('electronics', industryUnlocked ? indCost.electronics : 0),
      hive_core: keepAt('hive_core', 0),
      precision_component: keepAt('precision_component', 0),
      hive_matrix: keepAt('hive_matrix', 0),
      quantum_processor: keepAt('quantum_processor', 0),
      energy_block: keepAt('energy_block', industryUnlocked ? indCost.energy_block : 0),
    };

    // 阻塞/等待原因：固定 code（waiting_market/waiting_items/waiting_power/waiting_drone/waiting_tick/
    // waiting_research/waiting_tech/waiting_building/waiting_space）；只用于世界层与调试观察，不替代真实操作
    var blockers = [];
    var nextNode = nextResearchNode();
    if (nextNode) {
      var can = null;
      try {
        can = T.canResearch ? T.canResearch(nextNode) : null;
      } catch (err3) {
        can = null;
      }
      if (can && !can.ok) {
        var rsn = can.reason || 'unknown';
        if (rsn === 'missing_data') {
          var dataItemNeed = {};
          dataItemNeed[can.dataItem || ('research_data_' + ((T.getNode && T.getNode(nextNode) && T.getNode(nextNode).dataLevel) || 1))] = Math.max(1, num(can.need) - num(can.have));
          blockers.push({ code: 'waiting_items', detail: 'research ' + nextNode, items: dataItemNeed });
        } else if (rsn === 'missing_building') {
          blockers.push({ code: 'waiting_building', detail: String((can.missingBuildings && can.missingBuildings[0]) || 'building') });
        } else if (rsn === 'missing_power') {
          blockers.push({ code: 'waiting_power', detail: 'research ' + nextNode });
        } else if (rsn !== 'busy') {
          blockers.push({ code: 'waiting_research', detail: rsn + ' ' + nextNode });
        }
      }
    }
    var commBuilt = num(st.builtTypeCount.comm_station) > 0;
    // 工业包真实预留缺口：通过 waiting_market.items 给世界层采购优先级；能量块不可市场买，走 waiting_items 让本实例自己补
    if (industryReserveActive) {
      var indMarketNeed = {};
      if (num(st.inv.rare_metal) < indCost.rare_metal) indMarketNeed.rare_metal = indCost.rare_metal - num(st.inv.rare_metal);
      if (num(st.inv.metal) < indCost.metal) indMarketNeed.metal = indCost.metal - num(st.inv.metal);
      if (num(st.inv.structure) < indCost.structure) indMarketNeed.structure = indCost.structure - num(st.inv.structure);
      if (num(st.inv.electronics) < indCost.electronics) indMarketNeed.electronics = indCost.electronics - num(st.inv.electronics);
      var indEnergyNeed = Math.max(0, indCost.energy_block - num(st.inv.energy_block));
      if (Object.keys(indMarketNeed).length > 0) {
        if (commBuilt) {
          blockers.push({ code: 'waiting_market', detail: 'industry package (metal/rare_metal/structure/electronics)', items: indMarketNeed });
        } else if (T.isBuildingUnlocked('comm_station')) {
          blockers.push({ code: 'waiting_building', detail: 'comm_station' });
        } else {
          blockers.push({ code: 'waiting_tech', detail: t3ExploreNodeId() });
        }
      }
      if (indEnergyNeed > 0) {
        blockers.push({ code: 'waiting_items', detail: 'industry energy_block', items: { energy_block: indEnergyNeed } });
      }
    }
    if (!industryReserveActive && dataLevel >= 3 && rareGap > 0) {
      if (commBuilt) {
        var marketItems = { rare_metal: Math.max(1, Math.ceil(rareGap)) };
        blockers.push({ code: 'waiting_market', detail: 'rare_metal for research data ' + dataLevel, items: marketItems });
      } else if (T.isBuildingUnlocked('comm_station')) {
        blockers.push({ code: 'waiting_building', detail: 'comm_station' });
      } else {
        blockers.push({ code: 'waiting_tech', detail: t3ExploreNodeId() });
      }
    }
    // 当前没有可产数据等级但未来数据等级缺研究站等级（首船前故意不升级研究站，不报这个等待）
    if (fullMode && dataLevel === 0) {
      var needUpLevel = 0;
      for (var NL = 1; NL <= 5; NL += 1) {
        if (dataProduce[NL] > 0 && station.builtLevel < NL) {
          needUpLevel = NL;
          break;
        }
      }
      if (needUpLevel > 0) {
        if (station.activeUpgrade) {
          blockers.push({ code: 'waiting_tick', detail: 'research_station upgrade in progress' });
        } else if (station.builtLevel >= 1) {
          var upNowType = station.builtLevel === 1 ? 'research_station' : 'research_station_' + station.builtLevel;
          var upNowInfo = null;
          try {
            upNowInfo = dss.build.field(upNowType, 'upgrade');
          } catch (errUpB) {
            upNowInfo = null;
          }
          if (upNowInfo && upNowInfo.to && B.isUpgradeUnlocked && B.isUpgradeUnlocked(upNowType)) {
            blockers.push({ code: 'waiting_building', detail: upNowInfo.to });
          } else {
            blockers.push({ code: 'waiting_tech', detail: 'unlock ' + (upNowInfo && upNowInfo.unlockAny && upNowInfo.unlockAny[0] ? upNowInfo.unlockAny[0] : 'research_station') });
          }
        } else {
          blockers.push({ code: 'waiting_building', detail: 'research_station' });
        }
      }
    }
    if (dataLevel > 0) {
      var dataRecipe = recipeDef(researchDataRecipeKey(dataLevel), 'research_station');
      var dataPowerCost = dataRecipe && typeof dataRecipe.power === 'number' ? dataRecipe.power : 0;
      var availablePower = 0;
      try {
        availablePower = num(B.powerAvailable ? B.powerAvailable() : 0);
      } catch (errPow) {
        availablePower = 0;
      }
      if (dataPowerCost > 0 && availablePower < dataPowerCost) {
        blockers.push({ code: 'waiting_power', detail: 'research_data_' + dataLevel, items: { energy_block: Math.ceil((dataPowerCost - availablePower) / 1100) } });
      }
    }
    if (ship.status === 'hull_locked') {
      blockers.push({ code: 'waiting_tech', detail: 'hull ' + ship.hullId });
    } else if (ship.status === 'modules_locked') {
      blockers.push({ code: 'waiting_tech', detail: 'module ' + ship.hullId + ' ' + (ship.slot || '') });
    }
    if (station.builtLevel === 0 && selection.prep && selection.prep.type !== 'research_station') {
      blockers.push({ code: 'waiting_building', detail: 'research_station' });
    }
    if (selection.next && selection.next.type !== '__upgrade__') {
      var nextCost = buildingCost(selection.next.type);
      var nextCargoNeed = buildingCargoNeed(selection.next.type, nextCost);
      if (hasAll(st.inv, nextCost)) {
        if (num(st.cargo.total) < nextCargoNeed) {
          blockers.push({ code: 'waiting_drone', detail: selection.next.type + ' cargo' });
        } else if (num(st.cargo.free) < nextCargoNeed) {
          blockers.push({ code: 'waiting_drone', detail: selection.next.type + ' cargo busy' });
        }
      }
    }
    if (blockers.length === 0) {
      var hasActiveWork = false;
      for (var wj = 0; wj < st.buildings.length; wj += 1) {
        if (st.buildings[wj].job) {
          hasActiveWork = true;
          break;
        }
      }
      if (!hasActiveWork && st.tasks.length > 0) {
        hasActiveWork = true;
      }
      if (hasActiveWork) {
        blockers.push({ code: 'waiting_tick', detail: 'production in progress' });
      }
    }
    // 给“下一座要建的建筑/下一级研究站升级”留一半金属，避免研究数据/装配作业把成长资金吃干
    var metalReserve = 0;
    if (selection.next) {
      metalReserve = Math.max(metalReserve, Math.ceil(num(buildingCost(selection.next.type).metal) / 2));
    }
    if (fullMode && station.builtLevel >= 1 && station.builtLevel < 5 && !station.activeUpgrade) {
      var upTypeR = station.type;
      var upFieldR = null;
      try {
        upFieldR = dss.build.field(upTypeR, 'upgrade');
      } catch (errR) {
        upFieldR = null;
      }
      var upUnlockedR = false;
      try {
        upUnlockedR = B.isUpgradeUnlocked ? !!B.isUpgradeUnlocked(upTypeR) : true;
      } catch (errR2) {
        upUnlockedR = false;
      }
      if (upFieldR && upFieldR.to && upUnlockedR && upFieldR.cost) {
        metalReserve = Math.max(metalReserve, Math.ceil(num(demandOf(upFieldR.cost).metal) / 2));
      }
    }
    if (fullMode) {
      // 首船后：作业优先吃真实原料（研究数据/部件/结构件/电子件）；成长建造必须给下一门槛留一半金属，
      // 门槛金属攒够时门槛在成长之前执行。这样既不让门槛长期饿死，也不让门槛把整座基地饿死。
      metalReserve = 0;
    }

    return {
      player: p,
      path: path,
      doneNodes: doneNodes,
      currentResearch: currentResearch,
      nextNode: nextNode,
      station: station,
      dataNeed: dataNeed,
      dataProduce: dataProduce,
      dataLevel: dataLevel,
      activeDataJobs: activeDataJobs,
      ship: ship,
      partNeed: partNeed,
      partProduce: partProduce,
      inter: inter,
      interTotal: totalInter,
      interProduce: interProduce,
      nums: nums,
      wants: wants,
      selection: selection,
      structureNeed: structureNeed,
      electronicsNeed: electronicsNeed,
      structureProduce: structureProduce,
      electronicsProduce: electronicsProduce,
      energyNeed: energyNeed,
      energyProduce: energyProduce,
      rareImmediate: rareImmediate,
      rareGap: rareGap,
      rareTotalGap: rareTotalGap,
      metalGap: metalGap,
      metalReserve: metalReserve,
      blockGrowth: blockGrowth,
      strictMetalReserve: false,
      growthMetalReserve: 0,
      gateRead: gateRead,
      marketNeeds: marketNeeds,
      earlyMode: earlyMode,
      growMode: growMode,
      fullMode: fullMode,
      mode: mode,
      industryUnlocked: industryUnlocked,
      industryReserveActive: industryReserveActive,
      reserveItems: reserveItems,
      blockers: blockers,
    };
  }

  // ===================== 真实操作 =====================

  function ensureAutoOff() {
    try {
      if (B.autoEnabled && B.autoEnabled()) {
        B.setAutoEnabled(false);
      }
    } catch (err) { /* 忽略 */ }
  }

  function collectReadyJobs() {
    var collected = 0;
    var box = null;
    try {
      box = B.coreContainer(BLOCK);
    } catch (err) {
      box = null;
    }
    if (!box) {
      return 0;
    }
    var list;
    try {
      list = dss.build.list({ block: BLOCK }) || [];
    } catch (err) {
      return 0;
    }
    for (var i = 0; i < list.length; i += 1) {
      var e = list[i];
      if (!e || !e.obj || !e.obj.job) {
        continue;
      }
      var ready = false;
      var job = e.obj.job;
      if (typeof job.r2LeftMs === 'number') {
        ready = job.r2LeftMs <= 0;
      } else {
        ready = dss.time.day >= job.end;
      }
      if (!ready) {
        continue;
      }
      try {
        var res = dss.job.collectFrom(e);
        if (res && res.ok) {
          collected += 1;
        }
      } catch (err) { /* 保留作业，下次再试 */ }
    }
    return collected;
  }

  function tryStationUpgrade(st, plan) {
    var station = plan.station;
    if (!station.addr || station.activeUpgrade) {
      return null;
    }
    if (station.builtLevel >= 5) {
      return null;
    }
    var type = station.type;
    var upInfo = null;
    try {
      upInfo = dss.build.field(type, 'upgrade');
    } catch (err) {
      upInfo = null;
    }
    if (!upInfo || !upInfo.to) {
      return null;
    }
    try {
      if (B.isUpgradeUnlocked && !B.isUpgradeUnlocked(type)) {
        return null;
      }
    } catch (err) {
      return null;
    }
    if (station.addr && st.core) {
      try {
        var res = B.upgrade(station.addr, st.core);
        if (res && res.ok) {
          return res;
        }
      } catch (err2) { /* 条件不足，等待 */ }
    }
    return null;
  }

  function tryStartResearch(plan) {
    if (!plan.nextNode) {
      return null;
    }
    if (!isPrereqResearched(plan.nextNode)) {
      return null;
    }
    try {
      var res = T.startResearch(plan.nextNode);
      if (res && res.ok) {
        return res;
      }
    } catch (err) { /* 等下一日 */ }
    return null;
  }

  function findBuiltShipyard(st) {
    for (var i = 0; i < st.buildings.length; i += 1) {
      var b = st.buildings[i];
      if (!b.built) {
        continue;
      }
      var ok = false;
      try {
        ok = dss.build.field(b.type, 'shipyard') === true;
      } catch (err) {
        ok = false;
      }
      if (ok) {
        return addrOf(b);
      }
    }
    return null;
  }

  function tryStartAssembly(st, plan) {
    if (plan.ship.status !== 'parts') {
      return null;
    }
    var design = plan.ship.design;
    if (!design) {
      return null;
    }
    var need = {};
    need[design.hullId] = 1;
    for (var i = 0; i < design.moduleIds.length; i += 1) {
      need[design.moduleIds[i]] = num(need[design.moduleIds[i]]) + 1;
    }
    if (!hasAll(st.inv, need)) {
      return null;
    }
    var yard = findBuiltShipyard(st);
    if (!yard) {
      return null;
    }
    try {
      var res = T.startAssembly(yard, design, { from: st.core || undefined });
      if (res && res.ok) {
        return res;
      }
    } catch (err) { /* 等待 */ }
    return null;
  }

  function tryPlaceWant(st, plan, want) {
    if (!want) {
      return { placed: false, reserve: 0, reason: 'no_want' };
    }
    if (plan && plan.reserveItems) {
      // 工业包预留启动后不再为升级/成长花包装内物资；等世界层按真实库存发起工业
      if (want.type === '__upgrade__') {
        return { placed: false, reserve: 0, reason: 'item_reserve' };
      }
      var rcost = buildingCost(want.type);
      var rkeysB = Object.keys(plan.reserveItems);
      for (var rbi = 0; rbi < rkeysB.length; rbi += 1) {
        var ritemB = rkeysB[rbi];
        if (num(rcost[ritemB]) > 0 && num(st.inv[ritemB]) - num(rcost[ritemB]) < num(plan.reserveItems[ritemB])) {
          return { placed: false, reserve: 0, reason: 'item_reserve' };
        }
      }
    }
    if (want.type === '__upgrade__') {
      var upRes = tryStationUpgrade(st, plan);
      if (upRes && upRes.ok) {
        return { placed: true, reserve: 0, reason: 'upgrade_started' };
      }
      return { placed: false, reserve: 0, reason: 'upgrade_waiting' };
    }
    var cost = buildingCost(want.type);
    var cargoNeed = buildingCargoNeed(want.type, cost);
    var workNeed = buildingWorkNeed(want.type);
    if (num(st.cargo.total) < cargoNeed || num(st.work.total) < workNeed) {
      return { placed: false, reserve: 0, reason: 'need_more_drones' };
    }
    if (!hasAll(st.inv, cost)) {
      return { placed: false, reserve: 0, reason: 'missing_materials' };
    }
    if (num(st.cargo.free) < cargoNeed) {
      return { placed: false, reserve: cargoNeed, reason: 'no_drone' };
    }
    if (num(st.work.free) < workNeed) {
      return { placed: false, reserve: 0, reason: 'no_work_drone' };
    }
    var spot = findSpot(want.type);
    if (!spot) {
      return { placed: false, reserve: 0, reason: 'no_space' };
    }
    var res = null;
    try {
      res = B.place(BLOCK, want.type, spot.x, spot.y, { from: st.core || { block: BLOCK, x: 0, y: 0 } });
    } catch (err) {
      return { placed: false, reserve: 0, reason: 'error' };
    }
    if (res && res.ok) {
      return { placed: true, reserve: 0, reason: 'ok' };
    }
    var reason = res && res.reason ? res.reason : 'failed';
    var reserve = reason === 'no_drone' ? cargoNeed : 0;
    return { placed: false, reserve: reserve, reason: reason };
  }

  function tryPlaceBuilding(st, plan) {
    return tryPlaceWant(st, plan, plan.selection.next);
  }

  // ===================== 生产作业调度（手动 operate/collect，等价玩家点击） =====================

  function makeJobCtx(st, plan, initialReserve) {
    return {
      st: st,
      plan: plan,
      inv: copyMap(st.inv),
      pending: copyMap(st.pending),
      free: num(st.cargo.free),
      reserve: Math.max(0, num(initialReserve)),
      metalReserve: Math.max(0, num(plan.metalReserve)),
      strictMetalReserve: !!plan.strictMetalReserve,
      reserveItems: plan.reserveItems || null,
      started: 0,
      dataLeft: plan.dataLevel > 0 ? num(plan.dataProduce[plan.dataLevel]) : 0,
      partLeft: copyMap(plan.partProduce),
      interLeft: copyMap(plan.interProduce),
      structLeft: num(plan.structureProduce),
      elecLeft: num(plan.electronicsProduce),
      notes: [],
    };
  }

  function getRecipeForStart(machineType, recipeKey) {
    if (recipeKey) {
      return recipeDef(recipeKey, machineType);
    }
    return recipeDef(null, machineType);
  }

  function machineIsBuiltWorking(machine) {
    try {
      return dss.build.isWorking({ block: machine.block, x: machine.x, y: machine.y });
    } catch (err) {
      return false;
    }
  }

  function tryStartJob(jc, machine, recipeKey, opts) {
    if (!machine || !machine.built) {
      return { ok: false, reason: 'not_built' };
    }
    if (machine.job) {
      return { ok: false, reason: 'busy' };
    }
    if (!machineIsBuiltWorking(machine)) {
      return { ok: false, reason: 'not_working' };
    }
    var recipe = getRecipeForStart(machine.type, recipeKey);
    if (!recipe) {
      return { ok: false, reason: 'no_recipe' };
    }
    var inputs = demandOf(recipe.in || {});
    if (!hasAll(jc.inv, inputs)) {
      return { ok: false, reason: 'missing_items' };
    }
    // T5 工业包真实预留：任何作业都不能把包装内物资花到预留线以下
    if (jc.reserveItems) {
      var rkeys = Object.keys(jc.reserveItems);
      for (var rk = 0; rk < rkeys.length; rk += 1) {
        var ritem = rkeys[rk];
        var ruse = num(inputs[ritem]);
        if (ruse > 0 && num(jc.inv[ritem]) - ruse < num(jc.reserveItems[ritem])) {
          return { ok: false, reason: 'item_reserve' };
        }
      }
    }
    // 金属预留通常只约束研究数据作业；门槛“只差金属”时（strict）连装配厂/无人机工厂也让路
    var applyMetalReserve = jc.strictMetalReserve || (machine.type !== 'assembler' && machine.type !== 'drone_factory');
    if (applyMetalReserve && num(inputs.metal) > 0 && num(jc.inv.metal) - num(inputs.metal) < num(jc.metalReserve)) {
      return { ok: false, reason: 'metal_reserve' };
    }
    var needDrones = 0;
    try {
      needDrones = dss.drone.cargoNeed(machine.type, inputs);
    } catch (err) {
      needDrones = 1;
    }
    if (jc.free < needDrones) {
      if (jc.reserve < needDrones) {
        jc.reserve = needDrones;
      }
      return { ok: false, reason: 'no_drone' };
    }
    if (jc.free - needDrones < jc.reserve) {
      return { ok: false, reason: 'reserved' };
    }
    var o = opts || {};
    if (o.selectRecipe && machine.type !== 'research_station') {
      try {
        var sel = B.selectRecipe({ block: machine.block, x: machine.x, y: machine.y }, recipeKey);
        if (!sel || !sel.ok) {
          return { ok: false, reason: 'select_failed' };
        }
      } catch (err2) {
        return { ok: false, reason: 'select_error' };
      }
    }
    var res = null;
    try {
      res = dss.job.operate({ block: machine.block, x: machine.x, y: machine.y });
    } catch (err3) {
      return { ok: false, reason: 'operate_error' };
    }
    if (!res || !res.ok) {
      var rr = res && res.reason ? res.reason : 'refused';
      if (rr === 'no_drone' && jc.reserve < needDrones) {
        jc.reserve = needDrones;
      }
      return { ok: false, reason: rr };
    }
    // 成功：更新本地库存、在途产出、空闲货运无人机
    subItems(jc.inv, inputs);
    addItems(jc.pending, demandOf(recipe.out || {}));
    try {
      jc.free = dss.drone.cargo(BLOCK).free;
    } catch (err4) {
      jc.free = Math.max(0, jc.free - needDrones);
    }
    jc.started += 1;
    return { ok: true, reason: 'ok' };
  }

  function idleMachines(jc, typeOrTypes) {
    var set = {};
    if (Array.isArray(typeOrTypes)) {
      for (var i = 0; i < typeOrTypes.length; i += 1) {
        set[typeOrTypes[i]] = true;
      }
    } else {
      set[typeOrTypes] = true;
    }
    var out = [];
    for (var j = 0; j < jc.st.buildings.length; j += 1) {
      var b = jc.st.buildings[j];
      if (!b.built || !set[b.type] || b.job) {
        continue;
      }
      out.push(b);
    }
    return out;
  }

  function partRecipeKey(partId, hullId) {
    if (partId === hullId) {
      return T.hullRecipeId ? T.hullRecipeId(partId) : null;
    }
    return T.moduleRecipeId ? T.moduleRecipeId(partId) : null;
  }

  function startAssemblerAsks(jc, kind) {
    var ship = jc.plan.ship;
    var asks = [];
    if (kind === 'parts' && ship.status === 'parts') {
      var keys = Object.keys(jc.partLeft);
      for (var i = 0; i < keys.length; i += 1) {
        var k = keys[i];
        if (num(jc.partLeft[k]) > 0) {
          var rk = partRecipeKey(k, ship.hullId);
          if (rk && recipeUnlocked(rk)) {
            asks.push({ key: rk, item: k, left: jc.partLeft, priority: 'part' });
          }
        }
      }
    } else if (kind === 'inter') {
      var ilist = jc.plan.inter;
      for (var j = 0; j < ilist.length; j += 1) {
        var it = ilist[j];
        if (num(jc.interLeft[it]) > 0 && recipeUnlocked(it)) {
          asks.push({ key: it, item: it, left: jc.interLeft, priority: 'inter' });
        }
      }
    } else if (kind === 'structure' || kind === 'electronics') {
      var key = kind;
      if (kind === 'structure' && num(jc.structLeft) > 0 && recipeUnlocked(key)) {
        asks.push({ key: key, item: key, left: null, priority: kind });
      } else if (kind === 'electronics' && num(jc.elecLeft) > 0 && recipeUnlocked(key)) {
        asks.push({ key: key, item: key, left: null, priority: kind });
      }
    }
    if (asks.length === 0) {
      return;
    }
    var machines = idleMachines(jc, 'assembler');
    for (var m = 0; m < machines.length; m += 1) {
      var machine = machines[m];
      if (machine.job) {
        continue;
      }
      var did = false;
      for (var a = 0; a < asks.length; a += 1) {
        var ask = asks[a];
        var b = asks[a].left;
        if (b && num(b[ask.item]) <= 0) {
          continue;
        }
        if (!b) {
          if (ask.key === 'structure' && jc.structLeft <= 0) {
            continue;
          }
          if (ask.key === 'electronics' && jc.elecLeft <= 0) {
            continue;
          }
        }
        // 电子件开工需要留有世界市场/工业的能量块底线
        if (ask.key === 'electronics') {
          var energyNow = num(jc.inv.energy_block) + num(jc.pending.energy_block);
          var commBuilt = num(jc.st.builtTypeCount.comm_station) > 0;
          var floor = commBuilt ? ENERGY_MARKET_FLOOR : 0;
          if (energyNow <= floor) {
            continue;
          }
        }
        var inputs = recipeInputs(ask.key, 'assembler');
        if (!hasAll(jc.inv, inputs)) {
          continue;
        }
        var r = tryStartJob(jc, machine, ask.key, { selectRecipe: true });
        if (r.ok) {
          if (b) {
            b[ask.item] = Math.max(0, num(b[ask.item]) - 1);
          } else if (ask.key === 'structure') {
            jc.structLeft = Math.max(0, jc.structLeft - 1);
          } else if (ask.key === 'electronics') {
            jc.elecLeft = Math.max(0, jc.elecLeft - 1);
          }
          did = true;
          break;
        }
        if (r.reason === 'no_drone' || r.reason === 'reserved' || r.reason === 'missing_items') {
          // 这个配方目前开不了，换下一个配方会改选配方；资源不够时不乱改，仅尝试下一个
          if (r.reason === 'no_drone' || r.reason === 'reserved') {
            // 无人机/预留不够时不再给同一台机器换配方
            break;
          }
        }
      }
      void did;
    }
  }

  function startResearchDataJobs(jc) {
    var plan = jc.plan;
    if (plan.dataLevel <= 0 || jc.dataLeft <= 0) {
      return;
    }
    var level = plan.dataLevel;
    var selected = 1;
    try {
      selected = T.getSelectedResearchDataLevel ? T.getSelectedResearchDataLevel() : 1;
    } catch (err) {
      selected = 1;
    }
    if (selected !== level) {
      try {
        var setRes = T.setResearchDataLevel(level);
        if (!setRes || !setRes.ok) {
          return;
        }
      } catch (err2) {
        return;
      }
    }
    var key = researchDataRecipeKey(level);
    var inputs = recipeInputs(key, 'research_station');
    var needed = 0;
    var boxes = {};
    for (var i = 0; i < jc.st.buildings.length; i += 1) {
      var b = jc.st.buildings[i];
      if (!b.built || b.job) {
        continue;
      }
      if (stationLevelOfType(b.type) < level) {
        continue;
      }
      if (stationLevelOfType(b.type) <= 0) {
        continue;
      }
      boxes[b.block + '|' + b.x + '|' + b.y] = b;
    }
    var keys = Object.keys(boxes);
    for (var k = 0; k < keys.length; k += 1) {
      if (jc.dataLeft <= 0) {
        break;
      }
      var machine = boxes[keys[k]];
      if (machine.job) {
        continue;
      }
      if (!hasAll(jc.inv, inputs)) {
        break;
      }
      needed = 1;
      void needed;
      var r = tryStartJob(jc, machine, key, { selectRecipe: false });
      if (r.ok) {
        jc.dataLeft = Math.max(0, jc.dataLeft - 1);
      } else if (r.reason === 'no_drone' || r.reason === 'reserved' || r.reason === 'not_working') {
        // 保持顺序，下一座研究站也不抢无人机
        break;
      }
    }
  }

  function startCommodityJobs(jc) {
    var plan = jc.plan;
    var nums = plan.nums;
    // 无人机工厂：补货运/工程无人机
    var pendingCargo = num(jc.pending.cargo_drone);
    var pendingWork = num(jc.pending.work_drone);
    var currentCargo = num(jc.st.cargo.total) + pendingCargo;
    var currentWork = num(jc.st.work.total) + pendingWork;
    var droneJobsNeeded = Math.max(0, Math.max(nums.cargoTarget - currentCargo, nums.workTarget - currentWork));
    if (droneJobsNeeded > 0) {
      var factories = idleMachines(jc, 'drone_factory');
      for (var i = 0; i < factories.length && droneJobsNeeded > 0; i += 1) {
        var r = tryStartJob(jc, factories[i], null, {});
        if (r.ok) {
          droneJobsNeeded -= 1;
          // 产出已在 jc.pending 里，更新 current 以减少本轮重复开工
          currentCargo += 1;
          currentWork += 1;
          if (r.ok) {
            // 保持 droneJobsNeeded 为剩余目标
            var need2 = Math.max(nums.cargoTarget - currentCargo, nums.workTarget - currentWork);
            droneJobsNeeded = Math.max(0, need2);
          }
        } else if (r.reason === 'no_drone' || r.reason === 'reserved' || r.reason === 'compute') {
          break;
        }
      }
    }
    // 金属冶炼炉：ore → metal，受金属上限与真实矿石库存限制
    var metalNow = num(jc.inv.metal) + num(jc.pending.metal);
    if (metalNow < METAL_CAP) {
      var smelters = idleMachines(jc, 'metal_smelter');
      for (var s = 0; s < smelters.length; s += 1) {
        if (num(jc.inv.ore) < 4) {
          break;
        }
        if (metalNow >= METAL_CAP) {
          break;
        }
        var rs = tryStartJob(jc, smelters[s], null, {});
        if (rs.ok) {
          metalNow += 2;
        } else if (rs.reason === 'no_drone' || rs.reason === 'reserved' || rs.reason === 'compute') {
          break;
        }
      }
    }
    // 小行星捕获器：产矿，受矿石上限限制
    var oreNow = num(jc.inv.ore) + num(jc.pending.ore);
    if (oreNow < ORE_CAP) {
      var catchers = idleMachines(jc, 'asteroid_catcher');
      for (var c = 0; c < catchers.length; c += 1) {
        if (oreNow + 4 > ORE_CAP) {
          break;
        }
        var rc = tryStartJob(jc, catchers[c], null, {});
        if (rc.ok) {
          oreNow += 4;
        } else if (rc.reason === 'no_drone' || rc.reason === 'reserved' || rc.reason === 'compute') {
          break;
        }
      }
    }
    // 精炼炉：有真实 rare_ore 时精炼 rare_metal（4→1，3 天）
    if (num(jc.inv.rare_ore) >= 4) {
      var refineries = idleMachines(jc, 'refinery');
      for (var rf = 0; rf < refineries.length; rf += 1) {
        if (num(jc.inv.rare_ore) < 4) {
          break;
        }
        var rr = tryStartJob(jc, refineries[rf], 'refinery_metal', { selectRecipe: true });
        if (rr.ok) {
          // jc.inv 已扣 rare_ore
        } else if (rr.reason === 'no_drone' || rr.reason === 'reserved' || rr.reason === 'compute') {
          break;
        }
      }
    }
  }

  function scheduleJobs(st, plan, initialReserve) {
    var jc = makeJobCtx(st, plan, initialReserve);
    // T4/T5 舰船在军用节点解锁后优先造件：T5 多舰要在探索/工业胜利前真实下水，别被后期研究无限压后
    var t5PartsFirst = plan.ship && plan.ship.status === 'parts'
      && (plan.ship.hullId === 'hull_t4_cn' || plan.ship.hullId === 'hull_t4_us'
        || plan.ship.hullId === 'hull_t5_cn' || plan.ship.hullId === 'hull_t5_us');
    if (t5PartsFirst) {
      startAssemblerAsks(jc, 'parts');
    }
    // 1) 当前活跃研究数据等级所需的阵营中间品（科技链优先，别让后续舰船部件把中间品/电子件吃光）
    startAssemblerAsks(jc, 'inter');
    // 2) 中间品所需的临界结构件与电子件
    var interAny = num(plan.interProduce.hive_core) + num(plan.interProduce.hive_matrix) + num(plan.interProduce.hive_singularity)
      + num(plan.interProduce.precision_component) + num(plan.interProduce.quantum_processor) + num(plan.interProduce.adaptive_shield_core);
    if (jc.structLeft > 0 && interAny > 0) {
      startAssemblerAsks(jc, 'structure');
    }
    if (jc.elecLeft > 0 && interAny > 0) {
      startAssemblerAsks(jc, 'electronics');
    }
    // 3) 研究数据（真实研究站 + 研究数据等级）
    startResearchDataJobs(jc);
    // 4) 当前船的船体/模块部件（真实装配厂配方；T5 已在上方优先；其它船在科技链之后）
    if (!t5PartsFirst) {
      startAssemblerAsks(jc, 'parts');
    }
    // 5) 无人机/冶炼/采集/精炼
    startCommodityJobs(jc);
    // 6) 其余结构件/电子件（部件/升级/下一建筑/世界层工业预留）
    startAssemblerAsks(jc, 'structure');
    startAssemblerAsks(jc, 'electronics');
    return jc;
  }

  // ===================== 维护 / 打包机开关 =====================

  function manageMaintenance(st) {
    var candidates = [];
    for (var i = 0; i < st.buildings.length; i += 1) {
      var b = st.buildings[i];
      if (!b.built) {
        continue;
      }
      var hpMax = 0;
      try {
        hpMax = num(dss.build.field(b.type, 'hp'));
      } catch (err) {
        hpMax = 0;
      }
      if (hpMax <= 0) {
        continue;
      }
      var here = addrOf(b);
      if (findTaskAt(st, 'maintain', here) || findTaskAt(st, 'upgrade', here)) {
        continue;
      }
      var curHp = typeof b.obj.hp === 'number' ? b.obj.hp : hpMax;
      if (curHp <= Math.ceil(hpMax / 2) || curHp <= 0) {
        candidates.push({ b: b, hp: curHp, hpMax: hpMax });
      }
    }
    candidates.sort(function (a, b2) {
      return a.hp - b2.hp;
    });
    var done = 0;
    for (var k = 0; k < candidates.length && done < MAX_MAINT_PER_TICK; k += 1) {
      var c = candidates[k];
      try {
        var res = dss.drone.maintain(addrOf(c.b));
        if (res && res.ok) {
          done += 1;
        }
      } catch (err2) { /* 下一天 */ }
    }
  }

  function managePackers(st) {
    var energy = num(st.inv.energy_block);
    for (var i = 0; i < st.buildings.length; i += 1) {
      var b = st.buildings[i];
      if (!b.built) {
        continue;
      }
      var pack = 0;
      try {
        pack = num(dss.build.field(b.type, 'pack'));
      } catch (err) {
        pack = 0;
      }
      if (pack <= 0) {
        continue;
      }
      var stop = b.obj && b.obj.stop ? b.obj.stop : {};
      var manualStopped = stop.manual === true;
      try {
        if (energy >= ENERGY_CAP && !manualStopped) {
          dss.build.setStop(addrOf(b), 'manual', true);
        } else if (energy < ENERGY_RESUME && manualStopped) {
          dss.build.setStop(addrOf(b), 'manual', false);
        }
      } catch (err2) { /* 忽略 */ }
    }
  }

  // ===================== 每日推进 =====================

  var lastTickError = null;

  function doTick() {
    if (!dss || !dss.time) {
      return null;
    }
    ensureAutoOff();
    collectReadyJobs();
    // 预先读取一次，给打包机/维护用
    var st0 = readState();
    managePackers(st0);
    manageMaintenance(st0);

    // 研究站升级（优先用真实研究数据，让更高等级数据尽快可产；首船前不升级，把金属留给船坞/船体模块）
    var st = readState();
    var plan = analyze(st);
    if (plan.fullMode && !plan.industryReserveActive && tryStationUpgrade(st, plan)) {
      st = readState();
      plan = analyze(st);
    }
    // 开始研究
    if (tryStartResearch(plan)) {
      st = readState();
      plan = analyze(st);
    }
    // 船坞组装
    if (tryStartAssembly(st, plan)) {
      st = readState();
      plan = analyze(st);
    }
    var reserve = 0;
    if (plan.fullMode) {
      // 首船后：生产作业优先吃真实原料（研究数据/结构件/电子件/中间品/船体部件），再生产/建造门槛，
      // 门槛暂时缺料（尤其缺研究数据）时允许用剩余资源补经济，避免“等一个升级把全基地饿死”。
      var wantFirst = plan.selection.next;
      if (wantFirst && wantFirst.type !== '__upgrade__') {
        var firstCost = buildingCost(wantFirst.type);
        if (hasAll(st.inv, firstCost)) {
          reserve = buildingCargoNeed(wantFirst.type, firstCost);
        }
      }
      scheduleJobs(st, plan, reserve);
      for (var fp = 0; fp < MAX_PLACEMENTS_PER_TICK; fp += 1) {
        st = readState();
        plan = analyze(st);
        var wantF = plan.selection.next;
        if (!wantF) {
          break;
        }
        var placedF = tryPlaceWant(st, plan, wantF);
        if (placedF.placed) {
          continue;
        }
        var isGateF = wantF.type === '__upgrade__' || wantF.tag === 'gate' || wantF.tag === 'boot';
        var growthF = plan.selection.nextGrowth;
        if (isGateF && growthF && growthF !== wantF
          && placedF.reason !== 'no_drone' && placedF.reason !== 'no_work_drone') {
          var placedG = tryPlaceWant(st, plan, growthF);
          if (placedG.placed) {
            continue;
          }
        }
        break;
      }
      return plan;
    }
    // 首船前竞速：建造（最多 2 座/日；材料/无人机不够则交给生产调度去补）→ 生产作业
    for (var p = 0; p < MAX_PLACEMENTS_PER_TICK; p += 1) {
      var placed = tryPlaceBuilding(st, plan);
      if (placed.placed) {
        st = readState();
        plan = analyze(st);
        reserve = 0;
        continue;
      }
      if (placed.reserve > 0) {
        reserve = placed.reserve;
      }
      break;
    }
    // 生产作业（手动 operate；auto 关掉避免超额；runtime 的 tick 仍会推进秒级计时）
    scheduleJobs(st, plan, reserve);
    return plan;
  }

  BRAIN.version = VERSION;
  BRAIN.__installed = true;
  BRAIN.tick = function () {
    try {
      lastTickError = null;
      var plan = doTick();
      return plan;
    } catch (err) {
      lastTickError = String(err && err.message ? err.message : err);
      if (typeof console !== 'undefined') {
        console.error('[R2.aiBrain] tick 出错', err);
      }
      return null;
    }
  };

  function phaseLabel(plan) {
    var p = playerInfo();
    var t3explore = p.culture === 'east' ? 'east_t3_deep_scan' : 'west_t3_info_network';
    var t4explore = p.culture === 'east' ? 'east_t4_deep_network' : 'west_t4_deep_observation';
    if (!T.isUnlocked('t2_basic_turrets') || !T.isUnlocked('t2_shipyard_hull') || !T.isUnlocked('t2_energy_storage') || !T.isUnlocked('t2_research_station_ii')) {
      return 't2';
    }
    var t2ship = false;
    var ships = builtShipsInfo();
    for (var i = 0; i < ships.length; i += 1) {
      if (ships[i] && ships[i].hullId === 'hull_t2_explorer') {
        t2ship = true;
        break;
      }
    }
    if (!t2ship) {
      return 't2_first_ship';
    }
    if (!T.isUnlocked(t3explore)) {
      return 't3';
    }
    if (builtTypeCountOf('comm_station') <= 0) {
      return 't3_comm_station';
    }
    if (!T.isUnlocked(t4explore)) {
      return 't4';
    }
    if (!T.isUnlocked(exploreNodeId())) {
      return 't5';
    }
    if (plan && plan.ship && plan.ship.status !== 'all_built') {
      return 't5_ships';
    }
    return 'final';
  }

  function builtTypeCountOf(type) {
    var n = 0;
    try {
      var list = dss.build.list({ block: BLOCK }) || [];
      for (var i = 0; i < list.length; i += 1) {
        if (list[i].type === type && dss.build.isBuilt(addrOf(list[i]))) {
          n += 1;
        }
      }
    } catch (err) {
      n = 0;
    }
    return n;
  }

  function statusSnapshot() {
    var st = null;
    var plan = null;
    try {
      st = readState();
      plan = analyze(st);
    } catch (err) {
      st = null;
      plan = null;
    }
    var ships = [];
    var rawShips = builtShipsInfo();
    for (var i = 0; i < rawShips.length; i += 1) {
      var s = rawShips[i];
      if (!s) {
        continue;
      }
      ships.push({
        id: s.id,
        hullId: s.hullId,
        tier: s.tier,
        moduleIds: Array.isArray(s.moduleIds) ? s.moduleIds.slice() : [],
        builtDay: s.builtDay,
      });
    }
    var buildings = [];
    if (st) {
      for (var bi = 0; bi < st.buildings.length; bi += 1) {
        var bd = st.buildings[bi];
        buildings.push({ type: bd.type, block: bd.block, x: bd.x, y: bd.y, built: bd.built });
      }
    }
    var inventory = {};
    try {
      inventory = B.networkInventory ? B.networkInventory() : (st ? st.inv : {});
    } catch (errInv) {
      inventory = st ? st.inv : {};
    }
    var techNodes = [];
    try {
      techNodes = T.getCompletedNodes ? T.getCompletedNodes() : [];
      if (!Array.isArray(techNodes)) {
        techNodes = Object.keys(techNodes || {});
      }
    } catch (err2) {
      techNodes = [];
    }
    var needs = plan && plan.marketNeeds ? plan.marketNeeds : {
      rare_ore: 0,
      rare_metal: 0,
      energy_block: 0,
      metal: 0,
      structure: 0,
      electronics: 0,
      ore: 0,
      hive_core: 0,
      precision_component: 0,
      hive_matrix: 0,
      quantum_processor: 0,
    };
    var projects = {
      industry: T.isUnlocked(industryNodeId()),
      exploration: T.isUnlocked(exploreNodeId()),
    };
    var tier = 1;
    try {
      tier = T.tier ? num(T.tier()) : 1;
      if (!(tier >= 1)) {
        tier = 1;
      }
    } catch (err3) {
      tier = 1;
    }
    var blockers = [];
    if (plan && Array.isArray(plan.blockers)) {
      for (var bl = 0; bl < plan.blockers.length; bl += 1) {
        var bk = plan.blockers[bl];
        if (bk && typeof bk === 'object' && typeof bk.code === 'string') {
          blockers.push(bk);
        }
      }
    }
    return {
      day: st ? st.day : (dss.time ? dss.time.day : 0),
      inventory: inventory,
      buildings: buildings,
      ships: ships,
      tech: {
        tier: tier,
        nodes: techNodes,
        projects: projects,
      },
      needs: needs,
      blockers: blockers,
    };
  }

  BRAIN.status = function () {
    try {
      return statusSnapshot();
    } catch (err) {
      return {
        day: dss.time ? dss.time.day : 0,
        inventory: {},
        buildings: [],
        ships: [],
        tech: { tier: 1, nodes: [], projects: { industry: false, exploration: false } },
        needs: {},
        blockers: [{ code: 'waiting_tick', detail: 'status_error: ' + String(err && err.message ? err.message : err) }],
      };
    }
  };

  if (typeof dss.on === 'function') {
    dss.on('day', function () {
      BRAIN.tick();
    });
  }
})();
