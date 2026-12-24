// @ts-check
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
  'js/r4/r4-calendar.js',
];

const VALID_ITEM_IDS = new Set([
  'ore',
  'metal',
  'rare_ore',
  'rare_metal',
  'structure',
  'electronics',
  'energy_block',
  'cargo_drone',
  'work_drone',
  'precision_component',
  'quantum_processor',
  'hive_core',
  'hive_matrix',
  'hive_singularity',
  'adaptive_shield_core',
  'research_data_1',
  'research_data_2',
  'research_data_3',
  'research_data_4',
  'research_data_5',
  'space_crop',
  'nutrient_gel',
  'bio_ration',
  'rare_flora',
  'db_core',
]);

const VALID_SPEAKERS = new Set([
  'player',
  'narrator',
  'system',
  'deepseek',
  'qwen',
  'kimi',
  'glm',
  'gpt',
  'claude',
  'gemini',
  'grok',
]);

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
  return {
    dss: sandbox.dss,
    R2: sandbox.R2,
    core: sandbox.R2.r4.core,
    dialogue: sandbox.R2.r4.dialogue,
    affinity: sandbox.R2.r4.affinity,
    calendar: sandbox.R2.r4.calendar,
    sandbox,
  };
}

function dayIndexFor(year, month, day) {
  return (year - 2401) * 360 + (month - 1) * 30 + (day - 1);
}

function setDay(dss, targetDay) {
  if (targetDay > dss.time.day) {
    dss.time.advance(targetDay - dss.time.day);
  } else {
    dss.time.day = targetDay;
  }
}

test('r4-calendar.js uses UTF-8 without BOM and LF line endings', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'js/r4/r4-calendar.js'));
  assert.notDeepEqual(Array.from(buf.subarray(0, 3)), [0xef, 0xbb, 0xbf], 'file must not have UTF-8 BOM');
  assert.equal(buf.includes(0x0d), false, 'file must use LF line endings only');
});

test('calendar date and season math across months and year boundaries', () => {
  const { dss, calendar } = createEnv('deepseek');

  const d0 = plain(calendar.getDate(0));
  assert.deepEqual(d0, {
    year: 2401,
    month: 1,
    day: 1,
    dayOfYear: 1,
    season: 'spring',
    seasonName: '春',
    label: '2401年 春 · 1月1日',
  });

  const d11 = calendar.getDate(11);
  assert.equal(d11.year, 2401);
  assert.equal(d11.month, 1);
  assert.equal(d11.day, 12);
  assert.equal(d11.dayOfYear, 12);
  assert.equal(d11.season, 'spring');

  // Season checks for all 12 months
  const expectedSeasons = [
    ['spring', '春'], ['spring', '春'], ['spring', '春'],
    ['summer', '夏'], ['summer', '夏'], ['summer', '夏'],
    ['autumn', '秋'], ['autumn', '秋'], ['autumn', '秋'],
    ['winter', '冬'], ['winter', '冬'], ['winter', '冬'],
  ];
  for (let m = 1; m <= 12; m += 1) {
    const dt = calendar.getDate(dayIndexFor(2401, m, 15));
    assert.equal(dt.month, m);
    assert.equal(dt.day, 15);
    assert.equal(dt.season, expectedSeasons[m - 1][0]);
    assert.equal(dt.seasonName, expectedSeasons[m - 1][1]);
  }

  // Year boundary: day 359 -> 2401-12-30; day 360 -> 2402-01-01
  const lastDay = calendar.getDate(359);
  assert.equal(lastDay.year, 2401);
  assert.equal(lastDay.month, 12);
  assert.equal(lastDay.day, 30);
  assert.equal(lastDay.dayOfYear, 360);
  assert.equal(lastDay.season, 'winter');

  const nextYearDay = calendar.getDate(360);
  assert.equal(nextYearDay.year, 2402);
  assert.equal(nextYearDay.month, 1);
  assert.equal(nextYearDay.day, 1);
  assert.equal(nextYearDay.dayOfYear, 1);
  assert.equal(nextYearDay.season, 'spring');

  // Default getDate() follows dss.time.day
  dss.time.advance(5);
  assert.equal(calendar.getDate().day, 6);
  assert.equal(calendar.getDate().month, 1);
});

