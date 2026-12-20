'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCRIPT_PATH = path.resolve(__dirname, '../js/r3/r3-select-popup.js');
const SCRIPT_CODE = fs.readFileSync(SCRIPT_PATH, 'utf8');

function createHarness() {
  let clickCount = 0;
  let ariaExpanded = 'false';
  const listeners = [];
  const ring = {
    style: { display: 'none' },
  };
  const sideBtn = {
    getAttribute(name) {
      return name === 'aria-expanded' ? ariaExpanded : null;
    },
    setAttribute(name, val) {
      if (name === 'aria-expanded') ariaExpanded = String(val);
    },
    addEventListener(type, fn) {
      if (type === 'click') listeners.push(fn);
    },
    click() {
      clickCount += 1;
      for (const fn of listeners) fn({ type: 'click' });
      ariaExpanded = ariaExpanded === 'true' ? 'false' : 'true';
    },
  };

  const observers = [];
  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target, opts) {
      this.target = target;
      this.opts = opts;
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger() {
      if (!this.disconnected) this.cb([]);
    }
  }

  const sandbox = {
    console,
    WeakSet,
    MutationObserver: MockMutationObserver,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    R2: {
      ui: {
        show() {},
      },
    },
    document: {
      readyState: 'complete',
      body: {},
      querySelector(sel) {
        if (sel === '.htz .ffykw') return ring;
        if (sel === '.htz .r2fs-dock button[data-key="side"]') return sideBtn;
        return null;
      },
      addEventListener() {},
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: SCRIPT_PATH });

  return {
    api: sandbox.R2.r3SelectPopup,
    ring,
    sideBtn,
    observers,
    getClickCount: () => clickCount,
    getExpanded: () => ariaExpanded,
    setExpanded: (v) => { ariaExpanded = String(v); },
  };
}

test('selecting a building auto-opens collapsed side panel', () => {
  const h = createHarness();
  assert.equal(h.getExpanded(), 'false');
  assert.equal(h.getClickCount(), 0);

  h.ring.style.display = 'block';
  h.api.sync();

  assert.equal(h.getExpanded(), 'true');
  assert.equal(h.getClickCount(), 1);
  assert.equal(h.api.getState().autoOpened, true);
  assert.equal(h.api.getState().lastSelected, true);
});

test('deselecting auto-collapses panel when it was auto-opened', () => {
  const h = createHarness();

  h.ring.style.display = 'block';
  h.api.sync();
  assert.equal(h.getExpanded(), 'true');
  assert.equal(h.api.getState().autoOpened, true);

  h.ring.style.display = 'none';
  h.api.sync();

  assert.equal(h.getExpanded(), 'false');
  assert.equal(h.getClickCount(), 2);
  assert.equal(h.api.getState().autoOpened, false);
  assert.equal(h.api.getState().lastSelected, false);
});

test('does not click or auto-collapse when side panel was already manually open', () => {
  const h = createHarness();
  h.setExpanded('true');

  h.ring.style.display = 'block';
  h.api.sync();
  assert.equal(h.getExpanded(), 'true');
  assert.equal(h.getClickCount(), 0);
  assert.equal(h.api.getState().autoOpened, false);

  h.ring.style.display = 'none';
  h.api.sync();
  assert.equal(h.getExpanded(), 'true');
  assert.equal(h.getClickCount(), 0);
});

test('manual toggle while open clears autoOpened flag', () => {
  const h = createHarness();

  h.ring.style.display = 'block';
  h.api.sync();
  assert.equal(h.getExpanded(), 'true');
  assert.equal(h.api.getState().autoOpened, true);

  // User manually closes and re-opens the panel
  h.sideBtn.click();
  assert.equal(h.getExpanded(), 'false');
  assert.equal(h.api.getState().autoOpened, false);
  h.sideBtn.click();
  assert.equal(h.getExpanded(), 'true');
  assert.equal(h.api.getState().autoOpened, false);

  // Deselecting should NOT auto-collapse now
  h.ring.style.display = 'none';
  h.api.sync();
  assert.equal(h.getExpanded(), 'true');
  assert.equal(h.getClickCount(), 3);
});
