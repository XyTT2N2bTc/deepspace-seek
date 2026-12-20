// @ts-check
// R3 存档管理（自动存档 / 多槽位切换 / 回档 / 种子 / AI 追帧结算）单元测试（tests/r3-save-manager.test.js）
// 运行：node --test --test-force-exit tests/r3-save-manager.test.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const CORE_CODE = fs.readFileSync(path.join(ROOT, 'js', '00-core.js'), 'utf8');
const TIME_CODE = fs.readFileSync(path.join(ROOT, 'js', '10-time.js'), 'utf8');
const SAVE_CODE = fs.readFileSync(path.join(ROOT, 'js', '90-save.js'), 'utf8');
const MGR_CODE = fs.readFileSync(path.join(ROOT, 'js', 'r3', 'r3-save-manager.js'), 'utf8');

function createMockStorage(opts) {
  const map = new Map();
  let failNextSetCount = (opts && opts.failNextSetCount) || 0;
  return {
    map,
    setFailCount(n) { failNextSetCount = n; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      if (failNextSetCount > 0) {
        failNextSetCount -= 1;
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(String(k), String(v));
    },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
    key(i) { return Array.from(map.keys())[i] || null; },
    get length() { return map.size; },
  };
}

function createFakeEl(tag) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tag || 'DIV').toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    value: '',
    placeholder: '',
    type: '',
    title: '',
    checked: false,
    disabled: false,
    style: {},
    children: [],
    parentNode: null,
    isConnected: false,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    appendChild(child) {
      child.parentNode = el;
      child.isConnected = true;
      el.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = el;
      child.isConnected = true;
      const idx = el.children.indexOf(ref);
      if (idx >= 0) el.children.splice(idx, 0, child);
      else el.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx !== -1) el.children.splice(idx, 1);
      child.parentNode = null;
      child.isConnected = false;
      return child;
    },
    addEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    click() {
      for (const fn of listeners.get('click') || []) fn({ target: el, stopPropagation() {} });
    },
  };
  return el;
}