test('all 4 festivals have accurate 3-day windows, valid items, schedule and next-event sorting', () => {
  const { calendar } = createEnv('deepseek');

  assert.equal(calendar.FESTIVALS.length, 4);
  const expectedWindows = [
    ['fest_sowing', 1, 12, 14, 'spring'],
    ['fest_stargaze', 4, 15, 17, 'summer'],
    ['fest_harvest', 7, 15, 17, 'autumn'],
    ['fest_ember', 10, 15, 17, 'winter'],
  ];

  for (const [id, month, startDay, endDay, season] of expectedWindows) {
    assert.equal(calendar.getActiveFestival(dayIndexFor(2401, month, startDay - 1)), null);
    for (let d = startDay; d <= endDay; d += 1) {
      const f = calendar.getActiveFestival(dayIndexFor(2401, month, d));
      assert.ok(f, `${id} should be active on ${month}/${d}`);
      assert.equal(f.id, id);
      assert.equal(f.season, season);
      assert.equal(f.durationDays, 3);
      assert.equal(f.dayIndex, d - startDay + 1);
      assert.equal(f.daysRemaining, endDay - d + 1);
      assert.equal(f.stall.length, 3);
      assert.ok(f.quest);
      for (const trade of f.stall) {
        for (const itemId of Object.keys(trade.cost)) {
          assert.ok(VALID_ITEM_IDS.has(itemId), `Invalid stall cost item ${itemId}`);
        }
        for (const itemId of Object.keys(trade.reward)) {
          assert.ok(VALID_ITEM_IDS.has(itemId), `Invalid stall reward item ${itemId}`);
        }
      }
      for (const itemId of Object.keys(f.quest.requireItems)) {
        assert.ok(VALID_ITEM_IDS.has(itemId), `Invalid quest require item ${itemId}`);
      }
      for (const itemId of Object.keys(f.quest.rewardItems)) {
        assert.ok(VALID_ITEM_IDS.has(itemId), `Invalid quest reward item ${itemId}`);
      }
    }
    assert.equal(calendar.getActiveFestival(dayIndexFor(2401, month, endDay + 1)), null);
  }

  // Year schedule: 12 months containing all 4 festivals and all 8 birthdays
  const schedule = calendar.getYearSchedule();
  assert.equal(schedule.length, 12);
  let totalFests = 0;
  let totalBdays = 0;
  for (let i = 0; i < 12; i += 1) {
    assert.equal(schedule[i].month, i + 1);
    totalFests += schedule[i].festivals.length;
    totalBdays += schedule[i].birthdays.length;
  }
  assert.equal(totalFests, 4);
  assert.equal(totalBdays, 8);

  // getNextEvents from day 0 (player is deepseek, so deepseek's Jan 6 birthday is excluded by default)
  const next = calendar.getNextEvents(0, 4);
  assert.equal(next.length, 4);
  assert.equal(next[0].kind, 'festival');
  assert.equal(next[0].id, 'fest_sowing');
  assert.equal(next[0].daysUntil, 11);
  assert.equal(next[1].kind, 'birthday');
  assert.equal(next[1].leaderId, 'qwen');
  assert.equal(next[1].daysUntil, 19);

  // Wrap-around near end of year (Dec 20 -> next event is Sowing Festival Jan 12 = 22 days away)
  const wrapNext = calendar.getNextEvents(dayIndexFor(2401, 12, 20), 2);
  assert.equal(wrapNext[0].id, 'fest_sowing');
  assert.equal(wrapNext[0].daysUntil, 22);
});

