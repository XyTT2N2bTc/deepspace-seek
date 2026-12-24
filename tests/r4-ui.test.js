// @ts-check
// R4 UI 单元测试：r4-dialogue-ui.js 与 r4-screens.js（无 DOM 安全载入 + Mock DOM 交互）
// 运行：node --test tests/r4-ui.test.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');

function loadScript(ctx, relPath) {
  const full = path.join(ROOT, relPath);
  const code = fs.readFileSync(full, 'utf8');
  vm.runInContext(code, ctx, { filename: full });
}

// ==================== 轻量纯 JS Mock DOM ====================

function createMockDom() {
  const winCapture = new Map();
  const winBubble = new Map();
  const docListeners = new Map();

  function addTo(map, type, fn) {
    const arr = map.get(type) || [];
    arr.push(fn);
    map.set(type, arr);
  }

  function removeFrom(map, type, fn) {
    const arr = map.get(type);
    if (!arr) return;
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
  }

  function matchesSimpleSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    const s = sel.trim();
    if (!s) return false;
    if (s.startsWith('#')) return el.id === s.slice(1);
    if (s.startsWith('.')) {
      const cls = s.slice(1);
      return String(el.className || '').split(/\s+/).includes(cls);
    }
    const attrMatch = /^([a-z0-9_-]*)\[([a-z0-9_-]+)\*="([^"]+)"\]$/i.exec(s);
    if (attrMatch) {
      const tag = attrMatch[1];
      const attr = attrMatch[2];
      const sub = attrMatch[3];
      if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      const val = String(el.getAttribute(attr) || el[attr] || '');
      return val.includes(sub);
    }
    const eqMatch = /^([a-z0-9_-]*)\[([a-z0-9_-]+)="([^"]+)"\]$/i.exec(s);
    if (eqMatch) {
      const tag = eqMatch[1];
      const attr = eqMatch[2];
      const expected = eqMatch[3];
      if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      return String(el.getAttribute(attr) || '') === expected;
    }
    return el.tagName.toLowerCase() === s.toLowerCase();
  }

  function collectAll(root, out) {
    if (!root || !root.childNodes) return;
    for (let i = 0; i < root.childNodes.length; i += 1) {
      const ch = root.childNodes[i];
      if (ch.nodeType === 1) {
        out.push(ch);
        collectAll(ch, out);
      }
    }
  }

  function createElement(tag) {
    const listeners = new Map();
    const attrs = Object.create(null);
    let _text = null;

    const node = {
      nodeType: 1,
      tagName: String(tag || 'div').toUpperCase(),
      id: '',
      className: '',
      type: '',
      src: '',
      alt: '',
      title: '',
      hidden: false,
      disabled: false,
      style: {},
      dataset: {},
      parentNode: null,
      childNodes: [],
      get firstChild() {
        return this.childNodes.length > 0 ? this.childNodes[0] : null;
      },
      get textContent() {
        if (this.childNodes.length === 0) return _text || '';
        return this.childNodes.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join('');
      },
      set textContent(val) {
        this.childNodes.length = 0;
        _text = String(val === undefined || val === null ? '' : val);
      },
      appendChild(child) {
        if (!child) return child;
        if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
          child.parentNode.removeChild(child);
        }
        _text = null;
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.childNodes.indexOf(child);
        if (idx >= 0) {
          this.childNodes.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      setAttribute(k, v) {
        const key = String(k);
        const val = String(v);
        attrs[key] = val;
        if (key === 'id') this.id = val;
        if (key === 'class') this.className = val;
        if (key === 'src') this.src = val;
      },
      getAttribute(k) {
        const key = String(k);
        if (key === 'id') return this.id || null;
        if (key === 'class') return this.className || null;
        if (key === 'src') return this.src || attrs.src || null;
        return Object.prototype.hasOwnProperty.call(attrs, key) ? attrs[key] : null;
      },
      addEventListener(type, fn) {
        addTo(listeners, type, fn);
      },
      removeEventListener(type, fn) {
        removeFrom(listeners, type, fn);
      },
      click() {
        if (this.disabled) return;
        const ev = {
          type: 'click',
          target: this,
          preventDefault() {},
          stopPropagation() {},
          stopImmediatePropagation() {},
        };
        const arr = (listeners.get('click') || []).slice();
        for (let i = 0; i < arr.length; i += 1) arr[i].call(this, ev);
      },
      querySelectorAll(sel) {
        const all = [];
        collectAll(this, all);
        return all.filter((el) => matchesSimpleSelector(el, sel));
      },
      querySelector(sel) {
        const list = this.querySelectorAll(sel);
        return list.length > 0 ? list[0] : null;
      },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      classList: {
        add(c) {
          const parts = String(node.className || '').split(/\s+/).filter(Boolean);
          if (!parts.includes(c)) parts.push(c);
          node.className = parts.join(' ');
        },
        remove(c) {
          const parts = String(node.className || '').split(/\s+/).filter((x) => x && x !== c);
          node.className = parts.join(' ');
        },
        contains(c) {
          return String(node.className || '').split(/\s+/).includes(c);
        },
      },
    };
    return node;
  }

  function createTextNode(str) {
    return { nodeType: 3, data: String(str || ''), parentNode: null };
  }

  const rootDoc = createElement('html');
  const head = createElement('head');
  const body = createElement('body');
  rootDoc.appendChild(head);
  rootDoc.appendChild(body);

  const documentObj = {
    head,
    body,
    createElement,
    createTextNode,
    getElementById(id) {
      const all = [];
      collectAll(rootDoc, all);
      return all.find((el) => el.id === id) || null;
    },
    querySelectorAll(sel) {
      return rootDoc.querySelectorAll(sel);
    },
    querySelector(sel) {
      return rootDoc.querySelector(sel);
    },
    addEventListener(type, fn) {
      addTo(docListeners, type, fn);
    },
  };

  const windowObj = {
    document: documentObj,
    addEventListener(type, fn, opts) {
      const cap = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
      addTo(cap ? winCapture : winBubble, type, fn);
    },
    removeEventListener(type, fn, opts) {
      const cap = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
      removeFrom(cap ? winCapture : winBubble, type, fn);
    },
    dispatchKey(init) {
      let immediateStopped = false;
      let stopped = false;
      const ev = Object.assign({
        type: 'keydown',
        key: '',
        code: '',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        stopImmediatePropagation() {
          immediateStopped = true;
          stopped = true;
        },
      }, init);

      const caps = (winCapture.get(ev.type) || []).slice();
      for (let i = 0; i < caps.length; i += 1) {
        if (immediateStopped) break;
        caps[i].call(windowObj, ev);
      }
      if (!stopped) {
        const bubs = (winBubble.get(ev.type) || []).slice();
        for (let i = 0; i < bubs.length; i += 1) {
          if (immediateStopped) break;
          bubs[i].call(windowObj, ev);
        }
      }
      return ev;
    },
  };

  return { window: windowObj, document: documentObj };
}

