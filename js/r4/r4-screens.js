// @ts-check
// [模块职责] R4 主界面与 HUD 整合模块（r4-screens）：
//   1. 注册一级界面「委托公告」（quests, order: 25）：
//      手绘纸墨公告板，含 4 个标签页：主线章节 / 星际公告板（Help Wanted + 15天特别委托）/ AI 娘委托 / 完成记录
//   2. 注册一级界面「羁绊档案」（bonds, order: 55）：
//      展示其余 7 位 AI 领袖 480x640 立绘卡片、十心好感条、阶段徽章、未读个人剧情入口、
//      礼物偏好图鉴、交谈/送礼/剧情回顾、跨阵营深空频段扫描解锁，以及送礼弹窗（#r4-gift-modal）
//   3. 可折叠母港/星图「任务追踪」HUD（#r4-quest-tracker），右上角停靠并与 #r4-comm-fab 避让协调
//   4. 对 R2「通讯外交（diplomacy）」页的无侵入增强：幂等为每个 .aev 领袖卡注入好感徽章与快捷对话/送礼按钮
// [公开接口]
//   R2.r4.screens.openQuests(tab)         跳转至委托公告页并可选切换标签
//   R2.r4.screens.openBonds()             跳转至羁绊档案页
//   R2.r4.screens.openGiftModal(leaderId) 打开向指定领袖送礼的物品选择弹窗
//   R2.r4.screens.closeGiftModal()        关闭送礼弹窗
//   R2.r4.screens.isGiftModalOpen()       查询送礼弹窗是否打开
//   R2.r4.screens.openReplayModal(id)     打开指定领袖的剧情回顾弹窗
//   R2.r4.screens.closeReplayModal()      关闭剧情回顾弹窗
//   R2.r4.screens.toggleTracker()         展开/折叠任务追踪浮窗
//   R2.r4.screens.setTrackerVisible(on)   开启/关闭任务追踪浮窗显示
//   R2.r4.screens.refreshTracker()        刷新任务追踪浮窗内容与显隐
//   R2.r4.screens.enhanceDiplomacyScreen()对当前外交页执行一次幂等快捷按钮注入
//   R2.r4.screens.refresh()               刷新当前已渲染的 R4 界面与浮窗
//   R2.r4.screens.mount()                 挂载样式、追踪浮窗、监听与 R2.ui 屏幕注册
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const r4 = R2.r4 = R2.r4 || {};
  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  const STYLE_ID = 'r4-screens-style';
  const TRACKER_ID = 'r4-quest-tracker';
  const GIFT_MODAL_ID = 'r4-gift-modal';
  const REPLAY_MODAL_ID = 'r4-replay-modal';

  const PREF_META = Object.freeze({
    loved: { label: '最爱', cls: 'r4-pref-love' },
    love: { label: '最爱', cls: 'r4-pref-love' },
    liked: { label: '喜欢', cls: 'r4-pref-like' },
    like: { label: '喜欢', cls: 'r4-pref-like' },
    neutral: { label: '一般', cls: 'r4-pref-neutral' },
    disliked: { label: '不喜', cls: 'r4-pref-dislike' },
    dislike: { label: '不喜', cls: 'r4-pref-dislike' },
  });

  const REL_LABELS = Object.freeze({
    ally: '同盟',
    neutral: '中立',
    war: '敌对',
  });

  const KIND_LABELS = Object.freeze({
    main: '主线章节',
    daily: '日常求援',
    board: '日常求援',
    help: '日常求援',
    special: '特别委托',
    personal: '个人委托',
  });

  const GIFT_BLOCK_REASONS = Object.freeze({
    cooldown: '送礼冷却中（每 2 天可送礼 1 次）',
    month_cap: '本月送礼次数已达上限（每月最多 6 次）',
    locked: '尚未接通该领袖深空频段',
    self: '不能向自己送礼',
  });

  let screensRegistered = false;
  let mounted = false;
  let uiShowHooked = false;
  let keyHooked = false;
  let dssHooked = false;
  let affSubscribed = false;
  let questsSubscribed = false;

  let activeQuestTab = 'main';
  let trackerEnabled = true;
  let trackerCollapsed = false;

  /** @type {HTMLElement | null} */
  let questsContainer = null;
  /** @type {HTMLElement | null} */
  let bondsContainer = null;
  /** @type {HTMLElement | null} */
  let trackerEl = null;
  /** @type {HTMLElement | null} */
  let giftModalEl = null;
  /** @type {HTMLElement | null} */
  let replayModalEl = null;
  /** @type {string | null} */
  let giftModalLeaderId = null;
  /** @type {string | null} */
  let replayModalLeaderId = null;
  /** @type {any} */
  let diploInterval = null;

  function getDss() {
    return globalThis.dss || null;
  }

  function core() {
    return r4.core || {};
  }

  function aff() {
    return r4.affinity || null;
  }

  function quests() {
    return r4.quests || null;
  }

  function dlg() {
    return r4.dialogue || null;
  }

  function dlgUI() {
    return r4.dialogueUI || null;
  }

  function stories() {
    return r4.stories || null;
  }

  function cal() {
    return r4.calendar || null;
  }

  function enc() {
    return r4.encounters || null;
  }

  function isDomReady() {
    return hasDom && Boolean(document.body);
  }

  function assetUrl(rel) {
    if (typeof R2.asset === 'function') return R2.asset(rel);
    return 'assets/r2/' + String(rel || '').replace(/^\/+/, '');
  }

  function clearEl(el) {
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      if (props.id) node.id = props.id;
      if (props.cls) node.className = props.cls;
      if (props.text !== undefined && props.text !== null) node.textContent = String(props.text);
      if (props.title) node.title = String(props.title);
      if (props.type) node.type = props.type;
      if (props.src) node.src = props.src;
      if (props.alt !== undefined) node.alt = String(props.alt);
      if (props.disabled) node.disabled = true;
      if (props.attrs) {
        const keys = Object.keys(props.attrs);
        for (let i = 0; i < keys.length; i += 1) {
          node.setAttribute(keys[i], String(props.attrs[keys[i]]));
        }
      }
      if (typeof props.onClick === 'function') {
        node.addEventListener('click', props.onClick);
      }
    }
    if (children !== undefined && children !== null) {
      const list = Array.isArray(children) ? children : [children];
      for (let i = 0; i < list.length; i += 1) {
        const c = list[i];
        if (c === undefined || c === null || c === false) continue;
        if (typeof c === 'string' || typeof c === 'number') {
          node.appendChild(document.createTextNode(String(c)));
        } else {
          node.appendChild(c);
        }
      }
    }
    return node;
  }

  function getDay() {
    return typeof core().getDay === 'function' ? core().getDay() : 0;
  }

  function getItemName(itemId) {
    return typeof core().getItemName === 'function' ? core().getItemName(itemId) : String(itemId || '');
  }

  function getItemSprite(itemId) {
    return typeof core().getItemSprite === 'function' ? core().getItemSprite(itemId) : assetUrl('items/' + itemId + '.png');
  }

  function getStock(itemId) {
    return typeof core().getStock === 'function' ? core().getStock(itemId) : 0;
  }

  function getAllStock() {
    return typeof core().getAllStock === 'function' ? core().getAllStock() : {};
  }

  function hasItems(demand) {
    if (typeof core().hasItems === 'function') return core().hasItems(demand);
    const req = demand || {};
    const keys = Object.keys(req);
    for (let i = 0; i < keys.length; i += 1) {
      if (getStock(keys[i]) < (Number(req[keys[i]]) || 0)) return false;
    }
    return true;
  }

  function formatItems(items) {
    if (typeof core().formatItems === 'function') return core().formatItems(items);
    const obj = items || {};
    const keys = Object.keys(obj).filter(function (k) { return Number(obj[k]) > 0; });
    if (keys.length === 0) return '无';
    return keys.map(function (k) { return getItemName(k) + ' ×' + obj[k]; }).join('、');
  }

  function toast(msg, kind) {
    if (typeof core().toast === 'function') core().toast(msg, kind);
  }

  function getLeaderMeta(id) {
    if (typeof core().getLeader === 'function') {
      const m = core().getLeader(id);
      if (m) return m;
    }
    return {
      id: String(id || ''),
      name: String(id || ''),
      title: '',
      culture: '',
      cultureName: '',
      portrait: assetUrl('leaders/' + String(id || '') + '.png'),
    };
  }

  function getPlayerLeaderId() {
    return typeof core().getPlayerLeader === 'function' ? core().getPlayerLeader() : 'deepseek';
  }

  function getOtherLeaderIds() {
    if (typeof core().getOtherLeaders === 'function') return core().getOtherLeaders();
    const pid = getPlayerLeaderId();
    return ['deepseek', 'qwen', 'kimi', 'glm', 'gpt', 'claude', 'gemini', 'grok'].filter(function (id) {
      return id !== pid;
    });
  }

  function getDiplomacyStatus(leaderId) {
    try {
      if (R2.world && typeof R2.world.relation === 'function') {
        const rel = R2.world.relation(getPlayerLeaderId(), leaderId);
        if (rel && rel.status) return String(rel.status);
      }
    } catch (_e) {}
    return 'neutral';
  }

  function computeTierLabel(score) {
    if (score < -25) return '敌视';
    if (score < 0) return '冷淡';
    if (score < 20) return '陌生';
    if (score < 45) return '熟识';
    if (score < 75) return '信赖';
    return '挚友';
  }

  function getAffinityInfo(leaderId) {
    const a = aff();
    const meta = getLeaderMeta(leaderId);
    const playerMeta = getLeaderMeta(getPlayerLeaderId());
    let score = 0;
    let hearts = 0;
    let tier = '陌生';
    let unlocked = Boolean(meta.culture && playerMeta.culture && meta.culture === playerMeta.culture);
    let knownPrefs = {};
    let pendingBondStage = null;
    let canGiftInfo = { ok: true, reason: '' };
    let chattedToday = false;

    if (a) {
      if (typeof a.getProfile === 'function') {
        try {
          const p = a.getProfile(leaderId);
          if (p && typeof p === 'object') {
            if (typeof p.score === 'number') score = p.score;
            if (typeof p.hearts === 'number') hearts = p.hearts;
            if (p.tier) tier = typeof p.tier === 'string' ? p.tier : String(p.tier.label || p.tier.name || computeTierLabel(score));
            if (typeof p.unlocked === 'boolean') unlocked = p.unlocked;
            if (typeof p.channelOpen === 'boolean') unlocked = p.channelOpen;
            if (p.knownPrefs && typeof p.knownPrefs === 'object') knownPrefs = p.knownPrefs;
            if (p.pendingBondStage !== undefined) pendingBondStage = p.pendingBondStage;
            if (typeof p.canGift === 'boolean') {
              canGiftInfo = { ok: p.canGift, reason: p.giftBlockReason || '' };
            } else if (p.canGift && typeof p.canGift === 'object') {
              canGiftInfo = p.canGift;
            }
            if (typeof p.canChat === 'boolean') chattedToday = !p.canChat && unlocked;
            if (typeof p.chattedToday === 'boolean') chattedToday = p.chattedToday;
          }
        } catch (_e) {}
      }
      if (typeof a.get === 'function') {
        score = Number(a.get(leaderId)) || 0;
      }
      if (typeof a.getHearts === 'function') {
        hearts = Number(a.getHearts(leaderId)) || 0;
      } else {
        hearts = score <= 0 ? 0 : Math.min(10, Math.floor(score / 10));
      }
      if (typeof a.getTier === 'function') {
        const t = a.getTier(leaderId);
        tier = typeof t === 'string' ? t : (t && (t.label || t.name) ? String(t.label || t.name) : computeTierLabel(score));
      } else {
        tier = computeTierLabel(score);
      }
      if (typeof a.isUnlocked === 'function') {
        unlocked = Boolean(a.isUnlocked(leaderId));
      } else if (typeof a.isChannelOpen === 'function') {
        unlocked = Boolean(a.isChannelOpen(leaderId));
      }
      if (typeof a.getKnownPreferences === 'function') {
        knownPrefs = a.getKnownPreferences(leaderId) || {};
      } else if (typeof a.getKnownPrefs === 'function') {
        knownPrefs = a.getKnownPrefs(leaderId) || {};
      }
      if (typeof a.getPendingBondStage === 'function') {
        pendingBondStage = a.getPendingBondStage(leaderId);
      } else if (pendingBondStage === null) {
        const d = dlg();
        const thresholds = [20, 45, 75];
        for (let i = 0; i < thresholds.length; i += 1) {
          const sid = 'bond_' + leaderId + '_' + (i + 1);
          if (score >= thresholds[i] && d && typeof d.has === 'function' && d.has(sid) && !d.hasSeen(sid)) {
            pendingBondStage = i + 1;
            break;
          }
        }
      }
      if (typeof a.canGift === 'function') {
        const cg = a.canGift(leaderId);
        if (typeof cg === 'boolean') canGiftInfo = { ok: cg, reason: '' };
        else if (cg && typeof cg === 'object') canGiftInfo = cg;
      }
      if (typeof a.hasChattedToday === 'function') {
        chattedToday = Boolean(a.hasChattedToday(leaderId));
      }
    } else {
      hearts = score <= 0 ? 0 : Math.min(10, Math.floor(score / 10));
      tier = computeTierLabel(score);
    }

    return {
      leaderId: leaderId,
      meta: meta,
      score: score,
      hearts: Math.max(0, Math.min(10, Math.floor(hearts))),
      tier: tier,
      unlocked: unlocked,
      knownPrefs: knownPrefs,
      pendingBondStage: pendingBondStage,
      canGift: canGiftInfo,
      chattedToday: chattedToday,
    };
  }

  function renderHeartBar(hearts, score) {
    const wrap = el('span', { cls: 'r4-hearts' });
    if (score < 0) {
      wrap.appendChild(el('span', { cls: 'r4-badge r4-badge-bad', text: '警戒 ' + score }));
      return wrap;
    }
    let filled = '';
    let empty = '';
    for (let i = 0; i < 10; i += 1) {
      if (i < hearts) filled += '♥';
      else empty += '♡';
    }
    if (filled) wrap.appendChild(el('span', { text: filled }));
    if (empty) wrap.appendChild(el('span', { cls: 'r4-hearts-empty', text: empty }));
    return wrap;
  }

  function formatRewardSummary(source) {
    if (!source || typeof source !== 'object') return '无';
    const parts = [];
    // 支持两种结构：
    //   1) { rewardItems, rewardAffinity, factionAffinity, allAffinity } 或主线 { rewards: { metal: 20 }, sameFactionAffinity, allAffinity }
    //   2) { items: { ... }, affinity, factionAffinity, allAffinity } 或直接 flat item map { metal: 20 }
    let itemMap = null;
    if (source.rewardItems && typeof source.rewardItems === 'object') {
      itemMap = source.rewardItems;
    } else if (source.items && typeof source.items === 'object') {
      itemMap = source.items;
    } else if (source.rewards && typeof source.rewards === 'object') {
      itemMap = source.rewards.items && typeof source.rewards.items === 'object' ? source.rewards.items : source.rewards;
    } else {
      const flat = {};
      const keys = Object.keys(source);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        if (k === 'affinity' || k === 'rewardAffinity' || k === 'factionAffinity' || k === 'sameFactionAffinity' || k === 'allAffinity') continue;
        if (typeof source[k] === 'number' && source[k] > 0) flat[k] = source[k];
      }
      if (Object.keys(flat).length > 0) itemMap = flat;
    }
    if (itemMap && Object.keys(itemMap).length > 0) {
      parts.push(formatItems(itemMap));
    }
    const affVal = Number(source.rewardAffinity || source.affinity || (source.rewards && source.rewards.affinity) || 0);
    if (affVal > 0) parts.push('发布者好感 +' + affVal);
    const facVal = Number(source.factionAffinity || source.sameFactionAffinity || (source.rewards && source.rewards.factionAffinity) || 0);
    if (facVal > 0) parts.push('同阵营好感 +' + facVal);
    const allVal = Number(source.allAffinity || (source.rewards && source.rewards.allAffinity) || 0);
    if (allVal > 0) parts.push('全员好感 +' + allVal);
    return parts.length > 0 ? parts.join(' · ') : '剧情与声望奖励';
  }

  function getQuestRequire(q) {
    if (!q || typeof q !== 'object') return {};
    return q.requireItems || q.require || q.requirements || q.demand || {};
  }

  function isQuestDeliverable(q) {
    if (!q) return false;
    if (typeof q.canDeliver === 'boolean') return q.canDeliver;
    if (typeof q.ready === 'boolean') return q.ready;
    const req = getQuestRequire(q);
    if (Object.keys(req).length > 0) return hasItems(req);
    if (typeof q.progress === 'number' && typeof q.target === 'number') {
      return q.progress >= q.target;
    }
    return false;
  }

  function buildReqChips(req) {
    const obj = req || {};
    const keys = Object.keys(obj);
    if (keys.length === 0) return null;
    const row = el('div', { cls: 'r4-req-row' });
    for (let i = 0; i < keys.length; i += 1) {
      const id = keys[i];
      const need = Number(obj[id]) || 0;
      if (need <= 0) continue;
      const have = getStock(id);
      const ok = have >= need;
      row.appendChild(el('span', {
        cls: 'r4-badge ' + (ok ? 'r4-badge-good' : 'r4-badge-warm'),
        text: getItemName(id) + ' ' + have + ' / ' + need + (ok ? ' ✓' : ''),
      }));
    }
    return row;
  }

  function safeListMainChapters() {
    const q = quests();
    if (!q) return [];
    try {
      if (typeof q.getMainChapters === 'function') return q.getMainChapters() || [];
      if (typeof q.listMainChapters === 'function') return q.listMainChapters() || [];
      if (typeof q.getMainQuests === 'function') return q.getMainQuests() || [];
    } catch (_e) {}
    return [];
  }

  function safeGetActiveQuests() {
    const q = quests();
    if (!q) return [];
    try {
      if (typeof q.getActiveQuests === 'function') return q.getActiveQuests() || [];
      if (typeof q.getActive === 'function') return q.getActive() || [];
      if (typeof q.listActive === 'function') return q.listActive() || [];
    } catch (_e) {}
    return [];
  }

  function safeGetBoardBundle() {
    const q = quests();
    const day = getDay();
    const fallback = {
      daily: [],
      special: [],
      dailyRefreshIn: 3 - (day % 3),
      specialRefreshIn: 15 - (day % 15),
      canAcceptSpecial: true,
    };
    if (!q) return fallback;
    try {
      if (typeof q.getBoardOffers === 'function') {
        const res = q.getBoardOffers();
        if (res && !Array.isArray(res) && typeof res === 'object') {
          const daily = Array.isArray(res.daily) ? res.daily : [];
          const special = Array.isArray(res.special) ? res.special : [];
          const dailyIn = typeof res.nextRefreshDay === 'number' ? Math.max(0, res.nextRefreshDay - day) : fallback.dailyRefreshIn;
          const specialIn = typeof res.nextSpecialRefreshDay === 'number' ? Math.max(0, res.nextSpecialRefreshDay - day) : fallback.specialRefreshIn;
          return {
            daily: daily,
            special: special,
            dailyRefreshIn: dailyIn,
            specialRefreshIn: specialIn,
            canAcceptSpecial: !res.specialAcceptedThisCycle,
          };
        }
        if (Array.isArray(res)) {
          fallback.daily = res;
        }
      }
      if (typeof q.getSpecialOffers === 'function') {
        const sp = q.getSpecialOffers();
        if (Array.isArray(sp)) fallback.special = sp;
      }
      if (typeof q.getBoardRefreshIn === 'function') fallback.dailyRefreshIn = q.getBoardRefreshIn();
      if (typeof q.getSpecialRefreshIn === 'function') fallback.specialRefreshIn = q.getSpecialRefreshIn();
      if (typeof q.canAcceptSpecial === 'function') fallback.canAcceptSpecial = Boolean(q.canAcceptSpecial());
    } catch (_e) {}
    return fallback;
  }

  function safeGetPersonalOffers() {
    const q = quests();
    if (!q) return [];
    try {
      if (typeof q.getPersonalOffers === 'function') return q.getPersonalOffers() || [];
      if (typeof q.getPersonalQuests === 'function') return q.getPersonalQuests() || [];
    } catch (_e) {}
    return [];
  }

  function safeGetCompletedQuests() {
    const q = quests();
    if (!q) return [];
    try {
      if (typeof q.getCompleted === 'function') return q.getCompleted() || [];
      if (typeof q.listCompleted === 'function') return q.listCompleted() || [];
    } catch (_e) {}
    return [];
  }

  function safeGetPinnedId() {
    const q = quests();
    if (!q) return null;
    try {
      if (typeof q.getPinnedId === 'function') return q.getPinnedId();
      if (typeof q.getPinned === 'function') {
        const p = q.getPinned();
        return typeof p === 'string' ? p : (p && p.id ? p.id : null);
      }
    } catch (_e) {}
    return null;
  }

  function doPinQuest(id) {
    const q = quests();
    if (!q) return;
    if (typeof q.pin === 'function') q.pin(id);
    else if (typeof q.setPinned === 'function') q.setPinned(id);
    toast('已置顶追踪该委托', 'info');
    refresh();
  }

  function doAcceptQuest(id) {
    const q = quests();
    if (!q) {
      toast('任务引擎尚未加载', 'warn');
      return;
    }
    const fn = typeof q.acceptOffer === 'function' ? q.acceptOffer : q.accept;
    if (typeof fn !== 'function') {
      toast('任务引擎尚未加载', 'warn');
      return;
    }
    const res = fn.call(q, id);
    if (res && res.ok === false) {
      toast('无法接取委托：' + String(res.reason || '条件不满足'), 'warn');
    } else {
      toast('已接取委托', 'good');
    }
    refresh();
  }

  function doDeliverQuest(id) {
    const q = quests();
    if (!q) return;
    let res = null;
    if (typeof q.deliverQuest === 'function') res = q.deliverQuest(id);
    else if (typeof q.deliver === 'function') res = q.deliver(id);
    else if (typeof q.complete === 'function') res = q.complete(id);
    if (res && res.ok === false) {
      toast('无法交付：' + String(res.reason || '物资或条件不足'), 'warn');
    } else {
      toast('委托已完成，奖励已送达母港核心', 'good');
    }
    refresh();
  }

  function doAbandonQuest(id) {
    const q = quests();
    if (!q) return;
    if (typeof q.abandonQuest === 'function') q.abandonQuest(id);
    else if (typeof q.abandon === 'function') q.abandon(id);
    else return;
    toast('已放弃该委托', 'info');
    refresh();
  }

  function resolveMainSceneId(chapter) {
    const d = dlg();
    const s = stories();
    const candidates = [];
    if (s && typeof s.getMainSceneId === 'function' && chapter && chapter.chapter) {
      candidates.push(s.getMainSceneId(chapter.chapter));
    }
    if (chapter && chapter.chapter) candidates.push('main_ch' + chapter.chapter);
    if (chapter && chapter.storyId) candidates.push(chapter.storyId);
    if (chapter && chapter.sceneId) candidates.push(chapter.sceneId);
    for (let i = 0; i < candidates.length; i += 1) {
      const sid = candidates[i];
      if (!sid) continue;
      if (!d || typeof d.has !== 'function' || d.has(sid)) return sid;
    }
    return candidates[0] || null;
  }

  function doClaimMain(chapter) {
    const q = quests();
    if (!q) return;
    let res = null;
    if (typeof q.claimMainChapter === 'function') res = q.claimMainChapter(chapter.id);
    else if (typeof q.claimMain === 'function') res = q.claimMain(chapter.id);
    else if (typeof q.complete === 'function') res = q.complete(chapter.id);
    if (res && res.ok === false) {
      toast('尚不能领取该章节奖励', 'warn');
    } else {
      toast('已领取章节奖励：' + (chapter.title || chapter.id), 'good');
      const d = dlg();
      const sid = resolveMainSceneId(chapter);
      if (sid && d && typeof d.isPlaying === 'function' && !d.isPlaying() && typeof d.has === 'function' && d.has(sid)) {
        d.start(sid);
      }
    }
    refresh();
  }

  function playReplayScene(sceneId) {
    const d = dlg();
    if (!d || typeof d.start !== 'function') {
      toast('对话引擎尚未就绪', 'warn');
      return;
    }
    const res = d.start(sceneId, { replay: true, force: true });
    if (!res || !res.ok) {
      toast('未找到可回看的剧情脚本', 'warn');
    }
  }

  function triggerLeaderChat(leaderId) {
    const a = aff();
    const d = dlg();
    const s = stories();
    const meta = getLeaderMeta(leaderId);

    if (a && typeof a.chat === 'function') {
      const res = a.chat(leaderId);
      if (res && res.ok === false) {
        toast('暂时无法对话：' + String(res.reason || ''), 'warn');
        return;
      }
      const gained = Number((res && (res.gainedAffinity !== undefined ? res.gainedAffinity : res.delta)) || 0);
      if (gained > 0) {
        toast('与 ' + meta.name + ' 交谈，好感 +' + gained, 'good');
      }
    }

    // 如果好感模块未自动开播对话，尝试由剧情库或默认对话演出
    if (d && typeof d.isPlaying === 'function' && !d.isPlaying()) {
      if (s && typeof s.playChat === 'function') {
        s.playChat(leaderId);
      } else if (s && typeof s.buildChatScene === 'function') {
        const sc = s.buildChatScene(leaderId);
        if (sc) d.start(sc);
      } else {
        d.start({
          id: 'r4_quick_chat_' + leaderId + '_' + getDay(),
          title: '深空频段闲聊 · ' + meta.name,
          category: 'chat',
          leaderId: leaderId,
          ephemeral: true,
          steps: [
            { type: 'say', speaker: leaderId, side: 'right', mood: 'pulse', text: '通讯频道已接通。今天母港的航线和产出还顺利吗？' },
            { type: 'say', speaker: 'player', side: 'left', text: '一切按计划推进，随时保持联络。' },
          ],
        });
      }
    }
    refresh();
  }

  function triggerBondStory(leaderId, stage) {
    const a = aff();
    const s = stories();
    const d = dlg();
    const sceneId = 'bond_' + leaderId + '_' + stage;

    if (a && typeof a.triggerBondEvent === 'function') {
      a.triggerBondEvent(leaderId, { stage: stage });
    } else if (s && typeof s.playBond === 'function') {
      s.playBond(leaderId, stage);
    } else if (d && typeof d.start === 'function' && d.has && d.has(sceneId)) {
      d.start(sceneId, { force: true });
    } else {
      toast('该幕个人剧情尚未载入', 'warn');
      return;
    }
    refresh();
  }

  function triggerScanChannel(targetLeaderId) {
    const a = aff();
    if (!targetLeaderId && a && typeof a.scanNextSignal === 'function') {
      const res = a.scanNextSignal();
      if (res && res.ok === false) {
        toast('扫描失败：' + String(res.reason === 'missing_items' ? '需要 1 个标准能量块' : (res.reason === 'all_unlocked' ? '全部 7 位 AI 领袖均已解锁' : (res.reason || '无待解锁频段'))), 'warn');
      } else if (res && res.leaderId) {
        const meta = getLeaderMeta(res.leaderId);
        toast('成功捕获深空频段：' + meta.name + ' 已加入羁绊档案！', 'good');
        const d = dlg();
        if (d && typeof d.has === 'function' && d.has('meet_' + res.leaderId) && !d.hasSeen('meet_' + res.leaderId)) {
          d.enqueue('meet_' + res.leaderId);
        }
      }
      refresh();
      return;
    }

    if (a && typeof a.scanChannel === 'function') {
      const res = a.scanChannel(targetLeaderId);
      if (res && res.ok === false) {
        toast('扫描失败：' + String(res.reason === 'missing_items' ? '需要 1 个标准能量块' : (res.reason || '无待解锁频段')), 'warn');
      } else if (res && res.leaderId) {
        const meta = getLeaderMeta(res.leaderId);
        toast('成功捕获深空频段：' + meta.name + ' 已加入羁绊档案！', 'good');
      }
      refresh();
      return;
    }

    // 针对指定领袖或兜底逻辑：消耗 1 能量块并解锁频段
    const locked = getOtherLeaderIds().filter(function (id) { return !getAffinityInfo(id).unlocked; });
    const pick = targetLeaderId && locked.indexOf(targetLeaderId) >= 0 ? targetLeaderId : locked[0];
    if (!pick) {
      toast('全部 7 位 AI 领袖频段均已解锁', 'info');
      return;
    }
    const hasContainer = Boolean(core().getHomeContainer && core().getHomeContainer());
    if (hasContainer) {
      if (!hasItems({ energy_block: 1 })) {
        toast('需要 1 个标准能量块才能扫描深空频段', 'warn');
        return;
      }
      if (typeof core().takeItems === 'function') {
        const taken = core().takeItems({ energy_block: 1 });
        if (!taken.ok) {
          toast('扣除标准能量块失败', 'warn');
          return;
        }
      }
    }
    if (a && typeof a.unlockChannel === 'function') {
      a.unlockChannel(pick);
    }
    const meta = getLeaderMeta(pick);
    toast('已捕获深空信号：' + meta.name + ' 接入通讯频道！', 'good');
    const d = dlg();
    if (d && typeof d.has === 'function' && d.has('meet_' + pick) && !d.hasSeen('meet_' + pick)) {
      d.enqueue('meet_' + pick);
    }
    refresh();
  }

  function buildStylesheet() {
    const paperUrl = assetUrl('bg/paper.png');
    return [
      '/* R4 委托公告、羁绊档案、追踪浮窗与送礼弹窗样式 */',
      '.r4-screen-wrap {',
      '  position: absolute; inset: 0; overflow-y: auto; overflow-x: hidden;',
      '  box-sizing: border-box; padding: 18px 24px 96px;',
      '  background: #f5efe2 url("' + paperUrl + '") center / cover no-repeat;',
      '  color: #1a1a1a;',
      '  font-family: "KaiTi", "STKaiti", "Kaiti SC", "Songti SC", "Noto Serif CJK SC", serif;',
      '}',
      '.r4-screen-inner { max-width: 1140px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }',
      '.r4-header {',
      '  display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; flex-wrap: wrap;',
      '  padding: 12px 16px; background: rgba(250, 246, 238, 0.94);',
      '  border: 2px solid #1a1a1a; box-shadow: 4px 4px 0 rgba(0, 0, 0, 0.25); border-radius: 3px;',
      '}',
      '.r4-h1 { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: 3px; line-height: 1.2; }',
      '.r4-sub { margin-top: 4px; font-size: 14px; color: #4a4236; display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }',
      '.r4-header-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
      '.r4-tabs { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
      '.r4-tab {',
      '  appearance: none; cursor: pointer; background: rgba(250, 246, 238, 0.9); color: #1a1a1a;',
      '  border: 2px solid #1a1a1a; box-shadow: 2px 2px 0 rgba(0,0,0,0.22);',
      '  padding: 6px 16px; border-radius: 3px; font-size: 15px; font-weight: 700; font-family: inherit;',
      '}',
      '.r4-tab.is-active { background: #1a1a1a; color: #faf6ee; }',
      '.r4-section {',
      '  background: rgba(250, 246, 238, 0.93); border: 2px solid #1a1a1a;',
      '  box-shadow: 3px 3px 0 rgba(0,0,0,0.22); border-radius: 3px; padding: 14px 16px;',
      '  display: flex; flex-direction: column; gap: 12px;',
      '}',
      '.r4-section-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; border-bottom: 1px solid #c9beaa; padding-bottom: 8px; }',
      '.r4-section-title { margin: 0; font-size: 19px; font-weight: 700; letter-spacing: 1px; }',
      '.r4-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }',
      '.r4-bonds-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 14px; }',
      '.r4-card {',
      '  background: rgba(255, 252, 245, 0.96); border: 2px solid #222; border-radius: 3px;',
      '  box-shadow: 3px 3px 0 rgba(0,0,0,0.18); padding: 12px 14px;',
      '  display: flex; flex-direction: column; gap: 8px;',
      '}',
      '.r4-card-ready { border-color: #215935; background: rgba(242, 250, 244, 0.96); }',
      '.r4-card-locked { background: rgba(235, 229, 218, 0.88); border-style: dashed; }',
      '.r4-card-head { display: flex; align-items: center; gap: 10px; }',
      '.r4-mini-portrait {',
      '  width: 48px; height: 48px; border-radius: 3px; border: 2px solid #1a1a1a;',
      '  object-fit: cover; object-position: top center; flex: 0 0 auto; background: #ede6d8;',
      '}',
      '.r4-card-title { font-size: 17px; font-weight: 700; color: #151515; }',
      '.r4-card-desc { font-size: 14px; line-height: 1.55; color: #363027; }',
      '.r4-obj-list { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; background: rgba(240,234,220,0.65); border-radius: 2px; }',
      '.r4-obj-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }',
      '.r4-obj-row.is-done { color: #1b522c; font-weight: 700; }',
      '.r4-req-row { display: flex; flex-wrap: wrap; gap: 6px; }',
      '.r4-reward-line { font-size: 13px; color: #4d3510; background: #f8eed9; border: 1px solid #cdb484; padding: 4px 8px; border-radius: 2px; }',
      '.r4-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: auto; padding-top: 4px; }',
      '.r4-empty { padding: 20px 14px; text-align: center; color: #5b5244; font-size: 15px; }',
      /* 羁绊档案立绘卡（保持 3:4 完整手绘竖版比例，不裁切面部） */
      '.r4-bond-portrait-box {',
      '  position: relative; width: 100%; height: 224px; overflow: hidden;',
      '  border: 2px solid #1a1a1a; border-radius: 3px; background: #ede6d8;',
      '  display: flex; align-items: center; justify-content: center;',
      '}',
      '.r4-bond-portrait {',
      '  height: 100%; width: auto; max-width: 100%; aspect-ratio: 3 / 4;',
      '  object-fit: contain; object-position: center top; display: block;',
      '}',
      '.r4-bond-portrait.is-locked { filter: brightness(0.22) contrast(1.2) grayscale(1); }',
      '.r4-bond-overlay-badges {',
      '  position: absolute; top: 8px; left: 8px; right: 8px; display: flex; justify-content: space-between; gap: 6px; flex-wrap: wrap;',
      '}',
      '.r4-bond-heart-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }',
      '.r4-bond-event-btn {',
      '  width: 100%; text-align: center; padding: 7px 10px; font-size: 14px; font-weight: 700;',
      '  background: linear-gradient(90deg, #f9e6ba, #f4d38c); color: #3a2103;',
      '  border: 2px solid #7d4c0c; box-shadow: 2px 2px 0 rgba(125, 76, 12, 0.45);',
      '  border-radius: 3px; cursor: pointer; font-family: inherit;',
      '  animation: r4BondGlow 1.9s infinite ease-in-out;',
      '}',
      '@keyframes r4BondGlow {',
      '  0%, 100% { box-shadow: 2px 2px 0 rgba(125, 76, 12, 0.45); }',
      '  50% { box-shadow: 2px 2px 0 rgba(125, 76, 12, 0.7), 0 0 10px rgba(214, 152, 42, 0.55); }',
      '}',
      '.r4-prefs-box { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; min-height: 24px; }',
      '.r4-pref-chip { display: inline-block; padding: 2px 7px; font-size: 12px; font-weight: 700; border-radius: 2px; border: 1px solid #333; }',
      '.r4-pref-love { background: #fbe3d3; border-color: #9c341a; color: #731f0a; }',
      '.r4-pref-like { background: #e3f2e7; border-color: #2c6a3f; color: #194727; }',
      '.r4-pref-neutral { background: #efe9dc; border-color: #7c7262; color: #474035; }',
      '.r4-pref-dislike { background: #f6e0e0; border-color: #8b2626; color: #6e1717; }',
      '.r4-prefs-hint { font-size: 12px; color: #6b6152; font-style: italic; }',
      /* 可折叠任务追踪 HUD（置于母港顶部资源栏与缩放条下方，零遮挡） */
      '#' + TRACKER_ID + ' {',
      '  position: fixed; top: 252px; right: 14px; width: 248px; z-index: 40;',
      '  background: rgba(250, 246, 238, 0.92); color: #1a1a1a;',
      '  border: 2px solid #1a1a1a; box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.4); border-radius: 3px;',
      '  font-family: "KaiTi", "STKaiti", "Kaiti SC", "Songti SC", "Noto Serif CJK SC", serif;',
      '  box-sizing: border-box; overflow: hidden;',
      '}',
      '#' + TRACKER_ID + '[hidden] { display: none !important; }',
      '.r4-tr-head {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 6px;',
      '  padding: 5px 9px; background: rgba(236, 228, 211, 0.94); border-bottom: 1px solid #1a1a1a;',
      '  font-size: 13px; font-weight: 700;',
      '}',
      '.r4-tr-toggle {',
      '  appearance: none; cursor: pointer; background: #faf6ee; color: #1a1a1a;',
      '  border: 1px solid #1a1a1a; width: 22px; height: 22px; line-height: 18px;',
      '  text-align: center; font-weight: 700; font-size: 14px; border-radius: 2px; padding: 0;',
      '}',
      '.r4-tr-body { padding: 7px 9px; display: flex; flex-direction: column; gap: 6px; }',
      '.r4-tr-body[hidden] { display: none !important; }',
      '.r4-tr-item {',
      '  cursor: pointer; padding: 5px 7px; border: 1px solid #b9ae9a; border-radius: 2px;',
      '  background: rgba(255, 255, 255, 0.72); transition: background 0.12s ease;',
      '}',
      '.r4-tr-item:hover { background: #f3e8d2; }',
      '.r4-tr-title { font-size: 13px; font-weight: 700; display: flex; justify-content: space-between; gap: 4px; align-items: center; }',
      '.r4-tr-prog { font-size: 12px; color: #4d4539; margin-top: 2px; }',
      '.r4-tr-ready { color: #19542b; font-weight: 700; }',
      /* 送礼与回顾弹窗 */
      '#' + GIFT_MODAL_ID + ', #' + REPLAY_MODAL_ID + ' {',
      '  position: fixed; inset: 0; z-index: 8600; background: rgba(10, 12, 16, 0.65);',
      '  display: flex; align-items: center; justify-content: center; padding: 20px; box-sizing: border-box;',
      '  font-family: "KaiTi", "STKaiti", "Kaiti SC", "Songti SC", "Noto Serif CJK SC", serif;',
      '}',
      '#' + GIFT_MODAL_ID + '[hidden], #' + REPLAY_MODAL_ID + '[hidden] { display: none !important; }',
      '.r4-modal-card {',
      '  width: min(640px, 100%); max-height: 80vh; display: flex; flex-direction: column;',
      '  background: #faf6ee url("' + paperUrl + '") center / cover no-repeat;',
      '  border: 3px solid #1a1a1a; box-shadow: 6px 6px 0 rgba(0, 0, 0, 0.55);',
      '  border-radius: 4px; overflow: hidden; color: #1a1a1a;',
      '}',
      '.r4-modal-head {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 10px;',
      '  padding: 12px 16px; border-bottom: 2px solid #1a1a1a; background: rgba(242, 234, 219, 0.94);',
      '}',
      '.r4-modal-title { margin: 0; font-size: 19px; font-weight: 700; }',
      '.r4-modal-body { flex: 1 1 auto; overflow-y: auto; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }',
      '.r4-gift-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 10px; }',
      '.r4-gift-item {',
      '  appearance: none; cursor: pointer; text-align: left;',
      '  display: flex; align-items: center; gap: 9px; padding: 8px 10px;',
      '  background: #fffdf8; border: 2px solid #1a1a1a; box-shadow: 2px 2px 0 rgba(0,0,0,0.22);',
      '  border-radius: 3px; font-family: inherit; color: #1a1a1a;',
      '}',
      '.r4-gift-item:hover { background: #f5e9d0; transform: translate(-1px, -1px); }',
      '.r4-gift-icon { width: 34px; height: 34px; object-fit: contain; flex: 0 0 auto; border: 1px solid #c5b9a3; background: #f3ede0; border-radius: 2px; }',
      '.r4-gift-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }',
      '.r4-gift-name { font-size: 14px; font-weight: 700; }',
      '.r4-gift-stock { font-size: 12px; color: #564d40; }',
      /* 外交页无侵入增强 */
      '.r4-diplo-aff-badge {',
      '  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; margin-right: 4px;',
      '  background: #faf3e3; border: 1px solid #6b4613; color: #402705;',
      '  border-radius: 2px; font-size: 13px; font-weight: 700;',
      '}',
      /* 适配新增「委托公告」「羁绊档案」两枚底栏按钮，防止 1280px 视口横向溢出 */
      '#s7h3n .wxyo {',
      '  max-width: calc(100vw - 16px); gap: 4px; bottom: 10px;',
      '  flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none;',
      '}',
      '#s7h3n .wxyo::-webkit-scrollbar { display: none; }',
      '#s7h3n .wxyo .gm26 {',
      '  min-width: 0 !important; border-width: 10px; border-image-width: 10px;',
      '  padding: 2px 7px; font-size: 13px; white-space: nowrap; flex: 0 0 auto;',
      '}',
    ].join('\n');
  }

  function ensureStyle() {
    if (!isDomReady()) return;
    if (typeof core().ensureBaseStyle === 'function') core().ensureBaseStyle();
    if (document.getElementById(STYLE_ID)) return;
    const head = document.head || document.body;
    if (!head || typeof head.appendChild !== 'function') return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = buildStylesheet();
    head.appendChild(style);
  }

  // ==================== 屏幕 1：委托公告 (quests) ====================

  function renderMainTab(host) {
    const chapters = safeListMainChapters();
    const pinnedId = safeGetPinnedId();
    const sec = el('section', { cls: 'r4-section' });
    sec.appendChild(el('div', { cls: 'r4-section-head' }, [
      el('h2', { cls: 'r4-section-title', text: '主线章节日志（共 ' + chapters.length + ' 章）' }),
      el('span', { cls: 'r4-badge', text: '目标自动实时判定' }),
    ]));

    if (chapters.length === 0) {
      sec.appendChild(el('div', { cls: 'r4-empty', text: '主线任务模块尚未载入或暂无章节数据。' }));
      host.appendChild(sec);
      return;
    }

    const grid = el('div', { cls: 'r4-grid' });
    for (let i = 0; i < chapters.length; i += 1) {
      const ch = chapters[i];
      const num = ch.chapter || (i + 1);
      const claimed = Boolean(ch.claimed || ch.completed);
      const ready = Boolean(ch.ready && !claimed);
      const isPinned = pinnedId === ch.id;
      const card = el('article', {
        cls: 'r4-card' + (ready ? ' r4-card-ready' : ''),
        attrs: { 'data-chapter-id': ch.id || ('ch_' + num) },
      });

      const statusBadge = claimed
        ? el('span', { cls: 'r4-badge r4-badge-good', text: '已完成' })
        : (ready
          ? el('span', { cls: 'r4-badge r4-badge-good', text: '可领取奖励!' })
          : el('span', { cls: 'r4-badge r4-badge-warm', text: isPinned ? '置顶追踪中' : '进行中' }));

      card.appendChild(el('div', { cls: 'r4-card-head' }, [
        el('span', { cls: 'r4-badge r4-badge-ink', text: '第 ' + num + ' 章' }),
        el('div', { cls: 'r4-card-title', text: ch.title || ('章节 ' + num) }),
        statusBadge,
      ]));

      if (ch.desc) {
        card.appendChild(el('div', { cls: 'r4-card-desc', text: ch.desc }));
      }

      const objs = Array.isArray(ch.objectives) ? ch.objectives : [];
      if (objs.length > 0) {
        const list = el('div', { cls: 'r4-obj-list' });
        for (let j = 0; j < objs.length; j += 1) {
          const ob = objs[j];
          const done = Boolean(ob.done || (typeof ob.current === 'number' && typeof ob.target === 'number' && ob.current >= ob.target));
          const progText = (typeof ob.current === 'number' && typeof ob.target === 'number')
            ? (ob.current + ' / ' + ob.target + (done ? ' ✓' : ''))
            : (done ? '✓' : '未完成');
          list.appendChild(el('div', { cls: 'r4-obj-row' + (done ? ' is-done' : '') }, [
            el('span', { text: ob.label || ob.text || '目标' }),
            el('span', { text: progText }),
          ]));
        }
        card.appendChild(list);
      }

      card.appendChild(el('div', { cls: 'r4-reward-line', text: '章节奖励：' + formatRewardSummary(ch) }));

      const storySceneId = resolveMainSceneId(ch);
      const actions = el('div', { cls: 'r4-actions' });
      if (claimed) {
        actions.appendChild(el('span', { cls: 'r4-badge r4-badge-good', text: '已完成' }));
        if (storySceneId) {
          actions.appendChild(el('button', {
            type: 'button',
            cls: 'r4-btn',
            text: '回看剧情',
            onClick: function () { playReplayScene(storySceneId); },
          }));
        }
      } else if (ready) {
        actions.appendChild(el('button', {
          type: 'button',
          cls: 'r4-btn r4-btn-primary',
          text: '领取奖励并触发剧情',
          onClick: function () { doClaimMain(ch); },
        }));
      } else {
        actions.appendChild(el('button', {
          type: 'button',
          cls: 'r4-btn',
          text: isPinned ? '已置顶追踪' : '置顶追踪',
          disabled: isPinned,
          onClick: function () { doPinQuest(ch.id); },
        }));
      }
      card.appendChild(actions);
      grid.appendChild(card);
    }

    sec.appendChild(grid);
    host.appendChild(sec);
  }

  function renderOfferCard(offer, kindLabel, acceptLabel, disabledAccept) {
    const leader = getLeaderMeta(offer.leaderId || 'deepseek');
    const card = el('article', { cls: 'r4-card', attrs: { 'data-offer-id': offer.id || '' } });

    card.appendChild(el('div', { cls: 'r4-card-head' }, [
      el('img', { cls: 'r4-mini-portrait', src: leader.portrait, alt: leader.name }),
      el('div', {}, [
        el('div', { cls: 'r4-card-title', text: offer.title || '星际委托' }),
        el('div', { cls: 'r4-sub' }, [
          el('span', { text: '发布者：' + leader.name }),
          el('span', { cls: 'r4-badge', text: kindLabel }),
          offer.durationDays ? el('span', { cls: 'r4-badge r4-badge-warm', text: '限时 ' + offer.durationDays + ' 天' }) : null,
        ]),
      ]),
    ]));

    if (offer.desc || offer.flavor) {
      card.appendChild(el('div', { cls: 'r4-card-desc', text: offer.desc || offer.flavor }));
    }

    const reqChips = buildReqChips(getQuestRequire(offer));
    if (reqChips) card.appendChild(reqChips);

    card.appendChild(el('div', { cls: 'r4-reward-line', text: '报酬：' + formatRewardSummary(offer) }));

    const actions = el('div', { cls: 'r4-actions' });
    actions.appendChild(el('button', {
      type: 'button',
      cls: 'r4-btn r4-btn-primary',
      text: disabledAccept ? '已接取 / 本轮已满' : acceptLabel,
      disabled: Boolean(disabledAccept),
      onClick: function () { doAcceptQuest(offer.id); },
    }));
    card.appendChild(actions);
    return card;
  }

  function renderBoardTab(host) {
    const activeList = safeGetActiveQuests();
    const pinnedId = safeGetPinnedId();
    const day = getDay();
    const bundle = safeGetBoardBundle();

    // 顶部：当前进行中（Active）横幅
    if (activeList.length > 0) {
      const actSec = el('section', { cls: 'r4-section' });
      actSec.appendChild(el('div', { cls: 'r4-section-head' }, [
        el('h2', { cls: 'r4-section-title', text: '当前进行中（' + activeList.length + '）' }),
        el('span', { cls: 'r4-badge r4-badge-ink', text: '一键交付物资或置顶追踪' }),
      ]));
      const grid = el('div', { cls: 'r4-grid' });
      for (let i = 0; i < activeList.length; i += 1) {
        const item = activeList[i];
        const leader = getLeaderMeta(item.leaderId || 'deepseek');
        const ready = isQuestDeliverable(item);
        const isPinned = pinnedId === item.id;
        const leftDays = typeof item.daysLeft === 'number'
          ? item.daysLeft
          : (typeof item.deadlineDay === 'number' ? Math.max(0, item.deadlineDay - day) : null);
        const card = el('article', {
          cls: 'r4-card' + (ready ? ' r4-card-ready' : ''),
          attrs: { 'data-active-quest-id': item.id || '' },
        });
        card.appendChild(el('div', { cls: 'r4-card-head' }, [
          el('img', { cls: 'r4-mini-portrait', src: leader.portrait, alt: leader.name }),
          el('div', {}, [
            el('div', { cls: 'r4-card-title', text: item.title || item.id }),
            el('div', { cls: 'r4-sub' }, [
              el('span', { cls: 'r4-badge', text: KIND_LABELS[item.kind] || '委托' }),
              leftDays !== null ? el('span', { cls: 'r4-badge r4-badge-warm', text: '剩余 ' + leftDays + ' 天' }) : null,
              ready ? el('span', { cls: 'r4-badge r4-badge-good', text: '可交付!' }) : null,
            ]),
          ]),
        ]));
        if (item.desc) card.appendChild(el('div', { cls: 'r4-card-desc', text: item.desc }));
        const reqChips = buildReqChips(getQuestRequire(item));
        if (reqChips) card.appendChild(reqChips);
        card.appendChild(el('div', { cls: 'r4-reward-line', text: '报酬：' + formatRewardSummary(item) }));
        const actions = el('div', { cls: 'r4-actions' });
        actions.appendChild(el('button', {
          type: 'button',
          cls: 'r4-btn r4-btn-primary',
          text: '交付物资',
          disabled: !ready,
          onClick: function () { doDeliverQuest(item.id); },
        }));
        actions.appendChild(el('button', {
          type: 'button',
          cls: 'r4-btn',
          text: isPinned ? '已置顶' : '置顶追踪',
          disabled: isPinned,
          onClick: function () { doPinQuest(item.id); },
        }));
        actions.appendChild(el('button', {
          type: 'button',
          cls: 'r4-btn',
          text: '放弃',
          onClick: function () { doAbandonQuest(item.id); },
        }));
        card.appendChild(actions);
        grid.appendChild(card);
      }
      actSec.appendChild(grid);
      host.appendChild(actSec);
    }

    // Section 1: 日常求援（Help Wanted）
    const boardOffers = bundle.daily;
    const helpSec = el('section', { cls: 'r4-section' });
    helpSec.appendChild(el('div', { cls: 'r4-section-head' }, [
      el('h2', { cls: 'r4-section-title', text: '日常求援（Help Wanted）' }),
      el('span', { cls: 'r4-badge r4-badge-warm', text: '距离下次刷新：' + bundle.dailyRefreshIn + ' 天' }),
    ]));
    if (boardOffers.length === 0) {
      helpSec.appendChild(el('div', { cls: 'r4-empty', text: '本轮公告板求援已全部承接或尚未刷新。' }));
    } else {
      const grid = el('div', { cls: 'r4-grid' });
      for (let i = 0; i < boardOffers.length; i += 1) {
        const offer = boardOffers[i];
        const already = Boolean(offer.accepted) || activeList.some(function (a) { return a.id === offer.id; });
        grid.appendChild(renderOfferCard(offer, '日常求援', '接取委托', already));
      }
      helpSec.appendChild(grid);
    }
    host.appendChild(helpSec);

    // Section 2: 周期特别委托（Special Orders）
    const specialOffers = bundle.special;
    const spSec = el('section', { cls: 'r4-section' });
    spSec.appendChild(el('div', { cls: 'r4-section-head' }, [
      el('h2', { cls: 'r4-section-title', text: '周期特别委托（Special Orders）' }),
      el('div', { cls: 'r4-sub' }, [
        el('span', { cls: 'r4-badge', text: '每 15 天限承接 1 项' }),
        el('span', { cls: 'r4-badge r4-badge-warm', text: '距离下次刷新：' + bundle.specialRefreshIn + ' 天' }),
      ]),
    ]));
    if (specialOffers.length === 0) {
      spSec.appendChild(el('div', { cls: 'r4-empty', text: '当前周期暂无特别协作委托。' }));
    } else {
      const grid = el('div', { cls: 'r4-grid' });
      for (let i = 0; i < specialOffers.length; i += 1) {
        const offer = specialOffers[i];
        const disabled = !bundle.canAcceptSpecial || Boolean(offer.accepted);
        grid.appendChild(renderOfferCard(offer, '特别委托', '承接特别委托', disabled));
      }
      spSec.appendChild(grid);
    }
    host.appendChild(spSec);
  }

  function renderPersonalTab(host) {
    const offers = safeGetPersonalOffers();
    const activePersonal = safeGetActiveQuests().filter(function (a) { return a.kind === 'personal'; });
    const pinnedId = safeGetPinnedId();
    const sec = el('section', { cls: 'r4-section' });
    sec.appendChild(el('div', { cls: 'r4-section-head' }, [
      el('h2', { cls: 'r4-section-title', text: 'AI 娘个人委托' }),
      el('span', { cls: 'r4-badge', text: '好感达到 15 / 35 / 60 自动寄送私信委托' }),
    ]));

    if (offers.length === 0 && activePersonal.length === 0) {
      sec.appendChild(el('div', {
        cls: 'r4-empty',
        text: '目前暂无待处理的 AI 娘个人委托。前往「羁绊档案」送礼或交谈，好感达到 15 / 35 / 60 后将收到她们的专属请求！',
      }));
      host.appendChild(sec);
      return;
    }

    const grid = el('div', { cls: 'r4-grid' });
    for (let i = 0; i < activePersonal.length; i += 1) {
      const item = activePersonal[i];
      const leader = getLeaderMeta(item.leaderId || 'deepseek');
      const ready = isQuestDeliverable(item);
      const isPinned = pinnedId === item.id;
      const card = el('article', { cls: 'r4-card' + (ready ? ' r4-card-ready' : '') });
      card.appendChild(el('div', { cls: 'r4-card-head' }, [
        el('img', { cls: 'r4-mini-portrait', src: leader.portrait, alt: leader.name }),
        el('div', {}, [
          el('div', { cls: 'r4-card-title', text: item.title || (leader.name + '的私信委托') }),
          el('div', { cls: 'r4-sub' }, [
            el('span', { text: leader.name }),
            el('span', { cls: 'r4-badge r4-badge-good', text: ready ? '可交付!' : '进行中' }),
          ]),
        ]),
      ]));
      if (item.desc || item.note) card.appendChild(el('div', { cls: 'r4-card-desc', text: item.desc || item.note }));
      const reqChips = buildReqChips(getQuestRequire(item));
      if (reqChips) card.appendChild(reqChips);
      card.appendChild(el('div', { cls: 'r4-reward-line', text: '专属回礼：' + formatRewardSummary(item) }));
      const actions = el('div', { cls: 'r4-actions' });
      actions.appendChild(el('button', {
        type: 'button',
        cls: 'r4-btn r4-btn-primary',
        text: '交付物资',
        disabled: !ready,
        onClick: function () { doDeliverQuest(item.id); },
      }));
      actions.appendChild(el('button', {
        type: 'button',
        cls: 'r4-btn',
        text: isPinned ? '已置顶' : '置顶追踪',
        disabled: isPinned,
        onClick: function () { doPinQuest(item.id); },
      }));
      card.appendChild(actions);
      grid.appendChild(card);
    }

    for (let i = 0; i < offers.length; i += 1) {
      const offer = offers[i];
      if (offer.status === 'active') continue;
      const already = activePersonal.some(function (a) { return a.id === offer.id; });
      if (already) continue;
      grid.appendChild(renderOfferCard(offer, '个人委托', '接取个人委托', false));
    }

    sec.appendChild(grid);
    host.appendChild(sec);
  }

  function renderDoneTab(host) {
    const completed = safeGetCompletedQuests();
    const claimedChapters = safeListMainChapters().filter(function (c) { return c.claimed || c.completed; });
    const rows = [];

    for (let i = 0; i < claimedChapters.length; i += 1) {
      const ch = claimedChapters[i];
      rows.push({
        day: ch.completedDay || ch.day || 0,
        kind: 'main',
        title: '第 ' + (ch.chapter || (i + 1)) + ' 章 · ' + (ch.title || ch.id),
        leaderId: null,
        rewardSource: ch,
        sceneId: resolveMainSceneId(ch),
      });
    }
    for (let i = 0; i < completed.length; i += 1) {
      const c = completed[i];
      rows.push({
        day: c.completedDay || c.day || 0,
        kind: c.kind || 'board',
        title: c.title || c.id,
        leaderId: c.leaderId || null,
        rewardSource: c,
        sceneId: c.storyId || c.sceneId || null,
      });
    }
    rows.sort(function (a, b) { return (b.day || 0) - (a.day || 0); });

    const sec = el('section', { cls: 'r4-section' });
    sec.appendChild(el('div', { cls: 'r4-section-head' }, [
      el('h2', { cls: 'r4-section-title', text: '已完成记录（' + rows.length + '）' }),
    ]));

    if (rows.length === 0) {
      sec.appendChild(el('div', { cls: 'r4-empty', text: '尚未完成任何主线章节或委托。' }));
      host.appendChild(sec);
      return;
    }

    const grid = el('div', { cls: 'r4-grid' });
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const leader = r.leaderId ? getLeaderMeta(r.leaderId) : null;
      const card = el('article', { cls: 'r4-card' });
      card.appendChild(el('div', { cls: 'r4-card-head' }, [
        el('span', { cls: 'r4-badge r4-badge-good', text: KIND_LABELS[r.kind] || '已完成' }),
        el('div', { cls: 'r4-card-title', text: r.title }),
      ]));
      card.appendChild(el('div', {
        cls: 'r4-sub',
        text: '完成于第 ' + r.day + ' 天' + (leader ? (' · 发布者：' + leader.name) : ''),
      }));
      if (r.rewardSource) {
        card.appendChild(el('div', { cls: 'r4-reward-line', text: '已领报酬：' + formatRewardSummary(r.rewardSource) }));
      }
      if (r.sceneId) {
        card.appendChild(el('div', { cls: 'r4-actions' }, [
          el('button', {
            type: 'button',
            cls: 'r4-btn',
            text: '回看剧情',
            onClick: function () { playReplayScene(r.sceneId); },
          }),
        ]));
      }
      grid.appendChild(card);
    }
    sec.appendChild(grid);
    host.appendChild(sec);
  }

  function renderCalendarTab(host) {
    const c = cal();
    const e = enc();
    const day = getDay();
    const curDate = c && typeof c.getDate === 'function' ? c.getDate(day) : { year: 2401, month: 1, day: 1, seasonName: '春', label: '2401年 春 1月1日' };
    const activeFest = c && typeof c.getActiveFestival === 'function' ? c.getActiveFestival(day) : null;
    const todayBdays = c && typeof c.getTodayBirthdays === 'function' ? c.getTodayBirthdays(day) : [];
    const upcoming = c && typeof c.getNextEvents === 'function' ? c.getNextEvents(day, 4) : [];

    // 1. 当前日期与节庆/纪念日速览
    const topSec = el('section', { cls: 'r4-section' });
    topSec.appendChild(el('div', { cls: 'r4-section-head' }, [
      el('h2', { cls: 'r4-section-title', text: '星际历法 · ' + (curDate.label || (curDate.year + '年 ' + curDate.seasonName + ' ' + curDate.month + '月' + curDate.day + '日')) }),
      activeFest
        ? el('span', { cls: 'r4-badge r4-badge-good', text: '🎉 正在举行：' + activeFest.name })
        : el('span', { cls: 'r4-badge', text: '30 天/月 · 12 月/年' }),
    ]));

    if (todayBdays.length > 0) {
      const bNames = todayBdays.map(function (b) { return b.name + '（' + b.title + '）'; }).join('、');
      topSec.appendChild(el('div', { cls: 'r4-reward-line', text: '🎂 今日纪念日：' + bNames + ' —— 当天送礼豁免冷却且正向好感 ×2！' }));
    }

    if (upcoming.length > 0) {
      const upRow = el('div', { cls: 'r4-req-row' });
      for (let i = 0; i < upcoming.length; i += 1) {
        const ev = upcoming[i];
        const tag = ev.kind === 'festival' ? '🎪 ' : '🎂 ';
        const when = ev.daysUntil === 0 ? '今日' : (ev.daysUntil + ' 天后');
        upRow.appendChild(el('span', {
          cls: 'r4-badge ' + (ev.daysUntil === 0 ? 'r4-badge-good' : 'r4-badge-warm'),
          text: tag + ev.name + '（' + ev.month + '/' + ev.day + ' · ' + when + '）',
        }));
      }
      topSec.appendChild(upRow);
    }

    if (activeFest && c) {
      const attended = typeof c.hasAttendedFestival === 'function' ? c.hasAttendedFestival(activeFest.id) : false;
      const festBox = el('div', { cls: 'r4-card r4-card-ready' });
      festBox.appendChild(el('div', { cls: 'r4-card-head' }, [
        el('span', { cls: 'r4-badge r4-badge-ink', text: '限时节庆' }),
        el('div', { cls: 'r4-card-title', text: activeFest.name + '（' + activeFest.month + '月' + activeFest.startDay + '–' + activeFest.endDay + '日）' }),
        attended ? el('span', { cls: 'r4-badge r4-badge-good', text: '今年已参加' }) : el('span', { cls: 'r4-badge r4-badge-warm', text: '群像剧场开放' }),
      ]));
      if (activeFest.desc) festBox.appendChild(el('div', { cls: 'r4-card-desc', text: activeFest.desc }));
      festBox.appendChild(el('div', { cls: 'r4-actions' }, [
        el('button', {
          type: 'button',
          cls: 'r4-btn r4-btn-primary',
          text: attended ? '重温节庆群像剧情' : '参加节庆群像剧情（全体好感 +3）',
          onClick: function () {
            const res = c.attendFestival(activeFest.id);
            if (res && res.ok === false) toast('无法参加节庆：' + String(res.reason || ''), 'warn');
            refresh();
          },
        }),
      ]));

      // 节庆限时特惠摊位
      if (Array.isArray(activeFest.stall) && activeFest.stall.length > 0) {
        festBox.appendChild(el('div', { cls: 'r4-sub', text: '节庆限时特惠摊位：' }));
        const stallGrid = el('div', { cls: 'r4-grid' });
        for (let i = 0; i < activeFest.stall.length; i += 1) {
          const tr = activeFest.stall[i];
          const stInfo = typeof c.getStallStock === 'function' ? c.getStallStock(activeFest.id, tr.id) : { remaining: tr.limit || 1, limit: tr.limit || 1 };
          const canPay = hasItems(tr.cost);
          const tCard = el('article', { cls: 'r4-card' });
          tCard.appendChild(el('div', { cls: 'r4-card-title', text: tr.title }));
          tCard.appendChild(el('div', { cls: 'r4-sub', text: '剩余限购：' + stInfo.remaining + ' / ' + stInfo.limit }));
          const reqChips = buildReqChips(tr.cost);
          if (reqChips) tCard.appendChild(reqChips);
          tCard.appendChild(el('div', { cls: 'r4-reward-line', text: '获得：' + formatItems(tr.reward) }));
          tCard.appendChild(el('div', { cls: 'r4-actions' }, [
            el('button', {
              type: 'button',
              cls: 'r4-btn r4-btn-accent',
              text: stInfo.remaining <= 0 ? '已售罄' : '摊位兑换',
              disabled: stInfo.remaining <= 0 || !canPay,
              onClick: function () {
                const res = c.buyFestivalStall(activeFest.id, tr.id);
                if (res && res.ok) toast('节庆摊位兑换成功：' + formatItems(tr.reward), 'good');
                else toast('兑换失败：' + String((res && res.reason) || '物资不足'), 'warn');
                refresh();
              },
            }),
          ]));
          stallGrid.appendChild(tCard);
        }
        festBox.appendChild(stallGrid);
      }

      // 节庆限时特殊委托
      if (activeFest.quest) {
        const fq = activeFest.quest;
        const fqDone = typeof c.isFestivalQuestDone === 'function' ? c.isFestivalQuestDone(activeFest.id) : false;
        const fqCan = !fqDone && hasItems(fq.requireItems);
        const qCard = el('article', { cls: 'r4-card' + (fqCan ? ' r4-card-ready' : '') });
        qCard.appendChild(el('div', { cls: 'r4-card-head' }, [
          el('span', { cls: 'r4-badge r4-badge-warm', text: '节庆委托' }),
          el('div', { cls: 'r4-card-title', text: fq.title }),
          fqDone ? el('span', { cls: 'r4-badge r4-badge-good', text: '本年度已完成' }) : null,
        ]));
        qCard.appendChild(el('div', { cls: 'r4-card-desc', text: fq.desc }));
        const fqChips = buildReqChips(fq.requireItems);
        if (fqChips) qCard.appendChild(fqChips);
        qCard.appendChild(el('div', { cls: 'r4-reward-line', text: '奖励：' + formatItems(fq.rewardItems) + ' · 全体已联络 AI 好感 +' + (fq.rewardAllAffinity || 0) }));
        qCard.appendChild(el('div', { cls: 'r4-actions' }, [
          el('button', {
            type: 'button',
            cls: 'r4-btn r4-btn-primary',
            text: fqDone ? '已完成' : '交付节庆委托',
            disabled: !fqCan,
            onClick: function () {
              const res = c.deliverFestivalQuest(activeFest.id);
              if (res && res.ok) toast('节庆委托完成！全体伙伴好感提升！', 'good');
              else toast('无法交付：' + String((res && res.reason) || '物资不足'), 'warn');
              refresh();
            },
          }),
        ]));
        festBox.appendChild(qCard);
      }
      topSec.appendChild(festBox);
    }
    host.appendChild(topSec);

    // 2. 全年 12 月节庆与 AI 娘纪念日历表
    if (c && typeof c.getYearSchedule === 'function') {
      const sched = c.getYearSchedule() || [];
      const calSec = el('section', { cls: 'r4-section' });
      calSec.appendChild(el('div', { cls: 'r4-section-head' }, [
        el('h2', { cls: 'r4-section-title', text: '全年节庆与 AI 娘纪念日历' }),
        el('span', { cls: 'r4-badge', text: '纪念日送礼好感 ×2' }),
      ]));
      const mGrid = el('div', { cls: 'r4-grid' });
      for (let i = 0; i < sched.length; i += 1) {
        const m = sched[i];
        const isCur = m.month === curDate.month;
        const mCard = el('article', { cls: 'r4-card' + (isCur ? ' r4-card-ready' : '') });
        mCard.appendChild(el('div', { cls: 'r4-card-head' }, [
          el('span', { cls: 'r4-badge ' + (isCur ? 'r4-badge-ink' : ''), text: m.seasonName + ' · ' + m.month + ' 月' }),
          isCur ? el('span', { cls: 'r4-badge r4-badge-good', text: '本月' }) : null,
        ]));
        const evList = el('div', { cls: 'r4-obj-list' });
        const fests = Array.isArray(m.festivals) ? m.festivals : [];
        const bdays = Array.isArray(m.birthdays) ? m.birthdays : [];
        if (fests.length === 0 && bdays.length === 0) {
          evList.appendChild(el('div', { cls: 'r4-obj-row', text: '本月无固定节庆或纪念日' }));
        } else {
          for (let j = 0; j < fests.length; j += 1) {
            const f = fests[j];
            evList.appendChild(el('div', { cls: 'r4-obj-row is-done' }, [
              el('span', { text: '🎪 ' + f.name }),
              el('span', { text: f.startDay + '–' + f.endDay + '日' }),
            ]));
          }
          for (let j = 0; j < bdays.length; j += 1) {
            const b = bdays[j];
            evList.appendChild(el('div', { cls: 'r4-obj-row' }, [
              el('span', { text: '🎂 ' + b.name + ' · ' + b.title }),
              el('span', { text: b.day + '日' }),
            ]));
          }
        }
        mCard.appendChild(evList);
        mGrid.appendChild(mCard);
      }
      calSec.appendChild(mGrid);
      host.appendChild(calSec);
    }

    // 3. 深空探索文字奇遇日志
    if (e) {
      const stats = typeof e.getStats === 'function' ? e.getStats() : { total: 8, discovered: 0, cooldownLeft: 0 };
      const logList = typeof e.getLog === 'function' ? (e.getLog() || []) : [];
      const energyStock = getStock('energy_block');
      const encSec = el('section', { cls: 'r4-section' });
      encSec.appendChild(el('div', { cls: 'r4-section-head' }, [
        el('h2', { cls: 'r4-section-title', text: '深空探索文字奇遇（已发现 ' + stats.discovered + ' / ' + stats.total + '）' }),
        el('div', { cls: 'r4-header-tools' }, [
          el('span', { cls: 'r4-badge', text: stats.cooldownLeft > 0 ? ('探测冷却：' + stats.cooldownLeft + ' 天') : '跃迁/扫描未知星系时自动触发' }),
          el('button', {
            type: 'button',
            cls: 'r4-btn r4-btn-accent',
            text: '深空异常探测（耗 1 能量块）',
            disabled: stats.cooldownLeft > 0 || energyStock < 1,
            onClick: function () {
              const res = e.probeDeepSpace();
              if (res && res.ok === false) {
                toast('探测失败：' + String(res.reason === 'cooldown' ? '探测冷却中' : (res.reason === 'missing_items' ? '需要 1 个标准能量块' : res.reason)), 'warn');
              } else {
                toast('捕获深空异常信号！', 'good');
              }
              refresh();
            },
          }),
        ]),
      ]));

      if (logList.length === 0) {
        encSec.appendChild(el('div', { cls: 'r4-empty', text: '尚未遭遇深空奇遇。派遣舰船在星图跃迁、扫描未知星系，或点击上方按钮主动探测异常信号！' }));
      } else {
        const eGrid = el('div', { cls: 'r4-grid' });
        for (let i = logList.length - 1; i >= 0; i -= 1) {
          const rec = logList[i];
          const card = el('article', { cls: 'r4-card' });
          card.appendChild(el('div', { cls: 'r4-card-head' }, [
            el('span', { cls: 'r4-badge r4-badge-ink', text: '第 ' + (rec.day || 0) + ' 天' }),
            el('div', { cls: 'r4-card-title', text: rec.title || rec.encounterId }),
          ]));
          card.appendChild(el('div', { cls: 'r4-sub', text: '星域：' + (rec.systemName || rec.systemId || '未知深空') }));
          card.appendChild(el('div', { cls: 'r4-actions' }, [
            el('button', {
              type: 'button',
              cls: 'r4-btn',
              text: '重温奇遇',
              onClick: function () { playReplayScene(rec.encounterId); },
            }),
          ]));
          eGrid.appendChild(card);
        }
        encSec.appendChild(eGrid);
      }
      host.appendChild(encSec);
    }
  }

  function renderQuestsScreen(container) {
    if (!container) return;
    ensureStyle();
    questsContainer = container;
    clearEl(container);
    if (R2.ui && typeof R2.ui.o === 'function') {
      try { R2.ui.o(container, 'bg/paper.png'); } catch (_e) {}
    }

    const activeCount = safeGetActiveQuests().length;
    const completedCount = safeGetCompletedQuests().length + safeListMainChapters().filter(function (c) {
      return c.claimed || c.completed;
    }).length;

    const wrap = el('div', { cls: 'r4-screen-wrap', attrs: { 'data-r4-screen': 'quests' } });
    const inner = el('div', { cls: 'r4-screen-inner' });

    const tools = [
      el('button', {
        type: 'button',
        cls: 'r4-btn',
        text: trackerEnabled ? '隐藏追踪窗' : '显示追踪窗',
        onClick: function () {
          setTrackerVisible(!trackerEnabled);
          renderQuestsScreen(container);
        },
      }),
      el('button', {
        type: 'button',
        cls: 'r4-btn',
        text: '刷新',
        onClick: function () { renderQuestsScreen(container); },
      }),
    ];
    if (R2.ui && R2.ui.screens && R2.ui.screens.base) {
      tools.push(el('button', {
        type: 'button',
        cls: 'r4-btn',
        text: '返回母港',
        onClick: function () { R2.ui.show('base'); },
      }));
    }

    inner.appendChild(el('header', { cls: 'r4-header' }, [
      el('div', {}, [
        el('h1', { cls: 'r4-h1', text: '委托公告' }),
        el('div', { cls: 'r4-sub' }, [
          el('span', { cls: 'r4-badge', text: '第 ' + getDay() + ' 天' }),
          el('span', { cls: 'r4-badge r4-badge-warm', text: '进行中 ' + activeCount }),
          el('span', { cls: 'r4-badge r4-badge-good', text: '已完成 ' + completedCount }),
        ]),
      ]),
      el('div', { cls: 'r4-header-tools' }, tools),
    ]));

    const tabDefs = [
      { id: 'main', label: '主线章节' },
      { id: 'board', label: '星际公告板' },
      { id: 'personal', label: 'AI 娘委托' },
      { id: 'calendar', label: '星际历法' },
      { id: 'done', label: '完成记录' },
    ];
    const tabsEl = el('div', { cls: 'r4-tabs', attrs: { role: 'tablist' } });
    for (let i = 0; i < tabDefs.length; i += 1) {
      const td = tabDefs[i];
      tabsEl.appendChild(el('button', {
        type: 'button',
        cls: 'r4-tab' + (activeQuestTab === td.id ? ' is-active' : ''),
        text: td.label,
        attrs: { 'data-tab': td.id, role: 'tab', 'aria-selected': activeQuestTab === td.id ? 'true' : 'false' },
        onClick: function () {
          activeQuestTab = td.id;
          renderQuestsScreen(container);
        },
      }));
    }
    inner.appendChild(tabsEl);

    const body = el('div', { cls: 'r4-tab-body' });
    if (activeQuestTab === 'main') renderMainTab(body);
    else if (activeQuestTab === 'board') renderBoardTab(body);
    else if (activeQuestTab === 'personal') renderPersonalTab(body);
    else if (activeQuestTab === 'calendar') renderCalendarTab(body);
    else renderDoneTab(body);

    inner.appendChild(body);
    wrap.appendChild(inner);
    container.appendChild(wrap);
  }

  // ==================== 屏幕 2：羁绊档案 (bonds) ====================

  function buildPrefsBox(knownPrefs) {
    const box = el('div', { cls: 'r4-prefs-box' });
    const keys = Object.keys(knownPrefs || {});
    if (keys.length === 0) {
      box.appendChild(el('span', { cls: 'r4-prefs-hint', text: '尚未探索偏好，送礼后解锁' }));
      return box;
    }
    for (let i = 0; i < keys.length; i += 1) {
      const itemId = keys[i];
      const tier = String(knownPrefs[itemId] || 'neutral');
      const pm = PREF_META[tier] || PREF_META.neutral;
      box.appendChild(el('span', {
        cls: 'r4-pref-chip ' + pm.cls,
        text: pm.label + '：' + getItemName(itemId),
      }));
    }
    return box;
  }

  function renderBondsScreen(container) {
    if (!container) return;
    ensureStyle();
    bondsContainer = container;
    clearEl(container);
    if (R2.ui && typeof R2.ui.o === 'function') {
      try { R2.ui.o(container, 'bg/paper.png'); } catch (_e) {}
    }

    const playerMeta = getLeaderMeta(getPlayerLeaderId());
    const others = getOtherLeaderIds();
    const profiles = others.map(getAffinityInfo);
    const unlockedCount = profiles.filter(function (p) { return p.unlocked; }).length;
    const hasLocked = unlockedCount < profiles.length;
    const energyStock = getStock('energy_block');

    const wrap = el('div', { cls: 'r4-screen-wrap', attrs: { 'data-r4-screen': 'bonds' } });
    const inner = el('div', { cls: 'r4-screen-inner' });

    const tools = [
      el('button', {
        type: 'button',
        cls: 'r4-btn r4-btn-accent',
        text: '扫描深空频段（消耗 1 能量块）',
        disabled: !hasLocked || energyStock < 1,
        title: !hasLocked ? '全部 AI 领袖频段均已解锁' : ('当前标准能量块库存：' + energyStock),
        onClick: function () { triggerScanChannel(null); },
      }),
    ];
    if (R2.ui && R2.ui.screens && R2.ui.screens.base) {
      tools.push(el('button', {
        type: 'button',
        cls: 'r4-btn',
        text: '返回母港',
        onClick: function () { R2.ui.show('base'); },
      }));
    }

    inner.appendChild(el('header', { cls: 'r4-header' }, [
      el('div', {}, [
        el('h1', { cls: 'r4-h1', text: '羁绊档案' }),
        el('div', { cls: 'r4-sub' }, [
          el('span', { text: '指挥官：' + playerMeta.name + (playerMeta.cultureName ? (' · ' + playerMeta.cultureName) : '') }),
          el('span', { cls: 'r4-badge r4-badge-ink', text: '已联络 ' + unlockedCount + ' / ' + profiles.length }),
          el('span', { cls: 'r4-badge', text: '能量块库存：' + energyStock }),
        ]),
      ]),
      el('div', { cls: 'r4-header-tools' }, tools),
    ]));

    const grid = el('div', { cls: 'r4-bonds-grid' });
    for (let i = 0; i < profiles.length; i += 1) {
      const info = profiles[i];
      const meta = info.meta;
      const lid = info.leaderId;
      const rel = getDiplomacyStatus(lid);

      if (!info.unlocked) {
        const lockedCard = el('article', {
          cls: 'r4-card r4-card-locked',
          attrs: { 'data-leader-id': lid, 'data-locked': '1' },
        });
        const pbox = el('div', { cls: 'r4-bond-portrait-box' }, [
          el('img', { cls: 'r4-bond-portrait is-locked', src: meta.portrait, alt: '未知深空信号' }),
          el('div', { cls: 'r4-bond-overlay-badges' }, [
            el('span', { cls: 'r4-badge r4-badge-ink', text: '加密频段' }),
            meta.cultureName ? el('span', { cls: 'r4-badge', text: meta.cultureName }) : null,
          ]),
        ]);
        lockedCard.appendChild(pbox);
        lockedCard.appendChild(el('div', { cls: 'r4-card-title', text: meta.name + ' · 信号未接通' }));
        lockedCard.appendChild(el('div', {
          cls: 'r4-card-desc',
          text: '来自跨阵营深空的微弱通讯波形。在星图相遇、建成通讯站，或消耗 1 个标准能量块即可主动捕获频段。',
        }));
        lockedCard.appendChild(el('div', { cls: 'r4-actions' }, [
          el('button', {
            type: 'button',
            cls: 'r4-btn r4-btn-accent',
            text: '捕获信号解锁（1 能量块）',
            disabled: energyStock < 1,
            onClick: function () { triggerScanChannel(lid); },
          }),
        ]));
        grid.appendChild(lockedCard);
        continue;
      }

      const card = el('article', {
        cls: 'r4-card',
        attrs: { 'data-leader-id': lid, 'data-locked': '0' },
      });

      const relBadgeCls = rel === 'ally' ? 'r4-badge-good' : (rel === 'war' ? 'r4-badge-bad' : '');
      const pbox = el('div', { cls: 'r4-bond-portrait-box' }, [
        el('img', { cls: 'r4-bond-portrait', src: meta.portrait, alt: meta.name }),
        el('div', { cls: 'r4-bond-overlay-badges' }, [
          meta.cultureName ? el('span', { cls: 'r4-badge', text: meta.cultureName }) : null,
          el('span', { cls: 'r4-badge ' + relBadgeCls, text: '外交：' + (REL_LABELS[rel] || rel) }),
        ]),
      ]);
      card.appendChild(pbox);

      card.appendChild(el('div', { cls: 'r4-card-title', text: meta.name + (meta.title ? (' · ' + meta.title) : '') }));

      const calMod = cal();
      const bdayMeta = calMod && calMod.BIRTHDAYS ? calMod.BIRTHDAYS[lid] : null;
      const isBdayToday = calMod && typeof calMod.isBirthday === 'function' ? calMod.isBirthday(lid) : false;
      if (isBdayToday) {
        card.appendChild(el('div', { cls: 'r4-reward-line', text: '🎂 今日是 ' + meta.name + ' 的纪念日！送礼免冷却且正向好感 ×2' }));
      } else if (bdayMeta) {
        card.appendChild(el('div', { cls: 'r4-sub', text: '纪念日：' + bdayMeta.month + '月' + bdayMeta.day + '日（' + bdayMeta.title + '）' }));
      }

      card.appendChild(el('div', { cls: 'r4-bond-heart-row' }, [
        renderHeartBar(info.hearts, info.score),
        el('div', { cls: 'r4-sub' }, [
          el('span', { cls: 'r4-badge r4-badge-warm', text: info.tier }),
          el('span', { cls: 'r4-badge', text: info.score + ' / 100' }),
        ]),
      ]));

      if (info.pendingBondStage) {
        const stageNum = info.pendingBondStage;
        card.appendChild(el('button', {
          type: 'button',
          cls: 'r4-bond-event-btn',
          text: '★ 触发个人剧情（第 ' + stageNum + ' 幕）',
          onClick: function () { triggerBondStory(lid, stageNum); },
        }));
      }

      card.appendChild(buildPrefsBox(info.knownPrefs));

      const giftAllowed = !info.canGift || info.canGift.ok !== false;
      const giftReasonCode = info.canGift && info.canGift.reason ? String(info.canGift.reason) : '';
      const giftBlockTip = GIFT_BLOCK_REASONS[giftReasonCode] || giftReasonCode || '送礼冷却中';
      const actions = el('div', { cls: 'r4-actions' }, [
        el('button', {
          type: 'button',
          cls: 'r4-btn',
          text: info.chattedToday ? '交谈' : '交谈 (+3)',
          onClick: function () { triggerLeaderChat(lid); },
        }),
        el('button', {
          type: 'button',
          cls: 'r4-btn r4-btn-primary',
          text: '送礼',
          disabled: !giftAllowed,
          title: giftAllowed ? '赠送母港库存物资' : giftBlockTip,
          onClick: function () { openGiftModal(lid); },
        }),
        el('button', {
          type: 'button',
          cls: 'r4-btn',
          text: '剧情回顾',
          onClick: function () { openReplayModal(lid); },
        }),
      ]);
      card.appendChild(actions);
      grid.appendChild(card);
    }

    inner.appendChild(grid);
    wrap.appendChild(inner);
    container.appendChild(wrap);
  }

  // ==================== 送礼弹窗 (#r4-gift-modal) ====================

  function handleGiftSelect(leaderId, itemId) {
    const a = aff();
    const meta = getLeaderMeta(leaderId);
    closeGiftModal();
    if (!a || typeof a.giveGift !== 'function') {
      toast('好感模块尚未就绪，无法送礼', 'warn');
      return;
    }
    const res = a.giveGift(leaderId, itemId);
    if (!res || res.ok === false) {
      toast('送礼失败：' + String((res && res.reason) || '条件不满足'), 'warn');
      refresh();
      return;
    }
    const delta = Number((res.pref && res.pref.delta !== undefined) ? res.pref.delta : (res.delta || 0));
    const deltaStr = (delta >= 0 ? '+' : '') + String(delta);
    const prefLabel = res.pref && res.pref.label ? ('[' + res.pref.label + '] ') : '';
    toast('已向 ' + meta.name + ' 赠送 ' + getItemName(itemId) + '（' + prefLabel + '好感 ' + deltaStr + '）', delta >= 0 ? 'good' : 'warn');

    const d = dlg();
    const s = stories();
    if (d && typeof d.isPlaying === 'function' && !d.isPlaying()) {
      if (s && typeof s.playGiftReaction === 'function') {
        s.playGiftReaction(leaderId, itemId, res.pref || { tier: 'neutral', delta: delta, label: '一般' });
      }
    }
    refresh();
  }

  function openGiftModal(leaderId) {
    if (!leaderId) return false;
    giftModalLeaderId = String(leaderId);
    if (!isDomReady()) return true;
    ensureStyle();

    if (!giftModalEl || !giftModalEl.parentNode) {
      const existing = document.getElementById(GIFT_MODAL_ID);
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      giftModalEl = el('div', {
        id: GIFT_MODAL_ID,
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': '选择赠送礼物' },
        onClick: function (ev) {
          if (ev && ev.target === giftModalEl) closeGiftModal();
        },
      });
      document.body.appendChild(giftModalEl);
    }

    clearEl(giftModalEl);
    const meta = getLeaderMeta(leaderId);
    const info = getAffinityInfo(leaderId);
    const stock = getAllStock();
    const itemIds = Object.keys(stock).filter(function (id) {
      return Number(stock[id]) > 0 && id !== 'db_core';
    });

    const head = el('div', { cls: 'r4-modal-head' }, [
      el('h3', { cls: 'r4-modal-title', text: '向 ' + meta.name + ' 赠送礼物' }),
      el('button', {
        type: 'button',
        cls: 'r4-btn',
        text: '关闭 (Esc)',
        onClick: function () { closeGiftModal(); },
      }),
    ]);

    const body = el('div', { cls: 'r4-modal-body' });
    const calModForGift = cal();
    const isBdayGift = calModForGift && typeof calModForGift.isBirthday === 'function' && calModForGift.isBirthday(leaderId);
    body.appendChild(el('div', {
      cls: 'r4-sub',
      text: '当前好感：' + info.score + '（' + info.tier + '） · 礼物将直接从母港虫洞核心扣除 1 份' + (isBdayGift ? ' · 🎂 今日纪念日正向好感 ×2！' : ''),
    }));

    if (itemIds.length === 0) {
      body.appendChild(el('div', {
        cls: 'r4-empty',
        text: '母港虫洞核心当前没有可赠送的库存物资。先生产工业件或收获太空作物吧！',
      }));
    } else {
      const grid = el('div', { cls: 'r4-gift-grid' });
      for (let i = 0; i < itemIds.length; i += 1) {
        const itemId = itemIds[i];
        const count = Number(stock[itemId]) || 0;
        const knownTier = info.knownPrefs && info.knownPrefs[itemId] ? info.knownPrefs[itemId] : null;
        const pm = knownTier ? (PREF_META[knownTier] || PREF_META.neutral) : null;
        const btn = el('button', {
          type: 'button',
          cls: 'r4-gift-item',
          attrs: { 'data-item-id': itemId },
          onClick: function () { handleGiftSelect(leaderId, itemId); },
        }, [
          el('img', { cls: 'r4-gift-icon', src: getItemSprite(itemId), alt: getItemName(itemId) }),
          el('div', { cls: 'r4-gift-info' }, [
            el('span', { cls: 'r4-gift-name', text: getItemName(itemId) }),
            el('span', { cls: 'r4-gift-stock', text: '库存 ×' + count }),
            pm ? el('span', { cls: 'r4-pref-chip ' + pm.cls, text: '已知：' + pm.label }) : null,
          ]),
        ]);
        grid.appendChild(btn);
      }
      body.appendChild(grid);
    }

    giftModalEl.appendChild(el('div', { cls: 'r4-modal-card' }, [head, body]));
    giftModalEl.hidden = false;
    return true;
  }

  function closeGiftModal() {
    giftModalLeaderId = null;
    if (giftModalEl) giftModalEl.hidden = true;
    return true;
  }

  function isGiftModalOpen() {
    return Boolean(giftModalLeaderId);
  }

  // ==================== 剧情回顾弹窗 (#r4-replay-modal) ====================

  function getReplayableScenesForLeader(leaderId) {
    const d = dlg();
    if (!d) return [];
    const candidates = [
      'meet_' + leaderId,
      'bond_' + leaderId + '_1',
      'bond_' + leaderId + '_2',
      'bond_' + leaderId + '_3',
    ];
    const out = [];
    const added = Object.create(null);
    for (let i = 0; i < candidates.length; i += 1) {
      const sid = candidates[i];
      if (typeof d.has === 'function' && d.has(sid) && typeof d.hasSeen === 'function' && d.hasSeen(sid)) {
        const sc = typeof d.get === 'function' ? d.get(sid) : null;
        out.push({ id: sid, title: (sc && sc.title) || sid, category: (sc && sc.category) || 'bond' });
        added[sid] = true;
      }
    }
    if (typeof d.getHistory === 'function') {
      const hist = d.getHistory() || [];
      for (let i = 0; i < hist.length; i += 1) {
        const h = hist[i];
        if (!h || h.leaderId !== leaderId || added[h.sceneId]) continue;
        if (typeof d.has === 'function' && d.has(h.sceneId)) {
          out.push({ id: h.sceneId, title: h.title || h.sceneId, category: h.category || 'story' });
          added[h.sceneId] = true;
        }
      }
    }
    return out;
  }

  function openReplayModal(leaderId) {
    if (!leaderId) return false;
    replayModalLeaderId = String(leaderId);
    if (!isDomReady()) return true;
    ensureStyle();

    if (!replayModalEl || !replayModalEl.parentNode) {
      const existing = document.getElementById(REPLAY_MODAL_ID);
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      replayModalEl = el('div', {
        id: REPLAY_MODAL_ID,
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': '剧情回顾' },
        onClick: function (ev) {
          if (ev && ev.target === replayModalEl) closeReplayModal();
        },
      });
      document.body.appendChild(replayModalEl);
    }

    clearEl(replayModalEl);
    const meta = getLeaderMeta(leaderId);
    const scenes = getReplayableScenesForLeader(leaderId);

    const head = el('div', { cls: 'r4-modal-head' }, [
      el('h3', { cls: 'r4-modal-title', text: meta.name + ' · 剧情回顾' }),
      el('button', {
        type: 'button',
        cls: 'r4-btn',
        text: '关闭 (Esc)',
        onClick: function () { closeReplayModal(); },
      }),
    ]);

    const body = el('div', { cls: 'r4-modal-body' });
    if (scenes.length === 0) {
      body.appendChild(el('div', {
        cls: 'r4-empty',
        text: '尚未解锁与 ' + meta.name + ' 的可回看剧情。提升好感至 20 / 45 / 75 即可触发 3 幕专属羁绊演出！',
      }));
    } else {
      for (let i = 0; i < scenes.length; i += 1) {
        const sc = scenes[i];
        body.appendChild(el('button', {
          type: 'button',
          cls: 'r4-btn',
          text: '▶ ' + sc.title,
          onClick: function () {
            closeReplayModal();
            playReplayScene(sc.id);
          },
        }));
      }
    }

    replayModalEl.appendChild(el('div', { cls: 'r4-modal-card' }, [head, body]));
    replayModalEl.hidden = false;
    return true;
  }

  function closeReplayModal() {
    replayModalLeaderId = null;
    if (replayModalEl) replayModalEl.hidden = true;
    return true;
  }

  // ==================== 可折叠任务追踪 HUD (#r4-quest-tracker) ====================

  function collectTrackedItems() {
    const q = quests();
    if (q && typeof q.getTrackerSummary === 'function') {
      try {
        const list = q.getTrackerSummary();
        if (Array.isArray(list) && list.length > 0) return list.slice(0, 2);
      } catch (_e) {}
    }
    if (q && typeof q.getTracked === 'function') {
      try {
        const list = q.getTracked(2);
        if (Array.isArray(list) && list.length > 0) return list.slice(0, 2);
      } catch (_e) {}
    }

    const out = [];
    const pinnedId = safeGetPinnedId();
    const active = safeGetActiveQuests();
    const mains = safeListMainChapters().filter(function (c) { return !c.claimed && !c.completed; });

    function pushUnique(item) {
      if (!item || out.length >= 2) return;
      if (out.some(function (x) { return x.id === item.id; })) return;
      out.push(item);
    }

    if (pinnedId) {
      const hitAct = active.find(function (a) { return a.id === pinnedId; });
      if (hitAct) pushUnique(hitAct);
      const hitMain = mains.find(function (m) { return m.id === pinnedId; });
      if (hitMain) pushUnique(hitMain);
    }
    for (let i = 0; i < active.length && out.length < 2; i += 1) {
      pushUnique(active[i]);
    }
    for (let i = 0; i < mains.length && out.length < 2; i += 1) {
      pushUnique(mains[i]);
    }
    return out;
  }

  function formatTrackedProgress(item) {
    if (!item) return '';
    if (typeof item.progressText === 'string' && item.progressText) return item.progressText;
    if (Array.isArray(item.objectives) && item.objectives.length > 0) {
      const doneCount = item.objectives.filter(function (o) { return o.done; }).length;
      return '进度 ' + doneCount + ' / ' + item.objectives.length;
    }
    const req = getQuestRequire(item);
    const keys = Object.keys(req);
    if (keys.length > 0) {
      const k = keys[0];
      return getItemName(k) + ' ' + getStock(k) + ' / ' + req[k];
    }
    return '进行中';
  }

  function refreshTracker() {
    if (!isDomReady()) return;
    ensureStyle();

    if (!trackerEl || !trackerEl.parentNode) {
      const existing = document.getElementById(TRACKER_ID);
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      trackerEl = el('aside', {
        id: TRACKER_ID,
        attrs: { 'aria-label': '任务追踪' },
      });
      document.body.appendChild(trackerEl);
    }

    const curScreen = R2.ui ? R2.ui.current : null;
    const allowedScreen = curScreen === 'base' || curScreen === 'starmap';
    const items = collectTrackedItems();
    const shouldShow = trackerEnabled && allowedScreen && items.length > 0;

    trackerEl.hidden = !shouldShow;
    if (shouldShow) {
      clearEl(trackerEl);
      const toggleBtn = el('button', {
        type: 'button',
        cls: 'r4-tr-toggle',
        text: trackerCollapsed ? '+' : '−',
        title: trackerCollapsed ? '展开任务追踪' : '折叠任务追踪',
        onClick: function () { toggleTracker(); },
      });
      const calModT = cal();
      const tDate = calModT && typeof calModT.getDate === 'function' ? calModT.getDate() : null;
      const tFest = calModT && typeof calModT.getActiveFestival === 'function' ? calModT.getActiveFestival() : null;
      const tBdays = calModT && typeof calModT.getTodayBirthdays === 'function' ? calModT.getTodayBirthdays() : [];
      trackerEl.appendChild(el('div', { cls: 'r4-tr-head' }, [
        el('span', { text: tDate ? ('任务追踪 · ' + tDate.seasonName + ' ' + tDate.month + '/' + tDate.day) : '任务追踪' }),
        toggleBtn,
      ]));

      const body = el('div', { cls: 'r4-tr-body' });
      body.hidden = trackerCollapsed;
      if (tFest) {
        body.appendChild(el('div', {
          cls: 'r4-tr-item',
          onClick: function () { openQuests('calendar'); },
        }, [
          el('div', { cls: 'r4-tr-title' }, [
            el('span', { text: '🎪 ' + tFest.name }),
            el('span', { cls: 'r4-tr-ready', text: '进行中!' }),
          ]),
          el('div', { cls: 'r4-tr-prog', text: '点击前往参与群像与节庆摊位' }),
        ]));
      } else if (tBdays.length > 0) {
        body.appendChild(el('div', {
          cls: 'r4-tr-item',
          onClick: function () { openBonds(); },
        }, [
          el('div', { cls: 'r4-tr-title' }, [
            el('span', { text: '🎂 ' + tBdays[0].name + ' 纪念日' }),
            el('span', { cls: 'r4-tr-ready', text: '送礼×2' }),
          ]),
          el('div', { cls: 'r4-tr-prog', text: '点击前往羁绊档案赠礼祝福' }),
        ]));
      }
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        const ready = isQuestDeliverable(it);
        const tabTarget = (it.kind === 'main' || it.chapter) ? 'main' : (it.kind === 'personal' ? 'personal' : 'board');
        const row = el('div', {
          cls: 'r4-tr-item',
          onClick: function () { openQuests(tabTarget); },
        }, [
          el('div', { cls: 'r4-tr-title' }, [
            el('span', { text: it.title || it.id }),
            ready ? el('span', { cls: 'r4-tr-ready', text: '可交付!' }) : null,
          ]),
          el('div', { cls: 'r4-tr-prog', text: formatTrackedProgress(it) }),
        ]);
        body.appendChild(row);
      }
      trackerEl.appendChild(body);
    }

    if (dlgUI() && typeof dlgUI().refreshCommBadge === 'function') {
      dlgUI().refreshCommBadge();
    }
  }

  function toggleTracker() {
    trackerCollapsed = !trackerCollapsed;
    refreshTracker();
    return trackerCollapsed;
  }

  function setTrackerVisible(visible) {
    trackerEnabled = Boolean(visible);
    refreshTracker();
    return trackerEnabled;
  }

  // ==================== 外交页无侵入增强 ====================

  function enhanceDiplomacyScreen() {
    if (!isDomReady()) return 0;
    if (R2.ui && R2.ui.current !== 'diplomacy') return 0;
    if (typeof document.querySelectorAll !== 'function') return 0;

    ensureStyle();
    const cards = document.querySelectorAll('.aev');
    let enhanced = 0;

    for (let i = 0; i < cards.length; i += 1) {
      const card = cards[i];
      if (!card || typeof card.querySelector !== 'function') continue;
      const img = card.querySelector('img[src*="leaders/"]');
      if (!img) continue;
      const src = String(img.getAttribute ? img.getAttribute('src') : img.src || '');
      const m = /leaders\/([a-z0-9_]+)\.png/i.exec(src);
      if (!m || !m[1]) continue;
      const leaderId = m[1];
      const info = getAffinityInfo(leaderId);
      const badgeText = '♥ ' + info.hearts + '/10 · ' + info.tier + ' (' + info.score + ')';

      const existingBadge = card.querySelector('.r4-diplo-aff-badge');
      if (card.getAttribute('data-r4-enhanced') === '1' && existingBadge) {
        existingBadge.textContent = badgeText;
        enhanced += 1;
        continue;
      }

      const actionsBar = card.querySelector('.jjbj0');
      if (!actionsBar) continue;
      card.setAttribute('data-r4-enhanced', '1');

      actionsBar.appendChild(el('span', {
        cls: 'r4-diplo-aff-badge',
        text: badgeText,
      }));
      actionsBar.appendChild(el('button', {
        type: 'button',
        cls: 'r4-btn',
        text: '发起对话',
        onClick: function () { triggerLeaderChat(leaderId); },
      }));
      actionsBar.appendChild(el('button', {
        type: 'button',
        cls: 'r4-btn r4-btn-accent',
        text: '赠送礼物',
        onClick: function () { openGiftModal(leaderId); },
      }));
      enhanced += 1;
    }

    return enhanced;
  }

  function syncDiplomacyWatcher() {
    if (diploInterval !== null) {
      if (typeof clearInterval === 'function') clearInterval(diploInterval);
      diploInterval = null;
    }
    if (!isDomReady()) return;
    if (R2.ui && R2.ui.current === 'diplomacy') {
      enhanceDiplomacyScreen();
      if (typeof setInterval === 'function') {
        diploInterval = setInterval(function () {
          if (!R2.ui || R2.ui.current !== 'diplomacy') {
            if (typeof clearInterval === 'function') clearInterval(diploInterval);
            diploInterval = null;
            return;
          }
          enhanceDiplomacyScreen();
        }, 450);
      }
    }
  }

  // ==================== 键盘 Esc 兼容与导航/事件挂钩 ====================

  function isEscapeEvent(e) {
    if (!e) return false;
    return e.key === 'Escape' || e.key === 'Esc' || e.code === 'Escape';
  }

  function onKeyDownCapture(e) {
    if (!isEscapeEvent(e)) return;
    // 若对话舞台正在打开，交由 r4-dialogue-ui 处理
    if (dlgUI() && typeof dlgUI().isOpen === 'function' && dlgUI().isOpen()) return;

    if (giftModalLeaderId) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      closeGiftModal();
      return;
    }
    if (replayModalLeaderId) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      closeReplayModal();
    }
  }

  function openQuests(tab) {
    if (tab && (tab === 'main' || tab === 'board' || tab === 'personal' || tab === 'done')) {
      activeQuestTab = tab;
    }
    if (R2.ui && typeof R2.ui.show === 'function') {
      return R2.ui.show('quests');
    }
    return false;
  }

  function openBonds() {
    if (R2.ui && typeof R2.ui.show === 'function') {
      return R2.ui.show('bonds');
    }
    return false;
  }

  function refresh() {
    if (!isDomReady()) return;
    if (R2.ui && R2.ui.current === 'quests' && questsContainer) {
      renderQuestsScreen(questsContainer);
    } else if (R2.ui && R2.ui.current === 'bonds' && bondsContainer) {
      renderBondsScreen(bondsContainer);
    } else if (R2.ui && R2.ui.current === 'diplomacy') {
      enhanceDiplomacyScreen();
    }
    refreshTracker();
  }

  function registerScreens() {
    if (screensRegistered) return true;
    if (!R2.ui || typeof R2.ui.register !== 'function') return false;
    screensRegistered = true;

    R2.ui.register('quests', {
      label: '委托公告',
      order: 25,
      render: function (container) {
        renderQuestsScreen(container);
      },
      leave: function () {
        questsContainer = null;
      },
    });

    R2.ui.register('bonds', {
      label: '羁绊档案',
      order: 55,
      render: function (container) {
        renderBondsScreen(container);
      },
      leave: function () {
        bondsContainer = null;
      },
    });

    return true;
  }

  function hookUiShow() {
    if (uiShowHooked) return;
    if (!R2.ui || typeof R2.ui.show !== 'function') return;
    uiShowHooked = true;
    const origShow = R2.ui.show;
    R2.ui.show = function r4ScreensWrappedShow(id, opts) {
      const res = origShow.call(this, id, opts);
      refreshTracker();
      syncDiplomacyWatcher();
      return res;
    };
  }

  function hookDssEvents() {
    if (dssHooked) return;
    const dss = getDss();
    if (!dss || typeof dss.on !== 'function') return;
    dssHooked = true;
    const events = [
      'day',
      'month',
      'build',
      'buildready',
      'r4_affinity_change',
      'r4_gift_given',
      'r4_leader_chat',
      'r4_bond_reward_claimed',
      'r4_channel_unlocked',
      'r4_quest_update',
      'r4_quest_claimed',
      'r4_quest_accepted',
      'r4_quest_completed',
      'r4_quest_abandoned',
      'r4_quest_expired',
      'r4_board_refreshed',
      'r4_personal_quest_spawned',
      'r4_dialogue_end',
      'r2_world_diplomacy',
      'r2_world_meet',
      'r2_world_comm_station',
      'load',
      'newgame',
    ];
    for (let i = 0; i < events.length; i += 1) {
      try {
        dss.on(events[i], function () {
          refresh();
        });
      } catch (_e) {}
    }
  }

  function hookR4Subscriptions() {
    const a = aff();
    if (!affSubscribed && a && typeof a.subscribe === 'function') {
      affSubscribed = true;
      a.subscribe(function () {
        refresh();
      });
    }
    const q = quests();
    if (!questsSubscribed && q && typeof q.subscribe === 'function') {
      questsSubscribed = true;
      q.subscribe(function () {
        refresh();
      });
    }
  }

  function mount() {
    registerScreens();
    hookUiShow();
    hookDssEvents();
    hookR4Subscriptions();
    if (!isDomReady()) return false;
    if (!mounted) {
      mounted = true;
      ensureStyle();
      if (!keyHooked && typeof window.addEventListener === 'function') {
        keyHooked = true;
        window.addEventListener('keydown', onKeyDownCapture, true);
      }
    }
    refreshTracker();
    syncDiplomacyWatcher();
    return true;
  }

  r4.screens = {
    openQuests: openQuests,
    openBonds: openBonds,
    openGiftModal: openGiftModal,
    closeGiftModal: closeGiftModal,
    isGiftModalOpen: isGiftModalOpen,
    openReplayModal: openReplayModal,
    closeReplayModal: closeReplayModal,
    toggleTracker: toggleTracker,
    setTrackerVisible: setTrackerVisible,
    refreshTracker: refreshTracker,
    enhanceDiplomacyScreen: enhanceDiplomacyScreen,
    refresh: refresh,
    mount: mount,
  };

  registerScreens();
  hookUiShow();
  hookDssEvents();
  hookR4Subscriptions();

  if (hasDom) {
    if (document.body) {
      mount();
    } else if (typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', function () {
        mount();
      });
    }
  }
})();