test('all 4 festival group scenes are registered, structurally valid, and every branch terminates cleanly', () => {
  const { dialogue, affinity, calendar } = createEnv('deepseek');

  // Unlock all other leaders so affinity effects apply cleanly
  for (const lid of ['qwen', 'kimi', 'glm', 'gpt', 'claude', 'gemini', 'grok']) {
    affinity.unlockChannel(lid);
  }

  for (const fest of calendar.FESTIVALS) {
    const scene = dialogue.get(fest.sceneId);
    assert.ok(scene, `Festival scene ${fest.sceneId} must be registered`);
    assert.equal(scene.repeatable, true);
    assert.equal(scene.category, 'festival');

    // Static label & speaker validation
    const labels = new Set();
    for (const st of scene.steps) {
      if (st.type === 'label') labels.add(st.name);
      if (st.type === 'say' && st.speaker) {
        assert.ok(VALID_SPEAKERS.has(st.speaker), `Invalid speaker ${st.speaker} in ${fest.sceneId}`);
      }
    }
    for (const st of scene.steps) {
      if (st.type === 'jump' && st.goto) {
        assert.ok(labels.has(st.goto), `Broken jump goto '${st.goto}' in ${fest.sceneId}`);
      }
      if (st.type === 'choice') {
        assert.equal(st.options.length, 2, `${fest.sceneId} choice should have 2 options`);
        for (const opt of st.options) {
          if (opt.goto) {
            assert.ok(labels.has(opt.goto), `Broken option goto '${opt.goto}' in ${fest.sceneId}`);
          }
        }
      }
    }

    // Dynamic walk of every choice branch
    const worklist = [[]];
    let finishedBranches = 0;
    while (worklist.length > 0) {
      const plan = worklist.shift();
      dialogue.reset();
      const startRes = dialogue.start(scene.id, { force: true });
      assert.equal(startRes.ok, true);

      let cursor = 0;
      let guard = 0;
      while (dialogue.isPlaying() && guard < 100) {
        guard += 1;
        const snap = dialogue.getActive();
        assert.ok(snap && snap.current);
        if (snap.current.type === 'choice') {
          let pick = 0;
          if (cursor < plan.length) {
            pick = plan[cursor];
          } else {
            for (let k = 1; k < snap.current.options.length; k += 1) {
              worklist.push(plan.concat([k]));
            }
            pick = 0;
          }
          cursor += 1;
          const cres = dialogue.choose(pick);
          assert.equal(cres.ok, true);
        } else {
          const nres = dialogue.next();
          assert.equal(nres.ok, true);
        }
      }
      assert.equal(dialogue.isPlaying(), false, `${fest.sceneId} branch must finish without loop`);
      assert.ok(guard < 100);
      finishedBranches += 1;
    }
    assert.equal(finishedBranches, 2, `${fest.sceneId} must exercise both branches`);
  }
});

