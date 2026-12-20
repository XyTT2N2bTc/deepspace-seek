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

const R2_SCRIPTS = [
  'js/r2/r2-base-content.js',
  'js/r2/r2-base-start.js',
  'js/r2/r2-world-data.js',
  'js/r2/r2-shell.js',
];

function createGameEnv() {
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

  for (const rel of R1_SCRIPTS.concat(R2_SCRIPTS, ['js/r3/r3-agriculture.js'])) {
    const full = path.join(ROOT, rel);
    const code = fs.readFileSync(full, 'utf8');
    vm.runInContext(code, sandbox, { filename: full });
  }

  return sandbox;
}

test('registers all 4 agriculture items, 3 buildings, 8 recipes, and 4 market goods', () => {
  const env = createGameEnv();
  const { dss, R2 } = env;

  for (const id of ['nutrient_gel', 'space_crop', 'bio_ration', 'rare_flora']) {
    assert.ok(dss.item.get(id), `item ${id} should be registered`);
    assert.ok(
      R2.worldData.marketGoods.some((g) => g.id === id),
      `market good ${id} should be registered`
    );
  }

  for (const id of ['hydroponic_bay', 'bio_processor', 'bio_dome']) {
    assert.ok(dss.build.ids().includes(id), `building ${id} should be registered`);
  }

  const recipeIds = [
    'agri_hydro_crop',
    'agri_hydro_boost',
    'agri_nutrient',
    'agri_ration',
    'agri_biofuel',
    'agri_bioresearch',
    'agri_dome_harvest',
    'agri_dome_flora',
  ];
  for (const id of recipeIds) {
    const found = R2.base.recipe(id);
    assert.ok(found, `recipe ${id} should be registered`);
  }
});

test('routes R3 agriculture assets to assets/r3 while keeping R2 assets on assets/r2', () => {
  const env = createGameEnv();
  const { R2 } = env;

  assert.equal(R2.asset('buildings/hydroponic_bay.png'), 'assets/r3/buildings/hydroponic_bay.png');
  assert.equal(R2.asset('buildings/bio_processor.png'), 'assets/r3/buildings/bio_processor.png');
  assert.equal(R2.asset('buildings/bio_dome.png'), 'assets/r3/buildings/bio_dome.png');
  assert.equal(R2.asset('items/nutrient_gel.png'), 'assets/r3/items/nutrient_gel.png');
  assert.equal(R2.asset('items/space_crop.png'), 'assets/r3/items/space_crop.png');
  assert.equal(R2.asset('items/bio_ration.png'), 'assets/r3/items/bio_ration.png');
  assert.equal(R2.asset('items/rare_flora.png'), 'assets/r3/items/rare_flora.png');
  assert.equal(R2.asset('buildings/solar_panel.png'), 'assets/r2/buildings/solar_panel.png');
  assert.equal(R2.asset('items/metal.png'), 'assets/r2/items/metal.png');
});

test('hydroponic_bay and bio_dome enforce expected tile tags', () => {
  const env = createGameEnv();
  const { dss } = env;

  // Initialize game world & station
  dss.emit('newgame', {});

  // station_core (14,14) is station_deck (has 'station' tag)
  const deckOk = dss.build.place('station_core', 'hydroponic_bay', 16, 16, { free: true });
  assert.equal(deckOk.ok, true, `hydroponic_bay on station_deck failed: ${JSON.stringify(deckOk)}`);

  // station_core (0,12) is station_vacuum (no 'station' tag)
  const vacHydro = dss.build.place('station_core', 'hydroponic_bay', 0, 12, { free: true });
  assert.equal(vacHydro.ok, false);
  assert.equal(vacHydro.reason, 'tags');

  // bio_dome on station_deck succeeds
  const domeDeck = dss.build.place('station_core', 'bio_dome', 16, 20, { free: true });
  assert.equal(domeDeck.ok, true, `bio_dome on station_deck failed: ${JSON.stringify(domeDeck)}`);

  // bio_dome on station_vacuum rejected
  const domeVac = dss.build.place('station_core', 'bio_dome', 0, 14, { free: true });
  assert.equal(domeVac.ok, false);
  assert.equal(domeVac.reason, 'tags');
});

test('listBuildable unlocks agriculture buildings along prereq chain', () => {
  const env = createGameEnv();
  const { dss, R2 } = env;
  dss.emit('newgame', {});

  const sp = dss.build.place('station_core', 'solar_panel', 0, 12, { free: true });
  assert.equal(sp.ok, true, `solar_panel failed: ${JSON.stringify(sp)}`);

  const afterSolar = R2.base.listBuildable().map((b) => b.id);
  assert.ok(afterSolar.includes('hydroponic_bay'), `expected hydroponic_bay in ${afterSolar.join(',')}`);

  const hb = dss.build.place('station_core', 'hydroponic_bay', 16, 16, { free: true });
  assert.equal(hb.ok, true, `hydroponic_bay failed: ${JSON.stringify(hb)}`);

  const afterHydro = R2.base.listBuildable().map((b) => b.id);
  assert.ok(afterHydro.includes('bio_processor'), `expected bio_processor in ${afterHydro.join(',')}`);
});