function createMockGameEnv(withDom) {
  const stock = {
    metal: 40,
    ore: 30,
    energy_block: 6,
    space_crop: 12,
    electronics: 5,
    bio_ration: 4,
    structure: 8,
  };
  const eventMap = new Map();

  const dss = {
    time: {
      day: 4,
      paused: false,
      pauseUnlocked: false,
      setPaused(v) {
        this.paused = Boolean(v);
      },
    },
    on(name, fn) {
      const arr = eventMap.get(name) || [];
      arr.push(fn);
      eventMap.set(name, arr);
    },
    off(name, fn) {
      const arr = eventMap.get(name);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    emit(name, payload) {
      const arr = (eventMap.get(name) || []).slice();
      for (let i = 0; i < arr.length; i += 1) arr[i](payload || {});
    },
    wormhole: {
      coreOf() { return { block: 'station_core', x: 0, y: 0 }; },
    },
    build: {
      container() { return stock; },
      list() {
        return [
          { type: 'solar_panel', building: false },
          { type: 'solar_panel', building: false },
          { type: 'metal_smelter', building: false },
        ];
      },
    },
    item: {
      count(c, id) { return Math.max(0, Number(c[id]) || 0); },
      contents(c) { return Object.assign({}, c); },
      has(c, req) {
        return Object.keys(req).every((k) => (Number(c[k]) || 0) >= Number(req[k]));
      },
      take(c, req) {
        if (!this.has(c, req)) return false;
        for (const k of Object.keys(req)) c[k] -= Number(req[k]);
        return true;
      },
      addMany(c, items) {
        for (const k of Object.keys(items)) c[k] = (Number(c[k]) || 0) + Number(items[k]);
        return {};
      },
      known() { return true; },
      register() {},
      get() { return null; },
    },
    save: {
      register() {},
    },
  };

  const domEnv = withDom ? createMockDom() : null;
  const screenEl = domEnv ? domEnv.document.createElement('div') : null;
  if (domEnv && screenEl) {
    screenEl.id = 'l7649';
    domEnv.document.body.appendChild(screenEl);
  }

  const R2 = {
    state: { leader: 'deepseek', screen: 'base' },
    asset(rel) { return 'assets/r2/' + String(rel || '').replace(/^\/+/, ''); },
    world: {
      playerLeader() { return 'deepseek'; },
      relation(_a, b) { return { status: b === 'qwen' ? 'ally' : 'neutral' }; },
      tt() { return ['qwen', 'kimi']; },
    },
    ui: {
      screens: Object.create(null),
      order: [],
      current: 'base',
      screenEl,
      o() {},
      zn() {},
      register(id, def) {
        this.screens[id] = def;
        if (!this.order.includes(id)) this.order.push(id);
        this.order.sort((a, b) => (this.screens[a].order ?? 100) - (this.screens[b].order ?? 100));
        return def;
      },
      show(id, opts) {
        const def = this.screens[id];
        if (!def) return false;
        const prev = this.screens[this.current];
        if (prev && typeof prev.leave === 'function') prev.leave();
        this.current = id;
        if (this.screenEl) {
          while (this.screenEl.firstChild) this.screenEl.removeChild(this.screenEl.firstChild);
          def.render(this.screenEl, opts);
        }
        return true;
      },
    },
  };

  // 注册 base / starmap / leader / diplomacy 占位屏以便测试导航切换
  R2.ui.register('base', { label: '母港', order: 10, render() {} });
  R2.ui.register('starmap', { label: '星图', order: 20, render() {} });
  R2.ui.register('leader', { label: '领袖', order: 0, nav: false, render() {} });
  R2.ui.register('diplomacy', { label: '通讯外交', order: 60, render() {} });

  const ctx = {
    console: { log() {}, info() {}, warn() {}, error() {} },
    dss,
    R2,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  if (domEnv) {
    ctx.window = domEnv.window;
    ctx.document = domEnv.document;
  }

  vm.createContext(ctx);
  loadScript(ctx, 'js/r4/r4-core.js');
  loadScript(ctx, 'js/r4/r4-dialogue-engine.js');
  loadScript(ctx, 'js/r4/r4-dialogue-ui.js');
  loadScript(ctx, 'js/r4/r4-affinity.js');
  loadScript(ctx, 'js/r4/r4-quests.js');
  loadScript(ctx, 'js/r4/r4-stories.js');
  loadScript(ctx, 'js/r4/r4-screens.js');

  return { ctx, R2, dss, stock, domEnv };
}

// ==================== 1. 无 DOM 安全载入测试 ====================

test('headless load safety: r4-dialogue-ui and r4-screens load with zero DOM and zero errors', () => {
  const { R2 } = createMockGameEnv(false);

  assert.ok(R2.r4.dialogueUI, 'R2.r4.dialogueUI should be defined');
  assert.ok(R2.r4.screens, 'R2.r4.screens should be defined');
  assert.equal(R2.r4.dialogueUI.isOpen(), false);
  assert.equal(R2.r4.dialogueUI.isLogOpen(), false);
  assert.equal(R2.r4.dialogueUI.isAuto(), false);

  // R2.ui.register 应已注册 quests (order 25) 与 bonds (order 55)
  assert.ok(R2.ui.screens.quests, 'quests screen should be registered');
  assert.equal(R2.ui.screens.quests.label, '委托公告');
  assert.equal(R2.ui.screens.quests.order, 25);

  assert.ok(R2.ui.screens.bonds, 'bonds screen should be registered');
  assert.equal(R2.ui.screens.bonds.label, '羁绊档案');
  assert.equal(R2.ui.screens.bonds.order, 55);

  // 无 DOM 调用所有公开渲染/挂载方法不应抛错
  assert.equal(R2.r4.dialogueUI.mount(), false);
  assert.doesNotThrow(() => R2.r4.dialogueUI.render());
  assert.doesNotThrow(() => R2.r4.dialogueUI.refreshCommBadge());
  assert.equal(R2.r4.screens.mount(), false);
  assert.doesNotThrow(() => R2.r4.screens.refreshTracker());
  assert.equal(R2.r4.screens.enhanceDiplomacyScreen(), 0);
  assert.equal(R2.r4.screens.openGiftModal('qwen'), true);
  assert.equal(R2.r4.screens.isGiftModalOpen(), true);
  assert.equal(R2.r4.screens.closeGiftModal(), true);
  assert.equal(R2.r4.screens.isGiftModalOpen(), false);
});

// ==================== 2. R2.r4.dialogueUI Mock DOM 交互测试 ====================

test('dialogueUI: renders stage, portrait mood, typewriter, choices, log, clock pause shield, and capture-phase Esc', () => {
  const { R2, dss, domEnv } = createMockGameEnv(true);
  const { window, document } = domEnv;

  // 注册一个模拟 R3 r3-esc-back 的冒泡阶段 Esc 监听，验证不会误触发
  let r3EscTriggered = 0;
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) r3EscTriggered += 1;
  }, false);

  R2.r4.dialogue.register({
    id: 'test_ui_scene',
    title: '深空频段测试',
    category: 'bond',
    leaderId: 'qwen',
    repeatable: true,
    steps: [
      { type: 'say', speaker: 'qwen', side: 'right', mood: 'bounce', text: '测试第一句台词。' },
      {
        type: 'choice',
        prompt: '请选择回复：',
        options: [
          { label: '选项一：保持联系', hint: '好感 +5', goto: 'branch_a' },
          { label: '选项二：立刻协作', hint: '标记 flag', effects: [{ type: 'flag', key: 'picked_b', value: true }], goto: 'branch_b' },
        ],
      },
      { type: 'label', name: 'branch_a' },
      { type: 'say', speaker: 'player', side: 'left', text: '选择了分支 A。' },
      { type: 'jump', goto: 'end' },
      { type: 'label', name: 'branch_b' },
      { type: 'say', speaker: 'qwen', side: 'right', mood: 'pulse', text: '收到！分支 B 已经启动。' },
      { type: 'label', name: 'end' },
    ],
  });

  assert.equal(dss.time.paused, false);
  const startRes = R2.r4.dialogue.start('test_ui_scene');
  assert.equal(startRes.ok, true);

  // 自动暂停护盾生效
  assert.equal(dss.time.paused, true);
  assert.equal(dss.time.pauseUnlocked, true);
  assert.equal(R2.r4.dialogueUI.isOpen(), true);

  const overlay = document.getElementById('r4-dialogue-overlay');
  assert.ok(overlay);
  assert.equal(overlay.hidden, false);
  assert.ok(overlay.textContent.includes('深空频段测试'));
  assert.ok(overlay.textContent.includes('羁绊'));

  // 右侧立绘为活跃说话者且带 bounce 动效
  const rightSlot = overlay.querySelector('.r4-dlg-slot-right');
  assert.ok(rightSlot);
  assert.ok(rightSlot.classList.contains('is-speaking'));
  assert.ok(rightSlot.classList.contains('bounce'));

  // 第一次按 Space 立即补全打字机，第二次按 Space 推进至选项步骤
  window.dispatchKey({ key: ' ', code: 'Space' });
  const textEl = overlay.querySelector('.r4-dlg-text');
  assert.equal(textEl.textContent, '测试第一句台词。');

  window.dispatchKey({ key: ' ', code: 'Space' });
  assert.equal(R2.r4.dialogue.getActive().current.type, 'choice');
  const choiceBtns = overlay.querySelectorAll('.r4-dlg-choice-btn');
  assert.equal(choiceBtns.length, 2);

  // 打开历史记录弹窗并用 Esc 关闭（不得关闭对话也不得触发 r3Esc）
  R2.r4.dialogueUI.openLog();
  assert.equal(R2.r4.dialogueUI.isLogOpen(), true);
  const logModal = document.getElementById('r4-dialogue-log');
  assert.equal(logModal.hidden, false);
  assert.ok(logModal.textContent.includes('测试第一句台词。'));

  const esc1 = window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(esc1.defaultPrevented, true);
  assert.equal(R2.r4.dialogueUI.isLogOpen(), false);
  assert.equal(R2.r4.dialogueUI.isOpen(), true);
  assert.equal(r3EscTriggered, 0);

  // 按数字键 2 选择第二个选项
  window.dispatchKey({ key: '2', code: 'Digit2' });
  assert.equal(R2.r4.dialogue.getFlag('picked_b'), true);
  assert.equal(R2.r4.dialogue.getActive().current.type, 'say');
  R2.r4.dialogueUI.finishTyping();
  assert.equal(overlay.querySelector('.r4-dlg-text').textContent, '收到！分支 B 已经启动。');

  // 自动播放开关切换
  assert.equal(R2.r4.dialogueUI.toggleAuto(), true);
  assert.equal(R2.r4.dialogueUI.isAuto(), true);
  assert.equal(R2.r4.dialogueUI.toggleAuto(), false);

  // 按 Esc 关闭整个对话舞台，恢复时钟原状，且依然不触发 r3Esc
  const esc2 = window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(esc2.defaultPrevented, true);
  assert.equal(R2.r4.dialogueUI.isOpen(), false);
  assert.equal(overlay.hidden, true);
  assert.equal(dss.time.paused, false);
  assert.equal(r3EscTriggered, 0);
});

