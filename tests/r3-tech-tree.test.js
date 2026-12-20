'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

const SCRIPTS = [
  'js/00-core.js',
  'js/10-time.js',
  'js/20-place.js',
  'js/21-grid.js',
  'js/25-avatar.js',
  'js/30-item.js',
  'js/40-build.js',
  'js/45-wormhole.js',
  'js/50-compute.js',
  'js/60-drone.js',
  'js/80-start.js',
  'js/r2/r2-tech-data.js',
  'js/r2/r2-tech-research.js',
  'js/r3/r3-tech-tree.js',
];

function createEnv() {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Set,
    Map,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const rel of SCRIPTS) {
    const full = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(full, 'utf8'), sandbox, { filename: full });
  }
  return sandbox;
}

function assertNoOverlaps(positions, label) {
  const list = Object.values(positions);
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i];
      const b = list[j];
      const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      assert.equal(overlap, false, `${label}: ${a.id} overlaps ${b.id}`);
    }
  }
}

test('computeTreeLayout positions all 48 tech nodes across 6 columns with zero overlaps', () => {
  const env = createEnv();
  const nodes = env.R2.tech.getNodes();
  assert.equal(nodes.length, 48);

  const layout = env.R2.r3TechTree.computeTreeLayout(nodes);
  assert.equal(layout.columns.length, 6);
  assert.equal(Object.keys(layout.positions).length, 48);
  assertNoOverlaps(layout.positions, 'full tree');
});

test('shared trunk sits vertically centered between east upper band and west lower band', () => {
  const env = createEnv();
  const layout = env.R2.r3TechTree.computeTreeLayout(env.R2.tech.getNodes());

  const eastBand = layout.bands.find((b) => b.band === 'east');
  const westBand = layout.bands.find((b) => b.band === 'west');
  assert.ok(eastBand, 'east band should exist');
  assert.ok(westBand, 'west band should exist');
  assert.ok(eastBand.y + eastBand.h < westBand.y, 'east band must be strictly above west band');

  const t1Nodes = Object.values(layout.positions).filter((p) => p.band === 'shared' && p.col === 0);
  const t1AvgY = t1Nodes.reduce((s, p) => s + p.y + p.h / 2, 0) / t1Nodes.length;
  assert.ok(t1AvgY > eastBand.y && t1AvgY < westBand.y + westBand.h, 'shared T1 trunk should sit between east and west bands');
});

test('buildEdges emits both compressed bus edges and direct Bezier edges', () => {
  const env = createEnv();
  const layout = env.R2.r3TechTree.computeTreeLayout(env.R2.tech.getNodes());
  const edges = env.R2.r3TechTree.buildEdges(layout);

  const busEdges = edges.filter((e) => e.type === 'bus');
  const bezierEdges = edges.filter((e) => e.type === 'bezier');
  assert.ok(busEdges.length >= 2, `expected >= 2 bus edges, got ${busEdges.length}`);
  assert.ok(bezierEdges.length >= 10, `expected >= 10 bezier edges, got ${bezierEdges.length}`);
  for (const e of edges) {
    assert.ok(typeof e.d === 'string' && e.d.startsWith('M '), `invalid SVG path: ${e.d}`);
  }
});

test('filtered east-only subset compacts columns with zero overlaps', () => {
  const env = createEnv();
  const eastOnly = env.R2.tech.getNodes().filter((n) => (n.cultureKey || n.culture) === 'east');
  const layout = env.R2.r3TechTree.computeTreeLayout(eastOnly);

  assert.equal(layout.columns.length, 4); // T3, T4, T5, FINAL
  assert.equal(Object.keys(layout.positions).length, eastOnly.length);
  assertNoOverlaps(layout.positions, 'east subset');
});

