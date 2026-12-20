// @ts-check
// R3 WASD 地图平移单元测试（tests/r3-camera-wasd.test.js）
// 运行：node --test --test-force-exit tests/r3-camera-wasd.test.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const SCRIPT_PATH = path.join(ROOT, 'js', 'r3', 'r3-camera-wasd.js');
const SCRIPT_CODE = fs.readFileSync(SCRIPT_PATH, 'utf8');

/** 创建支持捕获/目标/冒泡阶段的轻量事件目标。 */
function createEmitter(parent) {
  const captureMap = new Map();
  const bubbleMap = new Map();

  function getList(map, type) {
    let arr = map.get(type);
    if (!arr) {
      arr = [];
      map.set(type, arr);
    }
    return arr;
  }

  return {
    addEventListener(type, fn, opts) {
      const cap = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
      getList(cap ? captureMap : bubbleMap, type).push(fn);
    },
    removeEventListener(type, fn, opts) {
      const cap = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
      const map = cap ? captureMap : bubbleMap;
      const arr = map.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      if (!ev.target) ev.target = this;
      const chain = [];
      let cur = this;
      while (cur) {
        chain.push(cur);
        cur = cur.__parent || null;
      }
      // 捕获阶段：从顶层向下
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        const list = chain[i].__capture.get(ev.type);
        if (list) {
          for (const fn of list.slice()) fn.call(chain[i], ev);
        }
      }
      // 冒泡阶段：从目标向上
      for (let i = 0; i < chain.length; i += 1) {
        if (i > 0 && !ev.bubbles) break;
        const list = chain[i].__bubble.get(ev.type);
        if (list) {
          for (const fn of list.slice()) fn.call(chain[i], ev);
        }
      }
      return true;
    },
    __capture: captureMap,
    __bubble: bubbleMap,
    __parent: parent || null,
  };
}

class MockEvent {
  constructor(type, init) {
    const o = init || {};
    this.type = type;
    this.bubbles = !!o.bubbles;
    this.cancelable = !!o.cancelable;
    this.composed = !!o.composed;
    this.isTrusted = !!o.isTrusted;
    this.defaultPrevented = false;
    this.target = o.target || null;
    this.code = o.code || '';
    this.key = o.key || '';
    this.ctrlKey = !!o.ctrlKey;
    this.metaKey = !!o.metaKey;
    this.altKey = !!o.altKey;
    this.shiftKey = !!o.shiftKey;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
}

class MockPointerEvent extends MockEvent {
  constructor(type, init) {
    super(type, init);
    const o = init || {};
    this.pointerId = o.pointerId;
    this.button = o.button;
    this.buttons = o.buttons;
    this.clientX = o.clientX;
    this.clientY = o.clientY;
    this.pointerType = o.pointerType || 'mouse';
    this.isPrimary = o.isPrimary !== undefined ? o.isPrimary : true;
  }
}

function createElement(parent, rect) {
  const em = createEmitter(parent);
  return Object.assign(em, {
    isConnected: true,
    offsetWidth: rect.width,
    offsetHeight: rect.height,
    textContent: '',
    tagName: 'DIV',
    isContentEditable: false,
    getBoundingClientRect() {
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    },
  });
}

function setupEnv() {
  const windowObj = createEmitter(null);
  const baseEl = createElement(windowObj, { left: 100, top: 50, width: 800, height: 600 });
  const starEl = createElement(windowObj, { left: 0, top: 0, width: 1200, height: 800 });
  const hintEl = createElement(windowObj, { left: 0, top: 0, width: 300, height: 20 });
  hintEl.textContent = '左键 选择/放置 · 拖动 平移 · 滚轮 缩放 · 右键/Esc 取消';

  const selectors = {
    '.htz .d3a6': baseEl,
    '.ain4k': starEl,
    '.htz .s0y': hintEl,
  };

  const docEmitter = createEmitter(windowObj);
  const documentObj = Object.assign(docEmitter, {
    hidden: false,
    visibilityState: 'visible',
    activeElement: null,
    querySelector(sel) {
      return Object.prototype.hasOwnProperty.call(selectors, sel) ? selectors[sel] : null;
    },
  });

  const rafQueue = [];
  let rafSeq = 1;
  windowObj.requestAnimationFrame = (fn) => {
    const id = rafSeq++;
    rafQueue.push({ id, fn });
    return id;
  };
  windowObj.cancelAnimationFrame = (id) => {
    const idx = rafQueue.findIndex((item) => item.id === id);
    if (idx !== -1) rafQueue.splice(idx, 1);
  };

  const R2 = {
    ui: {
      current: 'base',
      show(screen) {
        this.current = screen;
        return true;
      },
    },
  };

  const dssHandlers = {};
  const dss = {
    on(name, fn) {
      dssHandlers[name] = dssHandlers[name] || [];
      dssHandlers[name].push(fn);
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
    R2,
    dss,
    window: windowObj,
    document: documentObj,
    Event: MockEvent,
    PointerEvent: MockPointerEvent,
    requestAnimationFrame: windowObj.requestAnimationFrame,
    cancelAnimationFrame: windowObj.cancelAnimationFrame,
  };
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: 'js/r3/r3-camera-wasd.js' });