test('dialogueUI: non-intrusive comm badge reflects queued scenes and hides on leader screen', () => {
  const { R2, domEnv } = createMockGameEnv(true);
  const { document } = domEnv;

  R2.r4.dialogue.register({
    id: 'test_queued_comm',
    title: '远方来电',
    category: 'meet',
    leaderId: 'kimi',
    repeatable: true,
    steps: [{ type: 'say', speaker: 'kimi', side: 'right', text: '长夜测绘频段测试。' }],
  });

  R2.r4.dialogue.enqueue('test_queued_comm', { autoStart: false });
  const fab = document.getElementById('r4-comm-fab');
  assert.ok(fab);
  assert.equal(fab.hidden, false);
  assert.ok(fab.textContent.includes('收到深空通讯 (1)'));

  // 切到 leader 页时角标应隐藏
  R2.ui.show('leader');
  assert.equal(fab.hidden, true);

  // 回到 base 页角标重新可见，点击立即播放
  R2.ui.show('base');
  assert.equal(fab.hidden, false);
  fab.click();
  assert.equal(R2.r4.dialogueUI.isOpen(), true);
  assert.equal(fab.hidden, true);
  R2.r4.dialogue.close();
});

// ==================== 3. R2.r4.screens：委托公告、羁绊档案、送礼弹窗、追踪HUD、外交注入 ====================

