// @ts-check
// [模块职责] R2 数据库修复终端 / 胜利全屏界面（screen id: terminal，导航 order 80）：玩家已存数据库核心数、
//   存满后的倒计时、全图 7 个遗迹/核心状态、修复终端（建造/存入核心）、工业最终项目启动、三条胜利进度与胜负。
//   所有数字来自 R2.world 的真实状态；没有数据时显示真实零值/未建造状态，不伪造进度。
// [公开接口] R2.ui.register('terminal', { label:'数据库终端', order:80, render(root,arg), leave() })。
// [依赖] js/r2/r2-admin-kit.js、r2-shell.js；运行时 R2.world 的 hasGame/playerLeader/terminal/terminals/cores/
//   visibleMap/colonies/victory/victoryProgress/industryProgress/buildTerminal/depositCore/startIndustryProject/
//   cfg 等；R1 dss.build 仅用于检测已建成的数据库修复终端。
// [子屏幕] 事件节流刷新；leave() 退订监听。
(function () {
  'use strict';
  const R2 = (globalThis.R2 = globalThis.R2 || {});
  const A = R2.ui && R2.ui.admin;
  if (!A) {
    console.error('[r2.screen.terminal] 缺少 js/r2/r2-admin-kit.js，数据库终端界面不加载');
    return;
  }

  const SCREEN = 'terminal';
  const EVENTS = [
    'r2_world_tick',
    'r2_world_terminal_started',
    'r2_world_terminal_built',
    'r2_world_terminal_lost',
    'r2_world_terminal_ready',
    'r2_world_terminal_paused',
    'r2_world_core_pickup',
    'r2_world_core_deposit',
    'r2_world_core_lost',
    'r2_world_industry',
    'r2_world_victory',
    'r2_world_start',
    'r2_world_colony',
    'r2_world_colony_core',
    'r2_world_tech',
    'r2_world_alert',
    'day',
    'month',
    'newgame',
    'load',
    'boot',
    'build',
    'buildready',
    'unbuild',
  ];
  const LINE_NAME = { explore: '探索胜利', industry: '工业胜利', conquest: '征服胜利' };

  let dispose = null;

  function leaderName(W, id) {
    try {
      if (W && typeof W.leaderInfo === 'function') {
        const info = W.leaderInfo(id);
        if (info && info.name) return info.name;
      }
    } catch (err) { /* 忽略 */ }
    return String(id);
  }

  function playerName(W, player) {
    return leaderName(W, player);
  }

  /** 修复终端操作失败文案（附带缺资源细节）。 */
  function terminalReason(res) {
    const r = res || {};
    if (r.reason === 'missing_items') {
      return '资源不足' + (r.missing ? '（' + A.itemName(r.missing) + '：需要 ' + r.need + '，现有 ' + r.have + '）' : '');
    }
    if (r.reason === 'no_space') return '没有可用的建造空间（该殖民地已被占满）';
    if (r.reason === 'r1_error') return 'R1 建造出错：' + String(r.error || '');
    if (r.reason === 'terminal_exists') return '已经拥有一座数据库修复终端（每名领袖最多一座）';
    return A.reasonText(r.reason);
  }

  function systemNameFrom(W, visibleMap, sid) {
    if (visibleMap && Array.isArray(visibleMap.systems)) {
      for (const s of visibleMap.systems) {
        if (s && s.id === sid) return s.name || sid;
      }
    }
    return '';
  }

  function colonyName(W, cid) {
    try {
      if (W && typeof W.colony === 'function') {
        const c = W.colony(cid);
        if (c) return c.name || c.id;
      }
    } catch (err) { /* 忽略 */ }
    return String(cid || '');
  }

  /**
   * 挂载终端/胜利屏幕。返回清理函数。
   * @param {HTMLElement} rootEl
   */
  function mount(rootEl) {
    const W0 = A.world();
    if (!W0 || typeof W0.hasGame !== 'function' || typeof W0.playerLeader !== 'function' ||
        typeof W0.cores !== 'function' || typeof W0.victoryProgress !== 'function') {
      const actions = [{ label: '刷新', onClick: function () { R2.ui.show(SCREEN); } }];
      const back = A.backTarget();
      if (back) actions.push({ label: back.label, onClick: function () { A.go(back.id); } });
      A.notice(rootEl, {
        title: '数据库终端',
        subtitle: '世界模块未就绪',
        lines: [
          '世界模块未就绪：R2.world 的数据库核心/胜利接口尚未加载。',
          '需要 js/r2/r2-world-data.js 与 js/r2/r2-world.js 的 cores / terminal / victoryProgress。',
          '模块接入后点击“刷新”即可使用。',
        ],
        actions: actions,
      });
      return function stop() { /* 说明页无监听 */ };
    }

    const state = { message: { text: '', kind: '' } };
    let stopEvents = null;
    let skeletonBuilt = false;
    let head = null;
    let status = null;
    let contentEl = null;

    function setMessage(text, kind) {
      state.message = { text: text || '', kind: kind || '' };
      if (status) status.set(state.message.text, state.message.kind);
    }

    function renderNoticePage(title, subtitle, lines) {
      skeletonBuilt = false;
      head = null;
      status = null;
      contentEl = null;
      const actions = [{ label: '刷新', onClick: function () { refreshAll(); } }];
      const back = A.backTarget();
      if (back) actions.push({ label: back.label, onClick: function () { A.go(back.id); } });
      const n = A.notice(rootEl, {
        title: title,
        subtitle: subtitle,
        lines: lines,
        actions: actions,
        msg: state.message.text,
        msgKind: state.message.kind,
      });
      status = n.msg;
    }

    function buildSkeleton() {
      A.clear(rootEl);
      A.setPaper(rootEl);
      const wrap = A.div('r2-admin r2-terminal');
      status = A.statusBar();
      head = A.header('数据库终端', '', [
        {
          label: '刷新',
          title: '重新读取核心、终端与胜利进度',
          onClick: function () {
            refreshAll();
            setMessage('已刷新终端与胜利状态', 'ok');
          },
        },
      ]);
      const target = A.backTarget();
      if (target) head.tools.appendChild(A.button(target.label, function () { A.go(target.id); }, { title: '关闭并返回' }));
      contentEl = A.div('r2-terminal-content r2-admin-scroll');
      wrap.appendChild(head.el);
      wrap.appendChild(contentEl);
      wrap.appendChild(status.el);
      rootEl.appendChild(wrap);
      skeletonBuilt = true;
    }

    function buildTerminal(leaderId, colonyId) {
      const W = A.world();
      if (!W) { setMessage('世界模块未就绪', 'err'); return; }
      if (typeof W.buildTerminal !== 'function') { setMessage('世界模块未提供 buildTerminal', 'err'); return; }
      let res;
      try { res = W.buildTerminal(leaderId, colonyId); } catch (err) { res = { ok: false, reason: String(err && err.message ? err.message : err) }; }
      if (!res || res.ok === false) {
        setMessage('无法建造修复终端：' + terminalReason(res || {}), 'err');
      } else {
        setMessage('已开始建造数据库修复终端，预计第 ' + (res.readyDay !== undefined ? res.readyDay : '?') + ' 天建成' +
          (res.r1 ? '（通过 R1 建筑/' + (res.task ? '任务 ' + res.task : '真实工地') + '）' : '（世界层建造）'), 'ok');
      }
      refreshAll();
    }

    function depositCore(leaderId, coreId) {
      const W = A.world();
      if (!W) { setMessage('世界模块未就绪', 'err'); return; }
      if (typeof W.depositCore !== 'function') { setMessage('世界模块未提供 depositCore', 'err'); return; }
      let res;
      try { res = W.depositCore(leaderId, coreId); } catch (err) { res = { ok: false, reason: String(err && err.message ? err.message : err) }; }
      if (!res || res.ok === false) {
        setMessage('无法存入数据库核心：' + terminalReason(res || {}), 'err');
      } else {
        setMessage('已存入数据库核心：终端内 ' + res.stored + ' 个' + (res.countdownStarted ? '，倒计时开始（' + (res.timerMax || res.timer || '?') + ' 天）' : ''), 'ok');
      }
      refreshAll();
    }

    function startIndustry(leaderId) {
      const W = A.world();
      if (!W) { setMessage('世界模块未就绪', 'err'); return; }
      if (typeof W.startIndustryProject !== 'function') { setMessage('世界模块未提供 startIndustryProject', 'err'); return; }
      let res;
      try { res = W.startIndustryProject(leaderId); } catch (err) { res = { ok: false, reason: String(err && err.message ? err.message : err) }; }
      if (!res || res.ok === false) {
        setMessage('无法启动星环巨构：' + terminalReason(res || {}), 'err');
      } else {
        setMessage('已启动星环巨构：需要 ' + (res.needed || '?') + ' 天推进（按天结算）', 'ok');
      }
      refreshAll();
    }

    // ———————————————————— 面板 ————————————————————
    function buildSummaryPanel(W, player, vp, term, vict, cores) {
      const panel = A.div('r2-panel-small r2-terminal-panel');
      const explore = vp.explore || {};
      const stored = explore.stored !== undefined ? explore.stored : (term ? term.stored.length : 0);
      const needed = explore.coresNeeded !== undefined ? explore.coresNeeded : 5;
      panel.appendChild(A.el('div', { cls: 'r2-terminal-h', text: '胜利总览' }));
      let stateText;
      if (vict && vict.gameOver && vict.winner) {
        const won = vict.winner.leaderId === player;
        stateText = (won ? '已胜：' : '失败：') + (won ? '你' : leaderName(W, vict.winner.leaderId)) + ' 达成' +
          (LINE_NAME[vict.winner.line] || vict.winner.line || '胜利') + '（第 ' + (vict.winner.day !== undefined ? vict.winner.day : '?') + ' 天）';
      } else if (vp.eliminated) {
        stateText = '你已被淘汰（不再拥有任何虫洞核心）';
      } else {
        stateText = '对局进行中（第 ' + (vict && vict.day !== undefined ? vict.day : (typeof dss !== 'undefined' && dss.time ? dss.time.day : 0)) + ' 天）';
      }
      panel.appendChild(A.el('div', { cls: 'r2-terminal-line r2-terminal-strong', text: stateText }));
      panel.appendChild(A.el('div', {
        cls: 'r2-terminal-line',
        text: '数据库核心：已存入终端 ' + stored + ' / ' + needed + ' 个 · 舰船携带 ' + (explore.onShip || 0) + ' 个 · 全图 ' + cores.length + ' 个核心',
      }));
      const coreBar = A.progressBar(needed > 0 ? Math.min(1, stored / needed) : 0);
      panel.appendChild(coreBar.el);
      // 倒计时
      const timer = explore.timer;
      const timerMax = explore.timerMax !== undefined ? explore.timerMax : 20;
      if (timer !== null && timer !== undefined) {
        const remain = Math.max(0, Number(timer) || 0);
        panel.appendChild(A.el('div', {
          cls: 'r2-terminal-line r2-terminal-strong',
          text: '修复倒计时：剩余 ' + A.fmtNum(remain) + ' / ' + timerMax + ' 天（存满 ' + needed + ' 个后开始，坚持到 0 即达成探索胜利）',
        }));
        const bar = A.progressBar(timerMax > 0 ? Math.max(0, Math.min(1, remain / timerMax)) : 0);
        panel.appendChild(bar.el);
      } else {
        let why = '未启动';
        if (!term) why = '未启动（尚未建造数据库修复终端）';
        else if (!explore.terminalBuilt) why = '未启动（修复终端尚未建成）';
        else if (stored < needed) why = '未启动（还需存入 ' + Math.max(0, needed - stored) + ' 个核心）';
        else if (explore.allowed === false) why = '未启动（探索项目条件未满足）';
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line', text: '修复倒计时：' + why + '；存满 ' + needed + ' 个并坚持 ' + timerMax + ' 天可达成探索胜利。' }));
      }
      panel.appendChild(A.el('div', {
        cls: 'r2-terminal-line r2-muted',
        text: '探索项目已解锁：' + (explore.projectUnlocked ? '是' : '否') + ' · 探索修复条件：' + (explore.allowed === false ? '未满足' : '已满足') +
          ' · 终端：' + (term ? (term.built ? '已建成' : '建造中') : '未建造'),
      }));
      return panel;
    }

    function buildTerminalPanel(W, player, vp, term) {
      const panel = A.div('r2-panel-small r2-terminal-panel');
      panel.appendChild(A.el('div', { cls: 'r2-terminal-h', text: '数据库修复终端' }));
      const explore = vp.explore || {};
      const needed = explore.coresNeeded !== undefined ? explore.coresNeeded : 5;
      let r1Term = 0;
      try {
        if (typeof dss !== 'undefined' && dss.build && typeof dss.build.list === 'function' && typeof dss.build.isBuilt === 'function') {
          for (const e of dss.build.list({ type: 'database_terminal' })) {
            if (dss.build.isBuilt({ block: e.block, x: e.x, y: e.y })) r1Term += 1;
          }
        }
      } catch (err) { r1Term = 0; }

      if (term) {
        const sys = term.systemId ? (function () {
          let v = null;
          try { v = W.visibleMap ? W.visibleMap(player) : null; } catch (err) { v = null; }
          return systemNameFrom(W, v, term.systemId) || term.systemId;
        })() : '';
        panel.appendChild(A.el('div', {
          cls: 'r2-terminal-line r2-terminal-strong',
          text: '状态：' + (term.built ? '已建成' : '建造中（预计第 ' + (term.readyDay !== undefined ? term.readyDay : '?') + ' 天建成）') +
            ' · 所在殖民地：' + colonyName(W, term.colonyId) + (sys ? ' · 星系：' + sys : ''),
        }));
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line', text: '耐久：' + A.fmtNum(term.hp) + ' / ' + A.fmtNum(term.maxHp) + ' · 已存核心：' + term.stored.length + ' / ' + needed + (term.stored.length ? '（' + term.stored.join('、') + '）' : '') }));
        let allowed = explore.allowed !== false;
        let why = '';
        if (!allowed) why = '探索项目条件未满足';
        panel.appendChild(A.el('div', {
          cls: 'r2-terminal-line' + (allowed ? '' : ' r2-admin-err'),
          text: allowed ? '存满 ' + needed + ' 个核心后自动开始修复倒计时。' : '即使存满核心也不会开始倒计时：' + why + '。',
        }));
        if (r1Term > 1) panel.appendChild(A.el('div', { cls: 'r2-terminal-line r2-muted', text: 'R1 建筑列表里检测到 ' + r1Term + ' 座已建成的修复终端（应最多 1 座）。' }));
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line r2-muted', text: '终端被攻破时，存储的数据库核心会掉落在本地星系，可被任何人拾取；每名领袖最多一座终端。' }));
        return panel;
      }

      // 尚未建造
      panel.appendChild(A.el('div', { cls: 'r2-terminal-line r2-terminal-strong', text: '尚未建造数据库修复终端。' }));
      if (r1Term > 0) {
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line', text: '检测到 R1 已建成 ' + r1Term + ' 座 database_terminal，世界层尚未同步（将在每日结算或建成事件后识别）。' }));
      }
      let cfg = W.cfg || {};
      let costText = '';
      if (cfg.terminalCost && typeof cfg.terminalCost === 'object') {
        costText = Object.keys(cfg.terminalCost).map(function (k) { return A.itemName(k) + '×' + cfg.terminalCost[k]; }).join('、');
      }
      panel.appendChild(A.el('div', {
        cls: 'r2-terminal-line',
        text: '每名领袖最多一座，可建在任意己方核心殖民地。' +
          (costText ? '世界层造价：' + costText + (cfg.terminalBuildDays ? ' · ' + cfg.terminalBuildDays + ' 天' : '') + '。' : '') +
          (typeof dss !== 'undefined' && dss.build && dss.build.known && dss.build.known('database_terminal') ? '（R1 建筑已加载时按 database_terminal 建筑的配方/工期实际建造。）' : ''),
      }));
      if (explore.allowed === false) {
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line r2-admin-err', text: '注意：探索修复条件尚未满足；建成终端后需先完成对应 T5 探索科技/项目条件才会开始倒计时。' }));
      }
      let colonies = [];
      try { colonies = typeof W.colonies === 'function' ? (W.colonies(player) || []) : []; } catch (err) { colonies = []; }
      const coreColonies = colonies.filter(function (c) { return c && c.owner === player && c.hasCore; });
      if (coreColonies.length === 0) {
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line r2-admin-err', text: '没有可用的己方核心殖民地：先建立/保留至少一座带虫洞核心的殖民地。' }));
      } else if (typeof W.buildTerminal !== 'function') {
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line r2-admin-err', text: '世界模块未提供 buildTerminal，无法从本页建造终端。' }));
      } else {
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line', text: '选择一座己方核心殖民地建造：' }));
        const row = A.div('r2-terminal-row');
        for (const c of coreColonies) {
          row.appendChild(A.button('在「' + (c.name || c.id) + '」建造修复终端', function () { buildTerminal(player, c.id); }, {
            title: '通过 R2.world.buildTerminal 真实建造',
          }));
        }
        panel.appendChild(row);
      }
      return panel;
    }

    function buildCoresPanel(W, player, cores, visibleMap, term) {
      const panel = A.div('r2-panel-small r2-terminal-panel');
      const poiByCore = Object.create(null);
      if (visibleMap && Array.isArray(visibleMap.pois)) {
        for (const p of visibleMap.pois) {
          if (p && p.coreId) poiByCore[p.coreId] = p;
        }
      }
      const knownCount = cores.filter(function (c) { return c && poiByCore[c.id]; }).length;
      panel.appendChild(A.el('div', { cls: 'r2-terminal-h', text: '全图遗迹与数据库核心（' + cores.length + ' 个，已探明 ' + knownCount + ' 个）' }));
      if (cores.length === 0) {
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line', text: '世界层没有数据库核心数据（cores 返回为空）。' }));
        return panel;
      }
      for (let i = 0; i < cores.length; i += 1) {
        const c = cores[i];
        if (!c) continue;
        const poi = poiByCore[c.id] || null;
        const sysName = systemNameFrom(W, visibleMap, c.systemId);
        let title;
        if (poi) title = (poi.name || ('遗迹 ' + (i + 1))) + (sysName ? '（' + sysName + '）' : '');
        else title = '未探明遗迹 ' + (i + 1) + (sysName ? '（' + sysName + '）' : '');
        let status;
        if (c.location === 'site') status = poi ? '仍在神龛/遗迹中（未拾取）' : '神龛/遗迹中（尚未发现）';
        else if (c.location === 'loose') status = '散落在星系中' + (sysName ? '（' + sysName + '）' : '') + '，任何人可拾取';
        else if (c.location === 'ship') status = '由 ' + leaderName(W, c.holder) + ' 的舰船携带';
        else if (c.location === 'terminal') status = '存于 ' + leaderName(W, c.holder) + ' 的修复终端';
        else status = String(c.location || '未知状态');
        const row = A.div('r2-terminal-core');
        const ic = A.iconSlot(c.location === 'site' ? 'space/poi_shrine.png' : 'space/db_core.png', title, 'r2-terminal-coreicon');
        if (ic) row.appendChild(ic);
        const main = A.div('r2-terminal-coremain', [
          A.el('div', { cls: 'r2-terminal-strong', text: title }),
          A.el('div', { cls: 'r2-terminal-line', text: '状态：' + status }),
        ]);
        if (c.location === 'ship' && c.holder === player) {
          main.appendChild(A.div('r2-terminal-row', [
            A.button('存入终端', function () { depositCore(player, c.id); }, {
              title: '需要修复终端已建成，且舰船位于终端所在星系',
            }),
          ]));
        }
        row.appendChild(main);
        panel.appendChild(row);
      }
      return panel;
    }

    function buildVictoryPanel(W, player, vp, vict) {
      const panel = A.div('r2-panel-small r2-terminal-panel');
      panel.appendChild(A.el('div', { cls: 'r2-terminal-h', text: '三条胜利进度' }));
      const explore = vp.explore || {};
      const industry = vp.industry || {};
      const conquest = vp.conquest || {};
      // 探索
      const needed = explore.coresNeeded !== undefined ? explore.coresNeeded : 5;
      const stored = explore.stored || 0;
      panel.appendChild(A.el('div', {
        cls: 'r2-terminal-line r2-terminal-strong',
        text: '探索胜利 · ' + (explore.name || '人类数据库修复') + '：已存 ' + stored + '/' + needed + ' · 携带 ' + (explore.onShip || 0) +
          ' · 倒计时 ' + (explore.timer !== null && explore.timer !== undefined ? A.fmtNum(explore.timer) + '/' + (explore.timerMax !== undefined ? explore.timerMax : '?') + ' 天' : '未启动'),
      }));
      panel.appendChild(A.progressBar(needed > 0 ? Math.min(1, stored / needed) : 0).el);
      // 工业
      const indNeeded = industry.needed !== undefined ? Number(industry.needed) : 0;
      const indProgress = industry.progress !== undefined ? Number(industry.progress) : 0;
      let indStatus;
      if (industry.doneDay !== null && industry.doneDay !== undefined) indStatus = '已完成（第 ' + industry.doneDay + ' 天）';
      else if (industry.active) indStatus = '推进中 ' + A.fmtNum(indProgress) + '/' + A.fmtNum(indNeeded);
      else if (!industry.unlocked) indStatus = '未解锁（需要 T5 工业科技/项目）';
      else indStatus = '已解锁，尚未启动';
      panel.appendChild(A.el('div', {
        cls: 'r2-terminal-line r2-terminal-strong',
        text: '工业胜利 · ' + (industry.name || '星环巨构') + '：' + indStatus,
      }));
      panel.appendChild(A.progressBar(indNeeded > 0 ? Math.min(1, indProgress / indNeeded) : 0).el);
      // 征服
      const alive = Number(conquest.alive) || 0;
      const elim = Number(conquest.eliminatedCount) || 0;
      const total = alive + elim;
      panel.appendChild(A.el('div', {
        cls: 'r2-terminal-line r2-terminal-strong',
        text: '征服胜利：当前存活 ' + alive + ' 位领袖 · 已淘汰 ' + elim + ' 位 · 己方核心 ' + (conquest.cores !== undefined ? conquest.cores : '?') + '/' + (conquest.coreCapacity !== undefined ? conquest.coreCapacity : '?'),
      }));
      panel.appendChild(A.progressBar(total > 1 ? Math.min(1, elim / (total - 1)) : (vict && vict.gameOver ? 1 : 0)).el);
      panel.appendChild(A.el('div', { cls: 'r2-terminal-line r2-muted', text: '征服胜利条件：消灭所有其他领袖（无虫洞核心即淘汰）。' }));
      return panel;
    }

    function buildIndustryPanel(W, player, vp) {
      const panel = A.div('r2-panel-small r2-terminal-panel');
      let ind = null;
      try { if (typeof W.industryProgress === 'function') ind = W.industryProgress(player); } catch (err) { ind = null; }
      if (!ind) {
        const i = vp.industry || {};
        ind = { name: i.name || '星环巨构', unlocked: !!i.unlocked, active: !!i.active, progress: i.progress || 0, needed: i.needed || 0, startedDay: i.startedDay, doneDay: i.doneDay, cost: (W.cfg || {}).industryCost || null };
      }
      panel.appendChild(A.el('div', { cls: 'r2-terminal-h', text: '最终项目：' + (ind.name || '星环巨构') }));
      const needed = Number(ind.needed) || 0;
      const progress = Number(ind.progress) || 0;
      panel.appendChild(A.el('div', {
        cls: 'r2-terminal-line',
        text: '进度：' + A.fmtNum(progress) + ' / ' + A.fmtNum(needed) + ' 天' +
          (ind.startedDay !== null && ind.startedDay !== undefined ? ' · 启动于第 ' + ind.startedDay + ' 天' : '') +
          (ind.doneDay !== null && ind.doneDay !== undefined ? ' · 完成于第 ' + ind.doneDay + ' 天' : '') +
          ' · 状态：' + (ind.doneDay !== null && ind.doneDay !== undefined ? '已完成' : ind.active ? '进行中' : ind.unlocked ? '已解锁，未启动' : '未解锁'),
      }));
      panel.appendChild(A.progressBar(needed > 0 ? Math.min(1, progress / needed) : 0).el);
      if (ind.cost && typeof ind.cost === 'object') {
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line r2-muted', text: '启动消耗：' + Object.keys(ind.cost).map(function (k) { return A.itemName(k) + '×' + ind.cost[k]; }).join('、') }));
      }
      let blockers = [];
      if (ind.doneDay !== null && ind.doneDay !== undefined) blockers.push('项目已经完成');
      else if (ind.active) blockers.push('项目正在进行中');
      else if (!ind.unlocked) blockers.push('尚未解锁：需要先在科技树掌握 T5 工业节点（解锁星环巨构项目）；普通工业中间品与常规生产不等于项目启动');
      else if (typeof W.startIndustryProject !== 'function') blockers.push('世界模块未提供 startIndustryProject');
      if (blockers.length > 0) {
        panel.appendChild(A.el('div', { cls: 'r2-terminal-line', text: '暂不能启动：' + blockers.join('；') }));
      }
      panel.appendChild(A.div('r2-terminal-row', [
        A.button('启动星环巨构', function () { startIndustry(player); }, {
          disabled: blockers.length > 0,
          title: blockers.length > 0 ? blockers[0] : '扣除世界层资源并开始推进工业胜利项目',
        }),
      ]));
      return panel;
    }

    function renderContent(W, player) {
      const top = contentEl.scrollTop;
      A.clear(contentEl);
      let vp = null;
      try { vp = W.victoryProgress(player); } catch (err) { vp = null; }
      if (!vp) {
        contentEl.appendChild(A.el('div', { cls: 'r2-terminal-line r2-admin-err', text: '读取胜利进度失败（victoryProgress 抛错或不可用）。' }));
        return;
      }
      let vict = null;
      try { vict = typeof W.victory === 'function' ? W.victory() : null; } catch (err) { vict = null; }
      let term = null;
      try { term = typeof W.terminal === 'function' ? W.terminal(player) : null; } catch (err) { term = null; }
      let cores = [];
      try { cores = W.cores() || []; } catch (err) { cores = []; }
      let visibleMap = null;
      try { visibleMap = typeof W.visibleMap === 'function' ? W.visibleMap(player) : null; } catch (err) { visibleMap = null; }

      contentEl.appendChild(buildSummaryPanel(W, player, vp, term, vict, cores));
      contentEl.appendChild(buildTerminalPanel(W, player, vp, term));
      contentEl.appendChild(buildCoresPanel(W, player, cores, visibleMap, term));
      contentEl.appendChild(buildVictoryPanel(W, player, vp, vict));
      contentEl.appendChild(buildIndustryPanel(W, player, vp));
      contentEl.scrollTop = top;
    }

    function refreshAll() {
      const W = A.world();
      if (!W || typeof W.hasGame !== 'function') {
        renderNoticePage('数据库终端', '世界模块未就绪', ['世界模块未就绪：R2.world 尚未加载。', '需要 js/r2/r2-world-data.js 与 js/r2/r2-world.js。']);
        return;
      }
      if (!W.hasGame()) {
        renderNoticePage('数据库终端', '对局尚未开始', [
          '对局尚未开始：请先在领袖选择界面选择领袖并启程。',
          '世界层创建后会生成 7 个数据库核心与三条胜利进度。',
        ]);
        return;
      }
      const player = W.playerLeader();
      if (!player) {
        renderNoticePage('数据库终端', '尚未识别玩家', ['世界层尚未识别当前玩家领袖，请重新开始对局。']);
        return;
      }
      if (!skeletonBuilt) buildSkeleton();
      let day = 0;
      try { day = typeof dss !== 'undefined' && dss.time && typeof dss.time.day === 'number' ? dss.time.day : 0; } catch (err) { day = 0; }
      head.subEl.textContent = '玩家：' + playerName(W, player) + ' · 第 ' + day + ' 天 · 数据库核心与三条胜利线';
      renderContent(W, player);
      status.set(state.message.text, state.message.kind);
    }

    refreshAll();
    stopEvents = A.watch(EVENTS, function () { refreshAll(); }, 200);

    return function stop() {
      if (stopEvents) { stopEvents(); stopEvents = null; }
    };
  }

  function render(rootEl, arg) {
    if (dispose) {
      try { dispose(); } catch (err) { /* 忽略 */ }
      dispose = null;
    }
    dispose = mount(rootEl, arg || {});
  }

  R2.ui.register(SCREEN, {
    label: '数据库终端',
    order: 80,
    render: render,
    leave: function () {
      if (dispose) {
        try { dispose(); } catch (err) { /* 忽略 */ }
        dispose = null;
      }
    },
  });
})();
