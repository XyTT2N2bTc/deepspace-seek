// @ts-check
// [模块职责] R4 AI 领袖好感度与送礼系统（r4-affinity）：
//   管理 8 位 AI 领袖的好感数值（-100..100）、6 阶关系称号与 0..10 星心刻度、
//   同阵营默认联通与跨阵营深空频段解锁、每日闲聊与送礼冷却/月度上限、
//   8 位领袖四档礼物喜恶偏好矩阵与图鉴记录、20/45/75 三阶羁绊剧情触发与虫洞回礼、
//   以及与 R2 外交事件（结盟/停战/毁约/宣战/初遇/通讯站/开局）的实时联动。
//   通过 dss.save.register('r4_affinity', ...) 接入 R1/R3 存档系统。
// [公开接口]
//   R2.r4.affinity.MIN / MAX / GIFT_COOLDOWN_DAYS / GIFT_MONTH_CAP / BOND_THRESHOLDS / TIERS
//   R2.r4.affinity.get(leaderId) / set(leaderId, value) / add(leaderId, delta, reason)
//   R2.r4.affinity.getHearts(leaderId) / getTier(leaderId)
//   R2.r4.affinity.getProfile(leaderId) / getAllProfiles()
//   R2.r4.affinity.isUnlocked(leaderId) / unlockChannel(leaderId) / scanNextSignal(opts)
//   R2.r4.affinity.getGiftPreference(leaderId, itemId) / getKnownPreferences(leaderId)
//   R2.r4.affinity.canGift(leaderId) / giveGift(leaderId, itemId, opts)
//   R2.r4.affinity.chat(leaderId, opts)
//   R2.r4.affinity.getPendingBondStage(leaderId) / claimBondReward(leaderId, stage) / triggerBondEvent(leaderId, opts)
//   R2.r4.affinity.subscribe(fn) / reset() / saveState() / loadState(data)
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const r4 = R2.r4 = R2.r4 || {};

  const MIN = -100;
  const MAX = 100;
  const GIFT_COOLDOWN_DAYS = 2;
  const GIFT_MONTH_CAP = 6;
  const BOND_THRESHOLDS = Object.freeze([20, 45, 75]);

  const TIERS = Object.freeze([
    Object.freeze({ id: 'hostile', label: '敌视', min: -100, max: -26 }),
    Object.freeze({ id: 'cold', label: '冷淡', min: -25, max: -1 }),
    Object.freeze({ id: 'stranger', label: '陌生', min: 0, max: 19 }),
    Object.freeze({ id: 'familiar', label: '熟识', min: 20, max: 44 }),
    Object.freeze({ id: 'trusted', label: '信赖', min: 45, max: 74 }),
    Object.freeze({ id: 'soulmate', label: '挚友', min: 75, max: 100 }),
  ]);

  /** @type {Record<string, { loved: string[], liked: string[], disliked: string[] }>} */
  const GIFT_MATRIX = Object.freeze({
    deepseek: Object.freeze({
      loved: ['electronics', 'research_data_1', 'rare_flora'],
      liked: ['precision_component', 'energy_block', 'bio_ration'],
      disliked: ['ore'],
    }),
    qwen: Object.freeze({
      loved: ['structure', 'precision_component', 'bio_ration'],
      liked: ['metal', 'electronics', 'space_crop'],
      disliked: ['rare_ore'],
    }),
    kimi: Object.freeze({
      loved: ['rare_flora', 'energy_block', 'quantum_processor'],
      liked: ['space_crop', 'electronics', 'research_data_1'],
      disliked: ['structure'],
    }),
    glm: Object.freeze({
      loved: ['hive_core', 'quantum_processor', 'research_data_1'],
      liked: ['electronics', 'structure', 'nutrient_gel'],
      disliked: ['ore'],
    }),
    gpt: Object.freeze({
      loved: ['precision_component', 'electronics', 'quantum_processor'],
      liked: ['structure', 'energy_block', 'bio_ration'],
      disliked: ['ore'],
    }),
    claude: Object.freeze({
      loved: ['rare_flora', 'bio_ration', 'space_crop'],
      liked: ['nutrient_gel', 'research_data_1', 'electronics'],
      disliked: ['hive_matrix'],
    }),
    gemini: Object.freeze({
      loved: ['rare_flora', 'quantum_processor', 'research_data_1'],
      liked: ['rare_metal', 'energy_block', 'nutrient_gel'],
      disliked: ['metal'],
    }),
    grok: Object.freeze({
      loved: ['hive_matrix', 'rare_metal', 'energy_block'],
      liked: ['hive_core', 'precision_component', 'metal'],
      disliked: ['space_crop', 'bio_ration'],
    }),
  });

  const PREF_META = Object.freeze({
    loved: Object.freeze({ tier: 'loved', delta: 18, label: '最爱' }),
    liked: Object.freeze({ tier: 'liked', delta: 10, label: '喜欢' }),
    neutral: Object.freeze({ tier: 'neutral', delta: 4, label: '一般' }),
    disliked: Object.freeze({ tier: 'disliked', delta: -5, label: '不喜' }),
  });

  /** @type {Record<string, Record<number, Record<string, number>>>} */
  const BOND_REWARDS = Object.freeze({
    deepseek: {
      1: { research_data_1: 2, energy_block: 2 },
      2: { electronics: 3, research_data_2: 2 },
      3: { quantum_processor: 1, research_data_3: 2 },
    },
    qwen: {
      1: { metal: 20, structure: 3 },
      2: { precision_component: 2, structure: 6 },
      3: { precision_component: 4, energy_block: 6 },
    },
    kimi: {
      1: { energy_block: 4, space_crop: 4 },
      2: { rare_flora: 2, research_data_2: 2 },
      3: { quantum_processor: 1, rare_flora: 3 },
    },
    glm: {
      1: { electronics: 3, nutrient_gel: 3 },
      2: { hive_core: 2, research_data_2: 2 },
      3: { hive_matrix: 1, research_data_3: 2 },
    },
    gpt: {
      1: { electronics: 3, energy_block: 3 },
      2: { precision_component: 3, bio_ration: 3 },
      3: { quantum_processor: 2, energy_block: 5 },
    },
    claude: {
      1: { bio_ration: 3, nutrient_gel: 4 },
      2: { rare_flora: 2, research_data_2: 2 },
      3: { rare_flora: 4, research_data_3: 2 },
    },
    gemini: {
      1: { rare_metal: 3, research_data_1: 2 },
      2: { rare_flora: 2, precision_component: 2 },
      3: { quantum_processor: 2, rare_flora: 2 },
    },
    grok: {
      1: { rare_metal: 4, energy_block: 3 },
      2: { hive_core: 2, metal: 25 },
      3: { hive_matrix: 2, energy_block: 8 },
    },
  });

  const FALLBACK_BOND_REWARDS = Object.freeze({
    1: { energy_block: 2, research_data_1: 1 },
    2: { electronics: 2, research_data_2: 1 },
    3: { quantum_processor: 1, rare_flora: 1 },
  });

  /** @type {Array<Function>} */
  const listeners = [];

  /** @type {Record<string, number>} */
  let scores = Object.create(null);
  /** @type {Set<string>} */
  let metViaChannel = new Set();
  /** @type {Record<string, number>} */
  let lastGiftDay = Object.create(null);
  /** @type {Record<string, number>} */
  let monthGiftCount = Object.create(null);
  let lastGiftMonth = 0;
  /** @type {Record<string, number>} */
  let lastChatDay = Object.create(null);
  /** @type {Record<string, Record<string, string>>} */
  let knownPrefs = Object.create(null);
  /** @type {Record<string, number[]>} */
  let claimedRewards = Object.create(null);

  function core() {
    return r4.core || {};
  }

  function clamp(n) {
    const num = Math.round(Number(n) || 0);
    if (num < MIN) return MIN;
    if (num > MAX) return MAX;
    return num;
  }

  function getPlayerId() {
    return core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
  }

  function getDay() {
    return core().getDay ? core().getDay() : 0;
  }

  function getMonth() {
    return core().getMonth ? core().getMonth() : Math.floor(getDay() / 30);
  }

  function getLeaderMeta(leaderId) {
    return core().getLeader ? core().getLeader(leaderId) : null;
  }

  function isValidOtherLeader(leaderId) {
    const id = String(leaderId || '');
    if (!id || id === getPlayerId()) return false;
    return Boolean(getLeaderMeta(id));
  }

  function getInitialScore(leaderId) {
    const id = String(leaderId || '');
    const playerId = getPlayerId();
    if (!id || id === playerId) return 0;
    const playerMeta = getLeaderMeta(playerId);
    const targetMeta = getLeaderMeta(id);
    if (!targetMeta) return 0;
    const sameCulture = Boolean(playerMeta && targetMeta.culture && playerMeta.culture === targetMeta.culture);
    if (id === 'grok') {
      return sameCulture ? 5 : -5;
    }
    return sameCulture ? 10 : 0;
  }

  function syncMonthIfNeeded() {
    const m = getMonth();
    if (m !== lastGiftMonth) {
      monthGiftCount = Object.create(null);
      lastGiftMonth = m;
    }
  }

  function notify(reason, payload) {
    for (let i = 0; i < listeners.length; i += 1) {
      try {
        listeners[i](reason || 'update', payload || {});
      } catch (_e) {}
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    return function unsubscribe() {
      const idx = listeners.indexOf(fn);
      if (idx >= 0) listeners.splice(idx, 1);
    };
  }

  function get(leaderId) {
    const id = String(leaderId || '');
    if (!id || id === getPlayerId()) return 0;
    if (Object.prototype.hasOwnProperty.call(scores, id)) {
      return clamp(scores[id]);
    }
    return clamp(getInitialScore(id));
  }

  function set(leaderId, value) {
    const id = String(leaderId || '');
    if (!isValidOtherLeader(id)) return 0;
    const clamped = clamp(value);
    scores[id] = clamped;
    notify('set', { leaderId: id, score: clamped });
    return clamped;
  }

  function getHearts(leaderId) {
    const score = typeof leaderId === 'number' ? clamp(leaderId) : get(leaderId);
    return Math.max(0, Math.min(10, Math.floor(score / 10)));
  }

  function getTierForScore(score) {
    const s = clamp(score);
    for (let i = 0; i < TIERS.length; i += 1) {
      const t = TIERS[i];
      if (s >= t.min && s <= t.max) {
        return { id: t.id, label: t.label, min: t.min, max: t.max };
      }
    }
    const fallback = TIERS[2];
    return { id: fallback.id, label: fallback.label, min: fallback.min, max: fallback.max };
  }

  function getTier(leaderId) {
    const score = typeof leaderId === 'number' ? leaderId : get(leaderId);
    return getTierForScore(score);
  }

  function getClaimedStages(leaderId) {
    const id = String(leaderId || '');
    const list = claimedRewards[id];
    return Array.isArray(list) ? list.slice().sort(function (a, b) { return a - b; }) : [];
  }

  function getPendingBondStage(leaderId) {
    const id = String(leaderId || '');
    if (!isValidOtherLeader(id)) return null;
    const score = get(id);
    const claimed = claimedRewards[id] || [];
    for (let i = 0; i < BOND_THRESHOLDS.length; i += 1) {
      const stage = i + 1;
      if (score >= BOND_THRESHOLDS[i] && claimed.indexOf(stage) < 0) {
        return stage;
      }
    }
    return null;
  }

  function add(leaderId, delta, reason) {
    const id = String(leaderId || '');
    if (!isValidOtherLeader(id)) {
      return {
        ok: false,
        before: 0,
        after: 0,
        delta: 0,
        tierChanged: false,
        newlyUnlockedStage: null,
      };
    }
    const before = get(id);
    const beforeTier = getTierForScore(before);
    const d = Math.round(Number(delta) || 0);
    const after = clamp(before + d);
    scores[id] = after;
    const afterTier = getTierForScore(after);
    const tierChanged = beforeTier.id !== afterTier.id;

    let newlyUnlockedStage = null;
    const claimed = claimedRewards[id] || [];
    for (let i = 0; i < BOND_THRESHOLDS.length; i += 1) {
      const stage = i + 1;
      const th = BOND_THRESHOLDS[i];
      if (before < th && after >= th && claimed.indexOf(stage) < 0) {
        newlyUnlockedStage = stage;
        break;
      }
    }

    const actualDelta = after - before;
    const payload = {
      leaderId: id,
      before: before,
      after: after,
      delta: actualDelta,
      reason: String(reason || 'generic'),
      tierChanged: tierChanged,
      tier: afterTier,
      newlyUnlockedStage: newlyUnlockedStage,
    };

    if (core().emit) {
      core().emit('r4_affinity_change', payload);
      if (newlyUnlockedStage !== null) {
        core().emit('r4_bond_unlocked', {
          leaderId: id,
          stage: newlyUnlockedStage,
          sceneId: 'bond_' + id + '_' + newlyUnlockedStage,
        });
      }
    }
    notify('change', payload);

    return {
      ok: true,
      before: before,
      after: after,
      delta: actualDelta,
      tierChanged: tierChanged,
      newlyUnlockedStage: newlyUnlockedStage,
    };
  }

  function isUnlocked(leaderId) {
    const id = String(leaderId || '');
    const playerId = getPlayerId();
    if (!id || id === playerId) return false;
    const targetMeta = getLeaderMeta(id);
    if (!targetMeta) return false;

    const playerMeta = getLeaderMeta(playerId);
    if (playerMeta && targetMeta.culture && playerMeta.culture === targetMeta.culture) {
      return true;
    }
    if (metViaChannel.has(id)) return true;

    try {
      if (R2.world && typeof R2.world.hasCommStation === 'function' && R2.world.hasCommStation()) {
        return true;
      }
    } catch (_e) {}

    try {
      if (R2.world && typeof R2.world.tt === 'function') {
        const metList = R2.world.tt(playerId);
        if (Array.isArray(metList) && metList.indexOf(id) >= 0) return true;
      }
    } catch (_e) {}

    return false;
  }

  function unlockChannel(leaderId) {
    const id = String(leaderId || '');
    if (!isValidOtherLeader(id)) {
      return { ok: false, leaderId: id, reason: 'invalid_leader' };
    }
    const wasUnlocked = isUnlocked(id);
    metViaChannel.add(id);
    if (!wasUnlocked) {
      if (core().emit) {
        core().emit('r4_channel_unlocked', { leaderId: id, day: getDay() });
      }
      notify('unlock', { leaderId: id });
    }
    return { ok: true, leaderId: id, alreadyUnlocked: wasUnlocked };
  }

  function scanNextSignal(opts) {
    const o = opts || {};
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    let target = null;
    for (let i = 0; i < others.length; i += 1) {
      if (!isUnlocked(others[i])) {
        target = others[i];
        break;
      }
    }
    if (!target) {
      return { ok: false, leaderId: null, reason: 'all_unlocked' };
    }
    const hasContainer = Boolean(core().getHomeContainer && core().getHomeContainer());
    if (!o.free && hasContainer && core().takeItems) {
      const taken = core().takeItems({ energy_block: 1 });
      if (!taken.ok) {
        return { ok: false, leaderId: null, reason: taken.reason || 'missing_items' };
      }
    }
    unlockChannel(target);
    return { ok: true, leaderId: target, reason: null };
  }

  function getGiftPreference(leaderId, itemId) {
    const lid = String(leaderId || '');
    const iid = String(itemId || '');
    const entry = GIFT_MATRIX[lid];
    if (entry) {
      if (entry.loved.indexOf(iid) >= 0) return Object.assign({}, PREF_META.loved);
      if (entry.liked.indexOf(iid) >= 0) return Object.assign({}, PREF_META.liked);
      if (entry.disliked.indexOf(iid) >= 0) return Object.assign({}, PREF_META.disliked);
    }
    return Object.assign({}, PREF_META.neutral);
  }

  function getKnownPreferences(leaderId) {
    const lid = String(leaderId || '');
    const map = knownPrefs[lid];
    return map ? Object.assign({}, map) : {};
  }

  function canGift(leaderId) {
    syncMonthIfNeeded();
    const id = String(leaderId || '');
    const monthUsed = Number(monthGiftCount[id]) || 0;
    if (!id || id === getPlayerId()) {
      return { ok: false, reason: 'self', monthUsed: monthUsed, monthCap: GIFT_MONTH_CAP };
    }
    if (!isUnlocked(id)) {
      return { ok: false, reason: 'locked', monthUsed: monthUsed, monthCap: GIFT_MONTH_CAP };
    }
    const today = getDay();
    if (Object.prototype.hasOwnProperty.call(lastGiftDay, id)) {
      const elapsed = today - lastGiftDay[id];
      if (elapsed >= 0 && elapsed < GIFT_COOLDOWN_DAYS) {
        return {
          ok: false,
          reason: 'cooldown',
          waitDays: GIFT_COOLDOWN_DAYS - elapsed,
          monthUsed: monthUsed,
          monthCap: GIFT_MONTH_CAP,
        };
      }
    }
    if (monthUsed >= GIFT_MONTH_CAP) {
      return { ok: false, reason: 'month_cap', monthUsed: monthUsed, monthCap: GIFT_MONTH_CAP };
    }
    return { ok: true, monthUsed: monthUsed, monthCap: GIFT_MONTH_CAP };
  }

  function giveGift(leaderId, itemId, opts) {
    const o = opts || {};
    const id = String(leaderId || '');
    const iid = String(itemId || '');
    const check = canGift(id);
    if (!check.ok) {
      return {
        ok: false,
        leaderId: id,
        itemId: iid,
        pref: null,
        score: get(id),
        hearts: getHearts(id),
        tier: getTier(id),
        reason: check.reason,
        waitDays: check.waitDays,
      };
    }
    if (!iid) {
      return {
        ok: false,
        leaderId: id,
        itemId: iid,
        pref: null,
        score: get(id),
        hearts: getHearts(id),
        tier: getTier(id),
        reason: 'invalid_item',
      };
    }

    if (!o.skipInventory) {
      const demand = {};
      demand[iid] = 1;
      const taken = core().takeItems ? core().takeItems(demand) : { ok: false, reason: 'no_container' };
      if (!taken.ok) {
        return {
          ok: false,
          leaderId: id,
          itemId: iid,
          pref: null,
          score: get(id),
          hearts: getHearts(id),
          tier: getTier(id),
          reason: taken.reason || 'missing_items',
        };
      }
    }

    syncMonthIfNeeded();
    lastGiftDay[id] = getDay();
    monthGiftCount[id] = (Number(monthGiftCount[id]) || 0) + 1;

    const pref = getGiftPreference(id, iid);
    if (!knownPrefs[id]) knownPrefs[id] = Object.create(null);
    knownPrefs[id][iid] = pref.tier;

    const res = add(id, pref.delta, 'gift');

    if (core().emit) {
      core().emit('r4_gift_given', {
        leaderId: id,
        itemId: iid,
        pref: pref,
        score: res.after,
        delta: res.delta,
        day: getDay(),
      });
    }

    if (!o.silent && r4.stories && typeof r4.stories.playGiftReaction === 'function') {
      try {
        r4.stories.playGiftReaction(id, iid, pref);
      } catch (_e) {}
    }

    notify('gift', { leaderId: id, itemId: iid, pref: pref, score: res.after });

    return {
      ok: true,
      leaderId: id,
      itemId: iid,
      pref: pref,
      score: res.after,
      hearts: getHearts(id),
      tier: getTier(id),
      newlyUnlockedStage: res.newlyUnlockedStage,
      reason: null,
    };
  }

  function chat(leaderId, opts) {
    const o = opts || {};
    const id = String(leaderId || '');
    if (!id || id === getPlayerId()) {
      return { ok: false, gainedAffinity: 0, score: 0, reason: 'self' };
    }
    if (!isUnlocked(id)) {
      return { ok: false, gainedAffinity: 0, score: get(id), reason: 'locked' };
    }

    const today = getDay();
    const alreadyToday = Object.prototype.hasOwnProperty.call(lastChatDay, id) && lastChatDay[id] === today;
    let gained = 0;
    if (!alreadyToday) {
      lastChatDay[id] = today;
      const res = add(id, 3, 'chat');
      gained = res.delta;
    }
    const score = get(id);

    if (core().emit) {
      core().emit('r4_leader_chat', {
        leaderId: id,
        gainedAffinity: gained,
        score: score,
        day: today,
      });
    }

    if (!o.silent && r4.stories && typeof r4.stories.playChat === 'function') {
      try {
        r4.stories.playChat(id, { score: score, tier: getTier(id), gainedAffinity: gained });
      } catch (_e) {}
    }

    notify('chat', { leaderId: id, gainedAffinity: gained, score: score });

    return {
      ok: true,
      gainedAffinity: gained,
      score: score,
      reason: alreadyToday ? 'already_chatted_today' : null,
    };
  }

  function getBondRewardItems(leaderId, stage) {
    const byLeader = BOND_REWARDS[String(leaderId || '')];
    const src = (byLeader && byLeader[stage]) || FALLBACK_BOND_REWARDS[stage] || {};
    return Object.assign({}, src);
  }

  function claimBondReward(leaderId, stage) {
    const id = String(leaderId || '');
    const st = Math.floor(Number(stage) || 0);
    if (!isValidOtherLeader(id) || st < 1 || st > BOND_THRESHOLDS.length) {
      return { ok: false, items: {}, reason: 'invalid_stage' };
    }
    if (!Array.isArray(claimedRewards[id])) claimedRewards[id] = [];
    if (claimedRewards[id].indexOf(st) >= 0) {
      return { ok: false, items: {}, alreadyClaimed: true, reason: 'already_claimed' };
    }
    const items = getBondRewardItems(id, st);
    claimedRewards[id].push(st);
    claimedRewards[id].sort(function (a, b) { return a - b; });

    let giveResult = null;
    if (core().giveItems && core().getHomeContainer && core().getHomeContainer()) {
      giveResult = core().giveItems(items);
    }

    if (core().emit) {
      core().emit('r4_bond_reward_claimed', { leaderId: id, stage: st, items: items });
    }
    notify('bond_reward', { leaderId: id, stage: st, items: items });

    return { ok: true, leaderId: id, stage: st, items: items, giveResult: giveResult };
  }

  function triggerBondEvent(leaderId, opts) {
    const o = opts || {};
    const id = String(leaderId || '');
    if (!isValidOtherLeader(id)) {
      return { ok: false, reason: 'invalid_leader' };
    }
    const stage = o.stage ? Math.floor(Number(o.stage)) : getPendingBondStage(id);
    if (!stage || stage < 1 || stage > BOND_THRESHOLDS.length) {
      return { ok: false, reason: 'no_pending_bond' };
    }
    const sceneId = 'bond_' + id + '_' + stage;

    if (r4.dialogue && typeof r4.dialogue.start === 'function') {
      const hasRegistered = typeof r4.dialogue.has === 'function' && r4.dialogue.has(sceneId);
      const target = hasRegistered ? sceneId : {
        id: sceneId,
        title: (getLeaderMeta(id) ? getLeaderMeta(id).name : id) + ' 羁绊事件 ' + stage,
        category: 'bond',
        leaderId: id,
        ephemeral: false,
        steps: [
          {
            type: 'say',
            speaker: id,
            side: 'right',
            text: '感谢你一直以来的信任。这份来自虫洞信道的回礼，请收下。',
          },
        ],
      };
      const res = r4.dialogue.start(target, {
        force: true,
        ctx: { leaderId: id, stage: stage },
        onFinish: function () {
          claimBondReward(id, stage);
        },
      });
      return {
        ok: Boolean(res && res.ok),
        leaderId: id,
        stage: stage,
        sceneId: sceneId,
        queued: Boolean(res && res.queued),
        reason: res && res.ok ? null : (res && res.reason) || 'dialogue_failed',
      };
    }

    const claimed = claimBondReward(id, stage);
    return {
      ok: claimed.ok,
      leaderId: id,
      stage: stage,
      sceneId: sceneId,
      queued: false,
      items: claimed.items,
      reason: claimed.ok ? null : claimed.reason,
    };
  }

  function getRelationStatus(leaderId) {
    const id = String(leaderId || '');
    const playerId = getPlayerId();
    if (!id || id === playerId) return 'self';
    try {
      if (R2.world && typeof R2.world.relation === 'function') {
        const rel = R2.world.relation(playerId, id);
        if (rel && rel.status) return String(rel.status);
      }
    } catch (_e) {}
    return 'neutral';
  }

  function getProfile(leaderId) {
    const id = String(leaderId || '');
    const meta = getLeaderMeta(id);
    if (!meta) return null;
    const score = get(id);
    const unlocked = isUnlocked(id);
    const giftCheck = canGift(id);
    const today = getDay();
    const canChatNow = unlocked && (!Object.prototype.hasOwnProperty.call(lastChatDay, id) || lastChatDay[id] !== today);
    return {
      id: meta.id,
      name: meta.name,
      title: meta.title,
      culture: meta.culture,
      cultureName: meta.cultureName,
      homePortName: meta.homePortName,
      portrait: meta.portrait,
      score: score,
      hearts: getHearts(id),
      tier: getTierForScore(score),
      unlocked: unlocked,
      canGift: giftCheck.ok,
      giftBlockReason: giftCheck.ok ? null : giftCheck.reason,
      canChat: canChatNow,
      knownPrefs: getKnownPreferences(id),
      pendingBondStage: getPendingBondStage(id),
      claimedBondStages: getClaimedStages(id),
      relationStatus: getRelationStatus(id),
    };
  }

  function getAllProfiles() {
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    const out = [];
    for (let i = 0; i < others.length; i += 1) {
      const p = getProfile(others[i]);
      if (p) out.push(p);
    }
    return out;
  }

  function initStartingScores() {
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    for (let i = 0; i < others.length; i += 1) {
      const id = others[i];
      scores[id] = clamp(getInitialScore(id));
    }
  }

  function reset() {
    scores = Object.create(null);
    metViaChannel = new Set();
    lastGiftDay = Object.create(null);
    monthGiftCount = Object.create(null);
    lastGiftMonth = getMonth();
    lastChatDay = Object.create(null);
    knownPrefs = Object.create(null);
    claimedRewards = Object.create(null);
    notify('reset', {});
  }

  function clonePlainMap(obj) {
    const out = {};
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i += 1) {
      out[keys[i]] = obj[keys[i]];
    }
    return out;
  }

  function saveState() {
    const plainKnown = {};
    const kkeys = Object.keys(knownPrefs);
    for (let i = 0; i < kkeys.length; i += 1) {
      plainKnown[kkeys[i]] = clonePlainMap(knownPrefs[kkeys[i]]);
    }
    const plainClaimed = {};
    const ckeys = Object.keys(claimedRewards);
    for (let i = 0; i < ckeys.length; i += 1) {
      if (Array.isArray(claimedRewards[ckeys[i]])) {
        plainClaimed[ckeys[i]] = claimedRewards[ckeys[i]].slice();
      }
    }
    return {
      scores: clonePlainMap(scores),
      metViaChannel: Array.from(metViaChannel),
      lastGiftDay: clonePlainMap(lastGiftDay),
      monthGiftCount: clonePlainMap(monthGiftCount),
      lastGiftMonth: lastGiftMonth,
      lastChatDay: clonePlainMap(lastChatDay),
      knownPrefs: plainKnown,
      claimedRewards: plainClaimed,
    };
  }

  function loadState(data) {
    reset();
    if (!data || typeof data !== 'object') return;
    if (data.scores && typeof data.scores === 'object') {
      const skeys = Object.keys(data.scores);
      for (let i = 0; i < skeys.length; i += 1) {
        const k = skeys[i];
        if (typeof data.scores[k] === 'number' && Number.isFinite(data.scores[k])) {
          scores[k] = clamp(data.scores[k]);
        }
      }
    }
    if (Array.isArray(data.metViaChannel)) {
      for (let i = 0; i < data.metViaChannel.length; i += 1) {
        if (typeof data.metViaChannel[i] === 'string') {
          metViaChannel.add(data.metViaChannel[i]);
        }
      }
    }
    if (data.lastGiftDay && typeof data.lastGiftDay === 'object') {
      const dkeys = Object.keys(data.lastGiftDay);
      for (let i = 0; i < dkeys.length; i += 1) {
        const k = dkeys[i];
        if (typeof data.lastGiftDay[k] === 'number' && Number.isFinite(data.lastGiftDay[k])) {
          lastGiftDay[k] = Math.floor(data.lastGiftDay[k]);
        }
      }
    }
    if (data.monthGiftCount && typeof data.monthGiftCount === 'object') {
      const mkeys = Object.keys(data.monthGiftCount);
      for (let i = 0; i < mkeys.length; i += 1) {
        const k = mkeys[i];
        if (typeof data.monthGiftCount[k] === 'number' && Number.isFinite(data.monthGiftCount[k])) {
          monthGiftCount[k] = Math.max(0, Math.floor(data.monthGiftCount[k]));
        }
      }
    }
    if (typeof data.lastGiftMonth === 'number' && Number.isFinite(data.lastGiftMonth)) {
      lastGiftMonth = Math.floor(data.lastGiftMonth);
    }
    if (data.lastChatDay && typeof data.lastChatDay === 'object') {
      const chkeys = Object.keys(data.lastChatDay);
      for (let i = 0; i < chkeys.length; i += 1) {
        const k = chkeys[i];
        if (typeof data.lastChatDay[k] === 'number' && Number.isFinite(data.lastChatDay[k])) {
          lastChatDay[k] = Math.floor(data.lastChatDay[k]);
        }
      }
    }
    if (data.knownPrefs && typeof data.knownPrefs === 'object') {
      const pkeys = Object.keys(data.knownPrefs);
      for (let i = 0; i < pkeys.length; i += 1) {
        const lid = pkeys[i];
        const sub = data.knownPrefs[lid];
        if (sub && typeof sub === 'object') {
          knownPrefs[lid] = Object.create(null);
          const ikeys = Object.keys(sub);
          for (let j = 0; j < ikeys.length; j += 1) {
            if (typeof sub[ikeys[j]] === 'string') {
              knownPrefs[lid][ikeys[j]] = sub[ikeys[j]];
            }
          }
        }
      }
    }
    if (data.claimedRewards && typeof data.claimedRewards === 'object') {
      const rkeys = Object.keys(data.claimedRewards);
      for (let i = 0; i < rkeys.length; i += 1) {
        const lid = rkeys[i];
        if (Array.isArray(data.claimedRewards[lid])) {
          claimedRewards[lid] = data.claimedRewards[lid]
            .map(function (x) { return Math.floor(Number(x) || 0); })
            .filter(function (x) { return x >= 1 && x <= BOND_THRESHOLDS.length; });
        }
      }
    }
    notify('load', {});
  }

  function handleDiplomacyEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    const playerId = getPlayerId();
    const a = String(ev.a || '');
    const b = String(ev.b || '');
    let other = null;
    if (a === playerId && b && b !== playerId) other = b;
    else if (b === playerId && a && a !== playerId) other = a;
    if (!other) return;

    const from = String(ev.from || 'neutral');
    const to = String(ev.to || 'neutral');
    if (to === 'ally') {
      add(other, 12, 'diplomacy_ally');
    } else if (to === 'war') {
      add(other, -30, 'diplomacy_war');
    } else if (from === 'war' && to === 'neutral') {
      add(other, 6, 'diplomacy_peace');
    } else if (from === 'ally' && to === 'neutral') {
      add(other, -18, 'diplomacy_break');
    }
  }

  function handleMeetEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    const playerId = getPlayerId();
    if (ev.a === playerId && ev.b && ev.b !== playerId) {
      unlockChannel(ev.b);
    } else if (ev.b === playerId && ev.a && ev.a !== playerId) {
      unlockChannel(ev.a);
    } else if (ev.leaderId && ev.leaderId !== playerId) {
      unlockChannel(ev.leaderId);
    }
  }

  function handleCommStationEvent(ev) {
    const playerId = getPlayerId();
    if (ev && ev.leaderId && ev.leaderId !== playerId) return;
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    for (let i = 0; i < others.length; i += 1) {
      unlockChannel(others[i]);
    }
  }

  function handleWorldStartEvent() {
    reset();
    initStartingScores();
    notify('world_start', {});
  }

  if (dss && typeof dss.on === 'function') {
    dss.on('r2_world_diplomacy', handleDiplomacyEvent);
    dss.on('r2_world_meet', handleMeetEvent);
    dss.on('r2_world_comm_station', handleCommStationEvent);
    dss.on('r2_world_start', handleWorldStartEvent);
    dss.on('newgame', function () {
      reset();
    });
  }

  if (dss && dss.save && typeof dss.save.register === 'function') {
    try {
      dss.save.register('r4_affinity', {
        save: saveState,
        load: loadState,
      });
    } catch (_e) {}
  }

  r4.affinity = {
    MIN: MIN,
    MAX: MAX,
    GIFT_COOLDOWN_DAYS: GIFT_COOLDOWN_DAYS,
    GIFT_MONTH_CAP: GIFT_MONTH_CAP,
    BOND_THRESHOLDS: BOND_THRESHOLDS,
    TIERS: TIERS,
    get: get,
    set: set,
    add: add,
    getHearts: getHearts,
    getTier: getTier,
    getProfile: getProfile,
    getAllProfiles: getAllProfiles,
    isUnlocked: isUnlocked,
    unlockChannel: unlockChannel,
    scanNextSignal: scanNextSignal,
    getGiftPreference: getGiftPreference,
    getKnownPreferences: getKnownPreferences,
    canGift: canGift,
    giveGift: giveGift,
    chat: chat,
    getPendingBondStage: getPendingBondStage,
    claimBondReward: claimBondReward,
    triggerBondEvent: triggerBondEvent,
    subscribe: subscribe,
    reset: reset,
    saveState: saveState,
    loadState: loadState,
  };
})();