  function recordEvents(target, typeList) {
    const log = [];
    for (const type of typeList) {
      target.addEventListener(type, (ev) => {
        log.push({
          type: ev.type,
          button: ev.button,
          buttons: ev.buttons,
          pointerId: ev.pointerId,
          clientX: ev.clientX,
          clientY: ev.clientY,
          target: ev.target,
        });
      });
    }
    return log;
  }

  function key(type, init) {
    const ev = new MockEvent(type, Object.assign({ bubbles: true, cancelable: true }, init));
    windowObj.dispatchEvent(ev);
    return ev;
  }

  return {
    R2,
    cam: R2.r3Camera,
    window: windowObj,
    document: documentObj,
    baseEl,
    starEl,
    hintEl,
    rafQueue,
    recordEvents,
    key,
  };
}

test('无 DOM 环境中加载不抛错', () => {
  const sandbox = { console, Math, Number, String, Object, Array, Map };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  assert.doesNotThrow(() => {
    vm.runInContext(SCRIPT_CODE, sandbox, { filename: 'js/r3/r3-camera-wasd.js' });
  });
  assert.ok(sandbox.R2 && sandbox.R2.r3Camera);
  assert.equal(sandbox.R2.r3Camera.resolveTarget(), null);
  assert.equal(sandbox.R2.r3Camera.step(0.016), false);
});

test('母港界面（base）：WASD 使用中键平移，方向符号正确，支持 Shift 加速与斜向归一化', () => {
  const env = setupEnv();
  const events = env.recordEvents(env.baseEl, ['pointerdown', 'pointermove', 'pointerup']);
  const speed = env.cam.cfg.speed;
  const dt = 0.02; // 单步 13.6px > 阈值 6px

  // W：镜头上移 -> 地图下移（+dy）
  const downW = env.key('keydown', { code: 'KeyW', key: 'w' });
  assert.equal(downW.defaultPrevented, true);
  assert.equal(env.cam.step(dt), true);
  assert.equal(events[0].type, 'pointerdown');
  assert.equal(events[0].button, 1);
  assert.equal(events[0].buttons, 4);
  assert.equal(events[1].type, 'pointermove');
  assert.ok(Math.abs((events[1].clientX - events[0].clientX) - 0) < 1e-6);
  assert.ok(Math.abs((events[1].clientY - events[0].clientY) - speed * dt) < 1e-6);
  env.key('keyup', { code: 'KeyW', key: 'w' });
  assert.equal(events[events.length - 1].type, 'pointerup');
  assert.equal(events[events.length - 1].button, 1);

  // S：镜头下移 -> 地图上移（-dy）
  events.length = 0;
  env.key('keydown', { code: 'KeyS', key: 's' });
  env.cam.step(dt);
  assert.ok(Math.abs((events[1].clientY - events[0].clientY) - (-speed * dt)) < 1e-6);
  env.key('keyup', { code: 'KeyS', key: 's' });

  // A：镜头左移 -> 地图右移（+dx）
  events.length = 0;
  env.key('keydown', { code: 'KeyA', key: 'a' });
  env.cam.step(dt);
  assert.ok(Math.abs((events[1].clientX - events[0].clientX) - speed * dt) < 1e-6);
  env.key('keyup', { code: 'KeyA', key: 'a' });

  // D：镜头右移 -> 地图左移（-dx），并测试 Shift 加速
  events.length = 0;
  env.key('keydown', { code: 'ShiftLeft', key: 'Shift', shiftKey: true });
  env.key('keydown', { code: 'KeyD', key: 'd', shiftKey: true });
  env.cam.step(dt);
  assert.ok(Math.abs((events[1].clientX - events[0].clientX) - (-speed * env.cam.cfg.boostMultiplier * dt)) < 1e-6);
  env.key('keyup', { code: 'KeyD', key: 'd', shiftKey: true });
  env.key('keyup', { code: 'ShiftLeft', key: 'Shift', shiftKey: false });

  // W + D 斜向归一化
  events.length = 0;
  env.key('keydown', { code: 'KeyW', key: 'w' });
  env.key('keydown', { code: 'KeyD', key: 'd' });
  env.cam.step(dt);
  const dx = events[1].clientX - events[0].clientX;
  const dy = events[1].clientY - events[0].clientY;
  const dist = Math.hypot(dx, dy);
  assert.ok(dx < 0 && dy > 0);
  assert.ok(Math.abs(dist - speed * dt) < 1e-6);
  env.key('keyup', { code: 'KeyW', key: 'w' });
  env.key('keyup', { code: 'KeyD', key: 'd' });
});

