// @ts-check
// [模块职责] R4 全栈端到端整合测试（r4-integration）：
//   按 index.html 实际顺序在 Node vm 中加载全部 R1 + R2 + R3 + R4 经典脚本，
//   验证新局启程、序章自动入队、公告板真实扣货交付、送礼偏好图鉴、24 幕个人羁绊触发与存档往返。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function parseIndexScripts() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  return [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
}

function loadFullStack() {
  const scripts = parseIndexScripts();
  const storageMap = new Map();
  const storage = {
    getItem(k) { return storageMap.has(String(k)) ? storageMap.get(String(k)) : null; },
    setItem(k, v) { storageMap.set(String(k), String(v)); },
    removeItem(k) { storageMap.delete(String(k)); },
    clear() { storageMap.clear(); },
    key(i) { return Array.from(storageMap.keys())[i] ?? null; },
    get length() { return storageMap.size; },
  };
  const errors = [];
  const ctx = {
    console: {
      log: () => {},
      info: () => {},
      warn: () => {},
      error: (...a) => errors.push(a),
    },
    localStorage: storage,
    setTimeout,
    clearTimeout,
    Math,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    TypeError,
    RangeError,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);

  for (const rel of scripts) {
    const abs = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(abs, 'utf8'), ctx, { filename: abs });
  }
  return { ctx, dss: ctx.dss, R2: ctx.R2, errors, scripts };
}

test('index.html 正确按序接入全部 7 个 R4 经典脚本且无 ES 模块', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(!html.includes('type="module"'));
  const scripts = parseIndexScripts();
  const r4Wanted = [
    'js/r4/r4-core.js',
    'js/r4/r4-dialogue-engine.js',
    'js/r4/r4-affinity.js',
    'js/r4/r4-quests.js',
    'js/r4/r4-stories.js',
    'js/r4/r4-calendar.js',
    'js/r4/r4-encounters.js',
    'js/r4/r4-dialogue-ui.js',
    'js/r4/r4-screens.js',
  ];
  const bootIdx = scripts.indexOf('js/99-boot.js');
  assert.equal(bootIdx, scripts.length - 1, '99-boot.js 必须位于末尾');
  let prev = -1;
  for (const rel of r4Wanted) {
    const idx = scripts.indexOf(rel);
    assert.ok(idx > prev && idx < bootIdx, '脚本顺序异常: ' + rel);
    assert.ok(fs.existsSync(path.join(ROOT, rel)), '缺少脚本文件: ' + rel);
    prev = idx;
  }
});

