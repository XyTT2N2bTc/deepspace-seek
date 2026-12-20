// @ts-check
// R3 时间加速单元测试（tests/r3-time-speed.test.js）
// 运行：node --test --test-force-exit tests/r3-time-speed.test.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const CORE_CODE = fs.readFileSync(path.join(ROOT, 'js', '00-core.js'), 'utf8');
const TIME_CODE = fs.readFileSync(path.join(ROOT, 'js', '10-time.js'), 'utf8');
const SPEED_CODE = fs.readFileSync(path.join(ROOT, 'js', 'r3', 'r3-time-speed.js'), 'utf8');

function setupHeadless(opts) {
  const tickCalls = [];
  const R2 = opts && opts.withAutoTick
    ? {
      base: {
        auto: {
          tick(payload) {
            tickCalls.push(payload.dt);
            return payload.dt;
          },
        },
      },
    }
    : undefined;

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
    R2,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CORE_CODE, sandbox, { filename: 'js/00-core.js' });
  vm.runInContext(TIME_CODE, sandbox, { filename: 'js/10-time.js' });
  vm.runInContext(SPEED_CODE, sandbox, { filename: 'js/r3/r3-time-speed.js' });

  return {
    sandbox,
    dss: sandbox.dss,
    R2: sandbox.R2,
    speed: sandbox.R2.r3Speed,
    tickCalls,
  };
}

function createMockButton() {
  const listeners = new Map();
  const attrs = new Map();
  const btn = {
    type: '',
    className: '',
    textContent: '',
    title: '',
    disabled: false,
    style: {},
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    click() {
      const list = listeners.get('click') || [];
      for (const fn of list) fn({ target: btn });
    },
    remove() {
      if (btn._parent) {
        const idx = btn._parent.children.indexOf(btn);
        if (idx !== -1) btn._parent.children.splice(idx, 1);
        btn._parent = null;
      }
    },
    _parent: null,
  };
  return btn;
}

