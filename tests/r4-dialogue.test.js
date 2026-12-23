'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const plain = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

const BASE_SCRIPTS = [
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
];

function createEnv(extraScripts) {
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

  const scripts = BASE_SCRIPTS.concat(extraScripts || []);
  for (const rel of scripts) {
    const full = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(full, 'utf8'), sandbox, { filename: full });
  }

  sandbox.dss.emit('newgame', {});
  sandbox.R2.state = { leader: 'deepseek' };
  return { dss: sandbox.dss, R2: sandbox.R2, sandbox, storage };
}

test('r4-core exposes leader metadata, deterministic PRNG, and home wormhole inventory bridge', () => {
  const { R2 } = createEnv();
  const core = R2.r4.core;

  assert.equal(R2.r4.version, 1);
  assert.equal(core.LEADER_IDS.length, 8);
  assert.equal(core.getPlayerLeader(), 'deepseek');
  assert.equal(core.getOtherLeaders().length, 7);
  assert.ok(!core.getOtherLeaders().includes('deepseek'));
  assert.equal(core.getLeader('claude').name, 'Claude');
  assert.equal(core.getLeader('unknown_id'), null);

  // Deterministic hash & PRNG
  assert.equal(core.hash32('seed-alpha'), core.hash32('seed-alpha'));
  assert.notEqual(core.hash32('seed-alpha'), core.hash32('seed-beta'));
  const rngA = core.seededRng('board:42');
  const rngB = core.seededRng('board:42');
  for (let i = 0; i < 10; i += 1) {
    assert.equal(rngA(), rngB());
  }

  // Home container & item operations
  assert.ok(core.getHomeContainer(), 'home wormhole container should exist after dss.start()');
  const beforeMetal = core.getStock('metal');
  const given = core.giveItems({ metal: 15, rare_flora: 2 });
  assert.equal(given.ok, true);
  assert.equal(core.getStock('metal'), beforeMetal + 15);
  assert.equal(core.getStock('rare_flora'), 2);
  assert.equal(core.hasItems({ metal: 10, rare_flora: 2 }), true);
  assert.equal(core.hasItems({ rare_flora: 5 }), false);

  const failTake = core.takeItems({ rare_flora: 5 });
  assert.equal(failTake.ok, false);
  assert.equal(failTake.reason, 'missing_items');
  assert.equal(core.getStock('rare_flora'), 2);

  const okTake = core.takeItems({ rare_flora: 2 });
  assert.equal(okTake.ok, true);
  assert.equal(core.getStock('rare_flora'), 0);

  core.toast('测试提示', 'good');
  assert.equal(core.getToastLog().at(-1).text, '测试提示');
});

test('dialogue engine validates scene registration and steps through narration, say, interpolation, and portrait stage', () => {
  const { R2 } = createEnv();
  const dlg = R2.r4.dialogue;

  assert.throws(() => dlg.register({ id: '', steps: [] }), TypeError);
  assert.throws(() => dlg.register({ id: 'bad', steps: [] }), TypeError);

  dlg.register({
    id: 'scene_intro',
    title: '深空序曲',
    category: 'prologue',
    leaderId: 'claude',
    steps: [
      { type: 'narration', text: '第 {day} 天，指挥官 {player} 接通了频道。' },
      { type: 'say', speaker: 'claude', side: 'right', mood: 'pulse', text: '欢迎来到轨道空间站，{player}。' },
      { type: 'say', speaker: 'player', side: 'left', text: '很高兴收到你的回信。' },
      { type: 'clearStage', side: 'left' },
      { type: 'say', speaker: 'claude', side: 'right', text: '祝你航行顺利。' },
    ],
  });

  assert.equal(dlg.has('scene_intro'), true);
  assert.equal(dlg.list().length, 1);

  let finishedPayload = null;
  const startRes = dlg.start('scene_intro', {
    onFinish: (info) => { finishedPayload = info; },
  });
  assert.equal(startRes.ok, true);
  assert.equal(startRes.queued, false);
  assert.equal(dlg.isPlaying(), true);

  let snap = dlg.getActive();
  assert.equal(snap.current.type, 'narration');
  assert.match(snap.current.text, /DeepSeek/);

  dlg.next();
  snap = dlg.getActive();
  assert.equal(snap.current.type, 'say');
  assert.equal(snap.current.name, 'Claude');
  assert.equal(snap.stage.right.id, 'claude');
  assert.equal(snap.stage.right.mood, 'pulse');

  dlg.next();
  snap = dlg.getActive();
  assert.equal(snap.current.speaker, 'player');
  assert.equal(snap.stage.left.id, 'deepseek');

  dlg.next();
  snap = dlg.getActive();
  assert.equal(snap.stage.left, null);
  assert.equal(snap.stage.right.id, 'claude');

  dlg.next();
  assert.equal(dlg.isPlaying(), false);
  assert.equal(dlg.hasSeen('scene_intro'), true);
  assert.equal(dlg.getHistory().length, 1);
  assert.deepEqual(plain(finishedPayload), { sceneId: 'scene_intro', aborted: false });

  // Non-repeatable scene blocks second start unless forced/replayed
  const again = dlg.start('scene_intro');
  assert.equal(again.ok, false);
  assert.equal(again.reason, 'already_seen');
  const replay = dlg.start('scene_intro', { replay: true });
  assert.equal(replay.ok, true);
  dlg.close();
  assert.equal(dlg.isPlaying(), false);
});

