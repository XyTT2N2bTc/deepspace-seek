// @ts-check
// [模块职责] R2 船坞组装（r2-tech）：船体/模块设计校验、舰船战斗属性汇总、船坞开始/进度/完成/取消/查询；
//   通过 R1 任务系统（dss.task 种类 r2_ship_assembly）计时并保存进度，完成时生成舰船记录（存于 r2_tech 存档的 ships）。
// [公开接口]
//   R2.tech.listHulls([filter])、listModules([filter])、listShipModules()、getHull、getModule（数据模块）
//   R2.tech.validateDesign(design) / normalizeDesign / assemblyCost / shipCost / shipStats / getShipStats /
//           assemblyDays(hullId) / hullAssemblyDays(hullId) / shipBuildDays(hullId)
//   R2.tech.canAssemble(addr, design, opts) / checkShipBuild(...)
//   R2.tech.startAssembly(addr, design, opts)（别名 startShipBuild / buildShip）
//   R2.tech.shipyardAt(addr) / getAssembly(addr)（别名 assemblyAt）/ shipyardProgress(addr) / listAssemblies() / assemblyProgress(addr)
//   R2.tech.cancelAssembly(addr)（别名 cancelShipBuild）/ cancelAssemblyByTask(block, taskId)
//   R2.tech.completeAssembly(block, taskId, task)（任务到期处理，内部/测试用）
//   R2.tech.getShips() / getShip(id) / removeShip(id) / setShipSink(fn)
//   事件：dss.emit('r2_assembly_start' | 'r2_assembly_cancel' | 'r2_ship_built' | 'r2_ship_removed')
// [设计约定]
//   design = { hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic','module_survey_pod'] }
//   也可以直接传 (hullId, moduleIds) 两个参数；槽位必须填满（每个槽位数量与船体 slots 精确相等），不能用未解锁船体/模块。
//   组装消耗：船体物品 ×1 + 每个模块物品 ×1；从 opts.from（缺省＝船坞所在区块的虫洞核心）经 dss.wormhole.send 扣除。
//   完成时生成 ship：{ id, hullId, moduleIds, hullName, stats, shield, armor, maxShield, maxArmor, owner, culture,
//                     builtDay, shipyard:{block,x,y}, task, built:true }；同时事件与 shipSink 通知。
// [依赖] js/r2/r2-tech-data.js、js/r2/r2-tech-research.js（先加载）；base 的 shipyard 建筑（运行时检查，缺失返回 reason，不抛错）；
//        R1 的 dss.task/time/build/wormhole/item/uid/emit。base 未加载时船坞接口返回 no_shipyard，不崩溃。

