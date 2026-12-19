// @ts-check
// [模块职责] R2 通讯/外交全屏界面（screen id: diplomacy，导航 order 60）：只显示已见过的领袖；关系三档；
//   结盟/解除同盟/宣战/求和、待回应提案、借用盟友科技状态；至少一座通讯站才允许进入（R2.world + R1 建筑检查）。
// [公开接口] R2.ui.register('diplomacy', { label:'通讯外交', order:60, render(root,arg), leave() })。
// [依赖] js/r2/r2-admin-kit.js、r2-shell.js；运行时 R2.world 的 hasGame/playerLeader/visibleLeaders/leaderInfo/
//   relation/relations/power/proposals/respondProposal/offerAlliance/breakAlliance/declareWar/offerPeace/
//   borrowedTech/commStations/hasCommStation/canDiplomacy 等；R1 dss.build 仅用于找已建成的通讯站。
// [子屏幕] 事件节流刷新；leave() 退订监听。
(function () {
  'use strict';
  const R2 = (globalThis.R2 = globalThis.R2 || {});
  const A = R2.ui && R2.ui.admin;
  if (!A) {
    console.error('[r2.screen.diplomacy] 缺少 js/r2/r2-admin-kit.js，通讯外交界面不加载');
    return;
  }

  const SCREEN = 'diplomacy';
  const EVENTS = [
    'r2_world_diplomacy',
    'r2_world_proposal',
    'r2_world_tech',
    'r2_world_tech_borrow',
    'r2_world_comm_station',
    'r2_world_start',
    'r2_world_tick',
    'r2_world_month',
    'r2_world_alert',
    'r2_world_victory',
    'day',
    'month',
    'newgame',
    'load',
    'boot',
    'build',
    'buildready',
    'unbuild',
  ];
  const REL_TEXT = { ally: '同盟', neutral: '中立', war: '敌对' };
  const REL_HINT = {
    ally: '互不攻击、共享已探索星图与视野，可借用盟友的独有/最终科技（解除后失效）。',
    neutral: '没有条约；可以提议结盟或宣战。',
    war: '自动交战；可以向对方求和。',
  };
  const PROPOSAL_KIND = { alliance: '结盟', peace: '停战' };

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

  function leaderInfo(W, id) {
    try {
      if (W && typeof W.leaderInfo === 'function') {
        const info = W.leaderInfo(id);
        if (info) return info;
      }
    } catch (err) { /* 忽略 */ }
    return { id: id, name: String(id), cultureName: '', homePortName: '', title: '' };
  }

  function playerLabel(W, player) {
    const info = leaderInfo(W, player);
    return '玩家：' + (info.name || player) + (info.cultureName ? '（' + info.cultureName + '）' : '');
  }

  /** 外交操作失败文案（附带提案/关系细节）。 */
  function diploReason(res) {
    const r = res || {};
    let text = A.reasonText(r.reason);
    if (r.reason === 'not_met') text = '尚未见过该领袖';
    if (r.reason === 'target_no_comm_station') text = '对方没有通讯站，无法联络';
    if (r.reason === 'no_comm_station') text = '你没有通讯站';
    if (r.reason === 'at_war') text = '双方正在交战，不能结盟';
    if (r.reason === 'not_at_war') text = '双方当前没有交战';
    if (r.reason === 'not_neutral') text = '双方当前不是中立关系';
    return text;
  }

  /**
   * 挂载外交屏幕。返回清理函数。
   * @param {HTMLElement} rootEl
   */
  function mount(rootEl) {
    const W0 = A.world();
    if (!W0 || typeof W0.hasGame !== 'function' || typeof W0.playerLeader !== 'function' || typeof W0.visibleLeaders !== 'function') {
      const actions = [{ label: '刷新', onClick: function () { R2.ui.show(SCREEN); } }];
      const back = A.backTarget();
      if (back) actions.push({ label: back.label, onClick: function () { A.go(back.id); } });
      A.notice(rootEl, {
        title: '通讯外交',
        subtitle: '世界模块未就绪',
        lines: [
          '世界模块未就绪：R2.world 尚未加载。',
          '需要 js/r2/r2-world-data.js 与 js/r2/r2-world.js。',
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

    function backAction() {
      const back = A.backTarget();
      return back ? { label: back.label, onClick: function () { A.go(back.id); } } : null;
    }

    /** 拒绝/说明页（不建主界面）。 */
    function renderNoticePage(title, subtitle, lines) {
      skeletonBuilt = false;
      head = null;
      status = null;
      contentEl = null;
      const actions = [{ label: '刷新', onClick: function () { refreshAll(); } }];
      const back = backAction();
      if (back) actions.push(back);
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

    function buildSkeleton(player) {
      A.clear(rootEl);
      A.setPaper(rootEl);
      const wrap = A.div('r2-admin r2-diplo');
      status = A.statusBar();
      head = A.header('通讯外交', '', [
        {
          label: '刷新',
          title: '重新读取外交关系与提案',
          onClick: function () {
            refreshAll();
            setMessage('已刷新外交状态', 'ok');
          },
        },
      ]);
      const target = A.backTarget();
      if (target) head.tools.appendChild(A.button(target.label, function () { A.go(target.id); }, { title: '关闭并返回' }));
      contentEl = A.div('r2-diplo-content r2-admin-scroll');
      wrap.appendChild(head.el);
      wrap.appendChild(contentEl);
      wrap.appendChild(status.el);
      rootEl.appendChild(wrap);
      skeletonBuilt = true;
    }

    function doAction(kind, targetId) {
      const W = A.world();
      if (!W) { setMessage('世界模块未就绪', 'err'); return; }
      const player = W.playerLeader();
      const name = leaderName(W, targetId);
      let res;
      try {
        if (typeof W[kind] !== 'function') { setMessage('世界模块缺少操作：' + kind, 'err'); return; }
        res = W[kind](player, targetId);
      } catch (err) {
        setMessage('操作出错：' + String(err && err.message ? err.message : err), 'err');
        refreshAll();
        return;
      }
      const verb = kind === 'offerAlliance' ? '结盟' : kind === 'breakAlliance' ? '解除同盟' : kind === 'declareWar' ? '宣战' : kind === 'offerPeace' ? '求和' : kind;
      if (!res) {
        setMessage(verb + '失败：世界层没有返回结果', 'err');
      } else if (res.ok === false) {
        setMessage(verb + '失败：' + diploReason(res), 'err');
      } else if (kind === 'offerAlliance') {
        if (res.accepted) setMessage('与 ' + name + ' 结盟成功', 'ok');
        else if (res.pending) setMessage('已向 ' + name + ' 发出结盟提案，等待回应（提案 ' + (res.proposalId || '') + '）', 'ok');
        else if (res.already) setMessage('与 ' + name + ' 已经是同盟', 'ok');
        else setMessage(name + '拒绝了结盟', '');
      } else if (kind === 'offerPeace') {
        if (res.accepted) setMessage('与 ' + name + ' 停战成功，关系回到中立', 'ok');
        else if (res.pending) setMessage('已向 ' + name + ' 发出停战提案，等待回应（提案 ' + (res.proposalId || '') + '）', 'ok');
        else setMessage(name + '拒绝了停战', '');
      } else if (kind === 'breakAlliance') {
        setMessage('已解除与 ' + name + ' 的同盟；借用科技与共享视野随即失效', 'ok');
      } else if (kind === 'declareWar') {
        setMessage(res.already ? '与 ' + name + ' 已经处于战争状态' : '已向 ' + name + ' 宣战', 'ok');
      } else {
        setMessage(verb + '完成', 'ok');
      }
      refreshAll();
    }

    function doRespond(proposalId, accept) {
      const W = A.world();
      if (!W || typeof W.respondProposal !== 'function') { setMessage('世界模块未就绪：缺少 respondProposal', 'err'); return; }
      let res;
      try { res = W.respondProposal(proposalId, !!accept); } catch (err) { res = { ok: false, reason: String(err && err.message ? err.message : err) }; }
      if (!res || res.ok === false) {
        setMessage((accept ? '接受' : '拒绝') + '提案失败：' + diploReason(res || {}), 'err');
      } else {
        setMessage(accept ? '已接受提案' : '已拒绝提案', accept ? 'ok' : '');
      }
      refreshAll();
    }

    function renderProposals(W, player) {
      let list = [];
      try { list = W.proposals(player, true) || []; } catch (err) { list = []; }
      const incoming = list.filter(function (p) { return p && p.status === 'pending' && p.to === player; });
      const outgoing = list.filter(function (p) { return p && p.status === 'pending' && p.from === player; });
      if (incoming.length === 0 && outgoing.length === 0) return null;
      const panel = A.div('r2-panel-small r2-diplo-panel');
      panel.appendChild(A.el('div', { cls: 'r2-diplo-h', text: '待处理提案' }));
      for (const p of incoming) {
        const row = A.div('r2-diplo-proposal', [
          A.el('span', {
            cls: 'r2-diplo-line',
            text: leaderName(W, p.from) + ' 提议' + (PROPOSAL_KIND[p.kind] || p.kind) + '（第 ' + (p.day || 0) + ' 天）',
          }),
          A.button('接受', function () { doRespond(p.id, true); }, { title: '接受该提案' }),
          A.button('拒绝', function () { doRespond(p.id, false); }, { title: '拒绝该提案' }),
        ]);
        panel.appendChild(row);
      }
      for (const p of outgoing) {
        panel.appendChild(A.el('div', {
          cls: 'r2-diplo-line',
          text: '已向 ' + leaderName(W, p.to) + ' 发出' + (PROPOSAL_KIND[p.kind] || p.kind) + '提案，等待对方回应（第 ' + (p.day || 0) + ' 天）',
        }));
      }
      return panel;
    }

    function renderLeaderCard(W, player, id) {
      const info = leaderInfo(W, id);
      let rel = null;
      try { rel = W.relation ? W.relation(player, id) : null; } catch (err) { rel = null; }
      const relStatus = rel && rel.status ? rel.status : 'neutral';
      const card = A.div('r2-diplo-card r2-panel-small');
      const portrait = R2.ui.img('leaders/' + id + '.png', info.name || id, 'r2-diplo-portrait');
      const left = A.div('r2-diplo-card-left', portrait);
      const right = A.div('r2-diplo-card-right');
      right.appendChild(A.el('div', { cls: 'r2-diplo-name', text: (info.name || id) + (info.title ? ' · ' + info.title : '') }));
      right.appendChild(A.el('div', {
        cls: 'r2-diplo-meta',
        text: (info.cultureName || A.cultureName(info.culture)) + (info.homePortName || info.home ? ' · 母港：' + (info.homePortName || info.home) : ''),
      }));
      let power = '';
      try { if (typeof W.power === 'function') power = ' · 实力 ' + A.fmtNum(W.power(id)); } catch (err) { power = ''; }
      right.appendChild(A.el('div', {
        cls: 'r2-diplo-rel rel-' + relStatus,
        text: '关系：' + (REL_TEXT[relStatus] || relStatus) + (rel && rel.sinceDay ? '（自第 ' + rel.sinceDay + ' 天）' : '') + power,
      }));
      right.appendChild(A.el('div', { cls: 'r2-diplo-line r2-muted', text: REL_HINT[relStatus] || '' }));
      const actions = A.div('r2-diplo-actions');
      if (relStatus === 'neutral') {
        actions.appendChild(A.button('结盟', function () { doAction('offerAlliance', id); }, { title: '向对方提出结盟（需要双方都有通讯站）' }));
        actions.appendChild(A.button('宣战', function () { doAction('declareWar', id); }, { title: '与对方进入敌对状态' }));
      } else if (relStatus === 'ally') {
        actions.appendChild(A.button('解除同盟', function () { doAction('breakAlliance', id); }, { title: '解除同盟；借用科技与共享视野随即失效' }));
        actions.appendChild(A.button('宣战', function () { doAction('declareWar', id); }, { title: '与对方进入敌对状态' }));
      } else if (relStatus === 'war') {
        actions.appendChild(A.button('求和', function () { doAction('offerPeace', id); }, { title: '向对方提出停战' }));
      } else {
        actions.appendChild(A.el('span', { cls: 'r2-diplo-line', text: '当前关系无法操作' }));
      }
      right.appendChild(actions);
      card.appendChild(left);
      card.appendChild(right);
      return card;
    }

    function renderContent(W, player) {
      const top = contentEl.scrollTop;
      A.clear(contentEl);

      // 概览
      let visible = [];
      try { visible = W.visibleLeaders(player) || []; } catch (err) { visible = []; }
      let activeCount = 0;
      try { activeCount = typeof W.activeLeaders === 'function' ? (W.activeLeaders() || []).length : 0; } catch (err) { activeCount = 0; }
      let day = 0;
      try { day = typeof dss !== 'undefined' && dss.time && typeof dss.time.day === 'number' ? dss.time.day : 0; } catch (err) { day = 0; }
      const gate = A.commStations();
      const summary = A.div('r2-panel-small r2-diplo-panel');
      summary.appendChild(A.el('div', { cls: 'r2-diplo-h', text: '外交概览' }));
      summary.appendChild(A.el('div', {
        cls: 'r2-diplo-line',
        text: '当前玩家：' + leaderName(W, player) + ' · 第 ' + day + ' 天 · 已见过 ' + visible.length + ' 位领袖' +
          (activeCount ? '（对局共 ' + activeCount + ' 位）' : '') + ' · 通讯站：世界层 ' + gate.world + ' 座 / R1 已建成 ' + gate.r1 + ' 座',
      }));
      summary.appendChild(A.el('div', {
        cls: 'r2-diplo-line r2-muted',
        text: '外交页只显示已经见过的领袖。可以通过相遇、探索/扫描、或与领袖结盟共享视野来认识更多人。',
      }));
      contentEl.appendChild(summary);

      const proposals = renderProposals(W, player);
      if (proposals) contentEl.appendChild(proposals);

      // 已见过领袖
      const panel = A.div('r2-panel-small r2-diplo-panel');
      panel.appendChild(A.el('div', { cls: 'r2-diplo-h', text: '已见过的领袖（' + visible.length + '）' }));
      if (visible.length === 0) {
        panel.appendChild(A.el('div', { cls: 'r2-diplo-line', text: '尚未见过任何其他领袖；在深空相遇或探索后会出现。' }));
      } else {
        for (const id of visible) {
          if (id === player) continue;
          panel.appendChild(renderLeaderCard(W, player, id));
        }
      }
      contentEl.appendChild(panel);

      // 借用盟友科技
      let borrowed = [];
      try { borrowed = typeof W.borrowedTech === 'function' ? (W.borrowedTech(player) || []) : []; } catch (err) { borrowed = []; }
      const techPanel = A.div('r2-panel-small r2-diplo-panel');
      techPanel.appendChild(A.el('div', { cls: 'r2-diplo-h', text: '借用盟友科技（' + borrowed.length + '）' }));
      if (borrowed.length === 0) {
        techPanel.appendChild(A.el('div', {
          cls: 'r2-diplo-line',
          text: '当前没有可借用的盟友科技。盟友需先掌握其独有/最终科技，同盟期间才可借用；解除同盟后失效。',
        }));
      } else {
        for (const b of borrowed) {
          techPanel.appendChild(A.el('div', {
            cls: 'r2-diplo-line',
            text: '来自 ' + leaderName(W, b.from) + '：' + (b.name || b.nodeId) + '（' + (b.kind === 'final' ? '最终科技' : b.kind === 'unique' ? '独有科技' : String(b.kind || '科技')) + '）',
          }));
        }
      }
      contentEl.appendChild(techPanel);

      contentEl.scrollTop = top;
    }

    function refreshAll() {
      const W = A.world();
      if (!W || typeof W.hasGame !== 'function') {
        renderNoticePage('通讯外交', '世界模块未就绪', [
          '世界模块未就绪：R2.world 尚未加载。',
          '需要 js/r2/r2-world-data.js 与 js/r2/r2-world.js。',
        ]);
        return;
      }
      if (!W.hasGame()) {
        renderNoticePage('通讯外交', '对局尚未开始', [
          '对局尚未开始：请先在领袖选择界面选择领袖并启程。',
          '世界层创建后，至少拥有一座通讯站才能打开外交页面。',
        ]);
        if (status) status.set(state.message.text, state.message.kind);
        return;
      }
      const player = W.playerLeader();
      if (!player) {
        renderNoticePage('通讯外交', '尚未识别玩家', ['世界层尚未识别当前玩家领袖，请重新开始对局。']);
        return;
      }
      const gate = A.commStations();
      let can = gate.ok;
      try { if (typeof W.canDiplomacy === 'function') can = can || !!W.canDiplomacy(player); } catch (err) { /* 忽略 */ }
      if (!can) {
        renderNoticePage('通讯外交', '需要通讯站', [
          '至少拥有一座通讯站，才能打开通讯外交与贸易页面。',
          '通讯站需要先研究相关科技并在母港建造（T3 解锁）。',
          '当前检查：世界层识别通讯站 ' + gate.world + ' 座，R1 已建成通讯站 ' + gate.r1 + ' 座。',
          '建成后点击“刷新”即可进入。',
        ]);
        return;
      }
      if (!skeletonBuilt) buildSkeleton(player);
      head.subEl.textContent = playerLabel(W, player) + '　已见过 ' + (function () {
        try { return (W.visibleLeaders(player) || []).length; } catch (err) { return 0; }
      })();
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
    label: '通讯外交',
    order: 60,
    render: render,
    leave: function () {
      if (dispose) {
        try { dispose(); } catch (err) { /* 忽略 */ }
        dispose = null;
      }
    },
  });
})();