function setupEnv(opts) {
  const storage = createMockStorage();
  const winCapture = new Map();
  const winBubble = new Map();

  const windowObj = {
    addEventListener(type, fn, options) {
      const cap = typeof options === 'boolean' ? options : !!(options && options.capture);
      const m = cap ? winCapture : winBubble;
      const arr = m.get(type) || [];
      arr.push(fn);
      m.set(type, arr);
    },
    prompt() { return '改名后存档'; },
    dispatchKey(init) {
      let stopped = false;
      const ev = Object.assign({
        type: 'keydown',
        code: '',
        key: '',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        target: null,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopImmediatePropagation() { stopped = true; },
      }, init);
      for (const fn of (winCapture.get(ev.type) || []).slice()) {
        if (stopped) break;
        fn(ev);
      }
      if (!stopped) {
        for (const fn of (winBubble.get(ev.type) || []).slice()) {
          if (stopped) break;
          fn(ev);
        }
      }
      return { ev, stopped };
    },
  };

  const head = createFakeEl('head');
  const body = createFakeEl('body');
  const leaderWrap = createFakeEl('div');
  leaderWrap.className = 'rxde0';
  const leaderAnchor = createFakeEl('div');
  leaderAnchor.className = 'boali';
  leaderWrap.appendChild(leaderAnchor);
  body.appendChild(leaderWrap);

  const byId = (root, id) => {
    if (root.id === id) return root;
    for (const c of root.children || []) {
      const got = byId(c, id);
      if (got) return got;
    }
    return null;
  };
  const documentObj = {
    head,
    body,
    activeElement: null,
    createElement: createFakeEl,
    getElementById(id) { return byId(head, id) || byId(body, id); },
    querySelector(sel) {
      if (sel === '.rxde0') return leaderWrap;
      if (sel === '.rxde0 .boali') return leaderAnchor;
      return null;
    },
  };

  let worldLeader = 'deepseek';
  let worldSeed = 20261220;
  let lastStartOpts = null;
  let syncedPlayerCount = 0;
  let lastShownScreen = null;
  let gameoverClosed = 0;

  const aiInstances = new Map();
  const aiCalls = { V: 0, K: 0, U: 0, P: [], A: [], restoredKeys: [] };

  function makeAiInst(id, day) {
    return {
      leaderId: id,
      ready: true,
      win: {
        dss: {
          time: { day },
          save: {
            dump() { return { version: 1, global: { ai: id, day }, world: {} }; },
          },
        },
      },
    };
  }
  aiInstances.set('qwen', makeAiInst('qwen', 0));
  aiInstances.set('kimi', makeAiInst('kimi', 0));

  const R2 = {
    state: { leader: 'deepseek' },
    ai: {
      get(id) { return aiInstances.get(id) || null; },
      V() { aiCalls.V += 1; aiInstances.clear(); },
      K() { aiCalls.K += 1; },
      U() { aiCalls.U += 1; },
      B() {},
      P(ids) {
        aiCalls.P.push(ids.slice());
        for (const id of ids) {
          const savedRaw = storage.getItem('__r2_ai_' + id + '__dss_save');
          if (savedRaw) aiCalls.restoredKeys.push(id);
          const d = savedRaw ? JSON.parse(savedRaw).global.day : 0;
          aiInstances.set(id, makeAiInst(id, d));
        }
        return Promise.resolve(ids.map((id) => aiInstances.get(id)));
      },
      A(targetDay) {
        aiCalls.A.push(targetDay);
        for (const inst of aiInstances.values()) {
          if (inst.win.dss.time.day < targetDay) inst.win.dss.time.day = targetDay;
        }
        return targetDay;
      },
    },
    world: {
      hasGame() { return !!worldLeader; },
      playerLeader() { return worldLeader; },
      activeLeaders() { return worldLeader ? [worldLeader, 'qwen', 'kimi'] : []; },
      leaderInfo(id) {
        const names = { deepseek: 'DeepSeek', qwen: 'Qwen', kimi: 'Kimi' };
        return { id, name: names[id] || id };
      },
      map() { return { seed: worldSeed }; },
      state() { return { seed: worldSeed }; },
      start(leaderId, mapSize, startOpts) {
        lastStartOpts = { leaderId, mapSize, opts: startOpts };
        worldLeader = leaderId;
        worldSeed = startOpts && Number.isInteger(startOpts.seed) ? startOpts.seed >>> 0 : 12345;
        return { ok: true, seed: worldSeed };
      },
      setLeaderForTest(id) { worldLeader = id; },
      setSeedForTest(s) { worldSeed = s >>> 0; },
    },
    bridge: {
      syncPlayer() { syncedPlayerCount += 1; },
    },
    gameover: {
      close() { gameoverClosed += 1; },
    },
    ui: {
      booted: true,
      current: 'base',
      screens: { base: {}, leader: {} },
      show(screen) {
        lastShownScreen = screen;
        R2.ui.current = screen;
        return true;
      },
    },
  };

  const sandbox = {
    console,
    Math,
    Number,
    String,
    Object,
    Array,
    Map,
    Set,
    JSON,
    Date,
    Promise,
    setTimeout,
    clearTimeout,
    R2,
    localStorage: storage,
  };
  if (!(opts && opts.noDom)) {
    sandbox.window = windowObj;
    sandbox.document = documentObj;
  }
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CORE_CODE, sandbox, { filename: 'js/00-core.js' });
  vm.runInContext(TIME_CODE, sandbox, { filename: 'js/10-time.js' });
  vm.runInContext(SAVE_CODE, sandbox, { filename: 'js/90-save.js' });

  sandbox.dss.save.register('r2_world', {
    save() { return { leader: worldLeader, seed: worldSeed }; },
    load(data) {
      worldLeader = data && data.leader ? data.leader : null;
      worldSeed = data && Number.isInteger(data.seed) ? data.seed >>> 0 : 0;
    },
  });

  vm.runInContext(MGR_CODE, sandbox, { filename: 'js/r3/r3-save-manager.js' });

  return {
    dss: sandbox.dss,
    R2: sandbox.R2,
    mgr: sandbox.R2.r3Save,
    storage,
    window: windowObj,
    document: documentObj,
    aiCalls,
    aiInstances,
    getSyncedPlayerCount() { return syncedPlayerCount; },
    getLastShownScreen() { return lastShownScreen; },
    getGameoverClosed() { return gameoverClosed; },
    getLastStartOpts() { return lastStartOpts; },
  };
}

