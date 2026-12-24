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
];

function createEnv(playerLeader) {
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
  sandbox.R2.state = { leader: playerLeader || 'deepseek' };
  sandbox.dss.emit('r2_world_start', { playerId: playerLeader || 'deepseek' });
  return { dss: sandbox.dss, R2: sandbox.R2, sandbox };
}

function advanceDays(dss, n) {
  dss.time.advance(n);
}

test('affinity constants, initial scores by culture, clamping, hearts, and 6 tiers', () => {
  const { R2 } = createEnv('deepseek');
  const aff = R2.r4.affinity;

  assert.equal(aff.MIN, -100);
  assert.equal(aff.MAX, 100);
  assert.equal(aff.GIFT_COOLDOWN_DAYS, 2);
  assert.equal(aff.GIFT_MONTH_CAP, 6);
  assert.deepEqual(Array.from(aff.BOND_THRESHOLDS), [20, 45, 75]);
  assert.equal(aff.TIERS.length, 6);

  // DeepSeek (cn): same culture qwen/kimi/glm start at +10; us gpt/claude/gemini at 0; grok at -5
  assert.equal(aff.get('qwen'), 10);
  assert.equal(aff.get('kimi'), 10);
  assert.equal(aff.get('glm'), 10);
  assert.equal(aff.get('gpt'), 0);
  assert.equal(aff.get('claude'), 0);
  assert.equal(aff.get('gemini'), 0);
  assert.equal(aff.get('grok'), -5);

  // Clamping & hearts & tiers
  aff.set('qwen', 180);
  assert.equal(aff.get('qwen'), 100);
  assert.equal(aff.getHearts('qwen'), 10);
  assert.equal(aff.getTier('qwen').id, 'soulmate');
  assert.equal(aff.getTier('qwen').label, '挚友');

  aff.set('qwen', -150);
  assert.equal(aff.get('qwen'), -100);
  assert.equal(aff.getHearts('qwen'), 0);
  assert.equal(aff.getTier('qwen').id, 'hostile');
  assert.equal(aff.getTier('qwen').label, '敌视');

  // Exact tier boundary checks
  const boundaries = [
    [-26, 'hostile', '敌视'],
    [-25, 'cold', '冷淡'],
    [-1, 'cold', '冷淡'],
    [0, 'stranger', '陌生'],
    [19, 'stranger', '陌生'],
    [20, 'familiar', '熟识'],
    [44, 'familiar', '熟识'],
    [45, 'trusted', '信赖'],
    [74, 'trusted', '信赖'],
    [75, 'soulmate', '挚友'],
    [100, 'soulmate', '挚友'],
  ];
  for (const [score, tierId, label] of boundaries) {
    aff.set('kimi', score);
    const tier = aff.getTier('kimi');
    assert.equal(tier.id, tierId, `score ${score} should be ${tierId}`);
    assert.equal(tier.label, label, `score ${score} label should be ${label}`);
  }

  // West faction player: Grok starts at +5, Claude at +10, DeepSeek at 0
  const envUs = createEnv('gpt');
  assert.equal(envUs.R2.r4.affinity.get('grok'), 5);
  assert.equal(envUs.R2.r4.affinity.get('claude'), 10);
  assert.equal(envUs.R2.r4.affinity.get('deepseek'), 0);
});

test('channel unlocking works for same-culture default, scanNextSignal, r2_world_meet, and r2_world_comm_station', () => {
  const { dss, R2 } = createEnv('deepseek');
  const aff = R2.r4.affinity;
  const core = R2.r4.core;

  // Same culture unlocked by default; cross-culture locked
  assert.equal(aff.isUnlocked('qwen'), true);
  assert.equal(aff.isUnlocked('kimi'), true);
  assert.equal(aff.isUnlocked('glm'), true);
  assert.equal(aff.isUnlocked('gpt'), false);
  assert.equal(aff.isUnlocked('claude'), false);
  assert.equal(aff.isUnlocked('gemini'), false);
  assert.equal(aff.isUnlocked('grok'), false);

  // scanNextSignal spends 1 energy_block
  core.giveItems({ energy_block: 2 });
  const beforeEnergy = core.getStock('energy_block');
  const scan1 = aff.scanNextSignal();
  assert.equal(scan1.ok, true);
  assert.equal(aff.isUnlocked(scan1.leaderId), true);
  assert.equal(core.getStock('energy_block'), beforeEnergy - 1);

  // r2_world_meet unlocks met leader
  dss.emit('r2_world_meet', { a: 'deepseek', b: 'grok' });
  assert.equal(aff.isUnlocked('grok'), true);

  // r2_world_comm_station unlocks all remaining leaders
  dss.emit('r2_world_comm_station', { leaderId: 'deepseek', count: 1 });
  for (const id of core.getOtherLeaders()) {
    assert.equal(aff.isUnlocked(id), true);
  }
  assert.equal(aff.scanNextSignal().reason, 'all_unlocked');
});

