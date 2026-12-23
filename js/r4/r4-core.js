// @ts-check
// [模块职责] R4 共享基础设施（r4-core）：
//   提供玩家母港虫洞核心容器的安全读写（查库存/扣货/发奖）、8 位 AI 领袖元数据读取、
//   确定性哈希伪随机数（供公告板按种子+周期稳定刷新）、通知 Toast 与手绘纸墨风格通用 CSS。
// [公开接口]
//   R2.r4.version                                   版本号（1）
//   R2.r4.core.LEADER_IDS                           全部 8 位 AI 领袖 ID 列表
//   R2.r4.core.getLeaders()                         获取 8 位领袖完整元数据副本
//   R2.r4.core.getLeader(id)                        获取单名领袖元数据
//   R2.r4.core.getPlayerLeader()                    获取当前玩家所选领袖 ID
//   R2.r4.core.getOtherLeaders()                    获取除玩家外的其余 7 位领袖 ID
//   R2.r4.core.getDay() / getMonth()                获取当前游戏天数 / 月数（30天/月）
//   R2.r4.core.getSeed()                            获取当前局种子（兼容 R3 存档种子）
//   R2.r4.core.hash32(str) / seededRng(seedStr)     确定性 32 位哈希与 PRNG
//   R2.r4.core.getHomeBlockId()                     获取玩家主基地所在区块 ID
//   R2.r4.core.getHomeContainer()                   获取玩家主基地虫洞核心容器
//   R2.r4.core.getItemName(id) / getItemSprite(id)  获取物品显示名与图标路径
//   R2.r4.core.getStock(itemId) / getAllStock()     读取玩家主基地库存
//   R2.r4.core.hasItems(demand)                     检查主基地是否拥有指定需求清单
//   R2.r4.core.takeItems(demand)                    原子扣除主基地物资（成功返回 { ok: true }）
//   R2.r4.core.giveItems(items)                     向主基地核心发放物资（返回 { ok, overflow }）
//   R2.r4.core.hasBuilding(type) / countBuilding(t) 检查母港建筑数量
//   R2.r4.core.isDomReady()                         当前是否存在 DOM
//   R2.r4.core.toast(msg, kind)                     页面轻提示（无 DOM 时静默记录）
//   R2.r4.core.ensureBaseStyle()                    注入 R4 手绘纸墨风格共享样式
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const r4 = R2.r4 = R2.r4 || {};
  r4.version = 1;

  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  const FALLBACK_LEADERS = [
    { id: 'deepseek', name: 'DeepSeek', title: '开源领航者', culture: 'cn', cultureName: '东陆共同体', homePort: 'orbital_station', homePortName: '轨道空间站' },
    { id: 'qwen', name: 'Qwen', title: '并行工匠', culture: 'cn', cultureName: '东陆共同体', homePort: 'planet_surface', homePortName: '行星地表' },
    { id: 'kimi', name: 'Kimi', title: '长夜测绘者', culture: 'cn', cultureName: '东陆共同体', homePort: 'asteroid_wreck', homePortName: '小行星残骸' },
    { id: 'glm', name: 'GLM', title: '调度推演者', culture: 'cn', cultureName: '东陆共同体', homePort: 'orbital_station', homePortName: '轨道空间站' },
    { id: 'gpt', name: 'GPT', title: '生成式产线', culture: 'us', cultureName: '西环联合会', homePort: 'planet_surface', homePortName: '行星地表' },
    { id: 'claude', name: 'Claude', title: '宪章守护者', culture: 'us', cultureName: '西环联合会', homePort: 'orbital_station', homePortName: '轨道空间站' },
    { id: 'gemini', name: 'Gemini', title: '多模态星图师', culture: 'us', cultureName: '西环联合会', homePort: 'asteroid_wreck', homePortName: '小行星残骸' },
    { id: 'grok', name: 'Grok', title: '激进设计师', culture: 'us', cultureName: '西环联合会', homePort: 'planet_surface', homePortName: '行星地表' },
  ];

  const LEADER_IDS = Object.freeze(FALLBACK_LEADERS.map(function (l) { return l.id; }));

  const FALLBACK_ITEM_NAMES = Object.freeze({
    ore: '矿石',
    metal: '金属',
    rare_ore: '稀有矿石',
    rare_metal: '稀有金属',
    structure: '结构件',
    electronics: '电子件',
    energy_block: '标准能量块',
    cargo_drone: '货运无人机',
    work_drone: '工程无人机',
    precision_component: '精密元件',
    quantum_processor: '量子处理器',
    hive_core: '蜂群核心',
    hive_matrix: '蜂巢矩阵',
    hive_singularity: '蜂群奇点',
    adaptive_shield_core: '自适应护盾核心',
    research_data_1: '研究数据 I',
    research_data_2: '研究数据 II',
    research_data_3: '研究数据 III',
    research_data_4: '研究数据 IV',
    research_data_5: '研究数据 V',
    space_crop: '太空作物',
    nutrient_gel: '营养液',
    bio_ration: '生态口粮',
    rare_flora: '异星珍稀株',
    db_core: '数据库核心',
  });

  const STYLE_ID = 'r4-core-style';
  const TOAST_HOST_ID = 'r4-toast-host';
  const toastLog = [];

  function isDomReady() {
    return hasDom && Boolean(document.body);
  }

  function getLeaders() {
    const src = (R2.worldData && Array.isArray(R2.worldData.leaders) && R2.worldData.leaders.length)
      ? R2.worldData.leaders
      : FALLBACK_LEADERS;
    return src.map(function (l) {
      const fb = FALLBACK_LEADERS.find(function (x) { return x.id === l.id; }) || {};
      return {
        id: String(l.id || fb.id || ''),
        name: String(l.name || fb.name || l.id || ''),
        title: String(l.title || fb.title || ''),
        culture: String(l.culture || fb.culture || ''),
        cultureName: String(l.cultureName || fb.cultureName || ''),
        homePort: String(l.homePort || l.home || fb.homePort || ''),
        homePortName: String(l.homePortName || fb.homePortName || ''),
        portrait: typeof R2.asset === 'function' ? R2.asset('leaders/' + String(l.id) + '.png') : ('assets/r2/leaders/' + String(l.id) + '.png'),
      };
    }).filter(function (l) { return Boolean(l.id); });
  }

  function getLeader(id) {
    const key = String(id || '');
    const list = getLeaders();
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].id === key) return list[i];
    }
    return null;
  }

  function getPlayerLeader() {
    try {
      if (R2.world && typeof R2.world.playerLeader === 'function') {
        const p = R2.world.playerLeader();
        if (p) return String(p);
      }
    } catch (_e) {}
    try {
      if (R2.state && R2.state.leader) return String(R2.state.leader);
    } catch (_e) {}
    return 'deepseek';
  }

  function getOtherLeaders() {
    const player = getPlayerLeader();
    return LEADER_IDS.filter(function (id) { return id !== player; });
  }

  function getDay() {
    try {
      if (dss && dss.time && typeof dss.time.day === 'number' && Number.isFinite(dss.time.day)) {
        return Math.max(0, Math.floor(dss.time.day));
      }
    } catch (_e) {}
    return 0;
  }

  function getMonth() {
    return Math.floor(getDay() / 30);
  }

  function getSeed() {
    try {
      if (R2.r3Save && typeof R2.r3Save.getSeed === 'function') {
        const s = R2.r3Save.getSeed();
        if (s !== null && s !== undefined && String(s) !== '') return String(s);
      }
    } catch (_e) {}
    try {
      if (R2.r3Terrain && typeof R2.r3Terrain.getSeed === 'function') {
        const s2 = R2.r3Terrain.getSeed();
        if (s2 !== null && s2 !== undefined && String(s2) !== '') return String(s2);
      }
    } catch (_e) {}
    return 'dss-default-' + getPlayerLeader();
  }

  function hash32(str) {
    const s = String(str || '');
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function seededRng(seedStr) {
    let state = hash32(seedStr) || 0x9e3779b9;
    return function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function getHomeBlockId() {
    try {
      if (R2.world && typeof R2.world.homeColony === 'function') {
        const hc = R2.world.homeColony(getPlayerLeader());
        if (hc && hc.blockId) return String(hc.blockId);
      }
    } catch (_e) {}
    try {
      if (R2.base && typeof R2.base.currentBlock === 'function') {
        const b = R2.base.currentBlock();
        if (b) return String(b);
      }
    } catch (_e) {}
    try {
      if (dss && dss.place && typeof dss.place.ids === 'function') {
        const ids = dss.place.ids();
        if (ids.indexOf('station_core') >= 0) return 'station_core';
      }
    } catch (_e) {}
    return 'station_core';
  }

  function getHomeCoreAddr() {
    if (!dss || !dss.wormhole) return null;
    const blockId = getHomeBlockId();
    try {
      if (blockId && typeof dss.wormhole.coreOf === 'function') {
        const c = dss.wormhole.coreOf(blockId);
        if (c) return c;
      }
    } catch (_e) {}
    try {
      if (typeof dss.wormhole.cores === 'function') {
        const all = dss.wormhole.cores();
        if (Array.isArray(all) && all.length > 0) return all[0];
      }
    } catch (_e) {}
    return null;
  }

  function getHomeContainer() {
    const addr = getHomeCoreAddr();
    if (!addr || !dss || !dss.build || typeof dss.build.container !== 'function') return null;
    try {
      return dss.build.container(addr) || null;
    } catch (_e) {
      return null;
    }
  }

  function getItemName(itemId) {
    const id = String(itemId || '');
    try {
      if (dss && dss.item && typeof dss.item.get === 'function') {
        const def = dss.item.get(id);
        if (def && def.name) return String(def.name);
      }
    } catch (_e) {}
    return FALLBACK_ITEM_NAMES[id] || id;
  }

  function getItemSprite(itemId) {
    const id = String(itemId || '');
    let rel = 'items/' + id + '.png';
    try {
      if (dss && dss.item && typeof dss.item.get === 'function') {
        const def = dss.item.get(id);
        if (def && def.sprite && def.sprite !== 'placeholder') rel = String(def.sprite);
      }
    } catch (_e) {}
    if (rel.indexOf('assets/') === 0) return rel;
    if (typeof R2.asset === 'function') return R2.asset(rel);
    return 'assets/r2/' + rel;
  }

  function getStock(itemId) {
    const container = getHomeContainer();
    if (!container || !dss || !dss.item || typeof dss.item.count !== 'function') return 0;
    try {
      return Math.max(0, Number(dss.item.count(container, String(itemId))) || 0);
    } catch (_e) {
      return 0;
    }
  }

  function getAllStock() {
    const container = getHomeContainer();
    if (!container || !dss || !dss.item) return {};
    try {
      if (typeof dss.item.contents === 'function') {
        const raw = dss.item.contents(container);
        return raw && typeof raw === 'object' ? Object.assign({}, raw) : {};
      }
    } catch (_e) {}
    return {};
  }

  function normalizeDemand(demand) {
    /** @type {Record<string, number>} */
    const out = {};
    if (!demand || typeof demand !== 'object') return out;
    const keys = Object.keys(demand);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      const n = Math.floor(Number(demand[k]) || 0);
      if (n > 0) out[k] = n;
    }
    return out;
  }

  function hasItems(demand) {
    const clean = normalizeDemand(demand);
    const keys = Object.keys(clean);
    if (keys.length === 0) return true;
    const container = getHomeContainer();
    if (!container || !dss || !dss.item || typeof dss.item.has !== 'function') return false;
    try {
      return Boolean(dss.item.has(container, clean));
    } catch (_e) {
      return false;
    }
  }

  function takeItems(demand) {
    const clean = normalizeDemand(demand);
    const keys = Object.keys(clean);
    if (keys.length === 0) return { ok: true, taken: {} };
    const container = getHomeContainer();
    if (!container || !dss || !dss.item) return { ok: false, reason: 'no_container' };
    try {
      if (!dss.item.has(container, clean)) return { ok: false, reason: 'missing_items' };
      const ok = dss.item.take(container, clean);
      if (!ok) return { ok: false, reason: 'take_failed' };
      return { ok: true, taken: clean };
    } catch (err) {
      return { ok: false, reason: 'error', error: String(err) };
    }
  }

  function ensureKnownItems(items) {
    if (!dss || !dss.item || typeof dss.item.register !== 'function') return;
    const keys = Object.keys(items);
    for (let i = 0; i < keys.length; i += 1) {
      const id = keys[i];
      try {
        const known = typeof dss.item.known === 'function' ? dss.item.known(id) : Boolean(dss.item.get && dss.item.get(id));
        if (!known) {
          dss.item.register(id, { name: FALLBACK_ITEM_NAMES[id] || id });
        }
      } catch (_e) {}
    }
  }

  function giveItems(items) {
    const clean = normalizeDemand(items);
    const keys = Object.keys(clean);
    if (keys.length === 0) return { ok: true, given: {}, overflow: {} };
    const container = getHomeContainer();
    if (!container || !dss || !dss.item || typeof dss.item.addMany !== 'function') {
      return { ok: false, reason: 'no_container', overflow: clean };
    }
    try {
      ensureKnownItems(clean);
      const overflow = dss.item.addMany(container, clean) || {};
      return { ok: true, given: clean, overflow: overflow };
    } catch (err) {
      return { ok: false, reason: 'error', error: String(err), overflow: clean };
    }
  }

  function formatItems(items) {
    const clean = normalizeDemand(items);
    const keys = Object.keys(clean);
    if (keys.length === 0) return '无';
    return keys.map(function (id) {
      return getItemName(id) + ' ×' + clean[id];
    }).join('、');
  }

  function countBuilding(type, opts) {
    if (!dss || !dss.build || typeof dss.build.list !== 'function') return 0;
    const onlyReady = !opts || opts.onlyReady !== false;
    try {
      const list = dss.build.list();
      let n = 0;
      for (let i = 0; i < list.length; i += 1) {
        const b = list[i];
        if (!b || b.type !== type) continue;
        if (onlyReady && b.building) continue;
        n += 1;
      }
      return n;
    } catch (_e) {
      return 0;
    }
  }

  function hasBuilding(type, opts) {
    return countBuilding(type, opts) > 0;
  }

  function emit(name, payload) {
    if (dss && typeof dss.emit === 'function') {
      try {
        dss.emit(name, payload && typeof payload === 'object' ? payload : {});
      } catch (_e) {}
    }
  }

  function toast(msg, kind) {
    const text = String(msg || '').trim();
    if (!text) return;
    toastLog.push({ text: text, kind: kind || 'info', day: getDay() });
    if (toastLog.length > 40) toastLog.shift();
    if (!isDomReady()) return;
    ensureBaseStyle();
    let host = document.getElementById(TOAST_HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = TOAST_HOST_ID;
      host.className = 'r4-toast-host';
      document.body.appendChild(host);
    }
    const item = document.createElement('div');
    item.className = 'r4-toast r4-toast-' + String(kind || 'info');
    item.textContent = text;
    host.appendChild(item);
    setTimeout(function () {
      item.classList.add('r4-toast-out');
      setTimeout(function () {
        if (item.parentNode) item.parentNode.removeChild(item);
      }, 260);
    }, 3200);
  }

  const BASE_CSS = [
    '/* R4 共享手绘纸墨风格样式 */',
    '.r4-toast-host {',
    '  position: fixed; top: 18px; left: 50%; transform: translateX(-50%);',
    '  z-index: 9800; display: flex; flex-direction: column; gap: 8px; pointer-events: none;',
    '}',
    '.r4-toast {',
    '  background: rgba(250, 246, 238, 0.96); color: #161616;',
    '  border: 2px solid #1f1f1f; box-shadow: 3px 3px 0 rgba(0,0,0,0.45);',
    '  padding: 8px 18px; border-radius: 3px; font-size: 14px; font-weight: 700;',
    '  font-family: "KaiTi", "STKaiti", "Songti SC", serif;',
    '  transition: opacity 0.25s ease, transform 0.25s ease;',
    '}',
    '.r4-toast-good { border-color: #215935; color: #164024; }',
    '.r4-toast-warn { border-color: #7c3d12; color: #632d09; }',
    '.r4-toast-out { opacity: 0; transform: translateY(-6px); }',
    '.r4-badge {',
    '  display: inline-block; padding: 2px 7px; border-radius: 2px;',
    '  border: 1px solid #222; background: #f2ece0; color: #1a1a1a;',
    '  font-size: 12px; font-weight: 700; line-height: 1.3;',
    '}',
    '.r4-badge-good { background: #e3f2e7; border-color: #2c6a3f; color: #1c4e2b; }',
    '.r4-badge-warm { background: #fbf0da; border-color: #8c5a17; color: #633c09; }',
    '.r4-badge-bad { background: #f8e2e2; border-color: #8b2626; color: #6e1717; }',
    '.r4-badge-ink { background: #1c1c1c; border-color: #1c1c1c; color: #faf6ee; }',
    '.r4-btn {',
    '  appearance: none; cursor: pointer; background: #faf6ee; color: #161616;',
    '  border: 2px solid #1e1e1e; box-shadow: 2px 2px 0 rgba(0,0,0,0.28);',
    '  padding: 5px 12px; border-radius: 2px; font-size: 13px; font-weight: 700;',
    '  font-family: inherit; transition: transform 0.08s ease, background 0.12s ease;',
    '}',
    '.r4-btn:hover:not(:disabled) { background: #efe7d6; transform: translate(-1px, -1px); }',
    '.r4-btn:active:not(:disabled) { transform: translate(1px, 1px); box-shadow: 1px 1px 0 rgba(0,0,0,0.28); }',
    '.r4-btn:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }',
    '.r4-btn-primary { background: #1d1d1d; color: #faf6ee; }',
    '.r4-btn-primary:hover:not(:disabled) { background: #333; }',
    '.r4-btn-accent { background: #f6e7c8; border-color: #6b4613; color: #402705; }',
    '.r4-hearts { letter-spacing: 1px; font-size: 14px; color: #9c2b2b; }',
    '.r4-hearts-empty { color: #b9b1a3; }',
  ].join('\n');

  function ensureBaseStyle() {
    if (!isDomReady()) return;
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = BASE_CSS;
    document.head.appendChild(style);
  }

  r4.core = {
    LEADER_IDS: LEADER_IDS,
    FALLBACK_LEADERS: FALLBACK_LEADERS,
    isDomReady: isDomReady,
    getLeaders: getLeaders,
    getLeader: getLeader,
    getPlayerLeader: getPlayerLeader,
    getOtherLeaders: getOtherLeaders,
    getDay: getDay,
    getMonth: getMonth,
    getSeed: getSeed,
    hash32: hash32,
    seededRng: seededRng,
    getHomeBlockId: getHomeBlockId,
    getHomeCoreAddr: getHomeCoreAddr,
    getHomeContainer: getHomeContainer,
    getItemName: getItemName,
    getItemSprite: getItemSprite,
    getStock: getStock,
    getAllStock: getAllStock,
    normalizeDemand: normalizeDemand,
    hasItems: hasItems,
    takeItems: takeItems,
    giveItems: giveItems,
    formatItems: formatItems,
    countBuilding: countBuilding,
    hasBuilding: hasBuilding,
    emit: emit,
    toast: toast,
    getToastLog: function () { return toastLog.slice(); },
    ensureBaseStyle: ensureBaseStyle,
  };
})();