function setupDomEnv() {
  const winListeners = new Map();
  const windowObj = {
    addEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      list.push(fn);
      winListeners.set(type, list);
    },
    dispatchKey(init) {
      const ev = Object.assign({
        type: 'keydown',
        code: '',
        key: '',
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
      const list = winListeners.get('keydown') || [];
      for (const fn of list) fn(ev);
      return ev;
    },
  };

  const navEl = {
    hidden: false,
    children: [],
    set textContent(v) {
      if (v === '') {
        for (const c of this.children) c._parent = null;
        this.children.length = 0;
      }
    },
    appendChild(el) {
      el._parent = this;
      this.children.push(el);
      return el;
    },
    querySelectorAll(sel) {
      if (sel === '[data-r3-speed]') {
        return this.children.filter((c) => c.getAttribute('data-r3-speed') !== null);
      }
      return [];
    },
  };

  const documentObj = {
    activeElement: null,
    createElement(tag) {
      assert.equal(tag, 'button');
      return createMockButton();
    },
  };

  const R2 = {
    ui: {
      booted: true,
      current: 'base',
      navEl,
      zn() {
        navEl.textContent = '';
        navEl.hidden = R2.ui.current === 'leader';
      },
      togglePause() {
        if (R2.ui.current === 'leader') return;
        sandbox.dss.time.unlock('pause');
        sandbox.dss.time.setPaused(!sandbox.dss.time.paused);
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
    R2,
    window: windowObj,
    document: documentObj,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CORE_CODE, sandbox, { filename: 'js/00-core.js' });
  vm.runInContext(TIME_CODE, sandbox, { filename: 'js/10-time.js' });
  vm.runInContext(SPEED_CODE, sandbox, { filename: 'js/r3/r3-time-speed.js' });

  return {
    dss: sandbox.dss,
    R2: sandbox.R2,
    speed: sandbox.R2.r3Speed,
    window: windowObj,
    document: documentObj,
    navEl,
  };
}

test('无 DOM 加载：保留 msPerDay[0]=30000，全部档位与暂停在 load/newgame/旧档后保持解锁', () => {
  const { dss, speed } = setupHeadless();
  assert.deepEqual(Array.from(dss.cfg.msPerDay), [30000, 15000, 6000, 3000, 1000]);

  for (const label of ['load', 'newgame', 'legacy']) {
    if (label === 'newgame') {
      dss.time.loadState(undefined);
    } else if (label === 'legacy') {
      dss.time.loadState({ day: 12, speed: 0, unlocked: [0], paused: false, pause: true });
      assert.equal(dss.time.day, 12);
    }
    for (let i = 0; i < 5; i += 1) {
      assert.equal(dss.time.isUnlocked(i), true, label + ' should unlock speed ' + i);
    }
    assert.equal(dss.time.isUnlocked('pause'), true, label + ' should unlock pause');
  }

  // dss.time.update(3000) 在 1x/10x/30x 下的推进天数
  speed.setSpeed(0);
  dss.time.acc = 0;
  assert.equal(dss.time.update(3000), 0);

  speed.setSpeed(3);
  dss.time.acc = 0;
  assert.equal(dss.time.update(3000), 1);

  speed.setSpeed(4);
  dss.time.acc = 0;
  assert.equal(dss.time.update(3000), 3);
});

test('setSpeed / speedUp / speedDown / cycleSpeed 与暂停联动', () => {
  const { dss, speed } = setupHeadless();
  assert.equal(speed.getIndex(), 0);
  assert.equal(speed.getMultiplier(), 1);
  assert.equal(speed.getLabel(), '1x');

  dss.time.setPaused(true);
  // speedUp 会自动取消暂停
  assert.equal(speed.speedUp(), true);
  assert.equal(speed.getIndex(), 1);
  assert.equal(speed.getLabel(), '2x');
  assert.equal(dss.time.paused, false);

  // speedDown 保持当前暂停状态
  dss.time.setPaused(true);
  assert.equal(speed.speedDown(), true);
  assert.equal(speed.getIndex(), 0);
  assert.equal(dss.time.paused, true);

  // setSpeed 默认取消暂停；unpause: false 可保持暂停
  speed.setSpeed(4, { unpause: false });
  assert.equal(speed.getIndex(), 4);
  assert.equal(speed.getMultiplier(), 30);
  assert.equal(speed.getLabel(), '30x');
  assert.equal(dss.time.paused, true);

  // cycleSpeed 从最后一档回到 0 并取消暂停
  speed.cycleSpeed();
  assert.equal(speed.getIndex(), 0);
  assert.equal(dss.time.paused, false);
});

test('R2.base.auto.tick 按倍率放大并按 <=5000ms 分片，暂停时不放大', () => {
  const { dss, R2, speed, tickCalls } = setupHeadless({ withAutoTick: true });

  // 1x：原样透传
  speed.setSpeed(0);
  R2.base.auto.tick({ dt: 100 });
  assert.deepEqual(tickCalls, [100]);

  // 10x：100 -> 1000
  tickCalls.length = 0;
  speed.setSpeed(3);
  R2.base.auto.tick({ dt: 100 });
  assert.deepEqual(tickCalls, [1000]);

  // 30x：400 -> 12000，分片为 5000, 5000, 2000
  tickCalls.length = 0;
  speed.setSpeed(4);
  R2.base.auto.tick({ dt: 400 });
  assert.deepEqual(tickCalls, [5000, 5000, 2000]);
  assert.equal(tickCalls.reduce((a, b) => a + b, 0), 12000);

  // 暂停时直接透传单次原始 dt
  tickCalls.length = 0;
  dss.time.setPaused(true);
  R2.base.auto.tick({ dt: 400 });
  assert.deepEqual(tickCalls, [400]);
});

test('快捷键与底栏按钮（- / 流速 / +）正常工作并正确过滤忽略条件', () => {
  const env = setupDomEnv();
  const { dss, R2, speed, window: win, document: doc, navEl } = env;

  R2.ui.zn();
  assert.equal(navEl.children.length, 3);
  assert.equal(navEl.children[0].textContent, '-');
  assert.equal(navEl.children[0].disabled, true);
  assert.equal(navEl.children[1].textContent, '1x');
  assert.equal(navEl.children[2].textContent, '+');
  assert.equal(navEl.children[2].disabled, false);

  // Digit1-Digit5 与 Numpad3
  const e5 = win.dispatchKey({ code: 'Digit5', key: '5' });
  assert.equal(e5.defaultPrevented, true);
  assert.equal(speed.getIndex(), 4);
  assert.equal(navEl.children[1].textContent, '30x');
  assert.equal(navEl.children[2].disabled, true);
  assert.equal(navEl.children[0].disabled, false);
  assert.ok(navEl.children[1].className.includes('active'));

  const e3 = win.dispatchKey({ code: 'Numpad3', key: '3' });
  assert.equal(e3.defaultPrevented, true);
  assert.equal(speed.getIndex(), 2);
  assert.equal(navEl.children[1].textContent, '5x');

  // Equal / NumpadAdd / Minus / NumpadSubtract
  win.dispatchKey({ code: 'Equal', key: '=' });
  assert.equal(speed.getIndex(), 3);
  win.dispatchKey({ code: 'NumpadAdd', key: '+' });
  assert.equal(speed.getIndex(), 4);
  win.dispatchKey({ code: 'Minus', key: '-' });
  assert.equal(speed.getIndex(), 3);
  win.dispatchKey({ code: 'NumpadSubtract', key: '-' });
  assert.equal(speed.getIndex(), 2);

  // Space 切换暂停
  const eSp = win.dispatchKey({ code: 'Space', key: ' ' });
  assert.equal(eSp.defaultPrevented, true);
  assert.equal(dss.time.paused, true);
  assert.equal(navEl.children[1].className.includes('active'), false);
  win.dispatchKey({ code: 'Space', key: ' ' });
  assert.equal(dss.time.paused, false);

  // 点击底栏按钮
  navEl.children[2].click();
  assert.equal(speed.getIndex(), 3);
  navEl.children[0].click();
  assert.equal(speed.getIndex(), 2);
  navEl.children[1].click();
  assert.equal(speed.getIndex(), 3);

  // Ctrl / Alt / Meta 忽略
  for (const mod of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    const ev = win.dispatchKey(Object.assign({ code: 'Digit1', key: '1' }, mod));
    assert.equal(ev.defaultPrevented, false);
  }
  assert.equal(speed.getIndex(), 3);

  // INPUT / TEXTAREA 聚焦忽略
  for (const tagName of ['INPUT', 'TEXTAREA']) {
    const el = { tagName, isContentEditable: false };
    doc.activeElement = el;
    const ev = win.dispatchKey({ code: 'Digit1', key: '1', target: el });
    assert.equal(ev.defaultPrevented, false);
  }
  doc.activeElement = null;
  assert.equal(speed.getIndex(), 3);

  // leader 页面隐藏底栏按钮并忽略快捷键
  R2.ui.current = 'leader';
  R2.ui.zn();
  assert.equal(navEl.hidden, true);
  assert.equal(navEl.children.length, 0);
  const eLeader = win.dispatchKey({ code: 'Digit1', key: '1' });
  assert.equal(eLeader.defaultPrevented, false);
  assert.equal(speed.getIndex(), 3);
});