test('screens: quests screen renders 5 tabs (incl. calendar), main chapters, Help Wanted + Special Orders, and supports accept/deliver', () => {
  const { R2, domEnv } = createMockGameEnv(true);
  const { document } = domEnv;

  R2.r4.quests.refreshBoard(true);
  R2.r4.screens.openQuests('main');

  const screenRoot = R2.ui.screenEl;
  const tabs = screenRoot.querySelectorAll('.r4-tab');
  assert.equal(tabs.length, 5);
  assert.ok(screenRoot.textContent.includes('主线章节'));
  assert.ok(screenRoot.textContent.includes('星际公告板'));
  assert.ok(screenRoot.textContent.includes('AI 娘委托'));
  assert.ok(screenRoot.textContent.includes('星际历法'));
  assert.ok(screenRoot.textContent.includes('完成记录'));

  // 主线 6 章全部渲染且第 1 章已满足太阳能板×2 + 冶炼炉×1 条件
  const cards = screenRoot.querySelectorAll('.r4-card');
  assert.equal(cards.length, 6);
  assert.ok(screenRoot.textContent.includes('余烬重燃'));
  assert.ok(screenRoot.textContent.includes('领取奖励并触发剧情'));

  // 切换到星际公告板标签
  tabs[1].click();
  assert.ok(screenRoot.textContent.includes('日常求援（Help Wanted）'));
  assert.ok(screenRoot.textContent.includes('周期特别委托（Special Orders）'));
  const offers = R2.r4.quests.getBoardOffers();
  assert.equal(offers.daily.length, 3);
  assert.equal(offers.special.length, 2);

  // 接取第一条日常求援，应出现在顶部「当前进行中」横幅
  const acceptBtns = screenRoot.querySelectorAll('.r4-btn-primary');
  assert.ok(acceptBtns.length > 0);
  acceptBtns[0].click();
  assert.equal(R2.r4.quests.getActiveQuests().length, 1);
  assert.ok(screenRoot.textContent.includes('当前进行中（1）'));

  // 切换到 AI 娘委托、星际历法与完成记录标签均安全渲染
  tabs[2].click();
  assert.ok(screenRoot.textContent.includes('AI 娘个人委托'));
  tabs[3].click();
  assert.ok(screenRoot.textContent.includes('星际历法'));
  tabs[4].click();
  assert.ok(screenRoot.textContent.includes('已完成记录'));

  // 确保 quests 界面隐藏任务追踪浮窗
  const tracker = document.getElementById('r4-quest-tracker');
  assert.ok(tracker);
  assert.equal(tracker.hidden, true);
});

