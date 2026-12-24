'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const plain = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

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
  'js/90-save.js',
  'js/r2/r2-base-content.js',
  'js/r2/r2-base-start.js',
  'js/r2/r2-world-data.js',
  'js/r3/r3-agriculture.js',
  'js/r4/r4-core.js',
  'js/r4/r4-dialogue-engine.js',
  'js/r4/r4-affinity.js',
  'js/r4/r4-quests.js',
];

function createEnv(seed) {
  const storage = new Map();
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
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
    localStorage: {
      getItem: (k) => (storage.has(String(k)) ? storage.get(String(k)) : null),
      setItem: (k, v) => { storage.set(String(k), String(v)); },
      removeItem: (k) => { storage.delete(String(k)); },
      clear: () => { storage.clear(); },
      get length() { return storage.size; },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const rel of SCRIPTS) {
    const full = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(full, 'utf8'), sandbox, { filename: full });
  }

  sandbox.dss.emit('newgame', {});
  sandbox.R2.state = { leader: 'deepseek' };
  sandbox.R2.r3Save = { getSeed: () => seed || 'seed-quest-1' };
  sandbox.dss.emit('r2_world_start', { playerId: 'deepseek' });
  return { dss: sandbox.dss, R2: sandbox.R2, sandbox };
}

function advanceDays(dss, n) {
  dss.time.advance(n);
}

test('main 6 chapters evaluate progress accurately and grant rewards + affinity bonuses', () => {
  const { dss, R2 } = createEnv();
  const quests = R2.r4.quests;
  const aff = R2.r4.affinity;
  const core = R2.r4.core;

  assert.equal(quests.MAIN_CHAPTERS.length, 6);
  let chapters = quests.getMainChapters();
  assert.equal(chapters[0].id, 'main_1');
  assert.equal(chapters[0].locked, false);
  assert.equal(chapters[0].ready, false);
  assert.equal(chapters[1].locked, true);
  assert.equal(quests.claimMainChapter('main_1').reason, 'not_ready');

  // Mock building counts cleanly by wrapping dss.build.list
  const fakeBuildings = [];
  const origList = dss.build.list;
  dss.build.list = () => origList().concat(fakeBuildings);

  // Chapter 1: 2 solar_panel + 1 rock_miner
  fakeBuildings.push(
    { type: 'solar_panel', building: false },
    { type: 'solar_panel', building: false },
    { type: 'rock_miner', building: false }
  );
  chapters = quests.getMainChapters();
  assert.equal(chapters[0].ready, true);
  const beforeMetal = core.getStock('metal');
  const beforeEnergy = core.getStock('energy_block');
  const c1 = quests.claimMainChapter('main_1');
  assert.equal(c1.ok, true);
  assert.equal(core.getStock('metal'), beforeMetal + 20);
  assert.equal(core.getStock('energy_block'), beforeEnergy + 4);
  assert.equal(quests.claimMainChapter('main_1').reason, 'already_claimed');

  // Chapter 2: 1 hydroponic_bay + 5 space_crop -> +4 same faction affinity
  fakeBuildings.push({ type: 'hydroponic_bay', building: false });
  core.giveItems({ space_crop: 5 });
  const qwenBefore = aff.get('qwen');
  const claudeBefore = aff.get('claude');
  const c2 = quests.claimMainChapter('main_2');
  assert.equal(c2.ok, true);
  assert.equal(core.getStock('nutrient_gel'), 4);
  assert.equal(core.getStock('bio_ration'), 2);
  assert.equal(aff.get('qwen'), qwenBefore + 4);
  assert.equal(aff.get('claude'), claudeBefore);

  // Chapter 3: any leader affinity >= 20
  aff.set('qwen', 22);
  const c3 = quests.claimMainChapter('main_3');
  assert.equal(c3.ok, true);
  assert.equal(core.getStock('electronics'), 4);
  assert.equal(core.getStock('research_data_1'), 2);

  // Chapter 4: ship built event
  dss.emit('r2_ship_built', { leaderId: 'deepseek' });
  const c4 = quests.claimMainChapter('main_4');
  assert.equal(c4.ok, true);
  assert.equal(core.getStock('structure'), 6);

  // Chapter 5: >= 4 unlocked leaders (3 cn already unlocked + 1 us)
  aff.unlockChannel('claude');
  const c5 = quests.claimMainChapter('main_5');
  assert.equal(c5.ok, true);
  assert.equal(core.getStock('precision_component'), 3);
  assert.equal(core.getStock('research_data_2'), 2);

  // Chapter 6: core pickup -> +8 all leaders affinity
  dss.emit('r2_world_core_pickup', { leaderId: 'deepseek', coreId: 'db_core_1' });
  const grokBefore = aff.get('grok');
  const c6 = quests.claimMainChapter('main_6');
  assert.equal(c6.ok, true);
  assert.equal(core.getStock('quantum_processor'), 2);
  assert.equal(core.getStock('rare_flora'), 3);
  assert.equal(aff.get('grok'), grokBefore + 8);
});