test('无 DOM 环境中安全加载且 API 可用', () => {
  const env = setupEnv({ noDom: true });
  assert.ok(env.mgr && env.mgr.version === 2);
  assert.equal(env.mgr.isModalOpen(), false);
  assert.equal(env.mgr.listSlots().length, 4);
});

test('多槽位保存、改名、切换读档与删除（同步 dss_save、种子与 R2 状态）', () => {
  const env = setupEnv();
  env.dss.time.advance(5);
  const s1 = env.mgr.saveSlot('slot_1', '东陆开局');
  assert.equal(s1.ok, true);
  assert.equal(s1.entry.day, 5);
  assert.equal(s1.entry.seed, 20261220);
  assert.equal(s1.entry.leaderId, 'deepseek');

  env.R2.world.setLeaderForTest('qwen');
  env.R2.world.setSeedForTest(88888888);
  env.dss.time.advance(15);
  const s2 = env.mgr.saveSlot('slot_2', '千问工业线');
  assert.equal(s2.ok, true);
  assert.equal(s2.entry.day, 20);
  assert.equal(s2.entry.seed, 88888888);
  assert.equal(s2.entry.leaderId, 'qwen');

  const ren = env.mgr.renameSlot('slot_1', '深求稳健线');
  assert.equal(ren.ok, true);
  assert.equal(env.mgr.listSlots().find((s) => s.id === 'slot_1').name, '深求稳健线');

  const loaded = env.mgr.loadById('slot_1');
  assert.equal(loaded.ok, true);
  assert.equal(env.dss.time.day, 5);
  assert.equal(env.R2.world.playerLeader(), 'deepseek');
  assert.equal(env.R2.world.map().seed, 20261220);
  assert.ok(env.getSyncedPlayerCount() >= 1);
  assert.ok(env.getGameoverClosed() >= 1);
  assert.equal(env.getLastShownScreen(), 'base');
  const syncedRoot = JSON.parse(env.storage.getItem('dss_save'));
  assert.equal(syncedRoot.global.time.day, 5);
  assert.equal(syncedRoot.__r3Pack, undefined); // 默认槽保持纯 R1 结构

  const del = env.mgr.deleteSlot('slot_2');
  assert.equal(del.ok, true);
  assert.equal(env.storage.getItem(env.mgr.BLOB_PREFIX + 'slot_2'), null);
  assert.equal(env.mgr.listSlots().find((s) => s.id === 'slot_2').empty, true);
});

test('自动存档按间隔触发、记录种子、环形保留 5 条并支持关闭开关', () => {
  const env = setupEnv();
  env.mgr.setAutosave({ enabled: true, intervalDays: 10, maxHistory: 5 });
  env.dss.time.advance(60);
  const hist = env.mgr.listHistory();
  assert.equal(hist.length, 5);
  assert.deepEqual(Array.from(hist, (h) => h.day), [60, 50, 40, 30, 20]);
  assert.ok(hist.every((h) => h.seed === 20261220));

  env.mgr.setAutosave({ enabled: false });
  env.dss.time.advance(30);
  const hist2 = env.mgr.listHistory();
  assert.equal(hist2.length, 5);
  assert.equal(hist2[0].day, 60);
});

test('回档自动创建读档前备份，并在 QuotaExceededError 时自动清理最旧快照重试', () => {
  const env = setupEnv();
  env.mgr.setAutosave({ enabled: true, intervalDays: 10, maxHistory: 5 });
  env.dss.time.advance(25);
  const rb = env.mgr.rollbackLatest();
  assert.equal(rb.ok, true);
  assert.equal(env.dss.time.day, 20);
  const afterHist = env.mgr.listHistory();
  assert.equal(afterHist[0].kind, 'guard');
  assert.equal(afterHist[0].day, 25);

  const beforeLen = afterHist.length;
  env.storage.setFailCount(1);
  const saved = env.mgr.saveSlot('slot_3', '配额重试槽');
  assert.equal(saved.ok, true);
  assert.equal(env.mgr.listHistory().length, beforeLen - 1);
});

test('startNewRun 清空当前局并回到 leader，同时保留手动槽与历史', () => {
  const env = setupEnv();
  env.dss.time.advance(12);
  env.mgr.saveSlot('slot_1', '老存档');
  const res = env.mgr.startNewRun();
  assert.equal(res.ok, true);
  assert.equal(env.getLastShownScreen(), 'leader');
  assert.equal(env.storage.getItem('dss_save'), null);
  assert.equal(env.mgr.listSlots().find((s) => s.id === 'slot_1').empty, false);
  assert.ok(env.mgr.listHistory().length >= 1);
});

