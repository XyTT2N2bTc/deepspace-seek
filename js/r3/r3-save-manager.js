// @ts-check
// [模块职责] R3 扩展（r3-save-manager）：完整的存档管理系统——
//   1. 自动存档：按游戏内天数间隔（默认每 10 天）自动写入滚动快照（默认保留 5 条），开关与间隔可调，读档/回档/重开前自动留备份；
//   2. 多槽位存档与切换：4 个手动槽位（slot_1..slot_4）+ 快速存档槽（quick），支持自定义命名、切换读取、删除与保留存档新开一局；
//   3. 回档与快捷键：一键回档到任意历史快照或快速读档，F5 快速存档、F9 快速读档/回档、Esc 关闭存档面板；
//   4. 存档种子显示与特定种子开局：记录并展示每条存档的星图种子（支持复制与同种子重开），在领袖选择页注入种子输入栏（支持数字或文字哈希）；
//   5. AI 追帧结算：存档时一并打包各 AI 真实实例状态；读档/回档后重建并分片异步追帧至当前天数，也可在弹窗内查看各 AI 天数进度并手动追帧结算。
// [公开接口]
//   R2.r3Save.version                  版本号（2）
//   R2.r3Save.getMeta()                返回元数据副本
//   R2.r3Save.listSlots()              返回 4 个固定手动槽位（及 quick 槽，若存在）
//   R2.r3Save.listHistory()            返回滚动自动存档/备份快照列表（最新在前）
//   R2.r3Save.saveSlot(slotId, name)   保存到指定槽位并同步 dss_save
//   R2.r3Save.renameSlot(slotId, name) 重命名手动槽位
//   R2.r3Save.deleteSlot(slotId)       删除手动槽位及其数据
//   R2.r3Save.deleteHistory(id)        删除指定历史快照及其数据
//   R2.r3Save.createSnapshot(k, label) 创建自动/备份快照（kind: 'auto' | 'guard'）
//   R2.r3Save.loadById(id, opts)       读取并恢复指定槽位或历史快照（含 AI 状态重建追帧）
//   R2.r3Save.quickSave()              快速存档（F5）
//   R2.r3Save.quickLoad()              快速读档（F9，优先读 quick 槽，否则读最新历史）
//   R2.r3Save.rollbackLatest()         回档到最近一条不同天数的历史快照（否则最新一条）
//   R2.r3Save.startNewRun()            保留全部手动槽与历史，清空当前局并返回领袖选择页
//   R2.r3Save.setAutosave(patch)       配置自动存档 { enabled, intervalDays, maxHistory }
//   R2.r3Save.parseSeedInput(raw)      将数字或文字解析为 uint32 种子（空串返回 null）
//   R2.r3Save.currentSeed()            读取当前局星图种子（无局返回 null）
//   R2.r3Save.setPendingSeed(raw)      设置下次开局种子
//   R2.r3Save.getPendingSeed()         读取当前待生效种子
//   R2.r3Save.startWithSeed(seedVal)   带着指定种子返回领袖选择页重开
//   R2.r3Save.getAiStatus()            查询各活跃 AI 实例的天数同步进度
//   R2.r3Save.catchUpAI(opts)          分片异步执行 AI 追帧结算
//   R2.r3Save.openModal() / closeModal() / toggleModal() / isModalOpen()
// [存储结构]
//   元数据：localStorage['dss_r3_saves_meta']
//   存档体：localStorage['dss_r3_save_blob_' + id]（{ __r3Pack: 1, root, aiStates }；向下兼容纯 root JSON）
//   默认槽：localStorage['dss_save'] 始终保持纯 root JSON，兼容 R1 dss.save.load()
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  const META_KEY = 'dss_r3_saves_meta';
  const BLOB_PREFIX = 'dss_r3_save_blob_';
  const MANUAL_SLOT_IDS = ['slot_1', 'slot_2', 'slot_3', 'slot_4'];
  const DEFAULT_SLOT_NAMES = {
    slot_1: '存档槽 1',
    slot_2: '存档槽 2',
    slot_3: '存档槽 3',
    slot_4: '存档槽 4',
    quick: '快速存档',
  };

  let snapSeq = 1;
  let lastAutosaveDay = -1;
  let toastTimer = 0;

  let pendingSeed = { raw: '', seed: null };
  let worldStartWrapped = false;
  let uiShowWrapped = false;

  let catchingUp = false;
  /** @type {Promise<any> | null} */
  let activeCatchUpPromise = null;

  /** @type {any} */
  let modalEl = null;
  /** @type {any} */
  let fabEl = null;
  /** @type {any} */
  let toastEl = null;

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (err) {
      return null;
    }
    return null;
  }

  function lsGet(key) {
    const st = getStorage();
    if (!st) return null;
    try {
      return st.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function lsSet(key, val) {
    const st = getStorage();
    if (!st) return { ok: false, reason: 'no_storage' };
    try {
      st.setItem(key, val);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: 'quota', err };
    }
  }

  function lsRemove(key) {
    const st = getStorage();
    if (!st) return false;
    try {
      st.removeItem(key);
      return true;
    } catch (err) {
      return false;
    }
  }

  // —— 种子工具 ——

  /**
   * 将输入字符串/数字规范化为 uint32 种子。空串或空白返回 null（表示随机）。
   * @param {any} raw
   * @returns {number | null}
   */
  function parseSeedInput(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n)) return (n >>> 0);
    }
    // 文字种子使用确定性 FNV-1a 32 位哈希
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function currentSeed() {
    try {
      if (R2.world && typeof R2.world.map === 'function') {
        const m = R2.world.map();
        if (m && typeof m.seed === 'number' && Number.isFinite(m.seed)) {
          return (m.seed >>> 0);
        }
      }
      if (R2.world && typeof R2.world.state === 'function') {
        const st = R2.world.state();
        if (st && typeof st.seed === 'number' && Number.isFinite(st.seed)) {
          return (st.seed >>> 0);
        }
      }
    } catch (err) {
      return null;
    }
    return null;
  }

  function setPendingSeed(raw) {
    const s = raw === null || raw === undefined ? '' : String(raw);
    const parsed = parseSeedInput(s);
    pendingSeed = { raw: s, seed: parsed };
    return { raw: pendingSeed.raw, seed: pendingSeed.seed };
  }

  function getPendingSeed() {
    return { raw: pendingSeed.raw, seed: pendingSeed.seed };
  }

  function wrapWorldStart() {
    if (worldStartWrapped) return;
    if (!R2.world || typeof R2.world.start !== 'function') return;
    const oldStart = R2.world.start;
    R2.world.start = function (leaderId, mapSize, opts) {
      const hasExplicitSeed = opts && typeof opts === 'object' && Number.isInteger(opts.seed);
      let nextOpts = opts;
      let usedPending = false;
      if (!hasExplicitSeed && pendingSeed.seed !== null) {
        nextOpts = Object.assign({}, opts && typeof opts === 'object' ? opts : {}, { seed: pendingSeed.seed });
        usedPending = true;
      }
      const res = oldStart.call(this, leaderId, mapSize, nextOpts);
      if (usedPending && res !== false && !(res && res.ok === false)) {
        pendingSeed = { raw: '', seed: null };
      }
      return res;
    };
    worldStartWrapped = true;
  }

  // —— 元数据与存档打包 ——

  function defaultMeta() {
    return {
      version: 1,
      activeSlotId: null,
      autosave: {
        enabled: true,
        intervalDays: 10,
        maxHistory: 5,
      },
      slots: [],
      history: [],
    };
  }

  function normalizeMeta(raw) {
    const base = defaultMeta();
    if (!raw || typeof raw !== 'object') return base;
    if (typeof raw.activeSlotId === 'string') base.activeSlotId = raw.activeSlotId;
    if (raw.autosave && typeof raw.autosave === 'object') {
      if (typeof raw.autosave.enabled === 'boolean') base.autosave.enabled = raw.autosave.enabled;
      const iv = Math.round(Number(raw.autosave.intervalDays));
      if (Number.isFinite(iv) && iv >= 1 && iv <= 360) base.autosave.intervalDays = iv;
      const mh = Math.round(Number(raw.autosave.maxHistory));
      if (Number.isFinite(mh) && mh >= 1 && mh <= 10) base.autosave.maxHistory = mh;
    }
    if (Array.isArray(raw.slots)) base.slots = raw.slots.filter(function (s) { return s && typeof s.id === 'string'; });
    if (Array.isArray(raw.history)) base.history = raw.history.filter(function (h) { return h && typeof h.id === 'string'; });
    return base;
  }

  function loadMeta() {
    const raw = lsGet(META_KEY);
    if (!raw) return defaultMeta();
    try {
      return normalizeMeta(JSON.parse(raw));
    } catch (err) {
      return defaultMeta();
    }
  }

  function saveMeta(meta) {
    return lsSet(META_KEY, JSON.stringify(meta));
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function getSaveKey() {
    return dss && dss.cfg && dss.cfg.saveKey ? dss.cfg.saveKey : 'dss_save';
  }

  function hasActiveGame() {
    try {
      if (R2.world && typeof R2.world.hasGame === 'function') {
        return !!R2.world.hasGame();
      }
      if (R2.world && typeof R2.world.playerLeader === 'function') {
        return !!R2.world.playerLeader();
      }
    } catch (err) {
      // ignore
    }
    return !!(R2.state && R2.state.leader);
  }

  function currentLeaderInfo() {
    let leaderId = '';
    try {
      if (R2.world && typeof R2.world.playerLeader === 'function') {
        leaderId = String(R2.world.playerLeader() || '');
      }
    } catch (err) {
      leaderId = '';
    }
    if (!leaderId && R2.state && R2.state.leader) {
      leaderId = String(R2.state.leader);
    }
    let leaderName = leaderId || '未知领袖';
    try {
      if (leaderId && R2.world && typeof R2.world.leaderInfo === 'function') {
        const info = R2.world.leaderInfo(leaderId);
        if (info && info.name) leaderName = String(info.name);
      }
    } catch (err) {
      // ignore
    }
    return { leaderId, leaderName };
  }

  function leaderDisplayName(id) {
    try {
      if (R2.world && typeof R2.world.leaderInfo === 'function') {
        const info = R2.world.leaderInfo(id);
        if (info && info.name) return String(info.name);
      }
    } catch (err) {
      // ignore
    }
    return String(id || '');
  }

  function currentTimeInfo() {
    let day = 0;
    let dateStr = '';
    try {
      if (dss && dss.time) {
        day = Number(dss.time.day) || 0;
        if (typeof dss.time.format === 'function') {
          dateStr = String(dss.time.format(day) || '');
        }
      }
    } catch (err) {
      // ignore
    }
    return { day, dateStr };
  }

  function getActiveAiLeaders() {
    try {
      if (!R2.world || typeof R2.world.activeLeaders !== 'function') return [];
      const player = typeof R2.world.playerLeader === 'function' ? R2.world.playerLeader() : null;
      return R2.world.activeLeaders().filter(function (id) { return id && id !== player; });
    } catch (err) {
      return [];
    }
  }

  function collectAiStates() {
    /** @type {Record<string, string>} */
    const out = {};
    const aiLeaders = getActiveAiLeaders();
    for (let i = 0; i < aiLeaders.length; i += 1) {
      const id = aiLeaders[i];
      let saved = null;
      try {
        const inst = R2.ai && typeof R2.ai.get === 'function' ? R2.ai.get(id) : null;
        if (inst && inst.win && inst.win.dss && inst.win.dss.save && typeof inst.win.dss.save.dump === 'function') {
          saved = JSON.stringify(inst.win.dss.save.dump());
        }
      } catch (err) {
        saved = null;
      }
      if (!saved) {
        saved = lsGet('__r2_ai_' + id + '__dss_save');
      }
      if (saved) {
        out[id] = saved;
      }
    }
    return out;
  }

  function packBlob(root, aiStates) {
    return JSON.stringify({
      __r3Pack: 1,
      root,
      aiStates: aiStates && typeof aiStates === 'object' ? aiStates : {},
    });
  }

  function unpackBlob(raw) {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.__r3Pack === 1 && parsed.root && typeof parsed.root === 'object') {
      return {
        root: parsed.root,
        aiStates: parsed.aiStates && typeof parsed.aiStates === 'object' ? parsed.aiStates : {},
      };
    }
    return { root: parsed, aiStates: null };
  }

  function captureEntry(id, kind, name, rawPackedJson) {
    const leader = currentLeaderInfo();
    const time = currentTimeInfo();
    return {
      id,
      kind,
      name: String(name || DEFAULT_SLOT_NAMES[id] || id),
      day: time.day,
      dateStr: time.dateStr,
      seed: currentSeed(),
      leaderId: leader.leaderId,
      leaderName: leader.leaderName,
      savedAt: Date.now(),
      sizeBytes: rawPackedJson.length,
    };
  }

  function writeBlobWithRetry(id, rawJson, meta) {
    const key = BLOB_PREFIX + id;
    let res = lsSet(key, rawJson);
    let retries = 0;
    while (!res.ok && res.reason === 'quota' && retries < 3 && meta.history.length > 0) {
      retries += 1;
      const oldest = meta.history.pop();
      if (oldest && oldest.id) {
        lsRemove(BLOB_PREFIX + oldest.id);
      }
      saveMeta(meta);
      res = lsSet(key, rawJson);
    }
    return res;
  }

  function formatTime(ts) {
    if (!ts) return '—';
    try {
      const d = new Date(ts);
      const p = function (n) { return String(n).padStart(2, '0'); };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    } catch (err) {
      return '—';
    }
  }

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + ' MB';
    return (n / 1024).toFixed(1) + ' KB';
  }

  function showToast(msg, isError) {
    if (!hasDom || !document.body) return;
    ensureUi();
    if (!toastEl) return;
    toastEl.textContent = String(msg || '');
    toastEl.className = 'r3-save-toast show' + (isError ? ' err' : '');
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(function () {
      if (toastEl) toastEl.className = 'r3-save-toast';
      toastTimer = 0;
    }, 2600);
  }

  // —— AI 追帧结算 ——

  function getAiStatus() {
    const targetDay = currentTimeInfo().day;
    const aiLeaders = getActiveAiLeaders();
    const leaders = [];
    let maxBehind = 0;
    for (let i = 0; i < aiLeaders.length; i += 1) {
      const id = aiLeaders[i];
      const inst = R2.ai && typeof R2.ai.get === 'function' ? R2.ai.get(id) : null;
      const ready = !!(inst && inst.ready);
      let day = null;
      if (inst && inst.win && inst.win.dss && inst.win.dss.time) {
        day = Number(inst.win.dss.time.day);
        if (!Number.isFinite(day)) day = null;
      }
      const behindDays = day === null ? targetDay : Math.max(0, targetDay - day);
      if (behindDays > maxBehind) maxBehind = behindDays;
      leaders.push({
        id,
        name: leaderDisplayName(id),
        ready,
        day,
        behindDays,
      });
    }
    return {
      targetDay,
      leaders,
      maxBehind,
      anyBehind: maxBehind > 0,
      catchingUp,
    };
  }

  function delayZero() {
    return new Promise(function (resolve) {
      setTimeout(resolve, 0);
    });
  }

  /**
   * 异步分片执行 AI 追帧结算：可选先清空并带存档状态重建全部 AI iframe，
   * 然后按 chunkDays 天数分批调用 R2.ai.A(next) 直到与当前主时钟天数完全同步。
   * @param {{ recreate?: boolean, aiStates?: Record<string, string> | null, chunkDays?: number, onProgress?: (info: any) => void }} [opts]
   */
  function catchUpAI(opts) {
    if (catchingUp && activeCatchUpPromise) {
      return activeCatchUpPromise;
    }
    const o = opts && typeof opts === 'object' ? opts : {};
    const targetDay = currentTimeInfo().day;
    const aiLeaders = getActiveAiLeaders();
    if (!R2.ai || aiLeaders.length === 0) {
      return Promise.resolve({
        ok: true,
        targetDay,
        advancedDays: 0,
        status: getAiStatus(),
      });
    }

    catchingUp = true;
    const chunkDays = Math.max(1, Math.round(Number(o.chunkDays) || 10));

    activeCatchUpPromise = (async function () {
      let wasPaused = false;
      let temporarilyPaused = false;
      let minDay = targetDay;
      try {
        if (o.recreate) {
          if (typeof R2.ai.V === 'function') R2.ai.V();
          if (typeof R2.ai.K === 'function') R2.ai.K();
          if (typeof R2.ai.U === 'function') R2.ai.U();
          if (o.aiStates && typeof o.aiStates === 'object') {
            const keys = Object.keys(o.aiStates);
            for (let i = 0; i < keys.length; i += 1) {
              const id = keys[i];
              if (typeof o.aiStates[id] === 'string' && o.aiStates[id]) {
                lsSet('__r2_ai_' + id + '__dss_save', o.aiStates[id]);
              }
            }
          }
          if (typeof R2.ai.P === 'function') {
            await R2.ai.P(aiLeaders);
          }
        }

        const stBefore = getAiStatus();
        minDay = stBefore.leaders.reduce(function (acc, item) {
          const d = item.day === null ? 0 : item.day;
          return Math.min(acc, d);
        }, targetDay);

        if (minDay < targetDay && typeof R2.ai.A === 'function') {
          wasPaused = !!(dss && dss.time && dss.time.paused);
          if (!wasPaused && dss && dss.time && typeof dss.time.setPaused === 'function') {
            if (typeof dss.time.unlock === 'function') dss.time.unlock('pause');
            dss.time.setPaused(true);
            temporarilyPaused = true;
          }

          let cur = minDay;
          while (cur < targetDay) {
            const next = Math.min(targetDay, cur + chunkDays);
            R2.ai.A(next);
            cur = next;
            if (typeof o.onProgress === 'function') {
              try {
                o.onProgress({ currentDay: cur, targetDay });
              } catch (err) {
                // ignore
              }
            }
            showToast('AI 追帧结算中：第 ' + cur + ' / ' + targetDay + ' 天');
            if (isModalOpen()) renderModalContent();
            if (cur < targetDay) {
              await delayZero();
            }
          }
        }

        try {
          if (R2.world && typeof R2.world.victory === 'function') {
            const vic = R2.world.victory();
            if (vic && vic.gameOver && typeof R2.ai.B === 'function') {
              R2.ai.B(true);
            }
          }
        } catch (err) {
          // ignore
        }

        const advancedDays = Math.max(0, targetDay - minDay);
        showToast(advancedDays > 0
          ? ('AI 追帧结算完成（已同步至第 ' + targetDay + ' 天）')
          : ('AI 状态已是最新（第 ' + targetDay + ' 天）'));
        return {
          ok: true,
          targetDay,
          advancedDays,
          status: getAiStatus(),
        };
      } catch (err) {
        console.error('[R2.r3Save] AI 追帧结算失败', err);
        showToast('AI 追帧结算失败', true);
        return {
          ok: false,
          reason: 'catchup_error',
          error: String(err && err.message ? err.message : err),
        };
      } finally {
        if (temporarilyPaused && !wasPaused && dss && dss.time && typeof dss.time.setPaused === 'function') {
          dss.time.setPaused(false);
        }
        catchingUp = false;
        activeCatchUpPromise = null;
        if (isModalOpen()) renderModalContent();
      }
    })();

    return activeCatchUpPromise;
  }

  // —— 核心读写接口 ——

  function getMeta() {
    return clone(loadMeta());
  }

  function listSlots() {
    const meta = loadMeta();
    const byId = Object.create(null);
    for (let i = 0; i < meta.slots.length; i += 1) {
      byId[meta.slots[i].id] = meta.slots[i];
    }
    const out = [];
    for (let i = 0; i < MANUAL_SLOT_IDS.length; i += 1) {
      const id = MANUAL_SLOT_IDS[i];
      if (byId[id]) {
        out.push(Object.assign({ empty: false, active: meta.activeSlotId === id }, clone(byId[id])));
      } else {
        out.push({
          id,
          kind: 'manual',
          name: DEFAULT_SLOT_NAMES[id],
          empty: true,
          active: meta.activeSlotId === id,
        });
      }
    }
    if (byId.quick) {
      out.push(Object.assign({ empty: false, active: meta.activeSlotId === 'quick' }, clone(byId.quick)));
    }
    return out;
  }

  function listHistory() {
    const meta = loadMeta();
    return clone(meta.history);
  }

  function createSnapshot(kind, label) {
    if (!dss || !dss.save || typeof dss.save.dump !== 'function') {
      return { ok: false, reason: 'no_save_api' };
    }
    if (!getStorage()) {
      return { ok: false, reason: 'no_storage' };
    }
    let root;
    let rawPacked;
    try {
      root = dss.save.dump();
      const aiStates = collectAiStates();
      rawPacked = packBlob(root, aiStates);
    } catch (err) {
      return { ok: false, reason: 'dump_failed' };
    }
    const meta = loadMeta();
    const time = currentTimeInfo();
    const id = (kind === 'guard' ? 'guard_' : 'auto_') + time.day + '_' + Date.now() + '_' + (snapSeq++);
    const wrote = writeBlobWithRetry(id, rawPacked, meta);
    if (!wrote.ok) {
      return { ok: false, reason: wrote.reason || 'write_failed' };
    }
    const defaultLabel = kind === 'guard' ? '读档前备份' : ('自动存档 · 第 ' + time.day + ' 天');
    const entry = captureEntry(id, kind, label || defaultLabel, rawPacked);
    meta.history.unshift(entry);
    const maxH = Math.max(1, meta.autosave.maxHistory || 5);
    while (meta.history.length > maxH) {
      const removed = meta.history.pop();
      if (removed && removed.id) {
        lsRemove(BLOB_PREFIX + removed.id);
      }
    }
    saveMeta(meta);
    if (isModalOpen()) renderModalContent();
    return { ok: true, entry };
  }

  function saveSlot(slotId, customName) {
    if (!slotId || typeof slotId !== 'string') {
      return { ok: false, reason: 'bad_slot' };
    }
    if (!dss || !dss.save || typeof dss.save.dump !== 'function') {
      return { ok: false, reason: 'no_save_api' };
    }
    if (!getStorage()) {
      showToast('当前环境不支持 localStorage', true);
      return { ok: false, reason: 'no_storage' };
    }
    let root;
    let rawRoot;
    let rawPacked;
    try {
      root = dss.save.dump();
      rawRoot = JSON.stringify(root);
      const aiStates = collectAiStates();
      rawPacked = packBlob(root, aiStates);
    } catch (err) {
      showToast('存档序列化失败', true);
      return { ok: false, reason: 'dump_failed' };
    }

    const meta = loadMeta();
    const existingIdx = meta.slots.findIndex(function (s) { return s.id === slotId; });
    const existing = existingIdx >= 0 ? meta.slots[existingIdx] : null;
    const trimmed = customName !== undefined && customName !== null ? String(customName).trim() : '';
    const name = trimmed || (existing && existing.name) || DEFAULT_SLOT_NAMES[slotId] || slotId;

    const wrote = writeBlobWithRetry(slotId, rawPacked, meta);
    if (!wrote.ok) {
      showToast('存储空间不足，存档失败', true);
      return { ok: false, reason: wrote.reason || 'quota' };
    }

    const entry = captureEntry(slotId, slotId === 'quick' ? 'quick' : 'manual', name, rawPacked);
    if (existingIdx >= 0) {
      meta.slots[existingIdx] = entry;
    } else {
      meta.slots.push(entry);
    }
    meta.activeSlotId = slotId;
    saveMeta(meta);
    lsSet(getSaveKey(), rawRoot);

    if (typeof dss.emit === 'function') {
      try {
        dss.emit('save', { version: root.version, slotId });
      } catch (err) {
        // ignore
      }
    }
    showToast('已保存到「' + name + '」（第 ' + entry.day + ' 天）');
    if (isModalOpen()) renderModalContent();
    return { ok: true, entry };
  }

  function renameSlot(slotId, newName) {
    const trimmed = String(newName || '').trim();
    if (!trimmed) return { ok: false, reason: 'empty_name' };
    const meta = loadMeta();
    const entry = meta.slots.find(function (s) { return s.id === slotId; });
    if (!entry) return { ok: false, reason: 'not_found' };
    entry.name = trimmed.slice(0, 32);
    saveMeta(meta);
    showToast('已重命名为「' + entry.name + '」');
    if (isModalOpen()) renderModalContent();
    return { ok: true, entry };
  }

  function deleteSlot(slotId) {
    const meta = loadMeta();
    const idx = meta.slots.findIndex(function (s) { return s.id === slotId; });
    if (idx < 0) return { ok: false, reason: 'not_found' };
    const removed = meta.slots.splice(idx, 1)[0];
    if (meta.activeSlotId === slotId) meta.activeSlotId = null;
    lsRemove(BLOB_PREFIX + slotId);
    saveMeta(meta);
    showToast('已删除存档「' + (removed.name || slotId) + '」');
    if (isModalOpen()) renderModalContent();
    return { ok: true };
  }

  function deleteHistory(id) {
    const meta = loadMeta();
    const idx = meta.history.findIndex(function (h) { return h.id === id; });
    if (idx < 0) return { ok: false, reason: 'not_found' };
    meta.history.splice(idx, 1);
    lsRemove(BLOB_PREFIX + id);
    saveMeta(meta);
    showToast('已删除历史快照');
    if (isModalOpen()) renderModalContent();
    return { ok: true };
  }

  function findEntryById(meta, id) {
    for (let i = 0; i < meta.slots.length; i += 1) {
      if (meta.slots[i].id === id) return { kind: 'slot', entry: meta.slots[i] };
    }
    for (let i = 0; i < meta.history.length; i += 1) {
      if (meta.history[i].id === id) return { kind: 'history', entry: meta.history[i] };
    }
    return null;
  }

  function loadById(id, opts) {
    if (!id || typeof id !== 'string') return { ok: false, reason: 'bad_id' };
    if (!dss || !dss.save || typeof dss.save.restore !== 'function') {
      return { ok: false, reason: 'no_save_api' };
    }
    const raw = lsGet(BLOB_PREFIX + id);
    if (!raw) {
      showToast('找不到该存档数据', true);
      return { ok: false, reason: 'not_found' };
    }
    let unpacked;
    try {
      unpacked = unpackBlob(raw);
    } catch (err) {
      showToast('存档数据已损坏，无法读取', true);
      return { ok: false, reason: 'corrupt' };
    }
    const root = unpacked.root;
    if (typeof dss.save.wellFormed === 'function' && !dss.save.wellFormed(root)) {
      showToast('存档结构不合法，已拒绝读取', true);
      return { ok: false, reason: 'invalid' };
    }

    const metaBefore = loadMeta();
    const found = findEntryById(metaBefore, id);

    if (!(opts && opts.skipGuard === true) && hasActiveGame()) {
      createSnapshot('guard', '读档前备份');
    }

    const ok = dss.save.restore(root);
    if (!ok) {
      showToast('读档失败', true);
      return { ok: false, reason: 'restore_failed' };
    }

    lsSet(getSaveKey(), JSON.stringify(root));

    const metaAfter = loadMeta();
    if (found && found.kind === 'slot') {
      metaAfter.activeSlotId = id;
      saveMeta(metaAfter);
    }

    let leaderId = null;
    try {
      if (R2.world && typeof R2.world.playerLeader === 'function') {
        leaderId = R2.world.playerLeader();
      }
    } catch (err) {
      leaderId = null;
    }
    if (R2.state) R2.state.leader = leaderId || null;
    try {
      if (R2.bridge && typeof R2.bridge.syncPlayer === 'function') {
        R2.bridge.syncPlayer();
      }
    } catch (err) {
      // ignore
    }
    try {
      if (R2.gameover && typeof R2.gameover.close === 'function') {
        R2.gameover.close();
      }
    } catch (err) {
      // ignore
    }

    const t = currentTimeInfo();
    lastAutosaveDay = t.day;
    closeModal();

    if (R2.ui && typeof R2.ui.show === 'function' && R2.ui.screens) {
      if (leaderId && R2.ui.screens.base) {
        R2.ui.show('base');
      } else if (!leaderId && R2.ui.screens.leader) {
        R2.ui.show('leader');
      }
    }

    const label = found && found.entry && found.entry.name ? found.entry.name : id;
    showToast('已读取「' + label + '」（第 ' + t.day + ' 天）');

    const catchUpPromise = catchUpAI({
      recreate: true,
      aiStates: unpacked.aiStates,
    });

    return { ok: true, id, day: t.day, seed: currentSeed(), catchUpPromise };
  }

  function quickSave() {
    if (!hasActiveGame()) {
      showToast('当前不在对局中，无法快速存档', true);
      return { ok: false, reason: 'no_game' };
    }
    return saveSlot('quick', '快速存档');
  }

  function quickLoad() {
    const meta = loadMeta();
    const hasQuick = meta.slots.some(function (s) { return s.id === 'quick'; });
    if (hasQuick) return loadById('quick');
    if (meta.history.length > 0) return loadById(meta.history[0].id);
    showToast('暂无可读取的快速存档或历史快照', true);
    return { ok: false, reason: 'empty' };
  }

  function rollbackLatest() {
    const meta = loadMeta();
    if (meta.history.length === 0) {
      showToast('暂无历史快照可回档', true);
      return { ok: false, reason: 'empty' };
    }
    const curDay = currentTimeInfo().day;
    const diff = meta.history.find(function (h) { return h.day !== curDay; });
    const target = diff || meta.history[0];
    return loadById(target.id);
  }

  function startNewRun() {
    if (hasActiveGame()) {
      createSnapshot('guard', '新开局前备份');
    }
    if (dss && dss.save) {
      if (typeof dss.save.clear === 'function') dss.save.clear();
      if (typeof dss.save.reset === 'function') dss.save.reset();
    }
    if (dss && typeof dss.emit === 'function') {
      try {
        dss.emit('newgame', {});
      } catch (err) {
        // ignore
      }
    }
    if (R2.state) R2.state.leader = null;
    try {
      if (R2.gameover && typeof R2.gameover.close === 'function') {
        R2.gameover.close();
      }
    } catch (err) {
      // ignore
    }
    lastAutosaveDay = -1;
    closeModal();
    if (R2.ui && typeof R2.ui.show === 'function' && R2.ui.screens && R2.ui.screens.leader) {
      R2.ui.show('leader');
    }
    showToast('已开始新对局（原手动槽与历史已保留）');
    return { ok: true };
  }

  function startWithSeed(seedVal) {
    setPendingSeed(seedVal === null || seedVal === undefined ? '' : String(seedVal));
    const res = startNewRun();
    if (pendingSeed.seed !== null) {
      showToast('已预填种子 #' + pendingSeed.seed + '，点击「启程」开局');
    }
    return Object.assign({ pendingSeed: getPendingSeed() }, res);
  }

  function setAutosave(patch) {
    const meta = loadMeta();
    if (patch && typeof patch === 'object') {
      if (typeof patch.enabled === 'boolean') meta.autosave.enabled = patch.enabled;
      if (patch.intervalDays !== undefined) {
        const iv = Math.round(Number(patch.intervalDays));
        if (Number.isFinite(iv)) meta.autosave.intervalDays = Math.max(1, Math.min(360, iv));
      }
      if (patch.maxHistory !== undefined) {
        const mh = Math.round(Number(patch.maxHistory));
        if (Number.isFinite(mh)) meta.autosave.maxHistory = Math.max(1, Math.min(10, mh));
      }
    }
    while (meta.history.length > meta.autosave.maxHistory) {
      const removed = meta.history.pop();
      if (removed && removed.id) lsRemove(BLOB_PREFIX + removed.id);
    }
    saveMeta(meta);
    if (isModalOpen()) renderModalContent();
    return clone(meta.autosave);
  }

  // —— UI（纸面黑墨风格浮窗 + 左下角入口按钮 + 领袖页种子输入栏）——

  function injectStyle() {
    if (!hasDom || !document.head) return;
    if (typeof document.getElementById === 'function' && document.getElementById('r3-save-style')) return;
    const style = document.createElement('style');
    style.id = 'r3-save-style';
    style.textContent = [
      '#r3-save-fab{position:fixed;left:10px;bottom:82px;z-index:75;padding:7px 14px;background:#f7f4ec;color:#1a1a1a;border:2px solid #1a1a1a;border-radius:4px;font:700 14px/1.1 "Microsoft YaHei",sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.35);}',
      '#r3-save-fab:hover{background:#1a1a1a;color:#f7f4ec;}',
      '.r3-save-toast{position:fixed;left:10px;bottom:124px;z-index:95;padding:7px 12px;background:#1a1a1a;color:#f7f4ec;border:1px solid #f7f4ec;border-radius:4px;font:13px/1.3 "Microsoft YaHei",sans-serif;opacity:0;pointer-events:none;transition:opacity .18s ease;max-width:360px;}',
      '.r3-save-toast.show{opacity:.96;}',
      '.r3-save-toast.err{background:#5a1f1f;border-color:#f2b8b5;}',
      '#r3-save-modal{position:fixed;inset:0;z-index:120;background:rgba(5,8,14,.62);display:flex;align-items:center;justify-content:center;padding:16px;}',
      '.r3-save-card{width:min(780px,96vw);max-height:86vh;overflow-y:auto;background:#f7f4ec;color:#1a1a1a;border:3px solid #1a1a1a;border-radius:6px;padding:18px 20px;box-shadow:0 12px 36px rgba(0,0,0,.55);font-family:"Microsoft YaHei",sans-serif;}',
      '.r3-save-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;border-bottom:2px solid #1a1a1a;padding-bottom:10px;margin-bottom:12px;}',
      '.r3-save-title{font-size:20px;font-weight:700;margin:0;}',
      '.r3-save-sub{font-size:13px;color:#444;margin-top:2px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
      '.r3-save-actions{display:flex;gap:8px;flex-wrap:wrap;}',
      '.r3-save-btn{padding:5px 11px;background:#fff;color:#1a1a1a;border:1.5px solid #1a1a1a;border-radius:3px;font:13px/1.2 "Microsoft YaHei",sans-serif;cursor:pointer;}',
      '.r3-save-btn:hover{background:#1a1a1a;color:#fff;}',
      '.r3-save-btn:disabled{opacity:.55;cursor:not-allowed;}',
      '.r3-save-btn.primary{background:#1a1a1a;color:#f7f4ec;}',
      '.r3-save-btn.primary:hover{background:#333;}',
      '.r3-save-btn.danger{border-color:#7d2626;color:#7d2626;}',
      '.r3-save-btn.danger:hover{background:#7d2626;color:#fff;}',
      '.r3-save-btn.active{background:#1a1a1a;color:#f7f4ec;}',
      '.r3-save-btn.mini{padding:2px 7px;font-size:12px;}',
      '.r3-save-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:#ece7da;border:1px solid #bfb8a6;border-radius:4px;padding:8px 12px;margin-bottom:10px;font-size:13px;}',
      '.r3-save-ai-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;background:#eef3f8;border:1px solid #9cb0c4;border-radius:4px;padding:8px 12px;margin-bottom:14px;font-size:13px;}',
      '.r3-save-ai-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}',
      '.r3-save-chip{font-size:12px;padding:2px 7px;border-radius:3px;border:1px solid #6b859e;background:#fff;color:#1d354d;}',
      '.r3-save-chip.behind{border-color:#b35c1e;background:#fff3e6;color:#8a4310;font-weight:700;}',
      '.r3-save-sec{font-size:15px;font-weight:700;margin:12px 0 8px;display:flex;align-items:center;justify-content:space-between;}',
      '.r3-save-list{display:flex;flex-direction:column;gap:8px;}',
      '.r3-save-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;background:#fff;border:1.5px solid #8a8372;border-radius:4px;padding:9px 12px;}',
      '.r3-save-row.is-active{border-color:#1a1a1a;box-shadow:inset 3px 0 0 #1a1a1a;}',
      '.r3-save-info{min-width:220px;flex:1 1 auto;}',
      '.r3-save-name{font-size:14px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;}',
      '.r3-save-meta{font-size:12px;color:#555;margin-top:3px;}',
      '.r3-save-badge{font-size:11px;font-weight:700;padding:1px 6px;border-radius:3px;border:1px solid #1a1a1a;background:#ece7da;}',
      '.r3-save-badge.guard{background:#fff0dc;border-color:#9a5b13;color:#7a460b;}',
      '.r3-save-badge.auto{background:#e6f0fb;border-color:#2c5d8a;color:#1d4466;}',
      '.r3-save-badge.cur{background:#1a1a1a;color:#f7f4ec;}',
      '.r3-save-empty{font-size:13px;color:#666;padding:10px;text-align:center;background:#f2eee2;border:1px dashed #aaa;border-radius:4px;}',
      '#r3-seed-bar{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;margin:2px auto 6px;padding:5px 12px;background:rgba(247,244,236,.95);color:#1a1a1a;border:2px solid #1a1a1a;border-radius:4px;font:13px/1.2 "Microsoft YaHei",sans-serif;max-width:720px;box-shadow:0 2px 8px rgba(0,0,0,.35);position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:80;}',
      '#r3-seed-input{width:205px;padding:5px 8px;border:1.5px solid #1a1a1a;border-radius:3px;font:13px/1.2 "Microsoft YaHei",sans-serif;background:#fff;color:#1a1a1a;}',
      '#r3-seed-preview{font-size:12px;color:#444;min-width:130px;text-align:left;}',
    ].join('\n');
    document.head.appendChild(style);
  }

  function makeEl(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function makeBtn(label, cls, onClick, title) {
    const btn = makeEl('button', 'r3-save-btn' + (cls ? ' ' + cls : ''), label);
    btn.type = 'button';
    if (title) btn.title = title;
    if (typeof onClick === 'function') {
      btn.addEventListener('click', function (ev) {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        onClick();
      });
    }
    return btn;
  }

  function copySeed(seed) {
    if (seed === null || seed === undefined) return;
    const text = String(seed);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(function () {
          showToast('已复制种子 #' + text);
        }).catch(function () {
          showToast('当前种子：#' + text);
        });
        return;
      }
    } catch (err) {
      // ignore
    }
    showToast('当前种子：#' + text);
  }

  function updateSeedPreview() {
    if (!hasDom || typeof document.getElementById !== 'function') return;
    const pv = document.getElementById('r3-seed-preview');
    if (!pv) return;
    pv.textContent = pendingSeed.seed === null ? '留空随机生成' : ('生效种子：#' + pendingSeed.seed);
  }

  function injectLeaderSeedUi() {
    if (!hasDom || typeof document.querySelector !== 'function') return;
    if (R2.ui && R2.ui.current !== 'leader') return;
    injectStyle();
    const wrap = document.querySelector('.rxde0');
    const barAnchor = document.querySelector('.rxde0 .boali');
    if (!wrap || !barAnchor) return;

    let seedBar = typeof document.getElementById === 'function' ? document.getElementById('r3-seed-bar') : null;
    if (seedBar) {
      const existingInput = typeof document.getElementById === 'function' ? document.getElementById('r3-seed-input') : null;
      if (existingInput && existingInput.value !== pendingSeed.raw) {
        existingInput.value = pendingSeed.raw;
      }
      updateSeedPreview();
      return;
    }

    seedBar = makeEl('div', '');
    seedBar.id = 'r3-seed-bar';
    seedBar.appendChild(makeEl('strong', '', '星图种子'));

    const input = document.createElement('input');
    input.id = 'r3-seed-input';
    input.type = 'text';
    input.placeholder = '留空随机（支持数字或文字）';
    input.value = pendingSeed.raw;
    input.addEventListener('input', function () {
      setPendingSeed(input.value);
      updateSeedPreview();
    });
    seedBar.appendChild(input);

    seedBar.appendChild(makeBtn('随机', 'mini', function () {
      const n = 100000000 + Math.floor(Math.random() * 900000000);
      input.value = String(n);
      setPendingSeed(input.value);
      updateSeedPreview();
    }, '生成一个随机种子'));

    seedBar.appendChild(makeBtn('清空', 'mini', function () {
      input.value = '';
      setPendingSeed('');
      updateSeedPreview();
    }, '恢复随机开局'));

    const preview = makeEl('span', '', '');
    preview.id = 'r3-seed-preview';
    seedBar.appendChild(preview);

    if (typeof wrap.appendChild === 'function') {
      wrap.appendChild(seedBar);
    } else if (typeof wrap.insertBefore === 'function') {
      wrap.insertBefore(seedBar, barAnchor);
    }
    updateSeedPreview();
  }

  function ensureUi() {
    if (!hasDom || !document.body) return;
    injectStyle();
    if (!fabEl || !fabEl.isConnected) {
      fabEl = makeEl('button', '', '存档');
      fabEl.id = 'r3-save-fab';
      fabEl.type = 'button';
      fabEl.title = '打开存档与回档管理（F5 快存 / F9 快读）';
      fabEl.addEventListener('click', function (ev) {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        toggleModal();
      });
      document.body.appendChild(fabEl);
    }
    if (!toastEl || !toastEl.isConnected) {
      toastEl = makeEl('div', 'r3-save-toast', '');
      toastEl.id = 'r3-save-toast';
      document.body.appendChild(toastEl);
    }
  }

  function isModalOpen() {
    return !!(modalEl && modalEl.isConnected !== false);
  }

  function closeModal() {
    if (modalEl && modalEl.parentNode && typeof modalEl.parentNode.removeChild === 'function') {
      modalEl.parentNode.removeChild(modalEl);
    }
    modalEl = null;
  }

  function renderModalContent() {
    if (!modalEl) return;
    modalEl.textContent = '';

    const meta = loadMeta();
    const card = makeEl('div', 'r3-save-card');
    card.addEventListener('click', function (ev) {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    });

    const head = makeEl('div', 'r3-save-head');
    const titleBox = makeEl('div', '');
    titleBox.appendChild(makeEl('h2', 'r3-save-title', '存档与回档管理'));
    const inGame = hasActiveGame();
    const seedNow = currentSeed();
    const sub = makeEl('div', 'r3-save-sub', '');
    if (inGame) {
      sub.appendChild(makeEl(
        'span',
        '',
        currentLeaderInfo().leaderName + ' · ' + (currentTimeInfo().dateStr || '') + ' · 第 ' + currentTimeInfo().day + ' 天' + (seedNow !== null ? (' · 种子 #' + seedNow) : '')
      ));
      if (seedNow !== null) {
        sub.appendChild(makeBtn('复制种子', 'mini', function () { copySeed(seedNow); }, '复制当前星图种子'));
      }
    } else {
      sub.appendChild(makeEl('span', '', '当前尚未进入对局，可读取已有存档或指定种子开局'));
    }
    titleBox.appendChild(sub);
    head.appendChild(titleBox);

    const headActions = makeEl('div', 'r3-save-actions');
    if (inGame) {
      headActions.appendChild(makeBtn('快速存档 (F5)', 'primary', function () { quickSave(); }));
    }
    headActions.appendChild(makeBtn('一键回档 (F9)', '', function () { quickLoad(); }));
    headActions.appendChild(makeBtn('新开一局', '', function () { startNewRun(); }, '保留所有手动槽位和历史快照，回到领袖选择页'));
    headActions.appendChild(makeBtn('关闭 (Esc)', '', function () { closeModal(); }));
    head.appendChild(headActions);
    card.appendChild(head);

    // 自动存档设置条
    const bar = makeEl('div', 'r3-save-bar');
    const chkLabel = makeEl('label', '');
    chkLabel.style.display = 'inline-flex';
    chkLabel.style.alignItems = 'center';
    chkLabel.style.gap = '6px';
    chkLabel.style.cursor = 'pointer';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = !!meta.autosave.enabled;
    chk.addEventListener('change', function () {
      setAutosave({ enabled: !!chk.checked });
    });
    chkLabel.appendChild(chk);
    chkLabel.appendChild(makeEl('span', '', '启用自动存档'));
    bar.appendChild(chkLabel);

    const intervals = [5, 10, 30];
    for (let i = 0; i < intervals.length; i += 1) {
      const days = intervals[i];
      const active = meta.autosave.intervalDays === days;
      bar.appendChild(makeBtn('每 ' + days + ' 天', active ? 'active' : '', function () {
        setAutosave({ intervalDays: days });
      }));
    }
    bar.appendChild(makeEl('span', '', '（滚动保留最近 ' + meta.autosave.maxHistory + ' 条快照）'));
    card.appendChild(bar);

    // AI 追帧结算状态条
    if (inGame) {
      const aiSt = getAiStatus();
      const aiBar = makeEl('div', 'r3-save-ai-bar');
      const chips = makeEl('div', 'r3-save-ai-chips');
      chips.appendChild(makeEl('strong', '', 'AI 同步状态'));
      if (aiSt.leaders.length === 0) {
        chips.appendChild(makeEl('span', '', '无活跃 AI 对手'));
      } else {
        for (let i = 0; i < aiSt.leaders.length; i += 1) {
          const item = aiSt.leaders[i];
          const dayTxt = item.day === null ? '未就绪' : (item.day + '/' + aiSt.targetDay + '天');
          const chip = makeEl('span', 'r3-save-chip' + (item.behindDays > 0 ? ' behind' : ''), item.name + ' ' + dayTxt);
          chips.appendChild(chip);
        }
      }
      aiBar.appendChild(chips);
      const settleBtn = makeBtn(
        aiSt.catchingUp ? '追帧结算中…' : 'AI追帧结算',
        aiSt.anyBehind ? 'primary' : '',
        function () { catchUpAI({ recreate: false }); },
        '将所有落后的 AI 实例分片同步至当前天数'
      );
      if (aiSt.catchingUp || aiSt.leaders.length === 0) settleBtn.disabled = true;
      aiBar.appendChild(settleBtn);
      card.appendChild(aiBar);
    }

    // 区块 1：手动存档槽位
    card.appendChild(makeEl('div', 'r3-save-sec', '手动存档槽位（可切换不同存档）'));
    const slotList = makeEl('div', 'r3-save-list');
    const slots = listSlots();
    for (let i = 0; i < slots.length; i += 1) {
      const s = slots[i];
      const row = makeEl('div', 'r3-save-row' + (s.active ? ' is-active' : ''));
      const info = makeEl('div', 'r3-save-info');
      const nameLine = makeEl('div', 'r3-save-name');
      nameLine.appendChild(makeEl('span', '', s.name));
      if (s.kind === 'quick') nameLine.appendChild(makeEl('span', 'r3-save-badge', '快存'));
      if (s.active && !s.empty) nameLine.appendChild(makeEl('span', 'r3-save-badge cur', '当前'));
      info.appendChild(nameLine);
      if (s.empty) {
        info.appendChild(makeEl('div', 'r3-save-meta', '空槽位'));
      } else {
        const seedPart = (s.seed !== null && s.seed !== undefined) ? (' · 种子 #' + s.seed) : '';
        info.appendChild(makeEl(
          'div',
          'r3-save-meta',
          (s.leaderName || '未知') + ' · 第 ' + s.day + ' 天（' + (s.dateStr || '—') + '）' + seedPart + ' · ' + formatTime(s.savedAt) + ' · ' + formatSize(s.sizeBytes)
        ));
      }
      row.appendChild(info);

      const act = makeEl('div', 'r3-save-actions');
      if (inGame) {
        act.appendChild(makeBtn(s.empty ? '保存到此槽' : '覆盖保存', s.empty ? 'primary' : '', function () {
          saveSlot(s.id);
        }));
      }
      if (!s.empty) {
        act.appendChild(makeBtn('读取切换', 'primary', function () {
          loadById(s.id);
        }));
        if (s.seed !== null && s.seed !== undefined) {
          act.appendChild(makeBtn('同种子重开', '', function () {
            startWithSeed(s.seed);
          }, '用该存档的星图种子返回领袖选择页重开'));
        }
        if (s.kind !== 'quick') {
          act.appendChild(makeBtn('改名', '', function () {
            if (typeof window !== 'undefined' && typeof window.prompt === 'function') {
              const next = window.prompt('输入新的存档名：', s.name);
              if (next !== null) renameSlot(s.id, next);
            }
          }));
        }
        act.appendChild(makeBtn('删除', 'danger', function () {
          deleteSlot(s.id);
        }));
      }
      row.appendChild(act);
      slotList.appendChild(row);
    }
    card.appendChild(slotList);

    // 区块 2：自动存档与回档历史
    card.appendChild(makeEl('div', 'r3-save-sec', '自动存档与回档历史'));
    const histList = makeEl('div', 'r3-save-list');
    const history = listHistory();
    if (history.length === 0) {
      histList.appendChild(makeEl('div', 'r3-save-empty', '暂无自动存档或备份记录（每 ' + meta.autosave.intervalDays + ' 天或读档前会自动生成）'));
    } else {
      for (let i = 0; i < history.length; i += 1) {
        const h = history[i];
        const row = makeEl('div', 'r3-save-row');
        const info = makeEl('div', 'r3-save-info');
        const nameLine = makeEl('div', 'r3-save-name');
        nameLine.appendChild(makeEl('span', 'r3-save-badge ' + (h.kind === 'guard' ? 'guard' : 'auto'), h.kind === 'guard' ? '读档前备份' : '自动'));
        nameLine.appendChild(makeEl('span', '', h.name));
        info.appendChild(nameLine);
        const seedPart = (h.seed !== null && h.seed !== undefined) ? (' · 种子 #' + h.seed) : '';
        info.appendChild(makeEl(
          'div',
          'r3-save-meta',
          (h.leaderName || '未知') + ' · 第 ' + h.day + ' 天（' + (h.dateStr || '—') + '）' + seedPart + ' · ' + formatTime(h.savedAt) + ' · ' + formatSize(h.sizeBytes)
        ));
        row.appendChild(info);

        const act = makeEl('div', 'r3-save-actions');
        act.appendChild(makeBtn('回档到此节点', 'primary', function () {
          loadById(h.id);
        }));
        if (h.seed !== null && h.seed !== undefined) {
          act.appendChild(makeBtn('同种子重开', '', function () {
            startWithSeed(h.seed);
          }));
        }
        act.appendChild(makeBtn('删除', 'danger', function () {
          deleteHistory(h.id);
        }));
        row.appendChild(act);
        histList.appendChild(row);
      }
    }
    card.appendChild(histList);

    modalEl.appendChild(card);
  }

  function openModal() {
    if (!hasDom || !document.body) return false;
    ensureUi();
    if (!modalEl || !modalEl.isConnected) {
      modalEl = makeEl('div', '');
      modalEl.id = 'r3-save-modal';
      modalEl.setAttribute('role', 'dialog');
      modalEl.setAttribute('aria-modal', 'true');
      modalEl.addEventListener('click', function () {
        closeModal();
      });
      document.body.appendChild(modalEl);
    }
    renderModalContent();
    return true;
  }

  function toggleModal() {
    if (isModalOpen()) {
      closeModal();
      return false;
    }
    return openModal();
  }

  function wrapUiShow() {
    if (uiShowWrapped) return;
    if (!R2.ui || typeof R2.ui.show !== 'function') return;
    const oldShow = R2.ui.show;
    R2.ui.show = function (screen, arg) {
      const res = oldShow.apply(this, arguments);
      if (screen === 'leader') {
        injectLeaderSeedUi();
      }
      return res;
    };
    uiShowWrapped = true;
    if (R2.ui.current === 'leader') {
      injectLeaderSeedUi();
    }
  }

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function isEscapeEvent(e) {
    if (!e) return false;
    return e.key === 'Escape' || e.key === 'Esc' || e.code === 'Escape';
  }

  function onKeyDownCapture(e) {
    if (!e) return;
    if (isEscapeEvent(e) && isModalOpen()) {
      closeModal();
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableTarget(e.target) || isEditableTarget(hasDom ? document.activeElement : null)) return;

    const code = String(e.code || '');
    const key = String(e.key || '');
    if (code === 'F5' || key === 'F5') {
      if (hasActiveGame()) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        quickSave();
      }
      return;
    }
    if (code === 'F9' || key === 'F9') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      quickLoad();
    }
  }

  // —— 初始化与事件订阅 ——

  wrapWorldStart();
  wrapUiShow();

  if (dss && typeof dss.on === 'function') {
    dss.on('day', function (e) {
      const meta = loadMeta();
      if (!meta.autosave.enabled) return;
      if (!hasActiveGame()) return;
      const day = e && typeof e.day === 'number' ? e.day : currentTimeInfo().day;
      if (!(day > 0)) return;
      if (day % meta.autosave.intervalDays !== 0) return;
      if (lastAutosaveDay === day) return;
      lastAutosaveDay = day;
      const res = createSnapshot('auto', '自动存档 · 第 ' + day + ' 天');
      if (res && res.ok) {
        try {
          if (dss.save && typeof dss.save.dump === 'function') {
            lsSet(getSaveKey(), JSON.stringify(dss.save.dump()));
          }
        } catch (err) {
          // ignore
        }
        showToast('已自动存档（第 ' + day + ' 天）');
      }
    });

    dss.on('r2_world_start', function () {
      lastAutosaveDay = -1;
      const res = createSnapshot('auto', '开局自动存档');
      if (res && res.ok) {
        try {
          if (dss.save && typeof dss.save.dump === 'function') {
            lsSet(getSaveKey(), JSON.stringify(dss.save.dump()));
          }
        } catch (err) {
          // ignore
        }
      }
    });

    dss.on('boot', function () {
      wrapWorldStart();
      wrapUiShow();
      ensureUi();
      if (R2.ui && R2.ui.current === 'leader') {
        injectLeaderSeedUi();
      }
    });
  }

  if (hasDom && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', onKeyDownCapture, { capture: true });
    if (document.body) {
      ensureUi();
    }
  }

  R2.r3Save = {
    version: 2,
    META_KEY,
    BLOB_PREFIX,
    getMeta,
    listSlots,
    listHistory,
    saveSlot,
    renameSlot,
    deleteSlot,
    deleteHistory,
    createSnapshot,
    loadById,
    quickSave,
    quickLoad,
    rollbackLatest,
    startNewRun,
    setAutosave,
    parseSeedInput,
    currentSeed,
    setPendingSeed,
    getPendingSeed,
    startWithSeed,
    getAiStatus,
    catchUpAI,
    openModal,
    closeModal,
    toggleModal,
    isModalOpen,
  };
})();