test('gift preference matrix, real inventory deduction, cooldown, monthly cap, and stories hook', () => {
  const { dss, R2 } = createEnv('deepseek');
  const aff = R2.r4.affinity;
  const core = R2.r4.core;

  // Verify preference matrix samples across leaders
  assert.equal(aff.getGiftPreference('qwen', 'bio_ration').tier, 'loved');
  assert.equal(aff.getGiftPreference('qwen', 'bio_ration').delta, 18);
  assert.equal(aff.getGiftPreference('qwen', 'metal').tier, 'liked');
  assert.equal(aff.getGiftPreference('qwen', 'metal').delta, 10);
  assert.equal(aff.getGiftPreference('qwen', 'rare_ore').tier, 'disliked');
  assert.equal(aff.getGiftPreference('qwen', 'rare_ore').delta, -5);
  assert.equal(aff.getGiftPreference('qwen', 'nutrient_gel').tier, 'neutral');
  assert.equal(aff.getGiftPreference('qwen', 'nutrient_gel').delta, 4);
  assert.equal(aff.getGiftPreference('grok', 'space_crop').tier, 'disliked');
  assert.equal(aff.getGiftPreference('claude', 'rare_flora').tier, 'loved');

  // Cannot gift locked leader
  assert.equal(aff.canGift('claude').reason, 'locked');
  assert.equal(aff.giveGift('claude', 'rare_flora').reason, 'locked');

  // Missing inventory fails without consuming cooldown
  const noStock = aff.giveGift('qwen', 'bio_ration');
  assert.equal(noStock.ok, false);
  assert.equal(noStock.reason, 'missing_items');
  assert.equal(aff.canGift('qwen').ok, true);

  // Hook stories.playGiftReaction
  let reactionCalled = null;
  R2.r4.stories = {
    playGiftReaction: (leaderId, itemId, pref) => {
      reactionCalled = { leaderId, itemId, tier: pref.tier };
    },
  };

  core.giveItems({ bio_ration: 10, metal: 10 });
  const beforeScore = aff.get('qwen');
  const gift1 = aff.giveGift('qwen', 'bio_ration');
  assert.equal(gift1.ok, true);
  assert.equal(gift1.pref.tier, 'loved');
  assert.equal(gift1.score, beforeScore + 18);
  assert.equal(core.getStock('bio_ration'), 9);
  assert.equal(aff.getKnownPreferences('qwen').bio_ration, 'loved');
  assert.deepEqual(reactionCalled, { leaderId: 'qwen', itemId: 'bio_ration', tier: 'loved' });

  // Cooldown enforced for 2 days
  const cd0 = aff.canGift('qwen');
  assert.equal(cd0.ok, false);
  assert.equal(cd0.reason, 'cooldown');
  assert.equal(cd0.waitDays, 2);

  advanceDays(dss, 1);
  assert.equal(aff.canGift('qwen').waitDays, 1);

  advanceDays(dss, 1);
  assert.equal(aff.canGift('qwen').ok, true);

  // Reach monthly cap of 6 gifts (1 already given + 5 more)
  for (let i = 0; i < 5; i += 1) {
    const res = aff.giveGift('qwen', 'metal', { silent: true });
    assert.equal(res.ok, true);
    advanceDays(dss, 2);
  }
  const capped = aff.canGift('qwen');
  assert.equal(capped.ok, false);
  assert.equal(capped.reason, 'month_cap');
  assert.equal(capped.monthUsed, 6);

  // Next month resets monthly cap
  advanceDays(dss, 20);
  assert.equal(aff.canGift('qwen').ok, true);
  assert.equal(aff.canGift('qwen').monthUsed, 0);
});