test('快捷键：F5 快存、F9 快读、Esc 仅关闭存档弹窗并阻断冒泡', () => {
  const env = setupEnv();
  env.dss.time.advance(7);
  const f5 = env.window.dispatchKey({ code: 'F5', key: 'F5' });
  assert.equal(f5.ev.defaultPrevented, true);
  assert.ok(env.mgr.listSlots().some((s) => s.id === 'quick' && s.day === 7));

  env.dss.time.advance(10);
  const f9 = env.window.dispatchKey({ code: 'F9', key: 'F9' });
  assert.equal(f9.ev.defaultPrevented, true);
  assert.equal(env.dss.time.day, 7);

  env.mgr.openModal();
  assert.equal(env.mgr.isModalOpen(), true);
  const esc = env.window.dispatchKey({ code: 'Escape', key: 'Escape' });
  assert.equal(esc.ev.defaultPrevented, true);
  assert.equal(esc.stopped, true);
  assert.equal(env.mgr.isModalOpen(), false);
});

test('种子解析与特定种子开局（数字、文字哈希、显式覆盖、startWithSeed 预填）', () => {
  const env = setupEnv();
  assert.equal(env.mgr.parseSeedInput(''), null);
  assert.equal(env.mgr.parseSeedInput('   '), null);
  assert.equal(env.mgr.parseSeedInput('20261220'), 20261220);

  const textSeedA = env.mgr.parseSeedInput('正方体热开水');
  const textSeedB = env.mgr.parseSeedInput('正方体热开水');
  assert.ok(Number.isInteger(textSeedA) && textSeedA >= 0 && textSeedA <= 0xffffffff);
  assert.equal(textSeedA, textSeedB);

  // 设置 pendingSeed 后调用 R2.world.start 自动注入并清空
  env.mgr.setPendingSeed('正方体热开水');
  const r1 = env.R2.world.start('deepseek', 4);
  assert.equal(r1.seed, textSeedA);
  assert.equal(env.getLastStartOpts().opts.seed, textSeedA);
  assert.equal(env.mgr.getPendingSeed().seed, null);

  // 显式传入 seed 时优先使用显式值
  env.mgr.setPendingSeed('999999');
  const r2 = env.R2.world.start('deepseek', 4, { seed: 42 });
  assert.equal(r2.seed, 42);

  // startWithSeed 会跳到领袖页并预填 #r3-seed-input
  const sw = env.mgr.startWithSeed(987654);
  assert.equal(sw.pendingSeed.seed, 987654);
  assert.equal(env.getLastShownScreen(), 'leader');
  const input = env.document.getElementById('r3-seed-input');
  assert.ok(input);
  assert.equal(input.value, '987654');
});

test('AI 追帧结算：分片推进、暂停恢复主时钟、读档打包并恢复 AI 状态', async () => {
  const env = setupEnv();
  env.dss.time.advance(35);
  env.dss.time.unlock('pause');
  env.dss.time.setPaused(false);

  const stBefore = env.mgr.getAiStatus();
  assert.equal(stBefore.anyBehind, true);
  assert.equal(stBefore.maxBehind, 35);

  const res = await env.mgr.catchUpAI({ chunkDays: 10 });
  assert.equal(res.ok, true);
  assert.equal(res.advancedDays, 35);
  assert.deepEqual(env.aiCalls.A, [10, 20, 30, 35]);
  assert.equal(env.dss.time.paused, false); // 追帧后恢复原暂停状态
  assert.equal(env.mgr.getAiStatus().anyBehind, false);

  // 存档时打包 AI 状态，读档时先写入 __r2_ai_<id>__dss_save 再重建追帧
  const s = env.mgr.saveSlot('slot_1', '带AI存档');
  assert.equal(s.ok, true);
  const loaded = env.mgr.loadById('slot_1');
  assert.equal(loaded.ok, true);
  await loaded.catchUpPromise;
  assert.ok(env.aiCalls.V >= 1 && env.aiCalls.K >= 1);
  assert.deepEqual(env.aiCalls.restoredKeys, ['qwen', 'kimi']);
});
