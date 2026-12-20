// @ts-check
// R3 Esc 返回上一级单元测试（tests/r3-esc-back.test.js）
// 运行：node --test --test-force-exit tests/r3-esc-back.test.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const SCRIPT_CODE = fs.readFileSync(path.join(ROOT, 'js', 'r3', 'r3-esc-back.js'), 'utf8');

function createDomEnv(opts) {
  const captureListeners = new Map();
  const bubbleListeners = new Map();

  function add(map, type, fn) {
    const arr = map.get(type) || [];
    arr.push(fn);
    map.set(type, arr);
  }

  function remove(map, type, fn) {
    const arr = map.get(type);
    if (!arr) return;
    const idx = arr.indexOf(fn);
    if (idx !== -1) arr.splice(idx, 1);
  }

  const windowObj = {
    addEventListener(type, fn, options) {
      const cap = typeof options === 'boolean' ? options : !!(options && options.capture);
      add(cap ? captureListeners : bubbleListeners, type, fn);
    },
    removeEventListener(type, fn, options) {
      const cap = typeof options === 'boolean' ? options : !!(options && options.capture);
      remove(cap ? captureListeners : bubbleListeners, type, fn);
    },
    dispatchKey(init) {
      const ev = Object.assign({
        type: 'keydown',
        key: 'Escape',
        code: 'Escape',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        target: null,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      }, init);
      const capList = (captureListeners.get(ev.type) || []).slice();
      for (const fn of capList) fn.call(windowObj, ev);
      const bubList = (bubbleListeners.get(ev.type) || []).slice();
      for (const fn of bubList) fn.call(windowObj, ev);
      return ev;
    },
  };

  const state = {
    modalOpen: false,
    modalClosedCount: 0,
    buildOpen: false,
    sideOpen: false,
    buildClicks: 0,
    sideClicks: 0,
    spaceTargetPanelVisible: false,
    spaceFocusTargetId: null,
    localBaseConsumesEsc: false,
    spaceLocalClearedCount: 0,
  };

  const modalEl = {
    isConnected: true,
    parentNode: {
      removeChild() {
        state.modalOpen = false;
      },
    },
  };

  const buildBtn = {
    isConnected: true,
    click() {
      state.buildClicks += 1;
      state.buildOpen = false;
    },
  };

  const sideBtn = {
    isConnected: true,
    click() {
      state.sideClicks += 1;
      state.sideOpen = false;
    },
  };

  const spaceTargetPanel = {
    classList: {
      contains(cls) {
        if (cls === 'pqh') return !state.spaceTargetPanelVisible;
        return false;
      },
    },
  };

  const documentObj = {
    activeElement: null,
    querySelector(sel) {
      if (sel === '.qci9t') return state.modalOpen ? modalEl : null;
      if (sel === '.htz .r2fs-dock button[data-key="build"][aria-expanded="true"]') {
        return state.buildOpen ? buildBtn : null;
      }
      if (sel === '.htz .r2fs-dock button[data-key="side"][aria-expanded="true"]') {
        return state.sideOpen ? sideBtn : null;
      }
      if (sel === '.w2q') return spaceTargetPanel;
      return null;
    },
  };

  const localCleanups = [];

  const R2 = {
    space: {
      getState() {
        return {
          player: {
            focusTargetId: state.spaceFocusTargetId,
          },
        };
      },
    },
    gameover: {
      close() {
        state.modalClosedCount += 1;
        state.modalOpen = false;
      },
    },
    ui: {
      booted: true,
      current: 'base',
      screens: {
        leader: {},
        base: {},
        starmap: {},
        space: {},
        shipyard: {},
        tech: {},
        diplomacy: {},
      },
      show(screen) {
        // 清理上一次界面的本地监听
        while (localCleanups.length > 0) {
          const fn = localCleanups.pop();
          if (fn) fn();
        }
        R2.ui.current = screen;
        // 模拟 r2-base-ui.js / r2-space-ui.js 在 render() 中动态注册 window keydown 监听
        if (screen === 'base') {
          const baseEsc = (ev) => {
            if (ev.key === 'Escape' && state.localBaseConsumesEsc) {
              state.localBaseConsumesEsc = false;
              ev.preventDefault();
            }
          };
          windowObj.addEventListener('keydown', baseEsc);
          localCleanups.push(() => windowObj.removeEventListener('keydown', baseEsc));
        } else if (screen === 'space') {
          const spaceEsc = (ev) => {
            if (ev.key === 'Escape' && (state.spaceFocusTargetId || state.spaceTargetPanelVisible)) {
              state.spaceFocusTargetId = null;
              state.spaceTargetPanelVisible = false;
              state.spaceLocalClearedCount += 1;
              // 注意：r2-space-ui.js 原生不调 preventDefault()
            }
          };
          windowObj.addEventListener('keydown', spaceEsc);
          localCleanups.push(() => windowObj.removeEventListener('keydown', spaceEsc));
        }
        return true;
      },
    },
  };

  const dssListeners = new Map();
  const dss = {
    on(name, fn) {
      add(dssListeners, name, fn);
    },
    emit(name, payload) {
      for (const fn of dssListeners.get(name) || []) fn(payload || {});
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
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: 'js/r3/r3-esc-back.js' });

  if (opts && opts.initialScreen) {
    R2.ui.show(opts.initialScreen);
  }

  return {
    R2,
    esc: R2.r3Esc,
    dss,
    window: windowObj,
    document: documentObj,
    state,
  };
}