test('screens: bonds screen renders 7 AI leaders, bond event button, gift modal & Esc close', () => {
  const { R2, stock, domEnv } = createMockGameEnv(true);
  const { window, document } = domEnv;

  // 提升 qwen 好感至 22，触发第 1 幕个人剧情按钮
  R2.r4.affinity.set('qwen', 22);
  R2.r4.screens.openBonds();

  const screenRoot = R2.ui.screenEl;
  const leaderCards = screenRoot.querySelectorAll('.r4-card');
  assert.equal(leaderCards.length, 7);
  assert.ok(screenRoot.textContent.includes('羁绊档案'));
  assert.ok(screenRoot.textContent.includes('已联络 3 / 7'));
  assert.ok(screenRoot.textContent.includes('★ 触发个人剧情（第 1 幕）'));
  assert.ok(screenRoot.textContent.includes('扫描深空频段（消耗 1 能量块）'));

  // 打开送礼弹窗
  assert.equal(R2.r4.screens.openGiftModal('qwen'), true);
  assert.equal(R2.r4.screens.isGiftModalOpen(), true);
  const giftModal = document.getElementById('r4-gift-modal');
  assert.ok(giftModal);
  assert.equal(giftModal.hidden, false);
  const giftItems = giftModal.querySelectorAll('.r4-gift-item');
  assert.ok(giftItems.length > 0);

  // 按 Esc 应关闭送礼弹窗并拦截冒泡
  const escEv = window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(escEv.defaultPrevented, true);
  assert.equal(R2.r4.screens.isGiftModalOpen(), false);
  assert.equal(giftModal.hidden, true);

  // 重新打开并点击赠送 structure（Qwen 最爱 +18）
  R2.r4.screens.openGiftModal('qwen');
  const beforeStructure = stock.structure;
  const structBtn = giftModal.querySelector('[data-item-id="structure"]');
  assert.ok(structBtn);
  structBtn.click();

  assert.equal(stock.structure, beforeStructure - 1);
  assert.equal(R2.r4.affinity.get('qwen'), 40);
  assert.equal(R2.r4.screens.isGiftModalOpen(), false);
  assert.ok(screenRoot.textContent.includes('最爱：结构件'));

  // 关闭送礼触发的反应对话（若已弹出）
  R2.r4.dialogue.close();
});