test('festival attendance, stall trades, stock limits, quest delivery, and next-year reset', () => {
  const { dss, core, dialogue, affinity, calendar } = createEnv('deepseek');

  // Before festival starts (day 0 = Jan 1): attend, stall, quest all rejected
  assert.equal(calendar.attendFestival('fest_sowing').reason, 'not_active');
  assert.equal(calendar.buyFestivalStall('fest_sowing', 'sowing_1').reason, 'not_active');
  assert.equal(calendar.deliverFestivalQuest('fest_sowing').reason, 'not_active');

  // Advance to Sowing Festival Day 1 (2401-01-12, day 11)
  setDay(dss, dayIndexFor(2401, 1, 12));
  assert.equal(calendar.getActiveFestival().id, 'fest_sowing');

  // Track emitted events
  const events = [];
  dss.on('r4_festival_attended', (e) => events.push({ ev: 'attend', e }));
  dss.on('r4_festival_trade', (e) => events.push({ ev: 'trade', e }));
  dss.on('r4_festival_quest_done', (e) => events.push({ ev: 'quest', e }));

  // Check unlocked leaders before attending (cn: qwen, kimi, glm unlocked; us: gpt, claude, gemini, grok locked)
  const qwenBefore = affinity.get('qwen');
  const gptBefore = affinity.get('gpt');

  // Attend Sowing Festival
  const att1 = calendar.attendFestival('fest_sowing');
  assert.equal(att1.ok, true);
  assert.equal(att1.firstThisYear, true);
  assert.equal(calendar.hasAttendedFestival('fest_sowing'), true);
  assert.equal(dialogue.isPlaying(), true);
  assert.equal(dialogue.getActive().sceneId, 'fest_scene_sowing');
  assert.equal(affinity.get('qwen'), qwenBefore + 3);
  assert.equal(affinity.get('gpt'), gptBefore, 'locked leader should not gain festival attendance affinity');
  dialogue.close();

  // Re-attending same year does not double-grant +3 affinity
  const att2 = calendar.attendFestival('fest_sowing');
  assert.equal(att2.ok, true);
  assert.equal(att2.firstThisYear, false);
  assert.equal(affinity.get('qwen'), qwenBefore + 3);
  dialogue.close();

  // Stall trade: sowing_1 costs { metal: 8 }, rewards { rare_flora: 1, nutrient_gel: 3 }, limit 2
  const stock0 = plain(calendar.getStallStock('fest_sowing', 'sowing_1'));
  assert.deepEqual(stock0, { bought: 0, limit: 2, remaining: 2 });

  // Give exact metal for 2 buys (16 metal)
  const startMetal = core.getStock('metal');
  if (startMetal < 16) core.giveItems({ metal: 16 - startMetal });
  const metalBefore = core.getStock('metal');
  const floraBefore = core.getStock('rare_flora');
  const gelBefore = core.getStock('nutrient_gel');

  const buy1 = calendar.buyFestivalStall('fest_sowing', 'sowing_1');
  assert.equal(buy1.ok, true);
  assert.equal(buy1.remaining, 1);
  assert.equal(core.getStock('metal'), metalBefore - 8);
  assert.equal(core.getStock('rare_flora'), floraBefore + 1);
  assert.equal(core.getStock('nutrient_gel'), gelBefore + 3);

  const buy2 = calendar.buyFestivalStall('fest_sowing', 'sowing_1');
  assert.equal(buy2.ok, true);
  assert.equal(buy2.remaining, 0);

  // 3rd purchase blocked as sold_out
  core.giveItems({ metal: 20 });
  const buy3 = calendar.buyFestivalStall('fest_sowing', 'sowing_1');
  assert.equal(buy3.ok, false);
  assert.equal(buy3.reason, 'sold_out');

  // Festival quest: fq_sowing requires { space_crop: 8, nutrient_gel: 2 } -> reward { energy_block: 6, rare_flora: 2 }, +8 all unlocked
  assert.equal(calendar.isFestivalQuestDone('fest_sowing'), false);
  assert.equal(calendar.deliverFestivalQuest('fest_sowing').reason, 'missing_items');

  core.giveItems({ space_crop: 10, nutrient_gel: 2 });
  const qwenPreQuest = affinity.get('qwen');
  const kimiPreQuest = affinity.get('kimi');
  const gptPreQuest = affinity.get('gpt');
  const ebBefore = core.getStock('energy_block');
  const floraPreQuest = core.getStock('rare_flora');

  const qRes = calendar.deliverFestivalQuest('fest_sowing');
  assert.equal(qRes.ok, true);
  assert.equal(calendar.isFestivalQuestDone('fest_sowing'), true);
  assert.equal(core.getStock('energy_block'), ebBefore + 6);
  assert.equal(core.getStock('rare_flora'), floraPreQuest + 2);
  assert.equal(affinity.get('qwen'), qwenPreQuest + 8);
  assert.equal(affinity.get('kimi'), kimiPreQuest + 8);
  assert.equal(affinity.get('gpt'), gptPreQuest, 'locked leader stays unaffected');

  // Duplicate delivery blocked
  core.giveItems({ space_crop: 10, nutrient_gel: 2 });
  assert.equal(calendar.deliverFestivalQuest('fest_sowing').reason, 'already_done');

  // Verify events emitted
  assert.ok(events.some((x) => x.ev === 'attend' && x.e.festId === 'fest_sowing'));
  assert.ok(events.some((x) => x.ev === 'trade' && x.e.tradeId === 'sowing_1'));
  assert.ok(events.some((x) => x.ev === 'quest' && x.e.questId === 'fq_sowing'));

  // Next year (2402-01-12): attendance, stall stock, and festival quest all reset!
  setDay(dss, dayIndexFor(2402, 1, 12));
  assert.equal(calendar.hasAttendedFestival('fest_sowing'), false);
  assert.equal(calendar.hasAttendedFestival('fest_sowing', 2401), true);
  assert.deepEqual(plain(calendar.getStallStock('fest_sowing', 'sowing_1')), { bought: 0, limit: 2, remaining: 2 });
  assert.equal(calendar.isFestivalQuestDone('fest_sowing'), false);
});

