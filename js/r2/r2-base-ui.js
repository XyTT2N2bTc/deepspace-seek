// @ts-check
// [模块职责] R2 母港/殖民地全屏界面（r2-base-ui）：地图（地板/地块/建筑/幽灵/选中环）、资源与算力 HUD、建造面板、
//   选中建筑面板、殖民地（虫洞核心）切换，并在时间推进、建筑变化时刷新。只做 DOM 布局、定位、缩放与透明度。
// [公开接口] R2.ui.register('base', { label:'母港', order:10, render(root, arg), leave() })
//   R2.ui.baseUi = { version, reasonText, droneHintText, recipeAvailable, itemName, floorTile, buildingImage, formatNumber, formatItems }
//   render 的 arg 可为区块 ID 或 { block }，用来指定初始显示的殖民地；不带时用上次/母港/第一个已开核心。
// [依赖（全部运行时存在性读取，缺失时降级）]
//   R2.ui：register / asset / img / setBg；R2.world：playerLeader / leaderInfo（领袖显示）；
//   R2.tech：isBuildingUnlocked / isRecipeUnlocked（船体/模块配方门禁）/ maxResearchDataLevel / isResearchDataLevelUnlocked；
//   R2.base：inventory / powerStatus / computeStatus / jobStatus / isAuto / setAuto / autoEnabled / listBuildable /
//            recipeOf / recipesFor / selectedRecipeKey / selectRecipe / researchLevel / setResearchDataLevel /
//            prereqMet / missingPrereq / isUpgradeUnlocked / coreOf（有则优先，缺则回到 R1）。
//   R1 dss：place / grid / floor / layer / build / wormhole / item / recipe / job / task / drone / compute / time / tag。
// [美术] 只用 assets/r2/ 的手绘 PNG：bg/base.png、tiles/*.png、buildings/*.png、items/*.png、ui/select_ring.png、leaders/*.png；
//   所有框体/按钮/标签/进度条/物品槽仍用 r2.css 的 9-slice 类。缺图时图片隐藏或只显示文字，绝不用 CSS/Canvas 画出替代图形。
// [本模块不修改任何 R1 / 旧测试 / index.html 文件；脚本行与样式表由 lead 负责接入 index.html，本文件在首次渲染时也会补一个样式表 link。]
(function () {
  'use strict';
  const R2 = globalThis.R2 = globalThis.R2 || {};
  R2.ui = R2.ui || {};
  if (typeof R2.ui.register !== 'function') {
    console.warn('[R2.baseUi] R2.ui.register 不存在，跳过母港界面（先加载 r2-shell.js）');
    return;
  }
  const dss = globalThis.dss || {};

  // ———————————————————————————— 静态显示表与纯函数 ————————————————————————————

  const CAT_LABELS = {
    production: '生产',
    processing: '加工',
    logistics: '物流',
    compute: '算力',
    decor: '装饰',
    research: '科研',
    transport: '交通',
  };
  const HUD_ALWAYS_ITEMS = ['metal', 'ore', 'rare_ore', 'rare_metal', 'energy_block', 'structure', 'electronics', 'research_data_1', 'cargo_drone', 'work_drone'];
  const ITEM_LABELS = {
    metal: '金属',
    ore: '矿石',
    rare_ore: '稀有矿',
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
  };
  const FLOOR_TILES = {
    station_deck: 'tiles/station_deck.png',
    station_vacuum: 'tiles/station_vacuum.png',
    ore_vein: 'tiles/ore_vein.png',
    rare_ore_vein: 'tiles/rare_ore_vein.png',
    plain: 'tiles/planet_surface.png',
    planet_surface: 'tiles/planet_surface.png',
    damaged_hull: 'tiles/damaged_hull.png',
  };
  const LEADER_FALLBACK = {
    deepseek: { name: 'DeepSeek', culture: 'cn', cultureName: '东陆共同体' },
    qwen: { name: 'Qwen', culture: 'cn', cultureName: '东陆共同体' },
    kimi: { name: 'Kimi', culture: 'cn', cultureName: '东陆共同体' },
    glm: { name: 'GLM', culture: 'cn', cultureName: '东陆共同体' },
    gpt: { name: 'GPT', culture: 'us', cultureName: '西环联合会' },
    claude: { name: 'Claude', culture: 'us', cultureName: '西环联合会' },
    gemini: { name: 'Gemini', culture: 'us', cultureName: '西环联合会' },
    grok: { name: 'Grok', culture: 'us', cultureName: '西环联合会' },
  };
  const REASONS = {
    template: '该类型是模板，不能建造',
    core_exists: '本区块已有虫洞核心',
    not_available: '区块尚未揭示，不能放核心',
    not_open: '区块尚未开放',
    blocked: '位置被占用、越界或没有地板',
    tags: '地块条件不符',
    no_source: '没有可出材料的虫洞核心',
    source_not_core: '材料来源不是虫洞核心',
    missing_items: '核心库存材料不足',
    freight: '能量块不足，付不起虫洞运费',
    no_work_drone: '空闲工程无人机不足',
    no_drone: '空闲货运无人机不足',
    compute: '算力不足',
    no_building: '没有建筑',
    not_ready: '建筑尚未建成',
    busy: '正在作业中',
    no_room: '核心仓库放不下',
    overflow: '核心仓库放不下返还物',
    no_recipe: '没有可用配方',
    not_working: '建筑已停工',
    no_yield: '没有可产出地块',
    no_upgrade: '该建筑不能升级',
    no_wear: '该建筑不磨损，不需要维护',
    already: '已有相同任务',
    no_remove: '该建筑不可拆除',
    no_movable: '该建筑不能移动',
    protected: '区块受保护，不能整块拆除',
    bad_target: '目标虫洞核心不合法',
    confirm: '需要确认',
    not_open_block: '区块未开放',
    no_core: '本区块没有虫洞核心',
    no_yield_expected: '没有可产出地块',
    wrong_culture: '文化不符',
    missing_prereq: '缺少前置条件',
    missing_building: '缺少前置建筑',
    missing_data: '研究数据不足',
    missing_power: '电力不足',
    locked: '尚未解锁',
    invalid_level: '等级不合法',
    prereq: '缺少前置建筑',
    hidden: '该建筑不在当前建造菜单中',
    unknown_type: '未知建筑类型',
    not_for_building: '该配方不是这座建筑可用的',
    unknown_recipe: '配方不存在',
    not_research_data: '该配方不是研究数据配方',
    auto_off: '该建筑的自动循环已关闭',
    tech_locked: '科技尚未解锁',
    level_not_supported: '当前建筑等级不支持该研究数据等级',
  };
  const STOP_LABELS = {
    build: '建造中',
    wear: '磨损停工',
    power: '缺电停工',
    manual: '手动停工',
    no_power: '缺电停工',
    compute: '算力不足',
  };
  const TASK_LABELS = {
    build: '建造',
    scan: '扫描',
    maintain: '维护',
    upgrade: '升级/修复',
  };
  const LEVEL_ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
  const TILE_CACHE = new Map(); // 资源路径 → true（有图）/ false（没有图）；未登记表示还没探测
  const FLOOR_DATA_CACHE = new Map();
  let preferredBlock = null;
  let stylesheetChecked = false;
  const warned = Object.create(null);

  function warnOnce(key, ...args) {
    if (warned[key]) return;
    warned[key] = true;
    console.warn('[R2.baseUi]', ...args);
  }

  function isFn(v) {
    return typeof v === 'function';
  }

  function finite(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function formatNumber(n) {
    const num = finite(n) ? Math.trunc(n) : 0;
    return String(num).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function itemName(id) {
    if (Object.prototype.hasOwnProperty.call(ITEM_LABELS, id)) return ITEM_LABELS[id];
    try {
      if (dss.item && isFn(dss.item.get)) {
        const def = dss.item.get(id);
        if (def && def.name) return String(def.name);
      }
    } catch (err) {
      warnOnce('itemName', '读取物品名失败：' + id, err);
    }
    return String(id);
  }

  function itemIconPath(id) {
    const key = /^research_data_\d+$/.test(String(id)) ? 'research_data' : String(id);
    return 'items/' + key + '.png';
  }

  function formatItems(obj) {
    if (!obj || typeof obj !== 'object') return '无';
    const keys = Object.keys(obj).filter(function (k) { return finite(obj[k]) && obj[k] > 0; });
    if (keys.length === 0) return '无';
    return keys.map(function (k) { return itemName(k) + ' ×' + obj[k]; }).join('、');
  }

  function floorTile(id) {
    if (Object.prototype.hasOwnProperty.call(FLOOR_TILES, id)) return FLOOR_TILES[id];
    try {
      if (dss.floor && isFn(dss.floor.get)) {
        const def = dss.floor.get(id);
        if (def && typeof def.sprite === 'string' && def.sprite !== '' && def.sprite !== 'placeholder') {
          const s = def.sprite;
          if (/\.png$/i.test(s)) return s.indexOf('/') >= 0 ? s : 'tiles/' + s;
          return 'tiles/' + s + '.png';
        }
      }
    } catch (err) {
      warnOnce('floorTile', '读取地板贴图失败：' + id, err);
    }
    return 'tiles/' + id + '.png';
  }

  function buildingImage(type) {
    if (type === 'damaged_segment' || String(type).indexOf('damaged_segment_') === 0) return 'tiles/damaged_hull.png';
    return 'buildings/' + type + '.png';
  }

  function buildingName(type) {
    try {
      if (dss.build && isFn(dss.build.field)) {
        const n = dss.build.field(type, 'name');
        if (typeof n === 'string' && n !== '') return n;
      }
    } catch (err) {
      warnOnce('buildingName', '读取建筑名失败：' + type, err);
    }
    return String(type);
  }

  function tagName(id) {
    try {
      if (dss.tag && isFn(dss.tag.get)) {
        const def = dss.tag.get(id);
        if (def && def.name) return String(def.name);
      }
    } catch (err) {
      /* 标签只是提示文本，读取失败就用 ID */
    }
    return String(id);
  }

  function reasonText(res) {
    if (!res || typeof res !== 'object') return '未知原因';
    const reason = res.reason === undefined ? '' : String(res.reason);
    let text = Object.prototype.hasOwnProperty.call(REASONS, reason) ? REASONS[reason] : (reason || '未知原因');
    if (reason === 'tags') {
      const missing = Array.isArray(res.missing) ? res.missing : [];
      const forbidden = Array.isArray(res.forbidden) ? res.forbidden : [];
      if (missing.length > 0) text += '（缺少：' + missing.map(tagName).join('、') + '）';
      if (forbidden.length > 0) text += '（禁止：' + forbidden.map(tagName).join('、') + '）';
    }
    if (reason === 'overflow' && res.overflow) text += '（放不下：' + formatItems(res.overflow) + '）';
    if (reason === 'no_room' && res.overflow) text += '（放不下：' + formatItems(res.overflow) + '）';
    if (reason === 'prereq' && Array.isArray(res.prereq) && res.prereq.length > 0) text += '（缺少：' + res.prereq.map(buildingName).join('、') + '）';
    return text;
  }

  /** 无人机不足时的补充提示：计数由调用方按当前区块无人机舰队给出（可为空）。 */
  function droneHintText(reason, fleet) {
    if (reason !== 'no_drone' && reason !== 'no_work_drone') return '';
    let counts = '';
    if (fleet && finite(fleet.free) && finite(fleet.total)) counts = '（可用 ' + fleet.free + '/总 ' + fleet.total + '）';
    return counts + '→ 可关闭自动循环或造无人机工厂';
  }

  function cultureName(c) {
    const s = String(c === undefined || c === null ? '' : c);
    const k = s.toLowerCase();
    if (k === 'cn' || k === 'east' || s === '东陆' || s === '东陆共同体') return '东陆共同体';
    if (k === 'us' || k === 'west' || s === '西环' || s === '西环联合会') return '西环联合会';
    return s;
  }

  function callMaybe(obj, name, args, key) {
    if (!obj || !isFn(obj[name])) return undefined;
    try {
      return obj[name].apply(obj, args || []);
    } catch (err) {
      warnOnce(key || ('call:' + name), '调用 ' + name + ' 失败', err);
      return undefined;
    }
  }

  /**
   * 配方是否真正可用：R2.base 的 unlocked 标记 + R2.tech 的配方解锁查询。
   * tech 对船体/模块配方（make_<物品 ID>）有额外门禁，而 base 的船体/模块配方本身不带 unlock 字段；
   * 只查 base 会把未解锁的船体/模块配方当成可用，所以这里必须再问 tech。
   */
  function recipeAvailable(info) {
    if (!info || typeof info !== 'object') return false;
    if (info.unlocked === false) return false;
    if (R2.tech && isFn(R2.tech.isRecipeUnlocked)) {
      const v = callMaybe(R2.tech, 'isRecipeUnlocked', [info.key], 'tech:isRecipeUnlocked');
      if (typeof v === 'boolean') return v;
    }
    return true;
  }

  // ———————————————————————————— 运行时数据适配（R2.world / R2.base / R2.tech → R1 降级） ————————————————————————————

  function normLeaderId(value) {
    if (value && typeof value === 'object') {
      return String(value.id || value.leaderId || value.key || value.leader || '');
    }
    return typeof value === 'string' ? value : '';
  }

  function leaderDisplayInfo(id) {
    const info = { id: id, name: '', culture: '', cultureName: '' };
    if (Object.prototype.hasOwnProperty.call(LEADER_FALLBACK, id)) {
      info.name = LEADER_FALLBACK[id].name;
      info.culture = LEADER_FALLBACK[id].culture;
      info.cultureName = LEADER_FALLBACK[id].cultureName;
    }
    const w = R2.world;
    if (w) {
      let raw = null;
      if (isFn(w.leaderInfo)) raw = callMaybe(w, 'leaderInfo', [id], 'world:leaderInfo');
      if (!raw && Array.isArray(w.leaders)) {
        raw = w.leaders.find(function (x) { return x && (x.id === id || x.leaderId === id); }) || null;
      }
      if (!raw && isFn(w.leaders)) {
        const list = callMaybe(w, 'leaders', [], 'world:leaders');
        if (Array.isArray(list)) raw = list.find(function (x) { return x && (x.id === id || x.leaderId === id); }) || null;
      }
      if (raw && typeof raw === 'object') {
        if (raw.name) info.name = String(raw.name);
        if (raw.culture) info.culture = String(raw.culture);
        if (raw.cultureName) info.cultureName = String(raw.cultureName);
        if (!info.name && raw.label) info.name = String(raw.label);
      }
    }
    if (!info.cultureName) info.cultureName = cultureName(info.culture);
    if (!info.name) info.name = id || '未选择领袖';
    return info;
  }

  function currentLeader() {
    const state = R2.state || {};
    let raw = state.leader;
    if (!raw) {
      const w = R2.world;
      if (w) {
        if (isFn(w.playerLeader)) raw = callMaybe(w, 'playerLeader', [], 'world:playerLeader');
        if (!raw && w.player) raw = w.player;
        if (!raw && isFn(w.currentLeader)) raw = callMaybe(w, 'currentLeader', [], 'world:currentLeader');
      }
    }
    const id = normLeaderId(raw);
    if (!id) return { id: '', name: '未选择领袖', culture: '', cultureName: '', raw: raw || null };
    const info = leaderDisplayInfo(id);
    if (raw && typeof raw === 'object') {
      if (raw.name) info.name = String(raw.name);
      if (raw.cultureName) info.cultureName = String(raw.cultureName);
      else if (raw.culture) info.cultureName = cultureName(raw.culture);
    }
    info.raw = raw;
    return info;
  }

  function normCompute(v) {
    if (!v || typeof v !== 'object') return null;
    function pick() {
      for (let i = 0; i < arguments.length; i += 1) {
        const k = arguments[i];
        if (finite(v[k])) return v[k];
      }
      return null;
    }
    const capacity = pick('capacity', 'cap', 'total', 'max');
    const available = pick('available', 'free', 'left');
    let tokens = pick('tokens', 'remaining');
    if (capacity === null && available === null && tokens === null) return null;
    const cap = capacity === null ? 0 : capacity;
    const base = pick('base', 'baseLoad', 'baseCost', 'load');
    const avail = available === null ? Math.max(0, cap - (base === null ? 0 : base)) : available;
    if (tokens === null) tokens = avail;
    return {
      capacity: cap,
      base: base === null ? 0 : base,
      available: avail,
      tokens: tokens,
      spent: pick('spent', 'used', 'spentThisMonth') === null ? 0 : pick('spent', 'used', 'spentThisMonth'),
      planned: pick('planned', 'reserved') === null ? 0 : pick('planned', 'reserved'),
      source: 'R2.base',
    };
  }

  function readCompute() {
    const B = R2.base;
    if (B) {
      const names = ['computeStatus', 'computeInfo', 'getCompute', 'computeState', 'computeSummary'];
      for (let i = 0; i < names.length; i += 1) {
        const v = callMaybe(B, names[i], [], 'base:' + names[i]);
        const norm = normCompute(v);
        if (norm) return norm;
      }
    }
    if (dss.compute && isFn(dss.compute.capacity)) {
      try {
        return {
          capacity: dss.compute.capacity(),
          base: dss.compute.base(),
          available: dss.compute.available(),
          tokens: dss.compute.tokens(),
          spent: dss.compute.spent(),
          planned: dss.compute.planned(),
          source: 'dss.compute',
        };
      } catch (err) {
        warnOnce('compute', 'dss.compute 读取失败', err);
      }
    }
    return null;
  }

  function normPower(v) {
    if (!v || typeof v !== 'object') return null;
    function pick() {
      for (let i = 0; i < arguments.length; i += 1) {
        const k = arguments[i];
        if (finite(v[k])) return v[k];
      }
      return null;
    }
    const gen = pick('gen', 'generated', 'generation', 'powerGen', 'produce', 'production', 'output');
    const use = pick('demand', 'use', 'used', 'usage', 'consumption', 'consume', 'load', 'powerUse', 'powerLoad', 'draw');
    const stored = pick('stored', 'store', 'batteryStored', 'battery', 'charge');
    const cap = pick('batteryCap', 'powerCap', 'cap', 'capacity', 'storage');
    if (gen === null && use === null && stored === null && cap === null) return null;
    const shortage = v.shortage === true || v.short === true || v.powered === false || (finite(v.unpowered) && v.unpowered > 0);
    return {
      gen: gen === null ? 0 : gen,
      use: use === null ? 0 : use,
      stored: stored,
      cap: cap,
      shortage: shortage,
      settled: true,
      source: 'R2.base',
      raw: v,
    };
  }

  function readPower(block) {
    if (!block) return null;
    const B = R2.base;
    if (B) {
      if (isFn(B.powerStatus)) {
        const v = callMaybe(B, 'powerStatus', [block], 'base:powerStatus');
        const norm = normPower(v);
        if (norm) return norm;
      }
      // 兼容早期的字段名；同样走存在性检查
      const names = ['powerInfo', 'powerOf', 'getPower', 'powerState', 'powerSummary', 'power'];
      for (let i = 0; i < names.length; i += 1) {
        const fn = B[names[i]];
        let v;
        if (isFn(fn)) v = callMaybe(B, names[i], [block], 'base:' + names[i]);
        else v = fn;
        const norm = normPower(v);
        if (norm) return norm;
      }
    }
    let gen = 0;
    let cap = 0;
    let use = 0;
    try {
      const list = dss.build && isFn(dss.build.list) ? dss.build.list({ block: block }) : [];
      for (let i = 0; i < list.length; i += 1) {
        const e = list[i];
        if (!dss.build.known(e.type)) continue;
        if (!dss.build.isBuilt({ block: e.block, x: e.x, y: e.y })) continue;
        gen += Math.max(0, Number(dss.build.field(e.type, 'powerGen')) || 0);
        cap += Math.max(0, Number(dss.build.field(e.type, 'powerCap')) || 0);
        use += Math.max(0, Number(dss.build.field(e.type, 'powerUse')) || 0) || Math.max(0, Number(dss.build.field(e.type, 'powerLoad')) || 0);
      }
    } catch (err) {
      warnOnce('power', '读取 R1 电力字段失败', err);
    }
    return {
      gen: gen,
      use: use,
      stored: null,
      cap: cap,
      shortage: false,
      settled: false,
      source: 'R1',
    };
  }

  function powerText(power) {
    if (!power) return '电力：—';
    if (power.settled) {
      const parts = ['发电 ' + formatNumber(power.gen) + ' / 月', '耗电 ' + formatNumber(power.use)];
      if (power.stored !== null || power.cap !== null) {
        parts.push('储电 ' + (power.stored === null ? '—' : formatNumber(power.stored)) + '/' + (power.cap === null ? '—' : formatNumber(power.cap)));
      }
      if (power.shortage) parts.push('缺电');
      return '电力 ' + parts.join(' · ');
    }
    if (power.gen > 0 || power.cap > 0 || power.use > 0) {
      return '电力（R1 字段，未结算） 发电 ' + formatNumber(power.gen) + ' / 月 · 耗电 ' + formatNumber(power.use) + ' · 储电上限 ' + formatNumber(power.cap);
    }
    return '电力：—（R1 未结算）';
  }

  function contentsOf(value) {
    if (!value) return null;
    if (Array.isArray(value)) {
      const out = {};
      let any = false;
      for (let i = 0; i < value.length; i += 1) {
        const it = value[i];
        if (it && typeof it === 'object' && typeof it.id === 'string') {
          const n = finite(it.n) ? it.n : (finite(it.count) ? it.count : 0);
          if (n > 0) {
            out[it.id] = (Object.prototype.hasOwnProperty.call(out, it.id) ? out[it.id] : 0) + n;
            any = true;
          }
        }
      }
      return any ? out : (value.length === 0 ? {} : out);
    }
    if (typeof value !== 'object') return null;
    if (Array.isArray(value.items) && finite(value.slots)) {
      try {
        return dss.item.contents(value);
      } catch (err) {
        return null;
      }
    }
    if (value.items && typeof value.items === 'object' && !Array.isArray(value.items)) {
      const out = {};
      let any = false;
      const keys = Object.keys(value.items);
      for (let i = 0; i < keys.length; i += 1) {
        const n = value.items[keys[i]];
        if (finite(n)) {
          out[keys[i]] = n;
          any = true;
        }
      }
      if (any || keys.length === 0) return out;
    }
    const keys = Object.keys(value);
    let numeric = true;
    let hasNumber = false;
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (finite(value[k])) {
        hasNumber = true;
      } else if (k !== 'ok' && k !== 'shared' && k !== 'block' && k !== 'core' && k !== 'slots' && k !== 'source') {
        numeric = false;
        break;
      }
    }
    if (numeric && hasNumber) {
      const out = {};
      for (let i = 0; i < keys.length; i += 1) {
        if (finite(value[keys[i]])) out[keys[i]] = value[keys[i]];
      }
      return out;
    }
    const nested = ['stock', 'inventory', 'contents', 'result', 'data'];
    for (let i = 0; i < nested.length; i += 1) {
      if (value[nested[i]] !== undefined) {
        const r = contentsOf(value[nested[i]]);
        if (r) return r;
      }
    }
    return null;
  }

  function readStock(block) {
    if (!block) return { items: {}, shared: false, source: 'none', container: null };
    const B = R2.base;
    if (B) {
      const names = ['inventory', 'stock', 'inventoryOf', 'stockOf', 'getStock'];
      for (let i = 0; i < names.length; i += 1) {
        const v = callMaybe(B, names[i], [block], 'base:' + names[i]);
        const items = contentsOf(v);
        if (items) {
          return {
            items: items,
            shared: !!(v && (v.shared === true || v.global === true)),
            source: 'R2.base.' + names[i],
            container: v && Array.isArray(v.items) && finite(v.slots) ? v : null,
          };
        }
      }
    }
    const core = coreOf(block);
    if (core) {
      try {
        const box = dss.build.container(core);
        if (box) return { items: dss.item.contents(box), shared: false, source: 'core', container: box };
      } catch (err) {
        warnOnce('stock', '读取核心容器失败', err);
      }
    }
    return { items: {}, shared: false, source: 'none', container: null };
  }

  function coreOf(block) {
    if (!block) return null;
    if (R2.base && isFn(R2.base.coreOf)) {
      const v = callMaybe(R2.base, 'coreOf', [block], 'base:coreOf');
      if (v && typeof v.block === 'string') return v;
      if (v === null) {
        // R2.base 明确回答没有核心
        return null;
      }
    }
    try {
      if (dss.wormhole && isFn(dss.wormhole.coreOf)) {
        const v = dss.wormhole.coreOf(block);
        if (v) return v;
      }
    } catch (err) {
      warnOnce('coreOf', 'dss.wormhole.coreOf 失败', err);
    }
    try {
      const list = dss.build.list({ block: block });
      for (let i = 0; i < list.length; i += 1) {
        if (dss.build.field(list[i].type, 'core') === true) {
          return { block: list[i].block, x: list[i].x, y: list[i].y };
        }
      }
    } catch (err) {
      /* 没有核心 */
    }
    return null;
  }

  function colonyEntries() {
    const out = [];
    const seen = Object.create(null);
    let cores = [];
    try {
      if (dss.wormhole && isFn(dss.wormhole.cores)) {
        const list = dss.wormhole.cores();
        if (Array.isArray(list)) cores = list;
      }
    } catch (err) {
      warnOnce('cores', '枚举虫洞核心失败', err);
    }
    if (cores.length === 0) {
      try {
        cores = dss.build.list().filter(function (e) {
          try {
            return dss.build.field(e.type, 'core') === true;
          } catch (err) {
            return false;
          }
        }).map(function (e) { return { block: e.block, x: e.x, y: e.y }; });
      } catch (err) {
        /* 保持空 */
      }
    }
    for (let i = 0; i < cores.length; i += 1) {
      const c = cores[i];
      if (!c || typeof c.block !== 'string' || seen[c.block]) continue;
      let def = null;
      try {
        def = dss.place.get(c.block);
      } catch (err) {
        def = null;
      }
      if (!def || def.kind !== 'block') continue;
      let state = 'hidden';
      try {
        state = dss.place.state(c.block);
      } catch (err) {
        state = 'hidden';
      }
      // 隐藏区块不向玩家开放；没有核心的区块不会进入这里
      if (state === 'hidden') continue;
      let built = false;
      try {
        const g = dss.build.get(c);
        built = !!(g && g.obj && g.obj.stop && g.obj.stop.build !== true);
      } catch (err) {
        built = false;
      }
      seen[c.block] = true;
      out.push({
        block: c.block,
        x: c.x,
        y: c.y,
        name: def.name ? String(def.name) : c.block,
        state: state,
        built: built,
        enabled: state === 'open' && built,
        isHome: c.block === 'station_core',
      });
    }
    return out;
  }

  function autoStatus(addr) {
    const B = R2.base;
    if (!B) return { active: false, enabled: false, text: '自动循环：未接入（R1 手动开工）', status: null, single: null, globalOn: null };
    const st = isFn(B.jobStatus) ? callMaybe(B, 'jobStatus', [addr], 'base:jobStatus') : null;
    const globalOn = isFn(B.autoEnabled) ? callMaybe(B, 'autoEnabled', [], 'base:autoEnabled') : null;
    const single = isFn(B.isAuto) ? callMaybe(B, 'isAuto', [addr], 'base:isAuto') : null;
    let active = false;
    let text = '自动循环：已接入';
    if (globalOn === false) {
      text = '自动循环：全局已关闭';
    } else if (single === false) {
      text = '自动循环：本机已关闭';
    } else if (st && st.auto === true) {
      active = true;
      if (st.job && st.job.ready) text = '自动循环：运行中（产出待自动收货）';
      else if (st.job) text = '自动循环：运行中（生产中）';
      else if (st.stop && st.stop.length > 0) text = '自动循环：运行中（停工）';
      else text = '自动循环：运行中（等待条件）';
    } else if (single === true || (st && st.auto !== false)) {
      active = globalOn !== false && single !== false;
      text = active ? '自动循环：已启用' : text;
    }
    return {
      active: active,
      enabled: active,
      text: text,
      status: st,
      single: typeof single === 'boolean' ? single : null,
      globalOn: typeof globalOn === 'boolean' ? globalOn : null,
    };
  }

  // 建造列表：R2.base.listBuildable 优先（已含解锁/前置），再用 R2.tech.isBuildingUnlocked 兜底，最后是 R1 建筑。
  function buildGateType(type) {
    const T = R2.tech;
    if (T && isFn(T.isBuildingUnlocked)) {
      const v = callMaybe(T, 'isBuildingUnlocked', [type], 'tech:isBuildingUnlocked');
      if (typeof v === 'boolean') return v;
    }
    if (T && isFn(T.buildingUnlocked)) {
      const v = callMaybe(T, 'buildingUnlocked', [type], 'tech:buildingUnlocked');
      if (typeof v === 'boolean') return v;
    }
    return null;
  }

  function baseBuildableSet() {
    const B = R2.base;
    if (!B || !isFn(B.listBuildable)) return null;
    const list = callMaybe(B, 'listBuildable', [], 'base:listBuildable');
    if (!Array.isArray(list)) return null;
    const set = Object.create(null);
    for (let i = 0; i < list.length; i += 1) {
      const it = list[i];
      const id = typeof it === 'string' ? it : (it && typeof it.id === 'string' ? it.id : null);
      if (id) set[id] = true;
    }
    return set;
  }

  function floorData(block) {
    if (!block) return { tags: new Set(), counts: {}, size: null };
    const cached = FLOOR_DATA_CACHE.get(block);
    if (cached) return cached;
    const out = { tags: new Set(), counts: {}, size: null };
    try {
      const size = dss.grid.size(block);
      out.size = size;
      const ground = dss.place.ground(block);
      const rows = ground && ground.floor ? ground.floor : [];
      const blockTags = dss.place.tags(block);
      for (let y = 0; y < rows.length; y += 1) {
        const row = rows[y];
        if (!Array.isArray(row)) continue;
        for (let x = 0; x < row.length; x += 1) {
          const f = row[x];
          if (typeof f !== 'string') continue;
          out.counts[f] = (out.counts[f] || 0) + 1;
          let tags = blockTags;
          try {
            const fd = dss.floor.get(f);
            if (fd && Array.isArray(fd.tags)) tags = fd.tags;
          } catch (err) {
            /* 用区块标签 */
          }
          for (let i = 0; i < tags.length; i += 1) out.tags.add(tags[i]);
        }
      }
    } catch (err) {
      warnOnce('floorData:' + block, '读取区块地板失败：' + block, err);
    }
    FLOOR_DATA_CACHE.set(block, out);
    return out;
  }

  function clearFloorCache() {
    FLOOR_DATA_CACHE.clear();
  }

  function computeBuildable(block) {
    const out = [];
    if (!block) return out;
    let allIds = [];
    try {
      allIds = dss.build.ids();
    } catch (err) {
      warnOnce('ids', '读取建筑登记表失败', err);
      return out;
    }
    const fromBase = baseBuildableSet();
    const floorInfo = floorData(block);
    const upgradeTargets = Object.create(null);
    for (let i = 0; i < allIds.length; i += 1) {
      try {
        const to = dss.build.field(allIds[i], 'upgrade.to');
        if (typeof to === 'string' && to !== '') upgradeTargets[to] = true;
      } catch (err) {
        /* 忽略 */
      }
    }
    for (let i = 0; i < allIds.length; i += 1) {
      const id = allIds[i];
      if (id === 'building_template' || id === 'damaged_segment' || id.indexOf('damaged_segment_') === 0) continue;
      if (fromBase && !fromBase[id]) continue;
      if (upgradeTargets[id]) continue;
      const m = /^(.+)_(\d+)$/.exec(id);
      if (m && dss.build.known(m[1])) continue;
      try {
        if (dss.build.field(id, 'template') === true) continue;
        if (dss.build.field(id, 'core') === true) continue;
        if (dss.build.field(id, 'noRemove') === true) continue;
        const w = Number(dss.build.field(id, 'w')) || 0;
        const h = Number(dss.build.field(id, 'h')) || 0;
        if (w < 1 || h < 1) continue;
        if (floorInfo.size && (w > floorInfo.size.w || h > floorInfo.size.h)) continue;
        const gate = buildGateType(id);
        if (gate === false) continue;
        const requires = dss.build.field(id, 'requires');
        if (Array.isArray(requires) && requires.length > 0) {
          let okAll = true;
          for (let k = 0; k < requires.length; k += 1) {
            if (!floorInfo.tags.has(requires[k])) {
              okAll = false;
              break;
            }
          }
          if (!okAll) continue;
        }
        const requiresAny = dss.build.field(id, 'requiresAny');
        if (Array.isArray(requiresAny) && requiresAny.length > 0) {
          let okAny = false;
          for (let k = 0; k < requiresAny.length; k += 1) {
            if (floorInfo.tags.has(requiresAny[k])) {
              okAny = true;
              break;
            }
          }
          if (!okAny) continue;
        }
        out.push(id);
      } catch (err) {
        warnOnce('buildable:' + id, '检查建筑可建性失败：' + id, err);
      }
    }
    return out;
  }

  function ensureStylesheet() {
    if (stylesheetChecked || typeof document === 'undefined' || !document.head) return;
    stylesheetChecked = true;
    try {
      if (document.querySelector('link[data-r2-base-ui-css], link[href*="r2-base-ui.css"]')) return;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL('js/r2/r2-base-ui.css', document.baseURI).href;
      link.setAttribute('data-r2-base-ui-css', '');
      document.head.appendChild(link);
    } catch (err) {
      warnOnce('css', '补挂母港样式表失败（请确认 index.html 已链接 js/r2/r2-base-ui.css）', err);
    }
  }

  // 领袖选择屏在“世界模块未加载”时会停在原地；这里只负责在那种降级情况下把已选领袖带进母港，不伪造 R2.world。
  let leaderCompatBound = false;
  function bindLeaderCompat() {
    if (leaderCompatBound || typeof document === 'undefined' || !isFn(document.addEventListener)) return;
    leaderCompatBound = true;
    document.addEventListener('click', function (ev) {
      try {
        if (!R2.ui || R2.ui.current !== 'leader') return;
        const world = R2.world;
        if (world && isFn(world.start)) return;
        const t = ev.target;
        const btn = t && isFn(t.closest) ? t.closest('.r2-leader-controls button') : null;
        if (!btn || btn.dataset.value !== undefined) return;
        const card = document.querySelector('.r2-leader-card.selected');
        const id = card && card.dataset ? card.dataset.leader : null;
        if (!id || !R2.ui.screens || !R2.ui.screens.base) return;
        R2.state = R2.state || {};
        R2.state.leader = id;
        R2.ui.show('base');
      } catch (err) {
        warnOnce('leaderCompat', '领袖选择降级进入母港失败', err);
      }
    });
  }
  if (typeof dss !== 'undefined' && dss && isFn(dss.on)) {
    dss.on('boot', bindLeaderCompat);
  }

  // ———————————————————————————— 母港控制器 ————————————————————————————

  const CELL = 48;
  const CULL_LIMIT = 5000;

  function createController(root, arg) {
    ensureStylesheet();
    R2.ui.setBg(root, 'bg/base.png');

    const wrap = document.createElement('div');
    wrap.className = 'r2-base';
    root.appendChild(wrap);

    let active = true;
    let currentBlock = null;
    let selected = null;
    let removeConfirm = null;
    let placementType = null;
    let activeCategory = 'all';
    let showLockedRecipes = false;
    let hoverCell = null;
    let hoverKey = null;
    let ghostType = null;
    let mapState = null;
    let autoFit = true;
    let pointer = null;
    let refreshTimer = 0;
    let refreshHard = false;
    let flashTimer = 0;
    let tickTimer = 0;
    let tileRaf = 0;
    let removeTimer = 0;
    let lastLeaderSig = null;
    let lastTimeSig = null;
    let lastComputeSig = null;
    let lastResourcesSig = null;
    let lastMapTitleSig = null;
    let lastColonySig = null;
    let lastBuildSig = null;
    let lastInspSig = null;
    let lastBuildIds = [];
    const bindings = [];

    // —— DOM 骨架 ——
    const top = h('div', 'r2-base-top');
    const topRow = h('div', 'r2-base-toprow');
    const leaderEl = h('div', 'r2-base-leader r2-panel-small');
    const timeEl = h('div', 'r2-base-time r2-panel-small');
    const computeEl = h('div', 'r2-base-compute r2-panel-small');
    topRow.appendChild(leaderEl);
    topRow.appendChild(timeEl);
    topRow.appendChild(computeEl);
    const resEl = h('div', 'r2-base-res r2-panel-small');
    top.appendChild(topRow);
    top.appendChild(resEl);
    wrap.appendChild(top);

    const main = h('div', 'r2-base-main');
    const mapWrap = h('div', 'r2-base-mapwrap r2-panel');
    const mapHead = h('div', 'r2-base-maphead');
    const mapTitleEl = h('div', 'r2-base-maptitle', '殖民地');
    const coloniesEl = h('div', 'r2-base-colonies');
    const mapTools = h('div', 'r2-base-maptools');
    const zoomOutBtn = miniBtn('－', function () { zoomBy(1 / 1.2); });
    const zoomInBtn = miniBtn('＋', function () { zoomBy(1.2); });
    const centerBtn = miniBtn('居中', function () { resetView(); });
    const fitBtn = miniBtn('全图', function () { fitWholeView(); });
    zoomOutBtn.title = '缩小地图';
    zoomInBtn.title = '放大地图';
    centerBtn.title = '回到母港中心视角（30×20 可见）';
    fitBtn.title = '显示整张地图';
    mapTools.appendChild(zoomOutBtn);
    mapTools.appendChild(zoomInBtn);
    mapTools.appendChild(centerBtn);
    mapTools.appendChild(fitBtn);
    mapHead.appendChild(mapTitleEl);
    mapHead.appendChild(coloniesEl);
    mapHead.appendChild(mapTools);
    const viewport = h('div', 'r2-base-mapview');
    const statusRow = h('div', 'r2-base-mapstatus');
    const statusLeftEl = h('div', 'r2-base-status-left');
    const statusRightEl = h('div', 'r2-base-status-right', '左键 选择/放置 · 拖动 平移 · 滚轮 缩放 · 右键/Esc 取消');
    statusRow.appendChild(statusLeftEl);
    statusRow.appendChild(statusRightEl);
    mapWrap.appendChild(mapHead);
    mapWrap.appendChild(viewport);
    mapWrap.appendChild(statusRow);

    const side = h('div', 'r2-base-side');
    const inspectorEl = h('div', 'r2-base-inspector r2-panel');
    const inspHead = h('div', 'r2-base-insp-head');
    const inspTitleEl = h('div', 'r2-base-insp-title', '殖民地');
    const inspHeadBtns = h('div', 'r2-base-insp-headbtns');
    const inspBackBtn = miniBtn('返回', function () { deselect(); });
    inspBackBtn.title = '取消选中（Esc）';
    inspHeadBtns.appendChild(inspBackBtn);
    inspHead.appendChild(inspTitleEl);
    inspHead.appendChild(inspHeadBtns);
    const inspBodyEl = h('div', 'r2-base-insp-body');
    inspectorEl.appendChild(inspHead);
    inspectorEl.appendChild(inspBodyEl);
    side.appendChild(inspectorEl);
    main.appendChild(mapWrap);
    main.appendChild(side);
    wrap.appendChild(main);

    const buildEl = h('div', 'r2-base-build r2-panel');
    const buildHead = h('div', 'r2-base-buildhead');
    const buildTitleEl = h('div', 'r2-base-buildtitle', '建造');
    const catsEl = h('div', 'r2-base-cats');
    const buildHintEl = h('div', 'r2-base-buildhint', '选择建筑后在地图上点击空地放置 · Esc 取消');
    const cancelPlaceBtn = miniBtn('取消放置', function () { cancelPlacement(true); });
    cancelPlaceBtn.classList.add('r2-hidden');
    buildHead.appendChild(buildTitleEl);
    buildHead.appendChild(catsEl);
    buildHead.appendChild(buildHintEl);
    buildHead.appendChild(cancelPlaceBtn);
    const cardsEl = h('div', 'r2-base-cards');
    buildEl.appendChild(buildHead);
    buildEl.appendChild(cardsEl);
    wrap.appendChild(buildEl);

    const flashEl = h('div', 'r2-base-flash r2-panel-small r2-hidden');
    wrap.appendChild(flashEl);

    // —— 小工具 ——
    function h(tag, cls, text) {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }

    function miniBtn(label, onClick) {
      return R2.ui.button(label, onClick, 'r2-base-btn r2-base-mini');
    }

    function itemIcon(id, cls) {
      return R2.ui.img(itemIconPath(id), itemName(id), cls || 'r2-base-itemicon');
    }

    function itemChip(id, n, withSlot) {
      const chip = h('span', 'r2-base-item');
      chip.title = itemName(id) + ' ×' + n;
      if (withSlot) {
        const slot = h('span', 'r2-slot r2-base-chip-slot');
        slot.appendChild(itemIcon(id, 'r2-base-chipimg'));
        chip.appendChild(slot);
      } else {
        chip.appendChild(itemIcon(id));
      }
      chip.appendChild(h('span', 'r2-base-itemname', itemName(id)));
      chip.appendChild(h('b', 'r2-base-itemnum', '×' + n));
      return chip;
    }

    function itemsRow(obj, emptyText, withSlot) {
      const row = h('div', 'r2-base-items');
      const keys = obj && typeof obj === 'object' ? Object.keys(obj).filter(function (k) { return finite(obj[k]) && obj[k] > 0; }) : [];
      if (keys.length === 0) {
        row.appendChild(h('span', 'r2-base-muted', emptyText || '无'));
        return row;
      }
      for (let i = 0; i < keys.length; i += 1) row.appendChild(itemChip(keys[i], obj[keys[i]], withSlot));
      return row;
    }

    function progressBar(pct) {
      const bar = h('div', 'r2-bar');
      const fill = h('div', 'r2-bar-fill');
      const p = Math.max(0, Math.min(1, finite(pct) ? pct : 0));
      fill.style.width = (p * 100).toFixed(1) + '%';
      bar.appendChild(fill);
      return bar;
    }

    function line(k, v) {
      const row = h('div', 'r2-base-line');
      if (k) row.appendChild(h('span', 'r2-base-k', k));
      const val = h('span', 'r2-base-v');
      if (v && typeof v === 'object' && v.nodeType === 1) val.appendChild(v);
      else val.textContent = v === undefined || v === null ? '' : String(v);
      row.appendChild(val);
      return row;
    }

    function section(title) {
      const s = h('div', 'r2-base-sec');
      if (title) s.appendChild(h('div', 'r2-base-sec-title', title));
      return s;
    }

    function flash(msg, ms) {
      if (!active) return;
      flashEl.textContent = String(msg);
      flashEl.classList.remove('r2-hidden');
      if (flashTimer) clearTimeout(flashTimer);
      flashTimer = setTimeout(function () {
        flashTimer = 0;
        if (active) flashEl.classList.add('r2-hidden');
      }, finite(ms) ? ms : 5200);
    }

    // —— 数据小工具 ——
    function buildingGet(addr) {
      try {
        return dss.build.get(addr);
      } catch (err) {
        warnOnce('get', '读取建筑失败', err);
        return null;
      }
    }

    function taskList(block, at) {
      try {
        return dss.task.list(block, at ? { at: at } : undefined) || [];
      } catch (err) {
        return [];
      }
    }

    function droneFleet(block) {
      const out = { work: null, cargo: null };
      if (!block) return out;
      try {
        out.work = dss.drone.work(block);
        out.cargo = dss.drone.cargo(block);
      } catch (err) {
        warnOnce('drones', '读取无人机占用失败', err);
      }
      return out;
    }

    /** 拒绝原因文案：在纯文案上补充本区块空闲无人机计数与可行对策。 */
    function reasonTextWithFleet(res, block) {
      let text = reasonText(res);
      if (res && (res.reason === 'no_drone' || res.reason === 'no_work_drone')) {
        let fleet = null;
        try {
          if (block) fleet = res.reason === 'no_drone' ? dss.drone.cargo(block) : dss.drone.work(block);
        } catch (err) {
          fleet = null;
        }
        text += droneHintText(res.reason, fleet);
      }
      return text;
    }

    function recipeOf(addrOrType) {
      let recipe = null;
      const B = R2.base;
      if (B && isFn(B.recipeOf)) {
        const v = callMaybe(B, 'recipeOf', [addrOrType], 'base:recipeOf');
        if (v && typeof v === 'object') recipe = v;
      }
      if (!recipe && dss.recipe && isFn(dss.recipe.of)) {
        try {
          recipe = dss.recipe.of(typeof addrOrType === 'string' ? addrOrType : addrOrType.type);
        } catch (err) {
          recipe = null;
        }
      }
      return recipe && typeof recipe === 'object' ? recipe : null;
    }

    function recipeIn(recipe) {
      if (!recipe) return {};
      return recipe.in && typeof recipe.in === 'object' ? recipe.in : (recipe.inputs && typeof recipe.inputs === 'object' ? recipe.inputs : {});
    }

    function recipeOut(recipe) {
      if (!recipe) return {};
      return recipe.out && typeof recipe.out === 'object' ? recipe.out : (recipe.outputs && typeof recipe.outputs === 'object' ? recipe.outputs : {});
    }

    function recipeTitle(info) {
      if (!info || typeof info !== 'object') return '';
      if (typeof info.name === 'string' && info.name !== '') return info.name;
      const out = info.out && typeof info.out === 'object' ? info.out : {};
      const keys = Object.keys(out);
      if (keys.length === 1) return itemName(keys[0]) + ' ×' + out[keys[0]];
      return String(info.key || '');
    }

    function recipePeriodText(info) {
      if (!info) return '';
      if (info.mode === 'seconds') return (Number(info.seconds) || 0) + ' 秒';
      if (info.mode === 'timer') return (Number(info.days) || 0) + ' 天';
      return '月度';
    }

    function nodeDisplayName(id) {
      let name = String(id);
      try {
        if (R2.tech && isFn(R2.tech.getNode)) {
          const node = callMaybe(R2.tech, 'getNode', [id], 'tech:getNode');
          if (node && node.name) name = String(node.name);
        } else if (R2.tech && R2.tech.nodeDefs && R2.tech.nodeDefs[id] && R2.tech.nodeDefs[id].name) {
          name = String(R2.tech.nodeDefs[id].name);
        }
      } catch (err) {
        /* 用 ID */
      }
      return name;
    }

    function recipeLockText(info) {
      if (!info) return '未解锁';
      const ids = [];
      if (typeof info.unlock === 'string' && info.unlock) ids.push(info.unlock);
      if (Array.isArray(info.unlockAny)) {
        for (let i = 0; i < info.unlockAny.length; i += 1) {
          if (typeof info.unlockAny[i] === 'string' && info.unlockAny[i]) ids.push(info.unlockAny[i]);
        }
      }
      if (ids.length > 0) return '未解锁（需科技：' + ids.map(nodeDisplayName).join(' / ') + '）';
      return '未解锁（需在科技界面解锁对应科技）';
    }

    /**
     * 选中建筑的多配方菜单模型：R2.base.recipesFor 枚举 + R2.tech.isRecipeUnlocked 门禁；
     * 研究站不用普通多配方列表，而是显示 tech 控制的研究数据等级。
     */
    function recipeMenu(addr, type, hit) {
      const menu = {
        isResearchStation: false,
        items: [],
        selectedKey: '',
        unlockedCount: 0,
        lockedCount: 0,
        currentLevel: 0,
        maxLevel: 0,
        levels: [],
      };
      try {
        menu.isResearchStation = dss.build.field(type, 'researchStation') === true;
      } catch (err) {
        menu.isResearchStation = false;
      }
      if (menu.isResearchStation) {
        if (R2.base && isFn(R2.base.researchLevel)) {
          const lv = Number(callMaybe(R2.base, 'researchLevel', [], 'base:researchLevel'));
          menu.currentLevel = Number.isInteger(lv) && lv >= 1 && lv <= 5 ? lv : 1;
        } else {
          menu.currentLevel = 1;
        }
        menu.maxLevel = 5;
        if (R2.tech && isFn(R2.tech.maxResearchDataLevel)) {
          const mx = Number(callMaybe(R2.tech, 'maxResearchDataLevel', [], 'tech:maxResearchDataLevel'));
          if (Number.isInteger(mx) && mx >= 1 && mx <= 5) menu.maxLevel = mx;
        }
        for (let lvl = 1; lvl <= 5; lvl += 1) {
          let unlocked = lvl <= menu.maxLevel;
          if (R2.tech && isFn(R2.tech.isResearchDataLevelUnlocked)) {
            const u = callMaybe(R2.tech, 'isResearchDataLevelUnlocked', [lvl], 'tech:isResearchDataLevelUnlocked');
            if (typeof u === 'boolean') unlocked = u;
          }
          menu.levels.push({ level: lvl, unlocked: unlocked, current: lvl === menu.currentLevel });
        }
      }
      if (R2.base && isFn(R2.base.recipesFor)) {
        const list = callMaybe(R2.base, 'recipesFor', [type], 'base:recipesFor');
        if (Array.isArray(list)) {
          let selected = '';
          if (isFn(R2.base.selectedRecipeKey)) {
            const sk = callMaybe(R2.base, 'selectedRecipeKey', [hit], 'base:selectedRecipeKey');
            if (typeof sk === 'string') selected = sk;
          }
          menu.selectedKey = selected;
          for (let i = 0; i < list.length; i += 1) {
            const info = list[i];
            if (!info || typeof info !== 'object' || typeof info.key !== 'string') continue;
            const available = recipeAvailable(info);
            menu.items.push({ info: info, available: available, selected: info.key === selected });
            if (available) menu.unlockedCount += 1;
            else menu.lockedCount += 1;
          }
        }
      }
      return menu;
    }

    function recipeMenuSignature(menu) {
      if (!menu) return null;
      const levels = menu.levels.map(function (l) { return (l.unlocked ? '1' : '0') + (l.current ? '*' : ''); }).join('');
      const items = menu.items.map(function (it) {
        const info = it.info;
        return [
          info.key,
          it.available ? '1' : '0',
          it.selected ? '*' : '',
          recipeTitle(info),
          recipePeriodText(info),
          info.power === undefined ? '' : info.power,
          info.tokens === undefined ? '' : info.tokens,
          info.unlock || '',
          Array.isArray(info.unlockAny) ? info.unlockAny.join('+') : '',
          JSON.stringify(info.in || {}),
          JSON.stringify(info.out || {}),
        ].join('~');
      }).join('|');
      return [menu.isResearchStation ? '1' : '0', menu.currentLevel, menu.maxLevel, levels, menu.selectedKey, menu.unlockedCount, menu.lockedCount, items].join('#');
    }

    function jobStatusOf(addr) {
      const B = R2.base;
      if (B && isFn(B.jobStatus)) {
        const v = callMaybe(B, 'jobStatus', [addr], 'base:jobStatus');
        if (v && typeof v === 'object') return v;
      }
      return null;
    }

    function hiddenSiblings(block) {
      const def = dss.place.get(block);
      if (!def) return [];
      try {
        return dss.place.list({ kind: 'block', parent: def.parent }).filter(function (id) {
          if (id === block) return false;
          try {
            return dss.place.state(id) === 'hidden';
          } catch (err) {
            return false;
          }
        }).map(function (id) {
          const d = dss.place.get(id);
          return { id: id, name: d && d.name ? String(d.name) : id };
        });
      } catch (err) {
        return [];
      }
    }

    function stopLabels(addr, jstat) {
      const out = [];
      try {
        const g = dss.build.get(addr);
        if (g && g.obj && g.obj.stop) {
          const keys = Object.keys(g.obj.stop);
          for (let i = 0; i < keys.length; i += 1) {
            if (g.obj.stop[keys[i]] === true) out.push(STOP_LABELS[keys[i]] || keys[i]);
          }
        }
      } catch (err) {
        /* 忽略 */
      }
      if (jstat && Array.isArray(jstat.stop)) {
        for (let i = 0; i < jstat.stop.length; i += 1) {
          const id = jstat.stop[i];
          const label = STOP_LABELS[id] || String(id);
          if (out.indexOf(label) < 0) out.push(label);
        }
      }
      return out;
    }

    // —— 地图：地块与贴图 ——
    function tileProbe(path) {
      if (TILE_CACHE.has(path)) return TILE_CACHE.get(path);
      TILE_CACHE.set(path, undefined);
      const img = new Image();
      img.onload = function () {
        TILE_CACHE.set(path, true);
        if (active && mapState) renderTiles();
      };
      img.onerror = function () {
        TILE_CACHE.set(path, false);
      };
      img.src = R2.asset(path);
      return undefined;
    }

    function renderTiles() {
      if (!mapState) return;
      const state = mapState;
      state.tilesEl.textContent = '';
      const rows = state.floors;
      const range = state.usesCull ? visibleRange() : { x0: 0, y0: 0, x1: state.w - 1, y1: state.h - 1 };
      const frag = document.createDocumentFragment();
      for (let y = range.y0; y <= range.y1; y += 1) {
        const row = rows[y];
        if (!Array.isArray(row)) continue;
        for (let x = range.x0; x <= range.x1; x += 1) {
          const f = row[x];
          if (typeof f !== 'string') continue;
          const path = floorTile(f);
          const known = TILE_CACHE.get(path);
          if (known === true) {
            const tile = h('div', 'r2-base-tile');
            tile.style.left = (x * CELL) + 'px';
            tile.style.top = (y * CELL) + 'px';
            tile.style.backgroundImage = 'url("' + R2.asset(path) + '")';
            frag.appendChild(tile);
          } else if (known === undefined) {
            tileProbe(path);
          }
        }
      }
      state.tilesEl.appendChild(frag);
    }

    function visibleRange() {
      const state = mapState;
      const vp = viewportSize();
      const cellPx = CELL * state.zoom;
      let x0 = Math.floor((0 - state.panX) / cellPx) - 1;
      let y0 = Math.floor((0 - state.panY) / cellPx) - 1;
      let x1 = Math.ceil((vp.vw - state.panX) / cellPx) + 1;
      let y1 = Math.ceil((vp.vh - state.panY) / cellPx) + 1;
      x0 = Math.max(0, x0);
      y0 = Math.max(0, y0);
      x1 = Math.min(state.w - 1, x1);
      y1 = Math.min(state.h - 1, y1);
      if (x1 < x0) x1 = x0;
      if (y1 < y0) y1 = y0;
      return { x0: x0, y0: y0, x1: x1, y1: y1 };
    }

    function viewportSize() {
      const vw = viewport.clientWidth;
      const vh = viewport.clientHeight;
      return { vw: vw > 20 ? vw : 1200, vh: vh > 20 ? vh : 560 };
    }

    function syncTransform() {
      if (!mapState) return;
      mapState.mapEl.style.transform = 'translate(' + mapState.panX.toFixed(2) + 'px,' + mapState.panY.toFixed(2) + 'px) scale(' + mapState.zoom.toFixed(5) + ')';
    }

    function calcZooms() {
      if (!mapState) return;
      const vp = viewportSize();
      const init = Math.min(1, vp.vw / (30 * CELL), vp.vh / (20 * CELL));
      const whole = Math.min(vp.vw / (mapState.w * CELL), vp.vh / (mapState.h * CELL));
      mapState.initZoom = Math.max(0.05, finite(init) ? init : 0.5);
      mapState.fitZoom = Math.max(0.03, finite(whole) ? whole : 0.2);
    }

    function clampZoom(z) {
      const min = Math.min(mapState.initZoom, mapState.fitZoom);
      return Math.max(min, Math.min(3, z));
    }

    function clampPan() {
      const vp = viewportSize();
      const mw = mapState.w * CELL * mapState.zoom;
      const mh = mapState.h * CELL * mapState.zoom;
      if (mw <= vp.vw) mapState.panX = (vp.vw - mw) / 2;
      else mapState.panX = Math.min(0, Math.max(vp.vw - mw, mapState.panX));
      if (mh <= vp.vh) mapState.panY = (vp.vh - mh) / 2;
      else mapState.panY = Math.min(0, Math.max(vp.vh - mh, mapState.panY));
    }

    function fitInitialView() {
      if (!mapState) return;
      calcZooms();
      const vp = viewportSize();
      mapState.zoom = clampZoom(mapState.initZoom);
      mapState.panX = (vp.vw - mapState.w * CELL * mapState.zoom) / 2;
      mapState.panY = (vp.vh - mapState.h * CELL * mapState.zoom) / 2;
      clampPan();
      syncTransform();
    }

    function fitWholeView() {
      if (!mapState) return;
      calcZooms();
      const vp = viewportSize();
      mapState.zoom = clampZoom(mapState.fitZoom);
      mapState.panX = (vp.vw - mapState.w * CELL * mapState.zoom) / 2;
      mapState.panY = (vp.vh - mapState.h * CELL * mapState.zoom) / 2;
      clampPan();
      autoFit = false;
      syncTransform();
      renderTiles();
      updateHoverStatus();
    }

    function resetView() {
      if (!mapState) return;
      autoFit = true;
      fitInitialView();
      renderTiles();
      updateHoverStatus();
    }

    function zoomAt(clientX, clientY, factor) {
      if (!mapState) return;
      const r = mapState.mapEl.getBoundingClientRect();
      const vr = viewport.getBoundingClientRect();
      const old = mapState.zoom;
      const mx = (clientX - r.left) / (CELL * old);
      const my = (clientY - r.top) / (CELL * old);
      const next = clampZoom(old * factor);
      if (next === old) return;
      mapState.zoom = next;
      mapState.panX = (clientX - vr.left) - mx * CELL * next;
      mapState.panY = (clientY - vr.top) - my * CELL * next;
      autoFit = false;
      clampPan();
      syncTransform();
      maybeCull();
    }

    function zoomBy(factor) {
      const vr = viewport.getBoundingClientRect();
      zoomAt(vr.left + vr.width / 2, vr.top + vr.height / 2, factor);
    }

    function maybeCull() {
      if (!mapState || !mapState.usesCull) return;
      if (tileRaf) return;
      if (!isFn(globalThis.requestAnimationFrame)) {
        renderTiles();
        return;
      }
      tileRaf = requestAnimationFrame(function () {
        tileRaf = 0;
        if (active && mapState) renderTiles();
      });
    }

    function cellAtEvent(ev) {
      if (!mapState) return null;
      const r = mapState.mapEl.getBoundingClientRect();
      const px = (ev.clientX - r.left) / (CELL * mapState.zoom);
      const py = (ev.clientY - r.top) / (CELL * mapState.zoom);
      if (!finite(px) || !finite(py)) return null;
      const x = Math.floor(px);
      const y = Math.floor(py);
      if (x < 0 || y < 0 || x >= mapState.w || y >= mapState.h) return null;
      return { x: x, y: y };
    }

    function buildMap(block) {
      viewport.textContent = '';
      mapState = null;
      hoverCell = null;
      hoverKey = null;
      ghostType = null;
      if (!block) {
        const empty = h('div', 'r2-base-mapempty', '未找到可操作的虫洞核心（已开区块与核心列表为空）');
        viewport.appendChild(empty);
        updateRing();
        updateGhost();
        return;
      }
      let size;
      let floors;
      try {
        size = dss.grid.size(block);
        const ground = dss.place.ground(block);
        floors = ground && ground.floor ? ground.floor : [];
      } catch (err) {
        warnOnce('map:' + block, '读取区块地图失败：' + block, err);
        const empty = h('div', 'r2-base-mapempty', '读取区块地图失败：' + block);
        viewport.appendChild(empty);
        return;
      }
      const w = size.w;
      const hgt = size.h;
      const mapEl = h('div', 'r2-base-map');
      mapEl.style.width = (w * CELL) + 'px';
      mapEl.style.height = (hgt * CELL) + 'px';
      const tilesEl = h('div', 'r2-base-tiles');
      const bldEl = h('div', 'r2-base-buildings');
      const ring = R2.ui.img('ui/select_ring.png', '选中', 'r2-base-ring');
      const ghostEl = h('div', 'r2-base-ghost r2-hidden');
      const ghostImg = document.createElement('img');
      ghostImg.className = 'r2-base-ghost-img';
      ghostImg.alt = '';
      ghostImg.addEventListener('load', function () {
        ghostImg.classList.remove('r2-hidden');
        ghostLabel.classList.add('r2-hidden');
      });
      ghostImg.addEventListener('error', function () {
        ghostImg.classList.add('r2-hidden');
        ghostLabel.classList.remove('r2-hidden');
      });
      const ghostLabel = h('span', 'r2-base-ghost-label r2-hidden', '');
      ghostEl.appendChild(ghostImg);
      ghostEl.appendChild(ghostLabel);
      mapEl.appendChild(tilesEl);
      mapEl.appendChild(bldEl);
      mapEl.appendChild(ring);
      mapEl.appendChild(ghostEl);
      viewport.appendChild(mapEl);
      mapState = {
        block: block,
        w: w,
        h: hgt,
        floors: floors,
        mapEl: mapEl,
        tilesEl: tilesEl,
        bldEl: bldEl,
        ring: ring,
        ghostEl: ghostEl,
        ghostImg: ghostImg,
        ghostLabel: ghostLabel,
        zoom: 1,
        panX: 0,
        panY: 0,
        initZoom: 1,
        fitZoom: 0.2,
        usesCull: w * hgt > CULL_LIMIT,
        buildingSig: null,
      };
      autoFit = true;
      fitInitialView();
      renderTiles();
      refreshMapBuildings(true);
      updateRing();
      updateGhost();
      updateHoverStatus();
    }

    function refreshMapBuildings(force) {
      if (!mapState) return;
      let list;
      try {
        list = dss.build.list({ block: mapState.block });
      } catch (err) {
        warnOnce('mapBuildings', '列出区块建筑失败', err);
        list = [];
      }
      const parts = [];
      for (let i = 0; i < list.length; i += 1) {
        const e = list[i];
        const stops = e.obj && e.obj.stop ? Object.keys(e.obj.stop).join(',') : '';
        parts.push([e.x, e.y, e.type, e.obj && e.obj.stop && e.obj.stop.build === true ? 'site' : 'ok', stops, e.obj && e.obj.job ? (finite(e.obj.job.end) && dss.time.day >= e.obj.job.end ? 'ready' : 'run') : ''].join(':'));
      }
      const sig = parts.join('|');
      if (!force && sig === mapState.buildingSig) return;
      mapState.buildingSig = sig;
      mapState.bldEl.textContent = '';
      const frag = document.createDocumentFragment();
      for (let i = 0; i < list.length; i += 1) {
        const e = list[i];
        const known = dss.build.known(e.type);
        let w = known ? Number(dss.build.field(e.type, 'w')) || 0 : 0;
        let hh = known ? Number(dss.build.field(e.type, 'h')) || 0 : 0;
        if (w < 1) w = 1;
        if (hh < 1) hh = 1;
        const node = h('div', 'r2-base-bld');
        node.style.left = (e.x * CELL) + 'px';
        node.style.top = (e.y * CELL) + 'px';
        node.style.width = (w * CELL) + 'px';
        node.style.height = (hh * CELL) + 'px';
        const name = known ? buildingName(e.type) : String(e.type);
        let labelText = name;
        if (e.obj && e.obj.stop && e.obj.stop.build === true) labelText += '（工地）';
        const img = R2.ui.img(buildingImage(e.type), name, 'r2-base-bld-img');
        const label = h('span', 'r2-base-bld-label', labelText);
        // 图片加载成功后隐藏文字标签；缺图时图片隐藏、标签保留（不画替代图形）
        img.addEventListener('load', function () {
          label.classList.add('r2-hidden');
        });
        node.appendChild(img);
        node.appendChild(label);
        frag.appendChild(node);
      }
      mapState.bldEl.appendChild(frag);
      updateRing();
      updateGhost();
    }

    function updateRing() {
      if (!mapState) return;
      const ring = mapState.ring;
      if (!selected) {
        ring.style.display = 'none';
        return;
      }
      const hit = buildingGet(selected);
      if (!hit || hit.block !== mapState.block) {
        ring.style.display = 'none';
        return;
      }
      const known = dss.build.known(hit.type);
      let w = known ? Number(dss.build.field(hit.type, 'w')) || 0 : 0;
      let hh = known ? Number(dss.build.field(hit.type, 'h')) || 0 : 0;
      if (w < 1) w = 1;
      if (hh < 1) hh = 1;
      ring.style.display = 'block';
      ring.style.left = (hit.x * CELL) + 'px';
      ring.style.top = (hit.y * CELL) + 'px';
      ring.style.width = (w * CELL) + 'px';
      ring.style.height = (hh * CELL) + 'px';
    }

    function updateGhost() {
      if (!mapState) return;
      const st = mapState;
      if (!placementType || !hoverCell) {
        st.ghostEl.classList.add('r2-hidden');
        return;
      }
      const type = placementType;
      if (ghostType !== type) {
        ghostType = type;
        st.ghostLabel.textContent = buildingName(type);
        st.ghostImg.classList.add('r2-hidden');
        st.ghostLabel.classList.remove('r2-hidden');
        st.ghostImg.src = R2.asset(buildingImage(type));
      }
      const known = dss.build.known(type);
      let w = known ? Number(dss.build.field(type, 'w')) || 0 : 1;
      let hh = known ? Number(dss.build.field(type, 'h')) || 0 : 1;
      if (w < 1) w = 1;
      if (hh < 1) hh = 1;
      st.ghostEl.classList.remove('r2-hidden');
      st.ghostEl.style.left = (hoverCell.x * CELL) + 'px';
      st.ghostEl.style.top = (hoverCell.y * CELL) + 'px';
      st.ghostEl.style.width = (w * CELL) + 'px';
      st.ghostEl.style.height = (hh * CELL) + 'px';
      let fit = null;
      try {
        fit = dss.build.fit(mapState.block, type, hoverCell.x, hoverCell.y);
      } catch (err) {
        fit = null;
      }
      st.ghostEl.style.opacity = fit && fit.ok ? '0.62' : '0.28';
    }

    function updateHoverStatus() {
      if (!active) return;
      if (!mapState) {
        statusLeftEl.textContent = '当前没有可操作的核心区块';
        return;
      }
      if (!hoverCell) {
        if (placementType) statusLeftEl.textContent = '正在放置：' + buildingName(placementType) + ' · 将鼠标移到地图上选择位置（右键/Esc 取消）';
        else statusLeftEl.textContent = '将鼠标移到地图上查看格子';
        return;
      }
      const cell = hoverCell;
      if (placementType) {
        let text = '建造 ' + buildingName(placementType) + ' @ (' + cell.x + ', ' + cell.y + ')';
        let fit = null;
        try {
          fit = dss.build.fit(mapState.block, placementType, cell.x, cell.y);
        } catch (err) {
          fit = null;
        }
        if (!fit) text += ' · 无法检查位置';
        else if (fit.ok) text += ' · 可放置';
        else text += ' · 不可放置：' + reasonText(fit);
        statusLeftEl.textContent = text;
        return;
      }
      let f = null;
      try {
        f = dss.grid.get(mapState.block, cell.x, cell.y, 'floor');
      } catch (err) {
        f = null;
      }
      let fname = '无地板';
      if (typeof f === 'string') {
        try {
          const fd = dss.floor.get(f);
          fname = fd && fd.name ? String(fd.name) : f;
        } catch (err) {
          fname = f;
        }
      }
      let text = '(' + cell.x + ', ' + cell.y + ') · ' + fname;
      const hit = buildingGet({ block: mapState.block, x: cell.x, y: cell.y });
      if (hit) text += ' · 建筑：' + (dss.build.known(hit.type) ? buildingName(hit.type) : String(hit.type));
      statusLeftEl.textContent = text;
    }

    function refreshMapTitle() {
      let sig = 'none';
      let text = '殖民地';
      if (mapState) {
        let def = null;
        try {
          def = dss.place.get(mapState.block);
        } catch (err) {
          def = null;
        }
        let state = '';
        try {
          state = dss.place.state(mapState.block);
        } catch (err) {
          state = '';
        }
        const stateName = state === 'open' ? '已开' : (state === 'available' ? '可开' : (state === 'hidden' ? '隐藏' : state));
        sig = [mapState.block, def && def.name, state, mapState.w, mapState.h].join('|');
        text = (def && def.name ? def.name : mapState.block) + ' · ' + stateName + ' · ' + mapState.w + '×' + mapState.h;
      } else if (currentBlock) {
        sig = currentBlock;
        text = currentBlock;
      }
      if (sig !== lastMapTitleSig) {
        lastMapTitleSig = sig;
        mapTitleEl.textContent = text;
      }
    }

    // —— 殖民地切换 ——
    function pickBlock(entries) {
      function has(block) {
        if (!block) return false;
        for (let i = 0; i < entries.length; i += 1) if (entries[i].block === block) return true;
        return false;
      }
      if (preferredBlock && has(preferredBlock)) return preferredBlock;
      if (currentBlock && has(currentBlock)) return currentBlock;
      if (has('station_core')) return 'station_core';
      for (let i = 0; i < entries.length; i += 1) if (entries[i].enabled) return entries[i].block;
      if (entries.length > 0) return entries[0].block;
      return null;
    }

    function refreshColonies() {
      const entries = colonyEntries();
      const sig = entries.map(function (e) { return [e.block, e.state, e.built, e.enabled, e.name].join(':'); }).join('|') + '#' + currentBlock;
      if (sig === lastColonySig) return;
      lastColonySig = sig;
      coloniesEl.textContent = '';
      if (entries.length === 0) {
        coloniesEl.appendChild(h('span', 'r2-base-muted', '未找到虫洞核心'));
        return;
      }
      for (let i = 0; i < entries.length; i += 1) {
        const e = entries[i];
        let label = e.name;
        if (e.isHome) label += ' · 母港';
        if (!e.built) label += ' · 核心在建';
        else if (e.state !== 'open') label += ' · 未开放';
        const btn = h('button', 'r2-tab r2-base-colony' + (e.block === currentBlock ? ' active' : ''), label);
        btn.type = 'button';
        btn.disabled = !e.enabled;
        btn.dataset.block = e.block;
        btn.title = (e.enabled ? '切换到 ' : '不可操作：') + e.name + '（核心 ' + e.x + ',' + e.y + '）';
        btn.addEventListener('click', function () {
          if (!active || btn.disabled) return;
          if (e.block === currentBlock) return;
          preferredBlock = e.block;
          switchBlock(e.block);
        });
        coloniesEl.appendChild(btn);
      }
    }

    function switchBlock(block) {
      currentBlock = typeof block === 'string' && block !== '' ? block : null;
      if (currentBlock) preferredBlock = currentBlock;
      selected = null;
      removeConfirm = null;
      cancelPlacement(false);
      mapTitleEl.textContent = '殖民地';
      lastMapTitleSig = null;
      lastInspSig = null;
      lastBuildSig = null;
      lastColonySig = null;
      buildMap(currentBlock);
      refreshColonies();
      refreshHud();
      refreshBuildList(true);
      refreshSelected(true);
      updateGhost();
    }

    function ensureCurrentBlock() {
      const entries = colonyEntries();
      const target = pickBlock(entries);
      if (target !== currentBlock) {
        switchBlock(target);
        return true;
      }
      return false;
    }

    // —— 选中与放置 ——
    function selectAt(x, y) {
      if (!mapState) return;
      const hit = buildingGet({ block: mapState.block, x: x, y: y });
      if (!hit) {
        deselect();
        return;
      }
      selected = { block: hit.block, x: hit.x, y: hit.y };
      removeConfirm = null;
      updateRing();
      refreshSelected(true);
    }

    function deselect() {
      if (!selected && !removeConfirm) return;
      selected = null;
      removeConfirm = null;
      updateRing();
      refreshSelected(true);
    }

    function enterPlacement(type) {
      if (!type || !currentBlock) return;
      placementType = type;
      removeConfirm = null;
      ghostType = null;
      buildHintEl.textContent = '正在放置：' + buildingName(type) + ' · 点击地图放置，右键/Esc 取消';
      cancelPlaceBtn.classList.remove('r2-hidden');
      markPlacementCards();
      updateGhost();
      updateHoverStatus();
    }

    function cancelPlacement(showHint) {
      if (!placementType) return;
      placementType = null;
      ghostType = null;
      if (mapState) mapState.ghostEl.classList.add('r2-hidden');
      markPlacementCards();
      buildHintEl.textContent = '选择建筑后在地图上点击空地放置 · Esc 取消';
      cancelPlaceBtn.classList.add('r2-hidden');
      if (showHint) flash('已取消放置', 1800);
      updateHoverStatus();
    }

    function markPlacementCards() {
      const cards = cardsEl.querySelectorAll('.r2-base-card');
      for (let i = 0; i < cards.length; i += 1) {
        cards[i].classList.toggle('selected', !!placementType && cards[i].dataset.type === placementType);
      }
    }

    function attemptPlaceAt(x, y) {
      if (!placementType || !currentBlock) return;
      const type = placementType;
      const core = coreOf(currentBlock);
      const addr = { block: currentBlock, x: x, y: y };
      // R2.base 的前置建筑检查（dss.build.place 本身不看 base 的 prereq；科技门禁由 tech 包裹 place 负责）
      if (R2.base && isFn(R2.base.prereqMet)) {
        let preOk = null;
        try {
          preOk = R2.base.prereqMet(type);
        } catch (err) {
          preOk = null;
        }
        if (preOk === false) {
          let missing = [];
          try {
            const m = R2.base.missingPrereq(type);
            if (Array.isArray(m)) missing = m;
          } catch (err) {
            missing = [];
          }
          flash('无法放置：' + reasonText({ reason: 'prereq', prereq: missing }));
          return;
        }
      }
      let res;
      try {
        res = dss.build.place(currentBlock, type, x, y, core ? { from: core } : undefined);
      } catch (err) {
        flash('建造失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (res && res.ok) {
        let msg = '已放置：' + buildingName(type);
        if (res.task) {
          let endDay = '';
          try {
            const t = dss.task.get(currentBlock, res.task);
            if (t) endDay = '，预计第 ' + t.endDay + ' 天建成';
          } catch (err) {
            endDay = '';
          }
          msg += '（任务 ' + res.task + endDay + '）';
        }
        flash(msg);
        placementType = null;
        ghostType = null;
        if (mapState) mapState.ghostEl.classList.add('r2-hidden');
        markPlacementCards();
        buildHintEl.textContent = '选择建筑后在地图上点击空地放置 · Esc 取消';
        cancelPlaceBtn.classList.add('r2-hidden');
        selected = res.addr ? { block: res.addr.block, x: res.addr.x, y: res.addr.y } : null;
        refreshEverything();
      } else {
        flash('无法放置：' + reasonTextWithFleet(res, currentBlock));
        updateHoverStatus();
      }
    }

    // —— 顶部 HUD ——
    function renderLeader(leader) {
      leaderEl.textContent = '';
      if (leader.id) {
        const portrait = R2.ui.img('leaders/' + leader.id + '.png', leader.name, 'r2-base-portrait');
        leaderEl.appendChild(portrait);
      }
      const text = h('div', 'r2-base-leader-text');
      text.appendChild(h('div', 'r2-base-leader-name', leader.name));
      text.appendChild(h('div', 'r2-base-leader-sub', leader.cultureName || (leader.id ? '文化未知' : '尚未选择领袖')));
      leaderEl.appendChild(text);
    }

    function renderTime() {
      timeEl.textContent = '';
      let date = '—';
      let dayText = '';
      let stateText = '';
      try {
        date = dss.time.format();
        dayText = '第 ' + dss.time.day + ' 天';
        stateText = dss.time.paused ? '已暂停' : ('时间流逝中 · 速度档 ' + (Number(dss.time.speed) + 1));
      } catch (err) {
        warnOnce('time', '读取 dss.time 失败', err);
      }
      timeEl.appendChild(h('div', 'r2-base-date', date));
      timeEl.appendChild(h('div', 'r2-base-daysub', dayText));
      timeEl.appendChild(h('div', 'r2-base-time-state', stateText));
    }

    function renderCompute(comp, power) {
      computeEl.textContent = '';
      const row = h('div', 'r2-base-compute-row');
      row.appendChild(R2.ui.img(itemIconPath('compute'), '算力', 'r2-base-hudicon'));
      const text = h('div', 'r2-base-compute-text');
      if (comp) {
        text.appendChild(h('div', 'r2-base-compute-main', '可用算力 ' + formatNumber(comp.tokens)));
        text.appendChild(h('div', 'r2-base-compute-sub r2-base-muted', '容量 ' + formatNumber(comp.capacity) + ' · 基础 ' + formatNumber(comp.base) + ' · 已花 ' + formatNumber(comp.spent) + ' · 预支 ' + formatNumber(comp.planned)));
      } else {
        text.appendChild(h('div', 'r2-base-compute-main', '算力：—'));
        text.appendChild(h('div', 'r2-base-compute-sub r2-base-muted', 'dss.compute 不可用'));
      }
      row.appendChild(text);
      computeEl.appendChild(row);
      if (comp) {
        const bar = progressBar(comp.available > 0 ? comp.tokens / comp.available : 0);
        bar.classList.add('r2-base-compbar');
        computeEl.appendChild(bar);
      }
      const prow = h('div', 'r2-base-power-row');
      prow.appendChild(R2.ui.img('items/power.png', '电力', 'r2-base-hudicon'));
      prow.appendChild(h('span', 'r2-base-power-text', powerText(power)));
      computeEl.appendChild(prow);
    }

    function renderResources(stock, fleet) {
      resEl.textContent = '';
      const hasCore = !!(currentBlock && coreOf(currentBlock));
      const title = stock.shared ? '共享库存' : '核心库存';
      resEl.appendChild(h('span', 'r2-base-res-title', hasCore || stock.source !== 'none' ? title : '无虫洞核心'));
      const chips = h('div', 'r2-base-reschips');
      if (!hasCore && stock.source === 'none') {
        chips.appendChild(h('span', 'r2-base-muted', '当前区块没有可读取的核心库存'));
      } else {
        const items = stock.items || {};
        const ids = HUD_ALWAYS_ITEMS.slice();
        for (let n = 2; n <= 5; n += 1) {
          const rid = 'research_data_' + n;
          const known = dss.item && isFn(dss.item.known) ? dss.item.known(rid) : false;
          if ((items[rid] || 0) > 0 || known) ids.push(rid);
        }
        const extra = Object.keys(items);
        for (let i = 0; i < extra.length; i += 1) {
          if (ids.indexOf(extra[i]) < 0) ids.push(extra[i]);
        }
        for (let i = 0; i < ids.length; i += 1) {
          const id = ids[i];
          const count = finite(items[id]) ? items[id] : 0;
          if (HUD_ALWAYS_ITEMS.indexOf(id) < 0 && count <= 0) continue;
          const chip = h('span', 'r2-base-hudchip');
          chip.title = itemName(id) + ' ×' + count;
          chip.appendChild(itemIcon(id, 'r2-base-hudicon'));
          chip.appendChild(h('span', 'r2-base-resname', itemName(id)));
          chip.appendChild(h('b', 'r2-base-resnum', formatNumber(count)));
          chips.appendChild(chip);
        }
      }
      resEl.appendChild(chips);
      if (fleet && fleet.work && fleet.cargo) {
        resEl.appendChild(h('span', 'r2-base-fleet', '工程无人机 空闲 ' + fleet.work.free + '/' + fleet.work.total + ' · 货运无人机 空闲 ' + fleet.cargo.free + '/' + fleet.cargo.total));
      }
    }

    function refreshHud() {
      if (!active) return;
      try {
        const leader = currentLeader();
        const leaderSig = [leader.id, leader.name, leader.cultureName].join('|');
        if (leaderSig !== lastLeaderSig) {
          lastLeaderSig = leaderSig;
          renderLeader(leader);
        }
        let date = '';
        let day = '';
        let stateText = '';
        try {
          date = dss.time.format();
          day = dss.time.day;
          stateText = dss.time.paused ? 'paused' : ('speed' + dss.time.speed);
        } catch (err) {
          date = '';
        }
        const timeSig = [date, day, stateText].join('|');
        if (timeSig !== lastTimeSig) {
          lastTimeSig = timeSig;
          renderTime();
        }
        const comp = readCompute();
        const power = readPower(currentBlock);
        const compSig = JSON.stringify([comp, power ? { gen: power.gen, use: power.use, stored: power.stored, cap: power.cap, shortage: power.shortage, settled: power.settled, source: power.source } : null]);
        if (compSig !== lastComputeSig) {
          lastComputeSig = compSig;
          renderCompute(comp, power);
        }
        const stock = readStock(currentBlock);
        const fleet = droneFleet(currentBlock);
        const resSig = JSON.stringify([stock.items, stock.shared, stock.source, currentBlock, fleet.work, fleet.cargo]);
        if (resSig !== lastResourcesSig) {
          lastResourcesSig = resSig;
          renderResources(stock, fleet);
        }
        refreshMapTitle();
      } catch (err) {
        warnOnce('hud', '刷新 HUD 失败', err);
      }
    }

    // —— 建造面板 ——
    function refreshBuildList(force) {
      if (!active) return;
      let ids = [];
      try {
        ids = computeBuildable(currentBlock);
      } catch (err) {
        warnOnce('buildList', '生成建造列表失败', err);
        ids = [];
      }
      const sig = currentBlock + '|' + ids.join(',');
      if (!force && sig === lastBuildSig) return;
      lastBuildSig = sig;
      lastBuildIds = ids;
      const cats = ['all'];
      if (ids.length > 0) {
        const present = {};
        for (let i = 0; i < ids.length; i += 1) {
          const c = dss.build.field(ids[i], 'cat');
          if (typeof c === 'string' && c !== '') present[c] = true;
        }
        const order = Array.isArray(dss.build.cats) ? dss.build.cats : Object.keys(CAT_LABELS);
        for (let i = 0; i < order.length; i += 1) if (present[order[i]]) cats.push(order[i]);
      }
      if (cats.indexOf(activeCategory) < 0) activeCategory = 'all';
      renderCats(cats);
      renderCards(ids);
    }

    function renderCats(cats) {
      catsEl.textContent = '';
      for (let i = 0; i < cats.length; i += 1) {
        const c = cats[i];
        const btn = h('button', 'r2-tab r2-base-cat' + (c === activeCategory ? ' active' : ''), c === 'all' ? '全部' : (CAT_LABELS[c] || c));
        btn.type = 'button';
        btn.dataset.cat = c;
        btn.addEventListener('click', function () {
          if (!active) return;
          activeCategory = c;
          const all = catsEl.querySelectorAll('.r2-base-cat');
          for (let k = 0; k < all.length; k += 1) all[k].classList.toggle('active', all[k].dataset.cat === c);
          renderCards(lastBuildIds);
        });
        catsEl.appendChild(btn);
      }
    }

    function renderCards(ids) {
      cardsEl.textContent = '';
      let list = ids;
      if (activeCategory !== 'all') {
        list = ids.filter(function (id) {
          try {
            return dss.build.field(id, 'cat') === activeCategory;
          } catch (err) {
            return false;
          }
        });
      }
      if (!currentBlock) {
        cardsEl.appendChild(h('div', 'r2-base-cards-empty', '当前没有可操作的虫洞核心'));
        return;
      }
      if (list.length === 0) {
        cardsEl.appendChild(h('div', 'r2-base-cards-empty', '当前区块暂无可建建筑'));
        return;
      }
      const frag = document.createDocumentFragment();
      for (let i = 0; i < list.length; i += 1) {
        const id = list[i];
        let info = null;
        try {
          info = dss.build.known(id) ? {
            name: buildingName(id),
            desc: String(dss.build.field(id, 'desc') || ''),
            w: Number(dss.build.field(id, 'w')) || 0,
            h: Number(dss.build.field(id, 'h')) || 0,
            cost: dss.build.field(id, 'cost'),
            buildDays: Number(dss.build.field(id, 'buildDays')) || 0,
            tokens: Number(dss.build.field(id, 'tokens')) || 0,
          } : null;
        } catch (err) {
          info = null;
        }
        if (!info) continue;
        const btn = h('button', 'r2-btn r2-base-card' + (placementType === id ? ' selected' : ''));
        btn.type = 'button';
        btn.dataset.type = id;
        btn.title = info.name + (info.desc ? '\n' + info.desc : '') + '\n材料：' + formatItems(info.cost) + '\n占地：' + info.w + '×' + info.h + ' · 工期 ' + info.buildDays + ' 天';
        const slot = h('span', 'r2-slot r2-base-card-slot');
        slot.appendChild(R2.ui.img(buildingImage(id), info.name, 'r2-base-card-img'));
        btn.appendChild(slot);
        btn.appendChild(h('span', 'r2-base-card-name', info.name));
        btn.appendChild(h('span', 'r2-base-card-meta', info.w + '×' + info.h + ' · ' + info.buildDays + '天'));
        btn.appendChild(h('span', 'r2-base-card-cost', formatItems(info.cost)));
        btn.addEventListener('click', function () {
          if (!active || !currentBlock) return;
          if (placementType === id) cancelPlacement(true);
          else enterPlacement(id);
        });
        frag.appendChild(btn);
      }
      cardsEl.appendChild(frag);
    }

    // —— 选中建筑面板 ——
    function inspectorSignature(hit) {
      const block = currentBlock;
      const day = (() => {
        try {
          return dss.time.day;
        } catch (err) {
          return -1;
        }
      })();
      const tasks = taskList(block, [hit.x, hit.y]).map(function (t) {
        return [t.id, t.kind, t.endDay, t.data && t.data.target ? t.data.target : ''].join(':');
      });
      const fleet = droneFleet(block);
      const auto = autoStatus(hit);
      const jstat = jobStatusOf(hit);
      const jobSig = jstat && jstat.job ? [
        jstat.job.start,
        jstat.job.end,
        jstat.job.ready === true,
        jstat.job.progress !== undefined && jstat.job.progress !== null ? Math.round(Number(jstat.job.progress) * 100) : null,
        JSON.stringify(jstat.job.in || {}),
        JSON.stringify(jstat.job.out || {}),
      ] : null;
      let recipeSig = null;
      try {
        const r = recipeOf(hit);
        recipeSig = r ? JSON.stringify([recipeIn(r), recipeOut(r), r.mode, r.days, r.tokens, r.name || '']) : null;
      } catch (err) {
        recipeSig = 'err';
      }
      let menuSig = null;
      try {
        menuSig = recipeMenuSignature(recipeMenu(hit, hit.type, hit));
      } catch (err) {
        menuSig = 'err';
      }
      return JSON.stringify([
        block, hit.type, hit.x, hit.y, day, hit.obj, tasks,
        auto.text, jstat ? [jstat.auto, jstat.stop, jstat.powerUse, jobSig] : null,
        fleet.work, fleet.cargo, recipeSig, menuSig, removeConfirm ? 1 : 0,
      ]);
    }

    function blockInfoSignature() {
      if (!currentBlock) return 'none';
      let def = null;
      let state = '';
      try {
        def = dss.place.get(currentBlock);
        state = dss.place.state(currentBlock);
      } catch (err) {
        /* 忽略 */
      }
      let count = 0;
      let sites = 0;
      try {
        const list = dss.build.list({ block: currentBlock });
        count = list.length;
        for (let i = 0; i < list.length; i += 1) if (list[i].obj && list[i].obj.stop && list[i].obj.stop.build === true) sites += 1;
      } catch (err) {
        /* 忽略 */
      }
      const fd = floorData(currentBlock);
      const fleet = droneFleet(currentBlock);
      let taskCount = 0;
      try {
        taskCount = dss.task.list(currentBlock).length;
      } catch (err) {
        taskCount = 0;
      }
      return JSON.stringify([currentBlock, def && def.name, state, count, sites, fd.counts, taskCount, fleet.work, fleet.cargo]);
    }

    function refreshSelected(force) {
      if (!active) return;
      let hit = null;
      if (selected) {
        hit = buildingGet(selected);
        if (!hit) {
          selected = null;
          updateRing();
        }
      }
      let sig;
      if (hit) sig = inspectorSignature(hit);
      else if (!currentBlock) sig = 'none';
      else sig = blockInfoSignature();
      if (!force && sig === lastInspSig) return;
      lastInspSig = sig;
      if (hit) renderSelected(hit);
      else if (!currentBlock) renderNoBlock();
      else renderInfo();
    }

    function renderNoBlock() {
      inspTitleEl.textContent = '母港';
      inspBackBtn.classList.add('r2-hidden');
      inspBodyEl.textContent = '';
      inspBodyEl.appendChild(h('div', 'r2-base-big', '未找到可操作的虫洞核心'));
      inspBodyEl.appendChild(h('p', 'r2-base-muted', '殖民地界面只操作已有虫洞核心的已揭示区块。请先建立或修复虫洞核心。'));
    }

    function renderInfo() {
      inspTitleEl.textContent = '殖民地';
      inspBackBtn.classList.add('r2-hidden');
      inspBodyEl.textContent = '';
      const block = currentBlock;
      let def = null;
      let state = '';
      let tags = [];
      try {
        def = dss.place.get(block);
        state = dss.place.state(block);
        tags = dss.place.tags(block) || [];
      } catch (err) {
        /* 忽略 */
      }
      const stateName = state === 'open' ? '已开' : (state === 'available' ? '可开' : (state === 'hidden' ? '隐藏' : state));
      const fd = floorData(block);
      let list = [];
      try {
        list = dss.build.list({ block: block });
      } catch (err) {
        list = [];
      }
      let sites = 0;
      for (let i = 0; i < list.length; i += 1) if (list[i].obj && list[i].obj.stop && list[i].obj.stop.build === true) sites += 1;
      let tasks = [];
      try {
        tasks = dss.task.list(block);
      } catch (err) {
        tasks = [];
      }
      const fleet = droneFleet(block);
      const sec = section();
      sec.appendChild(h('div', 'r2-base-big', def && def.name ? def.name : block));
      sec.appendChild(h('div', 'r2-base-muted', stateName + ' · ' + (fd.size ? fd.size.w + '×' + fd.size.h : '?') + ' · ' + block));
      sec.appendChild(line('标签', tags.length ? tags.map(tagName).join('、') : '无'));
      inspBodyEl.appendChild(sec);
      const sec2 = section('概况');
      sec2.appendChild(line('建筑', list.length + ' 座（工地 ' + sites + '）'));
      sec2.appendChild(line('任务', tasks.length + ' 条'));
      const floorParts = Object.keys(fd.counts).map(function (f) {
        let name = f;
        try {
          const d = dss.floor.get(f);
          if (d && d.name) name = String(d.name);
        } catch (err) {
          /* 用 ID */
        }
        return name + ' ' + fd.counts[f] + ' 格';
      });
      sec2.appendChild(line('地板', floorParts.length ? floorParts.join(' · ') : '无'));
      if (fleet.work && fleet.cargo) {
        sec2.appendChild(line('工程无人机', '共 ' + fleet.work.total + ' · 占用 ' + fleet.work.used + ' · 空闲 ' + fleet.work.free));
        sec2.appendChild(line('货运无人机', '共 ' + fleet.cargo.total + ' · 占用 ' + fleet.cargo.used + ' · 空闲 ' + fleet.cargo.free));
      }
      inspBodyEl.appendChild(sec2);
      const sec3 = section('操作');
      sec3.appendChild(h('p', 'r2-base-muted', '左键点击地图上的建筑查看详情与操作；右击或 Esc 取消。'));
      sec3.appendChild(h('p', 'r2-base-muted', '左键拖拽或按住鼠标中键平移地图，滚轮缩放。'));
      sec3.appendChild(h('p', 'r2-base-muted', '在下方建造栏选择建筑后，点击地图格放置。'));
      inspBodyEl.appendChild(sec3);
    }

    function addChipRows(parent, obj, emptyText) {
      parent.appendChild(itemsRow(obj, emptyText, true));
    }

    function renderSelected(hit) {
      inspTitleEl.textContent = '选中建筑';
      inspBackBtn.classList.remove('r2-hidden');
      inspBodyEl.textContent = '';
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      const type = String(hit.type);
      const obj = hit.obj || {};
      const known = dss.build.known(type);
      const name = known ? buildingName(type) : type;
      const desc = known ? String(dss.build.field(type, 'desc') || '') : '';
      const cat = known ? String(dss.build.field(type, 'cat') || '') : '';
      const catName = CAT_LABELS[cat] || cat;
      const w = known ? Number(dss.build.field(type, 'w')) || 1 : 1;
      const hh = known ? Number(dss.build.field(type, 'h')) || 1 : 1;
      const hpMax = known ? Number(dss.build.field(type, 'hp')) || 0 : 0;
      const hp = finite(obj.hp) ? obj.hp : hpMax;
      const built = !(obj.stop && obj.stop.build === true);
      const jstat = jobStatusOf(addr);
      const auto = autoStatus(addr);
      const stops = stopLabels(addr, jstat);
      const tasks = taskList(hit.block, [hit.x, hit.y]);
      const fleet = droneFleet(hit.block);
      const recipe = recipeOf(hit);
      const menu = recipeMenu(hit, type, hit);
      let producingText = '无可用配方';
      if (recipe) {
        const pout = recipeOut(recipe);
        const poutText = Object.keys(pout).length > 0 ? formatItems(pout) : (known && dss.build.field(type, 'yieldTag') ? '按占地矿脉逐格产出' : '无产出');
        producingText = (recipe.name ? String(recipe.name) + ' → ' : '') + poutText;
      } else if (menu.isResearchStation) {
        producingText = '无可用配方（当前研究站不支持所选研究数据等级）';
      }
      let core = null;
      try {
        core = coreOf(hit.block);
      } catch (err) {
        core = null;
      }

      const head = section();
      head.appendChild(h('div', 'r2-base-big', name));
      const meta = [];
      if (catName) meta.push(catName);
      meta.push(w + '×' + hh);
      if (hpMax > 0) meta.push('耐久 ' + hp + '/' + hpMax);
      meta.push('#' + type);
      head.appendChild(h('div', 'r2-base-muted', meta.join(' · ')));
      head.appendChild(h('div', 'r2-base-desc' + (desc ? '' : ' r2-base-muted'), desc || '暂无描述'));
      inspBodyEl.appendChild(head);
      if (!known) {
        const warn = section();
        warn.appendChild(h('p', 'r2-base-muted', '该建筑类型当前未登记，只能显示已有状态，不能操作。'));
        inspBodyEl.appendChild(warn);
      }

      // 状态 / 停工
      const st = section('状态');
      let stateText;
      if (!built) stateText = '施工中';
      else if (stops.length > 0) stateText = '停工（' + stops.join('、') + '）';
      else stateText = '运行中';
      st.appendChild(line('当前', stateText));
      st.appendChild(line('自动循环', auto.text));
      st.appendChild(line('在产配方', producingText));
      if (jstat && finite(jstat.powerUse) && jstat.powerUse > 0) st.appendChild(line('耗电', formatNumber(jstat.powerUse) + ' 电'));
      inspBodyEl.appendChild(st);

      // 配方
      if (known && (recipe || dss.recipe)) {
        const rs = section('配方');
        if (recipe) {
          rs.appendChild(line('投入', itemsRow(recipeIn(recipe), '无')));
          const outObj = recipeOut(recipe);
          const yieldTag = dss.build.field(type, 'yieldTag');
          if (Object.keys(outObj).length === 0 && yieldTag) rs.appendChild(line('产出', '按占地矿脉逐格产出'));
          else rs.appendChild(line('产出', itemsRow(outObj, yieldTag ? '按占地矿脉逐格产出' : '无')));
          let mode = '月度（到下月第 1 天）';
          if (recipe.mode === 'timer') mode = '计时 ' + (recipe.days || 0) + ' 天（乘距离系数）';
          else if (recipe.mode === 'seconds') mode = '计时 ' + (recipe.seconds || 0) + ' 秒';
          rs.appendChild(line('周期', mode));
          if (finite(recipe.tokens) && recipe.tokens > 0) rs.appendChild(line('预支算力', formatNumber(recipe.tokens) + ' / 单（下月）'));
          if (finite(recipe.power) && recipe.power > 0) rs.appendChild(line('耗电', formatNumber(recipe.power) + ' 电 / 单'));
          const rname = recipe.name ? String(recipe.name) : '';
          if (rname) rs.appendChild(line('配方', rname));
        } else {
          rs.appendChild(line('配方', '没有配方（不能开工）'));
        }
        inspBodyEl.appendChild(rs);
      }

      // 多配方选择（装配厂等）/ 研究站的研究数据等级（由 tech 控制）
      if (known && menu) {
        if (menu.isResearchStation) {
          const ls = section('研究数据等级（科技模块控制）');
          ls.appendChild(line('当前等级', '研究数据 ' + (LEVEL_ROMAN[menu.currentLevel] || menu.currentLevel)));
          const row = h('div', 'r2-base-actions');
          for (let i = 0; i < menu.levels.length; i += 1) {
            const lv = menu.levels[i];
            const b = miniBtn('研究数据 ' + (LEVEL_ROMAN[lv.level] || lv.level) + (lv.unlocked ? '' : ' · 未解锁'), function () { onSelectResearchLevel(lv.level); });
            b.disabled = !lv.unlocked;
            if (lv.current) b.classList.add('selected');
            b.dataset.level = String(lv.level);
            b.title = lv.unlocked ? '切换研究站生产的研究数据等级（R2.tech.setResearchDataLevel）' : '需先升级研究站（当前最高可生产等级 ' + menu.maxLevel + '）';
            row.appendChild(b);
          }
          ls.appendChild(row);
          ls.appendChild(h('div', 'r2-base-muted', '研究站只生产该等级的研究数据；选择由 R2.tech.setResearchDataLevel 记录，这里通过 R2.base.setResearchDataLevel 切换。'));
          inspBodyEl.appendChild(ls);
        } else if (menu.items.length > 1) {
          const ms = section('生产配方（已解锁 ' + menu.unlockedCount + ' / 共 ' + menu.items.length + '）');
          let selectedItem = null;
          for (let i = 0; i < menu.items.length; i += 1) if (menu.items[i].selected) selectedItem = menu.items[i];
          if (menu.selectedKey && selectedItem && !selectedItem.available) {
            ms.appendChild(h('div', 'r2-base-muted', '当前选中的配方“' + recipeTitle(selectedItem.info) + '”未解锁/不可用，自动循环不会开工；请选择下面已解锁的配方。'));
          }
          const visibleAvail = menu.items.filter(function (it) { return it.available; });
          const visibleLocked = showLockedRecipes ? menu.items.filter(function (it) { return !it.available; }) : [];
          const ordered = visibleAvail.concat(visibleLocked);
          const list = h('div', 'r2-base-recipelist');
          if (ordered.length === 0) list.appendChild(h('div', 'r2-base-muted', '暂无可用的已解锁配方。'));
          for (let i = 0; i < ordered.length; i += 1) {
            const item = ordered[i];
            const info = item.info;
            const btn = h('button', 'r2-btn r2-base-recipe' + (item.selected ? ' selected' : '') + (item.available ? '' : ' r2-base-locked'));
            btn.type = 'button';
            btn.dataset.recipe = info.key;
            btn.disabled = !item.available;
            btn.appendChild(h('span', 'r2-base-recipe-title', recipeTitle(info) + (item.selected ? ' · 当前' : '') + (item.available ? '' : ' · 未解锁')));
            const outObj = info.out && typeof info.out === 'object' ? info.out : {};
            const inObj = info.in && typeof info.in === 'object' ? info.in : {};
            btn.appendChild(h('span', 'r2-base-recipe-sub', '产出：' + (Object.keys(outObj).length > 0 ? formatItems(outObj) : '按地块产出') + ' · 投入：' + formatItems(inObj)));
            let meta = '工期 ' + recipePeriodText(info);
            if (finite(info.power) && info.power > 0) meta += ' · 耗电 ' + formatNumber(info.power) + ' 电';
            if (finite(info.tokens) && info.tokens > 0) meta += ' · 预支算力 ' + formatNumber(info.tokens);
            if (!item.available) meta += ' · ' + recipeLockText(info);
            btn.appendChild(h('span', 'r2-base-recipe-sub', meta));
            btn.title = item.available ? '点击后自动循环按此配方生产（当前作业完成后生效）' : recipeLockText(info);
            btn.addEventListener('click', function () {
              if (!active || btn.disabled) return;
              onSelectRecipe(hit, info);
            });
            list.appendChild(btn);
          }
          ms.appendChild(list);
          if (menu.lockedCount > 0) {
            const tgl = miniBtn(showLockedRecipes ? '收起未解锁配方' : ('显示未解锁配方（' + menu.lockedCount + '）'), function () {
              showLockedRecipes = !showLockedRecipes;
              refreshSelected(true);
            });
            tgl.title = '未解锁配方仅作展示；解锁后自动循环可选';
            ms.appendChild(tgl);
          }
          inspBodyEl.appendChild(ms);
        }
      }

      // 作业
      let job = obj.job && typeof obj.job === 'object' ? obj.job : null;
      let jobProgress = null;
      let jobReady = false;
      let jobEnd = null;
      let jobIn = {};
      let jobOut = {};
      if (jstat && jstat.job && typeof jstat.job === 'object') {
        job = jstat.job;
        jobIn = jstat.job.in || {};
        jobOut = jstat.job.out || {};
        jobProgress = finite(jstat.job.progress) ? jstat.job.progress : null;
        jobReady = jstat.job.ready === true;
        jobEnd = finite(jstat.job.end) ? jstat.job.end : null;
      } else if (job) {
        jobIn = job.in || {};
        jobOut = job.out || {};
        try {
          jobProgress = dss.job.progress(addr);
        } catch (err) {
          jobProgress = null;
        }
        jobReady = jobProgress !== null && jobProgress >= 1;
        jobEnd = finite(job.end) ? job.end : null;
      }
      if (job) {
        const js = section('当前作业');
        const pct = jobProgress === null ? 0 : jobProgress;
        const barline = h('div', 'r2-base-barline');
        barline.appendChild(progressBar(pct));
        barline.appendChild(h('span', null, Math.round(pct * 100) + '%'));
        js.appendChild(barline);
        if (jobReady) js.appendChild(line('进度', '已到结束时间，等待收货'));
        else if (jobEnd !== null) {
          let remain = '';
          try {
            remain = '（剩 ' + Math.max(0, jobEnd - dss.time.day) + ' 天）';
          } catch (err) {
            remain = '';
          }
          js.appendChild(line('进度', '预计第 ' + jobEnd + ' 天完成' + remain));
        }
        js.appendChild(line('投入', itemsRow(jobIn, '无')));
        js.appendChild(line('产出', itemsRow(jobOut, '无')));
        inspBodyEl.appendChild(js);
      } else if (built && recipe) {
        inspBodyEl.appendChild(line('作业', '空闲，可开工'));
      }

      // 锚在建筑上的任务（建造 / 维护 / 升级 / 扫描）
      if (tasks.length > 0) {
        const ts = section('进行中的任务');
        for (let i = 0; i < tasks.length; i += 1) {
          const t = tasks[i];
          let pct = 0;
          try {
            pct = dss.task.progress(hit.block, t.id);
          } catch (err) {
            pct = 0;
          }
          const barline = h('div', 'r2-base-barline');
          barline.appendChild(progressBar(pct));
          barline.appendChild(h('span', null, Math.round((pct || 0) * 100) + '%'));
          ts.appendChild(line(TASK_LABELS[t.kind] || t.kind, barline));
          let extra = '第 ' + t.endDay + ' 天结束';
          if (t.data && t.data.target) {
            let tname = String(t.data.target);
            try {
              const d = dss.place.get(t.data.target);
              if (d && d.name) tname = String(d.name);
            } catch (err) {
              /* 用 ID */
            }
            extra += ' · 目标 ' + tname;
          }
          ts.appendChild(h('div', 'r2-base-muted', '　' + extra));
        }
        inspBodyEl.appendChild(ts);
      }

      // 升级信息
      let upgrade = null;
      if (known) {
        try {
          upgrade = dss.build.field(type, 'upgrade');
        } catch (err) {
          upgrade = null;
        }
      }
      if (upgrade && typeof upgrade === 'object') {
        const us = section('升级');
        const to = known ? dss.build.field(type, 'upgrade.to') : null;
        const cost = known ? dss.build.field(type, 'upgrade.cost') : {};
        us.appendChild(line('结果', to ? ('变为 ' + buildingName(to)) : '移除（修复完成）'));
        us.appendChild(line('材料', formatItems(cost)));
        us.appendChild(line('工期', (Number(known ? dss.build.field(type, 'upgrade.days') : 0) || 0) + ' 天'));
        us.appendChild(line('算力', formatNumber(Number(known ? dss.build.field(type, 'upgrade.tokens') : 0) || 0)));
        inspBodyEl.appendChild(us);
      }

      // 库存
      const inv = obj.inv && Array.isArray(obj.inv.items) ? obj.inv : null;
      if (inv) {
        let filled = 0;
        for (let i = 0; i < inv.items.length; i += 1) if (inv.items[i]) filled += 1;
        const is = section('库存（' + filled + '/' + inv.slots + ' 格）');
        let contents = {};
        try {
          contents = dss.item.contents(inv);
        } catch (err) {
          contents = {};
        }
        addChipRows(is, contents, '空');
        inspBodyEl.appendChild(is);
      }

      // 无人机占用（本区块）
      if (fleet.work && fleet.cargo) {
        const ds = section('无人机占用（本区块）');
        ds.appendChild(line('工程', '共 ' + fleet.work.total + ' · 占用 ' + fleet.work.used + ' · 空闲 ' + fleet.work.free));
        ds.appendChild(line('货运', '共 ' + fleet.cargo.total + ' · 占用 ' + fleet.cargo.used + ' · 空闲 ' + fleet.cargo.free));
        inspBodyEl.appendChild(ds);
      }

      // 操作按钮
      const actions = h('div', 'r2-base-actions');
      if (known) {
        const hasRecipe = !!recipe;
        const manualStopped = !!(obj.stop && obj.stop.manual === true);
        const maintainTask = tasks.some(function (t) { return t.kind === 'maintain'; });
        const upgradeTask = tasks.some(function (t) { return t.kind === 'upgrade'; });
        const hasUpgrade = upgrade && typeof upgrade === 'object';
        // 开工 / 收货 / 续产
        if (built) {
          if (job) {
            if (jobReady && obj.job) actions.appendChild(miniBtn('收货', function () { onCollect(hit); }));
            if (jobReady) {
              if (hasRecipe) actions.appendChild(miniBtn('收货并续产', function () { onOperate(hit); }));
            } else {
              const busyBtn = miniBtn('作业中…', null);
              busyBtn.disabled = true;
              actions.appendChild(busyBtn);
            }
          } else if (hasRecipe) {
            actions.appendChild(miniBtn('开工', function () { onOperate(hit); }));
          }
          // 停工 / 复工
          if (manualStopped) actions.appendChild(miniBtn('复工', function () { onStop(hit, false); }));
          else actions.appendChild(miniBtn('停工', function () { onStop(hit, true); }));
          // 维护
          if (hpMax > 0) {
            const mb = miniBtn(maintainTask ? '维护中…' : '维护', function () { onMaintain(hit); });
            mb.disabled = maintainTask;
            actions.appendChild(mb);
          }
          // 升级 / 修复
          if (hasUpgrade) {
            const to = dss.build.field(type, 'upgrade.to');
            let label = to ? ('升级为 ' + buildingName(to)) : '修复舱段';
            if (upgradeTask) label = to ? '升级中…' : '修复中…';
            let upgradeUnlocked = true;
            if (R2.base && isFn(R2.base.isUpgradeUnlocked)) {
              const u = callMaybe(R2.base, 'isUpgradeUnlocked', [type], 'base:isUpgradeUnlocked');
              if (u === false) upgradeUnlocked = false;
            }
            const ub = miniBtn(label, function () { onUpgrade(hit); });
            ub.disabled = upgradeTask || !upgradeUnlocked;
            ub.title = upgradeUnlocked ? '走 R1 升级 API（材料来自本区块虫洞核心）' : '科技尚未解锁该升级';
            actions.appendChild(ub);
          }
        }
        // 拆除
        if (dss.build.field(type, 'noRemove') !== true) {
          actions.appendChild(miniBtn('拆除', function () { onRemove(hit); }));
        }
        // 自动循环开关（R2.base 接管时）
        if (R2.base && isFn(R2.base.setAuto) && isFn(R2.base.isAuto)) {
          const on = auto.single === true;
          const ab = miniBtn(on ? '关闭自动循环' : '开启自动循环', function () { onAutoToggle(hit, !on); });
          ab.disabled = auto.globalOn === false;
          ab.title = auto.globalOn === false ? '自动循环全局开关已关闭' : '切换本建筑的自动循环';
          actions.appendChild(ab);
        }
      }
      if (actions.children.length > 0) inspBodyEl.appendChild(actions);

      // 拆除溢出的二次确认
      if (removeConfirm && removeConfirm.block === hit.block && removeConfirm.x === hit.x && removeConfirm.y === hit.y) {
        const cs = h('div', 'r2-base-confirm');
        cs.appendChild(h('div', null, '虫洞核心仓库放不下返还物：' + formatItems(removeConfirm.overflow) + '。确认销毁放不下的部分并拆除？'));
        const cbtn = h('div', 'r2-base-actions');
        cbtn.appendChild(miniBtn('确认销毁并拆除', function () { onConfirmRemove(hit); }));
        cbtn.appendChild(miniBtn('取消', function () { removeConfirm = null; refreshSelected(true); }));
        cs.appendChild(cbtn);
        inspBodyEl.appendChild(cs);
      }

      // 扫描阵列：同一天体上的隐藏区块
      if (known && built && dss.build.field(type, 'scan') === true) {
        const ss = section('扫描目标（同一天体）');
        const targets = hiddenSiblings(hit.block);
        if (targets.length === 0) {
          ss.appendChild(h('div', 'r2-base-muted', '没有可扫描的隐藏区块'));
        } else {
          const row = h('div', 'r2-base-scanrow');
          for (let i = 0; i < targets.length; i += 1) {
            const target = targets[i];
            let scanning = false;
            try {
              scanning = dss.task.all({ kind: 'scan' }).some(function (t) { return t.data && t.data.target === target.id; });
            } catch (err) {
              scanning = false;
            }
            const sb = miniBtn(scanning ? ('扫描中：' + target.name) : ('扫描 ' + target.name), function () { onScan(hit, target); });
            sb.disabled = scanning;
            row.appendChild(sb);
          }
          ss.appendChild(row);
        }
        inspBodyEl.appendChild(ss);
      }
    }

    // —— 操作（真实调用 R1 / R2 API） ——
    function onSelectRecipe(hit, info) {
      if (!R2.base || !isFn(R2.base.selectRecipe)) {
        flash('切换配方 API 不可用（R2.base.selectRecipe 不存在）');
        return;
      }
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      let res;
      try {
        res = R2.base.selectRecipe(addr, info.key);
      } catch (err) {
        flash('切换配方失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (!res || res.ok !== true) {
        flash('无法切换配方：' + reasonText(res || { reason: 'unknown_recipe' }));
        return;
      }
      let msg = '已切换配方：' + recipeTitle(info);
      let running = false;
      try {
        const g = buildingGet(addr);
        running = !!(g && g.obj && g.obj.job);
      } catch (err) {
        running = false;
      }
      if (running) msg += '（当前作业完成后自动循环按新配方生产）';
      flash(msg);
      refreshEverything();
    }

    function onSelectResearchLevel(level) {
      let res;
      let ok = true;
      let reason = '';
      try {
        if (R2.base && isFn(R2.base.setResearchDataLevel)) res = R2.base.setResearchDataLevel(level);
        else if (R2.tech && isFn(R2.tech.setResearchDataLevel)) res = callMaybe(R2.tech, 'setResearchDataLevel', [level], 'tech:setResearchDataLevel');
        else {
          flash('研究数据等级 API 不可用');
          return;
        }
      } catch (err) {
        flash('切换研究数据等级失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (res && typeof res === 'object' && res.ok === false) {
        ok = false;
        reason = res.reason || 'locked';
      } else if (res === false) {
        ok = false;
        reason = 'locked';
      }
      if (ok) flash('研究站生产等级已切换：研究数据 ' + (LEVEL_ROMAN[level] || level));
      else flash('无法切换研究数据等级：' + reasonText({ reason: reason }));
      refreshEverything();
    }

    function onOperate(hit) {
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      let res;
      try {
        res = dss.job.operate(addr);
      } catch (err) {
        flash('开工失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (res && res.ok) {
        let msg = '已开工';
        if (res.collected && Object.keys(res.collected).length > 0) msg += '，收货 ' + formatItems(res.collected);
        if (finite(res.end)) {
          let extra = '';
          try {
            extra = '，预计第 ' + res.end + ' 天' + (res.end <= dss.time.day ? '（已可收货）' : '完成');
          } catch (err) {
            extra = '';
          }
          msg += extra;
        }
        flash(msg);
      } else {
        let msg = '操作失败：' + reasonTextWithFleet(res, hit.block);
        if (res && res.collected && Object.keys(res.collected).length > 0) msg = '已收货 ' + formatItems(res.collected) + '；' + msg;
        flash(msg);
      }
      refreshEverything();
    }

    function onCollect(hit) {
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      let res;
      try {
        const g = buildingGet(addr);
        if (!g || !g.obj || !g.obj.job) {
          flash('没有可收货的作业');
          return;
        }
        res = dss.job.collectFrom(g);
      } catch (err) {
        flash('收货失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (res && res.ok) {
        flash(Object.keys(res.collected || {}).length > 0 ? ('已收货：' + formatItems(res.collected)) : '没有产出可收');
      } else {
        flash('收货失败：' + reasonTextWithFleet(res, hit.block));
      }
      refreshEverything();
    }

    function onStop(hit, on) {
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      let ok = false;
      try {
        ok = dss.build.setStop(addr, 'manual', on);
      } catch (err) {
        flash('切换停工失败：' + String(err && err.message ? err.message : err));
        return;
      }
      flash(ok ? (on ? '已手动停工' : '已手动复工') : '没有找到建筑');
      refreshEverything();
    }

    function onMaintain(hit) {
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      let res;
      try {
        res = dss.drone.maintain(addr);
      } catch (err) {
        flash('维护失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (res && res.ok) {
        flash('已派维护任务：' + res.task);
      } else {
        flash('无法维护：' + reasonTextWithFleet(res, hit.block));
      }
      refreshEverything();
    }

    function onUpgrade(hit) {
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      const from = coreOf(hit.block) || undefined;
      let res;
      try {
        res = dss.drone.upgrade(addr, from);
      } catch (err) {
        flash('升级失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (res && res.ok) {
        flash('已开始升级/修复：' + res.task);
      } else {
        flash('无法升级：' + reasonTextWithFleet(res, hit.block));
      }
      refreshEverything();
    }

    function onRemove(hit) {
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      let res;
      try {
        res = dss.build.remove(addr);
      } catch (err) {
        flash('拆除失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (res && res.ok) {
        let msg = '已拆除，返还：' + formatItems(res.returned);
        if (res.destroyed && Object.keys(res.destroyed).length > 0) msg += '；放不下已销毁：' + formatItems(res.destroyed);
        flash(msg);
        deselect();
        refreshEverything();
        return;
      }
      if (res && res.reason === 'overflow') {
        removeConfirm = { block: hit.block, x: hit.x, y: hit.y, overflow: res.overflow || {}, returns: res.returns || {} };
        flash('核心仓库放不下返还物，请确认是否销毁溢出部分。');
        refreshSelected(true);
        return;
      }
      flash('无法拆除：' + reasonTextWithFleet(res, hit.block));
    }

    function onConfirmRemove(hit) {
      if (!removeConfirm) return;
      const addr = { block: removeConfirm.block, x: removeConfirm.x, y: removeConfirm.y };
      let res;
      try {
        res = dss.build.remove(addr, { destroyOverflow: true });
      } catch (err) {
        flash('拆除失败：' + String(err && err.message ? err.message : err));
        return;
      }
      removeConfirm = null;
      if (res && res.ok) {
        let msg = '已拆除，返还：' + formatItems(res.returned);
        if (res.destroyed && Object.keys(res.destroyed).length > 0) msg += '；已销毁：' + formatItems(res.destroyed);
        flash(msg);
        deselect();
        refreshEverything();
      } else {
        flash('无法拆除：' + reasonTextWithFleet(res, hit.block));
        refreshSelected(true);
      }
    }

    function onAutoToggle(hit, on) {
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      let res;
      try {
        res = R2.base.setAuto(addr, on);
      } catch (err) {
        flash('切换自动循环失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (res === false || (res && res.ok === false)) flash('无法切换自动循环：' + (res && res.reason ? reasonTextWithFleet(res, hit.block) : '被拒绝'));
      else flash(on ? '已开启本建筑的自动循环' : '已关闭本建筑的自动循环');
      refreshEverything();
    }

    function onScan(hit, target) {
      const addr = { block: hit.block, x: hit.x, y: hit.y };
      let res;
      try {
        if (!dss.build || !isFn(dss.build.scan)) {
          flash('扫描 API 不可用');
          return;
        }
        res = dss.build.scan(addr, target.id);
      } catch (err) {
        flash('扫描失败：' + String(err && err.message ? err.message : err));
        return;
      }
      if (res && res.ok) flash('已开始扫描：' + target.name + '（' + res.task + '）');
      else flash('无法扫描：' + reasonTextWithFleet(res, hit.block));
      refreshEverything();
    }

    // —— 总刷新 ——
    function refreshEverything() {
      if (!active) return;
      try {
        refreshColonies();
        if (ensureCurrentBlock()) return;
        if (!currentBlock && !mapState) buildMap(null);
        refreshHud();
        refreshBuildList(false);
        refreshSelected(false);
        refreshMapBuildings(false);
        updateGhost();
        updateRing();
      } catch (err) {
        warnOnce('refresh', '刷新母港界面失败', err);
      }
    }

    function hardRefresh() {
      if (!active) return;
      clearFloorCache();
      cancelPlacement(false);
      selected = null;
      removeConfirm = null;
      lastInspSig = null;
      lastBuildSig = null;
      lastColonySig = null;
      lastMapTitleSig = null;
      lastLeaderSig = null;
      lastTimeSig = null;
      lastComputeSig = null;
      lastResourcesSig = null;
      let entries = [];
      try {
        entries = colonyEntries();
      } catch (err) {
        entries = [];
      }
      const target = pickBlock(entries);
      currentBlock = target;
      if (target) preferredBlock = target;
      buildMap(target);
      refreshColonies();
      refreshHud();
      refreshBuildList(true);
      refreshSelected(true);
      updateGhost();
    }

    function scheduleRefresh(hard) {
      if (!active) return;
      if (hard) refreshHard = true;
      if (refreshTimer) return;
      refreshTimer = setTimeout(function () {
        refreshTimer = 0;
        if (!active) return;
        const doHard = refreshHard;
        refreshHard = false;
        if (doHard) hardRefresh();
        else refreshEverything();
      }, 70);
    }

    // —— 事件绑定 ——
    function bindDssEvents() {
      if (!dss || !isFn(dss.on)) return;
      function on(name, fn) {
        dss.on(name, fn);
        bindings.push([name, fn]);
      }
      function simple() {
        return function () { scheduleRefresh(false); };
      }
      const events = [
        'day', 'month', 'year', 'speed',
        'build', 'buildready', 'buildstop', 'buildmaintain', 'buildupgrade', 'buildmove', 'buildcharge',
        'unbuild', 'placeopen', 'computespend', 'computeplan', 'overdraft', 'wormhole',
        'taskstart', 'taskdone', 'taskblocked', 'taskcancel',
        'jobstart', 'jobcollect', 'jobdone',
        'r2_research_start', 'r2_research_done', 'r2_research_cancel', 'r2_research_data_selected',
      ];
      for (let i = 0; i < events.length; i += 1) on(events[i], simple());
      on('load', function () { scheduleRefresh(true); });
      on('newgame', function () { scheduleRefresh(true); });
      on('blockremove', function () { scheduleRefresh(true); });
      on('placestate', function (p) {
        if (p && p.id === currentBlock && p.to !== 'open') scheduleRefresh(true);
        else scheduleRefresh(false);
      });
    }

    // —— 指针 / 键盘 / 缩放交互 ——
    function onPointerDown(ev) {
      if (!active || !mapState) return;
      if (ev.button !== 0 && ev.button !== 1) return;
      pointer = {
        id: ev.pointerId,
        button: ev.button,
        startX: ev.clientX,
        startY: ev.clientY,
        lastX: ev.clientX,
        lastY: ev.clientY,
        moved: false,
        pan: ev.button === 1,
      };
      try {
        viewport.setPointerCapture(ev.pointerId);
      } catch (err) {
        /* 某些浏览器不支持 pointer capture */
      }
      if (ev.button === 1) ev.preventDefault();
    }

    function onPointerMove(ev) {
      if (!active || !mapState) return;
      if (pointer && pointer.id === ev.pointerId) {
        const dx = ev.clientX - pointer.lastX;
        const dy = ev.clientY - pointer.lastY;
        if (!pointer.moved) {
          const tx = ev.clientX - pointer.startX;
          const ty = ev.clientY - pointer.startY;
          if (Math.abs(tx) + Math.abs(ty) > 5) {
            pointer.moved = true;
            if (pointer.button === 0 && !placementType) pointer.pan = true;
          }
        }
        if (pointer.moved && pointer.pan) {
          mapState.panX += dx;
          mapState.panY += dy;
          autoFit = false;
          clampPan();
          syncTransform();
          maybeCull();
        } else if (!pointer.pan) {
          updateHover(ev);
        }
        pointer.lastX = ev.clientX;
        pointer.lastY = ev.clientY;
        return;
      }
      updateHover(ev);
    }

    function onPointerUp(ev) {
      if (!pointer || pointer.id !== ev.pointerId) return;
      const p = pointer;
      pointer = null;
      try {
        viewport.releasePointerCapture(ev.pointerId);
      } catch (err) {
        /* 忽略 */
      }
      if (!active || !mapState) return;
      if (p.moved) {
        updateHover(ev);
        return;
      }
      if (p.button !== 0) return;
      const cell = cellAtEvent(ev);
      if (!cell) {
        updateHover(ev);
        return;
      }
      if (placementType) attemptPlaceAt(cell.x, cell.y);
      else selectAt(cell.x, cell.y);
      updateHover(ev);
    }

    function onPointerCancel(ev) {
      if (pointer && pointer.id === ev.pointerId) pointer = null;
    }

    function updateHover(ev) {
      if (!mapState) return;
      const cell = cellAtEvent(ev);
      if (!cell) {
        hoverCell = null;
        hoverKey = null;
        updateGhost();
        updateHoverStatus();
        return;
      }
      const key = cell.x + ',' + cell.y;
      if (key === hoverKey) return;
      hoverKey = key;
      hoverCell = cell;
      updateGhost();
      updateHoverStatus();
    }

    function onPointerLeave() {
      if (pointer) return;
      hoverCell = null;
      hoverKey = null;
      updateGhost();
      updateHoverStatus();
    }

    function onWheel(ev) {
      if (!active || !mapState) return;
      ev.preventDefault();
      zoomAt(ev.clientX, ev.clientY, ev.deltaY < 0 ? 1.15 : 1 / 1.15);
    }

    function onContextMenu(ev) {
      if (!active) return;
      ev.preventDefault();
      if (placementType) cancelPlacement(true);
      else if (selected) deselect();
    }

    function onKeyDown(ev) {
      if (!active) return;
      if (ev.key === 'Escape' || ev.key === 'Esc') {
        if (placementType) {
          cancelPlacement(true);
          ev.preventDefault();
        } else if (selected) {
          deselect();
          ev.preventDefault();
        }
      }
    }

    function onResize() {
      if (!active || !mapState) return;
      if (autoFit) {
        fitInitialView();
        renderTiles();
      } else {
        calcZooms();
        mapState.zoom = clampZoom(mapState.zoom);
        clampPan();
        syncTransform();
        maybeCull();
      }
      updateGhost();
      updateHoverStatus();
    }

    viewport.addEventListener('pointerdown', onPointerDown);
    viewport.addEventListener('pointermove', onPointerMove);
    viewport.addEventListener('pointerup', onPointerUp);
    viewport.addEventListener('pointercancel', onPointerCancel);
    viewport.addEventListener('pointerleave', onPointerLeave);
    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown);
    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined') {
      try {
        resizeObserver = new ResizeObserver(onResize);
        resizeObserver.observe(viewport);
      } catch (err) {
        resizeObserver = null;
      }
    }
    window.addEventListener('resize', onResize);

    // —— 启动 ——
    let argBlock = null;
    if (typeof arg === 'string') argBlock = arg;
    else if (arg && typeof arg === 'object' && typeof arg.block === 'string') argBlock = arg.block;
    if (argBlock) {
      preferredBlock = argBlock;
      currentBlock = null;
    }
    bindDssEvents();
    refreshColonies();
    if (!ensureCurrentBlock()) refreshEverything();
    tickTimer = setInterval(function () {
      if (!active) return;
      refreshHud();
      refreshBuildList(false);
      refreshSelected(false);
    }, 1000);

    return {
      leave: function () {
        if (!active) return;
        active = false;
        if (refreshTimer) clearTimeout(refreshTimer);
        if (flashTimer) clearTimeout(flashTimer);
        if (removeTimer) clearTimeout(removeTimer);
        if (tickTimer) clearInterval(tickTimer);
        if (tileRaf && isFn(globalThis.cancelAnimationFrame)) cancelAnimationFrame(tileRaf);
        refreshTimer = 0;
        flashTimer = 0;
        removeTimer = 0;
        tickTimer = 0;
        tileRaf = 0;
        pointer = null;
        for (let i = 0; i < bindings.length; i += 1) {
          try {
            dss.off(bindings[i][0], bindings[i][1]);
          } catch (err) {
            /* 忽略 */
          }
        }
        bindings.length = 0;
        viewport.removeEventListener('pointerdown', onPointerDown);
        viewport.removeEventListener('pointermove', onPointerMove);
        viewport.removeEventListener('pointerup', onPointerUp);
        viewport.removeEventListener('pointercancel', onPointerCancel);
        viewport.removeEventListener('pointerleave', onPointerLeave);
        viewport.removeEventListener('wheel', onWheel);
        viewport.removeEventListener('contextmenu', onContextMenu);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('resize', onResize);
        if (resizeObserver) {
          try {
            resizeObserver.disconnect();
          } catch (err) {
            /* 忽略 */
          }
        }
        mapState = null;
        lastInspSig = null;
        lastBuildSig = null;
        lastColonySig = null;
      },
    };
  }

  // ———————————————————————————— 屏幕登记与公开小工具 ————————————————————————————

  let activeController = null;

  function render(root, arg) {
    if (activeController) {
      activeController.leave();
      activeController = null;
    }
    activeController = createController(root, arg);
  }

  function leave() {
    if (activeController) {
      activeController.leave();
      activeController = null;
    }
  }

  R2.ui.baseUi = {
    version: 1,
    reasonText: reasonText,
    droneHintText: droneHintText,
    recipeAvailable: recipeAvailable,
    itemName: itemName,
    floorTile: floorTile,
    buildingImage: buildingImage,
    formatNumber: formatNumber,
    formatItems: formatItems,
    cultureName: cultureName,
  };

  R2.ui.register('base', {
    label: '母港',
    order: 10,
    render: render,
    leave: leave,
  });
})();
