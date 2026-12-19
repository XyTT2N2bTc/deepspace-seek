// @ts-check
// [模块职责] R2 星图全屏界面：读取 R2.world.visibleMap 绘制星系/航道/POI/己方舰船/已见领袖，提供选中信息、跃迁、进入 2D、扫描、登陆/殖民与事件刷新。
// [公开接口] R2.ui.register('starmap', { label:'星图', order:15, render, leave })；R2.starmapUI = { refresh(), select(systemId, poiId) }（调试/其他界面跳转用）。
// [依赖] R2.ui（r2-shell.js）；R2.world 运行时接口：hasGame / playerLeader / leaders / visibleMap / ship / shipCargo / currentSystem /
//        playerJump / playerEnterSystem / playerScan / playerLand / playerColonize；dss.on / dss.off、dss.time.day；R2.ui.screens.space（可选）。
// [覆盖与扩展点] 不写世界数据；所有 world 调用都有运行时守卫，接口缺失/失败时显示原因；刷新事件表见 EVENTS，可按需追加。
// [本棒未写的档] 2D 飞行/战斗、科技、船坞、外交、市场、数据库终端、世界数据生成均不在本文件；未使用 Canvas，未用 CSS 画美术图形。
// 本文件为追加新文件：不修改任何已有文件。