test('星图界面（starmap）：WASD 使用左键并在 .ain4k 上触发且冒泡到 window', () => {
  const env = setupEnv();
  env.R2.ui.current = 'starmap';
  const vpEvents = env.recordEvents(env.starEl, ['pointerdown', 'pointermove', 'pointerup']);
  const winEvents = env.recordEvents(env.window, ['pointerdown', 'pointermove', 'pointerup']);

  env.key('keydown', { code: 'KeyA', key: 'a' });
  assert.equal(env.cam.step(0.02), true);
  assert.equal(vpEvents[0].type, 'pointerdown');
  assert.equal(vpEvents[0].button, 0);
  assert.equal(vpEvents[0].buttons, 1);
  assert.equal(winEvents.filter((e) => e.type === 'pointermove').length, 1);
  assert.equal(winEvents.find((e) => e.type === 'pointermove').target, env.starEl);

  env.key('keyup', { code: 'KeyA', key: 'a' });
  assert.equal(winEvents[winEvents.length - 1].type, 'pointerup');
  assert.equal(winEvents[winEvents.length - 1].button, 0);
});

test('非可平移界面（space / tech / leader）：不拦截按键也不派发指针事件', () => {
  const env = setupEnv();
  const baseEvents = env.recordEvents(env.baseEl, ['pointerdown', 'pointermove', 'pointerup']);
  const starEvents = env.recordEvents(env.starEl, ['pointerdown', 'pointermove', 'pointerup']);

  for (const screen of ['space', 'tech', 'leader']) {
    env.R2.ui.current = screen;
    const ev = env.key('keydown', { code: 'KeyW', key: 'w' });
    assert.equal(ev.defaultPrevented, false);
    assert.equal(env.cam.step(0.02), false);
  }
  assert.equal(baseEvents.length, 0);
  assert.equal(starEvents.length, 0);
});

test('输入框焦点与 Ctrl/Alt/Meta 组合键被忽略', () => {
  const env = setupEnv();
  const baseEvents = env.recordEvents(env.baseEl, ['pointerdown', 'pointermove', 'pointerup']);

  for (const mod of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    const ev = env.key('keydown', Object.assign({ code: 'KeyW', key: 'w' }, mod));
    assert.equal(ev.defaultPrevented, false);
    assert.equal(env.cam.step(0.02), false);
  }

  for (const tagName of ['INPUT', 'TEXTAREA']) {
    const inputEl = { tagName, isContentEditable: false };
    env.document.activeElement = inputEl;
    const ev = env.key('keydown', { code: 'KeyD', key: 'd', target: inputEl });
    assert.equal(ev.defaultPrevented, false);
    assert.equal(env.cam.step(0.02), false);
  }
  env.document.activeElement = null;
  assert.equal(baseEvents.length, 0);
});

test('真实 pointerdown 与 wheel 会立即结束当前合成拖动', () => {
  const env = setupEnv();
  const events = env.recordEvents(env.baseEl, ['pointerdown', 'pointermove', 'pointerup']);

  env.key('keydown', { code: 'KeyW', key: 'w' });
  env.cam.step(0.02);
  assert.equal(env.cam.getState().dragging, true);

  // 真实 pointerdown 触发 -> 结束合成拖动并挂起后续合成推进
  env.window.dispatchEvent(new MockPointerEvent('pointerdown', { isTrusted: true, bubbles: true, button: 0 }));
  assert.equal(env.cam.getState().dragging, false);
  assert.equal(env.cam.getState().realPointerDown, true);
  assert.equal(events[events.length - 1].type, 'pointerup');
  assert.equal(env.cam.step(0.02), false);

  // 真实 pointerup 后恢复
  env.window.dispatchEvent(new MockPointerEvent('pointerup', { isTrusted: true, bubbles: true, button: 0 }));
  assert.equal(env.cam.getState().realPointerDown, false);
  assert.equal(env.cam.step(0.02), true);
  assert.equal(env.cam.getState().dragging, true);

  // 真实 wheel 触发 -> 立即结束合成拖动
  env.window.dispatchEvent(new MockEvent('wheel', { isTrusted: true, bubbles: true }));
  assert.equal(env.cam.getState().dragging, false);
  env.cam.stop();
});

test('窗口 blur 会清空按键并安全收尾', () => {
  const env = setupEnv();
  const events = env.recordEvents(env.baseEl, ['pointerdown', 'pointermove', 'pointerup']);

  env.key('keydown', { code: 'KeyD', key: 'd' });
  env.cam.step(0.02);
  assert.equal(env.cam.getState().dragging, true);

  env.window.dispatchEvent(new MockEvent('blur'));
  const st = env.cam.getState();
  assert.equal(st.dragging, false);
  assert.equal(st.held.d, false);
  assert.equal(st.shiftHeld, false);
  assert.equal(events[events.length - 1].type, 'pointerup');
});

test('R2.ui.show("base") 会追加一次 WASD 提示', () => {
  const env = setupEnv();
  // 安装时 current 已为 base，已追加一次
  assert.equal(env.hintEl.textContent, '左键 选择/放置 · 拖动 平移 · 滚轮 缩放 · 右键/Esc 取消 · WASD 平移');
  env.R2.ui.show('base');
  env.R2.ui.show('base');
  const occurrences = env.hintEl.textContent.split('WASD 平移').length - 1;
  assert.equal(occurrences, 1);
});