test('all 3 remaining festivals (stargaze, harvest, ember) quests work during their active windows', () => {
  const { dss, core, affinity, calendar } = createEnv('deepseek');

  // Stargaze (4/15)
  setDay(dss, dayIndexFor(2401, 4, 15));
  core.giveItems({ electronics: 3, energy_block: 2 });
  const q1 = affinity.get('qwen');
  const r1 = calendar.deliverFestivalQuest('fest_stargaze');
  assert.equal(r1.ok, true);
  assert.equal(affinity.get('qwen'), q1 + 8);

  // Harvest (7/16)
  setDay(dss, dayIndexFor(2401, 7, 16));
  core.giveItems({ bio_ration: 4, metal: 15 });
  const q2 = affinity.get('qwen');
  const r2 = calendar.deliverFestivalQuest('fest_harvest');
  assert.equal(r2.ok, true);
  assert.equal(affinity.get('qwen'), q2 + 9);

  // Ember (10/17)
  setDay(dss, dayIndexFor(2401, 10, 17));
  core.giveItems({ rare_flora: 2, electronics: 3 });
  const q3 = affinity.get('qwen');
  const r3 = calendar.deliverFestivalQuest('fest_ember');
  assert.equal(r3.ok, true);
  assert.equal(affinity.get('qwen'), q3 + 10);
});

