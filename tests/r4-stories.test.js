// @ts-check
// [模块职责] R4 全量剧情库（r4-stories.js）静态完备性、路径可达性、动态构建器与事件触发测试。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, ROOT } = require('./_harness.js');

const BASE_SCRIPTS = [
  '00-core',
  'r4/r4-core',
  'r4/r4-dialogue-engine',
  'r4/r4-stories',
];

const EXPECTED_LEADERS = [
  'deepseek',
  'qwen',
  'kimi',
  'glm',
  'gpt',
  'claude',
  'gemini',
  'grok',
];

const VALID_ITEM_IDS = new Set([
  'ore',
  'metal',
  'rare_metal',
  'structure',
  'electronics',
  'energy_block',
  'precision_component',
  'quantum_processor',
  'hive_core',
  'hive_matrix',
  'research_data_1',
  'research_data_2',
  'space_crop',
  'nutrient_gel',
  'bio_ration',
  'rare_flora',
]);

const VALID_SPEAKERS = new Set(['player', 'narrator', 'system', ...EXPECTED_LEADERS]);

function bootStories(opts) {
  const fx = load(BASE_SCRIPTS, opts);
  const R2 = fx.ctx.R2;
  return {
    fx,
    dss: fx.dss,
    R2,
    core: R2.r4.core,
    dialogue: R2.r4.dialogue,
    stories: R2.r4.stories,
  };
}

/**
 * 收集某指令或选项上的所有副作用数组。
 * @param {any} obj
 * @returns {any[]}
 */