test('R1+R2+R3+R4 全栈按 index.html 顺序载入无报错，且完整跑通剧情/送礼/公告板/存档闭环', () => {
  const { dss, R2, errors } = loadFullStack();
  assert.equal(errors.length, 0, '全栈载入出现错误: ' + JSON.stringify(errors));
  assert.ok(R2.r4 && R2.r4.core && R2.r4.dialogue && R2.r4.affinity && R2.r4.quests && R2.r4.stories && R2.r4.calendar && R2.r4.encounters && R2.r4.dialogueUI && R2.r4.screens);

  // 开启新局（玩家选择 DeepSeek）
  if (R2.world && typeof R2.world.start === 'function') {
    R2.world.start('deepseek', 'medium');
  } else {
    dss.emit('r2_world_start', { leader: 'deepseek' });
  }

  // 1. 序章自动触发或入队
  const playingPrologue = R2.r4.dialogue.isPlaying()
    ? R2.r4.dialogue.getActive().sceneId
    : (R2.r4.dialogue.getQueue()[0] && R2.r4.dialogue.getQueue()[0].sceneId);
  assert.equal(playingPrologue, 'prologue_deepseek');
  if (!R2.r4.dialogue.isPlaying()) R2.r4.dialogue.playNextQueued();
  // 走完序章（含选择分支）
  let guard = 0;
  while (R2.r4.dialogue.isPlaying() && guard < 30) {
    guard += 1;
    const act = R2.r4.dialogue.getActive();
    if (act.current.type === 'choice') R2.r4.dialogue.choose(0);
    else R2.r4.dialogue.next();
  }
  assert.equal(R2.r4.dialogue.isPlaying(), false);
  assert.equal(R2.r4.dialogue.hasSeen('prologue_deepseek'), true);

  // 2. 给母港核心投放测试物资并向同阵营 AI 娘 Qwen 送她最爱的生态口粮
  const giveRes = R2.r4.core.giveItems({ bio_ration: 5, metal: 40, space_crop: 15, energy_block: 10 });
  assert.equal(giveRes.ok, true);
  const beforeScore = R2.r4.affinity.get('qwen');
  const giftRes = R2.r4.affinity.giveGift('qwen', 'bio_ration');
  assert.equal(giftRes.ok, true);
  assert.equal(giftRes.pref.tier, 'loved');
  assert.equal(R2.r4.affinity.get('qwen'), beforeScore + 18);
  assert.equal(R2.r4.affinity.getKnownPreferences('qwen').bio_ration, 'loved');
  // 送礼应触发了 Qwen 的反应对话
  assert.equal(R2.r4.dialogue.isPlaying(), true);
  R2.r4.dialogue.close();

  // 3. Qwen 好感达到 >=20 应解锁第 1 幕个人羁绊剧情
  assert.equal(R2.r4.affinity.getPendingBondStage('qwen'), 1);
  const bondRes = R2.r4.affinity.triggerBondEvent('qwen');
  assert.equal(bondRes.ok, true);
  assert.equal(R2.r4.dialogue.getActive().sceneId, 'bond_qwen_1');
  guard = 0;
  while (R2.r4.dialogue.isPlaying() && guard < 40) {
    guard += 1;
    const act = R2.r4.dialogue.getActive();
    if (act.current.type === 'choice') R2.r4.dialogue.choose(0);
    else R2.r4.dialogue.next();
  }
  assert.equal(R2.r4.dialogue.hasSeen('bond_qwen_1'), true);

  // 4. 星际公告板：接取一条日常求援并补齐库存交付
  const board = R2.r4.quests.getBoardOffers();
  assert.ok(board.daily.length >= 1);
  const offer = board.daily[0];
  const acc = R2.r4.quests.acceptOffer(offer.id);
  assert.equal(acc.ok, true);
  R2.r4.core.giveItems(offer.requireItems);
  const deliv = R2.r4.quests.deliverQuest(offer.id);
  assert.equal(deliv.ok, true);
  if (R2.r4.dialogue.isPlaying()) R2.r4.dialogue.close();
  assert.ok(R2.r4.quests.getCompleted().some((q) => q.id === offer.id));

  // 5. 星际历法节庆 & 纪念日双倍送礼 + 深空探索文字奇遇
  // 推进到第 11 天（2401年 1月12日 春·播种节第 1 天）
  dss.time.advance(11);
  const activeFest = R2.r4.calendar.getActiveFestival();
  assert.ok(activeFest && activeFest.id === 'fest_sowing');
  const buyRes = R2.r4.calendar.buyFestivalStall('fest_sowing', 'sowing_1');
  assert.equal(buyRes.ok, true);

  // 推进到第 19 天（2401年 1月20日 Qwen 纪念日），验证送礼双倍好感与免冷却
  dss.time.advance(8);
  assert.equal(R2.r4.calendar.isBirthday('qwen'), true);
  const bdayBefore = R2.r4.affinity.get('qwen');
  const bdayGift = R2.r4.affinity.giveGift('qwen', 'bio_ration');
  assert.equal(bdayGift.ok, true);
  assert.equal(bdayGift.isBirthday, true);
  assert.equal(R2.r4.affinity.get('qwen'), bdayBefore + 36);
  if (R2.r4.dialogue.isPlaying()) R2.r4.dialogue.close();

  // 深空探索主动探测奇遇
  const probeRes = R2.r4.encounters.probeDeepSpace();
  assert.equal(probeRes.ok, true);
  assert.ok(R2.r4.encounters.getLog().length >= 1);
  if (R2.r4.dialogue.isPlaying()) R2.r4.dialogue.close();

  // 6. 存档往返验证（R1 dss.save.dump / reset / restore）
  const snap = dss.save.dump();
  assert.ok(snap.global.r4_dialogue);
  assert.ok(snap.global.r4_affinity);
  assert.ok(snap.global.r4_quests);
  assert.ok(snap.global.r4_calendar);
  assert.ok(snap.global.r4_encounters);

  const expectedQwen = R2.r4.affinity.get('qwen');
  dss.save.reset();
  assert.equal(R2.r4.dialogue.hasSeen('prologue_deepseek'), false);

  const restored = dss.save.restore(snap);
  assert.equal(restored, true);
  assert.equal(R2.r4.dialogue.hasSeen('prologue_deepseek'), true);
  assert.equal(R2.r4.dialogue.hasSeen('bond_qwen_1'), true);
  assert.equal(R2.r4.affinity.get('qwen'), expectedQwen);
  assert.equal(R2.r4.affinity.getKnownPreferences('qwen').bio_ration, 'loved');
  assert.ok(R2.r4.quests.getCompleted().some((q) => q.id === offer.id));
  assert.equal(R2.r4.calendar.getStallStock('fest_sowing', 'sowing_1').bought, 1);
  assert.ok(R2.r4.encounters.getLog().length >= 1);
});