test('dialogue engine executes choices, conditions, branches, jumps, and effects including affinity/items/quests', () => {
  const { R2 } = createEnv(['js/r4/r4-affinity.js', 'js/r4/r4-quests.js']);
  const dlg = R2.r4.dialogue;
  const aff = R2.r4.affinity;
  const core = R2.r4.core;

  let customRan = false;
  const startAffinity = aff.get('kimi');
  const startData = core.getStock('research_data_1');

  dlg.register({
    id: 'scene_choice',
    title: '分支测验',
    leaderId: 'kimi',
    steps: [
      {
        type: 'choice',
        prompt: '回应 Kimi：',
        options: [
          {
            label: '锁定选项（需要未设置的 flag）',
            condition: { flag: 'secret_key' },
            hideIfLocked: false,
          },
          {
            label: '隐藏选项',
            condition: { flag: 'never_set' },
          },
          {
            label: '分享星图数据',
            effects: [
              { type: 'flag', key: 'shared_map', value: true },
              { type: 'affinity', leader: 'kimi', delta: 12 },
              { type: 'give', items: { research_data_1: 2 }, silent: true },
              { type: 'unlock_channel', leader: 'claude' },
              { type: 'custom', run: () => { customRan = true; } },
            ],
            goto: 'branch_check',
          },
        ],
      },
      { type: 'say', speaker: 'kimi', text: '不应该落到这里。' },
      { type: 'label', name: 'branch_check' },
      { type: 'branch', when: { flag: 'shared_map', equals: true }, thenGoto: 'good_end', elseGoto: 'bad_end' },
      { type: 'label', name: 'bad_end' },
      { type: 'say', speaker: 'kimi', text: '真遗憾。' },
      { type: 'jump', goto: 'done' },
      { type: 'label', name: 'good_end' },
      { type: 'say', speaker: 'kimi', text: '太棒了，标志位已生效！' },
      { type: 'label', name: 'done' },
    ],
  });

  dlg.start('scene_choice');
  const snap = dlg.getActive();
  assert.equal(snap.current.type, 'choice');
  // Hidden option filtered out; locked option with hideIfLocked:false remains disabled
  assert.equal(snap.current.options.length, 2);
  assert.equal(snap.current.options[0].disabled, true);
  assert.equal(snap.current.options[1].disabled, false);

  // next() should refuse while waiting for choice
  assert.equal(dlg.next().reason, 'waiting_choice');
  // choosing disabled option fails
  assert.equal(dlg.choose(0).ok, false);

  // choose valid option
  const pick = dlg.choose(1);
  assert.equal(pick.ok, true);
  assert.equal(dlg.getFlag('shared_map'), true);
  assert.equal(aff.get('kimi'), startAffinity + 12);
  assert.equal(core.getStock('research_data_1'), startData + 2);
  assert.equal(aff.isUnlocked('claude'), true);
  assert.equal(customRan, true);

  const afterBranch = dlg.getActive();
  assert.equal(afterBranch.current.text, '太棒了，标志位已生效！');
  dlg.next();
  assert.equal(dlg.isPlaying(), false);
});