(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  if (!R2.ui || typeof R2.ui.register !== 'function') {
    console.warn('[R2.starmap] R2.ui 尚未加载，星图界面未注册');
    return;
  }

  // —— 常量：事件、名称表 ——
  const EVENTS = [
    'r2_world_start', 'r2_world_jump', 'r2_world_arrive', 'r2_world_discover', 'r2_world_scan',
    'r2_world_meet', 'r2_world_alert', 'r2_world_colony', 'r2_world_ship_ready', 'r2_world_ship_lost',
    'r2_world_core_pickup', 'r2_world_core_lost', 'r2_world_core_deposit',
  ];
  const REFRESH_DELAY_MS = 90;
  const POLL_MS = 1000;
  const LANE_HEIGHT = 16;
  const STYLE_ID = 'r2-starmap-style';

  const ITEM_NAMES = {
    ore: '矿石', metal: '金属', rare_ore: '稀有矿石', rare_metal: '稀有金属',
    energy_block: '能量块', structure: '结构件', electronics: '电子件',
    research_data_1: '研究数据 I', research_data_2: '研究数据 II', research_data_3: '研究数据 III',
    research_data_4: '研究数据 IV', research_data_5: '研究数据 V',
    cargo_drone: '货运无人机', work_drone: '工程无人机', db_core: '数据库核心',
    hive_core: '蜂群核心', hive_matrix: '蜂巢矩阵', hive_singularity: '蜂群奇点',
    precision_component: '精密元件', quantum_processor: '量子处理器', adaptive_shield_core: '自适应护盾核心',
  };
  const KIND_NAMES = {
    planet: '行星', shrine: '深空神龛', wreck: '残骸', ruin: '远古遗迹', cache: '资源缓存',
    nest: '敌对巢穴', anomaly: '异常信号',
  };
  const PLANET_TYPE_NAMES = {
    rock: '岩石行星', ice: '冰封行星', gas: '气态行星', ocean: '海洋行星', desert: '荒漠行星',
    lava: '熔岩行星', habitable: '宜居行星', barren: '贫瘠行星',
  };
  const STAR_NAMES = { yellow: '黄色恒星', red: '红色恒星', blue: '蓝色恒星', white: '白色恒星' };
  const REASONS = {
    eliminated: '已被淘汰',
    no_ship: '没有现役舰船',
    jumping: '舰船正在跃迁途中',
    no_system: '目标星系不存在',
    already_here: '已经位于该星系',
    no_lane: '两星系之间没有航道',
    lane_unknown: '该航道尚未被发现',
    system_unknown: '该星系尚未被发现',
    blockaded: '航道被封锁',
    no_fuel: '燃料不足',
    fuel_full: '燃料已满',
    missing_items: '所需物品不足',
    not_here: '舰船不在目标星系',
    not_visited: '尚未访问该星系',
    no_scanner: '没有可用的扫描器（需要舰船或己方殖民地）',
    no_poi: '目标不存在',
    not_landable: '该行星无法登陆',
    claimed: '已被其他领袖占据',
    unknown: '目标尚未探明',
    no_core: '没有可用的核心殖民地',
    not_owner: '不是己方殖民地',
  };
  const CORE_LOCATION_NAMES = {
    site: '仍在神龛中', ship: '已被舰船带走', loose: '掉落在太空', terminal: '已存入数据库修复终端',
  };

  // ---------- 基础小工具 ----------
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function isNum(v) {
    return typeof v === 'number' && isFinite(v);
  }

  function numOrNull(v) {
    if (isNum(v)) return v;
    if (typeof v === 'string' && v !== '') {
      const n = Number(v);
      if (isFinite(n)) return n;
    }
    return null;
  }

  function fmtNum(n) {
    if (!isNum(n)) return '?';
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  }

  function clamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }

  function idOf(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'string') return v;
    if (typeof v === 'number') return String(v);
    if (typeof v === 'object') {
      const id = v.id || v.systemId || v.leaderId || v.sysId || null;
      return id === null ? null : String(id);
    }
    return null;
  }

  function winSize() {
    return {
      w: typeof window !== 'undefined' && isNum(window.innerWidth) && window.innerWidth > 0 ? window.innerWidth : 1920,
      h: typeof window !== 'undefined' && isNum(window.innerHeight) && window.innerHeight > 0 ? window.innerHeight : 1080,
    };
  }

  function world() {
    return globalThis.R2 && globalThis.R2.world ? globalThis.R2.world : null;
  }

  function dssRef() {
    return typeof globalThis.dss !== 'undefined' ? globalThis.dss : null;
  }

  function spaceScreenReady() {
    return !!(R2.ui && R2.ui.screens && R2.ui.screens.space && typeof R2.ui.screens.space.render === 'function');
  }

  /** 安全读取 world 数据接口。 */
  function safeCall(name, args, fallback) {
    const w = world();
    if (!w || typeof w[name] !== 'function') return fallback;
    try {
      const value = w[name].apply(w, args || []);
      return value === undefined || value === null ? fallback : value;
    } catch (err) {
      console.warn('[R2.starmap] R2.world.' + name + ' 调用失败', err);
      return fallback;
    }
  }

  function hasGame() {
    const w = world();
    if (!w) return false;
    if (typeof w.hasGame === 'function') {
      try { return !!w.hasGame(); } catch (err) { console.warn('[R2.starmap] hasGame 失败', err); return false; }
    }
    return false;
  }

  function itemName(id) {
    const key = String(id === undefined || id === null ? '' : id);
    const dss = dssRef();
    if (dss && dss.item && typeof dss.item.get === 'function') {
      try {
        const def = dss.item.get(key);
        if (def && def.name) return String(def.name);
      } catch (err) { /* 忽略，使用下方名称表 */ }
    }
    return ITEM_NAMES[key] || key || '未知物品';
  }

  function leaderTable() {
    const out = Object.create(null);
    const w = world();
    let list = w && Array.isArray(w.leaders) ? w.leaders : null;
    if (!list && R2.worldData && Array.isArray(R2.worldData.leaders)) list = R2.worldData.leaders;
    if (!list) list = [];
    for (const item of list) {
      if (item && item.id) out[String(item.id)] = item;
    }
    return out;
  }

  function leaderName(model, id) {
    if (!id) return '未知领袖';
    const def = model && model.leaderById ? model.leaderById[id] : null;
    return def && def.name ? String(def.name) : String(id);
  }

  function systemName(model, id) {
    if (!id) return '未可知';
    const sys = model && model.systemById ? model.systemById[id] : null;
    return sys && sys.name ? sys.name : String(id);
  }

  function kindLabel(poi) {
    if (!poi) return '未知目标';
    if (poi.kind === 'shrine' && poi.variant === 'ruin') return '远古遗迹（数据库神龛）';
    if (poi.kind === 'shrine') return '深空神龛（数据库遗迹）';
    return KIND_NAMES[poi.kind] || String(poi.kind || '未知目标');
  }

  function planetLabel(type) {
    return PLANET_TYPE_NAMES[type] || String(type || '');
  }

  function starLabel(star) {
    if (!star) return '';
    return STAR_NAMES[star] || String(star);
  }

  /** POI 图片：全部来自 assets/r2/；缺图由 R2.ui.img 隐藏，不画替代图形。 */
  function poiImagePath(poi) {
    if (!poi) return 'map/system.png';
    if (poi.kind === 'shrine') return 'map/shrine.png';
    if (poi.kind === 'planet') {
      const t = String(poi.planetType || '');
      // 与素材清单一致：habitable 复用母星图；ocean/desert/lava/barren 由 lead 生成别名后直接可用。
      const planetImages = {
        rock: 'space/planet_rock.png',
        ice: 'space/planet_ice.png',
        gas: 'space/planet_gas.png',
        habitable: 'space/planet_home.png',
        home: 'space/planet_home.png',
        ocean: 'space/planet_ocean.png',
        desert: 'space/planet_desert.png',
        lava: 'space/planet_lava.png',
        barren: 'space/planet_barren.png',
      };
      if (planetImages[t]) return planetImages[t];
      if (t) return 'space/planet_' + t + '.png';
      return 'space/planet_rock.png';
    }
    if (poi.kind === 'wreck') return 'space/poi_derelict.png';
    if (poi.kind === 'ruin') return 'space/poi_ruin.png';
    if (poi.kind === 'cache') return 'space/poi_asteroid.png';
    if (poi.kind === 'nest') return 'space/poi_nest.png';
    if (poi.kind === 'anomaly') return 'space/poi_anomaly.png';
    // 世界的 spriteId 兜底映射（wreck/cache 等别名统一落到清单里的手绘图）。
    const spriteMap = {
      poi_shrine: 'map/shrine.png',
      poi_ruin: 'space/poi_ruin.png',
      poi_wreck: 'space/poi_derelict.png',
      poi_derelict: 'space/poi_derelict.png',
      poi_cache: 'space/poi_asteroid.png',
      poi_asteroid: 'space/poi_asteroid.png',
      poi_nest: 'space/poi_nest.png',
      poi_anomaly: 'space/poi_anomaly.png',
    };
    const spriteId = typeof poi.spriteId === 'string' ? poi.spriteId : '';
    if (spriteId && spriteMap[spriteId]) return spriteMap[spriteId];
    if (spriteId && /\.png$/i.test(spriteId)) return spriteId;
    // 未知信号兜底：统一使用异常现象图，缺图时仍由 R2.ui.img 隐藏并由文字说明。
    return 'space/poi_anomaly.png';
  }

  function resourcesText(poi) {
    const list = poi && Array.isArray(poi.resources) ? poi.resources : [];
    if (list.length) {
      return list.map(function (r) {
        if (r && typeof r === 'object') return itemName(r.id || r.itemId || r.name);
        return itemName(r);
      }).join('、');
    }
    if (poi && poi.scanned) return '无';
    return '';
  }

  function poiSubtitle(poi, model) {
    const parts = [];
    parts.push(kindLabel(poi));
    if (poi.planetType) parts.push(planetLabel(poi.planetType));
    const res = resourcesText(poi);
    parts.push('资源：' + (res || '未扫描'));
    if (poi.colonyOwner) parts.push('殖民地：' + leaderName(model, poi.colonyOwner));
    if (poi.homeLeaderId) parts.push('母星：' + leaderName(model, poi.homeLeaderId));
    return parts.join(' · ');
  }

  function cargoUsed(cargo) {
    let used = 0;
    if (cargo && typeof cargo === 'object') {
      for (const k of Object.keys(cargo)) {
        const n = numOrNull(cargo[k]);
        if (n) used += n;
      }
    }
    return used;
  }

  function cargoText(cargo) {
    if (!cargo || typeof cargo !== 'object') return '空';
    const parts = [];
    for (const k of Object.keys(cargo)) {
      const n = numOrNull(cargo[k]);
      if (n) parts.push(itemName(k) + '×' + fmtNum(n));
    }
    return parts.length ? parts.join('、') : '空';
  }

  function cloneCargo(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const k of Object.keys(raw)) {
      const n = numOrNull(raw[k]);
      if (n) out[String(k)] = n;
    }
    return out;
  }

  function normalizeJump(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const from = idOf(raw.from);
    const to = idOf(raw.to);
    if (!from && !to) return null;
    return {
      from: from,
      to: to,
      laneId: raw.laneId ? String(raw.laneId) : null,
      arriveDay: numOrNull(raw.arriveDay),
      startDay: numOrNull(raw.startDay),
    };
  }

  function normalizeShip(raw, playerId) {
    void playerId;
    if (!raw || typeof raw !== 'object') return null;
    return {
      id: raw.id ? String(raw.id) : null,
      active: !!raw.active,
      destroyed: !!raw.destroyed,
      system: idOf(raw.system),
      jumping: normalizeJump(raw.jumping),
      cargoCap: numOrNull(raw.cargoCap),
      fuel: numOrNull(raw.fuel),
      fuelCap: numOrNull(raw.fuelCap),
      attack: numOrNull(raw.attack),
      defense: numOrNull(raw.defense),
      rebuildDay: numOrNull(raw.rebuildDay),
    };
  }

  /** 读取当前局面，全部转成普通可比较的模型；任何 world 数据异常都不抛出。 */
  function readModel() {
    const w = world();
    if (!w) return { state: 'no_world' };
    if (!hasGame()) return { state: 'no_game' };

    const mapRaw = safeCall('visibleMap', [], null);
    if (!mapRaw || typeof mapRaw !== 'object') {
      return { state: 'error', error: 'visibleMap() 没有返回可见星图数据' };
    }
    const playerId = idOf(safeCall('playerLeader', [], mapRaw.leaderId)) || null;
    const leaderById = leaderTable();
    const day = (dssRef() && dssRef().time && numOrNull(dssRef().time.day) !== null)
      ? numOrNull(dssRef().time.day)
      : numOrNull(mapRaw.day);

    const systemById = Object.create(null);
    const systems = [];
    const rawSystems = Array.isArray(mapRaw.systems) ? mapRaw.systems : [];
    for (const s of rawSystems) {
      if (!s || !s.id) continue;
      const id = String(s.id);
      const x = numOrNull(s.x);
      const y = numOrNull(s.y);
      const sys = {
        id: id,
        name: s.name ? String(s.name) : '',
        x: x,
        y: y,
        validPos: x !== null && y !== null,
        star: s.star ? String(s.star) : '',
        visited: !!s.visited,
        homeLeaderId: s.homeLeaderId ? String(s.homeLeaderId) : null,
      };
      if (systemById[id]) continue;
      systemById[id] = sys;
      systems.push(sys);
    }

    const lanes = [];
    const laneSeen = Object.create(null);
    const rawLanes = Array.isArray(mapRaw.lanes) ? mapRaw.lanes : [];
    for (const l of rawLanes) {
      if (!l || !l.id) continue;
      const a = idOf(l.a);
      const b = idOf(l.b);
      if (!a || !b || !systemById[a] || !systemById[b]) continue;
      if (laneSeen[l.id]) continue;
      laneSeen[l.id] = true;
      lanes.push({
        id: String(l.id),
        a: a,
        b: b,
        fuel: numOrNull(l.fuel),
        days: numOrNull(l.days),
        blockedBy: l.blockedBy ? String(l.blockedBy) : null,
      });
    }

    const pois = [];
    const poisBySystem = Object.create(null);
    const poiSeen = Object.create(null);
    const rawPois = Array.isArray(mapRaw.pois) ? mapRaw.pois : [];
    for (const p of rawPois) {
      if (!p || !p.id) continue;
      const sid = idOf(p.systemId);
      if (!sid || !systemById[sid]) continue;
      const id = String(p.id);
      if (poiSeen[id]) continue;
      poiSeen[id] = true;
      const poi = {
        id: id,
        systemId: sid,
        kind: p.kind ? String(p.kind) : '',
        variant: p.variant ? String(p.variant) : '',
        name: p.name ? String(p.name) : '',
        planetType: p.planetType ? String(p.planetType) : '',
        spriteId: p.spriteId ? String(p.spriteId) : '',
        signal: !!p.signal,
        scanned: !!p.scanned,
        resources: Array.isArray(p.resources) ? p.resources.map(function (r) {
          return r && typeof r === 'object' ? String(r.id || r.itemId || r.name || '') : String(r);
        }).filter(Boolean) : [],
        coreId: p.coreId ? String(p.coreId) : null,
        coreLocation: p.coreLocation ? String(p.coreLocation) : null,
        colonyId: p.colonyId ? String(p.colonyId) : null,
        colonyOwner: p.colonyOwner ? String(p.colonyOwner) : (p.ownerId ? String(p.ownerId) : null),
        hasCore: !!p.hasCore,
        homeLeaderId: p.homeLeaderId ? String(p.homeLeaderId) : null,
      };
      pois.push(poi);
      if (!poisBySystem[sid]) poisBySystem[sid] = [];
      poisBySystem[sid].push(poi);
    }

    const seenLeaders = [];
    const rawLeaders = Array.isArray(mapRaw.leaders) ? mapRaw.leaders : [];
    for (const x of rawLeaders) {
      const id = idOf(x);
      if (id && !seenLeaders.includes(id)) seenLeaders.push(id);
    }

    const shipRaw = safeCall('ship', [], null);
    const ship = normalizeShip(shipRaw, playerId);
    let cargoRaw = shipRaw && shipRaw.cargo && typeof shipRaw.cargo === 'object' ? shipRaw.cargo : null;
    if (!cargoRaw) cargoRaw = safeCall('shipCargo', [], null);
    const cargo = cloneCargo(cargoRaw);
    if (ship) ship.cargo = cargo;
    const shipReady = !!ship && ship.active === true && !ship.destroyed;
    const jump = ship && ship.jumping ? ship.jumping : null;
    // 能量块库存（核心/抽象库存）：供 HUD 显示与加注参考；接口缺失时为未知。
    const resources = safeCall('resources', [], null);
    let energyBlocks = null;
    if (resources && typeof resources === 'object') {
      const eb = numOrNull(resources.energy_block);
      energyBlocks = eb === null ? 0 : eb;
    }
    let currentId = idOf(safeCall('currentSystem', [], null));
    if (!currentId && ship) currentId = jump && jump.to ? jump.to : ship.system;

    return {
      state: 'game',
      playerId: playerId,
      leaderById: leaderById,
      day: day,
      systems: systems,
      systemById: systemById,
      lanes: lanes,
      laneById: (function () { const o = Object.create(null); for (const l of lanes) o[l.id] = l; return o; })(),
      pois: pois,
      poisBySystem: poisBySystem,
      seenLeaders: seenLeaders,
      scannedSystems: Array.isArray(mapRaw.scannedSystems) ? mapRaw.scannedSystems.map(String) : [],
      ship: ship,
      shipReady: shipReady,
      jump: jump,
      energyBlocks: energyBlocks,
      currentId: currentId,
    };
  }

  function findLane(model, a, b) {
    if (!model || !a || !b) return null;
    for (const lane of model.lanes) {
      if ((lane.a === a && lane.b === b) || (lane.a === b && lane.b === a)) return lane;
    }
    return null;
  }

  function describeReason(reason, res, model) {
    const code = reason === undefined || reason === null ? '' : String(reason);
    let text = REASONS[code] || code || '未知原因';
    const detail = [];
    if (code === 'blockaded' && res && res.by) detail.push('封锁者：' + leaderName(model, String(res.by)));
    if (code === 'no_fuel' && res) {
      if (res.need !== undefined) detail.push('需要 ' + fmtNum(numOrNull(res.need)));
      if (res.fuel !== undefined) detail.push('当前 ' + fmtNum(numOrNull(res.fuel)));
    }
    if (code === 'not_here' && res && res.at) detail.push('舰船位于 ' + systemName(model, String(res.at)));
    if (code === 'missing_items' && res) {
      if (res.missing) detail.push(itemName(String(res.missing)) + '不足');
      if (res.need !== undefined) detail.push('需要 ' + fmtNum(numOrNull(res.need)));
      if (res.have !== undefined) detail.push('已有 ' + fmtNum(numOrNull(res.have)));
    }
    if (detail.length) text += '（' + detail.join('，') + '）';
    return text;
  }

  // ---------- 样式（独立 CSS 文件；若页面未链接则自动追加，不改已有文件） ----------
  function ensureStyle() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById(STYLE_ID)) return;
    const links = document.querySelectorAll('link[rel="stylesheet"]');
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      if (href.indexOf('r2-starmap.css') >= 0) return;
    }
    const style = document.createElement('link');
    style.id = STYLE_ID;
    style.rel = 'stylesheet';
    style.href = 'js/r2/r2-starmap.css';
    document.head.appendChild(style);
  }

  // ---------- 模块状态 ----------
  let active = null;

  function winSizeText() {
    const size = winSize();
    return size.w + 'x' + size.h;
  }

  function makeInitialView() {
    return { zoom: 1, panX: 0, panY: 0 };
  }

  // ---------- 屏幕生命周期 ----------
  function render(root, arg) {
    ensureStyle();
    if (active) leave();
    R2.ui.setBg(root, 'bg/starmap.png');

    const st = {
      alive: true,
      root: root,
      sel: { systemId: arg && arg.systemId ? String(arg.systemId) : null, poiId: arg && arg.poiId ? String(arg.poiId) : null },
      message: null,
      lastSig: null,
      model: null,
      autoPicked: false,
      view: makeInitialView(),
      lastW: 0,
      lastH: 0,
      vp: null,
      worldEl: null,
      drag: null,
      dragCleanup: null,
      suppressClick: false,
      msgEl: null,
      handlers: [],
      timer: null,
      debounce: null,
      onResize: null,
    };
    active = st;

    const dss = dssRef();
    if (dss && typeof dss.on === 'function') {
      for (const name of EVENTS) {
        const fn = function (payload) {
          onWorldEvent(st, name, payload);
          schedule(st);
        };
        try {
          dss.on(name, fn);
          st.handlers.push({ name: name, fn: fn });
        } catch (err) {
          console.warn('[R2.starmap] 事件订阅失败：' + name, err);
        }
      }
    }

    st.timer = setInterval(function () {
      if (st.alive) refresh(st, false);
    }, POLL_MS);

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      st.onResize = function () {
        if (st.alive) schedule(st);
      };
      window.addEventListener('resize', st.onResize);
    }

    refresh(st, true);
  }

  /** 只处理少量对星图提示有意义的玩家事件；其余事件只触发刷新。 */
  function onWorldEvent(st, name, payload) {
    if (!st || !st.alive) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    if (name === 'r2_world_arrive' && st.model && st.model.playerId && data.leaderId === st.model.playerId) {
      const sys = systemName(st.model, idOf(data.systemId));
      setMessage(st, '已抵达 ' + sys + '；按「扫描」发现信号，或进入 2D。', false);
    }
  }

  function leave() {
    const st = active;
    if (!st) return;
    active = null;
    st.alive = false;
    if (st.timer) clearInterval(st.timer);
    if (st.debounce) clearTimeout(st.debounce);
    const dss = dssRef();
    if (dss && typeof dss.off === 'function') {
      for (const h of st.handlers) {
        try { dss.off(h.name, h.fn); } catch (err) { /* 忽略清理失败 */ }
      }
    }
    st.handlers = [];
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function' && st.onResize) {
      window.removeEventListener('resize', st.onResize);
    }
    if (typeof st.dragCleanup === 'function') {
      try { st.dragCleanup(); } catch (err) { /* 忽略 */ }
    }
    st.dragCleanup = null;
  }

  function schedule(st) {
    if (!st || !st.alive || st.debounce) return;
    st.debounce = setTimeout(function () {
      st.debounce = null;
      if (st.alive) refresh(st, false);
    }, REFRESH_DELAY_MS);
  }

  function setMessage(st, text, isError) {
    st.message = { text: String(text || ''), error: !!isError };
    if (st.msgEl) {
      st.msgEl.textContent = st.message.text;
      st.msgEl.className = 'r2-starmap-msg' + (isError ? ' r2-starmap-error' : '');
    }
  }

  function defaultMessage(model) {
    if (!model || model.state !== 'game') return '';
    if (!model.ship) return '在母港船坞建造舰船后，才能跃迁探索。';
    if (model.ship.destroyed) return '舰船已毁；回母港或己方船坞重建。';
    if (!model.ship.active) return '尚无现役舰船；在母港船坞建造舰船后即可出航。';
    if (model.jump) return '舰船正在跃迁途中，等待抵达。';
    return '选择相邻星系可跃迁；进入当前星系后按「扫描」发现未知信号。';
  }

  // ---------- 刷新与签名 ----------
  function signatureOf(model, sel) {
    let body;
    try {
      body = JSON.stringify({
        state: model.state,
        error: model.error || null,
        playerId: model.playerId || null,
        day: model.day,
        currentId: model.currentId || null,
        ship: model.ship || null,
        shipReady: !!model.shipReady,
        jump: model.jump || null,
        energyBlocks: model.energyBlocks === undefined ? null : model.energyBlocks,
        systems: model.systems || null,
        lanes: model.lanes || null,
        pois: model.pois || null,
        seenLeaders: model.seenLeaders || null,
        names: (model.seenLeaders || []).map(function (id) {
          const d = model.leaderById && model.leaderById[id];
          return d && d.name ? d.name : id;
        }),
        sel: { systemId: sel.systemId || null, poiId: sel.poiId || null },
        win: winSizeText(),
      });
    } catch (err) {
      body = 'x' + Date.now() + Math.random();
    }
    return body;
  }

  function refresh(st, force) {
    if (!st || !st.alive) return;
    let model;
    try {
      model = readModel();
    } catch (err) {
      console.error('[R2.starmap] 读取世界数据失败', err);
      model = { state: 'error', error: String(err && err.message ? err.message : err) };
    }

    const sel = st.sel;
    if (model.state === 'game') {
      if (!st.autoPicked) {
        st.autoPicked = true;
        if (!sel.systemId && model.currentId && model.systemById[model.currentId]) sel.systemId = model.currentId;
      }
      if (sel.systemId && !model.systemById[sel.systemId]) { sel.systemId = null; sel.poiId = null; }
      if (sel.poiId) {
        let found = null;
        for (const p of model.pois) {
          if (p.id === sel.poiId) { found = p; break; }
        }
        if (!found || found.systemId !== sel.systemId) sel.poiId = null;
      }
    } else {
      sel.systemId = null;
      sel.poiId = null;
    }

    const sig = signatureOf(model, sel);
    if (!force && sig === st.lastSig) return;
    st.lastSig = sig;
    st.model = model;
    try {
      rebuild(st, model);
    } catch (err) {
      console.error('[R2.starmap] 渲染失败', err);
      try {
        st.root.textContent = '';
        const wrap = el('div', 'r2-starmap');
        const box = el('div', 'r2-starmap-empty');
        const panel = el('div', 'r2-starmap-empty-panel r2-panel');
        panel.appendChild(el('div', 'r2-starmap-empty-title', '星图渲染失败'));
        panel.appendChild(el('div', 'r2-starmap-empty-text', String(err && err.message ? err.message : err)));
        box.appendChild(panel);
        wrap.appendChild(box);
        st.root.appendChild(wrap);
      } catch (err2) { /* 最坏情况：屏幕空白，不抛到外壳 */ }
    }
  }

  // ---------- 重建界面 ----------
  function rebuild(st, model) {
    st.root.textContent = '';
    st.msgEl = null;
    st.vp = null;
    st.worldEl = null;
    const wrap = el('div', 'r2-starmap');
    st.root.appendChild(wrap);

    if (model.state !== 'game') {
      rebuildPlaceholder(st, model, wrap);
      return;
    }
    rebuildGame(st, model, wrap);
  }

  function rebuildPlaceholder(st, model, wrap) {
    const box = el('div', 'r2-starmap-empty');
    const panel = el('div', 'r2-starmap-empty-panel r2-panel');
    let title = '星图';
    let text = '';
    let buttonLabel = '';
    if (model.state === 'no_world') {
      title = '世界尚未加载';
      text = '缺少 R2.world 世界接口，无法显示星图。请确认世界脚本已载入。';
    } else if (model.state === 'no_game') {
      title = '尚未开始对局';
      text = '星图需要先选择一位领袖并启程。请前往「领袖」界面选择 2 / 4 / 8 人地图。';
      buttonLabel = '前往领袖选择';
    } else {
      title = '星图数据不可用';
      text = '读取可见星图失败：' + String(model.error || '未知错误');
    }
    panel.appendChild(el('div', 'r2-starmap-empty-title', title));
    panel.appendChild(el('div', 'r2-starmap-empty-text', text));
    if (buttonLabel) {
      const leaderScreen = !!(R2.ui.screens && R2.ui.screens.leader);
      const btn = R2.ui.button(leaderScreen ? buttonLabel : buttonLabel + '（界面未接入）', function () {
        if (R2.ui.screens && R2.ui.screens.leader) {
          R2.ui.show('leader');
        } else {
          panel.appendChild(el('div', 'r2-starmap-muted', '「领袖」界面尚未注册。'));
        }
      }, 'r2-starmap-btn');
      if (!leaderScreen) btn.disabled = true;
      panel.appendChild(btn);
    } else {
      const btn = R2.ui.button('重试', function () { refresh(st, true); }, 'r2-starmap-btn');
      panel.appendChild(btn);
    }
    box.appendChild(panel);
    wrap.appendChild(box);
  }

  function rebuildGame(st, model, wrap) {
    const size = winSize();
    const vp = el('div', 'r2-starmap-viewport');
    const worldEl = el('div', 'r2-starmap-world');
    vp.appendChild(worldEl);
    wrap.appendChild(vp);
    st.vp = vp;
    st.worldEl = worldEl;

    if (st.lastW !== size.w || st.lastH !== size.h) {
      st.view = makeInitialView();
      st.lastW = size.w;
      st.lastH = size.h;
    }

    buildMap(st, model, worldEl, vp);
    buildTopBar(st, model, wrap);
    buildHud(st, model, wrap);
    buildSide(st, model, wrap);
    buildLegend(wrap);
    bindViewport(st, vp);
    applyView(st);
  }

  function art(path, alt, cls) {
    const img = R2.ui.img(path, alt || '', cls);
    img.draggable = false;
    return img;
  }

  function addButton(parent, label, onClick, cls) {
    const btn = R2.ui.button(label, onClick, 'r2-starmap-btn' + (cls ? ' ' + cls : ''));
    parent.appendChild(btn);
    return btn;
  }

  // ---------- 地图布局与绘制 ----------
  function computeLayout(model, width, height) {
    const positions = Object.create(null);
    const compact = width < 1400;
    const padL = Math.min(compact ? 300 : 360, width * 0.24);
    const padR = Math.min(compact ? 360 : 440, width * 0.28);
    const padT = 88;
    const padB = 96;
    const pts = [];
    for (const sys of model.systems) {
      if (sys.validPos) pts.push(sys);
    }
    if (!pts.length) return { positions: positions, scale: 1 };
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const sys of pts) {
      if (sys.x < minX) minX = sys.x;
      if (sys.x > maxX) maxX = sys.x;
      if (sys.y < minY) minY = sys.y;
      if (sys.y > maxY) maxY = sys.y;
    }
    const availW = Math.max(120, width - padL - padR);
    const availH = Math.max(120, height - padT - padB);
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    let scale = Infinity;
    if (spanX > 0) scale = Math.min(scale, availW / spanX);
    if (spanY > 0) scale = Math.min(scale, availH / spanY);
    if (!isFinite(scale) || scale <= 0) scale = 1;
    scale = clamp(scale, 0.000001, 1000000);
    const usedW = spanX * scale;
    const usedH = spanY * scale;
    const offX = padL + (availW - usedW) / 2;
    const offY = padT + (availH - usedH) / 2;
    for (const sys of pts) {
      positions[sys.id] = {
        x: offX + (sys.x - minX) * scale,
        y: offY + (sys.y - minY) * scale,
      };
    }
    return { positions: positions, scale: scale };
  }

  function poiOffset(index, total, radius) {
    if (total <= 0) return { x: 0, y: 0 };
    const angle = (Math.PI / 180) * (90 + (360 / total) * index);
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  }

  function buildMap(st, model, worldEl, vp) {
    worldEl.textContent = '';
    const size = winSize();
    const layout = computeLayout(model, size.w, size.h);
    const positions = layout.positions;
    st.positions = positions;
    const sel = st.sel;

    // 航道：<img> 定位 + 旋转，不用 CSS 线段 / Canvas。
    for (const lane of model.lanes) {
      const a = positions[lane.a];
      const b = positions[lane.b];
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (!isFinite(dist) || dist < 2) continue;
      const img = art('map/lane.png', '航道', 'r2-starmap-lane' + (lane.blockedBy ? ' blocked' : ''));
      img.style.left = a.x + 'px';
      img.style.top = (a.y - LANE_HEIGHT / 2) + 'px';
      img.style.width = dist + 'px';
      img.style.height = LANE_HEIGHT + 'px';
      img.style.transformOrigin = '0 50%';
      img.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)';
      img.title = '航道 ' + systemName(model, lane.a) + ' ↔ ' + systemName(model, lane.b)
        + (lane.fuel !== null ? ' · 燃料 ' + fmtNum(lane.fuel) : '')
        + (lane.days !== null ? ' · ' + fmtNum(lane.days) + ' 天' : '')
        + (lane.blockedBy ? ' · 被 ' + leaderName(model, lane.blockedBy) + ' 封锁' : '');
      worldEl.appendChild(img);
    }

    // 星系节点
    for (const sys of model.systems) {
      const pos = positions[sys.id];
      if (!pos) continue;
      const node = el('button', 'r2-starmap-node');
      node.type = 'button';
      node.dataset.systemId = sys.id;
      const isCurrent = model.currentId === sys.id;
      const isSelected = sel.systemId === sys.id;
      const isJumpTarget = !!model.jump && model.jump.to === sys.id;
      if (sys.homeLeaderId) node.classList.add('is-home');
      if (isCurrent) node.classList.add('is-current');
      if (isSelected) node.classList.add('selected');
      if (isJumpTarget) node.classList.add('jump-target');
      if (!sys.visited) node.classList.add('unvisited');
      node.style.left = pos.x + 'px';
      node.style.top = pos.y + 'px';
      const displayName = sys.name || '未知星系';
      node.title = displayName + ' · ' + (sys.visited ? '已访问' : '未访问')
        + (isCurrent ? ' · 当前星系' : '')
        + (isCurrent && !model.jump && model.shipReady ? '（点击进入 2D）' : '');
      node.setAttribute('aria-label', displayName);

      const iconBox = el('span', 'r2-starmap-node-icon');
      iconBox.appendChild(art(sys.homeLeaderId ? 'map/home.png' : 'map/system.png', '', 'r2-starmap-node-art'));
      if (isSelected) iconBox.appendChild(art('ui/select_ring.png', '', 'r2-starmap-sel-ring'));
      node.appendChild(iconBox);
      node.appendChild(el('span', 'r2-starmap-node-label', displayName));

      const subParts = [];
      if (isCurrent) subParts.push(model.jump && isJumpTarget ? '当前 · 跃迁目标' : '当前星系');
      if (sys.homeLeaderId) {
        subParts.push(sys.homeLeaderId === model.playerId ? '你的母星系' : '母星系 · ' + leaderName(model, sys.homeLeaderId));
      }
      if (!sys.visited) subParts.push('未访问');
      if (subParts.length) node.appendChild(el('span', 'r2-starmap-node-sub', subParts.join(' · ')));

      node.addEventListener('click', function () {
        if (st.suppressClick) return;
        st.sel.systemId = sys.id;
        st.sel.poiId = null;
        const canEnterNow = isCurrent && !model.jump && model.shipReady;
        if (canEnterNow && spaceScreenReady()) {
          doEnter(st);
          return;
        }
        if (canEnterNow && !spaceScreenReady()) {
          setMessage(st, '2D 探索界面尚未接入；已选中当前星系。', false);
        }
        refresh(st, true);
      });
      worldEl.appendChild(node);

      // 已见领袖/己方母星系标记：领袖肖像放在母星系旁。
      if (sys.homeLeaderId) {
        const visibleLeader = sys.homeLeaderId === model.playerId || model.seenLeaders.includes(sys.homeLeaderId);
        if (visibleLeader) {
          const mark = el('span', 'r2-starmap-leader-mark');
          mark.style.left = (pos.x - 56) + 'px';
          mark.style.top = (pos.y - 50) + 'px';
          mark.title = '领袖：' + leaderName(model, sys.homeLeaderId);
          mark.appendChild(art('leaders/' + sys.homeLeaderId + '.png', leaderName(model, sys.homeLeaderId), 'r2-starmap-leader-art'));
          mark.appendChild(el('span', 'r2-starmap-leader-name', leaderName(model, sys.homeLeaderId)));
          worldEl.appendChild(mark);
        }
      }

      // 可见 POI
      const list = model.poisBySystem[sys.id] || [];
      const total = list.length;
      list.forEach(function (poi, index) {
        const off = poiOffset(index, total, 66);
        const btn = el('button', 'r2-starmap-poi' + (sel.poiId === poi.id ? ' selected' : ''));
        btn.type = 'button';
        btn.dataset.poiId = poi.id;
        btn.style.left = (pos.x + off.x) + 'px';
        btn.style.top = (pos.y + off.y) + 'px';
        btn.title = (poi.name || kindLabel(poi)) + ' · ' + poiSubtitle(poi, model);
        btn.setAttribute('aria-label', (poi.name || kindLabel(poi)));
        const iconWrap = el('span', 'r2-starmap-poi-icon-wrap');
        iconWrap.appendChild(art(poiImagePath(poi), '', 'r2-starmap-poi-icon'));
        if (sel.poiId === poi.id) iconWrap.appendChild(art('ui/select_ring.png', '', 'r2-starmap-poi-ring'));
        btn.appendChild(iconWrap);
        btn.appendChild(el('span', 'r2-starmap-poi-label', poi.name || kindLabel(poi)));
        btn.addEventListener('click', function () {
          if (st.suppressClick) return;
          st.sel.systemId = sys.id;
          st.sel.poiId = poi.id;
          refresh(st, true);
        });
        worldEl.appendChild(btn);
      });
    }

    buildShipMarker(st, model, worldEl, positions);
  }

  function buildShipMarker(st, model, worldEl, positions) {
    if (!model.ship || model.ship.active !== true || model.ship.destroyed) return;
    let x = null, y = null;
    let label = '己方舰船';
    let title = '己方舰船 · 位于 ' + systemName(model, model.ship.system);
    if (model.jump) {
      const a = positions[model.jump.from];
      const b = positions[model.jump.to];
      if (a && b) { x = (a.x + b.x) / 2; y = (a.y + b.y) / 2; }
      else if (a) { x = a.x; y = a.y; }
      else if (b) { x = b.x; y = b.y; }
      label = '跃迁中';
      title = '己方舰船跃迁中：' + systemName(model, model.jump.from) + ' → ' + systemName(model, model.jump.to);
    } else {
      const p = positions[model.ship.system] || positions[model.currentId];
      if (p) { x = p.x + 54; y = p.y - 48; }
    }
    if (x === null || y === null) return;
    const mark = el('div', 'r2-starmap-ship');
    mark.style.left = x + 'px';
    mark.style.top = y + 'px';
    mark.title = title;
    mark.appendChild(art('map/ship.png', '己方舰船', 'r2-starmap-ship-art'));
    mark.appendChild(el('span', 'r2-starmap-ship-label', label));
    worldEl.appendChild(mark);
  }

  // ---------- 顶栏 ----------
  function buildTopBar(st, model, wrap) {
    const top = el('div', 'r2-starmap-top');
    const titleBox = el('div', 'r2-starmap-titlebox r2-panel-small');
    titleBox.appendChild(el('span', 'r2-starmap-title', '星图'));
    const bits = [];
    if (model.playerId) bits.push(leaderName(model, model.playerId));
    if (model.day !== null) bits.push('第 ' + fmtNum(model.day) + ' 天');
    if (bits.length) titleBox.appendChild(el('span', 'r2-starmap-title-sub', ' · ' + bits.join(' · ')));
    top.appendChild(titleBox);

    const controls = el('div', 'r2-starmap-controls r2-panel-small');
    addButton(controls, '缩小', function () { zoomBy(st, 0.8); }, 'r2-starmap-btn r2-starmap-btn-sm');
    addButton(controls, '放大', function () { zoomBy(st, 1.25); }, 'r2-starmap-btn r2-starmap-btn-sm');
    addButton(controls, '适应屏幕', function () {
      st.view = makeInitialView();
      applyView(st);
    }, 'r2-starmap-btn r2-starmap-btn-sm');
    top.appendChild(controls);
    wrap.appendChild(top);
  }

  // ---------- 左侧 HUD ----------
  function buildHud(st, model, wrap) {
    const hud = el('aside', 'r2-starmap-hud r2-panel-small');

    const head = el('div', 'r2-starmap-hud-head');
    if (model.playerId) {
      head.appendChild(art('leaders/' + model.playerId + '.png', leaderName(model, model.playerId), 'r2-starmap-portrait'));
    }
    const idBox = el('div', 'r2-starmap-hud-id');
    idBox.appendChild(el('div', 'r2-starmap-hud-name', leaderName(model, model.playerId)));
    const own = model.playerId ? model.leaderById[model.playerId] : null;
    const culture = own && own.cultureName ? own.cultureName : '';
    idBox.appendChild(el('div', 'r2-starmap-hud-sub', culture + (model.day !== null ? (culture ? ' · ' : '') + '第 ' + fmtNum(model.day) + ' 天' : '')));
    head.appendChild(idBox);
    hud.appendChild(head);

    hud.appendChild(el('div', 'r2-starmap-h3', '舰船'));
    const ship = model.ship;
    if (!ship) {
      hud.appendChild(el('div', 'r2-starmap-text', '无现役舰船'));
      hud.appendChild(el('div', 'r2-starmap-muted', '在母港船坞建造舰船后，才能跃迁探索。'));
    } else if (ship.destroyed) {
      hud.appendChild(el('div', 'r2-starmap-text', '舰船已毁'));
      if (ship.rebuildDay !== null) hud.appendChild(el('div', 'r2-starmap-text', '重建完成：第 ' + fmtNum(ship.rebuildDay) + ' 天'));
      hud.appendChild(el('div', 'r2-starmap-muted', '回母港或己方船坞重建舰船。'));
    } else if (!ship.active) {
      hud.appendChild(el('div', 'r2-starmap-text', '尚无现役舰船'));
      hud.appendChild(el('div', 'r2-starmap-muted', '在母港船坞建造舰船后，才能跃迁探索。'));
    } else {
      const hereName = model.jump ? systemName(model, model.currentId) : systemName(model, model.ship.system);
      hud.appendChild(el('div', 'r2-starmap-text', '所在星系：' + hereName));
      hud.appendChild(el('div', 'r2-starmap-text', '燃料：' + fmtNum(ship.fuel) + ' / ' + fmtNum(ship.fuelCap)));
      hud.appendChild(el('div', 'r2-starmap-text', '货舱：' + fmtNum(cargoUsed(ship.cargo)) + ' / ' + fmtNum(ship.cargoCap) + '（' + cargoText(ship.cargo) + '）'));
      if (ship.attack !== null || ship.defense !== null) {
        hud.appendChild(el('div', 'r2-starmap-muted', '攻击 ' + fmtNum(ship.attack) + ' · 防御 ' + fmtNum(ship.defense)));
      }
      if (model.jump) {
        const j = model.jump;
        const eta = jumpEtaText(model, j);
        hud.appendChild(el('div', 'r2-starmap-text r2-starmap-error', '跃迁中：' + systemName(model, j.from) + ' → ' + systemName(model, j.to) + '，' + eta));
      }
    }
    hud.appendChild(el('div', 'r2-starmap-text', '能量块库存：' + (model.energyBlocks === null ? '未知' : fmtNum(model.energyBlocks))));
    hud.appendChild(el('div', 'r2-starmap-muted', '加注：1 能量块 = 1 燃料（从核心/己方库存扣除）。'));

    const actions = el('div', 'r2-starmap-actions');
    const scanBtn = addButton(actions, '扫描', function () { doScan(st); }, 'r2-starmap-btn');
    const enterBtn = addButton(actions, '进入 2D', function () { doEnter(st); }, 'r2-starmap-btn');
    const locateBtn = addButton(actions, '定位本舰', function () {
      if (!model.currentId) { setMessage(st, '无法定位：没有当前星系。', true); return; }
      st.sel.systemId = model.currentId;
      st.sel.poiId = null;
      refresh(st, true);
    }, 'r2-starmap-btn');
    const refuelBtn = addButton(actions, '加注 1 块', function () { doRefuel(st, 1); }, 'r2-starmap-btn');
    refuelBtn.title = '消耗 1 个能量块，加注 1 点燃料';
    const refuelFullBtn = addButton(actions, '补满', function () { doRefuel(st, 'fill'); }, 'r2-starmap-btn');
    refuelFullBtn.title = '消耗能量块把燃料补到上限（1 能量块 = 1 燃料）';
    if (model.jump) {
      enterBtn.disabled = true;
      enterBtn.title = '舰船正在跃迁途中，抵达后才能进入星系';
    } else if (!model.shipReady) {
      enterBtn.disabled = true;
      enterBtn.title = '没有现役舰船';
    }
    if (!model.currentId) locateBtn.disabled = true;
    if (model.jump) scanBtn.title = '舰船跃迁中；扫描会使用己方殖民地（若有）';
    hud.appendChild(actions);

    const text = st.message ? st.message.text : defaultMessage(model);
    const err = !!(st.message && st.message.error);
    const msgEl = el('div', 'r2-starmap-msg' + (err ? ' r2-starmap-error' : ''), text);
    st.msgEl = msgEl;
    hud.appendChild(msgEl);

    hud.appendChild(el('div', 'r2-starmap-h3', '已见领袖'));
    const leadersRow = el('div', 'r2-starmap-leaders');
    if (!model.seenLeaders.length) {
      leadersRow.appendChild(el('div', 'r2-starmap-muted', '尚未见过其他领袖。'));
    } else {
      for (const id of model.seenLeaders) {
        const chip = el('button', 'r2-starmap-leader-chip');
        chip.type = 'button';
        chip.dataset.leaderId = id;
        chip.title = '定位 ' + leaderName(model, id) + ' 的母星系';
        chip.appendChild(art('leaders/' + id + '.png', leaderName(model, id), 'r2-starmap-leader-chip-art'));
        chip.appendChild(el('span', '', leaderName(model, id)));
        chip.addEventListener('click', function () {
          let home = null;
          for (const sys of model.systems) {
            if (sys.homeLeaderId === id) { home = sys; break; }
          }
          if (home) {
            st.sel.systemId = home.id;
            st.sel.poiId = null;
            refresh(st, true);
          } else {
            setMessage(st, '尚未探明 ' + leaderName(model, id) + ' 的母星系。', false);
            refresh(st, true);
          }
        });
        leadersRow.appendChild(chip);
      }
    }
    hud.appendChild(leadersRow);
    wrap.appendChild(hud);
  }

  function jumpEtaText(model, jump) {
    if (!jump) return '';
    if (jump.arriveDay === null) return '抵达日未知';
    if (model.day === null) return '第 ' + fmtNum(jump.arriveDay) + ' 天抵达';
    const left = jump.arriveDay - model.day;
    if (left > 0) return '第 ' + fmtNum(jump.arriveDay) + ' 天抵达（还需 ' + fmtNum(left) + ' 天）';
    return '第 ' + fmtNum(jump.arriveDay) + ' 天抵达（抵达处理中）';
  }

  // ---------- 右侧信息面板 ----------
  function buildSide(st, model, wrap) {
    const side = el('aside', 'r2-starmap-side r2-panel');
    wrap.appendChild(side);

    const sys = st.sel.systemId ? model.systemById[st.sel.systemId] : null;
    if (!sys) {
      side.appendChild(el('div', 'r2-starmap-h2', '星图'));
      side.appendChild(el('div', 'r2-starmap-text', '点击星系查看名称、类型、母星系、可见目标与已见领袖。'));
      side.appendChild(el('div', 'r2-starmap-text', '点击当前星系可直接进入 2D 探索。'));
      side.appendChild(el('div', 'r2-starmap-muted', '拖拽平移，滚轮缩放；顶栏「适应屏幕」恢复全图。'));
      side.appendChild(el('div', 'r2-starmap-h3', '已知范围'));
      side.appendChild(el('div', 'r2-starmap-text', '已发现星系：' + model.systems.length + ' 个'));
      side.appendChild(el('div', 'r2-starmap-text', '已发现航道：' + model.lanes.length + ' 条'));
      side.appendChild(el('div', 'r2-starmap-text', '已见领袖：' + model.seenLeaders.length + ' 位'));

      const currentBox = el('div', 'r2-starmap-side-actions');
      if (model.currentId) {
        addButton(currentBox, '选中当前星系', function () {
          st.sel.systemId = model.currentId;
          st.sel.poiId = null;
          refresh(st, true);
        }, 'r2-starmap-btn');
      }
      side.appendChild(currentBox);
      return;
    }

    let selPoi = null;
    if (st.sel.poiId) {
      for (const p of model.pois) {
        if (p.id === st.sel.poiId) { selPoi = p; break; }
      }
    }
    if (selPoi) side.appendChild(buildPoiDetail(st, model, selPoi));

    // 星系信息
    side.appendChild(el('div', 'r2-starmap-h2', sys.name || '未知星系'));
    const tags = el('div', 'r2-starmap-tags');
    if (model.currentId === sys.id) {
      tags.appendChild(el('span', 'r2-starmap-tag', model.jump && model.jump.to === sys.id ? '当前星系（跃迁目标）' : '当前星系'));
    }
    if (sys.homeLeaderId) {
      tags.appendChild(el('span', 'r2-starmap-tag', sys.homeLeaderId === model.playerId ? '你的母星系' : '母星系 · ' + leaderName(model, sys.homeLeaderId)));
    }
    tags.appendChild(el('span', 'r2-starmap-tag', sys.visited ? '已访问' : '未访问'));
    side.appendChild(tags);
    const star = starLabel(sys.star);
    if (star) side.appendChild(el('div', 'r2-starmap-text', '恒星类型：' + star));
    if (!sys.visited) side.appendChild(el('div', 'r2-starmap-muted', '尚未进入该星系：行星与信号未知，需跃迁抵达后才会揭示。'));
    if (model.jump && model.jump.to === sys.id) {
      side.appendChild(el('div', 'r2-starmap-text r2-starmap-error', '舰船正跃迁至此：' + jumpEtaText(model, model.jump)));
    }

    // 星系内可见 POI 列表
    const list = model.poisBySystem[sys.id] || [];
    side.appendChild(el('div', 'r2-starmap-h3', '可见目标（' + list.length + '）'));
    if (!list.length) {
      side.appendChild(el('div', 'r2-starmap-muted', sys.visited
        ? '该星系没有已发现的目标；进入 2D 后扫描可能发现未知信号。'
        : '该星系的目标尚未揭示。'));
    } else {
      for (const poi of list) {
        const row = el('button', 'r2-starmap-poirow' + (st.sel.poiId === poi.id ? ' selected' : ''));
        row.type = 'button';
        row.dataset.poiId = poi.id;
        row.appendChild(art(poiImagePath(poi), '', 'r2-starmap-poirow-icon'));
        const main = el('span', 'r2-starmap-poirow-main');
        main.appendChild(el('span', 'r2-starmap-poirow-name', poi.name || kindLabel(poi)));
        main.appendChild(el('span', 'r2-starmap-poirow-sub', poiSubtitle(poi, model)));
        row.appendChild(main);
        row.addEventListener('click', function () {
          st.sel.systemId = sys.id;
          st.sel.poiId = poi.id;
          refresh(st, true);
        });
        side.appendChild(row);
      }
    }

    // 跃迁 / 进入
    const actionBox = el('div', 'r2-starmap-side-actions');
    const isCurrent = model.currentId === sys.id;
    if (isCurrent) {
      if (model.jump) {
        actionBox.appendChild(el('div', 'r2-starmap-text r2-starmap-error', '跃迁中：' + jumpEtaText(model, model.jump) + '；抵达后才能进入星系。'));
      } else if (!model.shipReady) {
        actionBox.appendChild(el('div', 'r2-starmap-text', '无现役舰船，无法进入星系。'));
      } else {
        actionBox.appendChild(el('div', 'r2-starmap-muted', '进入星系后切换到 2D 探索场景；可扫描并接近目标。'));
      }
      const enterBtn = addButton(actionBox, '进入星系 2D', function () { doEnter(st); }, 'r2-starmap-btn');
      enterBtn.disabled = !!model.jump || !model.shipReady;
      // 当前星系节点被点击时也可能直接进入；该按钮同样调用 playerEnterSystem。
    } else {
      const lane = findLane(model, model.currentId, sys.id);
      if (model.jump) {
        actionBox.appendChild(el('div', 'r2-starmap-text r2-starmap-error', '舰船正在跃迁途中，抵达前无法再次跃迁。'));
      } else if (!model.shipReady) {
        actionBox.appendChild(el('div', 'r2-starmap-text', '无现役舰船，无法跃迁。'));
      } else if (!lane) {
        actionBox.appendChild(el('div', 'r2-starmap-text', '与当前星系之间没有已发现的直接航道。'));
        actionBox.appendChild(el('div', 'r2-starmap-muted', '请先跃迁到相邻星系逐步接近。'));
      } else {
        const fuelLine = '航道：燃料 ' + (lane.fuel !== null ? fmtNum(lane.fuel) : '?') + ' · 耗时 ' + (lane.days !== null ? fmtNum(lane.days) : '?') + ' 天';
        actionBox.appendChild(el('div', 'r2-starmap-text', fuelLine));
        if (lane.blockedBy) {
          actionBox.appendChild(el('div', 'r2-starmap-text', '航道当前被 ' + (lane.blockedBy === model.playerId ? '你' : leaderName(model, lane.blockedBy)) + ' 封锁；非盟友无法通行。'));
        }
        const fuel = model.ship && model.ship.fuel !== null ? model.ship.fuel : null;
        const cost = lane.fuel;
        if (fuel !== null && cost !== null && fuel < cost) {
          // 只提示不拦截：高级引擎/最终科技可能降低实际燃料消耗，由世界的 playerJump 做权威判定。
          actionBox.appendChild(el('div', 'r2-starmap-text r2-starmap-error', '燃料可能不足：需要 ' + fmtNum(cost) + '，当前 ' + fmtNum(fuel) + '。仍可尝试，世界会给出最终结果。'));
        } else if (model.ship) {
          actionBox.appendChild(el('div', 'r2-starmap-muted', '当前燃料：' + fmtNum(fuel) + ' / ' + fmtNum(model.ship.fuelCap) + '。'));
        }
        const jumpLabel = '跃迁' + (cost !== null ? '（燃料 ' + fmtNum(cost) + '）' : '');
        const jumpBtn = addButton(actionBox, jumpLabel, function () { doJump(st, sys.id); }, 'r2-starmap-btn');
        jumpBtn.title = '沿已发现航道跃迁到 ' + (sys.name || sys.id);
      }
    }
    side.appendChild(actionBox);
  }

  function buildPoiDetail(st, model, poi) {
    const box = el('div', 'r2-starmap-poidetail');
    const head = el('div', 'r2-starmap-poihead');
    head.appendChild(art(poiImagePath(poi), poi.name || '', 'r2-starmap-poi-big'));
    const meta = el('div', '');
    meta.appendChild(el('div', 'r2-starmap-h3', poi.name || '未知目标'));
    meta.appendChild(el('div', 'r2-starmap-muted', kindLabel(poi)));
    head.appendChild(meta);
    box.appendChild(head);

    if (poi.planetType) box.appendChild(el('div', 'r2-starmap-text', '行星类型：' + planetLabel(poi.planetType)));
    const res = resourcesText(poi);
    box.appendChild(el('div', 'r2-starmap-text', '资源：' + (res || '未扫描（进入星系并扫描后可见）')));
    if (poi.coreId) {
      box.appendChild(el('div', 'r2-starmap-text', '数据库核心：' + (poi.coreLocation ? (CORE_LOCATION_NAMES[poi.coreLocation] || poi.coreLocation) : '位置未知')));
    }
    if (poi.colonyId || poi.colonyOwner) {
      let ownerText = '无主';
      if (poi.colonyOwner) ownerText = poi.colonyOwner === model.playerId ? '己方' : leaderName(model, poi.colonyOwner);
      box.appendChild(el('div', 'r2-starmap-text', '殖民地：' + ownerText + (poi.hasCore ? '（有虫洞核心）' : '（本地前哨）')));
    }
    if (poi.homeLeaderId) box.appendChild(el('div', 'r2-starmap-text', '母星：' + leaderName(model, poi.homeLeaderId)));

    if (poi.kind === 'planet') {
      let blocked = null;
      if (poi.planetType === 'gas') blocked = '气态行星无法登陆。';
      else if (poi.colonyOwner && poi.colonyOwner !== model.playerId) blocked = '已被 ' + leaderName(model, poi.colonyOwner) + ' 占据。';
      else if (poi.colonyOwner === model.playerId) blocked = '已建立前哨。';
      const actions = el('div', 'r2-starmap-actions');
      const landBtn = addButton(actions, '登陆', function () { doLand(st, poi, 'land'); }, 'r2-starmap-btn');
      const colBtn = addButton(actions, '殖民', function () { doLand(st, poi, 'colonize'); }, 'r2-starmap-btn');
      if (blocked) {
        landBtn.disabled = true;
        colBtn.disabled = true;
        landBtn.title = blocked;
        colBtn.title = blocked;
        box.appendChild(el('div', 'r2-starmap-text', '登陆：' + blocked));
      } else {
        const there = (model.currentId === poi.systemId && !model.jump && model.shipReady);
        if (!there) box.appendChild(el('div', 'r2-starmap-muted', '舰船需位于 ' + systemName(model, poi.systemId) + ' 才能登陆；未满足时世界层会拒绝并显示原因。'));
      }
      box.appendChild(actions);
    } else if (poi.kind === 'shrine') {
      box.appendChild(el('div', 'r2-starmap-text', '神龛/数据库遗迹：需进入该星系，在 2D 中靠近后拾取数据库核心。'));
    } else {
      box.appendChild(el('div', 'r2-starmap-text', '信号目标：进入该星系后，在 2D 中靠近探索。'));
    }
    return box;
  }

  // ---------- 图例 ----------
  function buildLegend(wrap) {
    const legend = el('div', 'r2-starmap-legend');
    const items = [
      { img: 'map/system.png', label: '星系' },
      { img: 'map/home.png', label: '母星系' },
      { img: 'map/shrine.png', label: '神龛/遗迹' },
      { img: 'map/ship.png', label: '己方舰船' },
      { img: 'map/lane.png', label: '航道' },
    ];
    for (const it of items) {
      const item = el('span', 'r2-starmap-legend-item');
      item.appendChild(art(it.img, '', 'r2-starmap-legend-art'));
      item.appendChild(el('span', '', it.label));
      legend.appendChild(item);
    }
    wrap.appendChild(legend);
  }

  // ---------- 视口：拖拽 / 滚轮缩放 ----------
  function applyView(st) {
    if (!st.worldEl) return;
    st.worldEl.style.transform = 'translate(' + st.view.panX + 'px,' + st.view.panY + 'px) scale(' + st.view.zoom + ')';
  }

  function zoomBy(st, factor) {
    if (!st || !st.alive) return;
    st.view.zoom = clamp(st.view.zoom * factor, 0.5, 3);
    applyView(st);
  }

  function bindViewport(st, vp) {
    vp.addEventListener('wheel', function (ev) {
      if (!st.alive || !st.worldEl) return;
      ev.preventDefault();
      const delta = isNum(ev.deltaY) ? ev.deltaY : 0;
      const factor = clamp(Math.exp(-delta * 0.0015), 0.5, 2);
      const next = clamp(st.view.zoom * factor, 0.5, 3);
      const rect = vp.getBoundingClientRect();
      const cx = ev.clientX - rect.left;
      const cy = ev.clientY - rect.top;
      const worldX = (cx - st.view.panX) / st.view.zoom;
      const worldY = (cy - st.view.panY) / st.view.zoom;
      st.view.zoom = next;
      st.view.panX = cx - worldX * next;
      st.view.panY = cy - worldY * next;
      applyView(st);
    }, { passive: false });

    vp.addEventListener('pointerdown', function (ev) {
      if (!st.alive || !st.worldEl) return;
      if (ev.button !== undefined && ev.button !== 0) return;
      if (typeof st.dragCleanup === 'function') {
        try { st.dragCleanup(); } catch (err) { /* 忽略 */ }
        st.dragCleanup = null;
      }
      const start = {
        id: ev.pointerId,
        x: ev.clientX,
        y: ev.clientY,
        panX: st.view.panX,
        panY: st.view.panY,
        moved: false,
      };
      st.drag = start;
      const onMove = function (ev2) {
        if (!st.alive || st.drag !== start) return;
        if (ev2.pointerId !== undefined && ev2.pointerId !== start.id) return;
        const dx = ev2.clientX - start.x;
        const dy = ev2.clientY - start.y;
        if (!start.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
        start.moved = true;
        st.view.panX = start.panX + dx;
        st.view.panY = start.panY + dy;
        vp.classList.add('dragging');
        applyView(st);
      };
      const onUp = function (ev2) {
        if (ev2.pointerId !== undefined && ev2.pointerId !== start.id) return;
        if (start.moved) {
          st.suppressClick = true;
          setTimeout(function () { st.suppressClick = false; }, 0);
        }
        if (st.drag === start) st.drag = null;
        vp.classList.remove('dragging');
        cleanup();
      };
      const cleanup = function () {
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        }
        st.dragCleanup = null;
      };
      st.dragCleanup = cleanup;
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      }
    });

    vp.addEventListener('click', function (ev) {
      if (!st.alive || st.suppressClick) return;
      if (ev.target !== vp && ev.target !== st.worldEl) return;
      if (!st.sel.systemId && !st.sel.poiId) return;
      st.sel.systemId = null;
      st.sel.poiId = null;
      refresh(st, true);
    });
  }

  // ---------- 操作 ----------
  function finishAction(st, name, res, opts) {
    if (!st || !st.alive) return;
    const options = opts || {};
    const isObj = !!res && typeof res === 'object';
    const failed = res === false || (isObj && (res.ok === false || res.error));
    if (failed) {
      const reason = isObj ? (res.reason || res.error) : '';
      setMessage(st, '失败：' + describeReason(reason, isObj ? res : null, st.model), true);
    } else {
      let msg = isObj ? (res.message || res.msg || '') : '';
      if (!msg && typeof options.success === 'function') {
        try { msg = options.success(res) || ''; } catch (err) { msg = ''; }
      }
      if (!msg) msg = options.defaultMsg || (name + ' 完成。');
      setMessage(st, msg, false);
    }
    refresh(st, true);
  }

  function invokeAction(st, name, args, opts) {
    const options = opts || {};
    const w = world();
    let fn = w && w[name];
    if (typeof fn !== 'function' && options.fallback && w && typeof w[options.fallback] === 'function') {
      fn = w[options.fallback];
    }
    if (typeof fn !== 'function') {
      setMessage(st, '接口不可用：' + name + '（世界模块尚未提供）。', true);
      refresh(st, true);
      return;
    }
    let res;
    try {
      res = fn.apply(w, args || []);
    } catch (err) {
      console.error('[R2.starmap] ' + name + ' 调用失败', err);
      setMessage(st, '操作失败：' + String(err && err.message ? err.message : err), true);
      refresh(st, true);
      return;
    }
    if (res && typeof res.then === 'function') {
      setMessage(st, '处理中……', false);
      res.then(function (value) {
        finishAction(st, name, value, options);
      }).catch(function (err) {
        if (!st.alive) return;
        setMessage(st, '操作失败：' + String(err && err.message ? err.message : err), true);
        refresh(st, true);
      });
      return;
    }
    finishAction(st, name, res, options);
  }

  function doScan(st) {
    if (!st || !st.alive) return;
    invokeAction(st, 'playerScan', [], {
      defaultMsg: '扫描完成：没有新的发现。',
      success: function (res) {
        const newPois = res && Array.isArray(res.newPois) ? res.newPois : [];
        if (!newPois.length) return '扫描完成：没有新的发现。';
        const names = [];
        for (const poiId of newPois) {
          let name = '';
          const raw = safeCall('poi', [poiId], null);
          if (raw && typeof raw === 'object' && raw.name) name = String(raw.name);
          if (!name && st.model) {
            for (const p of st.model.pois) {
              if (p.id === poiId && p.name) { name = p.name; break; }
            }
          }
          if (name) names.push(name);
        }
        return '扫描完成：新发现 ' + newPois.length + ' 个目标' + (names.length ? '（' + names.join('、') + '）' : '') + '。';
      },
    });
  }

  /**
   * 燃料加注：mode 为数字表示加注量（1 块 = 1 燃料）；'fill' 表示补到燃料上限。
   * 兼容 R2.world.playerRefuel(n) 与 R2.world.refuel(n)（单参数即玩家）。每次点击只调用一次，不重复扣费。
   */
  function doRefuel(st, mode) {
    if (!st || !st.alive) return;
    const model = st.model;
    if (!model || model.state !== 'game') {
      setMessage(st, '无法加注：尚未开始对局。', true);
      refresh(st, true);
      return;
    }
    if (!model.ship || model.ship.destroyed || !model.shipReady) {
      setMessage(st, '无法加注：没有现役舰船。', true);
      refresh(st, true);
      return;
    }
    let amount = 1;
    if (mode === 'fill') {
      const fuel = model.ship.fuel;
      const cap = model.ship.fuelCap;
      if (fuel === null || cap === null) {
        setMessage(st, '无法补满：燃料数据不可用，请改用「加注 1 块」。', true);
        refresh(st, true);
        return;
      }
      const need = Math.ceil(cap - fuel);
      if (need <= 0) {
        setMessage(st, '无法补满：燃料已满（' + fmtNum(fuel) + ' / ' + fmtNum(cap) + '）。', true);
        refresh(st, true);
        return;
      }
      if (model.energyBlocks !== null && model.energyBlocks < need) {
        setMessage(st, '无法补满：需要 ' + fmtNum(need) + ' 个能量块，库存只有 ' + fmtNum(model.energyBlocks) + '。可改用「加注 1 块」。', true);
        refresh(st, true);
        return;
      }
      amount = need;
    }
    invokeAction(st, 'playerRefuel', [amount], {
      fallback: 'refuel',
      defaultMsg: '加注完成。',
      success: function (res) {
        const added = res && res.added !== undefined ? numOrNull(res.added) : null;
        const fuel = res && res.fuel !== undefined ? numOrNull(res.fuel) : null;
        const cap = model.ship && model.ship.fuelCap !== null ? model.ship.fuelCap : null;
        let msg = added !== null ? '已加注 ' + fmtNum(added) + ' 点燃料' : '加注完成';
        if (fuel !== null) msg += '，当前燃料 ' + fmtNum(fuel) + ' / ' + fmtNum(cap);
        return msg + '。';
      },
    });
  }

  function doJump(st, targetId) {
    if (!st || !st.alive) return;
    const model = st.model;
    if (!model || model.state !== 'game') return;
    if (!model.shipReady) {
      setMessage(st, '无法跃迁：' + (model.ship && model.ship.destroyed ? '舰船已毁，重建后才能出航。' : '没有现役舰船。'), true);
      refresh(st, true);
      return;
    }
    if (model.jump) {
      setMessage(st, '无法跃迁：舰船正在跃迁途中。', true);
      refresh(st, true);
      return;
    }
    const lane = findLane(model, model.currentId, targetId);
    if (!lane) {
      setMessage(st, '无法跃迁：没有已发现的直接航道。', true);
      refresh(st, true);
      return;
    }
    invokeAction(st, 'playerJump', [targetId], {
      defaultMsg: '跃迁开始。',
      success: function (res) {
        const from = res && res.from ? systemName(model, String(res.from)) : systemName(model, model.currentId);
        const to = res && res.to ? systemName(model, String(res.to)) : systemName(model, targetId);
        const bits = ['跃迁开始：' + from + ' → ' + to];
        if (res && res.fuelCost !== undefined) bits.push('消耗燃料 ' + fmtNum(numOrNull(res.fuelCost)));
        if (res && res.days !== undefined) bits.push('耗时 ' + fmtNum(numOrNull(res.days)) + ' 天');
        if (res && res.arriveDay !== undefined) bits.push('第 ' + fmtNum(numOrNull(res.arriveDay)) + ' 天抵达');
        return bits.join('，') + '。';
      },
    });
  }

  function doEnter(st) {
    if (!st || !st.alive) return;
    const model = st.model;
    if (!model || model.state !== 'game') return;
    if (model.jump) {
      setMessage(st, '无法进入：舰船正在跃迁途中，抵达后才能进入星系。', true);
      refresh(st, true);
      return;
    }
    if (!model.shipReady) {
      setMessage(st, '无法进入：没有现役舰船。', true);
      refresh(st, true);
      return;
    }
    const w = world();
    if (!w || typeof w.playerEnterSystem !== 'function') {
      setMessage(st, '接口不可用：playerEnterSystem（世界模块尚未提供）。', true);
      refresh(st, true);
      return;
    }
    const systemId = model.currentId || null;
    let res;
    try {
      res = w.playerEnterSystem(systemId === null ? undefined : systemId);
    } catch (err) {
      console.error('[R2.starmap] playerEnterSystem 调用失败', err);
      setMessage(st, '进入失败：' + String(err && err.message ? err.message : err), true);
      refresh(st, true);
      return;
    }
    if (res && typeof res.then === 'function') {
      setMessage(st, '正在进入星系……', false);
      res.then(function (value) {
        afterEnter(st, systemId, value);
      }).catch(function (err) {
        if (!st.alive) return;
        setMessage(st, '进入失败：' + String(err && err.message ? err.message : err), true);
        refresh(st, true);
      });
      return;
    }
    afterEnter(st, systemId, res);
  }

  function afterEnter(st, systemId, res) {
    if (!st || !st.alive) return;
    const isObj = !!res && typeof res === 'object';
    const failed = res === false || (isObj && (res.ok === false || res.error));
    if (failed) {
      const reason = isObj ? (res.reason || res.error) : '';
      setMessage(st, '进入失败：' + describeReason(reason, isObj ? res : null, st.model), true);
      refresh(st, true);
      return;
    }
    if (spaceScreenReady()) {
      // 外壳的 show 会先调用本屏 leave() 清理定时器与事件。
      R2.ui.show('space', { systemId: systemId || undefined });
      return;
    }
    setMessage(st, '已进入星系；2D 探索界面尚未接入。', false);
    refresh(st, true);
  }

  function doLand(st, poi, mode) {
    if (!st || !st.alive || !poi) return;
    const model = st.model;
    if (!model || model.state !== 'game') return;
    if (poi.kind !== 'planet') {
      setMessage(st, '失败：该目标无法登陆。', true);
      refresh(st, true);
      return;
    }
    if (poi.planetType === 'gas') {
      setMessage(st, '失败：气态行星无法登陆。', true);
      refresh(st, true);
      return;
    }
    if (poi.colonyOwner && poi.colonyOwner !== model.playerId) {
      setMessage(st, '失败：该行星已被 ' + leaderName(model, poi.colonyOwner) + ' 占据。', true);
      refresh(st, true);
      return;
    }
    if (poi.colonyOwner === model.playerId) {
      setMessage(st, '该行星已建立前哨。', false);
      refresh(st, true);
      return;
    }
    const name = mode === 'colonize' ? 'playerColonize' : 'playerLand';
    invokeAction(st, name, [poi.id], {
      fallback: 'playerLand',
      defaultMsg: mode === 'colonize' ? '殖民完成：已建立本地前哨。' : '登陆完成：已建立本地前哨。',
      success: function (res) {
        const cname = res && res.colony && res.colony.name ? String(res.colony.name) : '';
        return (mode === 'colonize' ? '殖民完成：已建立本地前哨' : '登陆完成：已建立本地前哨') + (cname ? '「' + cname + '」' : '') + '。';
      },
    });
  }

  // ---------- 注册 ----------
  R2.ui.register('starmap', {
    label: '星图',
    order: 15,
    render: render,
    leave: leave,
  });

  // 调试/其他 UI 可调用：重新读取并刷新；按 systemId/poiId 选中。
  R2.starmapUI = {
    refresh: function () { if (active) refresh(active, true); },
    select: function (systemId, poiId) {
      if (!active) return;
      active.sel.systemId = systemId ? String(systemId) : null;
      active.sel.poiId = poiId ? String(poiId) : null;
      refresh(active, true);
    },
  };
})();