function extractEffects(obj) {
  if (!obj || typeof obj !== 'object') return [];
  const raw = obj.effects || obj.effect;
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

/**
 * 在真实对话引擎上遍历一个场景的所有选项分支路径，确保每条路径都在有限步内正常完结。
 * @param {any} dialogue
 * @param {any} scene
 */
function walkAllPaths(dialogue, scene) {
  /** @type {number[][]} */
  const worklist = [[]];
  let completedPaths = 0;

  while (worklist.length > 0) {
    const plan = worklist.shift();
    assert.ok(plan);
    dialogue.reset();
    const res = dialogue.start(scene.id, { force: true });
    assert.equal(res.ok, true, `场景 ${scene.id} 应能正常启动`);

    let planCursor = 0;
    let guard = 0;
    while (dialogue.isPlaying() && guard < 200) {
      guard += 1;
      const snap = dialogue.getActive();
      assert.ok(snap && snap.current, `场景 ${scene.id} 运行态 current 不应为空`);

      if (snap.current.type === 'choice') {
        const opts = snap.current.options;
        assert.ok(opts.length > 0, `场景 ${scene.id} 选项列表不应为空`);
        let pickIdx = 0;
        if (planCursor < plan.length) {
          pickIdx = plan[planCursor];
        } else {
          // 首次遇到该分叉点，把其余分支加入待遍历队列
          for (let k = 1; k < opts.length; k += 1) {
            if (!opts[k].disabled) {
              worklist.push(plan.concat([k]));
            }
          }
          pickIdx = opts.findIndex((o) => !o.disabled);
          assert.ok(pickIdx >= 0, `场景 ${scene.id} 至少应有一个可选分支`);
        }
        planCursor += 1;
        const cres = dialogue.choose(pickIdx);
        assert.equal(cres.ok, true, `场景 ${scene.id} 选择分支 ${pickIdx} 失败`);
      } else {
        assert.equal(typeof snap.current.text, 'string');
        assert.ok(snap.current.text.trim().length > 0, `场景 ${scene.id} 对白/旁白文本不应为空`);
        assert.equal(
          /\{[A-Za-z0-9_]+\}/.test(snap.current.text),
          false,
          `场景 ${scene.id} 存在未替换模板占位符：${snap.current.text}`
        );
        const nres = dialogue.next();
        assert.equal(nres.ok, true, `场景 ${scene.id} next() 失败`);
      }
    }

    assert.equal(dialogue.isPlaying(), false, `场景 ${scene.id} 超过 200 步仍未结束，疑似存在死循环`);
    completedPaths += 1;
  }

  return completedPaths;
}

test('编码与模块加载：无 BOM、纯 LF、零 warn/error 且兼容已有 R4 文件整合加载', () => {
  const storyFile = path.join(ROOT, 'js', 'r4', 'r4-stories.js');
  const buf = fs.readFileSync(storyFile);
  assert.equal(
    buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf,
    false,
    'r4-stories.js 不应含 UTF-8 BOM'
  );
  assert.equal(buf.includes(0x0d), false, 'r4-stories.js 应使用纯 LF 换行符');

  const { fx, stories, dialogue } = bootStories();
  assert.equal(fx.logs.warn.length, 0);
  assert.equal(fx.logs.error.length, 0);
  assert.ok(stories && typeof stories === 'object');
  assert.ok(dialogue && typeof dialogue === 'object');

  // 额外检查：把 js/r4/ 目录下所有现存逻辑脚本整合载入，确保无冲突报错
  const r4Dir = path.join(ROOT, 'js', 'r4');
  const ordered = [
    'r4-core.js',
    'r4-dialogue-engine.js',
    'r4-affinity.js',
    'r4-quests.js',
    'r4-stories.js',
  ].filter((name) => fs.existsSync(path.join(r4Dir, name)));
  const fullLoad = load(['00-core', '10-time', '90-save', ...ordered.map((n) => 'r4/' + n.replace(/\.js$/, ''))]);
  assert.equal(fullLoad.logs.error.length, 0, 'R4 整合载入不应产生 console.error');
  assert.ok(fullLoad.ctx.R2.r4.stories);
});

test('静态场景清点：8 序章 + 8 初遇 + 24 羁绊 + 6 主线 + 5 里程碑 = 至少 51 幕全部已注册', () => {
  const { dialogue, stories } = bootStories();
  const all = dialogue.list();
  assert.ok(all.length >= 51, `已注册场景数应 >= 51，实际 ${all.length}`);

  for (const lid of EXPECTED_LEADERS) {
    assert.equal(stories.getPrologueId(lid), 'prologue_' + lid);
    assert.equal(dialogue.has('prologue_' + lid), true, `缺少序章 prologue_${lid}`);

    assert.equal(stories.getMeetId(lid), 'meet_' + lid);
    assert.equal(dialogue.has('meet_' + lid), true, `缺少初遇 meet_${lid}`);

    for (const stage of [1, 2, 3]) {
      assert.equal(stories.getBondSceneId(lid, stage), `bond_${lid}_${stage}`);
      assert.equal(dialogue.has(`bond_${lid}_${stage}`), true, `缺少羁绊 bond_${lid}_${stage}`);
    }
  }

  for (let ch = 1; ch <= 6; ch += 1) {
    assert.equal(stories.getMainSceneId(ch), 'main_ch' + ch);
    assert.equal(dialogue.has('main_ch' + ch), true, `缺少主线 main_ch${ch}`);
  }

  for (const ms of [
    'milestone_comm_station',
    'milestone_first_ship',
    'milestone_first_core',
    'milestone_alliance',
    'milestone_war',
  ]) {
    assert.equal(dialogue.has(ms), true, `缺少里程碑 ${ms}`);
  }
});

test('全量剧情静态图校验：所有 goto/thenGoto/elseGoto、speaker、物品 ID 与结构约束 100% 合法', () => {
  const { dialogue } = bootStories();
  const scenes = dialogue.list();

  for (const scene of scenes) {
    assert.ok(Array.isArray(scene.steps) && scene.steps.length > 0, `${scene.id} steps 不能为空`);

    // 1. 收集全部 label，禁止同名重复
    /** @type {Map<string, number>} */
    const labels = new Map();
    for (let i = 0; i < scene.steps.length; i += 1) {
      const st = scene.steps[i];
      if (st && st.type === 'label') {
        assert.equal(typeof st.name, 'string', `${scene.id} label.name 须为字符串`);
        assert.ok(st.name.length > 0, `${scene.id} label.name 不能为空`);
        assert.equal(labels.has(st.name), false, `${scene.id} 存在重复 label: ${st.name}`);
        labels.set(st.name, i);
      }
    }

    // 2. 校验每条指令的 speaker、跳转目标与副作用物品 ID
    for (let i = 0; i < scene.steps.length; i += 1) {
      const st = scene.steps[i];
      assert.ok(st && typeof st === 'object', `${scene.id}[${i}] 应为对象`);

      if (st.type === 'say') {
        const spk = st.speaker || scene.leaderId;
        assert.ok(
          VALID_SPEAKERS.has(spk),
          `${scene.id}[${i}] 非法 speaker: ${String(spk)}`
        );
        assert.ok(typeof st.text === 'string' && st.text.trim().length > 0, `${scene.id}[${i}] say.text 不能为空`);
      }

      if (st.type === 'narration') {
        assert.ok(typeof st.text === 'string' && st.text.trim().length > 0, `${scene.id}[${i}] narration.text 不能为空`);
      }

      if (st.type === 'jump') {
        assert.ok(labels.has(st.goto), `${scene.id}[${i}] jump 目标不存在: ${st.goto}`);
        assert.ok(labels.get(st.goto) > i, `${scene.id}[${i}] jump 不应向后跳造成死循环: ${st.goto}`);
      }

      if (st.type === 'branch') {
        if (st.thenGoto !== undefined) {
          assert.ok(labels.has(st.thenGoto), `${scene.id}[${i}] branch thenGoto 不存在: ${st.thenGoto}`);
        }
        if (st.elseGoto !== undefined) {
          assert.ok(labels.has(st.elseGoto), `${scene.id}[${i}] branch elseGoto 不存在: ${st.elseGoto}`);
        }
      }

      if (st.type === 'choice') {
        assert.ok(Array.isArray(st.options) && st.options.length >= 2, `${scene.id}[${i}] choice 至少 2 个选项`);
        for (const opt of st.options) {
          assert.ok(typeof opt.label === 'string' && opt.label.trim().length > 0);
          if (opt.goto !== undefined) {
            assert.ok(labels.has(opt.goto), `${scene.id}[${i}] choice goto 不存在: ${opt.goto}`);
            assert.ok(labels.get(opt.goto) > i, `${scene.id}[${i}] choice goto 不应回跳: ${opt.goto}`);
          }
          for (const ef of extractEffects(opt)) {
            if ((ef.type === 'give' || ef.type === 'take') && ef.items) {
              for (const itemId of Object.keys(ef.items)) {
                assert.ok(VALID_ITEM_IDS.has(itemId), `${scene.id} 选项副作用包含非法物品 ID: ${itemId}`);
                assert.ok(Number(ef.items[itemId]) > 0, `${scene.id} 物品数量须大于 0: ${itemId}`);
              }
            }
          }
        }
      }

      for (const ef of extractEffects(st)) {
        if ((ef.type === 'give' || ef.type === 'take') && ef.items) {
          for (const itemId of Object.keys(ef.items)) {
            assert.ok(VALID_ITEM_IDS.has(itemId), `${scene.id}[${i}] 副作用包含非法物品 ID: ${itemId}`);
            assert.ok(Number(ef.items[itemId]) > 0, `${scene.id}[${i}] 物品数量须大于 0: ${itemId}`);
          }
        }
      }
    }

    // 3. 分类专项检查：初遇立绘在右侧且含 +6/+3/-2；羁绊含奖励与 flag
    if (scene.category === 'meet') {
      const saySteps = scene.steps.filter((s) => s.type === 'say');
      assert.ok(saySteps.length >= 2);
      for (const s of saySteps) {
        assert.equal(s.side, 'right', `${scene.id} 初遇立绘应在右侧`);
      }
      const choiceStep = scene.steps.find((s) => s.type === 'choice');
      assert.ok(choiceStep, `${scene.id} 应含分支选择`);
      const deltas = choiceStep.options.map((opt) => {
        const aff = extractEffects(opt).find((e) => e.type === 'affinity');
        return aff ? aff.delta : null;
      });
      assert.deepEqual(plain(deltas), [6, 3, -2], `${scene.id} 初遇好感分支应为 +6/+3/-2`);
    }

    if (scene.category === 'bond') {
      const hasGive = scene.steps.some((st) => extractEffects(st).some((e) => e.type === 'give'));
      assert.equal(hasGive, true, `${scene.id} 羁绊事件应包含虫洞回礼 give 副作用`);
      const hasFlag = scene.steps.some((st) => {
        if (extractEffects(st).some((e) => e.type === 'flag')) return true;
        if (st.type === 'choice') {
          return st.options.some((o) => extractEffects(o).some((e) => e.type === 'flag'));
        }
        return false;
      });
      assert.equal(hasFlag, true, `${scene.id} 羁绊事件应设置 flag 标记`);
    }
  }
});

test('运行时穷举路径验证：全部 51 幕每一条选项分支均可顺畅走到结尾且无死循环', () => {
  const { dialogue } = bootStories();
  const scenes = dialogue.list();
  let totalPaths = 0;

  for (const scene of scenes) {
    const count = walkAllPaths(dialogue, scene);
    assert.ok(count >= 1, `${scene.id} 至少应走通 1 条路径`);
    totalPaths += count;
  }

  assert.ok(totalPaths >= 90, `全量分支路径总数应 >= 90，实际 ${totalPaths}`);
});

test('动态构建器：送礼反应 8×4、日常闲聊 8×4 轮换、委托致谢 8 领袖与羁绊列表', () => {
  const { dialogue, stories } = bootStories();
  const giftTiers = [
    { pref: 'loved', delta: 18 },
    { pref: 'liked', delta: 10 },
    { pref: 'neutral', delta: 4 },
    { pref: 'disliked', delta: -5 },
  ];

  // 1. 送礼反应 8 × 4
  const seenGiftLines = new Set();
  for (const lid of EXPECTED_LEADERS) {
    for (const t of giftTiers) {
      const sc = stories.buildGiftReactionScene(lid, 'rare_flora', t.pref, t.delta);
      assert.equal(sc.ephemeral, true);
      assert.equal(sc.leaderId, lid);
      const sayStep = sc.steps.find((s) => s.type === 'say');
      assert.ok(sayStep && sayStep.speaker === lid && sayStep.side === 'right');
      assert.ok(sayStep.text.includes('异星珍稀株'), `送礼台词应包含物品显示名：${sayStep.text}`);
      assert.equal(seenGiftLines.has(sayStep.text), false, `送礼台词不应重复：${lid}/${t.pref}`);
      seenGiftLines.add(sayStep.text);

      dialogue.reset();
      const pres = stories.playGiftReaction(lid, 'rare_flora', t.pref, t.delta);
      assert.equal(pres.ok, true);
      while (dialogue.isPlaying()) dialogue.next();
      assert.equal(dialogue.isPlaying(), false);
    }
  }
  assert.equal(seenGiftLines.size, 32);

  // 2. 日常闲聊 8 × 4 情绪档，验证每组至少 3 句轮换台词 + 称号/数值归一
  assert.equal(stories.normalizeMoodBand('敌视'), 'cold');
  assert.equal(stories.normalizeMoodBand(-10), 'cold');
  assert.equal(stories.normalizeMoodBand('stranger'), 'neutral');
  assert.equal(stories.normalizeMoodBand(10), 'neutral');
  assert.equal(stories.normalizeMoodBand('trusted'), 'warm');
  assert.equal(stories.normalizeMoodBand(50), 'warm');
  assert.equal(stories.normalizeMoodBand('挚友'), 'close');
  assert.equal(stories.normalizeMoodBand(85), 'close');

  for (const lid of EXPECTED_LEADERS) {
    for (const mood of ['cold', 'neutral', 'warm', 'close']) {
      const lines = new Set();
      for (let i = 0; i < 3; i += 1) {
        const sc = stories.buildChatScene(lid, mood, i === 0 ? 3 : 0);
        assert.equal(sc.ephemeral, true);
        assert.equal(sc.leaderId, lid);
        const say = sc.steps.find((s) => s.type === 'say');
        assert.ok(say && say.speaker === lid);
        lines.add(say.text);
      }
      assert.equal(lines.size, 3, `${lid}/${mood} 应有 3 句不同轮换台词`);
    }
  }

  dialogue.reset();
  assert.equal(stories.playChat('claude', 'warm', 3).ok, true);
  while (dialogue.isPlaying()) dialogue.next();
  assert.equal(dialogue.isPlaying(), false);

  // 3. 委托致谢 8 位领袖 × 3 类委托
  for (const lid of EXPECTED_LEADERS) {
    for (const kind of ['board', 'special', 'personal']) {
      const sc = stories.buildQuestThanksScene(lid, { title: '应急补给单', kind });
      assert.equal(sc.ephemeral, true);
      assert.equal(sc.leaderId, lid);
      const say = sc.steps.find((s) => s.type === 'say');
      assert.ok(say && say.speaker === lid && say.text.includes('应急补给单'));
    }
  }
  dialogue.reset();
  assert.equal(stories.playQuestThanks('grok', { title: '重炮试射样本', kind: 'personal' }).ok, true);
  while (dialogue.isPlaying()) dialogue.next();
  assert.equal(dialogue.isPlaying(), false);

  // 4. listLeaderBondScenes 元数据与已读状态同步
  dialogue.reset();
  const before = stories.listLeaderBondScenes('deepseek');
  assert.equal(before.length, 3);
  assert.deepEqual(plain(before.map((b) => b.threshold)), [20, 45, 75]);
  assert.equal(before[0].seen, false);
  dialogue.markSeen('bond_deepseek_1');
  const after = stories.listLeaderBondScenes('deepseek');
  assert.equal(after[0].seen, true);
  assert.equal(after[1].seen, false);

  // 5. 兼容 r4-affinity 对象入参形式：playGiftReaction(id, item, prefObj) 与 playChat(id, infoObj)
  const giftObjScene = stories.buildGiftReactionScene('qwen', 'structure', { tier: 'loved', delta: 18 });
  assert.equal(giftObjScene.steps[1].mood, 'bounce');
  assert.ok(giftObjScene.steps[2].text.includes('+18'));
  const chatObjScene = stories.buildChatScene('kimi', {
    score: 82,
    tier: { id: 'soulmate', label: '挚友' },
    gainedAffinity: 3,
  });
  assert.equal(chatObjScene.moodBand, 'close');
  assert.ok(chatObjScene.steps[2].text.includes('+3'));
});

test('事件自动排播 wiring：开局序章、初遇过滤、里程碑、外交与主线章节触发且防重复绑定', () => {
  const { dss, R2, dialogue, stories } = bootStories();

  // 模拟玩家为 claude，且当前正在太空页使所有触发先入队列便于断言
  R2.state = { leader: 'claude' };
  R2.ui = { current: 'space' };
  dialogue.reset();

  // 防重复绑定
  assert.equal(stories.wireEvents(), false);

  // 1. r2_world_start -> prologue_claude (priority 95)
  dss.emit('r2_world_start', { playerId: 'claude' });
  let q = dialogue.getQueue();
  assert.ok(q.some((x) => x.sceneId === 'prologue_claude' && x.priority === 95));

  // 2. r2_world_meet -> 玩家遇见 kimi 触发 meet_kimi；非玩家间相遇不触发；自遇不触发
  dss.emit('r2_world_meet', { a: 'claude', b: 'kimi' });
  dss.emit('r2_world_meet', { a: 'deepseek', b: 'grok' });
  dss.emit('r2_world_meet', { a: 'claude', b: 'claude' });
  q = dialogue.getQueue();
  assert.equal(q.some((x) => x.sceneId === 'meet_kimi'), true);
  assert.equal(q.some((x) => x.sceneId === 'meet_deepseek'), false);
  assert.equal(q.some((x) => x.sceneId === 'meet_grok'), false);
  assert.equal(q.some((x) => x.sceneId === 'meet_claude'), false);

  // 3. 通讯站 / 首舰 / 首枚核心（仅玩家触发）
  dss.emit('r2_world_comm_station', { leaderId: 'grok', count: 1 });
  assert.equal(dialogue.getQueue().some((x) => x.sceneId === 'milestone_comm_station'), false);
  dss.emit('r2_world_comm_station', { leaderId: 'claude', count: 1 });
  assert.equal(dialogue.getQueue().some((x) => x.sceneId === 'milestone_comm_station'), true);

  dss.emit('r2_ship_built', { shipId: 'ship_1' });
  assert.equal(dialogue.getQueue().some((x) => x.sceneId === 'milestone_first_ship'), true);

  dss.emit('r2_world_core_pickup', { leaderId: 'gpt', coreId: 'db_core_1' });
  assert.equal(dialogue.getQueue().some((x) => x.sceneId === 'milestone_first_core'), false);
  dss.emit('r2_world_core_pickup', { leaderId: 'claude', coreId: 'db_core_1' });
  assert.equal(dialogue.getQueue().some((x) => x.sceneId === 'milestone_first_core'), true);

  // 4. 外交结盟与宣战（仅玩家参与时触发）
  dss.emit('r2_world_diplomacy', { a: 'gpt', b: 'grok', from: 'neutral', to: 'war' });
  assert.equal(dialogue.getQueue().some((x) => x.sceneId === 'milestone_war'), false);
  dss.emit('r2_world_diplomacy', { a: 'claude', b: 'deepseek', from: 'neutral', to: 'ally' });
  assert.equal(dialogue.getQueue().some((x) => x.sceneId === 'milestone_alliance'), true);
  dss.emit('r2_world_diplomacy', { a: 'grok', b: 'claude', from: 'neutral', to: 'war' });
  assert.equal(dialogue.getQueue().some((x) => x.sceneId === 'milestone_war'), true);

  // 5. 主线章节领奖触发 main_ch1..main_ch6
  dss.emit('r4_quest_claimed', { chapter: 1 });
  dss.emit('r4_quest_claimed', { questId: 'main_ch4' });
  q = dialogue.getQueue();
  assert.equal(q.some((x) => x.sceneId === 'main_ch1'), true);
  assert.equal(q.some((x) => x.sceneId === 'main_ch4'), true);
});
