// @ts-check
// [模块职责] R4 类 Galgame 对话脚本引擎（r4-dialogue-engine）：
//   参考 Yarn Spinner / Ren'Py 的声明式指令流设计，提供纯逻辑、零 DOM 依赖的剧情状态机：
//   - 场景登记表（register / get / list / has）
//   - 指令类型：say（说话人+左右立绘槽+微动效）、narration（旁白）、choice（分支选项+条件+副作用+跳转）、
//     label / jump（标签跳转）、branch（条件分支）、effect（立即执行副作用）
//   - 副作用分发：affinity / flag / give / take / quest_accept / quest_complete / toast / custom
//   - 剧情变量 flags、已读集合 seen、单幕历史 transcript、回顾记录 history、非打断通讯队列 queue
//   - 通过 dss.save.register('r4_dialogue', ...) 完整接入 R1/R3 存档系统
// [公开接口]
//   R2.r4.dialogue.register(scene) / registerMany(list) / get(id) / list() / has(id)
//   R2.r4.dialogue.start(sceneOrId, opts)          立即开始一段剧情（可传 sceneId 或临时动态 scene 对象）
//   R2.r4.dialogue.enqueue(sceneOrId, opts)        加入通讯队列（若空闲且 opts.autoStart !== false 可直接播）
//   R2.r4.dialogue.playNextQueued()                播放队列中下一段剧情
//   R2.r4.dialogue.getQueue()                      查看当前待播通讯队列副本
//   R2.r4.dialogue.getActive()                     获取当前运行中对话状态快照
//   R2.r4.dialogue.next()                          推进到下一步（处于 choice 时不跳过）
//   R2.r4.dialogue.choose(optionIndex)             选择分支选项并执行其副作用与跳转
//   R2.r4.dialogue.skip()                          快进至下一个选项或本幕结束（保留沿途固定 effect）
//   R2.r4.dialogue.close()                         中止并收尾当前剧情
//   R2.r4.dialogue.isPlaying()                     当前是否正在播放剧情
//   R2.r4.dialogue.hasSeen(sceneId) / markSeen(id) 剧情已读查询与标记
//   R2.r4.dialogue.getFlag(k) / setFlag(k, v)      剧情变量读写
//   R2.r4.dialogue.getHistory()                    获取本局已播放剧情摘要列表
//   R2.r4.dialogue.subscribe(fn)                   订阅状态变更（供 UI 层刷新）
//   R2.r4.dialogue.reset() / saveState() / loadState(data)
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const r4 = R2.r4 = R2.r4 || {};

  /** @type {Record<string, any>} */
  const registry = Object.create(null);
  /** @type {string[]} */
  const order = [];
  /** @type {Array<Function>} */
  const listeners = [];

  /** @type {Set<string>} */
  let seen = new Set();
  /** @type {Record<string, any>} */
  let flags = Object.create(null);
  /** @type {Array<{ sceneId: string, title: string, category: string, leaderId: string | null, day: number }>} */
  let history = [];
  /** @type {Array<{ sceneOrId: any, opts: any, priority: number, seq: number }>} */
  let queue = [];
  let queueSeq = 0;

  /**
   * 当前正在演出的对话运行态。
   * @type {null | {
   *   scene: any,
   *   index: number,
   *   labels: Record<string, number>,
   *   current: any,
   *   stage: { left: any, right: any, center: any },
   *   transcript: Array<{ speaker: string | null, name: string, text: string }>,
   *   ctx: Record<string, any>,
   *   onFinish: Function | null,
   * }}
   */
  let active = null;

  function core() {
    return r4.core || {};
  }

  function notify(reason) {
    const snap = getActive();
    for (let i = 0; i < listeners.length; i += 1) {
      try {
        listeners[i](snap, reason || 'update');
      } catch (_e) {}
    }
    if (core().emit) {
      core().emit('r4_dialogue_update', { reason: reason || 'update', playing: Boolean(active) });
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

  function register(scene) {
    if (!scene || typeof scene !== 'object' || typeof scene.id !== 'string' || !scene.id) {
      throw new TypeError('[R2.r4.dialogue] scene.id 须为非空字符串');
    }
    if (!Array.isArray(scene.steps) || scene.steps.length === 0) {
      throw new TypeError('[R2.r4.dialogue] scene.steps 须为非空数组：' + scene.id);
    }
    const norm = Object.assign({
      title: scene.id,
      category: 'story',
      leaderId: null,
      priority: 50,
      repeatable: false,
    }, scene);
    if (!registry[norm.id]) order.push(norm.id);
    registry[norm.id] = norm;
    return norm;
  }

  function registerMany(list) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i += 1) {
      register(list[i]);
    }
  }

  function get(id) {
    return registry[String(id || '')] || null;
  }

  function has(id) {
    return Boolean(registry[String(id || '')]);
  }

  function list() {
    return order.map(function (id) { return registry[id]; });
  }

  function interpolate(text, ctx) {
    const raw = String(text === undefined || text === null ? '' : text);
    const playerLeader = core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
    const playerMeta = core().getLeader ? core().getLeader(playerLeader) : null;
    const playerName = playerMeta ? playerMeta.name : playerLeader;
    const vars = Object.assign({
      player: playerName,
      playerId: playerLeader,
      day: String(core().getDay ? core().getDay() : 0),
    }, ctx || {});
    return raw.replace(/\{([A-Za-z0-9_]+)\}/g, function (_m, key) {
      if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
        return String(vars[key]);
      }
      if (Object.prototype.hasOwnProperty.call(flags, key) && flags[key] !== undefined && flags[key] !== null) {
        return String(flags[key]);
      }
      return '{' + key + '}';
    });
  }

  function evalCondition(cond, ctx) {
    if (!cond) return true;
    if (typeof cond === 'function') {
      try {
        return Boolean(cond({ flags: flags, ctx: ctx || {}, r4: r4, dss: dss }));
      } catch (_e) {
        return false;
      }
    }
    if (typeof cond !== 'object') return Boolean(cond);
    if (cond.flag !== undefined) {
      const val = flags[cond.flag];
      if (Object.prototype.hasOwnProperty.call(cond, 'equals')) {
        if (val !== cond.equals) return false;
      } else if (!val) {
        return false;
      }
    }
    if (cond.notFlag !== undefined) {
      if (flags[cond.notFlag]) return false;
    }
    if (cond.seen !== undefined && !seen.has(String(cond.seen))) return false;
    if (cond.notSeen !== undefined && seen.has(String(cond.notSeen))) return false;
    if (cond.minAffinity && typeof cond.minAffinity === 'object') {
      const lid = String(cond.minAffinity.leader || '');
      const min = Number(cond.minAffinity.value) || 0;
      const cur = r4.affinity && typeof r4.affinity.get === 'function' ? r4.affinity.get(lid) : 0;
      if (cur < min) return false;
    }
    if (cond.hasItems && typeof cond.hasItems === 'object') {
      if (!core().hasItems || !core().hasItems(cond.hasItems)) return false;
    }
    if (cond.playerIs && core().getPlayerLeader && core().getPlayerLeader() !== cond.playerIs) return false;
    if (cond.playerNot && core().getPlayerLeader && core().getPlayerLeader() === cond.playerNot) return false;
    return true;
  }

  function applySingleEffect(ef, ctx) {
    if (!ef || typeof ef !== 'object') return;
    const t = String(ef.type || '');
    if (t === 'flag') {
      if (ef.key) flags[String(ef.key)] = ef.value === undefined ? true : ef.value;
      return;
    }
    if (t === 'affinity') {
      const lid = String(ef.leader || (ctx && ctx.leaderId) || '');
      const delta = Number(ef.delta) || 0;
      if (lid && delta !== 0 && r4.affinity && typeof r4.affinity.add === 'function') {
        r4.affinity.add(lid, delta, ef.reason || 'dialogue');
      }
      return;
    }
    if (t === 'give') {
      if (ef.items && core().giveItems) {
        const res = core().giveItems(ef.items);
        if (res.ok && core().toast && ef.silent !== true) {
          core().toast('获得物资：' + core().formatItems(ef.items), 'good');
        }
      }
      return;
    }
    if (t === 'take') {
      if (ef.items && core().takeItems) {
        core().takeItems(ef.items);
      }
      return;
    }
    if (t === 'quest_accept') {
      if (ef.questId && r4.quests && typeof r4.quests.accept === 'function') {
        r4.quests.accept(ef.questId);
      }
      return;
    }
    if (t === 'quest_complete') {
      if (ef.questId && r4.quests && typeof r4.quests.complete === 'function') {
        r4.quests.complete(ef.questId);
      }
      return;
    }
    if (t === 'toast') {
      if (core().toast) core().toast(interpolate(ef.text || '', ctx), ef.kind || 'info');
      return;
    }
    if (t === 'unlock_channel') {
      const lid = String(ef.leader || '');
      if (lid && r4.affinity && typeof r4.affinity.unlockChannel === 'function') {
        r4.affinity.unlockChannel(lid);
      }
      return;
    }
    if (t === 'custom' && typeof ef.run === 'function') {
      try {
        ef.run({ flags: flags, ctx: ctx || {}, r4: r4, dss: dss });
      } catch (_e) {}
    }
  }

  function applyEffects(listOrSingle, ctx) {
    if (!listOrSingle) return;
    const arr = Array.isArray(listOrSingle) ? listOrSingle : [listOrSingle];
    for (let i = 0; i < arr.length; i += 1) {
      applySingleEffect(arr[i], ctx);
    }
  }

  function indexLabels(steps) {
    /** @type {Record<string, number>} */
    const map = Object.create(null);
    for (let i = 0; i < steps.length; i += 1) {
      const st = steps[i];
      if (st && st.type === 'label' && typeof st.name === 'string' && st.name) {
        map[st.name] = i;
      }
    }
    return map;
  }

  function resolveSpeakerName(speakerId, explicitName) {
    if (explicitName) return String(explicitName);
    if (!speakerId || speakerId === 'narrator') return '';
    if (speakerId === 'player') {
      const pid = core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
      const pm = core().getLeader ? core().getLeader(pid) : null;
      return pm ? pm.name : '指挥官';
    }
    const meta = core().getLeader ? core().getLeader(speakerId) : null;
    return meta ? meta.name : String(speakerId);
  }

  function resolvePortrait(speakerId) {
    if (!speakerId || speakerId === 'narrator' || speakerId === 'system') return null;
    const realId = speakerId === 'player'
      ? (core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek')
      : String(speakerId);
    const meta = core().getLeader ? core().getLeader(realId) : null;
    if (!meta) return null;
    return {
      id: meta.id,
      name: meta.name,
      title: meta.title,
      portrait: meta.portrait,
    };
  }

  function finishActive(aborted) {
    if (!active) return;
    const doneScene = active.scene;
    const cb = active.onFinish;
    if (doneScene && doneScene.id && doneScene.ephemeral !== true) {
      seen.add(doneScene.id);
      const day = core().getDay ? core().getDay() : 0;
      const alreadyLogged = history.some(function (h) { return h.sceneId === doneScene.id; });
      if (!alreadyLogged) {
        history.push({
          sceneId: doneScene.id,
          title: String(doneScene.title || doneScene.id),
          category: String(doneScene.category || 'story'),
          leaderId: doneScene.leaderId || null,
          day: day,
        });
        if (history.length > 120) history.shift();
      }
    }
    active = null;
    notify(aborted ? 'close' : 'finish');
    if (core().emit) {
      core().emit('r4_dialogue_end', { sceneId: doneScene ? doneScene.id : null, aborted: Boolean(aborted) });
    }
    if (typeof cb === 'function') {
      try {
        cb({ sceneId: doneScene ? doneScene.id : null, aborted: Boolean(aborted) });
      } catch (_e) {}
    }
  }

  function advanceToInteractive(startIndex) {
    if (!active) return;
    const steps = active.scene.steps;
    let idx = startIndex;
    let guard = 0;

    while (idx < steps.length && guard < 256) {
      guard += 1;
      const st = steps[idx];
      if (!st || typeof st !== 'object') {
        idx += 1;
        continue;
      }

      if (st.condition && !evalCondition(st.condition, active.ctx)) {
        idx += 1;
        continue;
      }

      if (st.type === 'label') {
        idx += 1;
        continue;
      }

      if (st.type === 'jump') {
        if (st.goto && active.labels[st.goto] !== undefined) {
          idx = active.labels[st.goto] + 1;
        } else {
          idx = steps.length;
        }
        continue;
      }

      if (st.type === 'branch') {
        const ok = evalCondition(st.when, active.ctx);
        const target = ok ? st.thenGoto : st.elseGoto;
        if (target && active.labels[target] !== undefined) {
          idx = active.labels[target] + 1;
        } else {
          idx += 1;
        }
        continue;
      }

      if (st.type === 'effect') {
        applyEffects(st.effects || st.effect, active.ctx);
        idx += 1;
        continue;
      }

      if (st.type === 'clearStage') {
        if (st.side && active.stage[st.side] !== undefined) {
          active.stage[st.side] = null;
        } else {
          active.stage.left = null;
          active.stage.right = null;
          active.stage.center = null;
        }
        idx += 1;
        continue;
      }

      if (st.type === 'say' || st.type === 'narration') {
        const isNarration = st.type === 'narration';
        const speakerId = isNarration ? null : (st.speaker || active.scene.leaderId || null);
        const speakerName = isNarration ? '' : resolveSpeakerName(speakerId, st.name);
        const side = isNarration ? null : (st.side || (speakerId === 'player' ? 'left' : 'right'));
        const text = interpolate(st.text || '', active.ctx);

        if (st.effects) applyEffects(st.effects, active.ctx);

        if (!isNarration && speakerId && side) {
          const p = resolvePortrait(speakerId);
          if (p) {
            active.stage[side] = Object.assign({}, p, { mood: st.mood || 'normal' });
          }
        }

        active.index = idx;
        active.current = {
          type: isNarration ? 'narration' : 'say',
          speaker: speakerId,
          name: speakerName,
          side: side,
          mood: st.mood || 'normal',
          text: text,
        };
        active.transcript.push({
          speaker: speakerId,
          name: speakerName || '旁白',
          text: text,
        });
        notify('step');
        return;
      }

      if (st.type === 'choice') {
        const rawOpts = Array.isArray(st.options) ? st.options : [];
        const visibleOpts = [];
        for (let i = 0; i < rawOpts.length; i += 1) {
          const opt = rawOpts[i];
          if (!opt) continue;
          const ok = evalCondition(opt.condition, active.ctx);
          if (!ok && opt.hideIfLocked !== false) continue;
          visibleOpts.push({
            origIndex: i,
            label: interpolate(opt.label || '', active.ctx),
            hint: opt.hint ? interpolate(opt.hint, active.ctx) : '',
            disabled: !ok,
            raw: opt,
          });
        }
        if (visibleOpts.length === 0) {
          idx += 1;
          continue;
        }
        active.index = idx;
        active.current = {
          type: 'choice',
          prompt: interpolate(st.prompt || '请选择回应：', active.ctx),
          options: visibleOpts,
        };
        notify('choice');
        return;
      }

      idx += 1;
    }

    finishActive(false);
  }

  function resolveScene(sceneOrId) {
    if (typeof sceneOrId === 'string') return get(sceneOrId);
    if (sceneOrId && typeof sceneOrId === 'object' && Array.isArray(sceneOrId.steps)) {
      return Object.assign({
        id: sceneOrId.id || ('ephemeral_' + (++queueSeq)),
        title: sceneOrId.title || '深空通讯',
        category: sceneOrId.category || 'story',
        leaderId: sceneOrId.leaderId || null,
        priority: sceneOrId.priority || 50,
        repeatable: true,
        ephemeral: sceneOrId.ephemeral !== undefined ? sceneOrId.ephemeral : !has(sceneOrId.id),
      }, sceneOrId);
    }
    return null;
  }

  function start(sceneOrId, opts) {
    const o = opts || {};
    const scene = resolveScene(sceneOrId);
    if (!scene) return { ok: false, reason: 'not_found' };
    if (!scene.repeatable && !o.force && !o.replay && seen.has(scene.id)) {
      return { ok: false, reason: 'already_seen' };
    }
    if (active && !o.interrupt) {
      enqueue(sceneOrId, Object.assign({}, o, { autoStart: false }));
      return { ok: true, queued: true, sceneId: scene.id };
    }

    active = {
      scene: scene,
      index: 0,
      labels: indexLabels(scene.steps),
      current: null,
      stage: { left: null, right: null, center: null },
      transcript: [],
      ctx: Object.assign({ leaderId: scene.leaderId || null }, o.ctx || {}),
      onFinish: typeof o.onFinish === 'function' ? o.onFinish : null,
    };

    if (core().emit) {
      core().emit('r4_dialogue_start', { sceneId: scene.id, title: scene.title, category: scene.category });
    }
    advanceToInteractive(0);
    return { ok: true, queued: false, sceneId: scene.id };
  }

  function isInActiveSpaceCombat() {
    try {
      return Boolean(R2.ui && R2.ui.current === 'space');
    } catch (_e) {
      return false;
    }
  }

  function enqueue(sceneOrId, opts) {
    const o = opts || {};
    const scene = resolveScene(sceneOrId);
    if (!scene) return { ok: false, reason: 'not_found' };
    if (!scene.repeatable && !o.force && !o.replay && seen.has(scene.id)) {
      return { ok: false, reason: 'already_seen' };
    }
    const dup = queue.some(function (q) {
      const sid = typeof q.sceneOrId === 'string' ? q.sceneOrId : (q.sceneOrId && q.sceneOrId.id);
      return sid === scene.id;
    });
    if (dup && !scene.repeatable) return { ok: false, reason: 'already_queued' };
    if (active && active.scene && active.scene.id === scene.id && !scene.repeatable) {
      return { ok: false, reason: 'already_playing' };
    }

    const shouldAuto = o.autoStart !== false && !active && !isInActiveSpaceCombat() && (!R2.ui || R2.ui.current !== 'leader');
    if (shouldAuto) {
      return start(scene, o);
    }

    queue.push({
      sceneOrId: scene.ephemeral ? scene : scene.id,
      opts: o,
      priority: Number(o.priority !== undefined ? o.priority : scene.priority) || 50,
      seq: ++queueSeq,
    });
    queue.sort(function (a, b) {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.seq - b.seq;
    });
    notify('queue');
    return { ok: true, queued: true, sceneId: scene.id };
  }

  function playNextQueued() {
    if (active) return { ok: false, reason: 'busy' };
    while (queue.length > 0) {
      const item = queue.shift();
      const res = start(item.sceneOrId, item.opts);
      if (res.ok) return res;
    }
    notify('queue');
    return { ok: false, reason: 'empty' };
  }

  function next() {
    if (!active || !active.current) return { ok: false, reason: 'not_playing' };
    if (active.current.type === 'choice') return { ok: false, reason: 'waiting_choice' };
    advanceToInteractive(active.index + 1);
    return { ok: true };
  }

  function choose(optionIndex) {
    if (!active || !active.current || active.current.type !== 'choice') {
      return { ok: false, reason: 'not_choice' };
    }
    const opts = active.current.options;
    const picked = opts[optionIndex];
    if (!picked || picked.disabled) return { ok: false, reason: 'invalid_option' };
    const raw = picked.raw;

    active.transcript.push({
      speaker: 'player',
      name: resolveSpeakerName('player') + '（选择）',
      text: picked.label,
    });

    if (raw.effects || raw.effect) {
      applyEffects(raw.effects || raw.effect, active.ctx);
    }

    if (raw.goto && active.labels[raw.goto] !== undefined) {
      advanceToInteractive(active.labels[raw.goto] + 1);
    } else {
      advanceToInteractive(active.index + 1);
    }
    return { ok: true, label: picked.label };
  }

  function skip() {
    if (!active) return { ok: false, reason: 'not_playing' };
    let guard = 0;
    while (active && active.current && active.current.type !== 'choice' && guard < 256) {
      guard += 1;
      advanceToInteractive(active.index + 1);
    }
    return { ok: true, stoppedAtChoice: Boolean(active && active.current && active.current.type === 'choice') };
  }

  function close() {
    if (!active) return false;
    finishActive(true);
    return true;
  }

  function getActive() {
    if (!active) return null;
    return {
      sceneId: active.scene.id,
      title: active.scene.title,
      category: active.scene.category,
      leaderId: active.scene.leaderId,
      index: active.index,
      total: active.scene.steps.length,
      current: active.current ? Object.assign({}, active.current) : null,
      stage: {
        left: active.stage.left ? Object.assign({}, active.stage.left) : null,
        right: active.stage.right ? Object.assign({}, active.stage.right) : null,
        center: active.stage.center ? Object.assign({}, active.stage.center) : null,
      },
      transcript: active.transcript.slice(),
    };
  }

  function getQueue() {
    return queue.map(function (q) {
      const s = resolveScene(q.sceneOrId);
      return {
        sceneId: s ? s.id : String(q.sceneOrId),
        title: s ? s.title : String(q.sceneOrId),
        category: s ? s.category : 'story',
        leaderId: s ? s.leaderId : null,
        priority: q.priority,
      };
    });
  }

  function reset() {
    active = null;
    seen = new Set();
    flags = Object.create(null);
    history = [];
    queue = [];
    notify('reset');
  }

  function saveState() {
    const plainFlags = {};
    const fkeys = Object.keys(flags);
    for (let i = 0; i < fkeys.length; i += 1) {
      plainFlags[fkeys[i]] = flags[fkeys[i]];
    }
    const savedQueue = [];
    for (let i = 0; i < queue.length; i += 1) {
      if (typeof queue[i].sceneOrId === 'string') {
        savedQueue.push({ sceneId: queue[i].sceneOrId, priority: queue[i].priority });
      }
    }
    return {
      seen: Array.from(seen),
      flags: plainFlags,
      history: history.slice(),
      queue: savedQueue,
    };
  }

  function loadState(data) {
    reset();
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.seen)) {
      for (let i = 0; i < data.seen.length; i += 1) {
        if (typeof data.seen[i] === 'string') seen.add(data.seen[i]);
      }
    }
    if (data.flags && typeof data.flags === 'object') {
      const keys = Object.keys(data.flags);
      for (let i = 0; i < keys.length; i += 1) {
        flags[keys[i]] = data.flags[keys[i]];
      }
    }
    if (Array.isArray(data.history)) {
      history = data.history.filter(function (h) {
        return h && typeof h.sceneId === 'string';
      }).slice(-120);
    }
    if (Array.isArray(data.queue)) {
      for (let i = 0; i < data.queue.length; i += 1) {
        const q = data.queue[i];
        if (q && typeof q.sceneId === 'string') {
          queue.push({ sceneOrId: q.sceneId, opts: {}, priority: Number(q.priority) || 50, seq: ++queueSeq });
        }
      }
    }
    notify('load');
  }

  if (dss && dss.save && typeof dss.save.register === 'function') {
    try {
      dss.save.register('r4_dialogue', {
        save: saveState,
        load: loadState,
      });
    } catch (_e) {}
  }

  r4.dialogue = {
    register: register,
    registerMany: registerMany,
    get: get,
    has: has,
    list: list,
    start: start,
    enqueue: enqueue,
    playNextQueued: playNextQueued,
    getQueue: getQueue,
    getActive: getActive,
    next: next,
    choose: choose,
    skip: skip,
    close: close,
    isPlaying: function () { return Boolean(active); },
    hasSeen: function (id) { return seen.has(String(id || '')); },
    markSeen: function (id) { if (id) seen.add(String(id)); },
    getFlag: function (k) { return flags[String(k || '')]; },
    setFlag: function (k, v) { if (k) flags[String(k)] = v; },
    getFlags: function () { return Object.assign({}, flags); },
    getHistory: function () { return history.slice(); },
    subscribe: subscribe,
    evalCondition: evalCondition,
    interpolate: interpolate,
    reset: reset,
    saveState: saveState,
    loadState: loadState,
  };
})();
