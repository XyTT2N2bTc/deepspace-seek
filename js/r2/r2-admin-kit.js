// @ts-check
// [模块职责] R2 管理界面公共工具（r2-admin-kit）：纯 DOM 布局/文案/图标路径/事件节流/进度条/返回导航。
//   不画面板与图标：框体、槽位、按钮、进度条全部用 r2.css 的类与 assets/r2 手绘素材。
// [公开接口]
//   R2.ui.admin.el / clear / div / span / button / header / statusBar / notice
//   R2.ui.admin.setPaper(root)（bg/paper.png，缺图回退 bg/base.png 并切浅色文字）
//   R2.ui.admin.watch(events, handler, ms)（dss 事件节流；返回 stop）
//   R2.ui.admin.itemAsset / itemName / moduleAsset / hullAsset / buildingAsset / techNodeAsset / iconSlot
//   R2.ui.admin.reasonText / extraReasons / stopText
//   R2.ui.admin.progressBar / pct / fmtNum
//   R2.ui.admin.back / backTarget / go(screen, arg)
//   R2.ui.admin.tech() / world()（运行时安全取模块）
// [依赖] js/r2/r2-shell.js（R2.ui.img/button/show/screens）；R1 的 dss.on/off；R2.tech/R2.world 运行时探测。
// [设计约定] 文字用中文；颜色只做缺纸时的明暗回退；不生成任何图形素材。
(function () {
  'use strict';
  const root = globalThis;
  const R2 = (root.R2 = root.R2 || {});
  R2.ui = R2.ui || {};
  const A = (R2.ui.admin = R2.ui.admin || {});

  // ———————————————————————————— 模块探测 ————————————————————————————
  /** 运行时取科技模块（可能尚未加载）。 */
  A.tech = function () {
    return (root.R2 && root.R2.tech) || null;
  };
  /** 运行时取世界模块（可能尚未加载）。 */
  A.world = function () {
    return (root.R2 && root.R2.world) || null;
  };

  // ———————————————————————————— DOM 构造 ————————————————————————————
  /** 清空一个元素的所有子节点。 */
  A.clear = function (el) {
    if (!el) return el;
    while (el.firstChild) el.removeChild(el.firstChild);
    return el;
  };

  /**
   * 创建元素。opts: { cls, text, title, attrs, onClick, disabled, dataset }；children 可为一个节点、字符串或数组。
   * @param {string} tag
   * @param {any} [opts]
   * @param {any} [children]
   * @returns {HTMLElement}
   */
  A.el = function (tag, opts, children) {
    const node = document.createElement(tag);
    if (opts) {
      if (opts.cls) node.className = opts.cls;
      if (opts.text !== undefined && opts.text !== null) node.textContent = String(opts.text);
      if (opts.title) node.title = String(opts.title);
      if (opts.attrs) {
        for (const k of Object.keys(opts.attrs)) {
          if (opts.attrs[k] !== undefined && opts.attrs[k] !== null) node.setAttribute(k, String(opts.attrs[k]));
        }
      }
      if (opts.dataset) {
        for (const k of Object.keys(opts.dataset)) node.dataset[k] = String(opts.dataset[k]);
      }
      if (opts.onClick) node.addEventListener('click', opts.onClick);
      if (opts.disabled) node.disabled = true;
    }
    const add = function (c) {
      if (c === undefined || c === null || c === false) return;
      if (Array.isArray(c)) {
        for (const x of c) add(x);
      } else if (typeof c === 'string' || typeof c === 'number') {
        node.appendChild(document.createTextNode(String(c)));
      } else {
        node.appendChild(c);
      }
    };
    add(children);
    return node;
  };

  /** 创建 div。 */
  A.div = function (cls, children, extra) {
    const o = extra || {};
    if (cls && !o.cls) o.cls = cls;
    return A.el('div', o, children);
  };

  /** 创建 span。 */
  A.span = function (cls, text, extra) {
    const o = extra || {};
    if (cls && !o.cls) o.cls = cls;
    if (text !== undefined && o.text === undefined) o.text = text;
    return A.el('span', o);
  };

  /** 带提示的纯文字按钮（用 r2-btn 手绘按钮框）。 */
  A.button = function (label, onClick, opts) {
    const o = opts || {};
    const btn = R2.ui.button(label, onClick, o.cls || '');
    if (o.disabled) btn.disabled = true;
    if (o.title) btn.title = o.title;
    if (o.dataset) {
      for (const k of Object.keys(o.dataset)) btn.dataset[k] = String(o.dataset[k]);
    }
    if (o.attrs) {
      for (const k of Object.keys(o.attrs)) btn.setAttribute(k, String(o.attrs[k]));
    }
    return btn;
  };

  // ———————————————————————————— 背景与可读性回退 ————————————————————————————
  /**
   * 设置叠层纸背景：优先 bg/paper.png；缺图时改用 bg/base.png 并给页面切浅色文字；两张都缺仍保持文字可读。
   * @param {HTMLElement} rootEl 屏幕根节点（r2-screen）
   */
  A.setPaper = function (rootEl) {
    if (!rootEl) return rootEl;
    try {
      R2.ui.setBg(rootEl, 'bg/paper.png');
    } catch (err) {
      // 骨架未就绪时不影响后续布局
    }
    if (typeof Image === 'undefined') return rootEl;
    const probe = new Image();
    probe.onerror = function () {
      rootEl.classList.add('r2-admin-dark');
      try {
        R2.ui.setBg(rootEl, 'bg/base.png');
      } catch (err) { /* 忽略 */ }
      const probe2 = new Image();
      probe2.onerror = function () {
        rootEl.style.backgroundImage = 'none';
      };
      probe2.src = R2.asset('bg/base.png');
    };
    probe.src = R2.asset('bg/paper.png');
    return rootEl;
  };

  // ———————————————————————————— 图标与名称 ————————————————————————————
  const ITEM_ASSETS = {
    metal: 'items/metal.png',
    ore: 'items/ore.png',
    rare_ore: 'items/rare_ore.png',
    rare_metal: 'items/rare_metal.png',
    energy_block: 'items/energy_block.png',
    structure: 'items/structure.png',
    electronics: 'items/electronics.png',
    research_data_1: 'items/research_data.png',
    research_data_2: 'items/research_data.png',
    research_data_3: 'items/research_data.png',
    research_data_4: 'items/research_data.png',
    research_data_5: 'items/research_data.png',
    cargo_drone: 'items/cargo_drone.png',
    work_drone: 'items/work_drone.png',
    power: 'items/power.png',
    compute: 'items/compute.png',
    hive_core: 'items/hive_core.png',
    hive_matrix: 'items/hive_matrix.png',
    hive_singularity: 'items/hive_singularity.png',
    precision_component: 'items/precision_component.png',
    quantum_processor: 'items/quantum_processor.png',
    adaptive_shield_core: 'items/adaptive_shield_core.png',
    db_core: 'space/db_core.png',
  };

  const ITEM_NAMES = {
    metal: '金属',
    ore: '矿石',
    rare_ore: '稀有矿石',
    rare_metal: '稀有金属',
    energy_block: '能量块',
    structure: '结构件',
    electronics: '电子件',
    research_data_1: '研究数据 I',
    research_data_2: '研究数据 II',
    research_data_3: '研究数据 III',
    research_data_4: '研究数据 IV',
    research_data_5: '研究数据 V',
    cargo_drone: '货运无人机',
    work_drone: '工程无人机',
    hive_core: '蜂群核心',
    hive_matrix: '蜂巢矩阵',
    hive_singularity: '蜂群奇点',
    precision_component: '精密元件',
    quantum_processor: '量子处理器',
    adaptive_shield_core: '自适应护盾核心',
    db_core: '数据库核心',
    hull_t2_explorer: '探索艇',
    hull_t3_cn: '蜂群护卫舰',
    hull_t3_us: '模块护卫舰',
    hull_t4_cn: '蜂群巡洋舰',
    hull_t4_us: '精英巡洋舰',
    hull_t5_cn: '蜂群旗舰',
    hull_t5_us: '精英旗舰',
  };

  const BUILDING_NAMES = {
    solar_panel: '太阳能板',
    power_tower: '电力塔',
    asteroid_catcher: '小行星捕获器',
    metal_smelter: '金属冶炼炉',
    drone_factory: '无人机工厂',
    basic_compute_array: '基础计算阵列',
    basic_scan_array: '基础扫描阵列',
    assembler: '装配厂',
    research_station: '研究站',
    warehouse: '仓库',
    shipyard: '船坞',
    basic_turret: '基础自动炮塔',
    barrier_tower: '基础屏障塔',
    comm_station: '通讯站',
    database_terminal: '数据库修复终端',
    rock_miner: '采矿机',
    refinery: '精炼炉',
    battery_bank: '电池组',
    power_packer: '能量打包机',
    power_unpacker: '能量解包机',
    laser_station: '激光发射站',
    wormhole_core: '虫洞核心',
  };
  const ROMAN_LEVELS = { 2: 'II', 3: 'III', 4: 'IV', 5: 'V' };

  const MODULE_ASSETS = {
    module_engine_basic: 'modules/engine.png',
    module_engine_advanced: 'modules/engine.png',
    module_survey_pod: 'modules/survey.png',
    module_cargo_bay: 'modules/cargo.png',
    module_fuel_tank: 'modules/fuel.png',
    module_auto_cannon_basic: 'buildings/basic_turret.png',
    module_pulse_cannon: 'modules/pulse.png',
    module_swarm_drone_bay: 'modules/drone_bay.png',
    module_point_defense_pulse: 'modules/point_defense.png',
    module_railgun_precision: 'modules/railgun.png',
    module_point_defense_laser: 'modules/point_defense.png',
    module_shield_deflector: 'modules/shield.png',
    module_pulse_cannon_heavy: 'modules/pulse.png',
    module_drone_bay_hive: 'modules/drone_bay.png',
    module_shield_swarm: 'modules/shield.png',
    module_high_energy_cannon: 'modules/pulse.png',
    module_composite_shield: 'modules/shield.png',
    module_heavy_swarm_cannon: 'modules/drone_bay.png',
    module_ultimate_swarm_bay: 'modules/drone_bay.png',
    module_swarm_heavy_shield: 'modules/shield.png',
    module_railgun_ultimate: 'modules/railgun.png',
    module_quantum_shield: 'modules/shield.png',
  };

  /** 船体图片路径（ships/<hullId>.png）。 */
  A.hullAsset = function (hullId) {
    if (typeof hullId !== 'string' || hullId === '') return '';
    return /^hull_/.test(hullId) ? 'ships/' + hullId + '.png' : '';
  };

  /** 建筑图片路径；升级类型（research_station_2 / assembler_2 / basic_turret_2 等）回落到基础建筑图。 */
  A.buildingAsset = function (type) {
    if (typeof type !== 'string' || type === '') return '';
    const base = type.replace(/(?:_(?:ii|iii|iv|v|[2-5]))$/i, '');
    return 'buildings/' + base + '.png';
  };

  /** 模块族图标路径；未知模块返回空串（界面就不显示图标）。 */
  A.moduleAsset = function (moduleIdOrDef) {
    const id = typeof moduleIdOrDef === 'string' ? moduleIdOrDef : (moduleIdOrDef && moduleIdOrDef.id) || '';
    if (id && MODULE_ASSETS[id]) return MODULE_ASSETS[id];
    let m = (moduleIdOrDef && typeof moduleIdOrDef === 'object') ? moduleIdOrDef : null;
    const T = A.tech();
    if (!m && T && typeof T.getModule === 'function') {
      try { m = T.getModule(id); } catch (err) { m = null; }
    }
    if (m) {
      if (m.slot === 'engine') return 'modules/engine.png';
      if (m.slot === 'defense') return 'modules/shield.png';
      if (m.pd) return 'modules/point_defense.png';
      if (m.slot === 'weapon') {
        if (/railgun/i.test(id)) return 'modules/railgun.png';
        if (m.attackType === 'kinetic') return 'modules/drone_bay.png';
        return 'modules/pulse.png';
      }
      if (m.slot === 'function') {
        if (m.scanBonus) return 'modules/survey.png';
        if (m.cargoBonus) return 'modules/cargo.png';
        if (m.fuelBonus) return 'modules/fuel.png';
        return 'modules/drone_bay.png';
      }
    }
    return '';
  };

  /** 物品/船体/模块的图标路径；未知返回空串。 */
  A.itemAsset = function (itemId) {
    if (typeof itemId !== 'string' || itemId === '') return '';
    if (ITEM_ASSETS[itemId]) return ITEM_ASSETS[itemId];
    if (/^research_data_[1-5]$/.test(itemId)) return 'items/research_data.png';
    if (/^hull_/.test(itemId)) return A.hullAsset(itemId);
    if (/^module_/.test(itemId)) return A.moduleAsset(itemId);
    return '';
  };

  /** 物品/船体/模块/节点的中文名；未知返回 ID 或“未知物品”。 */
  A.itemName = function (itemId) {
    if (typeof itemId !== 'string' || itemId === '') return '未知物品';
    if (ITEM_NAMES[itemId]) return ITEM_NAMES[itemId];
    const lvl = /^([a-z_]+?)_(ii|iii|iv|v|[2-5])$/i.exec(itemId);
    if (lvl && BUILDING_NAMES[lvl[1]]) {
      const suffix = lvl[2].toLowerCase();
      const n = ({ ii: 2, iii: 3, iv: 4, v: 5 })[suffix] || Number(suffix);
      return BUILDING_NAMES[lvl[1]] + (ROMAN_LEVELS[n] ? ' ' + ROMAN_LEVELS[n] : '');
    }
    if (BUILDING_NAMES[itemId]) return BUILDING_NAMES[itemId];
    const T = A.tech();
    if (T) {
      try {
        if (/^hull_/.test(itemId) && typeof T.getHull === 'function') {
          const h = T.getHull(itemId);
          if (h && h.name) return h.name;
        }
        if (/^module_/.test(itemId) && typeof T.getModule === 'function') {
          const m = T.getModule(itemId);
          if (m && m.name) return m.name;
        }
        if (typeof T.getNode === 'function') {
          const n = T.getNode(itemId);
          if (n && n.name) return n.name;
        }
      } catch (err) { /* 忽略，走兜底 */ }
    }
    try {
      if (typeof dss !== 'undefined' && dss.item && typeof dss.item.get === 'function') {
        const def = dss.item.get(itemId);
        if (def && def.name) return def.name;
      }
      if (typeof dss !== 'undefined' && dss.build && typeof dss.build.field === 'function' && dss.build.known && dss.build.known(itemId)) {
        const nm = dss.build.field(itemId, 'name');
        if (nm) return nm;
      }
    } catch (err) { /* 忽略 */ }
    return itemId;
  };

  /** 文化/分支显示名：shared/east/west/cn/us。 */
  A.cultureName = function (v) {
    if (v === 'shared') return '共享';
    if (v === 'cn' || v === 'east') return '东陆';
    if (v === 'us' || v === 'west') return '西环';
    return v ? String(v) : '';
  };

  /** 科技节点图标：专长/最终用领袖头像，否则复用船体/模块/建筑/物品图；没有则空串。 */
  A.techNodeAsset = function (node) {
    if (!node || typeof node !== 'object') return '';
    if (node.leaderId) return 'leaders/' + node.leaderId + '.png';
    const u = node.unlocks || {};
    if (Array.isArray(u.hulls) && u.hulls.length) return A.hullAsset(u.hulls[0]);
    if (Array.isArray(u.modules) && u.modules.length) return A.moduleAsset(u.modules[0]);
    if (Array.isArray(u.buildings) && u.buildings.length) return A.buildingAsset(u.buildings[0]);
    if (Array.isArray(u.recipes) && u.recipes.length) return A.itemAsset(u.recipes[0]);
    return '';
  };

  /**
   * 图标槽：r2-slot 框 + 手绘图片（缺图自动隐藏图片）。无图标映射返回 null，不生成图形。
   * @param {string} asset 相对 assets/r2 的路径
   * @param {string} [label] alt/标题
   * @param {string} [cls]
   */
  A.iconSlot = function (asset, label, cls) {
    if (!asset) return null;
    const slot = A.el('span', { cls: 'r2-slot' + (cls ? ' ' + cls : ''), title: label || '' });
    const img = R2.ui.img(asset, label || '', 'r2-admin-icon');
    slot.appendChild(img);
    return slot;
  };

  // ———————————————————————————— 文案 ————————————————————————————
  /** 通用失败原因 → 中文。各屏幕可用 extraReasons 补自己的词。 */
  const REASONS = {
    unknown_node: '未知科技节点',
    already_unlocked: '已经掌握',
    busy: '已有其他研究进行中',
    wrong_culture: '该节点属于另一科技分支',
    wrong_leader: '该节点是其他领袖的专长',
    missing_prereq: '前置科技尚未掌握',
    missing_building: '缺少必需的前置建筑',
    missing_data: '研究数据不足',
    missing_power: '电力不足',
    researching: '正在研究该节点',
    no_research: '当前没有进行中的研究',
    no_room: '仓储空间不足',
    unknown_culture: '未知科技文化',
    unknown_leader: '未知领袖',
    invalid_level: '等级无效',
    locked: '尚未解锁',
    unknown_hull: '未知船体',
    hull_locked: '船体尚未解锁',
    unknown_module: '未知模块',
    module_not_ship: '该模块不能装上舰船',
    module_locked: '模块尚未解锁',
    bad_module_slot: '模块槽位不匹配',
    too_many_modules: '模块数量超出槽位',
    missing_modules: '槽位尚未填满',
    no_shipyard: '没有可用的船坞',
    not_ready: '尚未建成',
    not_working: '处于停工状态',
    no_source: '没有可用的虫洞核心',
    source_not_core: '来源不是虫洞核心',
    missing_items: '缺少所需物品',
    freight: '虫洞运费不足',
    wormhole_unavailable: '虫洞系统不可用',
    tasks_unavailable: '任务系统不可用',
    task_failed: '任务创建失败',
    no_assembly: '当前没有组装任务',
    anchor: '船坞被拆除',
    cancel: '已取消',
    no_drone: '货运无人机不足',
    no_work_drone: '工程无人机不足',
    compute: '算力不足',
    // 世界层
    not_started: '对局尚未开始',
    self: '不能对自己执行该操作',
    no_comm_station: '需要至少一座通讯站',
    not_met: '尚未见过该领袖',
    bad_leader: '未知领袖',
    bad_relation: '当前关系不允许该操作',
    proposal_exists: '已有待处理的提案',
    proposal_pending: '已有待处理的提案',
    no_proposal: '提案不存在或已过期',
    bad_proposal: '提案不存在或已过期',
    rejected: '对方拒绝了提议',
    refused: '对方拒绝了提议',
    declined: '对方拒绝了提议',
    accepted: '对方接受了提议',
    cooldown: '操作过于频繁，请稍后再试',
    no_terminal: '尚未拥有数据库修复终端',
    terminal_exists: '已经拥有数据库修复终端',
    terminal_limit: '每名领袖最多一座数据库修复终端',
    terminal_max: '每名领袖最多一座数据库修复终端',
    no_colony: '没有可用的己方核心殖民地',
    bad_colony: '殖民地无效',
    not_owner: '该殖民地不属于你',
    bad_item: '该物品不可交易',
    forbidden_item: '该物品禁止交易',
    bad_qty: '数量无效',
    insufficient_energy: '能量块不足',
    insufficient_items: '物品不足',
    insufficient_resources: '资源不足',
    project_locked: '项目尚未解锁',
    project_already: '项目已经启动',
    already_started: '已经启动',
    game_over: '对局已经结束',
    eliminated: '已经淘汰',
    not_enough_cores: '数据库核心不足',
    no_cores: '没有数据库核心',
    not_stored: '数据库核心未存入终端',
    bad_project: '项目无效',
    victory: '对局已分出胜负',
    target_no_comm_station: '对方没有通讯站',
    at_war: '当前处于战争状态',
    not_at_war: '当前没有处于战争状态',
    not_allied: '当前没有结盟',
    not_found: '提案不存在',
    resolved: '提案已经处理',
    not_recipient: '该提案不是发给你的',
    proposer_gone: '提案方已经不存在',
    not_neutral: '当前不是中立关系',
    proposer_no_comm_station: '对方没有通讯站',
    not_tradable: '该物品不可交易',
    bad_quantity: '数量无效',
    bad_side: '交易方向无效',
    no_space: '没有可用的建造空间',
    no_core: '没有可用的虫洞核心',
    r1_error: 'R1 建造接口出错',
    build_failed: '建造失败',
    no_owner: '该殖民地没有归属',
    already_done: '已经完成',
    already_active: '已经进行中',
    already_stored: '已经存入终端',
    not_carried: '数据库核心不在你的舰船上',
    terminal_not_ready: '修复终端尚未建成',
    not_at_terminal: '舰船不在修复终端所在的星系',
    no_poi: '目标地点不存在',
    no_ship: '没有可用的舰船',
    not_here: '舰船当前不在此处',
    cargo_full: '货舱已满',
    jumping: '舰船正在跃迁',
    not_pickable: '该数据库核心现在无法拾取',
    not_detected: '尚未发现该遗迹',
    tech_locked: '科技尚未解锁',
    missing_materials: '缺少材料',
    missing_staff: '缺少无人机',
  };

  // ———————————————————————————— 通讯站检查 ————————————————————————————
  /**
   * 通讯站入口检查：世界层计数（含它自己识别的 R1 建筑）+ 直接扫描 R1 已建成的 comm_station。
   * 返回 { ok, world, r1, playerId, total }；世界模块未加载时 world=0。
   */
  A.commStations = function () {
    const W = A.world();
    let worldCount = 0;
    let r1Count = 0;
    let playerId = null;
    try {
      if (W && typeof W.playerLeader === 'function') playerId = W.playerLeader();
    } catch (err) { playerId = null; }
    try {
      if (W && playerId) {
        if (typeof W.commStations === 'function') worldCount = Number(W.commStations(playerId)) || 0;
        else if (typeof W.hasCommStation === 'function' && W.hasCommStation(playerId)) worldCount = 1;
      }
    } catch (err) { worldCount = 0; }
    try {
      if (typeof dss !== 'undefined' && dss.build && typeof dss.build.list === 'function' && typeof dss.build.isBuilt === 'function') {
        const rows = dss.build.list({ type: 'comm_station' });
        for (const row of rows) {
          if (!dss.build.isBuilt({ block: row.block, x: row.x, y: row.y })) continue;
          // 有世界层殖民地记录时只算玩家自己的殖民地；没有记录（纯 R1 测试）时按玩家的建筑计入
          let owned = true;
          try {
            if (W && typeof W.colonyOfBlock === 'function') {
              const col = W.colonyOfBlock(row.block);
              if (col && col.owner && playerId && col.owner !== playerId) owned = false;
            }
          } catch (err) { /* 忽略，按玩家建筑计 */ }
          if (owned) r1Count += 1;
        }
      }
    } catch (err) { r1Count = 0; }
    // 世界层的计数通常已经把 R1 已建成的通讯站算进去；这里用 max 避免同一座被重复计数，供界面显示用。
    return { ok: worldCount > 0 || r1Count > 0, world: worldCount, r1: r1Count, playerId: playerId, total: Math.max(worldCount, r1Count) };
  };

  /** 允许屏幕追加/覆盖原因文案。 */
  A.extraReasons = function (map) {
    if (map && typeof map === 'object') {
      for (const k of Object.keys(map)) {
        if (typeof map[k] === 'string') REASONS[k] = map[k];
      }
    }
  };

  /** 失败原因码 → 中文；未知原因原样显示（不吞掉信息）。附加信息可传字符串或对象。 */
  A.reasonText = function (reason, extra) {
    let text = REASONS[reason] || String(reason === undefined || reason === null ? '未知原因' : reason);
    let detail = '';
    if (extra && typeof extra === 'object') {
      // 科技节点的数据不足、缺建筑等附注由调用方用 describeReason 拼接
      if (extra.need !== undefined && extra.have !== undefined) {
        detail = '（需要 ' + extra.need + '，现有 ' + extra.have + '）';
      }
    } else if (extra !== undefined && extra !== null && extra !== '') {
      detail = '（' + String(extra) + '）';
    }
    return text + detail;
  };

  /** 停工原因键 → 文字（R1 的 stop 对象）。 */
  A.stopText = function (stop) {
    if (!stop || typeof stop !== 'object') return '';
    const keys = Object.keys(stop).filter(function (k) { return stop[k]; });
    if (keys.length === 0) return '';
    const names = {
      build: '施工中',
      power: '电力不足',
      items: '缺少原料',
      input: '缺少原料',
      output: '产物堆放已满',
      full: '容器已满',
      drone: '无人机不足',
      cargo: '货运无人机不足',
      work: '工程无人机不足',
      compute: '算力不足',
      tech: '科技未解锁',
      no_recipe: '没有配方',
      blocked: '被阻挡',
      upgrade: '升级中',
    };
    return keys.map(function (k) { return names[k] || k; }).join('、');
  };

  // ———————————————————————————— 进度条 ————————————————————————————
  /** 0..1 → 百分比文字。 */
  A.pct = function (v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '0%';
    return Math.round(Math.max(0, Math.min(1, n)) * 100) + '%';
  };

  /** 数字格式：整数原样；其余向上/向下取 1 位小数。 */
  A.fmtNum = function (v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '0';
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  };

  /**
   * 进度条（r2-bar/r2-bar-fill 手绘条）。返回 { el, fill, set(0..1) }。
   * @param {number} [value]
   */
  A.progressBar = function (value) {
    const fill = A.el('div', { cls: 'r2-bar-fill' });
    const bar = A.el('div', { cls: 'r2-bar', attrs: { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 } }, fill);
    const set = function (v) {
      const n = Math.max(0, Math.min(1, Number(v) || 0));
      fill.style.width = (n * 100).toFixed(2) + '%';
      bar.setAttribute('aria-valuenow', String(Math.round(n * 100)));
    };
    set(value || 0);
    return { el: bar, fill: fill, set: set };
  };

  // ———————————————————————————— 事件节流 ————————————————————————————
  /**
   * 订阅 dss 事件并节流触发（默认 200ms）。返回 stop()，leave() 里必须调用。
   * 事件名不存在时 dss.on 仍可挂（R1 允许任意事件名）。
   * @param {string[]} events
   * @param {(ev: {event: string, payload: any}) => void} handler
   * @param {number} [ms]
   */
  A.watch = function (events, handler, ms) {
    const list = Array.isArray(events) ? events : [events];
    const delay = Math.max(0, Number(ms) || 0);
    const bound = [];
    let timer = null;
    let last = null;
    let stopped = false;
    const fire = function () {
      timer = null;
      if (stopped) return;
      const ev = last;
      try {
        handler(ev);
      } catch (err) {
        console.error('[R2.ui.admin] 刷新处理出错：' + (ev && ev.event), err);
      }
    };
    const schedule = function (name) {
      return function (payload) {
        last = { event: name, payload: payload };
        if (timer !== null) return;
        timer = setTimeout(fire, delay);
      };
    };
    if (typeof dss !== 'undefined' && dss && typeof dss.on === 'function') {
      for (const name of list) {
        const fn = schedule(name);
        try {
          dss.on(name, fn);
          bound.push({ name: name, fn: fn });
        } catch (err) {
          console.warn('[R2.ui.admin] 监听事件失败：' + name, err);
        }
      }
    }
    return function stop() {
      stopped = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      for (const b of bound) {
        try {
          if (typeof dss !== 'undefined' && dss && typeof dss.off === 'function') dss.off(b.name, b.fn);
        } catch (err) { /* 忽略 */ }
      }
      bound.length = 0;
    };
  };

  // ———————————————————————————— 导航 ————————————————————————————
  /** 返回目标：母港 > 领袖选择 > 其他已登记屏幕（排除管理屏幕集合）；都没有返回 null。 */
  A.backTarget = function () {
    const screens = (R2.ui && R2.ui.screens) || {};
    if (screens.base) return { id: 'base', label: '返回母港' };
    if (screens.leader) return { id: 'leader', label: '返回领袖选择' };
    const admin = ['tech', 'shipyard', 'diplomacy', 'market', 'terminal'];
    for (const id of (R2.ui && R2.ui.order) || []) {
      if (screens[id] && admin.indexOf(id) < 0) return { id: id, label: '返回' + ((screens[id] && screens[id].label) || id) };
    }
    return null;
  };

  /** 执行返回；没有目标返回 false。 */
  A.back = function () {
    const t = A.backTarget();
    if (!t) return false;
    return R2.ui.show(t.id);
  };

  /** 跳转到另一个屏幕（未登记返回 false）。 */
  A.go = function (id, arg) {
    const screens = (R2.ui && R2.ui.screens) || {};
    if (!screens[id]) return false;
    return R2.ui.show(id, arg);
  };

  // ———————————————————————————— 页头/提示区 ————————————————————————————
  /**
   * 页头：标题、副标题、工具按钮（刷新/返回等）。返回 { el, titleEl, subEl, tools }。
   * @param {string} title
   * @param {string} [subtitle]
   * @param {Array<{label:string,onClick:Function,disabled?:boolean,title?:string}>} [actions]
   */
  A.header = function (title, subtitle, actions) {
    const titleEl = A.el('h1', { cls: 'r2-admin-title', text: title });
    const subEl = A.el('div', { cls: 'r2-admin-sub', text: subtitle || '' });
    const tools = A.el('div', { cls: 'r2-admin-tools' });
    for (const a of actions || []) {
      const btn = A.button(a.label, a.onClick, { disabled: !!a.disabled, title: a.title });
      tools.appendChild(btn);
    }
    const head = A.el('header', { cls: 'r2-admin-head' }, [
      A.el('div', { cls: 'r2-admin-heading' }, [titleEl, subEl]),
      tools,
    ]);
    return { el: head, titleEl: titleEl, subEl: subEl, tools: tools };
  };

  /** 提示行（角色 status）；返回 { el, set(text, kind) }。kind: '' | 'ok' | 'err'。 */
  A.statusBar = function () {
    const el = A.el('div', { cls: 'r2-admin-status', attrs: { role: 'status', 'aria-live': 'polite' } });
    const set = function (text, kind) {
      el.textContent = text ? String(text) : '';
      el.className = 'r2-admin-status' + (kind === 'ok' ? ' r2-admin-ok' : kind === 'err' ? ' r2-admin-err' : '');
    };
    return { el: el, set: set };
  };

  /**
   * 整屏说明/拒绝页（模块未就绪、通讯站不足等）。返回 { root, msg }。
   * opts: { title, subtitle, lines:[string], actions:[{label,onClick,disabled,title}], msg? }
   */
  A.notice = function (rootEl, opts) {
    const o = opts || {};
    A.clear(rootEl);
    A.setPaper(rootEl);
    const wrap = A.el('div', { cls: 'r2-admin' });
    const actions = (o.actions || []).slice();
    const head = A.header(o.title || '深空求索', o.subtitle || '', actions);
    const lines = (o.lines || []).map(function (t) {
      return A.el('div', { cls: 'r2-admin-line', text: t });
    });
    const panel = A.el('div', { cls: 'r2-panel r2-admin-notice-panel' }, lines);
    const msg = A.statusBar();
    if (o.msg) msg.set(o.msg, o.msgKind || '');
    wrap.appendChild(head.el);
    wrap.appendChild(A.el('div', { cls: 'r2-admin-body r2-admin-body-center' }, panel));
    wrap.appendChild(msg.el);
    rootEl.appendChild(wrap);
    return { root: wrap, msg: msg, head: head };
  };
})();
