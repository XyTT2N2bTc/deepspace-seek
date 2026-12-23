// @ts-check
// [模块职责] R4 深空探索文字奇遇系统（r4-encounters.js）静态图校验、全分支运行时穷举、
//   确定性事件触发/冷却/防刷、手动深空探测与存档往返单元测试。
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
  'js/r4/r4-encounters.js',
];

const EXPECTED_ENCOUNTER_IDS = [
  'enc_earth_archive',
  'enc_drifting_merchant',
  'enc_distress_beacon',
  'enc_nebula_ruins',
  'enc_rogue_relay',
  'enc_seed_vault',
  'enc_weapon_hulk',
  'enc_echo_choir',
];

const ALL_LEADERS = [
  'deepseek',
  'qwen',
  'kimi',
  'glm',
  'gpt',
  'claude',
  'gemini',
  'grok',
];

const VALID_SPEAKERS = new Set(['player', 'narrator', 'system', ...ALL_LEADERS]);

const VALID_ITEM_IDS = new Set([
  'ore',
  'metal',
  'rare_ore',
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

function createEnv(opts) {
  const o = opts || {};
  const playerLeader = o.playerLeader || 'deepseek';
  const seed = o.seed || 'test-enc-seed-42';
  const storage = new Map();
  const logs = { warn: [], error: [] };

  const sandbox = {
    console: {
      log: () => {},
      info: () => {},
      debug: () => {},
      warn: (...a) => logs.warn.push(a.join(' ')),
      error: (...a) => logs.error.push(a.join(' ')),
    },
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
  sandbox.R2.state = { leader: playerLeader };
  sandbox.R2.r3Save = { getSeed: () => seed };
  sandbox.R2.ui = { current: o.uiScreen || 'space' };
  sandbox.dss.emit('r2_world_start', { playerId: playerLeader });

  return {
    dss: sandbox.dss,
    R2: sandbox.R2,
    core: sandbox.R2.r4.core,
    dialogue: sandbox.R2.r4.dialogue,
    affinity: sandbox.R2.r4.affinity,
    encounters: sandbox.R2.r4.encounters,
    logs,
    sandbox,
  };
}

function clearHomeInventory(core) {
  const stock = core.getAllStock();
  const keys = Object.keys(stock);
  if (keys.length > 0) {
    core.takeItems(stock);
  }
}

function extractEffects(obj) {
  if (!obj || typeof obj !== 'object') return [];
  const raw = obj.effects || obj.effect;
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

test('编码与模块加载：无 BOM、纯 LF、零 warn/error，配置与事件防重复挂载', () => {
  const filePath = path.join(ROOT, 'js', 'r4', 'r4-encounters.js');
  const buf = fs.readFileSync(filePath);
  assert.equal(
    buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf,
    false,
    'r4-encounters.js 不应含 UTF-8 BOM'
  );
  assert.equal(buf.includes(0x0d), false, 'r4-encounters.js 应使用纯 LF 换行符');

  const { logs, encounters } = createEnv();
  assert.equal(logs.warn.length, 0, '加载不应产生 console.warn');
  assert.equal(logs.error.length, 0, '加载不应产生 console.error');

  assert.deepEqual(plain(encounters.cfg), {
    arriveChance: 0.45,
    firstScanChance: 0.65,
    repeatScanChance: 0.25,
    cooldownDays: 2,
  });

  // 幂等防重复挂载与重复注册
  assert.equal(encounters.wireEvents(), false);
  assert.equal(encounters.registerAll(), true);
});

test('静态图校验：8 幕奇遇完整注册、所有 goto/label/speaker/物品 ID 合法且每步选择均有免费兜底项', () => {
  const { dialogue, encounters } = createEnv();

  assert.equal(encounters.ENCOUNTERS.length, 8);
  const metaList = encounters.list();
  assert.deepEqual(
    plain(metaList.map((m) => m.id)),
    EXPECTED_ENCOUNTER_IDS
  );

  for (const m of metaList) {
    assert.ok(m.title.startsWith('深空奇遇 · '), `标题前缀异常：${m.title}`);
    assert.ok(typeof m.summary === 'string' && m.summary.trim().length > 8);
    assert.equal(m.seen, false);
    assert.equal(dialogue.has(m.id), true, `未注册到 dialogue：${m.id}`);

    const scene = dialogue.get(m.id);
    assert.equal(scene.category, 'encounter');
    assert.equal(scene.priority, 78);
    assert.equal(scene.repeatable, true);
    assert.ok(Array.isArray(scene.steps) && scene.steps.length > 0);

    // 1. 收集并校验 label 唯一性
    const labels = new Map();
    for (let i = 0; i < scene.steps.length; i += 1) {
      const st = scene.steps[i];
      if (st && st.type === 'label') {
        assert.ok(typeof st.name === 'string' && st.name.length > 0);
        assert.equal(labels.has(st.name), false, `${scene.id} 存在重复 label: ${st.name}`);
        labels.set(st.name, i);
      }
    }

    // 2. 校验每步指令
    let choiceCount = 0;
    for (let i = 0; i < scene.steps.length; i += 1) {
      const st = scene.steps[i];
      if (st.type === 'say') {
        const spk = st.speaker || scene.leaderId;
        assert.ok(VALID_SPEAKERS.has(spk), `${scene.id}[${i}] 非法 speaker: ${String(spk)}`);
        assert.ok(typeof st.text === 'string' && st.text.trim().length > 0);
      }
      if (st.type === 'narration') {
        assert.ok(typeof st.text === 'string' && st.text.trim().length > 0);
      }
      if (st.type === 'jump') {
        assert.ok(labels.has(st.goto), `${scene.id}[${i}] jump 目标不存在: ${st.goto}`);
        assert.ok(labels.get(st.goto) > i, `${scene.id}[${i}] jump 不应回跳: ${st.goto}`);
      }
      if (st.type === 'branch') {
        if (st.thenGoto !== undefined) assert.ok(labels.has(st.thenGoto));
        if (st.elseGoto !== undefined) assert.ok(labels.has(st.elseGoto));
      }
      if (st.type === 'choice') {
        choiceCount += 1;
        assert.ok(Array.isArray(st.options) && st.options.length >= 2);
        let unconditionalCount = 0;

        for (const opt of st.options) {
          assert.ok(typeof opt.label === 'string' && opt.label.trim().length > 0);
          if (opt.goto !== undefined) {
            assert.ok(labels.has(opt.goto), `${scene.id}[${i}] choice goto 不存在: ${opt.goto}`);
            assert.ok(labels.get(opt.goto) > i, `${scene.id}[${i}] choice goto 不应回跳: ${opt.goto}`);
          }
          if (!opt.condition) {
            unconditionalCount += 1;
          }

          const effects = extractEffects(opt);
          const takeEf = effects.find((e) => e.type === 'take');
          if (takeEf) {
            assert.ok(
              opt.condition && opt.condition.hasItems,
              `${scene.id} 消耗物品选项 "${opt.label}" 必须声明 condition.hasItems`
            );
            assert.equal(
              opt.hideIfLocked,
              false,
              `${scene.id} 消耗物品选项 "${opt.label}" 必须设置 hideIfLocked: false`
            );
            assert.ok(
              typeof opt.hint === 'string' && opt.hint.trim().length > 0,
              `${scene.id} 消耗物品选项 "${opt.label}" 必须包含清晰 hint`
            );
            assert.deepEqual(plain(opt.condition.hasItems), plain(takeEf.items));
          }

          if (opt.condition && opt.condition.hasItems) {
            for (const itemId of Object.keys(opt.condition.hasItems)) {
              assert.ok(VALID_ITEM_IDS.has(itemId), `${scene.id} hasItems 非法物品: ${itemId}`);
              assert.ok(Number(opt.condition.hasItems[itemId]) > 0);
            }
          }

          for (const ef of effects) {
            if ((ef.type === 'give' || ef.type === 'take') && ef.items) {
              for (const itemId of Object.keys(ef.items)) {
                assert.ok(VALID_ITEM_IDS.has(itemId), `${scene.id} 副作用非法物品: ${itemId}`);
                assert.ok(Number(ef.items[itemId]) > 0);
              }
            }
            if (ef.type === 'affinity') {
              assert.ok(ALL_LEADERS.includes(ef.leader), `${scene.id} 非法好感目标: ${ef.leader}`);
            }
          }
        }

        assert.ok(
          unconditionalCount >= 1,
          `${scene.id}[${i}] 至少必须有 1 个无条件免费选项以防玩家卡死`
        );
      }

      for (const ef of extractEffects(st)) {
        if ((ef.type === 'give' || ef.type === 'take') && ef.items) {
          for (const itemId of Object.keys(ef.items)) {
            assert.ok(VALID_ITEM_IDS.has(itemId), `${scene.id}[${i}] 非法物品: ${itemId}`);
            assert.ok(Number(ef.items[itemId]) > 0);
          }
        }
      }
    }

    assert.ok(choiceCount >= 1, `${scene.id} 至少应含 1 个选择分支节点`);
  }
});

test('防自言自语校验：无论玩家选择 8 位领袖中的哪一位，全部 8 幕奇遇均不出现与自己对话', () => {
  for (const playerLeader of ALL_LEADERS) {
    const { core, dialogue } = createEnv({ playerLeader });
    core.giveItems({ energy_block: 20, bio_ration: 20 });

    for (const encId of EXPECTED_ENCOUNTER_IDS) {
      const scene = dialogue.get(encId);
      const choiceStep = scene.steps.find((s) => s.type === 'choice');
      const branchCount = choiceStep.options.length;

      for (let b = 0; b < branchCount; b += 1) {
        core.giveItems({ energy_block: 5, bio_ration: 5 });
        dialogue.reset();
        const sres = dialogue.start(encId, { force: true });
        assert.equal(sres.ok, true);

        let guard = 0;
        while (dialogue.isPlaying() && guard < 120) {
          guard += 1;
          const snap = dialogue.getActive();
          if (snap.current.type === 'choice') {
            assert.equal(dialogue.choose(b).ok, true);
          } else {
            if (snap.current.type === 'say') {
              assert.notEqual(
                snap.current.speaker,
                playerLeader,
                `玩家为 ${playerLeader} 时，${encId} 分支 ${b} 不应让 ${playerLeader} 自己客串发言`
              );
            }
            assert.equal(dialogue.next().ok, true);
          }
        }
        assert.equal(dialogue.isPlaying(), false, `${encId} 分支 ${b} 疑似死循环`);
      }
    }
  }
});

test('运行时穷举路径验证：空仓锁定提示 + 全部 18 条分支的精确扣货、发奖、好感与零死循环校验', () => {
  // 1. 验证空仓状态下消耗物资选项可见但禁用，免费选项始终可走通
  {
    const { core, dialogue } = createEnv({ playerLeader: 'gpt' });
    clearHomeInventory(core);

    const lockedChecks = [
      { id: 'enc_earth_archive', disabledIdx: [0], freeIdx: 1 },
      { id: 'enc_drifting_merchant', disabledIdx: [0, 1], freeIdx: 2 },
      { id: 'enc_distress_beacon', disabledIdx: [0], freeIdx: 1 },
      { id: 'enc_seed_vault', disabledIdx: [0], freeIdx: 1 },
    ];

    for (const chk of lockedChecks) {
      dialogue.reset();
      assert.equal(dialogue.start(chk.id, { force: true }).ok, true);
      while (dialogue.isPlaying() && dialogue.getActive().current.type !== 'choice') {
        dialogue.next();
      }
      const cur = dialogue.getActive().current;
      assert.equal(cur.type, 'choice');
      for (const di of chk.disabledIdx) {
        assert.equal(cur.options[di].disabled, true, `${chk.id} 选项 ${di} 空仓时应禁用`);
        assert.equal(dialogue.choose(di).ok, false, `${chk.id} 禁用选项 ${di} 不应被选中`);
      }
      assert.equal(cur.options[chk.freeIdx].disabled, false, `${chk.id} 免费选项应可用`);
      assert.equal(dialogue.choose(chk.freeIdx).ok, true);
      while (dialogue.isPlaying()) dialogue.next();
      assert.equal(dialogue.isPlaying(), false);
    }
  }

  // 2. 全部 8 幕 × 每一条选项分支的精确扣货、发奖、好感度断言
  // 选择 playerLeader = 'gpt'（西环），则初始已联通为西环其他 3 位（claude/gemini/grok），
  // 东陆 4 位（deepseek/qwen/kimi/glm）初始未联通，正好精确区分“仅已联通领袖加好感”！
  const EXPECTED_BRANCHES = [
    // 1. enc_earth_archive (3 branches)
    {
      id: 'enc_earth_archive',
      choice: 0,
      take: { energy_block: 1 },
      give: { research_data_2: 1, electronics: 2 },
      affinity: { deepseek: 6, claude: 6 },
    },
    {
      id: 'enc_earth_archive',
      choice: 1,
      take: {},
      give: { metal: 18, electronics: 2 },
      affinity: {},
    },
    {
      id: 'enc_earth_archive',
      choice: 2,
      take: {},
      give: { research_data_1: 1 },
      unlockedAffinityDelta: 3,
    },
    // 2. enc_drifting_merchant (3 branches)
    {
      id: 'enc_drifting_merchant',
      choice: 0,
      take: { energy_block: 3 },
      give: { rare_flora: 2, precision_component: 2 },
      affinity: {},
    },
    {
      id: 'enc_drifting_merchant',
      choice: 1,
      take: { bio_ration: 3 },
      give: { quantum_processor: 1 },
      affinity: { qwen: 6 },
    },
    {
      id: 'enc_drifting_merchant',
      choice: 2,
      take: {},
      give: { metal: 15 },
      affinity: { kimi: 5 },
    },
    // 3. enc_distress_beacon (2 branches)
    {
      id: 'enc_distress_beacon',
      choice: 0,
      take: { energy_block: 2 },
      give: { research_data_1: 2, rare_metal: 3 },
      affinity: { claude: 7, kimi: 7 },
    },
    {
      id: 'enc_distress_beacon',
      choice: 1,
      take: {},
      give: { ore: 12, metal: 6 },
      affinity: {},
    },
    // 4. enc_nebula_ruins (2 branches)
    {
      id: 'enc_nebula_ruins',
      choice: 0,
      take: {},
      give: { quantum_processor: 1 },
      affinity: { gemini: 6, kimi: 6 },
    },
    {
      id: 'enc_nebula_ruins',
      choice: 1,
      take: {},
      give: { rare_metal: 5, structure: 4 },
      affinity: {},
    },
    // 5. enc_rogue_relay (2 branches)
    {
      id: 'enc_rogue_relay',
      choice: 0,
      take: {},
      give: { research_data_1: 3 },
      affinity: { glm: 6, deepseek: 6 },
    },
    {
      id: 'enc_rogue_relay',
      choice: 1,
      take: {},
      give: { energy_block: 5, electronics: 3 },
      affinity: {},
    },
    // 6. enc_seed_vault (2 branches)
    {
      id: 'enc_seed_vault',
      choice: 0,
      take: { energy_block: 1 },
      give: { rare_flora: 3, space_crop: 10 },
      affinity: { claude: 8 },
    },
    {
      id: 'enc_seed_vault',
      choice: 1,
      take: {},
      give: { nutrient_gel: 6, space_crop: 5 },
      affinity: {},
    },
    // 7. enc_weapon_hulk (2 branches) — 用 deepseek 测以同时校验 grok 和 gpt 都加 +7
    {
      id: 'enc_weapon_hulk',
      playerLeader: 'deepseek',
      choice: 0,
      take: {},
      give: { hive_core: 1, precision_component: 2 },
      affinity: { grok: 7, gpt: 7 },
    },
    {
      id: 'enc_weapon_hulk',
      playerLeader: 'deepseek',
      choice: 1,
      take: {},
      give: { metal: 24, structure: 4 },
      affinity: {},
    },
    // 8. enc_echo_choir (2 branches)
    {
      id: 'enc_echo_choir',
      choice: 0,
      take: {},
      give: { research_data_1: 2 },
      unlockedAffinityDelta: 4,
    },
    {
      id: 'enc_echo_choir',
      choice: 1,
      take: {},
      give: { energy_block: 4, rare_ore: 6 },
      affinity: {},
    },
  ];

  assert.equal(EXPECTED_BRANCHES.length, 18);

  for (const spec of EXPECTED_BRANCHES) {
    const playerLeader = spec.playerLeader || 'gpt';
    const { core, dialogue, affinity } = createEnv({ playerLeader });
    clearHomeInventory(core);
    core.giveItems({ energy_block: 10, bio_ration: 10 });

    const beforeStock = core.getAllStock();
    const beforeAff = {};
    for (const lid of ALL_LEADERS) {
      beforeAff[lid] = affinity.get(lid);
    }

    const startRes = dialogue.start(spec.id, { force: true });
    assert.equal(startRes.ok, true, `${spec.id} 启动失败`);

    let guard = 0;
    let chose = false;
    while (dialogue.isPlaying() && guard < 120) {
      guard += 1;
      const snap = dialogue.getActive();
      assert.ok(snap && snap.current);
      if (snap.current.type === 'choice') {
        const cres = dialogue.choose(spec.choice);
        assert.equal(cres.ok, true, `${spec.id} 分支 ${spec.choice} 选择失败`);
        chose = true;
      } else {
        assert.equal(
          /\{[A-Za-z0-9_]+\}/.test(snap.current.text),
          false,
          `${spec.id} 存在未替换占位符：${snap.current.text}`
        );
        assert.equal(dialogue.next().ok, true);
      }
    }
    assert.equal(chose, true, `${spec.id} 未到达选项节点`);
    assert.equal(dialogue.isPlaying(), false, `${spec.id} 分支 ${spec.choice} 未正常结束`);

    // 校验库存净变化（take 与 give）
    const afterStock = core.getAllStock();
    const checkedItems = new Set([
      ...Object.keys(spec.take || {}),
      ...Object.keys(spec.give || {}),
    ]);
    for (const itemId of checkedItems) {
      const expectedDelta = (spec.give[itemId] || 0) - (spec.take[itemId] || 0);
      const actualDelta = (afterStock[itemId] || 0) - (beforeStock[itemId] || 0);
      assert.equal(
        actualDelta,
        expectedDelta,
        `${spec.id} 分支 ${spec.choice} 物品 ${itemId} 变化应为 ${expectedDelta}，实际 ${actualDelta}`
      );
    }

    // 校验好感度变化
    if (spec.unlockedAffinityDelta) {
      for (const lid of ALL_LEADERS) {
        if (lid === playerLeader) {
          assert.equal(affinity.get(lid), beforeAff[lid], '玩家自身不应加好感');
        } else if (affinity.isUnlocked(lid)) {
          assert.equal(
            affinity.get(lid) - beforeAff[lid],
            spec.unlockedAffinityDelta,
            `${spec.id} 已联通领袖 ${lid} 好感增量不符`
          );
        } else {
          assert.equal(
            affinity.get(lid),
            beforeAff[lid],
            `${spec.id} 未联通领袖 ${lid} 不应获得广播好感`
          );
        }
      }
    } else if (spec.affinity) {
      for (const lid of Object.keys(spec.affinity)) {
        assert.equal(
          affinity.get(lid) - beforeAff[lid],
          spec.affinity[lid],
          `${spec.id} 分支 ${spec.choice} 领袖 ${lid} 好感增量不符`
        );
      }
    }
  }
});

test('事件触发：仅玩家响应、确定性摇点、冷却天数、同星系防刷、首次/复扫概率与全 8 幕不重样轮换', () => {
  // 1. 仅玩家响应（AI 跃迁/扫描绝不触发玩家奇遇）
  {
    const { dss, dialogue, encounters } = createEnv({ playerLeader: 'deepseek', seed: 'det-seed-A' });
    const triggeredEvents = [];
    dss.on('r4_encounter_triggered', (ev) => triggeredEvents.push(ev));

    encounters.cfg.arriveChance = 1;
    encounters.cfg.firstScanChance = 1;
    encounters.cfg.repeatScanChance = 1;

    dss.emit('r2_world_arrive', { leaderId: 'qwen', systemId: 'sys_ai_1', day: 1 });
    dss.emit('r2_world_scan', { leaderId: 'grok', systemId: 'sys_ai_2', first: true });
    dss.emit('r2_world_arrive', { systemId: 'sys_missing_leader' });

    assert.equal(encounters.getLog().length, 0);
    assert.equal(triggeredEvents.length, 0);
    assert.equal(dialogue.getQueue().length, 0);

    // 玩家抵达星系触发
    dss.emit('r2_world_arrive', { leaderId: 'deepseek', systemId: 'sys_p_1', systemName: '天鹅座前哨', day: 2 });
    assert.equal(encounters.getLog().length, 1);
    assert.equal(triggeredEvents.length, 1);
    assert.equal(triggeredEvents[0].systemId, 'sys_p_1');
    assert.equal(triggeredEvents[0].systemName, '天鹅座前哨');
    assert.equal(triggeredEvents[0].triggerKind, 'arrive');
    assert.equal(dialogue.getQueue().length, 1);
    assert.equal(dialogue.getQueue()[0].sceneId, triggeredEvents[0].encounterId);
  }

  // 2. 同种子确定性验证（两个独立环境输出完全一致的命中/未命中与选中奇遇）
  {
    const runSequence = () => {
      const { dss, encounters } = createEnv({ playerLeader: 'claude', seed: 'same-seed-999' });
      const results = [];
      for (let i = 0; i < 12; i += 1) {
        dss.time.advance(3);
        const kind = i % 2 === 0 ? 'arrive' : 'scan';
        const res = encounters.tryTrigger(kind, {
          leaderId: 'claude',
          systemId: 'sys_' + i,
          first: i % 3 !== 0,
        });
        results.push({ triggered: res.triggered, encounterId: res.encounterId || null, reason: res.reason || null });
      }
      return results;
    };
    const seqA = runSequence();
    const seqB = runSequence();
    assert.deepEqual(seqA, seqB, '相同种子与输入序列必须产生完全一致的确定性结果');
    assert.ok(seqA.some((r) => r.triggered), '12 次判定中应至少命中 1 次');
  }

  // 3. 冷却天数（cooldownDays = 2）与同星系防重复刷
  {
    const { dss, encounters } = createEnv({ playerLeader: 'kimi', seed: 'cd-seed' });
    encounters.cfg.arriveChance = 1;
    encounters.cfg.firstScanChance = 1;

    // Day 5 触发 sys_alpha
    dss.time.advance(5);
    const r1 = encounters.tryTrigger('arrive', { leaderId: 'kimi', systemId: 'sys_alpha' });
    assert.equal(r1.triggered, true);
    assert.equal(encounters.getStats().cooldownLeft, 2);

    // Day 5 同日冷却拦截
    const rSameDay = encounters.tryTrigger('arrive', { leaderId: 'kimi', systemId: 'sys_beta' });
    assert.equal(rSameDay.triggered, false);
    assert.equal(rSameDay.reason, 'cooldown');

    // Day 6 冷却剩余 1 天仍拦截
    dss.time.advance(1);
    assert.equal(encounters.getStats().cooldownLeft, 1);
    const rNextDay = encounters.tryTrigger('scan', { leaderId: 'kimi', systemId: 'sys_beta', first: true });
    assert.equal(rNextDay.triggered, false);
    assert.equal(rNextDay.reason, 'cooldown');

    // Day 7 冷却结束（7 - 5 = 2 >= 2）
    dss.time.advance(1);
    assert.equal(encounters.getStats().cooldownLeft, 0);

    // 同星系 sys_alpha 即使冷却结束也不能重复刷！
    const rFarm = encounters.tryTrigger('scan', { leaderId: 'kimi', systemId: 'sys_alpha', first: true });
    assert.equal(rFarm.triggered, false);
    assert.equal(rFarm.reason, 'system_already_triggered');

    // 新星系 sys_beta 可正常触发
    const rBeta = encounters.tryTrigger('scan', { leaderId: 'kimi', systemId: 'sys_beta', first: true });
    assert.equal(rBeta.triggered, true);
    assert.notEqual(rBeta.encounterId, r1.encounterId, '应优先抽取未见过的奇遇');
  }

  // 4. firstScanChance vs repeatScanChance 区分
  {
    const { encounters } = createEnv({ playerLeader: 'deepseek', seed: 'scan-chance-seed' });
    encounters.cfg.firstScanChance = 1;
    encounters.cfg.repeatScanChance = 0;

    const repeatMiss = encounters.tryTrigger('scan', { leaderId: 'deepseek', systemId: 'sys_rep', first: false });
    assert.equal(repeatMiss.triggered, false);
    assert.equal(repeatMiss.reason, 'roll_missed');
    assert.equal(repeatMiss.chance, 0);

    const firstHit = encounters.tryTrigger('scan', { leaderId: 'deepseek', systemId: 'sys_first', first: true });
    assert.equal(firstHit.triggered, true);
  }

  // 5. 未见优先（前 8 次覆盖全部 8 幕不重复）+ 第 9 次平滑确定性轮换
  {
    const { dss, encounters } = createEnv({ playerLeader: 'glm', seed: 'cycle-seed' });
    const seenOrder = [];
    for (let i = 0; i < 8; i += 1) {
      dss.time.advance(3);
      const r = encounters.tryTrigger('arrive', {
        leaderId: 'glm',
        systemId: 'sys_u_' + i,
        force: true,
      });
      assert.equal(r.triggered, true);
      seenOrder.push(r.encounterId);
    }
    assert.equal(new Set(seenOrder).size, 8, '前 8 次奇遇必须覆盖全部 8 个不同场景');
    assert.equal(encounters.getStats().discovered, 8);
    assert.equal(encounters.list().every((m) => m.seen), true);

    // 第 9 次轮换，且不与第 8 次连重
    dss.time.advance(3);
    const r9 = encounters.tryTrigger('arrive', {
      leaderId: 'glm',
      systemId: 'sys_u_8',
      force: true,
    });
    assert.equal(r9.triggered, true);
    assert.ok(EXPECTED_ENCOUNTER_IDS.includes(r9.encounterId));
    assert.notEqual(r9.encounterId, seenOrder[7], '轮换时应避免连续两次触发同一幕');
    assert.equal(encounters.getStats().triggeredCount, 9);
  }
});

test('手动探测 probeDeepSpace()、直启/重温 triggerById() 与 subscribe() 订阅通知', () => {
  const { dss, core, dialogue, encounters } = createEnv({ playerLeader: 'deepseek', seed: 'probe-seed' });
  const notices = [];
  const unsub = encounters.subscribe((stats, reason) => notices.push({ stats, reason }));

  // 缺能量块时探测失败
  clearHomeInventory(core);
  const noFuel = encounters.probeDeepSpace();
  assert.equal(noFuel.ok, false);
  assert.equal(noFuel.triggered, false);
  assert.equal(noFuel.reason, 'missing_items');

  // 补给 3 枚能量块后探测成功并精确扣 1 枚
  core.giveItems({ energy_block: 3 });
  const p1 = encounters.probeDeepSpace();
  assert.equal(p1.ok, true);
  assert.equal(p1.triggered, true);
  assert.equal(core.getStock('energy_block'), 2);
  assert.equal(encounters.getLog().length, 1);
  assert.equal(encounters.getLog()[0].triggerKind, 'probe');
  assert.equal(encounters.getStats().cooldownLeft, 2);
  assert.ok(notices.some((n) => n.reason === 'trigger'));

  // 冷却中再次探测被拦截，且绝不误扣能量块！
  const pCooldown = encounters.probeDeepSpace();
  assert.equal(pCooldown.ok, false);
  assert.equal(pCooldown.reason, 'cooldown');
  assert.equal(core.getStock('energy_block'), 2, '冷却拦截时绝不应扣除能量块');

  // 2 天后冷却结束再次探测成功
  dss.time.advance(2);
  const p2 = encounters.probeDeepSpace();
  assert.equal(p2.ok, true);
  assert.equal(core.getStock('energy_block'), 1);
  assert.notEqual(p2.encounterId, p1.encounterId);

  // triggerById 重温不增加日志、不触发冷却；非法 ID 返回 not_found
  assert.equal(encounters.triggerById('enc_nonexistent').ok, false);
  const logLenBefore = encounters.getLog().length;
  dialogue.reset();
  const rep = encounters.triggerById('enc_earth_archive', { replay: true });
  assert.equal(rep.ok, true);
  assert.equal(dialogue.isPlaying(), true);
  assert.equal(dialogue.getActive().sceneId, 'enc_earth_archive');
  assert.equal(encounters.getLog().length, logLenBefore);

  unsub();
  const countBefore = notices.length;
  encounters.reset();
  assert.equal(notices.length, countBefore, '退订后不应再收到通知');
});

test('dss.save 存档往返：完整持久化已发现奇遇、日志、冷却（含第 0 天边界）与同星系防刷表', () => {
  const { dss, encounters } = createEnv({ playerLeader: 'gemini', seed: 'save-seed' });

  // 在第 0 天触发一次（验证 lastTriggerDay = 0 不会在反序列化时被 falsy 误判）
  const r0 = encounters.tryTrigger('arrive', {
    leaderId: 'gemini',
    systemId: 'sys_day0',
    systemName: '零日星区',
    force: true,
  });
  assert.equal(r0.triggered, true);

  const snapDay0 = dss.save.save();
  encounters.reset();
  assert.equal(encounters.getStats().discovered, 0);
  assert.equal(encounters.getStats().cooldownLeft, 0);

  dss.save.load(snapDay0);
  assert.equal(encounters.getStats().discovered, 1);
  assert.equal(encounters.getStats().cooldownLeft, 2, '第 0 天触发后读档仍应保留 2 天冷却');

  // 推进 3 天再触发第二次，完整校验存档往返
  dss.time.advance(3);
  const r1 = encounters.tryTrigger('scan', {
    leaderId: 'gemini',
    systemId: 'sys_day3',
    systemName: '星云深域',
    first: true,
    force: true,
  });
  assert.equal(r1.triggered, true);

  const savedLog = encounters.getLog();
  const savedStats = encounters.getStats();
  const savedList = encounters.list();
  const snapFull = dss.save.save();

  // 破坏当前状态后通过 dss.save.load 恢复
  encounters.reset();
  assert.equal(encounters.getLog().length, 0);
  assert.equal(encounters.getStats().discovered, 0);

  dss.save.load(snapFull);

  assert.deepEqual(encounters.getLog(), savedLog);
  assert.deepEqual(encounters.getStats(), savedStats);
  assert.deepEqual(encounters.list(), savedList);

  // 推进 5 天后，之前触发过的 sys_day0 与 sys_day3 依然受防刷保护！
  dss.time.advance(5);
  assert.equal(
    encounters.tryTrigger('arrive', { leaderId: 'gemini', systemId: 'sys_day0' }).reason,
    'system_already_triggered'
  );
  assert.equal(
    encounters.tryTrigger('scan', { leaderId: 'gemini', systemId: 'sys_day3', first: true }).reason,
    'system_already_triggered'
  );
});
