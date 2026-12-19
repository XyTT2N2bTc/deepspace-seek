// [模块职责] R2 世界层：8 领袖对局、星图/航道/迷雾、跃迁/扫描/登陆、数据库核心与修复终端、AI 经济/科技/舰队/外交、市场、三线胜利；持久化到 dss.save 的 r2_world。
// [公开接口] 见文末 R2.world.* 与文件顶部的 API 汇总注释；给 UI/space/base/tech 的主要入口：
//   R2.world.leaders（8 领袖静态数组）、R2.world.leaderInfo(id)、R2.world.start(playerLeaderId, mapSize, {seed?})、R2.world.hasGame()、R2.world.playerLeader()
//   R2.world.visibleMap(leaderId?)、R2.world.currentSystem(leaderId?)、R2.world.jump(enemy? ...)（通用 jump(leaderId,toSystemId)，玩家便捷 playerJump(toSystemId)）
//   R2.world.enterSystem、scan、land、pickupCore、depositCore、refuel、ship、enableShip、syncShip
//   R2.world.relation/relations/offerAlliance/breakAlliance/declareWar/offerPeace/proposals/respondProposal
//   R2.world.market/marketPrice/marketBuy/marketSell、R2.world.terminal/buildTerminal、R2.world.cores、victory、victoryProgress
//   R2.world.reportBattle、attackColony、destroyCore、destroyTerminal、destroyShip、visibleTargets、hostileContacts、colonyDefense、shipPower
//   R2.world.syncTech/hasTech/borrowedTech/unlockProject/startIndustryProject/projects、R2.world.tick
// [覆盖与扩展点] 数值在 R2.world.cfg；运行时包裹 dss.build.place 只拦 database_terminal 的“每领袖最多 1 座”；其余全部只读 dss.*。
// [本棒未写的档] 无（AI 的基地/电力/研究/科技/船坞/舰船/终端/核心建造由真实 R2.ai 实例内的 base/tech+brain 完成，世界层只同步与执行地图/外交/市场/战斗抽象；玩家基地生产/科技树/2D 战斗由 base/tech/space 负责）。
// [依赖] js/r2/r2-world-data.js 必须先加载；dss.time（day/month）、dss.save（登记 r2_world）、dss.item、可选 dss.build/dss.place/dss.wormhole/dss.grid。
// 载入期只做定义、登记与挂钩，不碰 document/window/localStorage/requestAnimationFrame。