(function () {
  'use strict';
  var root = globalThis;
  root.R2 = root.R2 || {};
  var T = root.R2.tech = root.R2.tech || {};
  var dss = root.dss || {};

  if (!T.hullDefs || !T.moduleDefs || !T.hullOrder || !T.moduleOrder) {
    console.error('[r2.tech] 缺少科技数据模块 js/r2/r2-tech-data.js，船坞模块不加载');
    return;
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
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
  function cultureOut(value) {
    if (value === 'east') {
      return 'cn';
    }
    if (value === 'west') {
      return 'us';
    }
    return value;
  }

  // ———————————————————————————— 设计规范化与校验 ————————————————————————————

  /** 把 {hullId, moduleIds} 或 (hullId, moduleIds) 规范成新对象。 */
  function normalizeDesign(design, maybeModules) {
    if (typeof design === 'string') {
      return {
        hullId: design,
        moduleIds: Array.isArray(maybeModules) ? maybeModules.slice() : [],
      };
    }
    if (design && typeof design === 'object') {
      var mid = design.moduleIds !== undefined ? design.moduleIds : design.modules;
      return {
        hullId: design.hullId !== undefined ? design.hullId : (design.hull !== undefined ? design.hull : design.hull_id),
        moduleIds: Array.isArray(mid) ? mid.slice() : [],
      };
    }
    return { hullId: null, moduleIds: [] };
  }
  T.normalizeDesign = function (design, maybeModules) {
    return normalizeDesign(design, maybeModules);
  };

  /** 组装要消耗的物品清单：{ [hullId]:1, [moduleId]:n, … }。 */
  function assemblyCost(design, maybeModules) {
    var d = normalizeDesign(design, maybeModules);
    var cost = {};
    if (typeof d.hullId === 'string' && d.hullId !== '') {
      cost[d.hullId] = 1;
    }
    for (var i = 0; i < d.moduleIds.length; i += 1) {
      var id = d.moduleIds[i];
      if (typeof id === 'string' && id !== '') {
        cost[id] = (cost[id] || 0) + 1;
      }
    }
    return cost;
  }
  T.assemblyCost = function (design, maybeModules) {
    return assemblyCost(design, maybeModules);
  };
  T.shipCost = T.assemblyCost;

  /**
   * 校验设计：船体/模块已登记、已解锁、模块能装舰、槽位数量与船体完全一致（必须填满）。
   * @returns {{ok:true, hullId:string, moduleIds:string[], hull:any, cost:Record<string,number>}
   *   | {ok:false, reason:string, hullId?:string, moduleId?:string, moduleIds?:string[], ...}}
   */
  T.validateDesign = function (design, maybeModules) {
    var d = normalizeDesign(design, maybeModules);
    var hull = T.getHull(d.hullId);
    if (!hull) {
      return { ok: false, reason: 'unknown_hull', hullId: d.hullId };
    }
    if (!T.isHullUnlocked(d.hullId)) {
      return { ok: false, reason: 'hull_locked', hullId: d.hullId, requiredNodes: T.hullUnlockNodes ? T.hullUnlockNodes(d.hullId) : [] };
    }
    var unknown = [];
    var notShip = [];
    var locked = [];
    var mods = [];
    for (var i = 0; i < d.moduleIds.length; i += 1) {
      var mid = d.moduleIds[i];
      var m = T.getModule(mid);
      if (!m) {
        unknown.push(mid);
        continue;
      }
      if (m.ship === false) {
        notShip.push(m.id);
        continue;
      }
      if (!T.isModuleUnlocked(mid)) {
        locked.push(mid);
      }
      mods.push(m);
    }
    if (unknown.length > 0) {
      return { ok: false, reason: 'unknown_module', hullId: d.hullId, moduleId: unknown[0], unknownModules: unknown };
    }
    if (notShip.length > 0) {
      return { ok: false, reason: 'module_not_ship', hullId: d.hullId, moduleId: notShip[0], modules: notShip };
    }
    if (locked.length > 0) {
      return { ok: false, reason: 'module_locked', hullId: d.hullId, moduleIds: locked, moduleId: locked[0] };
    }
    var counts = { engine: 0, weapon: 0, defense: 0, function: 0 };
    for (var j = 0; j < mods.length; j += 1) {
      var slot = mods[j].slot;
      if (!hasOwn(counts, slot)) {
        return { ok: false, reason: 'bad_module_slot', hullId: d.hullId, moduleId: mods[j].id, slot: slot };
      }
      counts[slot] += 1;
    }
    var want = hull.slots || { engine: 0, weapon: 0, defense: 0, function: 0 };
    var over = [];
    var missing = [];
    var slots = ['engine', 'weapon', 'defense', 'function'];
    for (var s = 0; s < slots.length; s += 1) {
      var key = slots[s];
      var have = counts[key] || 0;
      var need = want[key] || 0;
      if (have > need) {
        over.push({ slot: key, have: have, need: need });
      } else if (have < need) {
        missing.push({ slot: key, have: have, need: need });
      }
    }
    if (over.length > 0) {
      return { ok: false, reason: 'too_many_modules', hullId: d.hullId, overSlots: over, moduleIds: d.moduleIds.slice() };
    }
    if (missing.length > 0) {
      return { ok: false, reason: 'missing_modules', hullId: d.hullId, missingSlots: missing, moduleIds: d.moduleIds.slice() };
    }
    return {
      ok: true,
      hullId: d.hullId,
      moduleIds: d.moduleIds.slice(),
      hull: hull,
      cost: assemblyCost(d),
    };
  };

  // ———————————————————————————— 舰船属性汇总（space 用） ————————————————————————————

  /** 一条武器模块的战斗属性（space 直接消费）。 */
  function weaponRecord(m) {
    var shots = m.shots || 1;
    var damage = m.damage || 0;
    var salvo = damage * shots;
    var energy = m.attackType === 'energy';
    var cooldown = m.cooldown || 0;
    return {
      moduleId: m.id,
      name: m.name,
      slot: m.slot,
      category: m.category || (m.slot === 'defense' ? 'defense' : 'weapon'),
      attackType: m.attackType,
      damageType: m.attackType,
      damage: damage,
      shots: shots,
      salvoDamage: salvo,
      damagePerSecond: cooldown > 0 ? salvo / cooldown : 0,
      range: m.range || 0,
      cooldown: cooldown,
      arc: m.arc || 0,
      arcDegrees: m.arc || 0,
      pd: !!m.pd,
      canIntercept: !!m.pd,
      interceptable: m.interceptable === undefined ? !energy : !!m.interceptable,
      tracking: m.tracking || 'none',
      instant: m.instant === undefined ? energy : !!m.instant,
      projectile: !(m.instant === undefined ? energy : !!m.instant),
      turret: !!m.turret || m.arc === 360,
      vsShield: energy ? 1.5 : 0.75,
      vsArmor: energy ? 0.75 : 1.5,
      ship: m.ship !== false,
    };
  }

  /**
   * 汇总一艘船的战斗/探索属性。shipStats(hullId, moduleIds) 或 shipStats({hullId, moduleIds})。
   * 不要求已解锁；未知船体返回 null。返回字段：
   *   hullId, moduleIds, name, tier, culture, slotLayout,
   *   maxShield/shieldMax（船体基础盾 + 防御模块 shieldBonus）, maxArmor/armorMax（船体基础甲）,
   *   shield, armor（新船当前值＝最大值）, baseShield, baseArmor, shieldBonus,
   *   speed（船体 speed × 引擎 speedMultiplier）, baseSpeed, fuel, cargo, scan,
   *   weapons（全部攻击模块，含功能槽无人机舱；每条见 weaponRecord）、pointDefense（pd 为真的子集）、
   *   weaponCount（非点防武器数）、dps（全部武器 salvoDamage/cooldown 之和）、engineModules/defenseModules/functionModules。
   */
  T.shipStats = function (hullIdOrDesign, maybeModules) {
    var d = normalizeDesign(hullIdOrDesign, maybeModules);
    var hull = T.getHull(d.hullId);
    if (!hull) {
      return null;
    }
    var shieldBonus = 0;
    var speedMult = 1;
    var fuelBonus = 0;
    var cargoBonus = 0;
    var scanBonus = 0;
    var weapons = [];
    var engines = [];
    var defenses = [];
    var functions = [];
    var resolved = [];
    for (var i = 0; i < d.moduleIds.length; i += 1) {
      var m = T.getModule(d.moduleIds[i]);
      if (!m) {
        continue;
      }
      resolved.push(m.id);
      if (m.shieldBonus) {
        shieldBonus += m.shieldBonus;
      }
      if (m.fuelBonus) {
        fuelBonus += m.fuelBonus;
      }
      if (m.cargoBonus) {
        cargoBonus += m.cargoBonus;
      }
      if (m.scanBonus) {
        scanBonus += m.scanBonus;
      }
      if (m.slot === 'engine') {
        engines.push(m.id);
        speedMult *= m.speedMultiplier || 1;
      } else if (m.slot === 'defense') {
        defenses.push(m.id);
      } else if (m.slot === 'function') {
        functions.push(m.id);
      }
      if (m.attackType) {
        weapons.push(weaponRecord(m));
      }
    }
    var pointDefense = [];
    var dps = 0;
    var weaponCount = 0;
    for (var w = 0; w < weapons.length; w += 1) {
      dps += weapons[w].damagePerSecond;
      if (weapons[w].pd) {
        pointDefense.push(weapons[w]);
      } else {
        weaponCount += 1;
      }
    }
    var maxShield = hull.baseShield + shieldBonus;
    var maxArmor = hull.baseArmor;
    return {
      hullId: hull.id,
      moduleIds: resolved,
      name: hull.name,
      tier: hull.tier,
      culture: cultureOut(hull.culture),
      slotLayout: hull.slotLayout.slice(),
      slots: cloneJson(hull.slots),
      maxShield: maxShield,
      shieldMax: maxShield,
      maxArmor: maxArmor,
      armorMax: maxArmor,
      shield: maxShield,
      armor: maxArmor,
      baseShield: hull.baseShield,
      baseArmor: hull.baseArmor,
      shieldBonus: shieldBonus,
      speed: hull.speed * speedMult,
      baseSpeed: hull.speed,
      speedMultiplier: speedMult,
      fuel: hull.fuel + fuelBonus,
      fuelBonus: fuelBonus,
      cargo: hull.cargo + cargoBonus,
      cargoBonus: cargoBonus,
      scan: hull.scan + scanBonus,
      scanBonus: scanBonus,
      weapons: weapons,
      pointDefense: pointDefense,
      weaponCount: weaponCount,
      dps: dps,
      engineModules: engines,
      defenseModules: defenses,
      functionModules: functions,
    };
  };
  T.getShipStats = T.shipStats;
  T.computeShipStats = T.shipStats;

  // ———————————————————————————— 船体/模块列表（UI/space） ————————————————————————————

  /** 船体列表；filter 可传 {tier, culture('cn'|'us'|'shared'|'east'|'west'), unlocked:boolean}。 */
  T.listHulls = function (filter) {
    var f = filter || {};
    var out = [];
    var wantCulture = f.culture === undefined ? null : (f.culture === 'cn' ? 'east' : f.culture === 'us' ? 'west' : f.culture);
    for (var i = 0; i < T.hullOrder.length; i += 1) {
      var h = T.hullDefs[T.hullOrder[i]];
      if (f.tier !== undefined && h.tier !== f.tier) {
        continue;
      }
      if (wantCulture !== null && h.culture !== wantCulture) {
        continue;
      }
      var unlocked = T.isHullUnlocked ? T.isHullUnlocked(h.id) : false;
      if (f.unlocked !== undefined && unlocked !== !!f.unlocked) {
        continue;
      }
      var rid = T.hullRecipeId ? T.hullRecipeId(h.id) : null;
      out.push(Object.assign({}, h, {
        culture: cultureOut(h.culture),
        cultureKey: h.culture,
        itemId: h.id,
        recipeId: rid,
        recipe: rid && dss.recipe && typeof dss.recipe.get === 'function' ? dss.recipe.get(rid) : null,
        unlocked: unlocked,
        assemblyDays: T.assemblyDays ? T.assemblyDays(h.id) : h.assemblyDays,
        assemblyCost: assemblyCost({ hullId: h.id, moduleIds: [] }),
      }));
    }
    return out;
  };

  /**
   * 模块列表；filter 可传 {slot, category, culture, tier, unlocked:boolean, ship:boolean}。
   * ship:true 只列可装舰模块（排除 module_auto_cannon_basic）。
   */
  T.listModules = function (filter) {
    var f = filter || {};
    var out = [];
    var wantCulture = f.culture === undefined ? null : (f.culture === 'cn' ? 'east' : f.culture === 'us' ? 'west' : f.culture);
    for (var i = 0; i < T.moduleOrder.length; i += 1) {
      var m = T.moduleDefs[T.moduleOrder[i]];
      if (f.slot !== undefined && m.slot !== f.slot) {
        continue;
      }
      if (f.category !== undefined && m.category !== f.category) {
        continue;
      }
      if (f.tier !== undefined && m.tier !== f.tier) {
        continue;
      }
      if (wantCulture !== null && m.culture !== wantCulture) {
        continue;
      }
      if (f.ship !== undefined) {
        var canShip = m.ship !== false;
        if (canShip !== !!f.ship) {
          continue;
        }
      }
      var unlocked = T.isModuleUnlocked ? T.isModuleUnlocked(m.id) : false;
      if (f.unlocked !== undefined && unlocked !== !!f.unlocked) {
        continue;
      }
      var rid = T.moduleRecipeId ? T.moduleRecipeId(m.id) : null;
      out.push(Object.assign({}, m, {
        culture: cultureOut(m.culture),
        cultureKey: m.culture,
        itemId: m.id,
        recipeId: rid,
        recipe: rid && dss.recipe && typeof dss.recipe.get === 'function' ? dss.recipe.get(rid) : null,
        unlocked: unlocked,
      }));
    }
    return out;
  };
  T.listShipModules = function (filter) {
    return T.listModules(Object.assign({}, filter || {}, { ship: true }));
  };

  // ———————————————————————————— 船坞与任务 ————————————————————————————

  var TASK_KIND = 'r2_ship_assembly';

  /** 是不是船坞建筑类型：shipyard、shipyard_*，或 base 在定义上写 shipyard:true。 */
  function isShipyardType(type) {
    if (typeof type !== 'string') {
      return false;
    }
    if (type === 'shipyard' || type.indexOf('shipyard_') === 0) {
      return true;
    }
    if (dss.build && typeof dss.build.known === 'function' && dss.build.known(type) && typeof dss.build.field === 'function' && dss.build.field(type, 'shipyard') === true) {
      return true;
    }
    return false;
  }

  /** 地址上的船坞建筑记录（dss.build.get 形状）；不是船坞/没有返回 null。 */
  function shipyardRecord(addr) {
    if (!dss.build || typeof dss.build.get !== 'function' || typeof dss.build.known !== 'function') {
      return null;
    }
    var g;
    try {
      g = dss.build.get(addr);
    } catch (err) {
      return null;
    }
    if (!g || !dss.build.known(g.type) || !isShipyardType(g.type)) {
      return null;
    }
    return g;
  }
  T.shipyardAt = function (addr) {
    return shipyardRecord(addr);
  };

  function activeTasksAt(block, x, y) {
    if (!dss.task || typeof dss.task.list !== 'function') {
      return [];
    }
    try {
      return dss.task.list(block, { kind: TASK_KIND, at: [x, y] });
    } catch (err) {
      return [];
    }
  }

  function progressOfTask(t) {
    if (dss.task && typeof dss.task.elapsed === 'function') {
      return dss.task.elapsed(t.startDay, t.endDay);
    }
    var span = t.endDay - t.startDay;
    var today = dss.time && typeof dss.time.day === 'number' ? dss.time.day : t.startDay;
    return span > 0 ? Math.min(1, Math.max(0, (today - t.startDay) / span)) : 1;
  }

  function assemblyInfo(block, t) {
    var data = t.data || {};
    var hullId = data.hullId || null;
    var moduleIds = Array.isArray(data.moduleIds) ? data.moduleIds.slice() : [];
    var today = dss.time && typeof dss.time.day === 'number' ? dss.time.day : t.startDay;
    return {
      taskId: t.id,
      block: block,
      hullId: hullId,
      hullName: T.getHull(hullId) ? T.getHull(hullId).name : '',
      moduleIds: moduleIds,
      startDay: t.startDay,
      endDay: t.endDay,
      days: t.endDay - t.startDay,
      start: t.startDay,
      end: t.endDay,
      progress: progressOfTask(t),
      remainingDays: Math.max(0, t.endDay - today),
      cost: assemblyCost({ hullId: hullId, moduleIds: moduleIds }),
      leaderId: data.leaderId || null,
      culture: data.culture || null,
      shipyard: {
        block: block,
        x: t.at[0],
        y: t.at[1],
      },
    };
  }

  /** 某船坞当前组装信息；没有返回 null。 */
  T.getAssembly = function (addr) {
    var g = shipyardRecord(addr);
    if (!g) {
      return null;
    }
    var tasks = activeTasksAt(g.block, g.x, g.y);
    return tasks.length > 0 ? assemblyInfo(g.block, tasks[0]) : null;
  };
  T.assemblyAt = T.getAssembly;
  /** 某船坞当前组装进度 0..1；没有返回 null。 */
  T.assemblyProgress = function (addr) {
    var info = T.getAssembly(addr);
    return info ? info.progress : null;
  };
  /** 船坞 UI 查询：返回组装信息对象（同 getAssembly），没有返回 null。 */
  T.shipyardProgress = function (addr) {
    return T.getAssembly(addr);
  };
  /** 全部进行中的船坞组装（所有区块）。 */
  T.listAssemblies = function () {
    if (!dss.task || typeof dss.task.all !== 'function') {
      return [];
    }
    var tasks = dss.task.all({ kind: TASK_KIND });
    var out = [];
    for (var i = 0; i < tasks.length; i += 1) {
      out.push(assemblyInfo(tasks[i].block, tasks[i]));
    }
    return out;
  };

  /** 当前科技效果下的船坞组装天数（GPT 工具链/生成式产线等减少时间）。 */
  function assemblyDays(hullId) {
    var hull = T.getHull(hullId);
    if (!hull) {
      return 0;
    }
    var eff = T.getEffects ? T.getEffects() : {};
    var reduction = Number(eff.build_time_reduction || 0) + Number(eff.hull_assembly_time_reduction || 0);
    reduction = Math.max(0, Math.min(0.95, reduction));
    return Math.max(1, Math.ceil((hull.assemblyDays || 1) * (1 - reduction)));
  }
  T.assemblyDays = assemblyDays;
  T.hullAssemblyDays = assemblyDays;
  T.shipBuildDays = assemblyDays;

  /**
   * 检查设计能否在指定船坞开工（不扣材料）：返回 {ok:true, site, hullId, moduleIds, cost, days, from}
   * 或 {ok:false, reason}。reason: no_shipyard / not_ready / not_working / busy / unknown_hull / hull_locked /
   *   unknown_module / module_not_ship / module_locked / too_many_modules / missing_modules / no_source /
   *   source_not_core / missing_items / freight / wormhole_unavailable。
   * opts = { from: 虫洞核心地址 }；不传 from 则用船坞所在区块的核心。
   */
  function checkAssembly(addr, design, opts) {
    var spec = normalizeDesign(design);
    var valid = T.validateDesign(spec);
    if (!valid.ok) {
      return valid;
    }
    var g = shipyardRecord(addr);
    if (!g) {
      return { ok: false, reason: 'no_shipyard' };
    }
    var site = { block: g.block, x: g.x, y: g.y };
    if (typeof dss.build.isBuilt === 'function' && !dss.build.isBuilt(site)) {
      return { ok: false, reason: 'not_ready', site: site };
    }
    if (typeof dss.build.isWorking === 'function' && !dss.build.isWorking(site)) {
      return { ok: false, reason: 'not_working', site: site };
    }
    var existing = activeTasksAt(site.block, site.x, site.y);
    if (existing.length > 0) {
      return { ok: false, reason: 'busy', site: site, task: existing[0].id };
    }
    if (!dss.wormhole || typeof dss.wormhole.send !== 'function') {
      return { ok: false, reason: 'wormhole_unavailable', site: site };
    }
    var o = opts || {};
    var from = o.from || (o.block && Number.isInteger(o.x) && Number.isInteger(o.y) ? { block: o.block, x: o.x, y: o.y } : null);
    if (!from && typeof dss.wormhole.coreOf === 'function') {
      from = dss.wormhole.coreOf(site.block);
    }
    var cost = assemblyCost(spec);
    if (Object.keys(cost).length > 0) {
      if (!from) {
        return { ok: false, reason: 'no_source', site: site };
      }
      try {
        if (typeof dss.wormhole.isCore !== 'function' || !dss.wormhole.isCore(from)) {
          return { ok: false, reason: 'source_not_core', site: site, cost: cost, source: from };
        }
      } catch (err) {
        return { ok: false, reason: 'source_not_core', site: site, cost: cost, source: from };
      }
      var dry = dss.wormhole.send(from, { block: site.block }, cost, { purpose: 'ship_assembly', dryRun: true });
      if (!dry.ok) {
        return { ok: false, reason: dry.reason, site: site, cost: cost, source: from };
      }
    }
    return {
      ok: true,
      site: site,
      hullId: valid.hullId,
      moduleIds: valid.moduleIds,
      cost: cost,
      days: assemblyDays(valid.hullId),
      from: from,
      hull: valid.hull,
    };
  }
  T.canAssemble = function (addr, design, opts) {
    return checkAssembly(addr, design, opts);
  };
  T.checkShipBuild = T.canAssemble;

  /**
   * 开始船坞组装：校验设计/解锁/船坞/材料 → dss.wormhole.send 扣船体与模块物品 → 排 r2_ship_assembly 任务。
   * @returns {{ok:true, task:string, block:string, x:number, y:number, hullId:string, moduleIds:string[],
   *            days:number, startDay:number, endDay:number, cost:Record<string,number>} | {ok:false, reason:string}}
   */
  T.startAssembly = function (addr, design, opts) {
    var check = checkAssembly(addr, design, opts);
    if (!check.ok) {
      return check;
    }
    if (!dss.task || typeof dss.task.add !== 'function') {
      return { ok: false, reason: 'tasks_unavailable' };
    }
    var paid = dss.wormhole.send(check.from, { block: check.site.block }, check.cost, { purpose: 'ship_assembly' });
    if (!paid.ok) {
      return { ok: false, reason: paid.reason, site: check.site };
    }
    var startDay = dss.time && typeof dss.time.day === 'number' ? dss.time.day : 0;
    var endDay = startDay + check.days;
    var p = T.getPlayer ? T.getPlayer() : { leaderId: null, culture: null };
    var fromData = check.from ? { block: check.from.block, x: check.from.x, y: check.from.y } : null;
    var taskId;
    try {
      taskId = dss.task.add(check.site.block, {
        kind: TASK_KIND,
        at: [check.site.x, check.site.y],
        days: check.days,
        data: {
          hullId: check.hullId,
          moduleIds: check.moduleIds,
          from: fromData,
          leaderId: p.leaderId || null,
          culture: p.culture || null,
        },
      });
    } catch (err) {
      // 排任务失败：材料已扣，立刻退回来源核心（放不下就报错，避免卡死）。
      var back = check.from ? dss.build.container(check.from) : null;
      if (back) {
        dss.item.addMany(back, check.cost);
      }
      console.error('[r2.tech] 船坞排任务失败，材料已退回', err);
      return { ok: false, reason: 'task_failed' };
    }
    if (dss.emit) {
      dss.emit('r2_assembly_start', {
        block: check.site.block,
        x: check.site.x,
        y: check.site.y,
        task: taskId,
        hullId: check.hullId,
        moduleIds: check.moduleIds.slice(),
        cost: check.cost,
        days: check.days,
        startDay: startDay,
        endDay: endDay,
      });
    }
    return {
      ok: true,
      task: taskId,
      block: check.site.block,
      x: check.site.x,
      y: check.site.y,
      hullId: check.hullId,
      moduleIds: check.moduleIds.slice(),
      days: check.days,
      startDay: startDay,
      endDay: endDay,
      cost: check.cost,
    };
  };
  T.startShipBuild = T.startAssembly;
  T.buildShip = T.startAssembly;

  /** 任务到期（r2_ship_assembly 的 done）：生成舰船记录并交给 shipSink / 事件，返回 true 让 R1 删任务。 */
  T.completeAssembly = function (block, taskId, task) {
    var data = task && task.data ? task.data : {};
    var hull = T.getHull(data.hullId);
    if (!hull || !Array.isArray(data.moduleIds)) {
      console.error('[r2.tech] 船坞任务数据不完整，跳过造船：' + String(data.hullId));
      return true;
    }
    var moduleIds = data.moduleIds.slice();
    var stats = T.shipStats(data.hullId, moduleIds);
    var player = T.getPlayer ? T.getPlayer() : { leaderId: null, culture: null };
    var ship = {
      id: dss.uid ? dss.uid('ship') : ('ship_' + Date.now()),
      hullId: data.hullId,
      hullName: hull.name,
      tier: hull.tier,
      moduleIds: moduleIds,
      stats: stats,
      shield: stats ? stats.maxShield : 0,
      armor: stats ? stats.maxArmor : 0,
      maxShield: stats ? stats.maxShield : 0,
      maxArmor: stats ? stats.maxArmor : 0,
      owner: data.leaderId || player.leaderId || null,
      culture: data.culture || player.culture || null,
      builtDay: dss.time && typeof dss.time.day === 'number' ? dss.time.day : 0,
      shipyard: { block: block, x: task.at[0], y: task.at[1] },
      task: taskId,
      built: true,
    };
    if (!T.state || typeof T.state !== 'object') {
      T.state = { version: 1, culture: null, leaderId: null, completed: {}, current: null, selectedDataLevel: 1, ships: [] };
    }
    if (!Array.isArray(T.state.ships)) {
      T.state.ships = [];
    }
    T.state.ships.push(ship);
    if (dss.emit) {
      dss.emit('r2_ship_built', {
        shipId: ship.id,
        block: block,
        x: task.at[0],
        y: task.at[1],
        task: taskId,
        hullId: ship.hullId,
        moduleIds: ship.moduleIds.slice(),
        ship: cloneJson(ship),
      });
    }
    if (typeof T._shipSink === 'function') {
      try {
        T._shipSink(cloneJson(ship));
      } catch (err) {
        console.error('[r2.tech] 船坞 shipSink 出错', err);
      }
    }
    return true;
  };

  /** 注册舰船完成回调（world/space 可把造好的船接走）；传 null 清除。 */
  T.setShipSink = function (fn) {
    T._shipSink = typeof fn === 'function' ? fn : null;
    return !!T._shipSink;
  };

  /** 已造舰船列表（本模块存档里的建造记录；world 可另存活动舰状态）。 */
  T.getShips = function () {
    return T.state && Array.isArray(T.state.ships) ? T.state.ships.slice() : [];
  };
  /** 按 ID 取舰船记录；没有返回 null。 */
  T.getShip = function (shipId) {
    var ships = T.state && Array.isArray(T.state.ships) ? T.state.ships : [];
    for (var i = 0; i < ships.length; i += 1) {
      if (ships[i] && ships[i].id === shipId) {
        return ships[i];
      }
    }
    return null;
  };
  /** 从建造记录里移除一艘船（舰毁/交 world 后清理用）；返回是否找到。 */
  T.removeShip = function (shipId) {
    var ships = T.state && Array.isArray(T.state.ships) ? T.state.ships : [];
    for (var i = 0; i < ships.length; i += 1) {
      if (ships[i] && ships[i].id === shipId) {
        ships.splice(i, 1);
        if (dss.emit) {
          dss.emit('r2_ship_removed', { shipId: shipId });
        }
        return true;
      }
    }
    return false;
  };

  function refundBestEffort(block, task, reason) {
    var data = task && task.data ? task.data : {};
    var cost = assemblyCost({ hullId: data.hullId, moduleIds: Array.isArray(data.moduleIds) ? data.moduleIds : [] });
    var target = null;
    if (data.from && dss.wormhole && typeof dss.wormhole.isCore === 'function' && dss.wormhole.isCore(data.from)) {
      target = data.from;
    } else if (typeof dss.wormhole.coreOf === 'function') {
      target = dss.wormhole.coreOf(block);
    }
    var refunded = {};
    var destroyed = {};
    if (target && dss.build && typeof dss.build.container === 'function') {
      var box = dss.build.container(target);
      if (box) {
        var left = dss.item.addMany(box, cost);
        for (var id in cost) {
          if (hasOwn(cost, id)) {
            var lost = left[id] || 0;
            if (cost[id] - lost > 0) {
              refunded[id] = cost[id] - lost;
            }
            if (lost > 0) {
              destroyed[id] = lost;
            }
          }
        }
      }
    }
    return { refunded: refunded, destroyed: destroyed, target: target };
  }

  function cancelTask(block, taskId) {
    if (!dss.task || typeof dss.task.get !== 'function' || typeof dss.task.cancel !== 'function') {
      return { ok: false, reason: 'tasks_unavailable' };
    }
    var task = dss.task.get(block, taskId);
    if (!task || task.kind !== TASK_KIND) {
      return { ok: false, reason: 'no_assembly' };
    }
    var data = task.data || {};
    var cost = assemblyCost({ hullId: data.hullId, moduleIds: Array.isArray(data.moduleIds) ? data.moduleIds : [] });
    var target = null;
    if (data.from && dss.wormhole && typeof dss.wormhole.isCore === 'function' && dss.wormhole.isCore(data.from)) {
      target = data.from;
    } else if (typeof dss.wormhole.coreOf === 'function') {
      target = dss.wormhole.coreOf(block);
    }
    if (!target) {
      return { ok: false, reason: 'no_source' };
    }
    var box = dss.build.container(target);
    if (!box) {
      return { ok: false, reason: 'no_source' };
    }
    var overflow = dss.item.addMany(box, cost, { dryRun: true });
    if (Object.keys(overflow).length > 0) {
      return { ok: false, reason: 'no_room', overflow: overflow };
    }
    dss.item.addMany(box, cost);
    dss.task.cancel(block, taskId, 'cancel');
    var targetAddr = { block: target.block, x: target.x, y: target.y };
    if (dss.emit) {
      dss.emit('r2_assembly_cancel', {
        block: block,
        task: taskId,
        hullId: data.hullId || null,
        moduleIds: Array.isArray(data.moduleIds) ? data.moduleIds.slice() : [],
        reason: 'cancel',
        refunded: cost,
        target: targetAddr,
      });
    }
    return { ok: true, task: taskId, refunded: cost, target: targetAddr };
  }

  /** 取消某船坞当前的组装：材料退回来源核心（放不下则拒绝且保留任务）。 */
  T.cancelAssembly = function (addr) {
    var g = shipyardRecord(addr);
    if (!g) {
      return { ok: false, reason: 'no_shipyard' };
    }
    var tasks = activeTasksAt(g.block, g.x, g.y);
    if (tasks.length === 0) {
      return { ok: false, reason: 'no_assembly' };
    }
    return cancelTask(g.block, tasks[0].id);
  };
  T.cancelShipBuild = T.cancelAssembly;
  T.cancelAssemblyByTask = function (block, taskId) {
    return cancelTask(block, taskId);
  };

  // ———————————————————————————— R1 衔接：任务种类与锚取消退款 ————————————————————————————

  if (dss.task && typeof dss.task.register === 'function' && (typeof dss.task.known !== 'function' || !dss.task.known(TASK_KIND))) {
    dss.task.register(TASK_KIND, {
      anchored: true,
      done: function (block, id, task) {
        return T.completeAssembly(block, id, task);
      },
    });
  }

  // 船坞被拆时 R1 调 dss.task.cancel(..., 'anchor')，R1 会先删任务再发 taskcancel；
  // 这里包一层 dss.task.cancel，在删除前拿到 data，删除后把材料退回来源核心（尽力而为）。
  if (dss.task && typeof dss.task.cancel === 'function' && !dss.task._r2TechCancelWrapped) {
    var originalCancel = dss.task.cancel;
    dss.task.cancel = function (block, id, reason) {
      var snapshot = null;
      if (reason === 'anchor' && typeof dss.task.get === 'function') {
        try {
          snapshot = dss.task.get(block, id);
        } catch (err) {
          snapshot = null;
        }
      }
      var result = originalCancel.apply(this, arguments);
      if (result && snapshot && snapshot.kind === TASK_KIND) {
        var refund = refundBestEffort(block, snapshot, reason);
        if (dss.emit) {
          dss.emit('r2_assembly_cancel', {
            block: block,
            task: id,
            hullId: snapshot.data ? snapshot.data.hullId : null,
            moduleIds: snapshot.data && Array.isArray(snapshot.data.moduleIds) ? snapshot.data.moduleIds.slice() : [],
            reason: 'anchor',
            refunded: refund.refunded,
            destroyed: refund.destroyed,
          });
        }
      }
      return result;
    };
    dss.task._r2TechCancelWrapped = true;
  }
})();