test('无 DOM 环境加载不抛错，back() 返回 noop', () => {
  const sandbox = { console, Math, Number, String, Object, Array, Map };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  assert.doesNotThrow(() => {
    vm.runInContext(SCRIPT_CODE, sandbox, { filename: 'js/r3/r3-esc-back.js' });
  });
  assert.ok(sandbox.R2 && sandbox.R2.r3Esc);
  assert.deepEqual(Object.assign({}, sandbox.R2.r3Esc.back()), { ok: false, action: 'noop' });
});

test('多级历史栈：base -> starmap -> space，逐级按 Esc 回退且不停在 leader', () => {
  const env = createDomEnv({ initialScreen: 'base' });
  env.R2.ui.show('starmap');
  env.R2.ui.show('space');
  assert.deepEqual(Array.from(env.esc.getHistory()), ['base', 'starmap']);

  const e1 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e1.defaultPrevented, true);
  assert.equal(env.R2.ui.current, 'starmap');

  const e2 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e2.defaultPrevented, true);
  assert.equal(env.R2.ui.current, 'base');

  // 已在母港且无展开浮层，再按 Esc 保持母港，不退回 leader
  const e3 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e3.defaultPrevented, false);
  assert.equal(env.R2.ui.current, 'base');
});

test('管理界面跨页跳转：base -> shipyard -> tech，Esc 逐级返回', () => {
  const env = createDomEnv({ initialScreen: 'base' });
  env.R2.ui.show('shipyard');
  env.R2.ui.show('tech');
  assert.deepEqual(Array.from(env.esc.getHistory()), ['base', 'shipyard']);

  env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(env.R2.ui.current, 'shipyard');

  env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(env.R2.ui.current, 'base');
});

test('防环去重：base -> tech -> shipyard -> tech，Esc 经 shipyard 回到 base 不死循环', () => {
  const env = createDomEnv({ initialScreen: 'base' });
  env.R2.ui.show('tech');
  env.R2.ui.show('shipyard');
  env.R2.ui.show('tech');
  assert.deepEqual(Array.from(env.esc.getHistory()), ['base', 'shipyard']);

  env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(env.R2.ui.current, 'shipyard');

  env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(env.R2.ui.current, 'base');
});

test('母港优先级：本地取消放置/选中 > 收起 build 浮层 > 收起 side 浮层 > 无操作', () => {
  const env = createDomEnv({ initialScreen: 'base' });
  env.state.localBaseConsumesEsc = true;
  env.state.buildOpen = true;
  env.state.sideOpen = true;

  // 第 1 次 Esc：被 base 本地监听（render 内动态注册）consume，不关闭浮层
  const e1 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e1.defaultPrevented, true);
  assert.equal(env.state.buildClicks, 0);
  assert.equal(env.state.sideClicks, 0);

  // 第 2 次 Esc：收起 build 浮层
  const e2 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e2.defaultPrevented, true);
  assert.equal(env.state.buildClicks, 1);
  assert.equal(env.state.sideClicks, 0);

  // 第 3 次 Esc：收起 side 浮层
  const e3 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e3.defaultPrevented, true);
  assert.equal(env.state.sideClicks, 1);

  // 第 4 次 Esc：停留母港
  const e4 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e4.defaultPrevented, false);
  assert.equal(env.R2.ui.current, 'base');
});

test('2D 太空优先级：先让本地清选中/优先目标，第二次 Esc 再返回 starmap', () => {
  const env = createDomEnv({ initialScreen: 'base' });
  env.R2.ui.show('starmap');
  env.R2.ui.show('space');

  // 情况 A：存在 target panel（.w2q 可见）
  env.state.spaceTargetPanelVisible = true;
  const e1 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e1.defaultPrevented, true);
  assert.equal(env.state.spaceLocalClearedCount, 1);
  assert.equal(env.R2.ui.current, 'space');

  // 情况 B：存在 focusTargetId
  env.state.spaceFocusTargetId = 'enemy_1';
  const e2 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e2.defaultPrevented, true);
  assert.equal(env.state.spaceLocalClearedCount, 2);
  assert.equal(env.R2.ui.current, 'space');

  // 情况 C：无选中/优先目标 -> 返回 starmap
  const e3 = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(e3.defaultPrevented, true);
  assert.equal(env.R2.ui.current, 'starmap');
});

test('结算弹窗优先级：有 .qci9t 时 Esc 仅关闭弹窗，不切换界面', () => {
  const env = createDomEnv({ initialScreen: 'base' });
  env.R2.ui.show('tech');
  env.state.modalOpen = true;

  const ev = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(env.state.modalClosedCount, 1);
  assert.equal(env.state.modalOpen, false);
  assert.equal(env.R2.ui.current, 'tech');
});

test('输入框聚焦仅失焦不跳转；Ctrl+Esc 与 leader 页面被忽略', () => {
  const env = createDomEnv({ initialScreen: 'base' });
  env.R2.ui.show('tech');

  let blurred = false;
  const input = {
    tagName: 'INPUT',
    isContentEditable: false,
    blur() { blurred = true; },
  };
  env.document.activeElement = input;
  const eInput = env.window.dispatchKey({ key: 'Escape', code: 'Escape', target: input });
  assert.equal(eInput.defaultPrevented, true);
  assert.equal(blurred, true);
  assert.equal(env.R2.ui.current, 'tech');
  env.document.activeElement = null;

  // Ctrl+Esc 忽略
  const eCtrl = env.window.dispatchKey({ key: 'Escape', code: 'Escape', ctrlKey: true });
  assert.equal(eCtrl.defaultPrevented, false);
  assert.equal(env.R2.ui.current, 'tech');

  // leader 界面忽略
  env.R2.ui.show('leader');
  const eLeader = env.window.dispatchKey({ key: 'Escape', code: 'Escape' });
  assert.equal(eLeader.defaultPrevented, false);
  assert.equal(env.R2.ui.current, 'leader');
});