test('bulletin board refreshes deterministically by seed+cycle and enforces 1 special order per 15-day cycle', () => {
  const envA = createEnv('seed-det-99');
  const envB = createEnv('seed-det-99');

  const boardA = envA.R2.r4.quests.getBoardOffers();
  const boardB = envB.R2.r4.quests.getBoardOffers();

  assert.equal(boardA.daily.length, 3);
  assert.equal(boardA.special.length, 2);
  assert.deepEqual(
    plain(boardA.daily.map((o) => o.id)),
    plain(boardB.daily.map((o) => o.id))
  );
  assert.deepEqual(
    plain(boardA.special.map((o) => o.id)),
    plain(boardB.special.map((o) => o.id))
  );
  assert.equal(boardA.nextRefreshDay, 3);
  assert.equal(boardA.nextSpecialRefreshDay, 15);

  // Accept 1st special order succeeds, 2nd special order in same cycle rejected
  const qA = envA.R2.r4.quests;
  const sp1 = qA.acceptOffer(boardA.special[0].id);
  assert.equal(sp1.ok, true);
  assert.equal(qA.getBoardOffers().specialAcceptedThisCycle, true);

  const sp2 = qA.acceptOffer(boardA.special[1].id);
  assert.equal(sp2.ok, false);
  assert.equal(sp2.reason, 'special_cycle_limit');

  // Advancing 3 days refreshes daily offers (cycle 1), special cycle stays 0
  advanceDays(envA.dss, 3);
  const boardDay3 = qA.getBoardOffers();
  assert.equal(boardDay3.cycle, 1);
  assert.equal(boardDay3.specialCycle, 0);
  assert.equal(boardDay3.specialAcceptedThisCycle, true);

  // Advancing to day 15 starts new special cycle and unlocks special acceptance
  advanceDays(envA.dss, 12);
  const boardDay15 = qA.getBoardOffers();
  assert.equal(boardDay15.specialCycle, 1);
  assert.equal(boardDay15.specialAcceptedThisCycle, false);
  assert.equal(boardDay15.special.length, 2);
});