test('wheel event zooms tech tree with cursor anchor, clamps [0.55, 1.25], and passes through in list mode', () => {
  const listeners = {};
  const classSet = new Set();
  const makeEl = (tag, cls) => ({
    tagName: tag.toUpperCase(),
    className: cls || '',
    id: '',
    textContent: '',
    innerHTML: '',
    style: { left: '', top: '', width: '', height: '', transform: '', display: '' },
    children: [],
    scrollLeft: 100,
    scrollTop: 50,
    classList: {
      add: (c) => classSet.add(c),
      remove: (c) => classSet.delete(c),
      toggle: (c, f) => (f ? classSet.add(c) : classSet.delete(c)),
      contains: (c) => classSet.has(c),
    },
    addEventListener(type, fn, opts) {
      listeners[type] = { fn, opts };
    },
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
    getAttribute: () => null,
    setAttribute() {},
    appendChild(child) { this.children.push(child); return child; },
    insertBefore(child) { this.children.unshift(child); return child; },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  });

  const viewport = makeEl('div', 'je3ka');
  const panel = makeEl('div', 'k0s ef1');
  panel.querySelector = (s) => (s === '.r3-tree-toolbar' ? null : null);
  const root = makeEl('div', 'x91gi c69');
  root.querySelector = (s) => (s === '.je3ka' ? viewport : (s === '.k0s.ef1' ? panel : null));

  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    window: { addEventListener() {} },
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Set,
    Map,
    R2: { ui: { show() {} }, tech: { getNodes: () => [] } },
    document: {
      readyState: 'complete',
      head: { appendChild() {} },
      getElementById: () => null,
      createElement: (t) => makeEl(t, ''),
      createElementNS: (_ns, t) => makeEl(t, ''),
      querySelector: (s) => (s === '.x91gi.c69' ? root : null),
      addEventListener() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/r3/r3-tech-tree.js'), 'utf8'), sandbox);

  assert.ok(listeners.wheel, 'wheel listener should be attached');
  assert.equal(listeners.wheel.opts && listeners.wheel.opts.passive, false);

  // Initial zoom is 0.85
  assert.equal(sandbox.R2.r3TechTree.getState().zoom, 0.85);

  // Zoom in (deltaY < 0)
  let prevented = false;
  listeners.wheel.fn({
    deltaY: -120,
    clientX: 110,
    clientY: 120,
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.equal(sandbox.R2.r3TechTree.getState().zoom, 0.93);

  // Zoom out (deltaY > 0)
  prevented = false;
  listeners.wheel.fn({
    deltaY: 120,
    clientX: 110,
    clientY: 120,
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.equal(sandbox.R2.r3TechTree.getState().zoom, 0.85);

  // Clamp upper bound at 1.25
  for (let i = 0; i < 15; i += 1) {
    listeners.wheel.fn({ deltaY: -120, clientX: 110, clientY: 120, preventDefault() {} });
  }
  assert.equal(sandbox.R2.r3TechTree.getState().zoom, 1.25);

  // Clamp lower bound at 0.55
  for (let i = 0; i < 20; i += 1) {
    listeners.wheel.fn({ deltaY: 120, clientX: 110, clientY: 120, preventDefault() {} });
  }
  assert.equal(sandbox.R2.r3TechTree.getState().zoom, 0.55);

  // List mode: wheel passes through without preventDefault or changing zoom
  sandbox.R2.r3TechTree.setMode('list');
  prevented = false;
  listeners.wheel.fn({
    deltaY: -120,
    clientX: 110,
    clientY: 120,
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, false);
  assert.equal(sandbox.R2.r3TechTree.getState().zoom, 0.55);
});

test('WASD pans tech tree viewport with Shift boost, diagonal normalization, and proper guards', () => {
  const winListeners = {};
  const viewport = { scrollLeft: 200, scrollTop: 150 };
  const doc = {
    readyState: 'complete',
    activeElement: null,
    head: { appendChild() {} },
    getElementById: () => null,
    createElement: () => ({
      tagName: 'DIV', className: '', id: '', textContent: '', innerHTML: '', style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener() {}, appendChild() {}, insertBefore() {},
      querySelector: () => null, querySelectorAll: () => [],
    }),
    querySelector: (s) => (s === '.x91gi.c69 .r3-tree-viewport.r3-tree-mode' ? viewport : null),
    addEventListener() {},
  };

  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    window: {
      addEventListener(type, fn) {
        if (!winListeners[type]) winListeners[type] = [];
        winListeners[type].push(fn);
      },
    },
    Math, JSON, Object, Array, String, Number, Boolean, Set, Map,
    R2: { state: { screen: 'tech' }, ui: { show() {} }, tech: { getNodes: () => [] } },
    document: doc,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/r3/r3-tech-tree.js'), 'utf8'), sandbox);

  const fire = (type, ev) => {
    for (const fn of (winListeners[type] || [])) fn(ev);
  };
  const api = sandbox.R2.r3TechTree;

  // Hold D -> scrollLeft increases by 560 * 0.05 = 28
  let prev = false;
  fire('keydown', { code: 'KeyD', key: 'd', shiftKey: false, preventDefault() { prev = true; } });
  assert.equal(prev, true);
  api.stepWasd(0.05);
  assert.equal(viewport.scrollLeft, 228);
  assert.equal(viewport.scrollTop, 150);

  // Hold D + S with Shift -> diagonal normalized * 1.8x
  fire('keydown', { code: 'KeyS', key: 's', shiftKey: true, preventDefault() {} });
  const diag = Math.SQRT1_2 * 560 * 1.8 * 0.05;
  api.stepWasd(0.05);
  assert.ok(Math.abs(viewport.scrollLeft - (228 + diag)) < 1e-6);
  assert.ok(Math.abs(viewport.scrollTop - (150 + diag)) < 1e-6);

  // Release all via blur
  fire('blur', {});
  assert.equal(api.getState().keys.d, false);
  assert.equal(api.getState().keys.s, false);

  // Hold A + W -> scrollLeft & scrollTop decrease
  fire('keydown', { code: 'KeyA', key: 'a', shiftKey: false, preventDefault() {} });
  fire('keydown', { code: 'KeyW', key: 'w', shiftKey: false, preventDefault() {} });
  const prevL = viewport.scrollLeft;
  const prevT = viewport.scrollTop;
  api.stepWasd(0.05);
  assert.ok(viewport.scrollLeft < prevL);
  assert.ok(viewport.scrollTop < prevT);
  fire('keyup', { code: 'KeyA', key: 'a', shiftKey: false });
  fire('keyup', { code: 'KeyW', key: 'w', shiftKey: false });

  // Ignore Ctrl+W
  prev = false;
  fire('keydown', { code: 'KeyW', key: 'w', ctrlKey: true, preventDefault() { prev = true; } });
  assert.equal(prev, false);
  assert.equal(api.getState().keys.w, false);

  // Ignore when editable input is focused
  doc.activeElement = { tagName: 'INPUT' };
  prev = false;
  fire('keydown', { code: 'KeyD', key: 'd', preventDefault() { prev = true; } });
  assert.equal(prev, false);
  assert.equal(api.getState().keys.d, false);
  doc.activeElement = null;

  // Ignore in list mode
  api.setMode('list');
  prev = false;
  fire('keydown', { code: 'KeyD', key: 'd', preventDefault() { prev = true; } });
  assert.equal(prev, false);
  assert.equal(api.getState().keys.d, false);
});
