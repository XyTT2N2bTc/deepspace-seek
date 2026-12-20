'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCRIPT_PATH = path.resolve(__dirname, '../js/r3/r3-build-progress.js');
const SCRIPT_CODE = fs.readFileSync(SCRIPT_PATH, 'utf8');

function makeClassList() {
  const set = new Set();
  return {
    add(c) { set.add(c); },
    remove(c) { set.delete(c); },
    contains(c) { return set.has(c); },
  };
}

function makeEl(tag, className, text) {
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    className: className || '',
    classList: makeClassList(),
    textContent: text || '',
    style: {},
    children,
    appendChild(child) {
      children.push(child);
      child.parentElement = el;
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentElement = null;
    },
    remove() {
      if (el.parentElement) el.parentElement.removeChild(el);
    },
    querySelector(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      if (!cls) return null;
      for (const c of children) {
        if (String(c.className || '').split(/\s+/).includes(cls)) return c;
        const found = c.querySelector(sel);
        if (found) return found;
      }
      return null;
    },
    querySelectorAll(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      const out = [];
      if (!cls) return out;
      for (const c of children) {
        if (String(c.className || '').split(/\s+/).includes(cls)) out.push(c);
        out.push(...c.querySelectorAll(sel));
      }
      return out;
    },
  };
  return el;
}

test('loads safely in no-DOM environment', () => {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    R2: {},
    dss: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: SCRIPT_PATH });

  assert.equal(typeof sandbox.R2.r3BuildProgress.install, 'function');
  assert.equal(typeof sandbox.R2.r3BuildProgress.refresh, 'function');
  assert.equal(typeof sandbox.R2.r3BuildProgress.getTaskProgress, 'function');
});

test('getTaskProgress computes clamped percentage and remaining days accurately', () => {
  const sandbox = { console, setTimeout, clearTimeout, setInterval, clearInterval, R2: {}, dss: {} };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: SCRIPT_PATH });

  const fn = sandbox.R2.r3BuildProgress.getTaskProgress;

  // Missing task fallback
  assert.deepEqual(Object.assign({}, fn(null, 5)), { pct: 12, remainingDays: null, label: '施工中' });

  // Day 0 of a 4-day build (clamped min 8%)
  assert.deepEqual(Object.assign({}, fn({ startDay: 0, endDay: 4 }, 0)), { pct: 8, remainingDays: 4, label: '施工 4天' });

  // Day 2 of a 4-day build (50%)
  assert.deepEqual(Object.assign({}, fn({ startDay: 0, endDay: 4 }, 2)), { pct: 50, remainingDays: 2, label: '施工 2天' });

  // Day 4 of a 4-day build (100% / 即将完工)
  assert.deepEqual(Object.assign({}, fn({ startDay: 0, endDay: 4 }, 4)), { pct: 100, remainingDays: 0, label: '即将完工' });
});

test('marks under-construction .yfpm nodes with badge and progress bar and clears when done', () => {
  const layer = makeEl('div', 'rqba');
  const mapEl = makeEl('div', 'rj4r');
  mapEl.offsetWidth = 58 * 48;

  const siteNode = makeEl('div', 'yfpm');
  siteNode.style.left = (4 * 48) + 'px';
  siteNode.style.top = (10 * 48) + 'px';
  const siteLabel = makeEl('span', 'hh5', '太阳能板（工地）');
  siteNode.appendChild(siteLabel);
  layer.appendChild(siteNode);

  const doneNode = makeEl('div', 'yfpm');
  doneNode.style.left = (20 * 48) + 'px';
  doneNode.style.top = (20 * 48) + 'px';
  doneNode.appendChild(makeEl('span', 'hh5', '虫洞核心'));
  layer.appendChild(doneNode);

  let tasks = {
    task_1: { kind: 'build', startDay: 0, endDay: 4, at: [4, 10] },
  };
  let day = 1;
  const styles = [];

  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    R2: { ui: { show() {} } },
    dss: {
      time: { get day() { return day; } },
      place: { ids: () => ['station_core'] },
      grid: { size: () => ({ w: 58, h: 48 }) },
      task: { rows: () => tasks },
      build: { get: () => null },
      on() {},
    },
    document: {
      readyState: 'complete',
      head: { appendChild(el) { styles.push(el); } },
      getElementById(id) { return styles.find((s) => s.id === id) || null; },
      createElement(tag) { return makeEl(tag, ''); },
      querySelector(sel) {
        if (sel === '.htz .rqba') return layer;
        if (sel === '.htz .rj4r') return mapEl;
        return null;
      },
      addEventListener() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: SCRIPT_PATH });

  assert.equal(styles.length, 1);
  assert.equal(styles[0].id, 'r3-build-progress-style');
  assert.equal(siteNode.classList.contains('r3-constructing'), true);
  assert.equal(siteNode.querySelector('.r3-build-badge').textContent, '施工 3天');
  assert.equal(siteNode.querySelector('.r3-build-bar-fill').style.width, '25%');

  // Finished building untouched
  assert.equal(doneNode.classList.contains('r3-constructing'), false);
  assert.equal(doneNode.querySelector('.r3-build-badge'), null);

  // Advance to day 2
  day = 2;
  sandbox.R2.r3BuildProgress.refresh();
  assert.equal(siteNode.querySelector('.r3-build-badge').textContent, '施工 2天');
  assert.equal(siteNode.querySelector('.r3-build-bar-fill').style.width, '50%');

  // Construction completes
  tasks = {};
  siteLabel.textContent = '太阳能板';
  sandbox.R2.r3BuildProgress.refresh();
  assert.equal(siteNode.classList.contains('r3-constructing'), false);
  assert.equal(siteNode.querySelector('.r3-build-badge'), null);
  assert.equal(siteNode.querySelector('.r3-build-bar'), null);
});