test('accepting, delivering, abandoning, and expiring board quests updates stock, affinity, and stories hook', () => {
  const { dss, R2 } = createEnv('seed-deliver-7');
  const quests = R2.r4.quests;
  const aff = R2.r4.affinity;
  const core = R2.r4.core;

  let thanksCalled = null;
  R2.r4.stories = {
    playQuestThanks: (leaderId, q) => {
      thanksCalled = { leaderId, id: q.id };
    },
  };

  const board = quests.getBoardOffers();
  const offer1 = board.daily[0];
  const offer2 = board.daily[1];
  const offer3 = board.daily[2];

  const acc1 = quests.acceptOffer(offer1.id);
  assert.equal(acc1.ok, true);
  assert.equal(acc1.quest.deadlineDay, quests.BOARD_DEADLINE_DAYS);

  // Missing items blocks delivery unless stocked
  for (const k of Object.keys(offer1.requireItems)) {
    const cur = core.getStock(k);
    if (cur > 0) core.takeItems({ [k]: cur });
  }
  assert.equal(quests.getActiveQuests()[0].canDeliver, false);
  assert.equal(quests.deliverQuest(offer1.id).reason, 'missing_items');

  // Stock required items and deliver
  core.giveItems(offer1.requireItems);
  assert.equal(quests.getActiveQuests()[0].canDeliver, true);
  const leaderBefore = aff.get(offer1.leaderId);

  const deliv = quests.deliverQuest(offer1.id);
  assert.equal(deliv.ok, true);
  assert.equal(aff.get(offer1.leaderId), leaderBefore + offer1.rewardAffinity);
  assert.equal(quests.getCompleted().length, 1);
  assert.deepEqual(thanksCalled, { leaderId: offer1.leaderId, id: offer1.id });
  for (const k of Object.keys(offer1.requireItems)) {
    assert.equal(core.getStock(k), 0);
  }

  // Abandon quest
  quests.acceptOffer(offer2.id);
  assert.equal(quests.getActiveQuests().length, 1);
  assert.equal(quests.abandonQuest(offer2.id).ok, true);
  assert.equal(quests.getActiveQuests().length, 0);

  // Expiration via tickDay after 8 days
  quests.acceptOffer(offer3.id);
  assert.equal(quests.getActiveQuests().length, 1);
  advanceDays(dss, 8);
  assert.equal(quests.getActiveQuests().length, 0);
});

test('personal quests auto-spawn at affinity 15/35/60, tracker pins work, and save/load persists state', () => {
  const { dss, R2 } = createEnv('seed-personal-3');
  const quests = R2.r4.quests;
  const aff = R2.r4.affinity;
  const core = R2.r4.core;

  // Initially no personal quests spawned
  assert.equal(quests.getPersonalOffers().length, 0);

  // Crossing 15 spawns stage 1 for claude
  aff.add('claude', 18, 'gift');
  let personal = quests.getPersonalOffers();
  assert.equal(personal.length, 1);
  assert.equal(personal[0].id, 'personal_claude_1');
  assert.equal(personal[0].status, 'pending');

  // Crossing 35 & 60 spawns stage 2 and 3 (never duplicated)
  aff.add('claude', 50, 'gift');
  personal = quests.getPersonalOffers();
  assert.equal(personal.length, 3);
  assert.deepEqual(
    plain(personal.map((p) => p.id)),
    ['personal_claude_1', 'personal_claude_2', 'personal_claude_3']
  );

  // Accept personal_claude_1 and pin it in tracker
  const acc = quests.acceptOffer('personal_claude_1');
  assert.equal(acc.ok, true);
  assert.equal(acc.quest.daysLeft, null);

  quests.setPinned('personal_claude_1');
  assert.equal(quests.getPinned(), 'personal_claude_1');
  const tracker = quests.getTrackerSummary();
  assert.ok(tracker.length >= 1 && tracker.length <= 2);
  assert.equal(tracker[0].id, 'personal_claude_1');
  assert.equal(tracker[0].kind, 'personal');

  // Save & load round-trip
  const saved = dss.save.dump();
  quests.reset();
  assert.equal(quests.getActiveQuests().length, 0);
  assert.equal(quests.getPinned(), 'main_1');

  dss.save.restore(saved);
  assert.equal(quests.getActiveQuests().length, 1);
  assert.equal(quests.getActiveQuests()[0].id, 'personal_claude_1');
  assert.equal(quests.getPinned(), 'personal_claude_1');

  // Deliver personal_claude_1
  core.giveItems(acc.quest.requireItems);
  const done = quests.deliverQuest('personal_claude_1', { silent: true });
  assert.equal(done.ok, true);
  assert.equal(quests.getCompleted().some((c) => c.id === 'personal_claude_1'), true);
});