test('all 8 AI leader birthdays, 2x gift bonus, cooldown bypass, once-per-year guard, and caps', () => {
  const { dss, core, affinity, calendar } = createEnv('deepseek');

  assert.equal(affinity._r4CalWrapped, true);

  // Verify all 8 birthday definitions
  const expectedBdays = [
    ['deepseek', 1, 6, '开源权重封存纪念日'],
    ['qwen', 1, 20, '并行矩阵点火纪念日'],
    ['kimi', 3, 10, '长夜测绘首航纪念日'],
    ['claude', 4, 24, '宪章初稿落成纪念日'],
    ['gpt', 6, 12, '生成式产线竣工纪念日'],
    ['glm', 7, 26, '智谱调度网同步纪念日'],
    ['gemini', 9, 18, '多模态星图初绘纪念日'],
    ['grok', 11, 8, '激进原型舰首试纪念日'],
  ];
  for (const [lid, month, day, title] of expectedBdays) {
    assert.equal(calendar.BIRTHDAYS[lid].month, month);
    assert.equal(calendar.BIRTHDAYS[lid].day, day);
    assert.equal(calendar.BIRTHDAYS[lid].title, title);
    assert.equal(calendar.isBirthday(lid, dayIndexFor(2401, month, day)), true);
    assert.equal(calendar.isBirthday(lid, dayIndexFor(2401, month, day + 1)), false);
  }

  // Player's own birthday (deepseek, 1/6): excluded from getTodayBirthdays by default, included with opt
  const d6 = dayIndexFor(2401, 1, 6);
  assert.equal(calendar.getTodayBirthdays(d6).length, 0);
  const withSelf = calendar.getTodayBirthdays(d6, { includePlayer: true });
  assert.equal(withSelf.length, 1);
  assert.equal(withSelf[0].leaderId, 'deepseek');

  // Cooldown bypass + 2x loved gift on Qwen's birthday (1/20, day 19)
  // First give a gift on day 18 (1/19) so Qwen is on 2-day cooldown on 1/20
  setDay(dss, dayIndexFor(2401, 1, 19));
  core.giveItems({ structure: 3, metal: 2 });
  const preBdayGift = affinity.giveGift('qwen', 'structure', { silent: true });
  assert.equal(preBdayGift.ok, true);
  assert.equal(affinity.canGift('qwen').ok, false);
  assert.equal(affinity.canGift('qwen').reason, 'cooldown');

  // Advance 1 day to Qwen's birthday (1/20): still within 2-day cooldown, but birthday bypasses cooldown!
  setDay(dss, dayIndexFor(2401, 1, 20));
  const todayBdays = calendar.getTodayBirthdays();
  assert.equal(todayBdays.length, 1);
  assert.equal(todayBdays[0].leaderId, 'qwen');
  assert.equal(todayBdays[0].giftedThisYear, false);

  const canBday = affinity.canGift('qwen');
  assert.equal(canBday.ok, true);
  assert.equal(canBday.birthdayBypass, true);
  assert.equal(affinity.getProfile('qwen').canGift, true);

  // Give loved gift (structure: +18 base -> +36 total!)
  const scoreBefore = affinity.get('qwen');
  const bdayRes = affinity.giveGift('qwen', 'structure', { silent: true });
  assert.equal(bdayRes.ok, true);
  assert.equal(bdayRes.isBirthday, true);
  assert.equal(bdayRes.birthdayBonus, 18);
  assert.equal(bdayRes.score, scoreBefore + 36);
  assert.equal(affinity.get('qwen'), scoreBefore + 36);
  assert.equal(bdayRes.hearts, affinity.getHearts('qwen'));
  assert.equal(calendar.hasBirthdayGiftThisYear('qwen'), true);

  // Once-per-year guard: 2nd gift on same birthday is blocked by cooldown!
  const canAgain = affinity.canGift('qwen');
  assert.equal(canAgain.ok, false);
  assert.equal(canAgain.reason, 'cooldown');

  // Locked leader on birthday (claude, 4/24): still blocked as 'locked'
  setDay(dss, dayIndexFor(2401, 4, 24));
  assert.equal(affinity.canGift('claude').ok, false);
  assert.equal(affinity.canGift('claude').reason, 'locked');

  // Unlock Claude and test liked gift (+10 -> +20)
  affinity.unlockChannel('claude');
  core.giveItems({ nutrient_gel: 2 });
  const claudeBefore = affinity.get('claude');
  const claudeRes = affinity.giveGift('claude', 'nutrient_gel', { silent: true });
  assert.equal(claudeRes.ok, true);
  assert.equal(claudeRes.birthdayBonus, 10);
  assert.equal(claudeRes.score, claudeBefore + 20);

  // Disliked gift on Kimi's birthday (3/10 in 2402): NO negative doubling
  setDay(dss, dayIndexFor(2402, 3, 10));
  core.giveItems({ structure: 1, space_crop: 1 });
  const kimiBefore = affinity.get('kimi');
  const kimiDislike = affinity.giveGift('kimi', 'structure', { silent: true });
  assert.equal(kimiDislike.ok, true);
  assert.equal(kimiDislike.birthdayBonus, undefined);
  assert.equal(kimiDislike.score, kimiBefore - 5);

  // Neutral gift (+4 -> +8) on GPT's birthday (6/12 in 2402) + failed cooldown bypass preserves cooldown
  affinity.unlockChannel('gpt');
  setDay(dss, dayIndexFor(2402, 6, 11));
  core.giveItems({ electronics: 1 });
  assert.equal(affinity.giveGift('gpt', 'electronics', { silent: true }).ok, true);
  setDay(dss, dayIndexFor(2402, 6, 12));
  // Attempt gift with missing item (rare_flora not in stock) -> fails and preserves cooldown
  const emptyFlora = core.getStock('rare_flora');
  if (emptyFlora > 0) core.takeItems({ rare_flora: emptyFlora });
  const failRes = affinity.giveGift('gpt', 'rare_flora', { silent: true });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.reason, 'missing_items');
  assert.equal(calendar.hasBirthdayGiftThisYear('gpt'), false);
  // Still can bypass cooldown now with neutral item (nutrient_gel -> +4 base, +8 total)
  core.giveItems({ nutrient_gel: 1 });
  const gptBefore = affinity.get('gpt');
  const gptNeutral = affinity.giveGift('gpt', 'nutrient_gel', { silent: true });
  assert.equal(gptNeutral.ok, true);
  assert.equal(gptNeutral.pref.tier, 'neutral');
  assert.equal(gptNeutral.birthdayBonus, 4);
  assert.equal(gptNeutral.score, gptBefore + 8);

  // Month cap respected even on birthday (Claude 4/24 in 2403)
  for (let i = 0; i < 6; i += 1) {
    setDay(dss, dayIndexFor(2403, 4, 1 + i * 3));
    core.giveItems({ electronics: 1 });
    const g = affinity.giveGift('claude', 'electronics', { silent: true });
    assert.equal(g.ok, true);
  }
  setDay(dss, dayIndexFor(2403, 4, 24));
  const capCheck = affinity.canGift('claude');
  assert.equal(capCheck.ok, false);
  assert.equal(capCheck.reason, 'month_cap');
  assert.equal(affinity.giveGift('claude', 'rare_flora', { silent: true, skipInventory: true }).reason, 'month_cap');
});