test('daily chat grants +3 once per day and bond events claim idempotent wormhole rewards', () => {
  const { dss, R2 } = createEnv('deepseek');
  const aff = R2.r4.affinity;
  const dlg = R2.r4.dialogue;
  const core = R2.r4.core;

  let chatPlayed = 0;
  R2.r4.stories = {
    playChat: () => { chatPlayed += 1; },
  };

  // Locked leader cannot chat
  assert.equal(aff.chat('claude').reason, 'locked');

  const base = aff.get('kimi');
  const c1 = aff.chat('kimi');
  assert.equal(c1.ok, true);
  assert.equal(c1.gainedAffinity, 3);
  assert.equal(aff.get('kimi'), base + 3);
  assert.equal(chatPlayed, 1);

  // Second chat same day: allowed for dialogue, 0 affinity
  const c2 = aff.chat('kimi');
  assert.equal(c2.ok, true);
  assert.equal(c2.gainedAffinity, 0);
  assert.equal(aff.get('kimi'), base + 3);

  advanceDays(dss, 1);
  const c3 = aff.chat('kimi', { silent: true });
  assert.equal(c3.gainedAffinity, 3);

  // Trigger milestone at 20 -> stage 1 pending
  const addRes = aff.add('kimi', 10, 'test_milestone');
  assert.equal(addRes.newlyUnlockedStage, 1);
  assert.equal(aff.getPendingBondStage('kimi'), 1);

  // Register bond_kimi_1 scene and trigger bond event
  dlg.register({
    id: 'bond_kimi_1',
    title: '长夜航标',
    category: 'bond',
    leaderId: 'kimi',
    steps: [{ type: 'say', speaker: 'kimi', text: '把这份星尘补给收下吧。' }],
  });

  const beforeEnergy = core.getStock('energy_block');
  const trig = aff.triggerBondEvent('kimi');
  assert.equal(trig.ok, true);
  assert.equal(trig.stage, 1);
  assert.equal(dlg.isPlaying(), true);

  // Finish bond dialogue -> reward claimed automatically
  dlg.next();
  assert.equal(dlg.isPlaying(), false);
  assert.equal(aff.getPendingBondStage('kimi'), null);
  assert.ok(core.getStock('energy_block') > beforeEnergy);

  // Claiming same stage again is idempotent
  const dup = aff.claimBondReward('kimi', 1);
  assert.equal(dup.ok, false);
  assert.equal(dup.alreadyClaimed, true);
});

test('diplomacy events update affinity and profile/save round-trip stay consistent', () => {
  const { dss, R2 } = createEnv('deepseek');
  const aff = R2.r4.affinity;

  aff.unlockChannel('claude');
  aff.set('claude', 30);

  dss.emit('r2_world_diplomacy', { a: 'deepseek', b: 'claude', from: 'neutral', to: 'ally' });
  assert.equal(aff.get('claude'), 42);

  dss.emit('r2_world_diplomacy', { a: 'deepseek', b: 'claude', from: 'ally', to: 'neutral' });
  assert.equal(aff.get('claude'), 24);

  dss.emit('r2_world_diplomacy', { a: 'claude', b: 'deepseek', from: 'neutral', to: 'war' });
  assert.equal(aff.get('claude'), -6);

  dss.emit('r2_world_diplomacy', { a: 'deepseek', b: 'claude', from: 'war', to: 'neutral' });
  assert.equal(aff.get('claude'), 0);

  // AI-to-AI diplomacy does not change player affinity
  dss.emit('r2_world_diplomacy', { a: 'gpt', b: 'claude', from: 'neutral', to: 'war' });
  assert.equal(aff.get('claude'), 0);

  // Profiles check
  const profiles = aff.getAllProfiles();
  assert.equal(profiles.length, 7);
  const claudeProfile = aff.getProfile('claude');
  assert.equal(claudeProfile.id, 'claude');
  assert.equal(claudeProfile.unlocked, true);
  assert.equal(claudeProfile.score, 0);
  assert.equal(claudeProfile.tier.id, 'stranger');

  // Save & load round-trip
  aff.giveGift('claude', 'rare_flora', { skipInventory: true, silent: true });
  aff.claimBondReward('qwen', 1);
  const saved = dss.save.dump();

  aff.reset();
  assert.equal(aff.isUnlocked('claude'), false);
  assert.deepEqual(plain(aff.getKnownPreferences('claude')), {});

  dss.save.restore(saved);
  assert.equal(aff.isUnlocked('claude'), true);
  assert.equal(aff.get('claude'), 18);
  assert.equal(aff.getKnownPreferences('claude').rare_flora, 'loved');
  assert.deepEqual(plain(aff.getProfile('qwen').claimedBondStages), [1]);
});