test('skip executes intermediate effects and pauses at choice; queue respects priority and space combat', () => {
  const { R2 } = createEnv();
  const dlg = R2.r4.dialogue;

  dlg.registerMany([
    {
      id: 'scene_skip',
      title: '快进测试',
      steps: [
        { type: 'say', speaker: 'qwen', text: '第一句' },
        { type: 'effect', effects: [{ type: 'flag', key: 'mid_effect', value: 99 }] },
        { type: 'say', speaker: 'qwen', text: '第二句' },
        {
          type: 'choice',
          prompt: '停下选择：',
          options: [{ label: '继续', effects: [{ type: 'flag', key: 'picked', value: true }] }],
        },
        { type: 'say', speaker: 'qwen', text: '尾声' },
      ],
    },
    {
      id: 'scene_low',
      title: '低优先级',
      priority: 10,
      steps: [{ type: 'say', speaker: 'glm', text: '低优先级通讯' }],
    },
    {
      id: 'scene_high',
      title: '高优先级',
      priority: 90,
      steps: [{ type: 'say', speaker: 'gpt', text: '高优先级通讯' }],
    },
  ]);

  dlg.start('scene_skip');
  const skipRes = dlg.skip();
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.stoppedAtChoice, true);
  assert.equal(dlg.getFlag('mid_effect'), 99);
  assert.equal(dlg.getActive().current.type, 'choice');

  // Enqueue while playing -> goes to queue sorted by priority
  dlg.enqueue('scene_low');
  dlg.enqueue('scene_high');
  const q = dlg.getQueue();
  assert.equal(q.length, 2);
  assert.equal(q[0].sceneId, 'scene_high');
  assert.equal(q[1].sceneId, 'scene_low');

  // Finish active scene
  dlg.choose(0);
  dlg.skip();
  assert.equal(dlg.isPlaying(), false);

  // Play next queued (high priority first)
  const nextRes = dlg.playNextQueued();
  assert.equal(nextRes.ok, true);
  assert.equal(nextRes.sceneId, 'scene_high');
  dlg.close();

  // When in space combat, enqueue should queue instead of auto-starting
  R2.ui = { current: 'space' };
  dlg.register({
    id: 'scene_combat_safe',
    title: '战斗时不打断',
    steps: [{ type: 'say', speaker: 'grok', text: '打完再聊！' }],
  });
  const combatEnq = dlg.enqueue('scene_combat_safe');
  assert.equal(combatEnq.ok, true);
  assert.equal(combatEnq.queued, true);
  assert.equal(dlg.isPlaying(), false);
});

test('dialogue engine persists seen, flags, history, and queue across dss.save round-trip', () => {
  const { dss, R2 } = createEnv();
  const dlg = R2.r4.dialogue;

  dlg.registerMany([
    {
      id: 'scene_saved_1',
      title: '存档场景一',
      leaderId: 'qwen',
      steps: [
        { type: 'effect', effects: [{ type: 'flag', key: 'chapter_done', value: 'yes' }] },
        { type: 'say', speaker: 'qwen', text: '完成记录。' },
      ],
    },
    {
      id: 'scene_queued_2',
      title: '待播通讯二',
      priority: 60,
      steps: [{ type: 'say', speaker: 'kimi', text: '等待播放。' }],
    },
  ]);

  dlg.start('scene_saved_1');
  dlg.next();
  dlg.enqueue('scene_queued_2', { autoStart: false });

  const saved = dss.save.dump();
  dlg.reset();
  assert.equal(dlg.hasSeen('scene_saved_1'), false);
  assert.equal(dlg.getFlag('chapter_done'), undefined);
  assert.equal(dlg.getQueue().length, 0);

  dss.save.restore(saved);
  assert.equal(dlg.hasSeen('scene_saved_1'), true);
  assert.equal(dlg.getFlag('chapter_done'), 'yes');
  assert.equal(dlg.getHistory().length, 1);
  assert.equal(dlg.getQueue().length, 1);
  assert.equal(dlg.getQueue()[0].sceneId, 'scene_queued_2');
});
