'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCRIPT_PATH = path.resolve(__dirname, '../js/r3/r3-tutorial.js');
const SCRIPT_CODE = fs.readFileSync(SCRIPT_PATH, 'utf8');

function createStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    _raw: map,
  };
}

function createHarness() {
  const buildings = [];
  const storage = createStorage();
  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: storage,
    R2: {
      state: { screen: 'base' },
      ui: { show() {} },
    },
    dss: {
      time: { speed: 0, day: 0 },
      build: {
        list: () => buildings.slice(),
      },
      on() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: SCRIPT_PATH });
  return {
    api: sandbox.R2.r3Tutorial,
    R2: sandbox.R2,
    dss: sandbox.dss,
    buildings,
    storage,
  };
}

test('loads safely in no-DOM environment with 7 steps', () => {
  const h = createHarness();
  assert.equal(h.api.STEPS.length, 7);
  assert.equal(h.api.getState().stepIndex, 0);
  assert.equal(h.api.getState().stepId, 'select_building');
  assert.equal(h.api.getState().completed, false);
});

test('auto-advances through steps when game state changes', () => {
  const h = createHarness();

  // Step 0 -> Step 1 via nextStep (since DOM ring isn't present in headless test)
  h.api.nextStep();
  assert.equal(h.api.getState().stepId, 'build_solar');

  // Place solar_panel -> auto-advance to build_agri
  h.buildings.push({ type: 'solar_panel' });
  h.api.evaluate();
  assert.equal(h.api.getState().stepId, 'build_agri');

  // Place hydroponic_bay -> auto-advance to speed_up
  h.buildings.push({ type: 'hydroponic_bay' });
  h.api.evaluate();
  assert.equal(h.api.getState().stepId, 'speed_up');

  // Speed up -> auto-advance to build_industry
  h.dss.time.speed = 1;
  h.api.evaluate();
  assert.equal(h.api.getState().stepId, 'build_industry');

  // Place bio_processor -> auto-advance to explore_nav
  h.buildings.push({ type: 'bio_processor' });
  h.api.evaluate();
  assert.equal(h.api.getState().stepId, 'explore_nav');

  // Switch to starmap -> auto-advance to save_game
  h.R2.state.screen = 'starmap';
  h.api.evaluate();
  assert.equal(h.api.getState().stepId, 'save_game');

  // Finish final step
  h.api.nextStep();
  assert.equal(h.api.getState().completed, true);
});

test('skip, reset, and localStorage persistence work correctly', () => {
  const h = createHarness();

  h.api.nextStep();
  h.api.skip();
  assert.equal(h.api.getState().dismissed, true);
  assert.equal(h.api.getState().minimized, true);

  const persisted = JSON.parse(h.storage.getItem(h.api.STORAGE_KEY));
  assert.equal(persisted.dismissed, true);
  assert.equal(persisted.stepIndex, 1);

  h.api.reset();
  assert.equal(h.api.getState().stepIndex, 0);
  assert.equal(h.api.getState().dismissed, false);
  assert.equal(h.api.getState().completed, false);
  assert.equal(h.api.getState().minimized, false);
});
