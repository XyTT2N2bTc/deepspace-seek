'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

const R1_SCRIPTS = [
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
  'js/90-save.js',
];

function createEnv() {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    TypeError,
    RangeError,
    Set,
    Map,
    WeakSet,
    WeakMap,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const rel of R1_SCRIPTS.concat(['js/r3/r3-terrain-gen.js'])) {
    const full = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(full, 'utf8'), sandbox, { filename: full });
  }
  return sandbox;
}

function countTiles(floor) {
  const counts = {};
  for (const row of floor) {
    for (const cell of row) {
      counts[cell] = (counts[cell] || 0) + 1;
    }
  }
  return counts;
}

function serializeFloor(floor) {
  return floor.map((r) => r.join(',')).join('\n');
}

test('same seed produces identical terrain for surface and station_core', () => {
  const env = createEnv();
  const { dss, R2 } = env;

  R2.r3Terrain.setSeed(424242);
  const s1a = serializeFloor(dss.place.ground('rock_planet_s1').floor);
  const stA = serializeFloor(dss.place.ground('station_core').floor);

  R2.r3Terrain.setSeed(424242);
  const s1b = serializeFloor(dss.place.ground('rock_planet_s1').floor);
  const stB = serializeFloor(dss.place.ground('station_core').floor);

  assert.equal(s1a, s1b);
  assert.equal(stA, stB);
});

test('different seeds produce different vein layouts on surface and station_core', () => {
  const env = createEnv();
  const { dss, R2 } = env;

  R2.r3Terrain.setSeed(1001);
  const s1_1 = serializeFloor(dss.place.ground('rock_planet_s1').floor);
  const st_1 = serializeFloor(dss.place.ground('station_core').floor);

  R2.r3Terrain.setSeed(9999);
  const s1_2 = serializeFloor(dss.place.ground('rock_planet_s1').floor);
  const st_2 = serializeFloor(dss.place.ground('station_core').floor);

  assert.notEqual(s1_1, s1_2);
  assert.notEqual(st_1, st_2);
});

test('every surface block has ore_vein and rare_ore_vein while keeping 5x5 center plain', () => {
  const env = createEnv();
  const { dss, R2 } = env;
  R2.r3Terrain.setSeed(777);

  for (const block of ['rock_planet_s1', 'rock_planet_s2']) {
    const floor = dss.place.ground(block).floor;
    const counts = countTiles(floor);
    assert.ok((counts.ore_vein || 0) > 0, `${block} should have ore_vein`);
    assert.ok((counts.rare_ore_vein || 0) > 0, `${block} should have rare_ore_vein`);

    const h = floor.length;
    const w = floor[0].length;
    const cx = Math.floor(w / 2);
    const cy = Math.floor(h / 2);
    for (let y = cy - 2; y <= cy + 2; y += 1) {
      for (let x = cx - 2; x <= cx + 2; x += 1) {
        assert.equal(floor[y][x], 'plain', `${block} center (${x},${y}) must remain plain`);
      }
    }
  }
});

test('station_core preserves all station_deck tiles and opening newgame builds cleanly', () => {
  const env = createEnv();
  const { dss, R2 } = env;
  R2.r3Terrain.setSeed(2026);

  const floor = dss.place.ground('station_core').floor;
  const counts = countTiles(floor);
  assert.ok((counts.ore_vein || 0) > 0, 'station_core should have asteroid ore pockets');

  // Verify deck cross remains intact (x 4..53, y 14..33) and (x 14..43, y 4..43)
  for (let y = 14; y <= 33; y += 1) {
    for (let x = 4; x <= 53; x += 1) {
      assert.equal(floor[y][x], 'station_deck');
    }
  }
  for (let y = 4; y <= 43; y += 1) {
    for (let x = 14; x <= 43; x += 1) {
      assert.equal(floor[y][x], 'station_deck');
    }
  }

  // Opening newgame places core and damaged segments without errors
  dss.emit('newgame', {});
  assert.ok(dss.wormhole.coreOf('station_core'));
});
