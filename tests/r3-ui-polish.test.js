'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCRIPT_PATH = path.resolve(__dirname, '../js/r3/r3-ui-polish.js');
const SCRIPT_CODE = fs.readFileSync(SCRIPT_PATH, 'utf8');

test('loads safely in no-DOM environment', () => {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    R2: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: SCRIPT_PATH });

  assert.equal(typeof sandbox.R2.r3UiPolish.install, 'function');
  assert.equal(typeof sandbox.R2.r3UiPolish.syncLayout, 'function');
  assert.equal(typeof sandbox.R2.r3UiPolish.getMetrics, 'function');
  assert.equal(sandbox.R2.r3UiPolish.getMetrics().attached, false);
});

test('injects #r3-ui-polish-style with card height, left gutter, and --r3-hud-bottom rules', () => {
  const appended = [];
  const styleProps = {};
  const uwi9 = { offsetTop: 8, offsetHeight: 196 };
  const htz = {
    style: {
      setProperty(k, v) { styleProps[k] = v; },
    },
    querySelector(sel) {
      if (sel === '.uwi9') return uwi9;
      return null;
    },
  };

  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    window: { addEventListener() {} },
    R2: { ui: { show() {} } },
    document: {
      readyState: 'complete',
      head: { appendChild(el) { appended.push(el); } },
      getElementById(id) { return appended.find((el) => el.id === id) || null; },
      createElement(tag) { return { tagName: tag.toUpperCase(), id: '', textContent: '' }; },
      querySelector(sel) {
        if (sel === '.htz.r2fs-base' || sel === '.htz') return htz;
        return null;
      },
      addEventListener() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: SCRIPT_PATH });

  assert.equal(appended.length, 1);
  assert.equal(appended[0].id, 'r3-ui-polish-style');
  assert.match(appended[0].textContent, /--r3-hud-bottom/);
  assert.match(appended[0].textContent, /left:\s*74px/);
  assert.match(appended[0].textContent, /height:\s*114px/);
  assert.match(appended[0].textContent, /\.r3-save-fab/);

  // 8 + 196 + 8 = 212px
  assert.equal(styleProps['--r3-hud-bottom'], '212px');
  assert.equal(sandbox.R2.r3UiPolish.getMetrics().hudBottom, 212);
});

test('clamps --r3-hud-bottom to >= 184px when HUD is short', () => {
  const styleProps = {};
  const uwi9 = { offsetTop: 8, offsetHeight: 120 };
  const htz = {
    style: {
      setProperty(k, v) { styleProps[k] = v; },
    },
    querySelector(sel) {
      if (sel === '.uwi9') return uwi9;
      return null;
    },
  };
  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    window: { addEventListener() {} },
    R2: {},
    document: {
      readyState: 'complete',
      head: { appendChild() {} },
      getElementById() { return null; },
      createElement(tag) { return { tagName: tag.toUpperCase(), id: '', textContent: '' }; },
      querySelector(sel) {
        if (sel === '.htz.r2fs-base' || sel === '.htz') return htz;
        return null;
      },
      addEventListener() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: SCRIPT_PATH });

  assert.equal(styleProps['--r3-hud-bottom'], '184px');
  assert.equal(sandbox.R2.r3UiPolish.getMetrics().hudBottom, 184);

  // Dynamic HUD growth updates CSS var
  uwi9.offsetHeight = 230;
  sandbox.R2.r3UiPolish.syncLayout();
  assert.equal(styleProps['--r3-hud-bottom'], '246px');
});