test('screens: quest tracker HUD visibility/collapse & diplomacy screen idempotent injection', () => {
  const { R2, domEnv } = createMockGameEnv(true);
  const { document } = domEnv;

  // 在 base 页应显示任务追踪 HUD
  R2.ui.show('base');
  const tracker = document.getElementById('r4-quest-tracker');
  assert.ok(tracker);
  assert.equal(tracker.hidden, false);
  assert.ok(tracker.textContent.includes('任务追踪'));

  // 折叠/展开切换
  assert.equal(R2.r4.screens.toggleTracker(), true);
  assert.equal(tracker.querySelector('.r4-tr-body').hidden, true);
  assert.equal(R2.r4.screens.toggleTracker(), false);
  assert.equal(tracker.querySelector('.r4-tr-body').hidden, false);

  // 在 starmap 页保持显示，在 leader 页隐藏
  R2.ui.show('starmap');
  assert.equal(tracker.hidden, false);
  R2.ui.show('leader');
  assert.equal(tracker.hidden, true);

  // 切到 diplomacy 页并构造模拟 .aev 领袖卡，验证幂等注入
  R2.ui.show('diplomacy');
  const card = document.createElement('div');
  card.className = 'aev muhz3';
  const img = document.createElement('img');
  img.setAttribute('src', 'assets/r2/leaders/qwen.png');
  const actions = document.createElement('div');
  actions.className = 'jjbj0';
  card.appendChild(img);
  card.appendChild(actions);
  R2.ui.screenEl.appendChild(card);

  const n1 = R2.r4.screens.enhanceDiplomacyScreen();
  assert.equal(n1, 1);
  assert.equal(card.getAttribute('data-r4-enhanced'), '1');
  assert.equal(actions.querySelectorAll('.r4-diplo-aff-badge').length, 1);
  assert.ok(actions.textContent.includes('发起对话'));
  assert.ok(actions.textContent.includes('赠送礼物'));

  // 第二次调用保持幂等，不重复追加按钮
  const n2 = R2.r4.screens.enhanceDiplomacyScreen();
  assert.equal(n2, 1);
  assert.equal(actions.querySelectorAll('.r4-diplo-aff-badge').length, 1);
  assert.equal(actions.querySelectorAll('button').length, 2);

  // 离开 diplomacy 页停止定时轮询
  R2.ui.show('base');
});