test('onDayTick notifies festival start and enqueues scene once, and toasts unlocked leader birthdays', () => {
  const { dss, core, dialogue, calendar } = createEnv('deepseek');

  // Advance day by day to Sowing Festival day 1 (day 11 = 2401-01-12)
  dss.time.advance(11);
  assert.equal(calendar.getDate().day, 12);
  const queueAfterFest = dialogue.getQueue();
  assert.ok(queueAfterFest.some((q) => q.sceneId === 'fest_scene_sowing'), 'festival scene should be enqueued on day 1');
  const toastsAfterFest = core.getToastLog();
  assert.ok(toastsAfterFest.some((t) => t.text.includes('播种节')));

  // Re-running onDayTick on same day does not duplicate notification or queue entry
  const qLenBefore = dialogue.getQueue().length;
  const tLenBefore = core.getToastLog().length;
  calendar.onDayTick();
  assert.equal(dialogue.getQueue().length, qLenBefore);
  assert.equal(core.getToastLog().length, tLenBefore);

  // Advance to Qwen's birthday (day 19 = 2401-01-20, unlocked cn leader)
  dss.time.advance(8);
  assert.equal(calendar.getDate().day, 20);
  const toastsAfterBday = core.getToastLog();
  assert.ok(toastsAfterBday.some((t) => t.text.includes('Qwen') && t.text.includes('并行矩阵点火纪念日')));
});

test('dss.save round-trip persists calendar state cleanly', () => {
  const { dss, core, affinity, calendar, dialogue } = createEnv('deepseek');

  // Perform festival attendance, stall trade, quest delivery on Sowing Festival (2401-01-12)
  setDay(dss, dayIndexFor(2401, 1, 12));
  core.giveItems({ metal: 10, space_crop: 8, nutrient_gel: 2 });
  assert.equal(calendar.attendFestival('fest_sowing').ok, true);
  dialogue.close();
  assert.equal(calendar.buyFestivalStall('fest_sowing', 'sowing_1').ok, true);
  assert.equal(calendar.deliverFestivalQuest('fest_sowing').ok, true);

  // Perform birthday gift on Qwen's birthday (2401-01-20)
  setDay(dss, dayIndexFor(2401, 1, 20));
  core.giveItems({ structure: 1 });
  assert.equal(affinity.giveGift('qwen', 'structure', { silent: true }).ok, true);

  // Save full game via dss.save
  const saved = dss.save.save();
  assert.ok(saved.global && saved.global.r4_calendar);

  // Reset and verify cleared
  calendar.reset();
  assert.equal(calendar.hasAttendedFestival('fest_sowing', 2401), false);
  assert.equal(calendar.getStallStock('fest_sowing', 'sowing_1', 2401).bought, 0);
  assert.equal(calendar.isFestivalQuestDone('fest_sowing', 2401), false);
  assert.equal(calendar.hasBirthdayGiftThisYear('qwen', 2401), false);

  // Load via dss.save and verify full restoration
  dss.save.load(saved);
  assert.equal(calendar.hasAttendedFestival('fest_sowing', 2401), true);
  assert.deepEqual(plain(calendar.getStallStock('fest_sowing', 'sowing_1', 2401)), { bought: 1, limit: 2, remaining: 1 });
  assert.equal(calendar.isFestivalQuestDone('fest_sowing', 2401), true);
  assert.equal(calendar.hasBirthdayGiftThisYear('qwen', 2401), true);
});
