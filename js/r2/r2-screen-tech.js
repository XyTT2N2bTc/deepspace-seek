// @ts-check
// [模块职责] R2 科技树全屏界面（screen id: tech，导航 order 20）：T1–T5 共享/东陆/西环节点、当前研究、研究数据、
//   开始/取消研究、进度与节点详情。全部操作走 R2.tech 的真实 API；模块未加载时显示可读的“未就绪”页。
// [公开接口] R2.ui.register('tech', { label:'科技树', order:20, render(root,arg), leave() })。render 可选 arg.node 选中节点。
// [依赖] js/r2/r2-admin-kit.js、r2-shell.js；运行时 R2.tech（getNodes/getPlayer/setPlayer/canResearch/startResearch/
//   currentResearch/cancelResearch/researchDataStock/setResearchDataLevel 等）；R1 dss.on/off/build 仅做只读查询。
// [子屏幕] 用节流事件刷新；'tick' 只更新进度条不重建 DOM；leave() 退订全部监听。
(function () {
  'use strict';
  const R2 = (globalThis.R2 = globalThis.R2 || {});
  const A = R2.ui && R2.ui.admin;
  if (!A) {
    console.error('[r2.screen.tech] 缺少 js/r2/r2-admin-kit.js，科技树界面不加载');
    return;
  }

  const SCREEN = 'tech';
  const FULL_EVENTS = [
    'r2_research_start',
    'r2_research_done',
    'r2_research_cancel',
    'r2_research_data_selected',
    'newgame',
    'load',
    'boot',
    'day',
    'month',
    'r2_world_tech',
    'r2_world_start',
  ];

  let dispose = null;

  /** 事件/按钮里读取最新节点名。 */
  function nodeName(T, nodeId) {
    try {
      const n = T.getNode ? T.getNode(nodeId) : null;
      if (n && n.name) return n.name;
    } catch (err) { /* 忽略 */ }
    return String(nodeId);
  }

  /** 用 R2.world.playerLeader()/R2.state.leader 把科技模块的当前玩家同步到实际开局领袖（真实的设置入口）。 */
  function ensurePlayer(T) {
    try {
      const p = typeof T.getPlayer === 'function' ? T.getPlayer() : null;
      let leaderId = null;
      const W = A.world();
      if (W && typeof W.playerLeader === 'function') leaderId = W.playerLeader();
      if (!leaderId && R2.state && R2.state.leader) leaderId = R2.state.leader;
      if (leaderId) {
        if (!p || p.leaderId !== leaderId) {
          if (typeof T.setPlayer === 'function') T.setPlayer(leaderId);
        } else if (!p.culture && typeof T.setPlayer === 'function') {
          T.setPlayer(p.leaderId);
        }
      } else if (typeof T.syncPlayerFromWorld === 'function') {
        T.syncPlayerFromWorld();
      }
    } catch (err) {
      console.warn('[r2.screen.tech] 同步玩家失败', err);
    }
  }

  /** 玩家显示文字。 */
  function playerLabel(T) {
    let p = null;
    try { p = typeof T.getPlayer === 'function' ? T.getPlayer() : null; } catch (err) { p = null; }
    if (!p || (!p.leaderId && !p.culture)) return '玩家：尚未识别（请先开始对局或选择领袖）';
    let name = p.leaderId ? p.leaderId : '';
    const W = A.world();
    if (p.leaderId && W) {
      try {
        if (typeof W.leaderInfo === 'function') {
          const info = W.leaderInfo(p.leaderId);
          if (info && info.name) name = info.name;
        }
      } catch (err) { /* 忽略 */ }
    }
    const culture = p.culture ? A.cultureName(p.culture) : '';
    return '玩家：' + (name || '未命名') + (culture ? '（' + culture + '）' : '');
  }

  /** 建筑建成数量（只读查询）。 */
  function builtCount(T, type) {
    try {
      if (typeof dss === 'undefined' || !dss.build || typeof dss.build.list !== 'function' || typeof dss.build.isBuilt !== 'function') {
        return 0;
      }
      const rows = dss.build.list({ type: type });
      let n = 0;
      for (const row of rows) {
        if (dss.build.isBuilt({ block: row.block, x: row.x, y: row.y })) n += 1;
      }
      return n;
    } catch (err) {
      return 0;
    }
  }

  /** 把研究失败返回整理成带细节的中文。 */
  function describeFailure(T, res) {
    const r = res || {};
    let text = A.reasonText(r.reason);
    if (r.reason === 'missing_data') {
      text += '（' + A.itemName(r.dataItem || 'research_data') + '：需要 ' + r.need + '，现有 ' + r.have + '）';
    } else if (r.reason === 'missing_prereq' && Array.isArray(r.missingNodes)) {
      text += '：' + r.missingNodes.map(function (id) { return nodeName(T, id); }).join('、');
    } else if (r.reason === 'missing_building' && Array.isArray(r.missingBuildings)) {
      text += '：' + r.missingBuildings.map(function (id) { return A.itemName(id); }).join('、');
    } else if (r.reason === 'missing_power' && r.powerCost !== undefined) {
      text += '（需要 ' + r.powerCost + ' 电力）';
    } else if (r.reason === 'wrong_culture' && r.culture) {
      text += '（需要' + A.cultureName(r.culture) + '文化）';
    } else if (r.reason === 'wrong_leader' && r.leaderId) {
      text += '（' + r.leaderId + '）';
    }
    return text;
  }

  /** 模块未就绪/加载异常时的说明页。 */
  function mountNotice(rootEl, arg, title, lines, withRefresh) {
    const actions = [];
    if (withRefresh) {
      actions.push({ label: '刷新', onClick: function () { R2.ui.show(SCREEN, arg); } });
    }
    const back = A.backTarget();
    if (back) actions.push({ label: back.label, onClick: function () { A.go(back.id); } });
    A.notice(rootEl, {
      title: title,
      subtitle: '科技树',
      lines: lines,
      actions: actions,
    });
    return function stop() { /* 说明页没有监听 */ };
  }

  /**
   * 挂载科技树屏幕。返回清理函数。
   * @param {HTMLElement} rootEl
   * @param {{node?: string}} arg
   */
  function mount(rootEl, arg) {
    const T = A.tech();
    if (!T || typeof T.getNodes !== 'function') {
      return mountNotice(rootEl, arg, '科技树', [
        '科技模块未就绪：R2.tech 尚未加载。',
        '需要 js/r2/r2-tech-data.js 与 js/r2/r2-tech-research.js（并由页面脚本加载）。',
        '模块接入后点击“刷新”即可使用。',
      ], true);
    }
    ensurePlayer(T);

    /** @type {{branch: string, tier: string, selected: string|null, message: {text: string, kind: string}}} */
    const state = {
      branch: 'all',
      tier: 'all',
      selected: arg && typeof arg.node === 'string' ? arg.node : null,
      message: { text: '', kind: '' },
    };

    let stopEvents = null;
    let stopTick = null;
    /** @type {Array<{bar: any, text: HTMLElement}>} */
    let liveBars = [];
    let nodes = [];
    let nodeMap = Object.create(null);
    let loadError = '';

    A.clear(rootEl);
    A.setPaper(rootEl);
    const wrap = A.div('r2-admin r2-tech');
    const status = A.statusBar();
    const back = A.backTarget();

    const head = A.header('科技树', '', [
      {
        label: '刷新',
        title: '重新读取 R2.tech 的节点与研究状态',
        onClick: function () {
          refreshAll();
          setMessage('已刷新科技状态', 'ok');
        },
      },
    ]);
    if (back) {
      head.tools.appendChild(A.button(back.label, function () {
        if (!A.go(back.id)) setMessage('返回目标尚未接入', 'err');
      }, { title: '关闭科技树并返回' }));
    }

    const branchTabs = A.div('r2-tech-tabgroup');
    const tierTabs = A.div('r2-tech-tabgroup');
    const tabs = A.div('r2-tech-tabs', [
      A.span('r2-tech-tablabel', '分支'),
      branchTabs,
      A.span('r2-tech-tablabel', '层级'),
      tierTabs,
    ]);

    const gridEl = A.div('r2-tech-grid');
    const listPanel = A.div('r2-panel r2-tech-left', gridEl);
    const rightScroll = A.div('r2-tech-right-scroll');
    const rightCol = A.div('r2-tech-right', rightScroll);
    const body = A.div('r2-admin-body', [listPanel, rightCol]);
    wrap.appendChild(head.el);
    wrap.appendChild(tabs);
    wrap.appendChild(body);
    wrap.appendChild(status.el);
    rootEl.appendChild(wrap);

    /** 设置状态文案（保留到下一次操作/离开）。 */
    function setMessage(text, kind) {
      state.message = { text: text || '', kind: kind || '' };
      status.set(state.message.text, state.message.kind);
    }

    /** 重新读取节点表；失败时保留空表与错误文字。 */
    function reloadNodes() {
      loadError = '';
      try {
        nodes = T.getNodes() || [];
      } catch (err) {
        console.error('[r2.screen.tech] getNodes 失败', err);
        nodes = [];
        loadError = String(err && err.message ? err.message : err);
      }
      nodeMap = Object.create(null);
      for (const n of nodes) nodeMap[n.id] = n;
      if (state.selected && !nodeMap[state.selected]) state.selected = null;
    }

    /** 数据库存摘要。 */
    function stockSummary() {
      let stock = null;
      try {
        stock = typeof T.researchDataStock === 'function' ? T.researchDataStock() : null;
      } catch (err) {
        stock = null;
      }
      if (!stock) return '研究数据：读取失败';
      return '研究数据：' + [1, 2, 3, 4, 5].map(function (lv) {
        return A.itemName('research_data_' + lv).replace('研究数据 ', '') + ' ' + (stock['research_data_' + lv] || 0);
      }).join(' / ');
    }

    /** 刷新页头副标题。 */
    function renderHead() {
      head.subEl.textContent = playerLabel(T) + '　' + stockSummary();
    }

    /** 分支标签。 */
    function renderBranchTabs() {
      A.clear(branchTabs);
      const counts = { all: nodes.length, shared: 0, cn: 0, us: 0 };
      for (const n of nodes) {
        if (n.cultureKey === 'shared' || n.culture === 'shared') counts.shared += 1;
        else if (n.cultureKey === 'east' || n.culture === 'cn') counts.cn += 1;
        else if (n.cultureKey === 'west' || n.culture === 'us') counts.us += 1;
      }
      const defs = [
        { value: 'all', label: '全部' },
        { value: 'shared', label: '共享' },
        { value: 'cn', label: '东陆' },
        { value: 'us', label: '西环' },
      ];
      for (const d of defs) {
        const btn = A.el('button', {
          cls: 'r2-tab' + (state.branch === d.value ? ' active' : ''),
          text: d.label + ' ' + counts[d.value],
          attrs: { type: 'button', 'aria-pressed': state.branch === d.value ? 'true' : 'false' },
          onClick: function () {
            state.branch = d.value;
            renderTabs();
            renderList();
          },
        });
        branchTabs.appendChild(btn);
      }
    }

    /** 层级标签（T1–T5 + 最终）。 */
    function renderTierTabs() {
      A.clear(tierTabs);
      const defs = [
        { value: 'all', label: '全部' },
        { value: '1', label: 'T1' },
        { value: '2', label: 'T2' },
        { value: '3', label: 'T3' },
        { value: '4', label: 'T4' },
        { value: '5', label: 'T5' },
        { value: 'final', label: '最终' },
      ];
      for (const d of defs) {
        tierTabs.appendChild(A.el('button', {
          cls: 'r2-tab' + (state.tier === d.value ? ' active' : ''),
          text: d.label,
          attrs: { type: 'button', 'aria-pressed': state.tier === d.value ? 'true' : 'false' },
          onClick: function () {
            state.tier = d.value;
            renderTabs();
            renderList();
          },
        }));
      }
    }

    function renderTabs() {
      renderBranchTabs();
      renderTierTabs();
    }

    /** 当前筛选下的节点。 */
    function visibleNodes() {
      return nodes.filter(function (n) {
        const ck = n.cultureKey || (n.culture === 'cn' ? 'east' : n.culture === 'us' ? 'west' : n.culture);
        if (state.branch === 'shared' && ck !== 'shared') return false;
        if (state.branch === 'cn' && ck !== 'east') return false;
        if (state.branch === 'us' && ck !== 'west') return false;
        if (state.tier === 'final' && !n.isFinal) return false;
        if (state.tier !== 'all' && state.tier !== 'final' && (n.tier !== Number(state.tier) || n.isFinal)) return false;
        return true;
      });
    }

    /** 列表里的一行状态文字。 */
    function nodeStateText(n) {
      if (n.unlocked) return '已掌握';
      if (n.researching) return '研究中 ' + A.pct(n.progress);
      if (n.available) return '可研究';
      if (n.reason === 'missing_data' && n.dataItem) {
        let have = 0;
        try { have = typeof T.countItem === 'function' ? T.countItem(n.dataItem) : 0; } catch (err) { have = 0; }
        return '未满足：研究数据不足（需 ' + (n.dataCount || 0) + '，现有 ' + have + '）';
      }
      if (n.reason === 'wrong_culture') return '未满足：属于' + A.cultureName(n.cultureKey || n.culture) + '分支';
      if (n.reason === 'wrong_leader') return '未满足：其他领袖专长';
      if (n.reason === 'busy') return '未满足：已有研究进行中';
      return '未满足：' + A.reasonText(n.reason);
    }

    /** 重画节点网格（保留滚动位置）。 */
    function renderList() {
      const top = gridEl.scrollTop;
      A.clear(gridEl);
      if (loadError) {
        gridEl.appendChild(A.el('div', { cls: 'r2-tech-line r2-admin-err', text: '读取科技节点失败：' + loadError }));
        return;
      }
      const list = visibleNodes();
      if (list.length === 0) {
        gridEl.appendChild(A.el('div', { cls: 'r2-tech-line r2-muted', text: '当前筛选下没有科技节点。' }));
        return;
      }
      for (const n of list) {
        const stateCls = n.unlocked ? 'unlocked' : n.researching ? 'researching' : n.available ? 'available' : 'locked';
        const btn = A.el('button', {
          cls: 'r2-tech-node r2-panel-small state-' + stateCls + (state.selected === n.id ? ' selected' : ''),
          attrs: { type: 'button', 'data-node': n.id },
          title: n.desc || n.name,
          onClick: function () {
            state.selected = n.id;
            renderList();
            renderDetail();
            rightScroll.scrollTop = 0;
          },
        });
        const icon = A.iconSlot(A.techNodeAsset(n), n.name, 'r2-tech-node-icon');
        if (icon) btn.appendChild(icon);
        const dataTxt = n.dataLevel > 0
          ? A.itemName('research_data_' + n.dataLevel) + ' ×' + (n.dataCount || 0)
          : '不消耗研究数据';
        const meta = [
          n.tierLabel || ('T' + n.tier),
          A.cultureName(n.cultureKey || n.culture),
          n.leaderId ? n.leaderId : '',
          dataTxt,
          n.days > 0 ? n.days + ' 天' : '',
        ].filter(Boolean).join(' · ');
        const main = A.div('r2-tech-node-main', [
          A.el('div', { cls: 'r2-tech-node-name', text: n.name }),
          A.el('div', { cls: 'r2-tech-node-meta', text: meta }),
          A.el('div', { cls: 'r2-tech-node-state', text: nodeStateText(n) }),
        ]);
        btn.appendChild(main);
        gridEl.appendChild(btn);
      }
      gridEl.scrollTop = top;
    }

    /** 取消当前研究。 */
    function doCancel() {
      let res;
      try {
        res = T.cancelResearch();
      } catch (err) {
        setMessage('取消研究出错：' + String(err && err.message ? err.message : err), 'err');
        refreshAll();
        return;
      }
      if (!res || res.ok === false) {
        setMessage('无法取消研究：' + describeFailure(T, res || {}), 'err');
      } else {
        const parts = ['已取消研究：' + nodeName(T, res.nodeId)];
        if (res.refundedData && res.refundedData.count > 0) {
          parts.push('退回 ' + A.itemName(res.refundedData.item) + ' ×' + res.refundedData.count);
        }
        if (res.powerRefunded) parts.push('退回电力 ' + res.powerRefunded);
        setMessage(parts.join('，'), 'ok');
      }
      refreshAll();
    }

    /** 开始研究。 */
    function doStart(nodeId) {
      let res;
      try {
        res = T.startResearch(nodeId);
      } catch (err) {
        setMessage('开始研究出错：' + String(err && err.message ? err.message : err), 'err');
        refreshAll();
        return;
      }
      if (!res || res.ok === false) {
        setMessage('无法开始研究：' + describeFailure(T, res || {}), 'err');
      } else {
        setMessage('已开始研究：' + nodeName(T, nodeId) + '（' + (res.days || 0) + ' 天，' +
          (res.dataCount ? A.itemName(res.dataItem) + ' ×' + res.dataCount + '，' : '') +
          (res.powerCost ? '电力 ' + res.powerCost : '不耗电') + '）', 'ok');
      }
      refreshAll();
    }

    /** 当前研究面板。 */
    function buildCurrentPanel() {
      const panel = A.div('r2-panel-small r2-tech-panel');
      panel.appendChild(A.el('div', { cls: 'r2-tech-h', text: '当前研究' }));
      let info = null;
      try {
        info = typeof T.currentResearch === 'function' ? T.currentResearch() : null;
      } catch (err) {
        console.error('[r2.screen.tech] currentResearch 失败', err);
        panel.appendChild(A.el('div', { cls: 'r2-tech-line r2-admin-err', text: '读取当前研究失败：' + String(err && err.message ? err.message : err) }));
        return panel;
      }
      if (!info) {
        panel.appendChild(A.el('div', { cls: 'r2-tech-line', text: '没有进行中的研究。在左侧选择可研究的节点，查看详情后开始研究。' }));
        return panel;
      }
      panel.appendChild(A.el('div', { cls: 'r2-tech-line r2-tech-strong', text: info.name + '（' + (info.tierLabel || ('T' + info.tier)) + '）' }));
      const bar = A.progressBar(info.progress || 0);
      panel.appendChild(bar.el);
      const liveText = A.el('div', { cls: 'r2-tech-line' });
      liveBars.push({ bar: bar, text: liveText });
      panel.appendChild(liveText);
      const update = function (cur) {
        if (!cur) return;
        bar.set(cur.progress || 0);
        liveText.textContent = '进度 ' + A.pct(cur.progress || 0) + ' · 剩余 ' + A.fmtNum(cur.remainingDays) + ' 天' +
          '（第 ' + A.fmtNum(cur.startDay) + ' 天 → 第 ' + A.fmtNum(cur.endDay) + ' 天）';
      };
      update(info);
      panel.appendChild(A.el('div', {
        cls: 'r2-tech-line',
        text: '投入研究数据：' + (info.dataItem ? A.itemName(info.dataItem) + ' ×' + info.dataCount : '无') +
          '（已扣除） · 电力：' + (info.powerCost || 0) +
          (info.powerSpent ? '（已扣 ' + info.powerSpent + '，来源 ' + String(info.powerSource || '') + '）' : ''),
      }));
      panel.appendChild(A.el('div', { cls: 'r2-tech-row' }, [
        A.button('取消研究', doCancel, { title: '退回已扣的研究数据与电力（空间不足时拒绝取消）' }),
      ]));
      return panel;
    }

    /** 节点详情面板。 */
    function buildDetailPanel() {
      const panel = A.div('r2-panel r2-tech-detail');
      const n = state.selected ? nodeMap[state.selected] : null;
      if (!n) {
        panel.appendChild(A.el('div', { cls: 'r2-tech-h', text: '节点详情' }));
        panel.appendChild(A.el('div', { cls: 'r2-tech-line', text: '点击左侧任一节点查看前置、消耗与解锁内容。' }));
        panel.appendChild(A.el('div', {
          cls: 'r2-tech-line r2-muted',
          text: '已掌握 ' + nodes.filter(function (x) { return x.unlocked; }).length + ' / ' + nodes.length + ' 个节点。T1 开局自带，T2 起需要研究数据并消耗时间。',
        }));
        return panel;
      }
      const icon = A.iconSlot(A.techNodeAsset(n), n.name, 'r2-tech-detail-icon');
      panel.appendChild(A.div('r2-tech-detail-head', [
        icon,
        A.div('r2-tech-detail-title', [
          A.el('div', { cls: 'r2-tech-h', text: n.name }),
          A.el('div', { cls: 'r2-tech-line r2-muted', text: (n.tierLabel || ('T' + n.tier)) + ' · ' + A.cultureName(n.cultureKey || n.culture) + (n.leaderId ? ' · ' + n.leaderId : '') }),
        ]),
      ]));
      panel.appendChild(A.el('div', { cls: 'r2-tech-line', text: n.desc || '（该节点没有说明）' }));

      let check = null;
      try { check = typeof T.canResearch === 'function' ? T.canResearch(n.id) : null; } catch (err) { check = { ok: false, reason: '读取失败' }; }
      const stateLine = A.el('div', { cls: 'r2-tech-line r2-tech-strong' });
      if (n.unlocked) stateLine.textContent = '状态：已掌握';
      else if (n.researching) stateLine.textContent = '状态：正在研究（' + A.pct(n.progress) + '）';
      else if (check && check.ok) stateLine.textContent = '状态：可研究（' + (check.days || 0) + ' 天）';
      else stateLine.textContent = '状态：未满足 — ' + describeFailure(T, check || { reason: n.reason });
      panel.appendChild(stateLine);

      // 消耗
      panel.appendChild(A.el('div', { cls: 'r2-tech-h r2-tech-subh', text: '研究消耗' }));
      if (n.tier === 1) {
        panel.appendChild(A.el('div', { cls: 'r2-tech-line', text: 'T1 开局已掌握，不消耗研究数据与时间。' }));
      } else {
        let have = 0;
        try { have = n.dataLevel > 0 && typeof T.countItem === 'function' ? T.countItem('research_data_' + n.dataLevel) : 0; } catch (err) { have = 0; }
        panel.appendChild(A.el('div', {
          cls: 'r2-tech-line',
          text: '研究数据：' + (n.dataLevel > 0 ? A.itemName('research_data_' + n.dataLevel) + ' ×' + (n.dataCount || 0) + '（现有 ' + have + '）' : '不需要') +
            ' · 时间：' + (n.days || 0) + ' 天 · 电力：' + (n.power || 0),
        }));
      }

      // 前置节点
      if (Array.isArray(n.requires) && n.requires.length > 0) {
        panel.appendChild(A.el('div', { cls: 'r2-tech-h r2-tech-subh', text: '前置科技' }));
        const ul = A.el('ul', { cls: 'r2-tech-list' });
        for (const req of n.requires) {
          let ok = false;
          try { ok = typeof T.isUnlocked === 'function' && T.isUnlocked(req); } catch (err) { ok = false; }
          ul.appendChild(A.el('li', { text: (ok ? '已掌握：' : '未掌握：') + nodeName(T, req) }));
        }
        panel.appendChild(ul);
      }

      // 前置建筑
      if (Array.isArray(n.requiresBuildings) && n.requiresBuildings.length > 0) {
        panel.appendChild(A.el('div', { cls: 'r2-tech-h r2-tech-subh', text: '前置建筑' }));
        const ul = A.el('ul', { cls: 'r2-tech-list' });
        for (const bt of n.requiresBuildings) {
          const count = builtCount(T, bt);
          ul.appendChild(A.el('li', { text: A.itemName(bt) + (count > 0 ? '（已建成 ' + count + ' 座）' : '（未建成）') }));
        }
        panel.appendChild(ul);
      }

      // 解锁内容
      const u = n.unlocks || {};
      const unlockParts = [];
      if (Array.isArray(u.buildings) && u.buildings.length) unlockParts.push('建筑：' + u.buildings.map(function (id) { return A.itemName(id); }).join('、'));
      if (Array.isArray(u.hulls) && u.hulls.length) unlockParts.push('船体：' + u.hulls.map(function (id) { return A.itemName(id); }).join('、'));
      if (Array.isArray(u.modules) && u.modules.length) unlockParts.push('模块：' + u.modules.map(function (id) { return A.itemName(id); }).join('、'));
      if (Array.isArray(u.recipes) && u.recipes.length) unlockParts.push('配方：' + u.recipes.map(function (id) { return A.itemName(id); }).join('、'));
      if (Array.isArray(u.victoryProjects) && u.victoryProjects.length) unlockParts.push('胜利项目：' + u.victoryProjects.join('、'));
      if (Array.isArray(u.special) && u.special.length) unlockParts.push('特殊：' + u.special.join('、'));
      if (u.towerTiers && typeof u.towerTiers === 'object') {
        const tt = Object.keys(u.towerTiers).map(function (k) { return A.itemName(k) + ' → ' + u.towerTiers[k] + ' 级'; });
        if (tt.length) unlockParts.push('塔体：' + tt.join('、'));
      }
      if (u.towerTier) unlockParts.push('塔体等级：' + u.towerTier);
      const levelParts = [];
      if (u.researchStationLevel) levelParts.push('研究站 ' + u.researchStationLevel + ' 级');
      if (u.assemblerLevel) levelParts.push('装配厂 ' + u.assemblerLevel + ' 级');
      if (u.refineryLevel) levelParts.push('精炼炉 ' + u.refineryLevel + ' 级');
      if (u.energyLevel) levelParts.push('能源设施 ' + u.energyLevel + ' 级');
      if (levelParts.length) unlockParts.push(levelParts.join('、'));
      panel.appendChild(A.el('div', { cls: 'r2-tech-h r2-tech-subh', text: '解锁内容' }));
      if (unlockParts.length === 0) panel.appendChild(A.el('div', { cls: 'r2-tech-line', text: '无建筑/船体/模块解锁（可能只提供数值效果）。' }));
      for (const part of unlockParts) panel.appendChild(A.el('div', { cls: 'r2-tech-line', text: part }));

      // 效果
      const effects = n.effects && typeof n.effects === 'object' ? Object.keys(n.effects) : [];
      if (effects.length > 0) {
        panel.appendChild(A.el('div', { cls: 'r2-tech-h r2-tech-subh', text: '效果' }));
        panel.appendChild(A.el('div', { cls: 'r2-tech-line', text: effects.map(function (k) { return k + ' +' + n.effects[k]; }).join(' · ') }));
      }

      // 操作
      const actionRow = A.div('r2-tech-row r2-tech-actions');
      if (n.unlocked) {
        actionRow.appendChild(A.el('span', { cls: 'r2-tech-line', text: '已掌握，无需研究。' }));
      } else if (n.researching) {
        const info = (function () {
          try { return typeof T.currentResearch === 'function' ? T.currentResearch() : null; } catch (err) { return null; }
        })();
        if (info) {
          const bar = A.progressBar(info.progress || 0);
          actionRow.appendChild(bar.el);
          const liveText = A.el('span', { cls: 'r2-tech-line' });
          liveBars.push({ bar: bar, text: liveText });
          const update = function (cur) {
            if (!cur) return;
            bar.set(cur.progress || 0);
            liveText.textContent = '剩余 ' + A.fmtNum(cur.remainingDays) + ' 天 · ' + A.pct(cur.progress || 0);
          };
          update(info);
          actionRow.appendChild(liveText);
        }
        actionRow.appendChild(A.button('取消研究', doCancel));
      } else {
        const can = !!(check && check.ok);
        const startBtn = A.button('开始研究', function () { doStart(n.id); }, {
          disabled: !can,
          title: can ? '消耗研究数据与电力并开始研究' : A.reasonText(check && check.reason),
        });
        actionRow.appendChild(startBtn);
        if (!can) {
          actionRow.appendChild(A.el('span', { cls: 'r2-tech-line', text: '不可研究：' + describeFailure(T, check || { reason: n.reason }) }));
        }
      }
      panel.appendChild(actionRow);

      return panel;
    }

    /** 研究数据与生产目标面板。 */
    function buildStockPanel() {
      const panel = A.div('r2-panel-small r2-tech-panel');
      panel.appendChild(A.el('div', { cls: 'r2-tech-h', text: '研究数据库存' }));
      let stock = null;
      try {
        stock = typeof T.researchDataStock === 'function' ? T.researchDataStock() : null;
      } catch (err) {
        stock = null;
      }
      if (!stock) {
        panel.appendChild(A.el('div', { cls: 'r2-tech-line', text: '读取研究数据库存失败。' }));
      } else {
        for (let lv = 1; lv <= 5; lv += 1) {
          const id = 'research_data_' + lv;
          const row = A.div('r2-tech-stockrow', [
            A.iconSlot('items/research_data.png', A.itemName(id), 'r2-tech-stockicon'),
            A.el('span', { cls: 'r2-tech-line', text: A.itemName(id) + ' ×' + (stock[id] || 0) }),
          ]);
          panel.appendChild(row);
        }
      }
      // 研究站生产目标（研究站只产当前选定的等级）
      if (typeof T.setResearchDataLevel === 'function' && typeof T.maxResearchDataLevel === 'function') {
        let max = 1;
        let current = 1;
        try {
          max = T.maxResearchDataLevel();
          current = typeof T.getSelectedResearchDataLevel === 'function' ? T.getSelectedResearchDataLevel() : 1;
        } catch (err) { max = 1; current = 1; }
        panel.appendChild(A.el('div', { cls: 'r2-tech-h r2-tech-subh', text: '研究站生产目标（最高 ' + max + ' 级）' }));
        const row = A.div('r2-tech-row');
        for (let lv = 1; lv <= max; lv += 1) {
          row.appendChild(A.el('button', {
            cls: 'r2-tab' + (lv === current ? ' active' : ''),
            text: '数据 ' + A.itemName('research_data_' + lv).replace('研究数据 ', ''),
            attrs: { type: 'button', 'aria-pressed': lv === current ? 'true' : 'false' },
            title: '让研究站只生产 ' + A.itemName('research_data_' + lv),
            onClick: function () {
              let res;
              try { res = T.setResearchDataLevel(lv); } catch (err) { res = { ok: false, reason: String(err && err.message ? err.message : err) }; }
              if (res && res.ok) setMessage('研究站生产目标已设为 ' + A.itemName('research_data_' + lv), 'ok');
              else setMessage('无法切换研究数据等级：' + A.reasonText(res && res.reason), 'err');
              refreshAll();
            },
          }));
        }
        panel.appendChild(row);
        panel.appendChild(A.el('div', { cls: 'r2-tech-line r2-muted', text: '研究站只生产当前选定的研究数据；升级研究站可解锁更高级。' }));
      }
      try {
        if (typeof T.inventorySource === 'function') {
          const src = T.inventorySource();
          const srcText = src === 'r1_containers' ? 'R1 建筑容器' : String(src);
          panel.appendChild(A.el('div', { cls: 'r2-tech-line r2-muted', text: '库存来源：' + srcText }));
        }
      } catch (err) { /* 忽略 */ }
      return panel;
    }

    /** 重画右侧（当前研究、详情、库存）。 */
    function renderRight() {
      liveBars = [];
      A.clear(rightScroll);
      rightScroll.appendChild(buildCurrentPanel());
      rightScroll.appendChild(buildDetailPanel());
      rightScroll.appendChild(buildStockPanel());
    }

    function renderDetail() {
      // 只替换详情面板，避免整块右侧重建造成滚动跳动；简化处理：重建右侧但保留滚动位置。
      const top = rightScroll.scrollTop;
      renderRight();
      rightScroll.scrollTop = top;
    }

    /** 全量刷新（节流事件/操作后调用）。 */
    function refreshAll() {
      reloadNodes();
      renderHead();
      renderTabs();
      renderList();
      renderRight();
    }

    /** tick：只更新进度条和剩余天数，不重建 DOM；研究完成或变化时再触发全量刷新。 */
    function lightTick() {
      let info = null;
      try {
        info = typeof T.currentResearch === 'function' ? T.currentResearch() : null;
      } catch (err) {
        return;
      }
      if (!info) {
        // 若之前有研究（有 liveBars）而现在没了，说明刚完成/取消；交给事件或这里做一次刷新。
        if (liveBars.length > 0) refreshAll();
        return;
      }
      if (liveBars.length === 0) return;
      for (const live of liveBars) {
        if (live.bar) live.bar.set(info.progress || 0);
        if (live.text && live.text.isConnected !== false) {
          live.text.textContent = '进度 ' + A.pct(info.progress || 0) + ' · 剩余 ' + A.fmtNum(info.remainingDays) + ' 天' +
            '（第 ' + A.fmtNum(info.startDay) + ' 天 → 第 ' + A.fmtNum(info.endDay) + ' 天）';
        }
      }
    }

    refreshAll();
    status.set(state.message.text, state.message.kind);

    stopEvents = A.watch(FULL_EVENTS, function () {
      refreshAll();
    }, 180);
    stopTick = A.watch(['tick'], function () {
      lightTick();
    }, 250);

    return function stop() {
      if (stopEvents) { stopEvents(); stopEvents = null; }
      if (stopTick) { stopTick(); stopTick = null; }
      liveBars = [];
    };
  }

  /** 屏幕入口：离开旧挂载再挂新挂载。 */
  function render(rootEl, arg) {
    if (dispose) {
      try { dispose(); } catch (err) { /* 忽略 */ }
      dispose = null;
    }
    dispose = mount(rootEl, arg || {});
  }

  R2.ui.register(SCREEN, {
    label: '科技树',
    order: 20,
    render: render,
    leave: function () {
      if (dispose) {
        try { dispose(); } catch (err) { /* 忽略 */ }
        dispose = null;
      }
    },
  });
})();