(function () {
  'use strict';

  const root = globalThis;
  root.R2 = root.R2 || {};
  const W = (root.R2.world = root.R2.world || {});
  const DATA = root.R2.worldData;
  if (!DATA) {
    throw new Error('[R2.world] 缺少 js/r2/r2-world-data.js，请先加载它');
  }
  const dss = root.dss || {};
  const cfg = (W.cfg = W.cfg || {});

  // 数据索引
  const LEADER_DEF = {};
  for (const l of DATA.leaders) LEADER_DEF[l.id] = l;
  const MARKET_GOODS = {};
  for (const g of DATA.marketGoods) MARKET_GOODS[g.id] = g;
  const MARKET_IDS = Object.keys(MARKET_GOODS);
  const SIZE_BY_PLAYERS = { 2: 'small', 4: 'medium', 8: 'large' };
  const SIZE_PLAYERS = { small: 2, medium: 4, large: 8 };
  const SIZE_ALIASES = { small: 'small', medium: 'medium', large: 'large', s: 'small', m: 'medium', l: 'large' };

  /** 深拷贝（JSON 往返；undefined 原样返回）。 */
  function clone(x) {
    return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
  }

  /** 取当前游戏日（dss.time.day）；没有时间为 0。 */
  function today() {
    return dss && dss.time && Number.isInteger(dss.time.day) ? dss.time.day : 0;
  }

  /** 安全发事件（dss.emit 存在时）。 */
  function fire(name, payload) {
    if (dss && typeof dss.emit === 'function') {
      try {
        dss.emit(name, payload || {});
      } catch (err) {
        if (typeof console !== 'undefined') {
          console.warn('[R2.world] 事件处理出错：' + name, err);
        }
      }
    }
  }

  // —— 全局状态 ——
  /** 对局状态（唯一可序列化状态；save/load 整体存取）。 */
  let S = emptyState();

  function emptyState() {
    return {
      version: 1,
      started: false,
      seed: 0,
      sizeId: null,
      playerId: null,
      startDay: 0,
      seq: 0,
      activeLeaders: [],
      order: [],
      map: { sizeId: null, seed: 0, systems: {}, lanes: {} },
      pois: {},
      colonies: {},
      leaders: {},
      cores: {},
      terminals: {},
      relations: {},
      proposals: [],
      proposalSeq: 0,
      market: { pressure: {}, trades: [], lastDay: 0 },
      winner: null,
      playerDefeated: false,
      rngState: 1,
      flags: { r1: false },
      lastTickDay: -1,
    };
  }

  function normalizeSize(mapSize) {
    if (Object.prototype.hasOwnProperty.call(SIZE_BY_PLAYERS, mapSize)) {
      return SIZE_BY_PLAYERS[mapSize];
    }
    if (typeof mapSize === 'string' && Object.prototype.hasOwnProperty.call(SIZE_ALIASES, mapSize)) {
      return SIZE_ALIASES[mapSize];
    }
    throw new RangeError('[R2.world] mapSize 只支持 2/4/8 或 small/medium/large：' + String(mapSize));
  }

  function detectR1() {
    return !!(dss.place && dss.build && dss.wormhole && typeof dss.place.has === 'function' && dss.place.has('station_core'));
  }

  // —— 随机数（地图生成用局部 PRNG；对局中用可存档的 LCG 状态）——
  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function nextRandom() {
    S.rngState = (Math.imul(S.rngState, 1664525) + 1013904223) >>> 0;
    return S.rngState / 4294967296;
  }
  function shuffle(arr, rnd) {
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rnd() * (i + 1));
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }
  function pick(rnd, arr) {
    return arr[Math.floor(rnd() * arr.length) % arr.length];
  }

  // —— 基础查找 ——
  function activeLeaderIdList() {
    return S.activeLeaders.slice();
  }
  function getLeader(id) {
    return Object.prototype.hasOwnProperty.call(S.leaders, id) ? S.leaders[id] : null;
  }
  function requireLeader(id) {
    const l = getLeader(id);
    if (!l) {
      throw new Error('[R2.world] 未知或未参战的领袖：' + String(id));
    }
    return l;
  }
  function requireStarted() {
    if (!S.started) {
      throw new Error('[R2.world] 对局尚未开始，请先 R2.world.start(playerLeaderId, mapSize)');
    }
  }
  function isPlayer(id) {
    return id === S.playerId;
  }
  function leaderLabel(id) {
    const d = LEADER_DEF[id];
    return d ? d.name : String(id);
  }
  function systemList() {
    return Object.keys(S.map.systems).map(function (id) { return S.map.systems[id]; });
  }
  function laneList() {
    return Object.keys(S.map.lanes).map(function (id) { return S.map.lanes[id]; });
  }
  function coloniesOf(id) {
    return Object.keys(S.colonies).map(function (k) { return S.colonies[k]; }).filter(function (c) { return c.owner === id; });
  }
  function coreColonies(id) {
    return coloniesOf(id).filter(function (c) { return c.hasCore; });
  }
  function coreCount(id) {
    const l = getLeader(id);
    // AI 的世界核心数只看真实实例 wormhole_core 数量（初始的 1 是设计给每位领袖的起始核心，实例就绪后由真实数量覆盖）。
    if (l && l.ai) return typeof l.realCoreCount === 'number' ? l.realCoreCount : 0;
    return coreColonies(id).length;
  }
  function colonyByBlock(block) {
    for (const k of Object.keys(S.colonies)) {
      if (S.colonies[k].block === block) return S.colonies[k];
    }
    return null;
  }
  function colonyByPoi(poiId) {
    for (const k of Object.keys(S.colonies)) {
      if (S.colonies[k].poiId === poiId) return S.colonies[k];
    }
    return null;
  }
  function laneBetween(a, b) {
    for (const id of Object.keys(S.map.lanes)) {
      const lane = S.map.lanes[id];
      if ((lane.a === a && lane.b === b) || (lane.a === b && lane.b === a)) return lane;
    }
    return null;
  }
  function lanternOf(lane, from) {
    return lane.a === from ? lane.b : lane.a;
  }
  /** 玩家便捷：取默认领袖（参数省略时用玩家）。 */
  function actor(id) {
    return id === undefined || id === null ? S.playerId : id;
  }
  function newId(prefix) {
    S.seq += 1;
    return prefix + '_' + S.seq;
  }

  // —— 地图内容生成辅助 ——
  function planetResources(type) {
    if (type === 'rock' || type === 'lava' || type === 'desert') return ['ore', 'rare_ore'];
    if (type === 'ice' || type === 'barren') return ['ore'];
    if (type === 'gas') return ['rare_ore'];
    if (type === 'ocean') return ['rare_ore', 'ore'];
    if (type === 'habitable') return ['ore', 'rare_metal'];
    return ['ore'];
  }
  function signalName(kind) {
    const names = { wreck: '残骸', ruin: '远古遗迹', cache: '资源缓存', nest: '敌对巢穴', anomaly: '异常信号' };
    return names[kind] || '未知信号';
  }
  function addPoi(poi) {
    const full = Object.assign(
      { id: null, systemId: null, kind: 'planet', variant: null, name: '', signal: false, planetType: null, resources: [], spriteId: 'poi_unknown', coreId: null, homeLeaderId: null, colonyId: null },
      poi
    );
    S.pois[full.id] = full;
    const sys = S.map.systems[full.systemId];
    if (sys && !sys.poiIds.includes(full.id)) sys.poiIds.push(full.id);
    return full;
  }

  function makeLeaderState(def, homeSystem) {
    return {
      id: def.id,
      name: def.name,
      title: def.title,
      culture: def.culture,
      cultureName: def.cultureName,
      homePort: def.homePort,
      imageId: def.imageId,
      markerId: def.markerId,
      colorId: def.colorId,
      personality: clone(def.personality),
      ai: def.id !== S.playerId,
      homeSystem,
      homePoi: null,
      homeColony: null,
      eliminated: false,
      colonies: [],
      ship: {
        id: 'ship_' + def.id,
        active: false,
        destroyed: false,
        system: homeSystem,
        jumping: null,
        cargo: {},
        cargoCap: cfg.shipCargoCap,
        fuel: 0,
        fuelCap: cfg.shipFuelCap,
        attack: cfg.shipAttackBase,
        defense: cfg.shipDefenseBase,
        rebuildDay: null,
        sourceShipId: null,
        retiredShipIds: [],
        hullId: null,
        moduleIds: [],
      },
      tech: { tier: DATA.initialTechTier, points: 0, finalPoints: 0, final: false, nodes: {}, unique: [] },
      projects: { industry: false, exploration: false },
      industry: { active: false, progress: 0, needed: cfg.industryDays, startedDay: null, doneDay: null },
      // 仅玩家 world-only/旧兼容使用 leader.res；AI 的资源只来自真实 R2.ai 实例库存，初始为空。
      res: def.id === S.playerId ? clone(DATA.initialResources) : {},
      realCoreCount: 0,
      aiReady: false,
      map: { knownSystems: [], knownLanes: [], visited: [], scanned: [], knownPois: [] },
      met: {},
      commStations: 0,
      terminalId: null,
    };
  }

  /** 初始知识：母星系已访问，已知母星系的行星与相邻航道/相邻星系（相邻星系未访问）；未知信号不揭示。 */
  function initKnowledge(l) {
    const home = l.homeSystem;
    l.map.knownSystems = [home];
    l.map.visited = [home];
    const sys = S.map.systems[home];
    for (const laneId of sys.laneIds) {
      l.map.knownLanes.push(laneId);
      const other = lanternOf(S.map.lanes[laneId], home);
      if (!l.map.knownSystems.includes(other)) l.map.knownSystems.push(other);
    }
    for (const poiId of sys.poiIds) {
      const poi = S.pois[poiId];
      if (poi && poi.kind === 'planet') l.map.knownPois.push(poiId);
    }
    if (l.homePoi) l.map.knownPois.push(l.homePoi);
  }

  function addUnique(arr, value) {
    if (!arr.includes(value)) {
      arr.push(value);
      return true;
    }
    return false;
  }

  // —— 盟友与视野（所有共享视野都按需计算，解除同盟即失效）——
  function relationsOf(id) {
    const out = {};
    for (const key of Object.keys(S.relations)) {
      const r = S.relations[key];
      if (r.a === id) out[r.b] = r.status;
      else if (r.b === id) out[r.a] = r.status;
    }
    return out;
  }
  function allyIdsOf(id) {
    const out = [];
    for (const key of Object.keys(S.relations)) {
      const r = S.relations[key];
      if (r.status !== 'ally') continue;
      if (r.a === id) out.push(r.b);
      else if (r.b === id) out.push(r.a);
    }
    return out;
  }
  function effectiveKnowledge(leaderId) {
    const l = requireLeader(leaderId);
    const systems = new Set(l.map.knownSystems);
    const lanes = new Set(l.map.knownLanes);
    const pois = new Set(l.map.knownPois);
    const scanned = new Set(l.map.scanned);
    const visited = new Set(l.map.visited);
    const met = new Set(Object.keys(l.met));
    for (const allyId of allyIdsOf(leaderId)) {
      const a = getLeader(allyId);
      if (!a || a.eliminated) continue;
      met.add(allyId);
      for (const s of a.map.knownSystems) systems.add(s);
      for (const s of a.map.knownLanes) lanes.add(s);
      for (const s of a.map.knownPois) pois.add(s);
      for (const s of a.map.scanned) scanned.add(s);
      for (const s of a.map.visited) visited.add(s);
      for (const s of Object.keys(a.met)) met.add(s);
    }
    met.delete(leaderId);
    return { systems, lanes, pois, scanned, visited, met };
  }
  function knowsLane(leaderId, laneId) {
    return effectiveKnowledge(leaderId).lanes.has(laneId);
  }
  function poiSystemKnown(leaderId, poiId) {
    return effectiveKnowledge(leaderId).pois.has(poiId);
  }

  /** 进入/发现一个星系：揭示行星与相连航道（相邻星系为已知但未访问）；visit=true 记入 visited 并触发相遇。 */
  function discoverSystem(leaderId, systemId, visit) {
    const l = requireLeader(leaderId);
    const sys = S.map.systems[systemId];
    if (!sys) return { ok: false, reason: 'no_system' };
    const before = { systems: l.map.knownSystems.length, lanes: l.map.knownLanes.length, pois: l.map.knownPois.length };
    addUnique(l.map.knownSystems, systemId);
    const newLanes = [];
    const newSystems = [];
    for (const laneId of sys.laneIds) {
      if (addUnique(l.map.knownLanes, laneId)) newLanes.push(laneId);
      const other = lanternOf(S.map.lanes[laneId], systemId);
      if (addUnique(l.map.knownSystems, other)) newSystems.push(other);
      // 相邻星系只登记存在；不揭示其行星/信号
      void other;
    }
    const newPois = [];
    for (const poiId of sys.poiIds) {
      const poi = S.pois[poiId];
      if (!poi) continue;
      if (poi.signal) continue; // 未知信号须扫描
      if (addUnique(l.map.knownPois, poiId)) newPois.push(poiId);
    }
    let metNew = [];
    if (visit) {
      addUnique(l.map.visited, systemId);
      metNew = meetAt(leaderId, systemId);
    }
    emitDiscover(leaderId, systemId, visit, newLanes, newSystems, newPois);
    void before;
    return { ok: true, newLanes, newSystems, newPois, metNew };
  }

  function emitDiscover(leaderId, systemId, visit, newLanes, newSystems, newPois) {
    fire('r2_world_discover', { leaderId, systemId, visited: !!visit, newLanes: newLanes.slice(), newSystems: newSystems.slice(), newPois: newPois.slice() });
    if (leaderId === S.playerId && (newLanes.length || newSystems.length || newPois.length)) {
      fire('r2_world_alert', { leaderId, kind: 'discover', systemId });
    }
  }

  /** 扫描：揭示该系统全部信号/资源信息；需要旗舰队在场，或拥有该星系殖民地（殖民地传感器）。 */
  function scanSystem(leaderId, systemId, fromApi) {
    const l = requireLeader(leaderId);
    const sys = S.map.systems[systemId];
    if (!sys) return { ok: false, reason: 'no_system' };
    if (!l.map.visited.includes(systemId)) return { ok: false, reason: 'not_visited' };
    const newPois = [];
    for (const poiId of sys.poiIds) {
      if (addUnique(l.map.knownPois, poiId)) newPois.push(poiId);
    }
    const firstScan = addUnique(l.map.scanned, systemId);
    fire('r2_world_scan', { leaderId, systemId, newPois: newPois.slice(), first: firstScan });
    if (leaderId === S.playerId && newPois.length) {
      fire('r2_world_alert', { leaderId, kind: 'scan', systemId, newPois: newPois.slice() });
    }
    void fromApi;
    return { ok: true, systemId, newPois, scanned: true };
  }

  function meetAt(leaderId, systemId) {
    const met = [];
    for (const otherId of S.activeLeaders) {
      if (otherId === leaderId) continue;
      const o = getLeader(otherId);
      if (!o || o.eliminated) continue;
      let present = false;
      if (o.ship.active && !o.ship.jumping && o.ship.system === systemId) present = true;
      for (const cid of o.colonies) {
        const c = S.colonies[cid];
        if (c && c.systemId === systemId) {
          present = true;
          break;
        }
      }
      if (present) {
        const fresh = meetPair(leaderId, otherId, systemId);
        if (fresh) met.push(otherId);
      }
    }
    return met;
  }
  function meetPair(a, b, systemId) {
    const la = getLeader(a);
    const lb = getLeader(b);
    if (!la || !lb || a === b) return false;
    const fresh = !la.met[b] || !lb.met[a];
    la.met[b] = true;
    lb.met[a] = true;
    if (fresh) {
      fire('r2_world_meet', { a, b, systemId: systemId || (la.ship.system === lb.ship.system ? la.ship.system : null), day: today() });
      if (a === S.playerId || b === S.playerId) {
        fire('r2_world_alert', { leaderId: S.playerId, kind: 'meet', other: a === S.playerId ? b : a });
      }
    }
    return fresh;
  }
  function meetAllPair(a, b) {
    return meetPair(a, b, null);
  }

  // —— 知识视图 ——
  function sanitizePoi(poi, eff) {
    const out = {
      id: poi.id,
      systemId: poi.systemId,
      kind: poi.kind,
      variant: poi.variant,
      name: poi.name,
      planetType: poi.planetType,
      spriteId: poi.spriteId,
      signal: poi.signal,
      detected: true,
      resources: eff.scanned.has(poi.systemId) ? poi.resources.slice() : [],
      scanned: eff.scanned.has(poi.systemId),
    };
    if (poi.homeLeaderId) out.homeLeaderId = poi.homeLeaderId;
    if (poi.coreId) {
      out.coreId = poi.coreId;
      const core = S.cores[poi.coreId];
      out.coreLocation = core ? core.location : null;
    }
    if (poi.colonyId) {
      const col = S.colonies[poi.colonyId];
      out.colonyId = col ? col.id : null;
      out.colonyOwner = col ? col.owner : null;
      out.hasCore = col ? col.hasCore : false;
    }
    return out;
  }

  function visibleMap(leaderId) {
    const id = actor(leaderId);
    requireStarted();
    const l = requireLeader(id);
    const eff = effectiveKnowledge(id);
    const systems = [];
    for (const sid of eff.systems) {
      const sys = S.map.systems[sid];
      if (!sys) continue;
      systems.push({
        id: sys.id,
        name: sys.name,
        x: sys.x,
        y: sys.y,
        star: sys.star,
        visited: eff.visited.has(sid),
        homeLeaderId: eff.visited.has(sid) ? sys.homeLeaderId : null,
      });
    }
    const lanes = [];
    for (const laneId of eff.lanes) {
      const lane = S.map.lanes[laneId];
      if (lane) lanes.push(clone(lane));
    }
    const pois = [];
    for (const poiId of eff.pois) {
      const poi = S.pois[poiId];
      if (poi) pois.push(sanitizePoi(poi, eff));
    }
    const leaders = Array.from(eff.met).filter(function (x) { return !!getLeader(x) && !requireLeader(x).eliminated; });
    return {
      leaderId: id,
      day: today(),
      systems,
      lanes,
      pois,
      leaders,
      scannedSystems: Array.from(eff.scanned),
      visitedSystems: Array.from(eff.visited),
    };
  }

  /** 可见目标：星图上能看到的殖民地、舰船、数据库核心（含所在星系）。给 space/UI。 */
  function visibleTargets(leaderId) {
    const id = actor(leaderId);
    requireStarted();
    const l = requireLeader(id);
    const eff = effectiveKnowledge(id);
    const vis = visibleMap(id);
    const colonies = [];
    const ships = [];
    const cores = [];
    const mySystem = l.ship.active && !l.ship.jumping ? l.ship.system : null;
    const sensorSystems = new Set(eff.visited);
    for (const cid of l.colonies) {
      const c = S.colonies[cid];
      if (c) sensorSystems.add(c.systemId);
    }
    for (const cid of Object.keys(S.colonies)) {
      const c = S.colonies[cid];
      if (!c || !c.owner) continue;
      if (!eff.visited.has(c.systemId)) continue;
      const owner = getLeader(c.owner);
      const out = clone(c);
      out.defense = colonyDefense(c.id);
      out.inMySensor = true;
      out.atWar = relationStatus(id, c.owner) === 'war';
      colonies.push(out);
    }
    for (const otherId of S.activeLeaders) {
      if (otherId === id) continue;
      const o = getLeader(otherId);
      if (!o || o.eliminated || !o.ship.active) continue;
      if (o.ship.jumping) continue;
      // 舰船只有在本方舰船或殖民地所在星系才能被看到
      if (!sensorSystems.has(o.ship.system)) continue;
      const out = clone(o.ship);
      out.owner = otherId;
      out.atWar = relationStatus(id, otherId) === 'war';
      out.inMySystem = mySystem === o.ship.system;
      ships.push(out);
    }
    for (const coreId of Object.keys(S.cores)) {
      const core = S.cores[coreId];
      if (core.location === 'site') {
        if (!eff.systems.has(core.systemId)) continue;
        if (!eff.pois.has(core.poiId)) continue;
        cores.push(clone(core));
      } else if (core.location === 'loose') {
        if (!eff.visited.has(core.systemId)) continue;
        cores.push(clone(core));
      } else if (core.location === 'terminal') {
        const t = S.terminals[core.holder];
        if (t && eff.met.has(core.holder)) {
          const out = clone(core);
          out.terminalSystem = t.systemId;
          cores.push(out);
        }
      } else if (core.location === 'ship') {
        const o = getLeader(core.holder);
        if (o && o.ship.active && sensorSystems.has(o.ship.system) && eff.met.has(core.holder)) {
          const out = clone(core);
          out.carrierSystem = o.ship.system;
          cores.push(out);
        }
      }
    }
    return { leaderId: id, systems: vis.systems, lanes: vis.lanes, pois: vis.pois, colonies, ships, cores, leaders: vis.leaders };
  }

  /** 同星系敌对目标（给 space 生成实体）；默认玩家。 */
  function hostileContacts(leaderId) {
    const id = actor(leaderId);
    const l = requireLeader(id);
    const eff = effectiveKnowledge(id);
    const result = { leaderId: id, systemId: l.ship.active && !l.ship.jumping ? l.ship.system : null, ships: [], colonies: [], cores: [] };
    if (!result.systemId) return result;
    const sysId = result.systemId;
    for (const otherId of S.activeLeaders) {
      if (otherId === id) continue;
      const o = getLeader(otherId);
      if (!o || o.eliminated) continue;
      if (relationStatus(id, otherId) !== 'war') continue;
      if (o.ship.active && !o.ship.jumping && o.ship.system === sysId && eff.met.has(otherId)) {
        const out = clone(o.ship);
        out.owner = otherId;
        out.attack = shipPower(otherId);
        result.ships.push(out);
      }
      for (const cid of o.colonies) {
        const c = S.colonies[cid];
        if (c && c.systemId === sysId) {
          const out = clone(c);
          out.defense = colonyDefense(c.id);
          result.colonies.push(out);
        }
      }
    }
    for (const coreId of Object.keys(S.cores)) {
      const core = S.cores[coreId];
      if (core.systemId === sysId && core.location !== 'ship' && core.location !== 'terminal') result.cores.push(clone(core));
    }
    return result;
  }

  // —— 新局入口 ——
  /**
   * 开一局新对局。playerLeaderId 为 8 领袖之一；mapSize 为 2/4/8 或 small/medium/large；opts.seed 可复现地图。
   * 不重置 R1 时间/地点/基地，R1 新开局由 base/R1 负责；本函数只重置世界层。
   */
  W.start = function (playerLeaderId, mapSize, opts) {
    const def = LEADER_DEF[playerLeaderId];
    if (!def) {
      throw new TypeError('[R2.world] 未知领袖 ID：' + String(playerLeaderId));
    }
    const sizeId = normalizeSize(mapSize);
    const size = DATA.mapSizes[sizeId];
    const o = opts || {};
    const seed = Number.isInteger(o.seed) ? o.seed >>> 0 : ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0);
    const rnd = makeRng(seed);
    S = emptyState();
    S.seed = seed;
    S.sizeId = sizeId;
    S.startDay = today();
    S.playerId = playerLeaderId;
    S.started = true;
    S.rngState = (seed ^ 0x9e3779b9) >>> 0;
    S.flags.r1 = detectR1();
    S.map.sizeId = sizeId;
    S.map.seed = seed;

    // 参战领袖：玩家 + 随机抽选 (人数-1) 个 AI
    const others = DATA.leaders.map(function (x) { return x.id; }).filter(function (x) { return x !== playerLeaderId; });
    shuffle(others, rnd);
    const aiIds = others.slice(0, size.players - 1);
    S.activeLeaders = [playerLeaderId].concat(aiIds);
    S.order = S.activeLeaders.slice();

    // 星系
    const n = size.systems;
    const names = shuffle(DATA.systemNames.slice(), rnd);
    for (let i = 0; i < n; i += 1) {
      const id = 'sys_' + (i + 1);
      const angle = (i / n) * Math.PI * 2 + rnd() * 0.5;
      const radius = 120 + rnd() * 220;
      S.map.systems[id] = {
        id,
        name: names[i % names.length],
        x: Math.round(Math.cos(angle) * radius),
        y: Math.round(Math.sin(angle) * radius),
        star: pick(rnd, ['yellow', 'red', 'blue', 'white']),
        poiIds: [],
        laneIds: [],
        homeLeaderId: null,
        homePoiId: null,
      };
    }
    const sysIds = Object.keys(S.map.systems);

    // 航道：先连成树保证连通，再补随机边到目标条数
    const seenEdges = {};
    let laneNo = 0;
    function addLane(a, b) {
      if (!a || !b || a === b) return false;
      const key = a < b ? a + '|' + b : b + '|' + a;
      if (seenEdges[key]) return false;
      seenEdges[key] = true;
      laneNo += 1;
      const id = 'lane_' + laneNo;
      const fuel = rnd() < cfg.laneFuelOnes ? 1 : 2;
      const days = cfg.laneDaysMin + Math.floor(rnd() * (cfg.laneDaysMax - cfg.laneDaysMin + 1));
      S.map.lanes[id] = { id, a, b, fuel, days, blockedBy: null };
      S.map.systems[a].laneIds.push(id);
      S.map.systems[b].laneIds.push(id);
      return true;
    }
    for (let i = 1; i < n; i += 1) {
      addLane(sysIds[i], sysIds[Math.floor(rnd() * i)]);
    }
    let guard = 0;
    while (laneNo < size.lanes && guard < 600) {
      guard += 1;
      addLane(sysIds[Math.floor(rnd() * n)], sysIds[Math.floor(rnd() * n)]);
    }

    // 母星系：玩家固定 sys_1，AI 随机分流否则
    const restIdx = [];
    for (let i = 1; i < n; i += 1) restIdx.push(i);
    shuffle(restIdx, rnd);
    const homeSys = {};
    homeSys[playerLeaderId] = sysIds[0];
    for (let k = 0; k < aiIds.length; k += 1) homeSys[aiIds[k]] = sysIds[restIdx[k]];
    for (const lid of S.activeLeaders) {
      const sid = homeSys[lid];
      S.map.systems[sid].homeLeaderId = lid;
      S.leaders[lid] = makeLeaderState(LEADER_DEF[lid], sid);
    }

    // 7 处神龛/遗迹：7 个不同的非母星系
    const nonHome = sysIds.filter(function (sid) { return S.map.systems[sid].homeLeaderId === null; });
    shuffle(nonHome, rnd);
    const shrineSystems = nonHome.slice(0, cfg.coresTotal);
    let shrineNo = 0;
    for (const sid of shrineSystems) {
      shrineNo += 1;
      const isRuin = shrineNo % 2 === 0;
      const poiId = 'poi_shrine_' + shrineNo;
      addPoi({
        id: poiId,
        systemId: sid,
        kind: 'shrine',
        variant: isRuin ? 'ruin' : 'shrine',
        name: (isRuin ? '远古遗迹 ' : '深空神龛 ') + shrineNo,
        signal: true,
        planetType: null,
        resources: [],
        spriteId: isRuin ? 'poi_ruin' : 'poi_shrine',
        coreId: 'db_core_' + shrineNo,
      });
      S.cores['db_core_' + shrineNo] = {
        id: 'db_core_' + shrineNo,
        poiId,
        systemId: sid,
        location: 'site',
        holder: null,
        colonyId: null,
        terminalId: null,
      };
    }

    // 行星与普通信号
    let poiNo = 0;
    const planetTypes = ['rock', 'ice', 'gas', 'ocean', 'desert', 'lava', 'habitable'];
    for (const sid of sysIds) {
      const sys = S.map.systems[sid];
      if (sys.homeLeaderId) {
        const ld = LEADER_DEF[sys.homeLeaderId];
        const ptype = ld.homePort === 'orbital_station' ? 'gas' : 'rock';
        const homePoiId = 'poi_home_' + sys.homeLeaderId;
        addPoi({
          id: homePoiId,
          systemId: sid,
          kind: 'planet',
          name: sys.name + '主星',
          signal: false,
          planetType: ptype,
          resources: planetResources(ptype),
          spriteId: 'poi_planet_' + ptype,
          homeLeaderId: sys.homeLeaderId,
        });
        sys.homePoiId = homePoiId;
      }
      if (rnd() < (sys.homeLeaderId ? 0.45 : 0.55)) {
        const ptype = pick(rnd, planetTypes);
        poiNo += 1;
        addPoi({
          id: 'poi_' + poiNo,
          systemId: sid,
          kind: 'planet',
          name: pick(rnd, DATA.planetNames) + ' ' + poiNo,
          signal: false,
          planetType: ptype,
          resources: planetResources(ptype),
          spriteId: 'poi_planet_' + ptype,
        });
      }
      if (rnd() < (sys.homeLeaderId ? 0.15 : 0.3)) {
        const k = pick(rnd, ['wreck', 'ruin', 'cache', 'nest', 'anomaly']);
        poiNo += 1;
        addPoi({
          id: 'poi_' + poiNo,
          systemId: sid,
          kind: k,
          name: signalName(k) + ' ' + poiNo,
          signal: true,
          planetType: null,
          resources: [],
          spriteId: 'poi_' + k,
        });
      }
    }

    // 母港殖民地（玩家挂 station_core；AI 的世界母港殖民地对应真实实例 station_core 核心）
    for (const lid of S.activeLeaders) {
      const l = S.leaders[lid];
      const sys = S.map.systems[l.homeSystem];
      const poi = S.pois[sys.homePoiId];
      const cid = 'colony_home_' + lid;
      const c = {
        id: cid,
        owner: lid,
        poiId: poi.id,
        systemId: sys.id,
        name: poi.name + '母港殖民地',
        kind: 'home',
        homePort: l.homePort,
        // 玩家母港核心来自真实 R1 station_core；AI 的世界核心只由真实 R2.ai 实例 wormhole_core 同步（实例 ready 前为 false）。
        hasCore: lid === S.playerId,
        coreLost: false,
        block: lid === S.playerId && S.flags.r1 ? 'station_core' : null,
        terminalId: null,
        settledDay: S.startDay,
        defenseBonus: 0,
      };
      S.colonies[cid] = c;
      poi.colonyId = cid;
      l.homeColony = cid;
      l.homePoi = poi.id;
      l.colonies = [cid];
    }

    for (const lid of S.activeLeaders) initKnowledge(S.leaders[lid]);

    const summary = {
      ok: true,
      seed: S.seed,
      sizeId,
      mapSize: size.players,
      playerId: playerLeaderId,
      leaders: S.activeLeaders.slice(),
      homeSystem: S.map.systems[homeSys[playerLeaderId]].id,
      homeSystemName: S.map.systems[homeSys[playerLeaderId]].name,
      homePort: def.homePort,
      systems: sysIds.length,
      lanes: laneNo,
      cores: Object.keys(S.cores).length,
      startDay: S.startDay,
    };
    fire('r2_world_start', clone(summary));
    refreshPlayerTech();
    return summary;
  };
  W.newGame = function (playerLeaderId, mapSize, opts) {
    return W.start(playerLeaderId, mapSize, opts);
  };
  W.startNewGame = W.newGame;
  W.hasGame = function () {
    return !!(S.started && S.playerId);
  };
  W.playerLeader = function () {
    return S.started ? S.playerId : null;
  };

  // —— 静态内容查询 ——
  W.leaders = clone(DATA.leaders);
  W.leaderInfo = function (id) {
    if (id === undefined || id === null) id = S.playerId;
    const def = LEADER_DEF[id];
    return def ? clone(def) : null;
  };
  W.catalog = function () {
    return clone(DATA.leaders);
  };
  W.mapSizes = function () {
    return clone(DATA.mapSizes);
  };
  W.victoryLines = function () {
    return clone(DATA.victoryLines);
  };
  W.state = function () {
    return clone(S);
  };
  W.isStarted = function () {
    return !!S.started;
  };
  W.activeLeaders = function () {
    return S.activeLeaders.slice();
  };
  W.leader = function (id) {
    const l = getLeader(id === undefined || id === null ? S.playerId : id);
    return l ? clone(l) : null;
  };
  W.leaderState = W.leader;
  W.system = function (id) {
    const sys = S.map.systems[id];
    return sys ? clone(sys) : null;
  };
  W.lane = function (id) {
    const lane = S.map.lanes[id];
    return lane ? clone(lane) : null;
  };
  W.poi = function (id) {
    const poi = S.pois[id];
    return poi ? clone(poi) : null;
  };
  W.systems = function () {
    return clone(systemList());
  };
  W.lanes = function () {
    return clone(laneList());
  };
  W.map = function () {
    return { sizeId: S.sizeId, seed: S.seed, systems: clone(S.map.systems), lanes: clone(S.map.lanes), pois: clone(S.pois) };
  };
  W.visibleMap = function (leaderId) {
    return visibleMap(leaderId);
  };
  W.visibleLeaders = function (leaderId) {
    const id = actor(leaderId);
    requireStarted();
    return Array.from(effectiveKnowledge(id).met).filter(function (x) { return !!getLeader(x) && !requireLeader(x).eliminated; });
  };
  W.visibleTargets = function (leaderId) {
    return visibleTargets(leaderId);
  };
  W.hostileContacts = function (leaderId) {
    return hostileContacts(leaderId);
  };
  W.currentSystem = function (leaderId) {
    const l = requireLeader(actor(leaderId));
    return l.ship.jumping ? l.ship.jumping.to : l.ship.system;
  };
  W.systemsCount = function () {
    return Object.keys(S.map.systems).length;
  };

  // —— 舰船与移动 ——
  W.ship = function (leaderId) {
    const l = requireLeader(actor(leaderId));
    return clone(l.ship);
  };
  W.shipCargo = function (leaderId) {
    const l = requireLeader(actor(leaderId));
    return clone(l.ship.cargo);
  };
  function cargoTotal(ship) {
    let n = 0;
    for (const k of Object.keys(ship.cargo)) n += ship.cargo[k];
    return n;
  }
  function setShipCargo(ship, itemId, n) {
    if (n > 0) ship.cargo[itemId] = n;
    else delete ship.cargo[itemId];
  }

  function shipHomeSystem(l) {
    if (l.homeColony && S.colonies[l.homeColony] && S.colonies[l.homeColony].owner === l.id) return l.homeSystem;
    const c = coreColonies(l.id)[0];
    return c ? c.systemId : null;
  }

  /** 激活/重建舰船（tech/space 在船造好时调用）。opts 可带 fuel/cargoCap/fuelCap/attack/defense/system。 */
  function enableShip(leaderId, opts) {
    const l = requireLeader(leaderId);
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    const o = opts || {};
    const base = shipHomeSystem(l);
    if (!base) return { ok: false, reason: 'no_core' };
    const ship = l.ship;
    ship.active = true;
    ship.destroyed = false;
    ship.jumping = null;
    if (!o.keepSystem || typeof o.system !== 'string') ship.system = base;
    if (Number.isInteger(o.cargoCap) && o.cargoCap >= 0) ship.cargoCap = o.cargoCap;
    if (Number.isInteger(o.fuelCap) && o.fuelCap >= 0) ship.fuelCap = o.fuelCap;
    if (Number.isFinite(o.attack) && o.attack >= 0) ship.attack = o.attack;
    if (Number.isFinite(o.defense) && o.defense >= 0) ship.defense = o.defense;
    if (Number.isFinite(o.fuel) && o.fuel >= 0) ship.fuel = Math.min(ship.fuelCap, Math.max(0, Math.floor(o.fuel)));
    if (Number.isFinite(o.fuel) === false && ship.fuel > ship.fuelCap) ship.fuel = ship.fuelCap;
    ship.rebuildDay = null;
    fire('r2_world_ship_ready', { leaderId, system: ship.system, day: today() });
    return { ok: true, ship: clone(ship) };
  }
  W.enableShip = function (leaderId, opts) {
    if (leaderId && typeof leaderId === 'object') {
      opts = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const id = actor(leaderId);
    const l = requireLeader(id);
    if (l.ai) return { ok: false, reason: 'ai_ship_from_instance_only' };
    return enableShip(id, opts);
  };
  W.spawnShip = W.enableShip;
  W.rebuildShip = function (leaderId, opts) {
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.ai) return { ok: false, reason: 'ai_ship_from_instance_only' };
    return enableShip(l.id, opts);
  };
  W.syncShip = function (leaderId, patch) {
    if (patch === undefined && leaderId && typeof leaderId === 'object') {
      patch = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.ai) return { ok: false, reason: 'ai_ship_from_instance_only' };
    const p = patch || {};
    const ship = l.ship;
    const fields = ['cargoCap', 'fuelCap', 'fuel', 'attack', 'defense', 'system'];
    for (const f of fields) {
      if (p[f] === undefined) continue;
      if (f === 'system') {
        if (typeof p.system === 'string' && S.map.systems[p.system]) ship.system = p.system;
      } else if (Number.isFinite(p[f]) && p[f] >= 0) {
        ship[f] = f === 'fuel' ? Math.min(ship.fuelCap, p[f]) : p[f];
      }
    }
    if (p.active === true) {
      const r = enableShip(l.id, { keepSystem: true });
      if (!r.ok) return r;
    } else if (p.active === false) {
      ship.active = false;
    }
    return { ok: true, ship: clone(ship) };
  };

  /**
   * 跃迁：只能沿已发现航道到已知星系，扣燃料与天数；到达由 day 钩子处理。
   * 返回 {ok:true, laneId, fuelCost, days, arriveDay} 或 {ok:false, reason}。
   */
  W.jump = function (leaderId, toSystemId) {
    if (toSystemId === undefined && typeof leaderId === 'string' && S.map.systems[leaderId] && !S.leaders[leaderId]) {
      toSystemId = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    const ship = l.ship;
    if (!ship.active) return { ok: false, reason: 'no_ship' };
    if (ship.jumping) return { ok: false, reason: 'jumping' };
    const target = S.map.systems[toSystemId];
    if (!target) return { ok: false, reason: 'no_system' };
    const from = ship.system;
    if (target.id === from) return { ok: false, reason: 'already_here' };
    const lane = laneBetween(from, target.id);
    if (!lane) return { ok: false, reason: 'no_lane' };
    const eff = effectiveKnowledge(l.id);
    if (!eff.lanes.has(lane.id)) return { ok: false, reason: 'lane_unknown' };
    if (!eff.systems.has(target.id)) return { ok: false, reason: 'system_unknown' };
    if (lane.blockedBy && lane.blockedBy !== l.id && relationStatus(l.id, lane.blockedBy) !== 'ally') {
      return { ok: false, reason: 'blockaded', by: lane.blockedBy };
    }
    let cost = lane.fuel;
    const factor = finalMultiplier(l, 'fuelFactor');
    if (factor !== 1) cost = Math.max(1, Math.ceil(cost * factor));
    if (ship.fuel < cost) return { ok: false, reason: 'no_fuel', need: cost, fuel: ship.fuel };
    ship.fuel -= cost;
    const days = Math.max(1, lane.days);
    const arriveDay = today() + days;
    ship.jumping = { from, to: target.id, laneId: lane.id, arriveDay, startDay: today() };
    fire('r2_world_jump', { leaderId: l.id, from, to: target.id, laneId: lane.id, fuelCost: cost, days, arriveDay });
    return { ok: true, leaderId: l.id, laneId: lane.id, from, to: target.id, fuelCost: cost, days, arriveDay };
  };
  W.playerJump = function (toSystemId) {
    return W.jump(S.playerId, toSystemId);
  };

  /** 处理到达（day 钩子/内部调用）：设置舰船所在星系、揭示并（AI）自动扫描。 */
  function arriveShip(l) {
    const ship = l.ship;
    if (!ship.active || !ship.jumping) return false;
    if (today() < ship.jumping.arriveDay) return false;
    const jump = ship.jumping;
    ship.jumping = null;
    ship.system = jump.to;
    ship.rebuildDay = null;
    const res = discoverSystem(l.id, jump.to, true);
    fire('r2_world_arrive', { leaderId: l.id, systemId: jump.to, from: jump.from, laneId: jump.laneId, day: today() });
    if (l.id !== S.playerId) {
      // AI 到达自动扫描；玩家由 space/UI 调 scan
      const scan = scanSystem(l.id, jump.to, false);
      void scan;
    } else {
      fire('r2_world_alert', { leaderId: l.id, kind: 'arrive', systemId: jump.to, from: jump.from });
    }
    void res;
    return true;
  }

  W.enterSystem = function (leaderId, systemId) {
    if (systemId === undefined) {
      if (typeof leaderId === 'string' && S.map.systems[leaderId] && !S.leaders[leaderId]) {
        systemId = leaderId;
        leaderId = S.playerId;
      } else if (typeof leaderId === 'string' && S.leaders[leaderId]) {
        systemId = S.leaders[leaderId].ship.system;
      } else if (leaderId === undefined || leaderId === null) {
        leaderId = S.playerId;
        const pl0 = S.leaders[S.playerId];
        systemId = pl0 ? pl0.ship.system : null;
      }
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    const sid = systemId;
    if (!S.map.systems[sid]) return { ok: false, reason: 'no_system' };
    if (!l.ship.active) return { ok: false, reason: 'no_ship' };
    if (l.ship.jumping) return { ok: false, reason: 'jumping' };
    if (l.ship.system !== sid) return { ok: false, reason: 'not_here', at: l.ship.system };
    const r = discoverSystem(l.id, sid, true);
    return { ok: true, systemId: sid, newLanes: r.newLanes, newSystems: r.newSystems, newPois: r.newPois, metNew: r.metNew };
  };
  W.playerEnterSystem = function (systemId) {
    const pl = getLeader(S.playerId);
    const sid = systemId || (pl ? pl.ship.system : null);
    return W.enterSystem(S.playerId, sid);
  };

  /**
   * 扫描：默认扫当前领袖舰船所在星系；没有舰船时可用己方殖民地所在星系（传感器）。
   * W.scan(leaderId, systemId?) 第二个参数可显式指定已访问的星系。
   */
  W.scan = function (leaderId, systemId) {
    if (systemId === undefined && typeof leaderId === 'string' && S.map.systems[leaderId] && !S.leaders[leaderId]) {
      systemId = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    let sid = systemId;
    if (!sid) {
      if (l.ship.active && !l.ship.jumping) sid = l.ship.system;
      else {
        const c = coloniesOf(l.id)[0];
        sid = c ? c.systemId : null;
      }
    }
    if (!sid) return { ok: false, reason: 'no_scanner' };
    if (!l.map.visited.includes(sid)) return { ok: false, reason: 'not_visited' };
    return scanSystem(l.id, sid, true);
  };
  W.playerScan = function (systemId) {
    return W.scan(S.playerId, systemId);
  };

  // —— 燃料与资源（玩家走 R1 核心容器/world-only leader.res；AI 只走真实 R2.ai 实例 network 库存）——
  function r1Containers(leaderId) {
    const out = [];
    if (!S.flags.r1 || leaderId !== S.playerId) return out;
    if (!dss.build || !dss.wormhole || !dss.place) return out;
    const l = getLeader(leaderId);
    if (!l) return out;
    for (const cid of l.colonies) {
      const c = S.colonies[cid];
      if (!c || !c.block) continue;
      try {
        if (!dss.place.has(c.block)) continue;
        const coreAddr = dss.wormhole.coreOf(c.block);
        if (!coreAddr) continue;
        const box = dss.build.container(coreAddr);
        if (box && Array.isArray(box.items)) out.push({ colony: c, container: box, coreAddr });
      } catch (err) {
        void err;
      }
    }
    return out;
  }
  function useR1(leaderId) {
    return r1Containers(leaderId).length > 0;
  }
  // —— R2.ai 真实实例适配（AI 的库存/科技/舰船/建筑只来自隔离 iframe 实例；无实例=不可用，绝不回退抽象）——
  /**
   * 解析某 AI 的真实实例。返回 { rec, win, base, tech, dss }；未 ready/缺模块返回 null。
   * 世界层不修改实例的科技/基地/船坞，只读取并执行真实库存扣加与离屏战果回写。
   */
  function aiInstanceFor(leaderId) {
    const AI = root.R2 && root.R2.ai;
    if (!AI || typeof AI.get !== 'function') return null;
    let rec = null;
    try {
      rec = AI.get(leaderId);
    } catch (err) {
      rec = null;
    }
    if (!rec || rec.ready !== true || !rec.win || !rec.win.R2 || !rec.win.dss) return null;
    const win = rec.win;
    const base = win.R2.base;
    const tech = win.R2.tech;
    if (!base || !tech) return null;
    // 只认当前 runtime 真实实例的公开方法；缺任一真实能力即视为实例不可用（不做 API 变体回退）。
    const required = [
      [base, 'networkInventory', 'R2.base.networkInventory'],
      [base, 'networkHas', 'R2.base.networkHas'],
      [base, 'networkTake', 'R2.base.networkTake'],
      [base, 'networkAdd', 'R2.base.networkAdd'],
      [tech, 'getCompletedNodes', 'R2.tech.getCompletedNodes'],
      [tech, 'getShips', 'R2.tech.getShips'],
      [tech, 'getTier', 'R2.tech.getTier'],
      [tech, 'isProjectUnlocked', 'R2.tech.isProjectUnlocked'],
      [tech, 'removeShip', 'R2.tech.removeShip'],
      [win.dss.build, 'list', 'dss.build.list'],
      [win.dss.build, 'isBuilt', 'dss.build.isBuilt'],
      [win.dss.build, 'remove', 'dss.build.remove'],
      [win.dss.place, 'state', 'dss.place.state'],
      [win.dss.place, 'close', 'dss.place.close'],
    ];
    for (const pair of required) {
      if (!pair[0] || typeof pair[0][pair[1]] !== 'function') {
        aiCapMissing(leaderId, pair[2]);
        return null;
      }
    }
    return { rec, win, base, tech, dss: win.dss };
  }
  /** 实例真实能力缺失的显式记录（每领袖每能力只报一次）。 */
  function aiCapMissing(leaderId, what) {
    if (dss && typeof dss.warnOnce === 'function') {
      dss.warnOnce('r2world:ai_cap:' + leaderId + ':' + what, '[R2.world] R2.ai 实例缺少真实接口，视为不可用：' + leaderId + ' ' + what);
    }
    return null;
  }
  function aiInventoryOf(inst) {
    try {
      const inv = inst.base.networkInventory();
      return inv && typeof inv === 'object' ? inv : {};
    } catch (err) {
      aiIntegrationError(inst.rec ? inst.rec.leaderId : '?', 'inventory_read_failed', 'R2.base.networkInventory');
    }
    return null;
  }
  function aiHasItems(inst, cost) {
    try {
      return inst.base.networkHas(cost) === true;
    } catch (err) {
      aiIntegrationError(inst.rec ? inst.rec.leaderId : '?', 'inventory_check_failed', 'R2.base.networkHas');
    }
    return false;
  }
  function aiTakeItems(inst, cost) {
    try {
      return inst.base.networkTake(cost) === true;
    } catch (err) {
      aiIntegrationError(inst.rec ? inst.rec.leaderId : '?', 'inventory_take_failed', 'R2.base.networkTake');
    }
    return false;
  }
  function aiAddItems(inst, items) {
    try {
      const left = inst.base.networkAdd(items);
      return left && typeof left === 'object' ? left : {};
    } catch (err) {
      aiIntegrationError(inst.rec ? inst.rec.leaderId : '?', 'inventory_add_failed', 'R2.base.networkAdd');
    }
    return null;
  }
  function aiCanTake(leaderId, cost) {
    if (!cost || Object.keys(cost).length === 0) return { ok: true };
    const inst = aiInstanceFor(leaderId);
    if (!inst) return { ok: false, reason: 'ai_instance_unavailable' };
    if (aiHasItems(inst, cost)) return { ok: true };
    const inv = aiInventoryOf(inst);
    if (!inv) return { ok: false, reason: 'ai_instance_unavailable' };
    for (const id of Object.keys(cost)) {
      if ((inv[id] || 0) < cost[id]) return { ok: false, reason: 'missing_items', missing: id, need: cost[id], have: inv[id] || 0 };
    }
    return { ok: false, reason: 'missing_items' };
  }
  function aiPay(leaderId, cost) {
    const check = aiCanTake(leaderId, cost);
    if (!check.ok) return check;
    if (!cost || Object.keys(cost).length === 0) return { ok: true };
    const inst = aiInstanceFor(leaderId);
    if (!inst) return { ok: false, reason: 'ai_instance_unavailable' };
    if (!aiTakeItems(inst, cost)) return { ok: false, reason: 'ai_instance_take_failed' };
    return { ok: true };
  }
  function getResources(leaderId) {
    const l = requireLeader(leaderId);
    if (l.ai) {
      const inst = aiInstanceFor(l.id);
      if (!inst) return {};
      const inv = aiInventoryOf(inst);
      return inv ? clone(inv) : {};
    }
    const boxes = r1Containers(leaderId);
    if (boxes.length > 0) {
      const out = {};
      for (const b of boxes) {
        const contents = dss.item.contents(b.container);
        for (const id of Object.keys(contents)) out[id] = (out[id] || 0) + contents[id];
      }
      return out;
    }
    return clone(l.res);
  }
  W.resources = function (leaderId) {
    return getResources(actor(leaderId));
  };
  W.addResources = function (leaderId, items) {
    if (items === undefined && leaderId && typeof leaderId === 'object') {
      items = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    const list = dss && dss.item ? dss.item.demand(items) : clone(items || {});
    if (l.ai) {
      // AI 资源只能由真实实例的基地产出/市场交易/真实扣加产生；世界层不得凭空注入。
      return { ok: false, reason: 'ai_resources_from_instance_only', overflow: clone(list) };
    }
    const overflow = {};
    const boxes = r1Containers(l.id);
    if (boxes.length > 0 && dss && dss.item) {
      for (const id of Object.keys(list)) {
        let left = list[id];
        for (const b of boxes) {
          if (left <= 0) break;
          const put = dss.item.add(b.container, id, left);
          left = put;
        }
        if (left > 0) overflow[id] = left;
      }
    } else {
      for (const id of Object.keys(list)) {
        l.res[id] = (l.res[id] || 0) + list[id];
      }
    }
    return { ok: Object.keys(overflow).length === 0, overflow };
  };
  function canPay(leaderId, cost) {
    const l = requireLeader(leaderId);
    if (l.ai) return aiCanTake(l.id, cost);
    if (!cost) return { ok: true };
    if (useR1(leaderId)) {
      const boxes = r1Containers(leaderId);
      for (const id of Object.keys(cost)) {
        let have = 0;
        for (const b of boxes) have += dss.item.count(b.container, id);
        if (have < cost[id]) return { ok: false, reason: 'missing_items', missing: id, need: cost[id], have };
      }
      return { ok: true };
    }
    for (const id of Object.keys(cost)) {
      if ((l.res[id] || 0) + 1e-9 < cost[id]) return { ok: false, reason: 'missing_items', missing: id, need: cost[id], have: l.res[id] || 0 };
    }
    return { ok: true };
  }
  function payCost(leaderId, cost) {
    const l = requireLeader(leaderId);
    if (l.ai) return aiPay(l.id, cost);
    const check = canPay(leaderId, cost);
    if (!check.ok) return check;
    if (useR1(leaderId)) {
      const boxes = r1Containers(leaderId);
      for (const id of Object.keys(cost)) {
        let left = cost[id];
        for (const b of boxes) {
          if (left <= 0) break;
          const have = dss.item.count(b.container, id);
          const take = Math.min(have, left);
          if (take > 0) {
            dss.item.remove(b.container, id, take);
            left -= take;
          }
        }
      }
    } else {
      for (const id of Object.keys(cost)) {
        l.res[id] = (l.res[id] || 0) - cost[id];
        if (l.res[id] <= 0) l.res[id] = 0;
      }
    }
    return { ok: true };
  }

  /** 补充燃料：从己方库存按 1 能量块 = 1 燃料加注（世界层抽象；不模拟燃料运输）。 */
  W.refuel = function (leaderId, n) {
    if (n === undefined && typeof leaderId === 'number') {
      n = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    if (!l.ship.active) return { ok: false, reason: 'no_ship' };
    const want = Number.isInteger(n) && n > 0 ? n : 1;
    const room = l.ship.fuelCap - l.ship.fuel;
    const add = Math.min(want, room);
    if (add <= 0) return { ok: false, reason: 'fuel_full' };
    const r = payCost(l.id, { energy_block: add });
    if (!r.ok) return r;
    l.ship.fuel += add;
    return { ok: true, added: add, fuel: l.ship.fuel };
  };
  W.playerRefuel = function (n) {
    return W.refuel(S.playerId, n);
  };

  // —— 殖民地 ——
  W.colonies = function (leaderId) {
    if (leaderId === undefined || leaderId === null) {
      return clone(Object.keys(S.colonies).map(function (k) { return S.colonies[k]; }));
    }
    return clone(coloniesOf(leaderId));
  };
  W.coloniesOf = function (leaderId) {
    return clone(coloniesOf(leaderId));
  };
  W.colony = function (id) {
    const c = S.colonies[id];
    return c ? clone(c) : null;
  };
  W.homeColony = function (leaderId) {
    const l = requireLeader(actor(leaderId));
    const c = l.homeColony ? S.colonies[l.homeColony] : null;
    return c ? clone(c) : null;
  };
  W.colonyOfBlock = function (block) {
    const c = colonyByBlock(block);
    return c ? clone(c) : null;
  };
  /**
   * 可选集成点：把某领袖的母港殖民地改绑到指定 R1 区块（默认 station_core）。
   * base/UI 若按领袖 homePort 改做行星地表/残骸母港，请在 R1 场景建好后调用本函数；
   * 若新块已有虫洞核心会自动标记 hasCore；opts.hasCore 可显式指定。不移动 R1 建筑/物品。
   */
  W.bindHomeBlock = function (leaderId, blockId, opts) {
    requireStarted();
    const l = requireLeader(actor(leaderId));
    const o = opts || {};
    if (!l.homeColony || !S.colonies[l.homeColony]) return { ok: false, reason: 'no_home_colony' };
    if (!blockId || typeof blockId !== 'string') return { ok: false, reason: 'no_block' };
    if (!S.flags.r1 || !dss.place || typeof dss.place.has !== 'function' || !dss.place.has(blockId)) {
      return { ok: false, reason: 'no_r1_block' };
    }
    for (const cid of Object.keys(S.colonies)) {
      const c = S.colonies[cid];
      if (c.block === blockId && c.id !== l.homeColony && c.owner === l.id) {
        return { ok: false, reason: 'block_in_use', colonyId: c.id };
      }
    }
    const home = S.colonies[l.homeColony];
    home.block = blockId;
    home.coreLost = false;
    if (typeof o.hasCore === 'boolean') home.hasCore = o.hasCore;
    else if (dss.wormhole && typeof dss.wormhole.coreOf === 'function' && dss.wormhole.coreOf(blockId)) home.hasCore = true;
    fire('r2_world_home_block', { leaderId: l.id, colonyId: home.id, block: blockId, hasCore: home.hasCore, day: today() });
    return { ok: true, colony: clone(home) };
  };
  /** 某殖民地的 R1 建筑清单（玩家殖民地有真实 R1 区块时）；供 space/UI 找防御塔/终端/通讯站等实体。 */
  W.colonyBuildings = function (colonyId) {
    const col = S.colonies[colonyId];
    if (!col || !col.block || !S.flags.r1 || !dss.build || typeof dss.build.list !== 'function') return [];
    try {
      return dss.build.list({ block: col.block }).map(function (e) {
        let built = false;
        try {
          built = typeof dss.build.isBuilt === 'function' ? dss.build.isBuilt({ block: e.block, x: e.x, y: e.y }) : false;
        } catch (err) {
          built = false;
        }
        return { block: e.block, x: e.x, y: e.y, type: e.type, built };
      });
    } catch (err) {
      return [];
    }
  };
  W.coreCount = function (leaderId) {
    return coreCount(requireLeader(actor(leaderId)).id);
  };
  W.coreCapacity = function (leaderId) {
    const l = requireLeader(actor(leaderId));
    return Math.max(1, Math.min(cfg.aiCoreCapMax, l.tech.tier));
  };

  /** 给 POI 登记一个 R1 地表区块（玩家殖民时）。母港不需要。 */
  function ensurePlayerPlace(poi) {
    if (!poi || !S.flags.r1 || !dss.place || !dss.place.register) return null;
    const sys = S.map.systems[poi.systemId];
    if (!sys) return null;
    const sectorId = 'r2_galaxy';
    if (!dss.place.has(sectorId)) {
      try {
        dss.place.register(sectorId, { kind: 'sector', parent: null, name: '银河', state: 'open' });
      } catch (err) { void err; }
    }
    const r1SysId = 'r2_system_' + sys.id;
    if (!dss.place.has(r1SysId)) {
      try {
        dss.place.register(r1SysId, { kind: 'system', parent: sectorId, name: sys.name, state: 'open' });
      } catch (err) { void err; }
    }
    const bodyId = 'r2_body_' + poi.id;
    if (!dss.place.has(bodyId)) {
      const vacuum = poi.planetType === 'rock' || poi.planetType === 'ice' || poi.planetType === 'lava' || poi.planetType === 'barren';
      try {
        dss.place.register(bodyId, { kind: 'body', parent: r1SysId, name: poi.name, state: 'open', size: 1, tags: vacuum ? ['vacuum', 'rock'] : ['rock'] });
      } catch (err) { void err; }
    }
    const blockId = 'r2_block_' + poi.id;
    if (!dss.place.has(blockId)) {
      try {
        dss.place.register(blockId, { kind: 'block', parent: bodyId, zone: 'surface', name: poi.name + '地表', state: 'available' });
      } catch (err) { void err; }
    }
    return blockId;
  }

  function poiIsLandable(poi) {
    if (!poi) return false;
    if (poi.kind !== 'planet') return false;
    if (poi.planetType === 'gas') return false;
    return true;
  }

  function foundColony(l, poi, opts) {
    const o = opts || {};
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    if (!poi) return { ok: false, reason: 'no_poi' };
    if (!poiIsLandable(poi)) return { ok: false, reason: 'not_landable' };
    if (poi.homeLeaderId && poi.homeLeaderId !== l.id) {
      const hc = poi.colonyId ? S.colonies[poi.colonyId] : null;
      if (!hc || hc.owner) return { ok: false, reason: 'claimed' };
      // 原母港已无主（核心被毁后的废殖民地）可被重新登陆
    }
    if (poi.colonyId) {
      const existing = S.colonies[poi.colonyId];
      if (existing && existing.owner && existing.owner !== l.id) return { ok: false, reason: 'claimed' };
      if (existing && existing.owner === l.id) return { ok: false, reason: 'already_here' };
    }
    const ship = l.ship;
    if (!o.ignoreShip) {
      if (!ship.active || ship.jumping || ship.system !== poi.systemId) return { ok: false, reason: 'not_here' };
    }
    const isPlayerCre = l.id === S.playerId;
    let block = null;
    if (isPlayerCre) block = ensurePlayerPlace(poi);
    let colony = poi.colonyId ? S.colonies[poi.colonyId] : null;
    if (colony && !colony.owner) {
      // 无主/被毁殖民地重新建立
      colony.owner = l.id;
      colony.abandoned = false;
      colony.hasCore = false;
      colony.coreLost = false;
      colony.block = isPlayerCre ? (colony.block || block) : null;
      colony.kind = colony.kind === 'home' ? 'home' : 'outpost';
      colony.settledDay = today();
      colony.terminalId = null;
      if (!l.colonies.includes(colony.id)) l.colonies.push(colony.id);
    } else {
      const cid = newId('colony');
      colony = {
        id: cid,
        owner: l.id,
        poiId: poi.id,
        systemId: poi.systemId,
        name: poi.name + '前哨',
        kind: 'outpost',
        homePort: null,
        hasCore: false,
        coreLost: false,
        block,
        terminalId: null,
        settledDay: today(),
        defenseBonus: 0,
      };
      S.colonies[cid] = colony;
      poi.colonyId = cid;
      l.colonies.push(cid);
    }
    fire('r2_world_colony', { leaderId: l.id, colonyId: colony.id, poiId: poi.id, systemId: poi.systemId, day: today() });
    if (l.id === S.playerId) fire('r2_world_alert', { leaderId: l.id, kind: 'colony', colonyId: colony.id, systemId: poi.systemId });
    return { ok: true, colony: clone(colony) };
  }

  /** 登陆/殖民：在可殖民行星建立本地前哨（不占核心；建虫洞核心后并入网络）。玩家会登记一个 R1 available 地块。 */
  W.land = function (leaderId, poiId) {
    if (poiId === undefined && typeof leaderId === 'string' && S.pois[leaderId]) {
      poiId = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    const poi = S.pois[poiId];
    if (!poi) return { ok: false, reason: 'no_poi' };
    if (!l.map.visited.includes(poi.systemId) && !effectiveKnowledge(l.id).pois.has(poiId)) {
      return { ok: false, reason: 'unknown' };
    }
    return foundColony(l, poi, {});
  };
  W.playerLand = function (poiId) {
    return W.land(S.playerId, poiId);
  };

  // —— 数据库核心 ——
  W.cores = function () {
    return clone(Object.keys(S.cores).map(function (k) { return S.cores[k]; }));
  };
  W.core = function (id) {
    const c = S.cores[id];
    return c ? clone(c) : null;
  };
  W.shrineSystems = function () {
    const set = {};
    for (const id of Object.keys(S.cores)) set[S.cores[id].systemId] = true;
    return Object.keys(set);
  };

  function coreCargoCount(ship) {
    return ship.cargo[cfg.coreItemId] || 0;
  }
  function dropCoreLoose(core, systemId, colonyId) {
    core.location = 'loose';
    core.holder = null;
    core.terminalId = null;
    if (systemId) core.systemId = systemId;
    core.colonyId = colonyId || null;
  }
  function dropShipCores(l, systemId) {
    const dropped = [];
    for (const id of Object.keys(S.cores)) {
      const core = S.cores[id];
      if (core.location === 'ship' && core.holder === l.id) {
        dropCoreLoose(core, systemId || l.ship.system, null);
        dropped.push(id);
      }
    }
    if (dropped.length) {
      for (const id of dropped) fire('r2_world_core_lost', { coreId: id, from: l.id, systemId: systemId || l.ship.system, reason: 'ship_lost' });
    }
    setShipCargo(l.ship, cfg.coreItemId, 0);
    return dropped;
  }

  /** 拾取数据库核心：需舰船在核心所在星系且货舱有空位；神龛核心还需已发现该 POI（扫描/同盟共享）。 */
  W.pickupCore = function (leaderId, coreId) {
    if (coreId === undefined && typeof leaderId === 'string' && S.cores[leaderId]) {
      coreId = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    const core = S.cores[coreId];
    if (!core) return { ok: false, reason: 'no_core' };
    if (core.location !== 'site' && core.location !== 'loose') return { ok: false, reason: 'not_pickable' };
    const ship = l.ship;
    if (!ship.active) return { ok: false, reason: 'no_ship' };
    if (ship.jumping) return { ok: false, reason: 'jumping' };
    if (ship.system !== core.systemId) return { ok: false, reason: 'not_here' };
    if (core.location === 'site' && !effectiveKnowledge(l.id).pois.has(core.poiId)) return { ok: false, reason: 'not_detected' };
    if (cargoTotal(ship) >= ship.cargoCap) return { ok: false, reason: 'cargo_full', cargoCap: ship.cargoCap };
    const before = { location: core.location, holder: core.holder, colonyId: core.colonyId, terminalId: core.terminalId };
    core.location = 'ship';
    core.holder = l.id;
    core.colonyId = null;
    core.terminalId = null;
    setShipCargo(ship, cfg.coreItemId, coreCargoCount(ship) + 1);
    fire('r2_world_core_pickup', { leaderId: l.id, coreId, systemId: core.systemId, cargo: coreCargoCount(ship), day: today() });
    if (l.id === S.playerId) fire('r2_world_alert', { leaderId: l.id, kind: 'core_pickup', coreId });
    void before;
    return { ok: true, core: clone(core), cargo: coreCargoCount(ship), cargoCap: ship.cargoCap };
  };

  /** 存入终端：需终端已建成且舰船与终端同星系；存满 5 个开始/重置倒计时。 */
  W.depositCore = function (leaderId, coreId) {
    if (coreId === undefined && typeof leaderId === 'string' && S.cores[leaderId]) {
      coreId = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    const core = S.cores[coreId];
    if (!core) return { ok: false, reason: 'no_core' };
    if (core.location !== 'ship' || core.holder !== l.id) return { ok: false, reason: 'not_carried' };
    const t = S.terminals[l.id];
    if (!t) return { ok: false, reason: 'no_terminal' };
    if (!t.built) return { ok: false, reason: 'terminal_not_ready', readyDay: t.readyDay };
    const ship = l.ship;
    if (!ship.active || ship.jumping || ship.system !== t.systemId) return { ok: false, reason: 'not_at_terminal' };
    if (t.stored.includes(coreId)) return { ok: false, reason: 'already_stored' };
    core.location = 'terminal';
    core.terminalId = t.id;
    core.colonyId = t.colonyId;
    core.holder = l.id;
    setShipCargo(ship, cfg.coreItemId, Math.max(0, coreCargoCount(ship) - 1));
    t.stored.push(coreId);
    let started = false;
    if (t.stored.length >= cfg.coresToStore && t.timer === null && explorationAllowed(l)) {
      t.timer = cfg.exploreHoldDays;
      t.timerStartDay = today();
      started = true;
    }
    fire('r2_world_core_deposit', { leaderId: l.id, coreId, stored: t.stored.length, needed: cfg.coresToStore, timer: t.timer, countdownStarted: started, day: today() });
    if (l.id === S.playerId) fire('r2_world_alert', { leaderId: l.id, kind: 'core_deposit', stored: t.stored.length, timer: t.timer });
    return { ok: true, stored: t.stored.length, timer: t.timer, countdownStarted: started, timerMax: cfg.exploreHoldDays };
  };

  // —— 存档 ——
  function saveState() {
    return clone(S);
  }
  function loadState(data) {
    if (data && typeof data === 'object' && data.version === 1 && data.map && data.leaders && data.started) {
      S = clone(data);
    } else {
      S = emptyState();
    }
    return undefined;
  }
  if (dss.save && typeof dss.save.register === 'function') {
    dss.save.register('r2_world', {
      save: function () {
        return saveState();
      },
      load: function (data) {
        loadState(data);
      },
    });
  }

  // —— 模块初始登记与钩子（其余逻辑见后文；使用函数声明，加载顺序无关）——
  if (dss.on && typeof dss.on === 'function') {
    dss.on('newgame', function () {
      S = emptyState();
    });
  }

  // ===== 外交关系 / 通讯站 / 科技借用 =====
  function pairKey(a, b) {
    return a < b ? a + '|' + b : b + '|' + a;
  }
  function relationStatus(a, b) {
    if (a === b) return 'self';
    const rec = S.relations[pairKey(a, b)];
    return rec ? rec.status : 'neutral';
  }
  function relationRecord(a, b) {
    const rec = S.relations[pairKey(a, b)];
    return {
      a: a < b ? a : b,
      b: a < b ? b : a,
      status: rec ? rec.status : 'neutral',
      sinceDay: rec ? rec.sinceDay : 0,
    };
  }
  /**
   * 唯一的关系写入入口：写关系、发 r2_world_diplomacy、清理不相容的待处理提案、在结盟/解除时发 r2_world_tech_borrow。
   */
  function setRelation(a, b, status, by) {
    if (a === b) return { changed: false, from: relationStatus(a, b), to: status };
    const key = pairKey(a, b);
    const prev = S.relations[key];
    const from = prev ? prev.status : 'neutral';
    if (!prev) {
      S.relations[key] = { a: a < b ? a : b, b: a < b ? b : a, status: 'neutral', sinceDay: today(), by: null };
    }
    if (from === status) {
      return { changed: false, from, to: status };
    }
    S.relations[key] = { a: a < b ? a : b, b: a < b ? b : a, status, sinceDay: today(), by: by || null };
    if (status === 'war') {
      S.proposals = S.proposals.filter(function (p) {
        return !(p.status === 'pending' && p.kind === 'alliance' && pairKey(p.from, p.to) === key);
      });
    }
    if (status === 'ally') {
      S.proposals = S.proposals.filter(function (p) {
        return !(p.status === 'pending' && p.kind === 'peace' && pairKey(p.from, p.to) === key);
      });
      const la = getLeader(a);
      const lb = getLeader(b);
      if (la && lb) {
        la.met[b] = true;
        lb.met[a] = true;
      }
    }
    fire('r2_world_diplomacy', { a, b, from, to: status, by: by || null, day: today() });
    if (a === S.playerId || b === S.playerId) {
      fire('r2_world_alert', { leaderId: S.playerId, kind: 'diplomacy', a, b, from, to: status, by: by || null });
    }
    if (from === 'ally' || status === 'ally') {
      for (const id of [a, b]) {
        fire('r2_world_tech_borrow', { leaderId: id, borrowed: borrowedTech(id) });
      }
    }
    return { changed: true, from, to: status };
  }

  W.relation = function (a, b) {
    requireLeader(a);
    requireLeader(b);
    return clone(relationRecord(a, b));
  };
  W.relations = function (leaderId) {
    const ids = S.activeLeaders.slice();
    const out = [];
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        if (leaderId !== undefined && leaderId !== null && ids[i] !== leaderId && ids[j] !== leaderId) continue;
        out.push(relationRecord(ids[i], ids[j]));
      }
    }
    return clone(out);
  };
  W.power = function (leaderId) {
    return powerScore(actor(leaderId));
  };
  function powerScore(id) {
    const l = getLeader(id);
    if (!l || l.eliminated) return 0;
    let p = l.tech.tier * 10 + coreCount(id) * 18 + l.colonies.length * 4;
    if (l.ship.active) p += 8 + (l.ship.attack || 0) * 0.3;
    else if (l.tech.tier >= 2) p += 4;
    p += (l.ship.cargo[cfg.coreItemId] || 0) * 6;
    const t = S.terminals[id];
    if (t) p += t.stored.length * 8 + (t.built ? 6 : 0);
    p += l.industry.progress * 0.1;
    return Math.round(p * 10) / 10;
  }

  // 通讯站：玩家优先动态扫描 R1 已建成的 comm_station；base 尚未加载时可用 grantCommStation 授予（测试/降级）。
  function countR1Built(leaderId, type) {
    if (!S.flags.r1 || leaderId !== S.playerId) return 0;
    if (!dss.build || typeof dss.build.list !== 'function' || typeof dss.build.isBuilt !== 'function') return 0;
    const l = getLeader(leaderId);
    if (!l) return 0;
    let n = 0;
    for (const cid of l.colonies) {
      const c = S.colonies[cid];
      if (!c || !c.block) continue;
      try {
        const rows = dss.build.list({ block: c.block });
        for (const e of rows) {
          if (e.type !== type) continue;
          if (dss.build.isBuilt({ block: e.block, x: e.x, y: e.y })) n += 1;
        }
      } catch (err) {
        void err;
      }
    }
    return n;
  }
  function commStationCount(id) {
    const l = getLeader(id);
    if (!l) return 0;
    if (l.ai) {
      const inst = aiInstanceFor(l.id);
      if (!inst) return 0;
      const all = aiRealBuildings(inst, ['comm_station']);
      if (!all) return 0;
      let n = 0;
      for (const b of all) if (b.built) n += 1;
      return n;
    }
    return (l.commStations || 0) + countR1Built(id, 'comm_station');
  }
  function hasCommStation(id) {
    return commStationCount(id) > 0;
  }
  W.hasCommStation = function (leaderId) {
    return commStationCount(actor(leaderId)) > 0;
  };
  W.commStations = function (leaderId) {
    return commStationCount(actor(leaderId));
  };
  W.grantCommStation = function (leaderId) {
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.ai) return { ok: false, reason: 'ai_comm_station_from_instance_only' };
    l.commStations = (l.commStations || 0) + 1;
    fire('r2_world_comm_station', { leaderId: l.id, count: commStationCount(l.id) });
    return { ok: true, count: commStationCount(l.id) };
  };

  // —— 科技 / 项目解锁 / 借用 ——
  function projectCandidatesFor(l) {
    const culture = l.culture === 'cn' ? 'cn' : 'us';
    return DATA.victoryNodes[culture];
  }
  function commonProjectNodes(project) {
    return project === 'industry'
      ? ['t5_industry', 't5_planetary_industry', 't5_ultimate_engineering']
      : ['t5_explore', 't5_database_interface', 't5_cognitive_network'];
  }
  function applyProjectFlags(l, nodeIds) {
    const cand = projectCandidatesFor(l);
    for (const project of ['industry', 'exploration']) {
      if (l.projects[project]) continue;
      const ids = (cand[project] || []).concat(commonProjectNodes(project));
      for (const n of ids) {
        if (nodeIds.includes(n)) {
          l.projects[project] = true;
          break;
        }
      }
    }
  }
  function applyTechDerived(l) {
    const def = LEADER_DEF[l.id];
    const nodes = Object.keys(l.tech.nodes).filter(function (k) { return l.tech.nodes[k] === true; });
    const uniqueIds = [def.uniqueTech.id, def.uniqueTech.legacyId].filter(Boolean);
    for (const id of uniqueIds) {
      if (nodes.includes(id) && !l.tech.unique.includes(id)) l.tech.unique.push(id);
    }
    const finalIds = [def.finalTech.id, def.finalTech.legacyId].filter(Boolean);
    for (const id of finalIds) {
      if (nodes.includes(id)) l.tech.final = true;
    }
    applyProjectFlags(l, nodes);
  }
  function techNodeIds(l) {
    return Object.keys(l.tech.nodes).filter(function (k) { return l.tech.nodes[k] === true; });
  }
  /** 同步某领袖的研究状态（玩家由 tech 调用；AI 内部也复用）。返回 {ok, tech, projects}。 */
  function syncTechInternal(l, info) {
    let i = info;
    if (typeof i === 'number') i = { tier: i };
    if (!i || typeof i !== 'object' || Array.isArray(i)) return { ok: false, reason: 'bad_info' };
    let changed = false;
    if (Number.isInteger(i.tier)) {
      const t = Math.max(1, Math.min(5, i.tier));
      if (l.tech.tier !== t) {
        l.tech.tier = t;
        changed = true;
      }
    }
    if (Array.isArray(i.nodes)) {
      for (const n of i.nodes) {
        if (typeof n === 'string' && !l.tech.nodes[n]) {
          l.tech.nodes[n] = true;
          changed = true;
        }
      }
    } else if (i.nodes && typeof i.nodes === 'object') {
      for (const n of Object.keys(i.nodes)) {
        if (i.nodes[n] && !l.tech.nodes[n]) {
          l.tech.nodes[n] = true;
          changed = true;
        }
      }
    }
    if (Number.isFinite(i.points)) l.tech.points = i.points;
    if (Array.isArray(i.unique)) {
      for (const n of i.unique) {
        if (typeof n === 'string' && !l.tech.unique.includes(n)) {
          l.tech.unique.push(n);
          changed = true;
        }
      }
    }
    if (i.final === true) {
      if (!l.tech.final) changed = true;
      l.tech.final = true;
      const fid = LEADER_DEF[l.id].finalTech.id;
      if (!l.tech.nodes[fid]) {
        l.tech.nodes[fid] = true;
        changed = true;
      }
    } else if (i.final === false) {
      l.tech.final = false;
    }
    const beforeProjects = JSON.stringify(l.projects);
    applyTechDerived(l);
    if (i.projects && typeof i.projects === 'object') {
      if (typeof i.projects.industry === 'boolean') l.projects.industry = i.projects.industry;
      if (typeof i.projects.exploration === 'boolean') l.projects.exploration = i.projects.exploration;
      if (typeof i.projects.explore === 'boolean') l.projects.exploration = i.projects.explore;
    }
    if (beforeProjects !== JSON.stringify(l.projects)) changed = true;
    if (changed) {
      fire('r2_world_tech', { leaderId: l.id, tier: l.tech.tier, final: l.tech.final, projects: clone(l.projects), nodes: techNodeIds(l), by: 'sync' });
    }
    return { ok: true, changed, tech: clone(l.tech), projects: clone(l.projects) };
  }
  W.syncTech = function (leaderId, info) {
    if (info === undefined && leaderId && typeof leaderId === 'object') {
      info = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    if (l.ai) return { ok: false, reason: 'ai_tech_from_instance_only' };
    return syncTechInternal(l, info);
  };
  W.techOf = function (leaderId) {
    const l = requireLeader(actor(leaderId));
    return clone(l.tech);
  };
  W.uniqueTech = function (leaderId) {
    const def = LEADER_DEF[actor(leaderId)];
    return def ? clone(def.uniqueTech) : null;
  };
  W.finalTech = function (leaderId) {
    const def = LEADER_DEF[actor(leaderId)];
    return def ? clone(def.finalTech) : null;
  };
  W.unlockProject = function (leaderId, projectId) {
    if (projectId === undefined && (leaderId === 'industry' || leaderId === 'exploration' || leaderId === 'explore') && !S.leaders[leaderId]) {
      projectId = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const l = requireLeader(actor(leaderId));
    const p = projectId === 'explore' ? 'exploration' : projectId;
    if (p !== 'industry' && p !== 'exploration') return { ok: false, reason: 'bad_project' };
    l.projects[p] = true;
    fire('r2_world_tech', { leaderId: l.id, tier: l.tech.tier, final: l.tech.final, projects: clone(l.projects), by: 'unlockProject' });
    return { ok: true, projects: clone(l.projects) };
  };
  /** 动态登记 tech 最终节点 ID（东陆/西环、industry/exploration）。可多次调用追加。 */
  W.setVictoryTechNodes = function (def) {
    if (!def || typeof def !== 'object' || Array.isArray(def)) {
      throw new TypeError('[R2.world] setVictoryTechNodes 的参数须为对象');
    }
    function add(target, src) {
      if (!Array.isArray(src)) return;
      for (const id of src) {
        if (typeof id === 'string' && !target.includes(id)) target.push(id);
      }
    }
    if (def.cn || def.us) {
      for (const c of ['cn', 'us']) {
        if (!def[c] || typeof def[c] !== 'object') continue;
        for (const p of ['industry', 'exploration']) add(DATA.victoryNodes[c][p], def[c][p]);
      }
    } else {
      for (const p of ['industry', 'exploration']) {
        for (const c of ['cn', 'us']) add(DATA.victoryNodes[c][p], def[p]);
      }
    }
    return { ok: true, victoryNodes: clone(DATA.victoryNodes) };
  };
  W.getVictoryTechNodes = function () {
    return clone(DATA.victoryNodes);
  };
  /**
   * 轮询 R2.tech（若已加载）：读 getNodes/isUnlocked/tier；只补真值、不重复发事件、不报错、不推进研究。
   * tech 最终节点 ID 变化时先用 setVictoryTechNodes 登记即可。
   */
  function refreshPlayerTech() {
    if (!S.started) return { ok: false, reason: 'not_started' };
    const T = root.R2 && root.R2.tech;
    if (!T) return { ok: false, reason: 'no_tech' };
    const l = getLeader(S.playerId);
    if (!l || l.eliminated) return { ok: false, reason: 'no_player' };
    const def = LEADER_DEF[l.id];
    let changed = false;
    const nodes = [];
    function safeCall(fn) {
      try {
        return fn();
      } catch (err) {
        void err;
        return undefined;
      }
    }
    if (typeof T.getNodes === 'function') {
      const got = safeCall(function () { return T.getNodes(); });
      if (Array.isArray(got)) {
        for (const item of got) {
          if (typeof item === 'string') nodes.push(item);
          else if (item && typeof item === 'object' && item.unlocked === true && typeof item.id === 'string') nodes.push(item.id);
        }
      }
      else if (got && typeof got === 'object') {
        for (const k of Object.keys(got)) if (got[k]) nodes.push(k);
      }
    }
    if (typeof T.getCompletedNodes === 'function') {
      const completed = safeCall(function () { return T.getCompletedNodes(); });
      if (Array.isArray(completed)) nodes.push.apply(nodes, completed);
    }
    let techState = null;
    if (typeof T.getState === 'function') {
      techState = safeCall(function () { return T.getState(); });
      if (techState && typeof techState === 'object' && techState.nodes) {
        if (Array.isArray(techState.nodes)) nodes.push.apply(nodes, techState.nodes);
        else {
          for (const k of Object.keys(techState.nodes)) if (techState.nodes[k]) nodes.push(k);
        }
      }
    }
    let tier = null;
    if (typeof T.tier === 'function') {
      const t = safeCall(function () { return T.tier(); });
      if (Number.isInteger(t)) tier = t;
    } else if (typeof T.getTier === 'function') {
      const t2 = safeCall(function () { return T.getTier(); });
      if (Number.isInteger(t2)) tier = t2;
    } else if (typeof T.tier === 'number') {
      tier = T.tier;
    } else if (T.state && Number.isInteger(T.state.tier)) {
      tier = T.state.tier;
    } else if (techState && Number.isInteger(techState.tier)) {
      tier = techState.tier;
    }
    if (Number.isInteger(tier)) {
      const t = Math.max(1, Math.min(5, tier));
      if (l.tech.tier !== t) {
        l.tech.tier = t;
        changed = true;
      }
    }
    if (typeof T.isUnlocked === 'function') {
      for (const n of ['industry', 'exploration']) {
        if (l.projects[n]) continue;
        const ids = (projectCandidatesFor(l)[n] || []).concat(commonProjectNodes(n));
        for (const id of ids) {
          if (safeCall(function () { return T.isUnlocked(id); }) === true) {
            l.projects[n] = true;
            changed = true;
            break;
          }
        }
      }
      for (const n of ['industry', 'exploration']) {
        if (l.projects[n] || typeof T.isProjectUnlocked !== 'function') continue;
        const projectId = n === 'industry' ? 'ring_megastructure' : 'human_database_repair';
        if (safeCall(function () { return T.isProjectUnlocked(projectId); }) === true) {
          l.projects[n] = true;
          changed = true;
        }
      }
      for (const id of [def.uniqueTech.id, def.finalTech.id, def.uniqueTech.legacyId, def.finalTech.legacyId].filter(Boolean)) {
        if (safeCall(function () { return T.isUnlocked(id); }) === true) {
          if (!l.tech.nodes[id]) {
            l.tech.nodes[id] = true;
            changed = true;
          }
        }
      }
    }
    for (const n of nodes) {
      if (typeof n === 'string' && !l.tech.nodes[n]) {
        l.tech.nodes[n] = true;
        changed = true;
      }
    }
    // 可选集成：tech 暴露 hasShip 时，舰船造好后自动激活世界层舰船（只在未激活且未被击毁时；重建由 tech/space 调 enableShip）
    if (!l.ship.active && !l.ship.destroyed) {
      let hasShip = false;
      if (typeof T.hasShip === 'function') {
        const v = safeCall(function () { return T.hasShip(); });
        hasShip = v !== false && v !== undefined && v !== null && !(typeof v.then === 'function') && (v === true || typeof v === 'object');
      } else if (T.state && T.state.ship && (T.state.ship.built === true || T.state.ship.active === true)) {
        hasShip = true;
      }
      if (hasShip) {
        const er = enableShip(l.id, {});
        if (er.ok) changed = true;
      }
    }
    const before = JSON.stringify([l.tech.final, l.projects, l.tech.unique]);
    applyTechDerived(l);
    if (before !== JSON.stringify([l.tech.final, l.projects, l.tech.unique])) changed = true;
    if (changed) {
      fire('r2_world_tech', { leaderId: l.id, tier: l.tech.tier, final: l.tech.final, projects: clone(l.projects), nodes: techNodeIds(l), by: 'refreshPlayerTech' });
    }
    return { ok: true, changed };
  }
  W.refreshPlayerTech = refreshPlayerTech;

  /** 同盟期间可借用的独有/最终科技；解除同盟后不再返回（实时计算，不永久保留）。 */
  function borrowedTech(leaderId) {
    const l = getLeader(leaderId);
    const out = [];
    const seen = {};
    if (!l) return out;
    for (const allyId of allyIdsOf(leaderId)) {
      const a = getLeader(allyId);
      if (!a || a.eliminated) continue;
      const adef = LEADER_DEF[allyId];
      const uniques = Array.isArray(a.tech.unique) ? a.tech.unique.slice() : [];
      for (const n of uniques) {
        if (seen[n]) continue;
        seen[n] = true;
        out.push({ from: allyId, nodeId: n, kind: 'unique', name: n === adef.uniqueTech.id ? adef.uniqueTech.name : n });
      }
      if (a.tech.final) {
        const n = adef.finalTech.id;
        if (!seen[n]) {
          seen[n] = true;
          out.push({ from: allyId, nodeId: n, kind: 'final', name: adef.finalTech.name });
        }
      }
    }
    return out;
  }
  W.borrowedTech = function (leaderId) {
    return clone(borrowedTech(actor(leaderId)));
  };
  W.borrowedTechs = W.borrowedTech;
  /** 是否拥有或可借用某科技节点（tech 可在查询解锁时调用）。 */
  W.hasTech = function (leaderId, nodeId) {
    if (nodeId === undefined && typeof leaderId === 'string' && !S.leaders[leaderId]) {
      nodeId = leaderId;
      leaderId = S.playerId;
    }
    requireLeader(actor(leaderId));
    if (typeof nodeId !== 'string') throw new TypeError('[R2.world] hasTech 的 nodeId 须为字符串');
    const l = requireLeader(actor(leaderId));
    const def = LEADER_DEF[l.id];
    if (l.tech.nodes[nodeId]) return true;
    if (l.tech.unique.includes(nodeId)) return true;
    if (l.tech.final && (def.uniqueTech.id === nodeId || def.finalTech.id === nodeId || def.uniqueTech.legacyId === nodeId || def.finalTech.legacyId === nodeId)) return true;
    const b = borrowedTech(l.id);
    for (const x of b) if (x.nodeId === nodeId) return true;
    return false;
  };
  W.nodeIds = function (leaderId) {
    const l = requireLeader(actor(leaderId));
    return techNodeIds(l).concat(l.tech.unique.filter(function (n) { return !l.tech.nodes[n]; }));
  };

  // —— 外交动作 ——
  function createProposal(from, to, kind) {
    for (const p of S.proposals) {
      if (p.status === 'pending' && p.kind === kind && pairKey(p.from, p.to) === pairKey(from, to)) {
        return { existing: true, proposal: p };
      }
    }
    S.proposalSeq += 1;
    const p = { id: 'proposal_' + S.proposalSeq, from, to, kind, day: today(), status: 'pending' };
    S.proposals.push(p);
    fire('r2_world_proposal', clone(p));
    if (to === S.playerId) {
      fire('r2_world_alert', { leaderId: to, kind: 'proposal', proposalId: p.id, from, proposalKind: kind });
    }
    return { existing: false, proposal: p };
  }
  function aiAllianceAccept(targetId, proposerId) {
    const t = getLeader(targetId);
    const p = getLeader(proposerId);
    if (!t || !p || t.eliminated || p.eliminated) return false;
    if (relationStatus(targetId, proposerId) !== 'neutral') return false;
    if (allyIdsOf(targetId).length >= 2 || allyIdsOf(proposerId).length >= 2) return false;
    const ratio = Math.min(1.5, powerScore(proposerId) / Math.max(1, powerScore(targetId)));
    let score = t.personality.diplomacy * 0.45 + ratio * 0.2 + 0.2;
    let common = 0;
    for (const x of S.activeLeaders) {
      if (x === targetId || x === proposerId) continue;
      if (relationStatus(proposerId, x) === 'war' && relationStatus(targetId, x) === 'war') common += 1;
    }
    score += Math.min(0.2, common * 0.1);
    if (t.personality.aggression > 0.7) score -= 0.1;
    return score >= cfg.aiAllianceThreshold;
  }
  function aiPeaceAccept(targetId, proposerId) {
    const t = getLeader(targetId);
    const p = getLeader(proposerId);
    if (!t || !p || t.eliminated || p.eliminated) return false;
    if (relationStatus(targetId, proposerId) !== 'war') return false;
    const ratio = powerScore(targetId) / Math.max(1, powerScore(proposerId));
    const rec = S.relations[pairKey(targetId, proposerId)];
    const warDays = rec ? today() - rec.sinceDay : 999;
    if (ratio < 0.8) return true;
    if (warDays > 30) return true;
    if (t.personality.aggression < 0.4) return true;
    return nextRandom() < 0.35;
  }

  /** 结盟：需双方有通讯站且已见过；目标为玩家时转为待处理提案；目标为 AI 时当场由 AI 决定。 */
  W.offerAlliance = function (from, to) {
    requireStarted();
    const a = requireLeader(from);
    const b = requireLeader(to);
    if (a.id === b.id) return { ok: false, reason: 'self' };
    if (a.eliminated || b.eliminated) return { ok: false, reason: 'eliminated' };
    if (!a.met[b.id]) return { ok: false, reason: 'not_met' };
    if (!hasCommStation(a.id)) return { ok: false, reason: 'no_comm_station' };
    if (!hasCommStation(b.id)) return { ok: false, reason: 'target_no_comm_station' };
    const st = relationStatus(a.id, b.id);
    if (st === 'ally') return { ok: true, accepted: true, already: true };
    if (st === 'war') return { ok: false, reason: 'at_war' };
    if (b.id === S.playerId) {
      const pr = createProposal(a.id, b.id, 'alliance');
      return { ok: true, accepted: false, pending: true, proposalId: pr.proposal.id, already: pr.existing };
    }
    const accept = aiAllianceAccept(b.id, a.id);
    if (accept) setRelation(a.id, b.id, 'ally', a.id);
    return { ok: true, accepted: accept, reason: accept ? undefined : 'refused' };
  };
  /** 解除同盟：同盟结束，借用的科技与共享视野随即失效。 */
  W.breakAlliance = function (from, to) {
    requireStarted();
    const a = requireLeader(from);
    const b = requireLeader(to);
    if (a.id === b.id) return { ok: false, reason: 'self' };
    if (relationStatus(a.id, b.id) !== 'ally') return { ok: false, reason: 'not_allied' };
    setRelation(a.id, b.id, 'neutral', a.id);
    return { ok: true };
  };
  /** 宣战：需已见过且有通讯站；同盟会自动转为敌对。 */
  W.declareWar = function (from, to) {
    requireStarted();
    const a = requireLeader(from);
    const b = requireLeader(to);
    if (a.id === b.id) return { ok: false, reason: 'self' };
    if (a.eliminated || b.eliminated) return { ok: false, reason: 'eliminated' };
    if (!a.met[b.id]) return { ok: false, reason: 'not_met' };
    if (!hasCommStation(a.id)) return { ok: false, reason: 'no_comm_station' };
    if (relationStatus(a.id, b.id) === 'war') return { ok: true, already: true };
    const before = relationStatus(a.id, b.id);
    setRelation(a.id, b.id, 'war', a.id);
    return { ok: true, was: before };
  };
  /** 求和：需处于战争；目标为玩家时转为提案；目标为 AI 时由 AI 按实力/战争时长/性格决定。 */
  W.offerPeace = function (from, to) {
    requireStarted();
    const a = requireLeader(from);
    const b = requireLeader(to);
    if (a.id === b.id) return { ok: false, reason: 'self' };
    if (relationStatus(a.id, b.id) !== 'war') return { ok: false, reason: 'not_at_war' };
    if (!hasCommStation(a.id)) return { ok: false, reason: 'no_comm_station' };
    if (!hasCommStation(b.id)) return { ok: false, reason: 'target_no_comm_station' };
    if (b.id === S.playerId) {
      const pr = createProposal(a.id, b.id, 'peace');
      return { ok: true, accepted: false, pending: true, proposalId: pr.proposal.id, already: pr.existing };
    }
    const accept = aiPeaceAccept(b.id, a.id);
    if (accept) setRelation(a.id, b.id, 'neutral', a.id);
    return { ok: true, accepted: accept, reason: accept ? undefined : 'refused' };
  };
  /** 待处理提案（默认只看 incoming 的 pending；onlyPending=false 看全部历史）。 */
  W.proposals = function (leaderId, onlyPending) {
    const id = actor(leaderId);
    const pendingOnly = onlyPending === undefined ? true : !!onlyPending;
    return clone(S.proposals.filter(function (p) {
      if (p.from !== id && p.to !== id) return false;
      if (pendingOnly && p.status !== 'pending') return false;
      return true;
    }));
  };
  /** 回应提案（仅收件人；当前主要是玩家回应 AI 的结盟/求和提案）。 */
  W.respondProposal = function (proposalId, accept) {
    requireStarted();
    const pr = S.proposals.filter(function (p) { return p.id === proposalId; })[0];
    if (!pr) return { ok: false, reason: 'not_found' };
    if (pr.status !== 'pending') return { ok: false, reason: 'resolved', status: pr.status };
    if (pr.to !== S.playerId) return { ok: false, reason: 'not_recipient' };
    const responder = getLeader(pr.to);
    if (!responder || responder.eliminated) return { ok: false, reason: 'eliminated' };
    if (!hasCommStation(responder.id)) return { ok: false, reason: 'no_comm_station' };
    if (accept !== true) {
      pr.status = 'declined';
      fire('r2_world_proposal', clone(pr));
      return { ok: true, accepted: false };
    }
    const from = getLeader(pr.from);
    if (!from || from.eliminated) {
      pr.status = 'declined';
      return { ok: false, reason: 'proposer_gone' };
    }
    if (pr.kind === 'alliance') {
      if (relationStatus(pr.from, pr.to) !== 'neutral') {
        pr.status = 'declined';
        return { ok: false, reason: 'not_neutral' };
      }
      if (!hasCommStation(pr.from)) {
        pr.status = 'declined';
        return { ok: false, reason: 'proposer_no_comm_station' };
      }
      setRelation(pr.from, pr.to, 'ally', pr.to);
    } else if (pr.kind === 'peace') {
      if (relationStatus(pr.from, pr.to) !== 'war') {
        pr.status = 'declined';
        return { ok: false, reason: 'not_at_war' };
      }
      setRelation(pr.from, pr.to, 'neutral', pr.to);
    } else {
      return { ok: false, reason: 'bad_kind' };
    }
    pr.status = 'accepted';
    fire('r2_world_proposal', clone(pr));
    return { ok: true, accepted: true };
  };

  // ===== 市场（全局共享交易池；能量块货币；不卖能量块/科技/研究数据/数据库核心/船体模块） =====
  function clampPressure(x) {
    return Math.max(cfg.marketPressureMin, Math.min(cfg.marketPressureMax, x));
  }
  function pressureOf(itemId) {
    const p = S.market.pressure[itemId];
    return typeof p === 'number' ? p : 0;
  }
  function priceOf(itemId) {
    const g = MARKET_GOODS[itemId];
    if (!g) return null;
    const raw = g.base * (1 + pressureOf(itemId));
    return Math.round(raw * 100) / 100;
  }
  function addPressure(itemId, delta) {
    S.market.pressure[itemId] = clampPressure(pressureOf(itemId) + delta);
  }
  function recordTrade(leaderId, side, itemId, qty, price) {
    S.market.trades.push({ day: today(), leaderId, side, itemId, qty, price });
    if (S.market.trades.length > 200) S.market.trades.splice(0, S.market.trades.length - 200);
  }
  function r1Space(leaderId, itemId) {
    let space = 0;
    if (!dss.item) return 0;
    for (const b of r1Containers(leaderId)) space += dss.item.space(b.container, itemId);
    return space;
  }
  function r1AddItem(leaderId, itemId, n) {
    let left = n;
    for (const b of r1Containers(leaderId)) {
      if (left <= 0) break;
      left = dss.item.add(b.container, itemId, left);
    }
    return left;
  }
  function r1TakeItem(leaderId, itemId, n) {
    let left = n;
    for (const b of r1Containers(leaderId)) {
      if (left <= 0) break;
      const have = dss.item.count(b.container, itemId);
      const take = Math.min(have, left);
      if (take > 0) {
        dss.item.remove(b.container, itemId, take);
        left -= take;
      }
    }
    return left;
  }
  function r1Count(leaderId, itemId) {
    let n = 0;
    for (const b of r1Containers(leaderId)) n += dss.item.count(b.container, itemId);
    return n;
  }
  W.marketGoods = function () {
    return clone(DATA.marketGoods.map(function (g) {
      return { id: g.id, name: g.name, base: g.base, price: priceOf(g.id), pressure: Math.round(pressureOf(g.id) * 10000) / 10000 };
    }));
  };
  W.marketPrice = function (itemId) {
    if (typeof itemId !== 'string') return null;
    return priceOf(itemId);
  };
  W.market = function () {
    return {
      goods: W.marketGoods(),
      trades: clone(S.market.trades.slice(-50)),
      lastDay: S.market.lastDay,
      currency: 'energy_block',
    };
  };
  W.marketHistory = function () {
    return clone(S.market.trades);
  };
  /**
   * 市场买卖唯一实现：side='buy' 用能量块买 itemId，side='sell' 卖 itemId 换能量块。
   * 玩家有 R1 核心容器时扣/加真实物品（world-only 测试走 leader.res）；AI 只走真实 R2.ai 实例 network 库存。需通讯站。
   */
  /**
   * AI 市场交易：只读写真实实例库存（networkInventory/Add/Take）；容量不足或能量不足即失败，
   * 绝不回滚到抽象资源。先检查能量块，再尝试入仓；入仓不足则把已入部分退回并失败。
   */
  function aiMarketTrade(l, itemId, qty, side, price) {
    const inst = aiInstanceFor(l.id);
    if (!inst) return { ok: false, reason: 'ai_instance_unavailable' };
    const energy = 'energy_block';
    const inv = aiInventoryOf(inst);
    if (!inv) return { ok: false, reason: 'ai_instance_unavailable' };
    if (side === 'buy') {
      const cost = Math.ceil(price * qty);
      if ((inv[energy] || 0) < cost) return { ok: false, reason: 'missing_items', missing: energy, need: cost, have: inv[energy] || 0 };
      const overflow = aiAddItems(inst, { [itemId]: qty });
      if (!overflow) return { ok: false, reason: 'ai_instance_unavailable' };
      const short = overflow && overflow[itemId] ? overflow[itemId] : 0;
      if (short > 0) {
        const added = qty - short;
        if (added > 0) aiTakeItems(inst, { [itemId]: added });
        return { ok: false, reason: 'no_room' };
      }
      if (!aiTakeItems(inst, { [energy]: cost })) {
        aiTakeItems(inst, { [itemId]: qty });
        return { ok: false, reason: 'missing_items', missing: energy, need: cost, have: (aiInventoryOf(inst)[energy] || 0) };
      }
      addPressure(itemId, qty / cfg.marketLiquidity);
      recordTrade(l.id, 'buy', itemId, qty, price);
      fire('r2_world_market', { leaderId: l.id, side: 'buy', itemId, qty, price, newPrice: priceOf(itemId), ai: true });
      return { ok: true, side: 'buy', itemId, qty, paid: cost, price, newPrice: priceOf(itemId), ai: true };
    }
    if (side === 'sell') {
      const revenue = Math.max(1, Math.floor(price * qty));
      if ((inv[itemId] || 0) < qty) return { ok: false, reason: 'missing_items', missing: itemId, need: qty, have: inv[itemId] || 0 };
      if (!aiTakeItems(inst, { [itemId]: qty })) return { ok: false, reason: 'ai_instance_take_failed' };
      const overflow = aiAddItems(inst, { [energy]: revenue });
      if (!overflow) {
        aiAddItems(inst, { [itemId]: qty });
        return { ok: false, reason: 'ai_instance_unavailable' };
      }
      const short = overflow && overflow[energy] ? overflow[energy] : 0;
      if (short > 0) {
        const added = revenue - short;
        if (added > 0) aiTakeItems(inst, { [energy]: added });
        aiAddItems(inst, { [itemId]: qty });
        return { ok: false, reason: 'no_room' };
      }
      addPressure(itemId, -qty / cfg.marketLiquidity);
      recordTrade(l.id, 'sell', itemId, qty, price);
      fire('r2_world_market', { leaderId: l.id, side: 'sell', itemId, qty, price, newPrice: priceOf(itemId), ai: true });
      return { ok: true, side: 'sell', itemId, qty, gained: revenue, price, newPrice: priceOf(itemId), ai: true };
    }
    return { ok: false, reason: 'bad_side' };
  }
  function marketTrade(leaderId, itemId, qty, side) {
    if (!S.started) return { ok: false, reason: 'not_started' };
    const l = requireLeader(leaderId);
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    if (!MARKET_GOODS[itemId]) return { ok: false, reason: 'not_tradable' };
    if (!Number.isInteger(qty) || qty <= 0 || qty > 99999) return { ok: false, reason: 'bad_quantity' };
    if (!hasCommStation(l.id)) return { ok: false, reason: 'no_comm_station' };
    const price = priceOf(itemId);
    const energy = 'energy_block';
    if (l.ai) return aiMarketTrade(l, itemId, qty, side, price);
    const onR1 = useR1(l.id);
    if (side === 'buy') {
      const cost = Math.ceil(price * qty);
      if (onR1) {
        const haveEnergy = r1Count(l.id, energy);
        if (haveEnergy < cost) return { ok: false, reason: 'missing_items', missing: energy, need: cost, have: haveEnergy };
        if (r1Space(l.id, itemId) < qty) return { ok: false, reason: 'no_room' };
        r1TakeItem(l.id, energy, cost);
        r1AddItem(l.id, itemId, qty);
      } else {
        const haveEnergy = l.res[energy] || 0;
        if (haveEnergy < cost) return { ok: false, reason: 'missing_items', missing: energy, need: cost, have: haveEnergy };
        l.res[energy] = haveEnergy - cost;
        l.res[itemId] = (l.res[itemId] || 0) + qty;
      }
      addPressure(itemId, qty / cfg.marketLiquidity);
      recordTrade(l.id, 'buy', itemId, qty, price);
      fire('r2_world_market', { leaderId: l.id, side: 'buy', itemId, qty, price, newPrice: priceOf(itemId) });
      if (l.id === S.playerId) fire('r2_world_alert', { leaderId: l.id, kind: 'market', side: 'buy', itemId, qty });
      return { ok: true, side: 'buy', itemId, qty, paid: cost, price, newPrice: priceOf(itemId) };
    }
    if (side === 'sell') {
      const revenue = Math.max(1, Math.floor(price * qty));
      if (onR1) {
        const have = r1Count(l.id, itemId);
        if (have < qty) return { ok: false, reason: 'missing_items', missing: itemId, need: qty, have };
        if (r1Space(l.id, energy) < revenue) return { ok: false, reason: 'no_room' };
        r1TakeItem(l.id, itemId, qty);
        r1AddItem(l.id, energy, revenue);
      } else {
        const have = l.res[itemId] || 0;
        if (have < qty) return { ok: false, reason: 'missing_items', missing: itemId, need: qty, have };
        l.res[itemId] = have - qty;
        l.res[energy] = (l.res[energy] || 0) + revenue;
      }
      addPressure(itemId, -qty / cfg.marketLiquidity);
      recordTrade(l.id, 'sell', itemId, qty, price);
      fire('r2_world_market', { leaderId: l.id, side: 'sell', itemId, qty, price, newPrice: priceOf(itemId) });
      if (l.id === S.playerId) fire('r2_world_alert', { leaderId: l.id, kind: 'market', side: 'sell', itemId, qty });
      return { ok: true, side: 'sell', itemId, qty, gained: revenue, price, newPrice: priceOf(itemId) };
    }
    return { ok: false, reason: 'bad_side' };
  }
  W.marketBuy = function (leaderId, itemId, qty) {
    if (qty === undefined && typeof leaderId === 'string' && MARKET_GOODS[leaderId]) {
      qty = itemId;
      itemId = leaderId;
      leaderId = S.playerId;
    }
    return marketTrade(actor(leaderId), itemId, qty, 'buy');
  };
  W.marketSell = function (leaderId, itemId, qty) {
    if (qty === undefined && typeof leaderId === 'string' && MARKET_GOODS[leaderId]) {
      qty = itemId;
      itemId = leaderId;
      leaderId = S.playerId;
    }
    return marketTrade(actor(leaderId), itemId, qty, 'sell');
  };

  // ===== 数据库修复终端（每领袖最多 1 座，可建在任意己方核心殖民地；可被攻击） =====
  function explorationAllowed(l) {
    return !cfg.requireExplorationProjectTech || !!l.projects.exploration;
  }
  function ensureTerminalRecord(ownerId, colonyId, opts) {
    if (S.terminals[ownerId]) return null;
    const col = S.colonies[colonyId];
    if (!col) return null;
    const o = opts || {};
    const t = {
      id: 'terminal_' + ownerId,
      owner: ownerId,
      colonyId,
      systemId: col.systemId,
      built: !!o.built,
      readyDay: o.readyDay === undefined ? today() : o.readyDay,
      hp: cfg.terminalHp,
      maxHp: cfg.terminalHp,
      stored: [],
      timer: null,
      timerStartDay: null,
      buildingAddr: o.buildingAddr ? { block: o.buildingAddr.block, x: o.buildingAddr.x, y: o.buildingAddr.y } : null,
    };
    S.terminals[ownerId] = t;
    col.terminalId = t.id;
    const l = getLeader(ownerId);
    if (l) l.terminalId = t.id;
    return t;
  }
  W.terminal = function (leaderId) {
    const t = S.terminals[actor(leaderId)];
    return t ? clone(t) : null;
  };
  W.terminals = function () {
    return clone(Object.keys(S.terminals).map(function (k) { return S.terminals[k]; }));
  };
  W.terminalAt = function (colonyId) {
    for (const k of Object.keys(S.terminals)) {
      if (S.terminals[k].colonyId === colonyId) return clone(S.terminals[k]);
    }
    return null;
  };
  function findBuildSpot(block, type) {
    try {
      if (!dss.grid || !dss.build || typeof dss.build.fit !== 'function' || typeof dss.grid.size !== 'function') return null;
      const size = dss.grid.size(block);
      for (let y = 0; y < size.h; y += 1) {
        for (let x = 0; x < size.w; x += 1) {
          const fit = dss.build.fit(block, type, x, y);
          if (fit && fit.ok) return { x, y };
        }
      }
    } catch (err) {
      void err;
    }
    return null;
  }
  /**
   * 建造数据库修复终端。玩家有 R1 且 database_terminal 已注册时通过 dss.build.place 真实建造（扣 R1 核心材料/排工期）；
   * 玩家在无 R1 建筑定义的 world-only 场景才走降级抽象建造（扣 leader.res，terminalBuildDays 天建成）；AI 一律拒绝代造。每领袖最多 1 座。
   */
  W.buildTerminal = function (leaderId, colonyId) {
    if (colonyId === undefined && typeof leaderId === 'string' && S.colonies[leaderId]) {
      colonyId = leaderId;
      leaderId = S.playerId;
    }
    requireStarted();
    const id = actor(leaderId);
    const l = requireLeader(id);
    if (l.ai) return { ok: false, reason: 'ai_terminal_from_instance_only' };
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    if (S.winner) return { ok: false, reason: 'game_over' };
    if (S.terminals[id]) return { ok: false, reason: 'terminal_exists' };
    const col = colonyId ? S.colonies[colonyId] : null;
    if (!col || col.owner !== id) return { ok: false, reason: 'not_owner' };
    if (!col.hasCore) return { ok: false, reason: 'no_core' };
    // 1) R1 真实建造分支（仅玩家、R1 已加载且建筑已注册）
    if (id === S.playerId && S.flags.r1 && dss.build && dss.place && dss.grid && typeof dss.build.known === 'function' && dss.build.known('database_terminal') && col.block && dss.place.has(col.block) && dss.place.state(col.block) === 'open') {
      const spot = findBuildSpot(col.block, 'database_terminal');
      if (!spot) return { ok: false, reason: 'no_space' };
      const coreAddr = dss.wormhole && typeof dss.wormhole.coreOf === 'function' ? dss.wormhole.coreOf(col.block) : null;
      if (!coreAddr) return { ok: false, reason: 'no_core' };
      let placed;
      try {
        placed = dss.build.place(col.block, 'database_terminal', spot.x, spot.y, { from: coreAddr });
      } catch (err) {
        return { ok: false, reason: 'r1_error', error: String(err && err.message ? err.message : err) };
      }
      if (!placed || !placed.ok) return { ok: false, reason: placed && placed.reason ? placed.reason : 'build_failed', detail: clone(placed || null) };
      const addr = placed.addr || { block: col.block, x: spot.x, y: spot.y };
      let days = cfg.terminalBuildDays;
      try {
        days = dss.build.buildDays(col.block, 'database_terminal', spot.x, spot.y);
      } catch (err) {
        void err;
      }
      const readyDay = today() + days;
      let t = S.terminals[id];
      if (!t) {
        t = ensureTerminalRecord(id, col.id, { built: false, readyDay, buildingAddr: addr });
        if (t) fire('r2_world_terminal_started', { leaderId: id, terminalId: t.id, colonyId: col.id, systemId: col.systemId, readyDay, r1: true });
      }
      return { ok: true, terminalId: t.id, readyDay: t.readyDay, r1: true, addr: clone(addr), task: placed.task || null };
    }
    // 2) 玩家 world-only/降级分支（AI 已在上方被拒绝，不进入）
    const paid = payCost(id, cfg.terminalCost);
    if (!paid.ok) return paid;
    const readyDay = today() + cfg.terminalBuildDays;
    const t = ensureTerminalRecord(id, col.id, { built: false, readyDay, buildingAddr: null });
    if (!t) return { ok: false, reason: 'terminal_exists' };
    fire('r2_world_terminal_started', { leaderId: id, terminalId: t.id, colonyId: col.id, systemId: col.systemId, readyDay, r1: false });
    return { ok: true, terminalId: t.id, readyDay, r1: false, abstract: true };
  };

  function tickTerminals() {
    for (const ownerId of Object.keys(S.terminals)) {
      const t = S.terminals[ownerId];
      const l = getLeader(ownerId);
      if (!t || !l || l.eliminated) continue;
      if (!t.built) {
        if (today() >= t.readyDay) {
          t.built = true;
          fire('r2_world_terminal_built', { leaderId: ownerId, terminalId: t.id, colonyId: t.colonyId, systemId: t.systemId, day: today() });
          if (t.stored.length >= cfg.coresToStore && t.timer === null && explorationAllowed(l)) {
            t.timer = cfg.exploreHoldDays;
            t.timerStartDay = today();
          }
        }
        continue;
      }
      if (t.stored.length >= cfg.coresToStore && explorationAllowed(l)) {
        if (t.timer === null) {
          t.timer = cfg.exploreHoldDays;
          t.timerStartDay = today();
          continue;
        }
        if (t.timerStartDay !== null && today() > t.timerStartDay) {
          t.timer = Math.max(0, t.timer - 1);
          if (t.timer === 0) {
            fire('r2_world_terminal_ready', { leaderId: ownerId, terminalId: t.id, stored: t.stored.length, day: today() });
          }
        }
      } else if (t.timer !== null) {
        t.timer = null;
        t.timerStartDay = null;
        fire('r2_world_terminal_paused', { leaderId: ownerId, terminalId: t.id, stored: t.stored.length, day: today() });
      }
    }
  }

  /** 终端被毁/被攻破：删除记录、存储核心变 loose 掉在该星系（任何人可拾取）、倒计时停止。 */
  function destroyTerminalRecord(t, opts) {
    const o = opts || {};
    const owner = t.owner;
    if (S.terminals[owner] !== t) return { ok: false, reason: 'not_current' };
    const ownerLeader = getLeader(owner);
    const isAI = !!(ownerLeader && ownerLeader.ai);
    // AI 终端必须真实移除实例内对应 database_terminal 建筑；失败则不产生任何世界层后果。
    if (isAI && o.removeBuilding !== false) {
      if (!t.buildingAddr) return { ok: false, reason: 'ai_terminal_address_missing' };
      const removed = aiRemoveRealBuilding(owner, t.buildingAddr);
      if (!removed.ok) return { ok: false, reason: removed.reason || 'ai_terminal_remove_failed' };
    }
    delete S.terminals[owner];
    const colony = S.colonies[t.colonyId];
    const dropped = [];
    for (const coreId of t.stored.slice()) {
      const core = S.cores[coreId];
      if (!core) continue;
      dropCoreLoose(core, t.systemId, t.colonyId);
      dropped.push(coreId);
      fire('r2_world_core_lost', { coreId, from: owner, systemId: t.systemId, colonyId: t.colonyId, reason: 'terminal_lost' });
    }
    if (colony && colony.terminalId === t.id) colony.terminalId = null;
    const l = getLeader(owner);
    if (l && l.terminalId === t.id) l.terminalId = null;
    fire('r2_world_terminal_lost', { leaderId: owner, terminalId: t.id, colonyId: t.colonyId, systemId: t.systemId, droppedCores: dropped.slice(), by: o.by || null, reason: o.reason || 'destroyed', day: today() });
    if (owner === S.playerId) fire('r2_world_alert', { leaderId: owner, kind: 'terminal_lost', colonyId: t.colonyId, droppedCores: dropped.slice() });
    // 实体建筑（R1）一并拆掉；先删记录，避免 unbuild 钩子重复掉落
    const addr = t.buildingAddr;
    if (!isAI && o.removeBuilding !== false && addr && dss.build && typeof dss.build.remove === 'function') {
      try {
        dss.build.remove(addr, { destroyOverflow: true });
      } catch (err) {
        void err;
      }
    }
    return { ok: true, dropped };
  }
  /** 直接摧毁某殖民地的终端（战斗结果回写/抽象攻击用）；信任调用方，不检查战争状态。 */
  W.destroyTerminal = function (colonyId, byLeaderId) {
    requireStarted();
    const col = S.colonies[colonyId];
    if (!col) return { ok: false, reason: 'no_colony' };
    if (!col.owner) return { ok: false, reason: 'no_owner' };
    const t = S.terminals[col.owner];
    if (!t || t.colonyId !== colonyId) return { ok: false, reason: 'no_terminal' };
    return destroyTerminalRecord(t, { by: byLeaderId || null, reason: 'destroyed' });
  };

  // ===== 工业胜利项目 =====
  function industryRate(l) {
    let rate = 1;
    if (l.tech.final && (l.id === 'gpt' || l.id === 'qwen')) rate += 0.25;
    for (const b of borrowedTech(l.id)) {
      if (b.kind === 'final' && (b.from === 'gpt' || b.from === 'qwen')) {
        rate += 0.25;
        break;
      }
    }
    return rate;
  }
  W.startIndustryProject = function (leaderId) {
    requireStarted();
    const id = actor(leaderId);
    const l = requireLeader(id);
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    if (S.winner) return { ok: false, reason: 'game_over' };
    if (l.industry.doneDay !== null) return { ok: false, reason: 'already_done' };
    if (l.industry.active) return { ok: false, reason: 'already_active' };
    if (cfg.requireIndustryProjectTech && !l.projects.industry) return { ok: false, reason: 'locked', project: 'industry' };
    const paid = payCost(id, clone(cfg.industryCost));
    if (!paid.ok) return paid;
    l.industry.active = true;
    l.industry.progress = 0;
    l.industry.needed = cfg.industryDays;
    l.industry.startedDay = today();
    fire('r2_world_industry', { leaderId: id, kind: 'start', project: 'industry', name: DATA.projectNames.industry, day: today() });
    if (id === S.playerId) fire('r2_world_alert', { leaderId: id, kind: 'industry_start' });
    return { ok: true, project: 'industry', needed: l.industry.needed, startedDay: today() };
  };
  function tickIndustry() {
    for (const id of S.activeLeaders) {
      const l = S.leaders[id];
      if (!l || l.eliminated || !l.industry.active) continue;
      l.industry.progress = Math.round((l.industry.progress + industryRate(l)) * 1000) / 1000;
      if (l.industry.progress >= l.industry.needed) {
        l.industry.progress = l.industry.needed;
        l.industry.active = false;
        l.industry.doneDay = today();
        fire('r2_world_industry', { leaderId: id, kind: 'done', project: 'industry', name: DATA.projectNames.industry, day: today() });
        if (id === S.playerId) fire('r2_world_alert', { leaderId: id, kind: 'industry_done' });
      }
    }
  }
  W.industryProgress = function (leaderId) {
    const l = requireLeader(actor(leaderId));
    return {
      leaderId: l.id,
      unlocked: !!l.projects.industry,
      active: l.industry.active,
      progress: l.industry.progress,
      needed: l.industry.needed,
      startedDay: l.industry.startedDay,
      doneDay: l.industry.doneDay,
      name: DATA.projectNames.industry,
      cost: clone(cfg.industryCost),
    };
  };

  // ===== 胜负 =====
  function declareVictory(leaderId, line) {
    if (S.winner) return false;
    const l = getLeader(leaderId);
    if (!l) return false;
    S.winner = { leaderId, line, day: today() };
    S.playerDefeated = leaderId !== S.playerId;
    fire('r2_world_victory', { winner: clone(S.winner), line, day: today() });
    fire('r2_world_alert', { leaderId: S.playerId, kind: 'victory', winner: leaderId, line });
    return true;
  }
  function checkVictory() {
    if (S.winner) return false;
    // 探索
    for (const id of S.order) {
      const l = S.leaders[id];
      if (!l || l.eliminated) continue;
      const t = S.terminals[id];
      if (t && t.built && t.stored.length >= cfg.coresToStore && t.timer !== null && t.timer <= 0) {
        return declareVictory(id, 'explore');
      }
    }
    // 工业
    for (const id of S.order) {
      const l = S.leaders[id];
      if (!l || l.eliminated) continue;
      if (l.industry.doneDay !== null && l.industry.progress >= l.industry.needed) {
        return declareVictory(id, 'industry');
      }
    }
    // 征服
    const alive = S.activeLeaders.filter(function (id) { return S.leaders[id] && !S.leaders[id].eliminated; });
    if (alive.length === 1 && S.activeLeaders.length >= 2) {
      return declareVictory(alive[0], 'conquest');
    }
    return false;
  }
  W.victory = function () {
    return {
      winner: S.winner ? clone(S.winner) : null,
      gameOver: !!S.winner,
      playerDefeated: !!S.playerDefeated,
      day: today(),
      lines: DATA.victoryLines,
    };
  };
  W.winner = function () {
    return S.winner ? clone(S.winner) : null;
  };
  W.gameOver = function () {
    return !!S.winner;
  };
  W.victoryProgress = function (leaderId) {
    const id = actor(leaderId);
    const l = requireLeader(id);
    const t = S.terminals[id];
    const alive = S.activeLeaders.filter(function (x) { return S.leaders[x] && !S.leaders[x].eliminated; });
    return {
      leaderId: id,
      eliminated: !!l.eliminated,
      winner: S.winner ? clone(S.winner) : null,
      explore: {
        name: DATA.projectNames.exploration,
        coresTotal: cfg.coresTotal,
        coresNeeded: cfg.coresToStore,
        stored: t ? t.stored.length : 0,
        onShip: l.ship.cargo[cfg.coreItemId] || 0,
        terminal: !!t,
        terminalBuilt: !!(t && t.built),
        terminalReadyDay: t ? t.readyDay : null,
        timer: t ? t.timer : null,
        timerMax: cfg.exploreHoldDays,
        allowed: explorationAllowed(l),
        projectUnlocked: !!l.projects.exploration,
      },
      industry: {
        name: DATA.projectNames.industry,
        unlocked: !!l.projects.industry,
        active: l.industry.active,
        progress: l.industry.progress,
        needed: l.industry.needed,
        startedDay: l.industry.startedDay,
        doneDay: l.industry.doneDay,
      },
      conquest: {
        alive: alive.length,
        eliminatedCount: S.activeLeaders.length - alive.length,
        cores: coreCount(id),
        coreCapacity: Math.max(1, Math.min(cfg.aiCoreCapMax, l.tech.tier)),
      },
      tech: { tier: l.tech.tier, final: l.tech.final },
    };
  };

  // ===== 战斗抽象结算 / 战斗结果回写 / 淘汰 =====
  function finalTechDefs(l) {
    const out = [];
    if (l.tech.final) out.push(LEADER_DEF[l.id].finalTech);
    for (const b of borrowedTech(l.id)) {
      if (b.kind !== 'final') continue;
      const def = LEADER_DEF[b.from];
      if (def) out.push(def.finalTech);
    }
    return out;
  }
  function finalMultiplier(l, key) {
    let m = 1;
    for (const f of finalTechDefs(l)) {
      if (typeof f[key] === 'number') m *= f[key];
    }
    return m;
  }
  function shipPowerInternal(l) {
    if (!l.ship.active) return 0;
    return l.ship.attack * finalMultiplier(l, 'attackFactor');
  }
  W.shipPower = function (leaderId) {
    const l = requireLeader(actor(leaderId));
    return Math.round(shipPowerInternal(l) * 100) / 100;
  };
  function colonyDefenseInternal(colony) {
    if (!colony || !colony.owner) return 0;
    const l = getLeader(colony.owner);
    if (!l) return 0;
    let d;
    if (l.id === S.playerId) {
      d = 8 + Math.max(0, l.tech.tier - 1) * 4;
      d += countR1Built(l.id, 'basic_turret') * 12 + countR1Built(l.id, 'barrier_tower') * 8;
      d += colony.defenseBonus || 0;
    } else {
      d = 8 + Math.max(0, l.tech.tier - 1) * 4 + (colony.defenseBonus || 0);
      const tw = colony.realTowers;
      if (tw) d += (tw.basic_turret || 0) * 12 + (tw.barrier_tower || 0) * 8;
    }
    if (l.ship.active && !l.ship.jumping && l.ship.system === colony.systemId) d += l.ship.defense;
    return Math.round(d * finalMultiplier(l, 'defenseFactor'));
  }
  W.colonyDefense = function (colonyId) {
    const col = S.colonies[colonyId];
    return col ? colonyDefenseInternal(col) : null;
  };
  /** 供 base/space 同步防御塔/护盾/升级等世界层未建模的防御贡献（加到该殖民地的抽象防御上）。 */
  W.setColonyDefenseBonus = function (colonyId, bonus) {
    const col = S.colonies[colonyId];
    if (!col) return { ok: false, reason: 'no_colony' };
    col.defenseBonus = Number.isFinite(bonus) ? bonus : 0;
    return { ok: true, defense: colonyDefenseInternal(col), defenseBonus: col.defenseBonus };
  };
  W.addColonyDefenseBonus = function (colonyId, delta) {
    const col = S.colonies[colonyId];
    if (!col) return { ok: false, reason: 'no_colony' };
    col.defenseBonus = (col.defenseBonus || 0) + (Number.isFinite(delta) ? delta : 0);
    return { ok: true, defense: colonyDefenseInternal(col), defenseBonus: col.defenseBonus };
  };

  function destroyShipInternal(leaderId, systemId, opts) {
    const l = getLeader(leaderId);
    if (!l) return { ok: false, reason: 'no_leader' };
    const o = opts || {};
    const ship = l.ship;
    const sysId = systemId || ship.system;
    const dropped = dropShipCores(l, sysId);
    // 真实实例舰船同一套流程损失：世界舰被毁时从 R2.tech 船坞记录移除对应 sourceShipId（只调动一次）。
    if (l.ai && !o.skipAiRemove && ship.sourceShipId) {
      if (!Array.isArray(ship.retiredShipIds)) ship.retiredShipIds = [];
      if (!ship.retiredShipIds.includes(ship.sourceShipId)) {
        aiRemoveShip(l.id, ship.sourceShipId);
        ship.retiredShipIds.push(ship.sourceShipId);
      }
    }
    if (l.ai) ship.sourceShipId = null;
    ship.cargo = {};
    ship.active = false;
    ship.destroyed = true;
    ship.jumping = null;
    ship.rebuildDay = null; // AI 重建舰船由真实船坞+船体/模块流程完成；世界层不设重建倒计时
    fire('r2_world_ship_lost', { leaderId: l.id, systemId: sysId, droppedCores: dropped.slice(), day: today() });
    if (l.id === S.playerId) fire('r2_world_alert', { leaderId: l.id, kind: 'ship_lost', systemId: sysId, droppedCores: dropped.slice() });
    return { ok: true, droppedCores: dropped };
  }
  W.destroyShip = function (leaderId, systemId) {
    requireStarted();
    return destroyShipInternal(actor(leaderId), systemId);
  };

  /** 殖民地失去核心：终端一并被毁，殖民地变无主（记录保留，可被重新登陆）。 */
  function abandonColony(col, byLeaderId, reason) {
    const owner = col.owner;
    if (!owner) return { ok: false, reason: 'no_owner' };
    const t = S.terminals[owner];
    const ownerLeader = getLeader(owner);
    if (t && t.colonyId === col.id) {
      destroyTerminalRecord(t, { by: byLeaderId || null, reason: 'core_lost', removeBuilding: !(ownerLeader && ownerLeader.ai) });
    }
    const l = getLeader(owner);
    col.owner = null;
    col.hasCore = false;
    col.abandoned = true;
    col.abandonedBy = byLeaderId || null;
    col.abandonedDay = today();
    col.coreLost = true;
    col.terminalId = null;
    if (l) l.colonies = l.colonies.filter(function (id) { return id !== col.id; });
    fire('r2_world_colony_lost', { colonyId: col.id, owner, by: byLeaderId || null, systemId: col.systemId, reason: reason || 'core_destroyed', day: today() });
    if (owner === S.playerId) fire('r2_world_alert', { leaderId: owner, kind: 'colony_lost', colonyId: col.id, systemId: col.systemId });
    if (l) maybeEliminate(owner, byLeaderId || null);
    return { ok: true, previousOwner: owner };
  }
  /** 摧毁某殖民地的虫洞核心（战斗结果回写/抽象攻击用）；无核心即无主，无核心即淘汰。 */
  W.destroyCore = function (colonyId, byLeaderId) {
    requireStarted();
    const col = S.colonies[colonyId];
    if (!col) return { ok: false, reason: 'no_colony' };
    if (!col.owner) return { ok: false, reason: 'no_owner' };
    if (!col.hasCore) return { ok: false, reason: 'no_core' };
    const ownerLeader = getLeader(col.owner);
    if (ownerLeader && ownerLeader.ai) {
      if (!col.aiCoreBlock) return { ok: false, reason: 'ai_real_core_not_found' };
      const real = aiDestroyRealCore(ownerLeader, col);
      if (!real.ok) return real;
      ownerLeader.realCoreCount = Math.max(0, (typeof ownerLeader.realCoreCount === 'number' ? ownerLeader.realCoreCount : 1) - 1);
      col.aiCoreBlock = null;
      const rr = abandonColony(col, byLeaderId || null, 'core_destroyed');
      return { ok: true, previousOwner: rr.previousOwner, realBlock: real.block };
    }
    const r = abandonColony(col, byLeaderId || null, 'core_destroyed');
    if (col.owner === null && r.previousOwner === S.playerId) fire('r2_world_alert', { leaderId: S.playerId, kind: 'core_lost', colonyId: col.id });
    return r;
  };

  function eliminateLeader(leaderId, byLeaderId) {
    const l = getLeader(leaderId);
    if (!l || l.eliminated) return { ok: false, reason: 'already_eliminated' };
    if (l.ai) {
      const AI = root.R2 && root.R2.ai;
      if (!AI || typeof AI.destroy !== 'function') {
        throw new Error('[R2.world] 缺少 R2.ai.destroy，无法停止被淘汰 AI 的真实实例：' + l.id);
      }
      // 淘汰立即销毁 iframe/实例/实例存档前缀；之后 advanceTo 永久跳过该 AI。
      AI.destroy(l.id);
    }
    l.eliminated = true;
    if (l.id === S.playerId) S.playerDefeated = true;
    const t = S.terminals[l.id];
    if (t) destroyTerminalRecord(t, { by: byLeaderId || null, reason: 'eliminated', removeBuilding: !l.ai });
    for (const cid of l.colonies.slice()) {
      const col = S.colonies[cid];
      if (!col) continue;
      col.owner = null;
      col.hasCore = false;
      col.abandoned = true;
      col.abandonedBy = byLeaderId || null;
      col.abandonedDay = today();
      col.terminalId = null;
      fire('r2_world_colony_lost', { colonyId: col.id, owner: leaderId, by: byLeaderId || null, systemId: col.systemId, reason: 'eliminated', day: today() });
    }
    l.colonies = [];
    if (l.ship.active || Object.keys(l.ship.cargo || {}).length > 0) dropShipCores(l, l.ship.system);
    l.ship.cargo = {};
    l.ship.active = false;
    l.ship.destroyed = true;
    l.ship.jumping = null;
    l.ship.rebuildDay = null;
    fire('r2_world_eliminated', { leaderId, by: byLeaderId || null, day: today() });
    fire('r2_world_alert', { leaderId: S.playerId, kind: leaderId === S.playerId ? 'defeated' : 'eliminated', other: leaderId });
    checkVictory();
    return { ok: true };
  }
  function maybeEliminate(leaderId, byLeaderId) {
    const l = getLeader(leaderId);
    if (!l || l.eliminated) return false;
    if (l.ai && !l.aiReady) return false; // 实例尚未同步真实核心数，不能淘汰
    if (coreCount(leaderId) > 0) return false;
    eliminateLeader(leaderId, byLeaderId || null);
    return true;
  }

  /**
   * 世界层抽象殖民地攻防结算（要求已宣战、舰船在目标星系）。玩家不在场时由 AI 使用；space 也可用于离线抽象结算。
   * 攻击力≈防御力→攻方胜；否则被击退；攻击力不足防御的一半→攻方舰毁。胜利时先毁终端（核心掉落），其次毁核心。
   */
  W.attackColony = function (attackerId, colonyId) {
    if (colonyId === undefined && typeof attackerId === 'string' && S.colonies[attackerId]) {
      colonyId = attackerId;
      attackerId = S.playerId;
    }
    requireStarted();
    const a = requireLeader(attackerId);
    const col = S.colonies[colonyId];
    if (!col || !col.owner) return { ok: false, reason: 'no_target' };
    if (col.owner === a.id) return { ok: false, reason: 'own_colony' };
    if (a.eliminated) return { ok: false, reason: 'eliminated' };
    if (S.winner) return { ok: false, reason: 'game_over' };
    if (relationStatus(a.id, col.owner) !== 'war') return { ok: false, reason: 'not_at_war' };
    const ship = a.ship;
    if (!ship.active) return { ok: false, reason: 'no_ship' };
    if (ship.jumping) return { ok: false, reason: 'jumping' };
    if (ship.system !== col.systemId) return { ok: false, reason: 'not_here' };
    const target = col.owner;
    const attack = shipPowerInternal(a);
    const defense = colonyDefenseInternal(col);
    const roll = 0.9 + nextRandom() * 0.2;
    const attackRoll = attack * roll;
    let outcome;
    let destroyed = null;
    let coreDropped = [];
    if (attackRoll >= defense) {
      const t = S.terminals[target];
      if (t && t.colonyId === col.id) {
        const r = destroyTerminalRecord(t, { by: a.id, reason: 'attacked' });
        if (!r || !r.ok) return { ok: false, reason: r && r.reason ? r.reason : 'terminal_remove_failed' };
        outcome = 'terminal_destroyed';
        destroyed = 'terminal';
        coreDropped = (r.dropped || []).slice();
      } else if (col.hasCore) {
        const ownerLeader = getLeader(col.owner);
        if (ownerLeader && ownerLeader.ai) {
          const rr = W.destroyCore(col.id, a.id);
          if (!rr || !rr.ok) return { ok: false, reason: rr && rr.reason ? rr.reason : 'ai_core_remove_failed' };
        } else {
          abandonColony(col, a.id, 'core_destroyed');
        }
        outcome = 'core_destroyed';
        destroyed = 'core';
      } else {
        return { ok: true, outcome: 'nothing', attacker: a.id, defender: target, colonyId, attack: Math.round(attack * 10) / 10, defense, day: today() };
      }
    } else if (attackRoll * cfg.attackReturnRatio >= defense) {
      outcome = 'repelled';
    } else {
      destroyShipInternal(a.id, ship.system);
      outcome = 'ship_lost';
    }
    const result = {
      ok: true,
      outcome,
      attacker: a.id,
      defender: target,
      colonyId,
      systemId: col.systemId,
      attack: Math.round(attack * 10) / 10,
      defense: Math.round(defense * 10) / 10,
      destroyed,
      droppedCores: coreDropped.slice(),
      day: today(),
    };
    fire('r2_world_battle', clone(result));
    if (a.id === S.playerId || target === S.playerId) fire('r2_world_alert', { leaderId: S.playerId, kind: 'battle', result: clone(result) });
    return result;
  };

  /** 战斗结果回写（space 实时战斗结束后调用；见文件头与 API 草案）。 */
  W.reportBattle = function (result) {
    requireStarted();
    if (!result || typeof result !== 'object') return { ok: false, reason: 'bad_result' };
    const kind = result.kind;
    const day = today();
    if (kind === 'ship') {
      const a = getLeader(result.attacker);
      const d = getLeader(result.defender);
      if (!a || !d) return { ok: false, reason: 'no_leader' };
      meetPair(a.id, d.id, result.systemId || a.ship.system);
      if (result.attackerShipDestroyed) destroyShipInternal(a.id, result.systemId);
      if (result.defenderShipDestroyed) destroyShipInternal(d.id, result.systemId);
      const out = {
        ok: true,
        kind: 'ship',
        attacker: a.id,
        defender: d.id,
        systemId: result.systemId || a.ship.system,
        attackerShipDestroyed: !!result.attackerShipDestroyed,
        defenderShipDestroyed: !!result.defenderShipDestroyed,
        day,
      };
      fire('r2_world_battle', clone(out));
      if (a.id === S.playerId || d.id === S.playerId) fire('r2_world_alert', { leaderId: S.playerId, kind: 'battle', result: clone(out) });
      return out;
    }
    if (kind === 'colony') {
      const col = S.colonies[result.colonyId];
      if (!col) return { ok: false, reason: 'no_colony' };
      const defender = col.owner;
      const attackerId = result.attacker || result.byLeaderId || null;
      if (attackerId && getLeader(attackerId) && defender) meetPair(attackerId, defender, col.systemId);
      let terminalDestroyed = false;
      let coreDestroyed = false;
      if (result.terminalDestroyed) {
        const r = W.destroyTerminal(col.id, attackerId);
        terminalDestroyed = !!(r && r.ok);
      }
      if (result.coreDestroyed) {
        const r2 = W.destroyCore(col.id, attackerId);
        coreDestroyed = !!(r2 && r2.ok);
      }
      if (result.attackerShipDestroyed && result.attacker) destroyShipInternal(result.attacker, result.systemId);
      if (result.defenderShipDestroyed && defender) destroyShipInternal(defender, result.systemId);
      const out = {
        ok: true,
        kind: 'colony',
        attacker: attackerId,
        defender,
        colonyId: col.id,
        systemId: col.systemId,
        terminalDestroyed,
        coreDestroyed,
        attackerShipDestroyed: !!result.attackerShipDestroyed,
        defenderShipDestroyed: !!result.defenderShipDestroyed,
        day,
      };
      fire('r2_world_battle', clone(out));
      if (attackerId === S.playerId || defender === S.playerId) fire('r2_world_alert', { leaderId: S.playerId, kind: 'battle', result: clone(out) });
      return out;
    }
    if (kind === 'core_destroyed') {
      const r = W.destroyCore(result.colonyId, result.byLeaderId || result.attacker || null);
      const out = { ok: !!r.ok, kind: 'core_destroyed', colonyId: result.colonyId, reason: r.reason, day };
      fire('r2_world_battle', clone(out));
      return out;
    }
    if (kind === 'terminal_destroyed') {
      const r = W.destroyTerminal(result.colonyId, result.byLeaderId || result.attacker || null);
      const out = { ok: !!r.ok, kind: 'terminal_destroyed', colonyId: result.colonyId, reason: r.reason, droppedCores: (r.dropped || []).slice(), day };
      fire('r2_world_battle', clone(out));
      return out;
    }
    if (kind === 'ship_destroyed') {
      const lid = result.leaderId || result.attacker || null;
      if (!getLeader(lid)) return { ok: false, reason: 'no_leader' };
      const r = destroyShipInternal(lid, result.systemId);
      const out = { ok: !!r.ok, kind: 'ship_destroyed', leaderId: lid, systemId: result.systemId, droppedCores: (r.droppedCores || []).slice(), day };
      fire('r2_world_battle', clone(out));
      return out;
    }
    if (kind === 'colony_capture' || kind === 'capture' || kind === 'landing') {
      return W.takeOverColony(result.leaderId || S.playerId, result.colonyId);
    }
    return { ok: false, reason: 'unknown_kind' };
  };
  /** 接管无主殖民地（清空核心与防御后，space 报告登陆接管或直接调用）。 */
  W.takeOverColony = function (leaderId, colonyId) {
    requireStarted();
    const l = requireLeader(actor(leaderId));
    const col = S.colonies[colonyId];
    if (!col) return { ok: false, reason: 'no_colony' };
    if (l.eliminated) return { ok: false, reason: 'eliminated' };
    if (col.owner && col.owner !== l.id) return { ok: false, reason: 'owned' };
    if (col.owner === l.id) return { ok: false, reason: 'already_owner' };
    if (col.hasCore) return { ok: false, reason: 'has_core' };
    const ship = l.ship;
    if (!ship.active || ship.jumping || ship.system !== col.systemId) return { ok: false, reason: 'not_here' };
    col.owner = l.id;
    col.abandoned = false;
    col.coreLost = false;
    col.kind = col.kind === 'home' ? 'home' : 'outpost';
    if (l.id === S.playerId) {
      const poi0 = S.pois[col.poiId];
      const b0 = ensurePlayerPlace(poi0);
      if (b0 && !col.block) col.block = b0;
    }
    col.settledDay = today();
    col.defenseBonus = 0;
    col.terminalId = null;
    if (!l.colonies.includes(col.id)) l.colonies.push(col.id);
    fire('r2_world_colony', { leaderId: l.id, colonyId: col.id, poiId: col.poiId, systemId: col.systemId, captured: true, day: today() });
    if (l.id === S.playerId) fire('r2_world_alert', { leaderId: l.id, kind: 'colony_capture', colonyId: col.id });
    return { ok: true, colony: clone(col) };
  };

  // ===== AI 地图/舰队/攻击/防守/外交/贸易（资源/科技/舰船/终端/核心来自真实 R2.ai 实例） =====
  function aiColonyCap(l) {
    return cfg.aiColonyCapBase + l.tech.tier;
  }
  /**
   * 地图行动：已殖民星系的传感器扫描（揭示信号）。AI 的基地/研究/造船/终端/通讯站/核心建造全部由
   * 真实实例内的 base/tech + r2-brain 完成，世界层不代造、不产生资源。
   */
  function aiScanColonySystems(l) {
    for (const cid of l.colonies) {
      const c = S.colonies[cid];
      if (!c) continue;
      if (l.map.visited.includes(c.systemId) && !l.map.scanned.includes(c.systemId)) {
        scanSystem(l.id, c.systemId, false);
      }
    }
  }
  /** AI 跃迁前按需加注燃料：只从真实实例库存扣能量块（W.refuel→payCost→networkTake），无库存则不加。 */
  function aiEnsureFuel(l, need) {
    if (!l.ship.active) return false;
    if (l.ship.fuel >= need) return true;
    const r = W.refuel(l.id, need - l.ship.fuel);
    return !!(r && r.ok) && l.ship.fuel >= need;
  }
  function aiPickupCores(l) {
    if (!l.ship.active || l.ship.jumping) return 0;
    let picked = 0;
    for (const coreId of Object.keys(S.cores)) {
      const core = S.cores[coreId];
      if (core.location !== 'site' && core.location !== 'loose') continue;
      if (core.systemId !== l.ship.system) continue;
      if (core.location === 'site' && !l.map.knownPois.includes(core.poiId)) continue;
      const r = W.pickupCore(l.id, coreId);
      if (r.ok) picked += 1;
      else if (r.reason === 'cargo_full') break;
    }
    return picked;
  }
  function aiDepositHere(l) {
    if (!l.ship.active || l.ship.jumping) return 0;
    const t = S.terminals[l.id];
    if (!t || !t.built || t.systemId !== l.ship.system) return 0;
    let n = 0;
    for (const coreId of Object.keys(S.cores)) {
      const core = S.cores[coreId];
      if (core.location === 'ship' && core.holder === l.id) {
        const r = W.depositCore(l.id, coreId);
        if (r.ok) n += 1;
      }
    }
    return n;
  }
  function aiColonizeHere(l) {
    if (!l.ship.active || l.ship.jumping) return 0;
    if (l.colonies.length >= aiColonyCap(l)) return 0;
    const sysId = l.ship.system;
    const sys = S.map.systems[sysId];
    if (!sys) return 0;
    let n = 0;
    for (const poiId of sys.poiIds) {
      if (l.colonies.length >= aiColonyCap(l)) break;
      const poi = S.pois[poiId];
      if (!poi || !poiIsLandable(poi)) continue;
      if (poi.homeLeaderId && poi.homeLeaderId !== l.id) {
        const hc = poi.colonyId ? S.colonies[poi.colonyId] : null;
        if (!hc || hc.owner) continue;
      }
      if (poi.colonyId) {
        const existing = S.colonies[poi.colonyId];
        if (existing && existing.owner) continue;
      }
      const r = foundColony(l, poi, {});
      if (r.ok) n += 1;
    }
    return n;
  }
  function aiCanUseLane(l, lane) {
    if (!lane.blockedBy) return true;
    if (lane.blockedBy === l.id) return true;
    return relationStatus(l.id, lane.blockedBy) === 'ally';
  }
  /** BFS：只用 AI 已知（含盟友共享）的航道，返回星系 id 数组（含首尾）或 null。 */
  function aiPath(l, from, to) {
    if (from === to) return [from];
    const eff = effectiveKnowledge(l.id);
    const prev = {};
    prev[from] = null;
    const queue = [from];
    while (queue.length > 0) {
      const cur = queue.shift();
      const sys = S.map.systems[cur];
      if (!sys) continue;
      for (const laneId of sys.laneIds) {
        if (!eff.lanes.has(laneId)) continue;
        const lane = S.map.lanes[laneId];
        if (!lane || !aiCanUseLane(l, lane)) continue;
        const next = lanternOf(lane, cur);
        if (Object.prototype.hasOwnProperty.call(prev, next)) continue;
        prev[next] = cur;
        if (next === to) {
          const path = [to];
          let p = cur;
          while (p !== null && p !== undefined) {
            path.unshift(p);
            p = prev[p];
          }
          return path;
        }
        queue.push(next);
      }
    }
    return null;
  }
  function aiDistance(l, from, to) {
    const path = aiPath(l, from, to);
    return path ? path.length - 1 : Infinity;
  }
  function aiCoreTarget(l) {
    if (!l.ship.active || l.ship.jumping) return null;
    let best = null;
    let bestDist = Infinity;
    for (const coreId of Object.keys(S.cores)) {
      const core = S.cores[coreId];
      if (core.location !== 'site' && core.location !== 'loose') continue;
      if (core.location === 'site' && !l.map.knownPois.includes(core.poiId)) continue;
      if (core.location === 'loose' && !l.map.visited.includes(core.systemId)) continue;
      if (core.systemId === l.ship.system) {
        return core.systemId;
      }
      const d = aiDistance(l, l.ship.system, core.systemId);
      if (d < bestDist) {
        bestDist = d;
        best = core.systemId;
      }
    }
    return best;
  }
  function aiExploreTarget(l) {
    if (!l.ship.active || l.ship.jumping) return null;
    const visited = l.map.visited;
    const known = l.map.knownSystems;
    let best = null;
    let bestDist = Infinity;
    for (const sid of known) {
      if (visited.includes(sid)) continue;
      const d = aiDistance(l, l.ship.system, sid);
      if (d < bestDist) {
        bestDist = d;
        best = sid;
      }
    }
    return best;
  }
  function aiTerminalThreatScore(l, col) {
    if (!col.owner) return 0;
    const t = S.terminals[col.owner];
    if (!t || t.colonyId !== col.id) return 0;
    if (t.timer !== null) return 100;
    if (t.stored.length >= cfg.coresToStore) return 80;
    return t.stored.length * 6;
  }
  function aiAttackTarget(l) {
    if (!l.ship.active || l.ship.jumping) return null;
    const atk = shipPowerInternal(l);
    let best = null;
    let bestScore = -Infinity;
    for (const cid of Object.keys(S.colonies)) {
      const c = S.colonies[cid];
      if (!c || !c.owner || c.owner === l.id) continue;
      if (relationStatus(l.id, c.owner) !== 'war') continue;
      if (!l.met[c.owner] && !l.map.visited.includes(c.systemId)) continue;
      const def = colonyDefenseInternal(c);
      const threat = aiTerminalThreatScore(l, c);
      let score = threat + (c.hasCore ? 8 : 0) + l.personality.conquest * 15 - def * 0.4;
      if (threat === 0 && l.personality.conquest < 0.45 && atk < def * 1.2) continue;
      if (threat === 0 && atk < def * 0.95) continue;
      if (threat > 0 && atk < def * 0.75) continue;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }
  function aiResolveShipBattle(l) {
    const ship = l.ship;
    if (!ship.active || ship.jumping) return;
    for (const otherId of S.activeLeaders) {
      if (otherId === l.id) continue;
      const o = S.leaders[otherId];
      if (!o || o.eliminated || !o.ship.active || o.ship.jumping || o.ship.system !== ship.system) continue;
      if (relationStatus(l.id, otherId) !== 'war') continue;
      // 涉及玩家舰船时由 space 实时结算，世界层不自动开火
      if (l.id === S.playerId || otherId === S.playerId) continue;
      if (l.id > otherId) continue;
      const a = shipPowerInternal(l);
      const d = shipPowerInternal(o);
      const roll = 0.9 + nextRandom() * 0.2;
      let attackerLost = false;
      let defenderLost = false;
      if (a * roll >= d) {
        destroyShipInternal(o.id, o.ship.system);
        defenderLost = true;
      } else if (a * roll * cfg.attackReturnRatio >= d) {
        // 被击退
      } else {
        destroyShipInternal(l.id, l.ship.system);
        attackerLost = true;
      }
      fire('r2_world_battle', { ok: true, kind: 'ship', attacker: l.id, defender: otherId, systemId: ship.system, attackerShipDestroyed: attackerLost, defenderShipDestroyed: defenderLost, abstract: true, day: today() });
      if (attackerLost) return;
      if (!l.ship.active) return;
    }
  }
  function aiTryJump(l, target) {
    if (!l.ship.active || l.ship.jumping) return false;
    if (!target || target === l.ship.system) return false;
    const path = aiPath(l, l.ship.system, target);
    if (!path || path.length < 2) return false;
    const next = path[1];
    let r = W.jump(l.id, next);
    if (!r.ok && r.reason === 'no_fuel') {
      aiEnsureFuel(l, r.need || 0);
      r = W.jump(l.id, next);
    }
    return !!r.ok;
  }
  function aiShipIdle(l) {
    if (!l.ship.active || l.ship.jumping) return;
    aiResolveShipBattle(l);
    if (!l.ship.active || l.ship.jumping) return;
    // 领袖性格决定胜利重心：工业/征服倾向最高的 AI 不先抢数据库核心/存终端，
    // 分别把真实 T5 工业线/征服线走到底；探索倾向的 AI 仍按原规则收集核心。
    const industryFirst = !!(l.personality && l.personality.industry >= l.personality.explore && l.personality.industry >= l.personality.conquest);
    const conquestFirst = !!(l.personality && l.personality.conquest >= l.personality.explore && l.personality.conquest >= l.personality.industry);
    const holdExploration = industryFirst || conquestFirst;
    if (!holdExploration) {
      aiPickupCores(l);
      aiDepositHere(l);
    }
    aiColonizeHere(l);
    const cargo = coreCargoCount(l.ship);
    const t = S.terminals[l.id];
    const target = aiAttackTarget(l);
    let dest = null;
    if (target) {
      const threat = aiTerminalThreatScore(l, target);
      if (target.systemId === l.ship.system) {
        // 玩家在本星系时由 space 实时结算，AI 不自动结算玩家殖民地
        const playerPresent = target.owner === S.playerId && S.leaders[S.playerId] && S.leaders[S.playerId].ship.active && !S.leaders[S.playerId].ship.jumping && S.leaders[S.playerId].ship.system === target.systemId;
        if (!playerPresent) W.attackColony(l.id, target.id);
        return;
      }
      if (threat > 0 || cargo === 0 || l.personality.conquest >= 0.5) dest = target.systemId;
    }
    if (!dest && cargo > 0 && !holdExploration) {
      if (t) {
        if (t.systemId !== l.ship.system) dest = t.systemId;
        else if (!t.built) return; // 在终端星系等待建成
      } else {
        const home = S.colonies[l.homeColony];
        if (home && home.owner === l.id) dest = home.systemId;
        else {
          const c = coreColonies(l.id)[0];
          if (c) dest = c.systemId;
        }
        if (dest === l.ship.system) return; // 等待终端资金/建成
      }
    }
    if (!dest && !holdExploration) dest = aiCoreTarget(l);
    if (!dest) dest = aiExploreTarget(l);
    if (!dest) return;
    if (dest !== l.ship.system) {
      const path = aiPath(l, l.ship.system, dest);
      if (!path || path.length < 2) {
        // 战争目标/核心目标当前不可达：退回探索目标，避免 AI 舰船原地卡死
        const alt = aiCoreTarget(l) || aiExploreTarget(l);
        if (!alt || alt === l.ship.system) return;
        dest = alt;
      }
      aiTryJump(l, dest);
    }
  }
  /** AI 世界层战略器只做地图行动；资源/科技/舰船/终端/基地由真实 iframe 实例的 brain 推动。 */
  function aiDayTick(l) {
    if (!l || l.eliminated) return;
    if (!aiInstanceFor(l.id)) return;
    aiScanColonySystems(l);
    aiTryStartIndustryProject(l);
    aiShipIdle(l);
  }
  /** 工业胜利项目是世界层项目：只由真实 tech 解锁 + 真实实例库存支付后发起（不造资源、不跳过成本）。 */
  function aiTryStartIndustryProject(l) {
    if (l.industry.active || l.industry.doneDay !== null) return;
    if (!l.projects.industry) return;
    W.startIndustryProject(l.id);
  }
  /** AI 每月外交评估：主动结盟/宣战/求和（需已见面/通讯站；对玩家发提案）。 */
  function aiDiplomacyTick(l) {
    if (!l || l.eliminated || !hasCommStation(l.id)) return;
    for (const otherId of S.activeLeaders) {
      if (otherId === l.id) continue;
      const o = getLeader(otherId);
      if (!o || o.eliminated) continue;
      if (!l.met[otherId]) continue;
      const canComms = hasCommStation(otherId);
      const st = relationStatus(l.id, otherId);
      if (st === 'neutral') {
        const ot = S.terminals[otherId];
        const threat = !!(ot && (ot.timer !== null || ot.stored.length >= Math.max(3, cfg.coresToStore - 2)));
        const greed = nextRandom() < (l.personality.aggression - 0.35) * 0.22;
        if (l.personality.aggression >= 0.55 && (threat || (powerScore(l.id) > powerScore(otherId) * 1.05 && greed))) {
          W.declareWar(l.id, otherId);
          continue;
        }
        if (canComms && l.personality.diplomacy >= 0.5 && allyIdsOf(l.id).length < 2 && nextRandom() < 0.08) {
          W.offerAlliance(l.id, otherId);
        }
      } else if (st === 'war') {
        const rec = S.relations[pairKey(l.id, otherId)];
        const warDays = rec ? today() - rec.sinceDay : 0;
        if (canComms && (powerScore(l.id) < powerScore(otherId) * 0.7 || warDays > 45) && nextRandom() < 0.35) {
          W.offerPeace(l.id, otherId);
        }
      }
    }
  }
  function aiBrainStatusOf(inst) {
    const brain = inst && inst.win && inst.win.R2 && inst.win.R2.aiBrain;
    if (!brain || typeof brain.status !== 'function') return null;
    try {
      const st = brain.status();
      return st && typeof st === 'object' ? st : null;
    } catch (err) {
      aiIntegrationError(inst.rec ? inst.rec.leaderId : '?', 'brain_status_failed', 'R2.aiBrain.status');
      return null;
    }
  }
  function aiIntegrationError(leaderId, code, detail) {
    if (dss && typeof dss.warnOnce === 'function') {
      dss.warnOnce('r2world:ai_integration:' + leaderId + ':' + code, '[R2.world] AI 集成异常：' + leaderId + ' ' + code + (detail ? ' ' + detail : ''));
    }
    fire('r2_world_ai_error', { leaderId, code, detail: detail || null, day: today() });
  }
  /** 供 UI/brain 查询真实 brain 状态（不代替真实库存）。 */
  W.aiStatus = function (leaderId) {
    requireStarted();
    const id = actor(leaderId);
    const l = requireLeader(id);
    if (!l.ai) return null;
    const inst = aiInstanceFor(id);
    if (!inst) return null;
    const st = aiBrainStatusOf(inst);
    return st ? clone(st) : null;
  };
  /**
   * AI 市场战略器：世界层是 AI 唯一市场执行者。必须读取真实 brain status().needs 目标库存，
   * 以 waiting_market blockers 的 items 为优先；只使用真实 comm_station/真实网络库存/真实容量，
   * 买卖全部走真实市场价与真实 inventory 扣加，不买非市场物，不超目标囤货，不猜料。
   */
  function aiTradeTick(l) {
    if (!l || l.eliminated) return;
    if (!hasCommStation(l.id)) return; // 直接扫描真实 comm_station
    const inst = aiInstanceFor(l.id);
    if (!inst) {
      aiIntegrationError(l.id, 'no_instance', 'market');
      return;
    }
    const status = aiBrainStatusOf(inst);
    if (!status || !status.needs || typeof status.needs !== 'object' || Array.isArray(status.needs)) {
      aiIntegrationError(l.id, 'no_brain_needs', 'R2.aiBrain.status().needs 缺失，市场策略器拒绝猜料交易');
      return;
    }
    const needs = status.needs;
    const blockers = Array.isArray(status.blockers) ? status.blockers : [];
    const priority = [];
    const blockerNeeds = {};
    for (const b of blockers) {
      if (!b || b.code !== 'waiting_market' || !b.items || typeof b.items !== 'object') continue;
      for (const itemId of Object.keys(b.items)) {
        const qty = Number(b.items[itemId]);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        if (!priority.includes(itemId)) priority.push(itemId);
        blockerNeeds[itemId] = (blockerNeeds[itemId] || 0) + qty;
      }
    }
    // T5 工业胜利项目仍是世界层项目；只有真实 tech 解锁且项目未启动/未完成时，才把工业成本并入战略采购目标。
    const industryCost = cfg.industryCost || {};
    let industryPending = false;
    try {
      industryPending = inst.tech.isProjectUnlocked('ring_megastructure') === true;
    } catch (err) {
      aiIntegrationError(l.id, 'industry_lock_read_failed', 'R2.tech.isProjectUnlocked');
      return;
    }
    industryPending = industryPending && l.industry.active === false && l.industry.doneDay === null;
    const industryItems = [];
    if (industryPending) {
      for (const itemId of Object.keys(industryCost)) {
        if (MARKET_GOODS[itemId]) industryItems.push(itemId);
      }
    }
    // 有效目标：needs 目标或 waiting_market blockers 数量；T5 工业包在 pending 时取 max(needs, industryCost)，仅这些项。
    let inv = getResources(l.id);
    const effectiveTargets = {};
    for (const itemId of MARKET_IDS) {
      const have = inv[itemId] || 0;
      const targetRaw = Number(needs[itemId]);
      if (Number.isFinite(targetRaw)) effectiveTargets[itemId] = Math.max(0, targetRaw);
      else if (blockerNeeds[itemId] > 0) effectiveTargets[itemId] = have + blockerNeeds[itemId];
    }
    for (const itemId of industryItems) {
      const cost = Number(industryCost[itemId]);
      if (!Number.isFinite(cost)) continue;
      effectiveTargets[itemId] = Math.max(effectiveTargets[itemId] || 0, cost);
    }
    // 1) 超过有效目标的库存（真实网络库存）按真实市场价卖出，单周期受限额约束；工业预留不得卖破。
    for (const itemId of MARKET_IDS) {
      const have = inv[itemId] || 0;
      if (have <= 0) continue;
      const target = effectiveTargets[itemId];
      if (target === undefined) continue;
      const surplus = have - target;
      if (surplus <= 0) continue;
      const qty = Math.min(surplus, cfg.aiMarketSellLimit);
      if (qty > 0) {
        const r = marketTrade(l.id, itemId, qty, 'sell');
        if (r.ok) inv = getResources(l.id);
      }
    }
    // 2) 真实能量低于保留线时，卖出没有有效目标的物资到安全库存以上（仍只用真实库存）。
    inv = getResources(l.id);
    if ((inv.energy_block || 0) < cfg.aiMarketEnergyReserve) {
      for (const itemId of MARKET_IDS) {
        if (Object.prototype.hasOwnProperty.call(effectiveTargets, itemId)) continue;
        const have = inv[itemId] || 0;
        const qty = Math.min(have - cfg.aiMarketSellReserve, cfg.aiMarketSellLimit);
        if (qty > 0) {
          const r = marketTrade(l.id, itemId, qty, 'sell');
          if (r.ok) inv = getResources(l.id);
          if ((inv.energy_block || 0) >= cfg.aiMarketEnergyReserve) break;
        }
      }
    }
    // 3) 按有效目标补缺：waiting_market blockers items 第一，T5 工业包缺口项第二，其他 needs 最后。
    const items = MARKET_IDS.filter(function (itemId) {
      return itemId !== 'energy_block' && Object.prototype.hasOwnProperty.call(effectiveTargets, itemId);
    });
    items.sort(function (a, b) {
      let pa = 2;
      let pb = 2;
      if (priority.includes(a)) pa = 0;
      else if (industryItems.includes(a)) pa = 1;
      if (priority.includes(b)) pb = 0;
      else if (industryItems.includes(b)) pb = 1;
      if (pa !== pb) return pa - pb;
      return MARKET_IDS.indexOf(a) - MARKET_IDS.indexOf(b);
    });
    for (const itemId of items) {
      const have = inv[itemId] || 0;
      const target = effectiveTargets[itemId];
      const missing = Math.max(0, Math.ceil(target - have));
      if (missing <= 0) continue;
      const isIndustryItem = industryPending && industryItems.includes(itemId);
      const buyLimit = isIndustryItem ? cfg.aiMarketIndustryBuyLimit : cfg.aiMarketBuyLimit;
      let qty = Math.min(missing, buyLimit);
      const price = priceOf(itemId);
      if (price === null) continue;
      while (qty > 0) {
        const cost = Math.ceil(price * qty);
        if ((inv.energy_block || 0) - cost >= cfg.aiMarketEnergyReserve) break;
        qty -= 1;
      }
      if (qty <= 0) continue;
      const r = marketTrade(l.id, itemId, qty, 'buy');
      if (r.ok) inv = getResources(l.id);
      if (!r.ok && r.reason === 'ai_instance_unavailable') {
        aiIntegrationError(l.id, 'market_instance_unavailable', itemId);
        break;
      }
    }
  }

  // ===== R2.ai 真实实例同步：资源/科技/舰船/终端/核心/防御塔（世界层只读真实状态，不代造） =====
  /** 读取 AI 实例内真实建筑（全部区块）。 */
  function aiRealBuildings(inst, types) {
    const out = [];
    const want = types && types.length ? types : null;
    try {
      const B = inst.dss.build;
      const list = B.list();
      if (!Array.isArray(list)) return null;
      for (const e of list) {
        if (!e) continue;
        if (want && !want.includes(e.type)) continue;
        let built = false;
        try {
          built = typeof B.isBuilt === 'function' ? B.isBuilt({ block: e.block, x: e.x, y: e.y }) === true : false;
        } catch (err) {
          built = false;
        }
        out.push({ block: e.block, x: e.x, y: e.y, type: e.type, built });
      }
    } catch (err) {
      aiIntegrationError(inst.rec ? inst.rec.leaderId : '?', 'buildings_read_failed', 'dss.build.list');
      return null;
    }
    return out;
  }
  /** 同步 AI 真实科技（tier/nodes/unique/final/projects），世界层不推进研究。 */
  function syncAITech(l, inst) {
    const T = inst.tech;
    const nodes = [];
    try {
      const arr = T.getCompletedNodes();
      if (Array.isArray(arr)) for (const n of arr) if (typeof n === 'string') nodes.push(n);
    } catch (err) {
      aiIntegrationError(l.id, 'tech_nodes_read_failed', 'R2.tech.getCompletedNodes');
      return false;
    }
    let tier = l.tech.tier;
    try {
      const tv = T.getTier();
      if (Number.isInteger(tv)) tier = Math.max(1, Math.min(5, tv));
    } catch (err) {
      aiIntegrationError(l.id, 'tech_tier_read_failed', 'R2.tech.getTier');
      return false;
    }
    const nextNodes = {};
    for (const n of nodes) nextNodes[n] = true;
    const projects = { industry: false, exploration: false };
    try {
      projects.industry = T.isProjectUnlocked('ring_megastructure') === true;
      projects.exploration = T.isProjectUnlocked('human_database_repair') === true;
    } catch (err) {
      aiIntegrationError(l.id, 'tech_projects_read_failed', 'R2.tech.isProjectUnlocked');
      return false;
    }
    const nextTech = { tier, points: 0, finalPoints: 0, final: false, nodes: nextNodes, unique: [] };
    const temp = { id: l.id, tech: nextTech, projects };
    applyTechDerived(temp);
    const before = JSON.stringify([l.tech.tier, l.tech.nodes, l.tech.unique, l.tech.final, l.projects]);
    l.tech.tier = nextTech.tier;
    l.tech.points = 0;
    l.tech.finalPoints = 0;
    l.tech.nodes = nextTech.nodes;
    l.tech.unique = nextTech.unique;
    l.tech.final = nextTech.final;
    l.projects.industry = temp.projects.industry;
    l.projects.exploration = temp.projects.exploration;
    const after = JSON.stringify([l.tech.tier, l.tech.nodes, l.tech.unique, l.tech.final, l.projects]);
    if (before !== after) {
      fire('r2_world_tech', { leaderId: l.id, tier: l.tech.tier, final: l.tech.final, projects: clone(l.projects), nodes: techNodeIds(l), by: 'ai_instance' });
    }
    return before !== after;
  }
  /**
   * 同步 AI 真实蠕虫核心：真实 wormhole_core 数量决定 realCoreCount 与淘汰；
   * homeColony 只对应实例 station_core 的真实核心；其余真实核心按顺序映射到无核心的 AI 世界殖民地。
   * 不生成任何地图核心；额外核心等实例真实建造后才出现。
   */
  function syncAICores(l, inst, allBuildings) {
    const cores = allBuildings.filter(function (b) { return b.type === 'wormhole_core' && b.built; });
    const byBlock = {};
    for (const c of cores) byBlock[c.block] = c;
    const beforeCount = l.realCoreCount;
    l.realCoreCount = cores.length;
    // 清掉已经不存在的真实核心映射
    for (const cid of l.colonies) {
      const c = S.colonies[cid];
      if (c && c.aiCoreBlock && !byBlock[c.aiCoreBlock]) c.aiCoreBlock = null;
      if (c && c.id !== l.homeColony && c.aiCoreBlock === 'station_core') c.aiCoreBlock = null;
    }
    const used = {};
    for (const cid of l.colonies) {
      const c = S.colonies[cid];
      if (c && c.aiCoreBlock) used[c.aiCoreBlock] = c.id;
    }
    const home = l.homeColony ? S.colonies[l.homeColony] : null;
    if (home && home.owner === l.id && byBlock['station_core'] && !used['station_core']) {
      home.aiCoreBlock = 'station_core';
      used['station_core'] = home.id;
    }
    for (const cid of l.colonies) {
      const c = S.colonies[cid];
      if (!c || c.id === (home && home.id) || c.aiCoreBlock) continue;
      for (const core of cores) {
        if (core.block === 'station_core' || used[core.block]) continue;
        c.aiCoreBlock = core.block;
        used[core.block] = c.id;
        break;
      }
    }
    for (const cid of l.colonies) {
      const c = S.colonies[cid];
      if (!c) continue;
      const next = !!c.aiCoreBlock;
      if (!!c.hasCore !== next) {
        c.hasCore = next;
        if (next) c.coreLost = false;
        fire('r2_world_colony_core', { leaderId: l.id, colonyId: c.id, systemId: c.systemId, hasCore: next, real: true, day: today() });
      }
    }
    if (beforeCount !== l.realCoreCount) {
      fire('r2_world_core_count', { leaderId: l.id, cores: l.realCoreCount, mapped: Object.keys(used).length, day: today() });
    }
  }
  /** 同步 AI 实例真实防御塔（按世界殖民地对应的真实核心区块统计）。 */
  function syncAITowers(l, inst, allBuildings) {
    const counts = {};
    for (const b of allBuildings) {
      if (!b.built) continue;
      if (b.type !== 'basic_turret' && b.type !== 'barrier_tower') continue;
      if (!counts[b.block]) counts[b.block] = { basic_turret: 0, barrier_tower: 0 };
      counts[b.block][b.type] += 1;
    }
    for (const cid of l.colonies) {
      const c = S.colonies[cid];
      if (!c) continue;
      const block = c.aiCoreBlock || (c.id === l.homeColony ? 'station_core' : null);
      c.realTowers = block && counts[block] ? { basic_turret: counts[block].basic_turret, barrier_tower: counts[block].barrier_tower } : { basic_turret: 0, barrier_tower: 0 };
    }
  }
  /** 同步 AI 真实数据库修复终端（真实建成建筑才产生世界终端；真实建筑消失则世界终端失守）。 */
  function syncAITerminal(l, inst, allBuildings) {
    const terms = allBuildings.filter(function (b) { return b.type === 'database_terminal' && b.built; });
    const existing = S.terminals[l.id];
    if (terms.length === 0) {
      if (existing) destroyTerminalRecord(existing, { reason: 'instance_building_gone', removeBuilding: false, instanceGone: true });
      return;
    }
    let entry = null;
    if (existing && existing.buildingAddr) {
      entry = terms.filter(function (b) { return b.block === existing.buildingAddr.block && b.x === existing.buildingAddr.x && b.y === existing.buildingAddr.y; })[0] || null;
    }
    if (!entry) entry = terms[0];
    if (!existing) {
      let col = null;
      for (const cid of l.colonies) {
        const c = S.colonies[cid];
        if (c && c.aiCoreBlock === entry.block) { col = c; break; }
      }
      if (!col) {
        const h = S.colonies[l.homeColony];
        if (h && h.owner === l.id) col = h;
      }
      if (!col) col = coreColonies(l.id)[0] || coloniesOf(l.id)[0] || null;
      if (!col) return;
      const t = ensureTerminalRecord(l.id, col.id, { built: true, readyDay: today(), buildingAddr: { block: entry.block, x: entry.x, y: entry.y } });
      if (t) {
        t.aiReal = true;
        fire('r2_world_terminal_started', { leaderId: l.id, terminalId: t.id, colonyId: col.id, systemId: col.systemId, readyDay: today(), r1: true, ai: true });
        fire('r2_world_terminal_built', { leaderId: l.id, terminalId: t.id, colonyId: col.id, systemId: col.systemId, day: today() });
      }
      return;
    }
    existing.aiReal = true;
    const addr = existing.buildingAddr;
    const changed = !addr || addr.block !== entry.block || addr.x !== entry.x || addr.y !== entry.y;
    if (changed) existing.buildingAddr = { block: entry.block, x: entry.x, y: entry.y };
    if (!existing.built) {
      existing.built = true;
      existing.readyDay = today();
      fire('r2_world_terminal_built', { leaderId: l.id, terminalId: existing.id, colonyId: existing.colonyId, systemId: existing.systemId, day: today() });
    }
    const col = S.colonies[existing.colonyId];
    if (!col || col.owner !== l.id) {
      let nc = null;
      for (const cid of l.colonies) {
        const c = S.colonies[cid];
        if (c && c.aiCoreBlock === entry.block) { nc = c; break; }
      }
      if (!nc) {
        const h = S.colonies[l.homeColony];
        if (h && h.owner === l.id) nc = h;
      }
      if (nc) {
        existing.colonyId = nc.id;
        existing.systemId = nc.systemId;
        nc.terminalId = existing.id;
      }
    }
  }
  /** 从 AI 实例真实 tech.getShips() 读取可用舰船（owner 为该 AI）。 */
  function aiShipsOf(inst, leaderId) {
    try {
      const list = inst.tech.getShips();
      if (!Array.isArray(list)) return null;
      return list.filter(function (s) { return s && (s.owner === leaderId || s.owner === null || s.owner === undefined); });
    } catch (err) {
      aiIntegrationError(leaderId, 'ships_read_failed', 'R2.tech.getShips');
      return null;
    }
  }
  function aiShipStats(src) {
    const stats = src && src.stats ? src.stats : {};
    function n(v) {
      const x = Number(v);
      return Number.isFinite(x) ? x : 0;
    }
    return {
      attack: Math.max(0, Math.round(n(stats.dps))),
      defense: Math.max(0, Math.round(n(stats.maxShield) + n(stats.maxArmor))),
      fuelCap: Math.max(0, Math.round(n(stats.fuel))),
      cargoCap: Math.max(0, Math.round(n(stats.cargo))),
      hullId: src.hullId || stats.hullId || null,
      moduleIds: Array.isArray(src.moduleIds) ? src.moduleIds.slice() : (Array.isArray(stats.moduleIds) ? stats.moduleIds.slice() : []),
    };
  }
  function applyAIShipStats(l, src) {
    const st = aiShipStats(src);
    const ship = l.ship;
    ship.attack = st.attack;
    ship.defense = st.defense;
    ship.fuelCap = st.fuelCap;
    ship.fuel = Math.min(ship.fuel, ship.fuelCap);
    ship.cargoCap = st.cargoCap;
    ship.hullId = st.hullId;
    ship.moduleIds = st.moduleIds;
    if (src.id) ship.sourceShipId = src.id;
  }
  function aiLatestShip(l, inst) {
    const retired = Array.isArray(l.ship.retiredShipIds) ? l.ship.retiredShipIds : [];
    const ships = aiShipsOf(inst, l.id).filter(function (s) { return s && typeof s.id === 'string' && !retired.includes(s.id); });
    let best = null;
    for (const s of ships) {
      if (!best || (Number(s.builtDay) || 0) >= (Number(best.builtDay) || 0)) best = s;
    }
    return best;
  }
  /** 世界层单舰与真实实例舰船一一映射（同 r2-bridge 口径）；世界舰毁时 removeShip 只调一次。 */
  function syncAIShip(l, inst) {
    const ship = l.ship;
    const ships = aiShipsOf(inst, l.id);
    if (!ships) {
      aiIntegrationError(l.id, 'ships_read_failed', 'R2.tech.getShips');
      return;
    }
    if (!Array.isArray(ship.retiredShipIds)) ship.retiredShipIds = [];
    if (ship.active) {
      let src = ship.sourceShipId ? ships.filter(function (s) { return s.id === ship.sourceShipId; })[0] : null;
      if (!src && !ship.sourceShipId) src = aiLatestShip(l, inst);
      if (src) {
        applyAIShipStats(l, src);
        return;
      }
      // 真实实例里对应舰已不存在：世界舰同步失效（不再调用 removeShip；它已经没了）
      if (ship.sourceShipId && !ship.retiredShipIds.includes(ship.sourceShipId)) ship.retiredShipIds.push(ship.sourceShipId);
      destroyShipInternal(l.id, ship.system, { skipAiRemove: true });
    }
    if (!ship.active) {
      const cand = aiLatestShip(l, inst);
      if (!cand) return;
      const st = aiShipStats(cand);
      const r = enableShip(l.id, { attack: st.attack, defense: st.defense, fuelCap: st.fuelCap, cargoCap: st.cargoCap });
      if (r && r.ok) {
        ship.fuel = 0; // 新舰从真实实例船坞下水：燃料需从真实能量块加注
        applyAIShipStats(l, cand);
        fire('r2_world_ai_ship', { leaderId: l.id, shipId: cand.id, system: ship.system, day: today() });
      }
    }
  }
  function syncAILeader(l) {
    const inst = aiInstanceFor(l.id);
    if (!inst) {
      l.aiReady = false;
      return false;
    }
    l.aiReady = true;
    const all = aiRealBuildings(inst);
    if (!all) {
      aiIntegrationError(l.id, 'buildings_read_failed', 'dss.build.list');
      l.aiReady = false;
      return false;
    }
    syncAITech(l, inst);
    syncAICores(l, inst, all);
    syncAITowers(l, inst, all);
    syncAITerminal(l, inst, all);
    syncAIShip(l, inst);
    if (!l.eliminated && coreCount(l.id) <= 0) maybeEliminate(l.id, null);
    return true;
  }
  /** 强制同步某 AI（或全部 AI）真实实例状态；brain 在完成科研/建造/造船后可调用。 */
  W.syncAI = function (leaderId) {
    requireStarted();
    const ids = leaderId === undefined || leaderId === null
      ? S.activeLeaders.filter(function (id) { return id !== S.playerId; })
      : [actor(leaderId)];
    const results = {};
    for (const id of ids) {
      const l = getLeader(id);
      if (!l) {
        results[id] = { ok: false, reason: 'no_leader' };
        continue;
      }
      if (!l.ai) {
        results[id] = { ok: false, reason: 'not_ai' };
        continue;
      }
      results[id] = { ok: syncAILeader(l), reason: aiInstanceFor(l.id) ? undefined : 'ai_instance_unavailable' };
    }
    return { ok: true, results };
  };
  /** 世界舰毁时从真实实例船坞记录移除对应舰（只调一次；不存在则 no-op）。 */
  function aiRemoveShip(leaderId, shipId) {
    if (!shipId) return false;
    const inst = aiInstanceFor(leaderId);
    if (!inst) return false;
    try {
      if (inst.tech && typeof inst.tech.removeShip === 'function') return inst.tech.removeShip(shipId) === true;
    } catch (err) {
      void err;
    }
    return false;
  }
  /** 世界层毁 AI 真实建筑（终端等）：真实 dss.build.remove + 销毁返还材料（不返还进库存）。 */
  function aiRemoveRealBuilding(leaderId, addr) {
    const inst = aiInstanceFor(leaderId);
    if (!inst || !addr) return { ok: false, reason: 'ai_instance_unavailable' };
    try {
      const B = inst.dss.build;
      if (!B || typeof B.remove !== 'function') return { ok: false, reason: 'ai_remove_unsupported' };
      const r = B.remove(addr, { destroyOverflow: true });
      if (!r || r.ok !== true) return { ok: false, reason: r && r.reason ? r.reason : 'ai_remove_failed' };
      const returned = r.returned || {};
      if (Object.keys(returned).length > 0) aiTakeItems(inst, returned);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: 'ai_remove_error' };
    }
  }
  /** 世界层击毁 AI 核心：真实关闭实例核心所在区块（清空建筑/任务/物品，真实核心消失），不是只改 world 记录。 */
  function aiDestroyRealCore(l, colony) {
    const inst = aiInstanceFor(l.id);
    if (!inst) return { ok: false, reason: 'ai_instance_unavailable' };
    if (!colony || !colony.aiCoreBlock) return { ok: false, reason: 'ai_real_core_not_found' };
    const block = colony.aiCoreBlock;
    try {
      const P = inst.dss.place;
      if (!P || typeof P.state !== 'function' || typeof P.close !== 'function') return { ok: false, reason: 'ai_core_remove_unsupported' };
      if (P.state(block) !== 'open') return { ok: false, reason: 'ai_core_not_open' };
      if (!P.close(block)) return { ok: false, reason: 'ai_core_close_failed' };
      return { ok: true, block };
    } catch (err) {
      return { ok: false, reason: 'ai_core_close_error' };
    }
  }

  // ===== R1 事件同步：database_terminal / comm_station / 核心 =====
  function terminalByBuildingAddr(block, x, y) {
    for (const k of Object.keys(S.terminals)) {
      const t = S.terminals[k];
      if (t.buildingAddr && t.buildingAddr.block === block && t.buildingAddr.x === x && t.buildingAddr.y === y) return t;
    }
    return null;
  }
  function onR1Build(e) {
    if (!S.started || !e) return;
    if (e.type !== 'database_terminal') return;
    const col = colonyByBlock(e.block);
    if (!col || !col.owner) return;
    if (S.terminals[col.owner]) return;
    const free = e.endDay === null || e.endDay === undefined;
    const readyDay = free ? today() : e.endDay;
    const t = ensureTerminalRecord(col.owner, col.id, { built: free, readyDay, buildingAddr: { block: e.block, x: e.x, y: e.y } });
    if (!t) return;
    fire('r2_world_terminal_started', { leaderId: col.owner, terminalId: t.id, colonyId: col.id, systemId: col.systemId, readyDay, r1: true });
    if (free) fire('r2_world_terminal_built', { leaderId: col.owner, terminalId: t.id, colonyId: col.id, systemId: col.systemId, day: today() });
  }
  function onR1BuildReady(e) {
    if (!S.started || !e) return;
    if (e.type !== 'database_terminal') return;
    const col = colonyByBlock(e.block);
    if (!col || !col.owner) return;
    let t = S.terminals[col.owner];
    if (!t) {
      t = ensureTerminalRecord(col.owner, col.id, { built: true, readyDay: today(), buildingAddr: { block: e.block, x: e.x, y: e.y } });
      if (!t) return;
    }
    if (t.buildingAddr && (t.buildingAddr.block !== e.block || t.buildingAddr.x !== e.x || t.buildingAddr.y !== e.y)) return;
    const was = t.built;
    t.built = true;
    if (t.readyDay > today()) t.readyDay = today();
    if (!was) {
      fire('r2_world_terminal_built', { leaderId: col.owner, terminalId: t.id, colonyId: col.id, systemId: col.systemId, day: today() });
      const l = getLeader(col.owner);
      if (l && t.stored.length >= cfg.coresToStore && t.timer === null && explorationAllowed(l)) {
        t.timer = cfg.exploreHoldDays;
        t.timerStartDay = today();
      }
    }
  }
  function onR1Unbuild(e) {
    if (!S.started || !e) return;
    if (e.type !== 'database_terminal') return;
    const t = terminalByBuildingAddr(e.block, e.x, e.y);
    if (t) destroyTerminalRecord(t, { reason: 'unbuilt', removeBuilding: false });
  }
  /** 每日常规同步：玩家在 R1 建成的新核心、R1 终端建筑（含读档/直接放置）、建筑消失。 */
  function syncR1() {
    if (!S.flags.r1 || !dss.place || !dss.wormhole) return;
    const l = S.leaders[S.playerId];
    if (!l) return;
    for (const cid of l.colonies.slice()) {
      const col = S.colonies[cid];
      if (!col || !col.block) continue;
      try {
        if (!col.hasCore && !col.coreLost && dss.place.has(col.block) && dss.wormhole.coreOf(col.block)) {
          col.hasCore = true;
          fire('r2_world_colony_core', { leaderId: l.id, colonyId: col.id, systemId: col.systemId, hasCore: true, day: today() });
          fire('r2_world_alert', { leaderId: l.id, kind: 'colony_core', colonyId: col.id });
        }
        if (!S.terminals[l.id] && dss.build && typeof dss.build.list === 'function' && dss.place.has(col.block)) {
          const rows = dss.build.list({ block: col.block });
          for (const e of rows) {
            if (e.type !== 'database_terminal') continue;
            const built = typeof dss.build.isBuilt === 'function' ? dss.build.isBuilt({ block: e.block, x: e.x, y: e.y }) : false;
            const readyDay = built ? today() : today() + cfg.terminalBuildDays;
            const t = ensureTerminalRecord(l.id, col.id, { built, readyDay, buildingAddr: { block: e.block, x: e.x, y: e.y } });
            if (t) {
              fire('r2_world_terminal_started', { leaderId: l.id, terminalId: t.id, colonyId: col.id, systemId: col.systemId, readyDay, r1: true });
              if (built) fire('r2_world_terminal_built', { leaderId: l.id, terminalId: t.id, colonyId: col.id, systemId: col.systemId, day: today() });
            }
            break;
          }
        }
      } catch (err) {
        void err;
      }
    }
    const pTerm = S.terminals[S.playerId];
    if (pTerm && pTerm.buildingAddr && dss.build && typeof dss.build.get === 'function') {
      let g = null;
      try {
        g = dss.build.get(pTerm.buildingAddr);
      } catch (err) {
        g = null;
      }
      if (!g) destroyTerminalRecord(pTerm, { reason: 'building_missing', removeBuilding: false });
    }
  }

  // 每领袖最多 1 座终端：包裹 dss.build.place，只拦 database_terminal；带幂等标记，不递归、不影响其他建筑。
  if (dss.build && typeof dss.build.place === 'function' && !dss.build.place.__r2WorldWrapped && !W._placeWrapped) {
    const originalPlace = dss.build.place;
    const wrappedPlace = function (block, type, x, y, opts) {
      if (S.started && type === 'database_terminal') {
        const col = colonyByBlock(block);
        if (col && col.owner && S.terminals[col.owner]) {
          return { ok: false, reason: 'terminal_exists' };
        }
      }
      return originalPlace.apply(this, arguments);
    };
    wrappedPlace.__r2WorldWrapped = true;
    W._placeWrapped = true;
    try {
      dss.build.place = wrappedPlace;
    } catch (err) {
      void err;
    }
  }
  if (dss.on && typeof dss.on === 'function') {
    dss.on('build', onR1Build);
    dss.on('buildready', onR1BuildReady);
    dss.on('unbuild', onR1Unbuild);
  }

  // ===== 每日 / 每月推进 =====
  function expireProposals() {
    for (const p of S.proposals) {
      if (p.status === 'pending' && today() - p.day > cfg.proposalTtl) {
        p.status = 'expired';
        fire('r2_world_proposal', clone(p));
      }
    }
  }
  function decayMarket() {
    for (const id of Object.keys(S.market.pressure)) {
      const p = S.market.pressure[id] * cfg.marketPressureDecay;
      if (Math.abs(p) < 0.0005) delete S.market.pressure[id];
      else S.market.pressure[id] = Math.round(p * 100000) / 100000;
    }
    S.market.lastDay = today();
  }
  /** 世界层每日结算（幂等；day 事件与 W.tick 共用）。 */
  function processDay(day) {
    if (!S.started) return;
    if (S.lastTickDay === day) return;
    S.lastTickDay = day;
    if (S.winner) return;
    refreshPlayerTech();
    syncR1();
    // 先同步每个 AI 的真实实例状态；无 ready 实例的 AI 当日冻结（不推进、不获得任何资源/科技/舰船/终端）
    for (const id of S.activeLeaders) {
      const l = S.leaders[id];
      if (!l || l.eliminated || id === S.playerId) continue;
      syncAILeader(l);
      if (S.winner) break;
    }
    if (S.winner) {
      fire('r2_world_tick', { day, winner: clone(S.winner) });
      return;
    }
    for (const id of S.activeLeaders) {
      const l = S.leaders[id];
      if (!l || l.eliminated) continue;
      if (id !== S.playerId && !aiInstanceFor(id)) continue;
      arriveShip(l);
    }
    for (const id of S.activeLeaders) {
      const l = S.leaders[id];
      if (!l || l.eliminated || id === S.playerId) continue;
      aiDayTick(l);
      if (S.winner) break;
    }
    if (!S.winner) {
      tickTerminals();
      tickIndustry();
      expireProposals();
      decayMarket();
      checkVictory();
    }
    fire('r2_world_tick', { day, winner: S.winner ? clone(S.winner) : null });
  }
  function processMonth(e) {
    if (!S.started || S.winner) return;
    for (const id of S.activeLeaders) {
      const l = S.leaders[id];
      if (!l || l.eliminated || id === S.playerId) continue;
      if (!aiInstanceFor(l.id)) continue;
      aiDiplomacyTick(l);
      aiTradeTick(l);
      if (S.winner) break;
    }
    fire('r2_world_month', { day: e && Number.isInteger(e.day) ? e.day : today(), winner: S.winner ? clone(S.winner) : null });
  }
  if (dss.on && typeof dss.on === 'function') {
    dss.on('day', function (e) {
      processDay(e && Number.isInteger(e.day) ? e.day : today());
    });
    dss.on('month', function (e) {
      processMonth(e);
    });
  }
  /** 幂等按当前 dss.time.day 结算一次世界层（不推进时间）；day 事件已自动调用。 */
  W.tick = function () {
    const day = today();
    processDay(day);
    return { ok: true, day, winner: S.winner ? clone(S.winner) : null };
  };

  // ===== 玩家便捷别名与杂项 =====
  W.colonize = function (leaderId, poiId) {
    return W.land(leaderId, poiId);
  };
  W.playerColonize = function (poiId) {
    return W.land(S.playerId, poiId);
  };
  W.canDiplomacy = function (leaderId) {
    return hasCommStation(actor(leaderId));
  };
  W.diplomacyAvailable = W.canDiplomacy;
  W.playerShip = function () {
    return W.ship(S.playerId);
  };
  W.playerEnabled = function () {
    const l = getLeader(S.playerId);
    return !!(l && l.ship.active);
  };
  /** 封锁航道：己方舰船须在航道任一端星系；被封锁航道对非盟友（封锁者自身除外）不可通行。 */
  W.blockadeLane = function (leaderId, laneId, on) {
    requireStarted();
    const l = requireLeader(actor(leaderId));
    const lane = S.map.lanes[laneId];
    if (!lane) return { ok: false, reason: 'no_lane' };
    if (!l.ship.active || l.ship.jumping) return { ok: false, reason: 'no_ship' };
    if (l.ship.system !== lane.a && l.ship.system !== lane.b) return { ok: false, reason: 'not_here' };
    if (on) {
      lane.blockedBy = l.id;
    } else if (lane.blockedBy === l.id) {
      lane.blockedBy = null;
    } else {
      return { ok: false, reason: 'not_owner' };
    }
    fire('r2_world_blockade', { leaderId: l.id, laneId, on: !!on, blockedBy: lane.blockedBy });
    return { ok: true, lane: clone(lane) };
  };
  /** 外交页面轻量视图：只含已见过的领袖（含盟友共享视野见到的）、关系、待处理提案。 */
  W.diplomacyView = function (leaderId) {
    const id = actor(leaderId);
    requireLeader(id);
    const met = W.visibleLeaders(id);
    const leaders = met.map(function (other) {
      const o = getLeader(other);
      return {
        id: o.id,
        name: o.name,
        culture: o.culture,
        cultureName: o.cultureName,
        imageId: o.imageId,
        relation: relationStatus(id, other),
        sinceDay: relationRecord(id, other).sinceDay,
        power: powerScore(other),
        eliminated: !!o.eliminated,
      };
    });
    return {
      leaderId: id,
      available: hasCommStation(id),
      hasCommStation: hasCommStation(id),
      leaders,
      proposals: clone(S.proposals.filter(function (p) { return p.status === 'pending' && p.to === id; })),
      relations: W.relations(id),
    };
  };
  W.marketAvailable = function (leaderId) {
    return hasCommStation(actor(leaderId));
  };
  W.metLeaders = function (leaderId) {
    return W.visibleLeaders(leaderId);
  };
  W.inspector = function () {
    return {
      started: S.started,
      day: today(),
      playerId: S.playerId,
      activeLeaders: S.activeLeaders.slice(),
      winner: S.winner ? clone(S.winner) : null,
      relations: clone(S.relations),
      terminals: clone(S.terminals),
      market: clone(S.market),
      seq: S.seq,
      proposalSeq: S.proposalSeq,
    };
  };

  // __R2_WORLD_PART2__
})();
