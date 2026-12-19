// @ts-check
// [模块职责] R2 贸易市场全屏界面（screen id: market，导航 order 70）：全局交易池、能量块货币、常见生产物资价格与
//   近期涨跌、买入/卖出（真实 R2.world 市场 API）；过滤/拒绝科技、研究数据、数据库核心、船体模块。
// [公开接口] R2.ui.register('market', { label:'贸易市场', order:70, render(root,arg), leave() })。
// [依赖] js/r2/r2-admin-kit.js、r2-shell.js；运行时 R2.world 的 hasGame/playerLeader/marketGoods/marketHistory/
//   marketBuy/marketSell/resources/commStations/hasCommStation/canDiplomacy 等；R1 dss.build 仅用于通讯站检查。
// [子屏幕] 事件节流刷新；leave() 退订监听。
(function () {
  'use strict';
  const R2 = (globalThis.R2 = globalThis.R2 || {});
  const A = R2.ui && R2.ui.admin;
  if (!A) {
    console.error('[r2.screen.market] 缺少 js/r2/r2-admin-kit.js，贸易市场界面不加载');
    return;
  }

  const SCREEN = 'market';
  const EVENTS = [
    'r2_world_market',
    'r2_world_proposals',
    'r2_world_start',
    'r2_world_tick',
    'r2_world_month',
    'r2_world_alert',
    'r2_world_victory',
    'r2_world_comm_station',
    'day',
    'month',
    'newgame',
    'load',
    'boot',
    'build',
    'buildready',
    'unbuild',
  ];

  let dispose = null;

  /** 禁止交易的物品：科技/研究数据/数据库核心/船体模块；能量块是货币也不作为商品。 */
  function isForbiddenGood(id) {
    if (typeof id !== 'string' || id === '') return true;
    if (id === 'energy_block') return true;
    if (id === 'db_core' || id === 'database_core') return true;
    if (/^research_data_/.test(id)) return true;
    if (/^hull_/.test(id) || /^module_/.test(id)) return true;
    if (/^(tech|technology|research|blueprint|database)/.test(id)) return true;
    return false;
  }

  function leaderName(W, id) {
    try {
      if (W && typeof W.leaderInfo === 'function') {
        const info = W.leaderInfo(id);
        if (info && info.name) return info.name;
      }
    } catch (err) { /* 忽略 */ }
    return String(id);
  }

  function marketReason(res) {
    const r = res || {};
    let text = A.reasonText(r.reason);
    if (r.reason === 'missing_items') {
      text = '物品不足' + (r.missing ? '（' + A.itemName(r.missing) + '：需要 ' + r.need + '，现有 ' + r.have + '）' : '');
    } else if (r.reason === 'no_room') {
      text = '仓储空间不足';
    } else if (r.reason === 'not_tradable' || r.reason === 'forbidden_item') {
      text = '该物品不参与市场交易';
    } else if (r.reason === 'no_comm_station') {
      text = '需要至少一座通讯站才能交易';
    } else if (r.reason === 'bad_quantity') {
      text = '数量无效（需为正整数）';
    }
    return text;
  }

  /**
   * 挂载市场屏幕。返回清理函数。
   * @param {HTMLElement} rootEl
   */
  function mount(rootEl) {
    const W0 = A.world();
    if (!W0 || typeof W0.hasGame !== 'function' || typeof W0.playerLeader !== 'function' ||
        typeof W0.marketGoods !== 'function' || typeof W0.marketBuy !== 'function' || typeof W0.marketSell !== 'function') {
      const actions = [{ label: '刷新', onClick: function () { R2.ui.show(SCREEN); } }];
      const back = A.backTarget();
      if (back) actions.push({ label: back.label, onClick: function () { A.go(back.id); } });
      A.notice(rootEl, {
        title: '贸易市场',
        subtitle: '世界模块未就绪',
        lines: [
          '世界模块未就绪：R2.world 的市场接口尚未加载。',
          '需要 js/r2/r2-world-data.js 与 js/r2/r2-world.js 的 marketGoods / marketBuy / marketSell。',
          '模块接入后点击“刷新”即可使用。',
        ],
        actions: actions,
      });
      return function stop() { /* 说明页无监听 */ };
    }

    const state = {
      message: { text: '', kind: '' },
      qty: Object.create(null),
    };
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
      const wrap = A.div('r2-admin r2-market');
      status = A.statusBar();
      head = A.header('贸易市场', '', [
        {
          label: '刷新',
          title: '重新读取市场行情与库存',
          onClick: function () {
            refreshAll();
            setMessage('已刷新市场行情', 'ok');
          },
        },
      ]);
      const target = A.backTarget();
      if (target) head.tools.appendChild(A.button(target.label, function () { A.go(target.id); }, { title: '关闭市场并返回' }));
      contentEl = A.div('r2-market-content r2-admin-scroll');
      wrap.appendChild(head.el);
      wrap.appendChild(contentEl);
      wrap.appendChild(status.el);
      rootEl.appendChild(wrap);
      skeletonBuilt = true;
    }

    function doTrade(side, itemId) {
      const W = A.world();
      if (!W) { setMessage('世界模块未就绪', 'err'); return; }
      if (isForbiddenGood(itemId)) { setMessage('该物品不参与市场交易', 'err'); return; }
      const player = W.playerLeader();
      const raw = state.qty[itemId] !== undefined ? state.qty[itemId] : '1';
      const qty = Number(raw);
      if (!Number.isInteger(qty) || qty <= 0 || qty > 99999) {
        setMessage('数量无效：请输入 1–99999 的整数', 'err');
        return;
      }
      const fn = side === 'buy' ? W.marketBuy : W.marketSell;
      let res;
      try {
        res = fn(player, itemId, qty);
      } catch (err) {
        setMessage((side === 'buy' ? '买入' : '卖出') + '出错：' + String(err && err.message ? err.message : err), 'err');
        refreshAll();
        return;
      }
      if (!res || res.ok === false) {
        setMessage((side === 'buy' ? '买入' : '卖出') + '失败：' + marketReason(res || {}), 'err');
      } else if (side === 'buy') {
        setMessage('买入 ' + A.itemName(itemId) + ' ×' + qty + '，花费 ' + res.paid + ' 能量块（成交价 ' + res.price + '，新价 ' + res.newPrice + '）', 'ok');
      } else {
        setMessage('卖出 ' + A.itemName(itemId) + ' ×' + qty + '，获得 ' + res.gained + ' 能量块（成交价 ' + res.price + '，新价 ' + res.newPrice + '）', 'ok');
      }
      refreshAll();
    }

    function trendText(item, history) {
      const price = Number(item.price);
      const parts = [];
      if (Number.isFinite(price) && Number(item.base) > 0) {
        const pct = ((price - Number(item.base)) / Number(item.base)) * 100;
        parts.push('较基准 ' + (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%');
      }
      let last = null;
      for (const t of history) {
        if (t && t.itemId === item.id) last = t;
      }
      if (last && Number(last.price) > 0) {
        const pct = ((price - Number(last.price)) / Number(last.price)) * 100;
        parts.push('较上次成交 ' + (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%');
      } else {
        parts.push('暂无近期成交');
      }
      if (Number.isFinite(Number(item.pressure))) {
        const p = Number(item.pressure) * 100;
        if (Math.abs(p) >= 0.05) parts.push('交易压力 ' + (p >= 0 ? '+' : '') + p.toFixed(1) + '%');
      }
      return parts.join(' · ');
    }

    function renderContent(W, player, goods, history, resources, gate) {
      const top = contentEl.scrollTop;
      A.clear(contentEl);
      const canTrade = gate.ok && !(typeof W.gameOver === 'function' && W.gameOver());
      const energy = Number(resources.energy_block || 0);

      // 概览/说明
      const info = A.div('r2-panel-small r2-market-panel');
      info.appendChild(A.el('div', { cls: 'r2-market-h', text: '全局交易池' }));
      info.appendChild(A.el('div', {
        cls: 'r2-market-line',
        text: '当前玩家：' + leaderName(W, player) + ' · 你的能量块：' + energy + ' · 通讯站：世界层 ' + gate.world + ' 座 / R1 已建成 ' + gate.r1 + ' 座',
      }));
      info.appendChild(A.el('div', {
        cls: 'r2-market-line',
        text: '货币：能量块。市场买卖常见生产物资，价格随近期玩家与 AI 交易波动。',
      }));
      info.appendChild(A.el('div', {
        cls: 'r2-market-line r2-muted',
        text: '不出售：科技、研究数据、数据库核心、船体模块；能量块本身是货币，不作为普通商品。',
      }));
      if (!gate.ok) {
        info.appendChild(A.el('div', { cls: 'r2-market-line r2-admin-err', text: '你没有通讯站：市场行情可查看，但买卖会被世界层拒绝（需要至少一座通讯站）。' }));
      }
      if (typeof W.gameOver === 'function' && W.gameOver()) {
        info.appendChild(A.el('div', { cls: 'r2-market-line r2-admin-err', text: '对局已经结束，市场停止交易。' }));
      }
      contentEl.appendChild(info);

      // 商品
      const panel = A.div('r2-panel-small r2-market-panel');
      panel.appendChild(A.el('div', { cls: 'r2-market-h', text: '可交易物资（' + goods.length + '）' }));
      if (goods.length === 0) {
        panel.appendChild(A.el('div', { cls: 'r2-market-line', text: '市场没有可交易物资（API 返回为空，或全部被过滤）。' }));
      }
      for (const g of goods) {
        const row = A.div('r2-market-row');
        const ic = A.iconSlot(A.itemAsset(g.id), g.name || A.itemName(g.id), 'r2-market-icon');
        if (ic) row.appendChild(ic);
        const main = A.div('r2-market-main');
        main.appendChild(A.el('div', {
          cls: 'r2-market-name',
          text: (g.name || A.itemName(g.id)) + '　当前价 ' + A.fmtNum(g.price) + ' 能量块（基准 ' + A.fmtNum(g.base) + '）　持有 ' + (Number(resources[g.id]) || 0),
        }));
        main.appendChild(A.el('div', { cls: 'r2-market-line r2-muted', text: '近期涨跌：' + trendText(g, history) }));
        row.appendChild(main);

        const controls = A.div('r2-market-controls');
        const input = A.el('input', {
          cls: 'r2-market-qty',
          attrs: { type: 'number', min: 1, max: 99999, step: 1, 'aria-label': (g.name || g.id) + ' 交易数量' },
        });
        input.value = state.qty[g.id] !== undefined ? state.qty[g.id] : '1';
        input.addEventListener('input', function () { state.qty[g.id] = input.value; });
        controls.appendChild(input);
        const buyBtn = A.button('买入', function () { doTrade('buy', g.id); }, {
          disabled: !canTrade,
          title: !gate.ok ? '需要至少一座通讯站' : (!canTrade ? '对局已结束' : '用能量块买入'),
        });
        const sellBtn = A.button('卖出', function () { doTrade('sell', g.id); }, {
          disabled: !canTrade,
          title: !gate.ok ? '需要至少一座通讯站' : (!canTrade ? '对局已结束' : '卖出物品换取能量块'),
        });
        controls.appendChild(buyBtn);
        controls.appendChild(sellBtn);
        row.appendChild(controls);
        panel.appendChild(row);
      }
      contentEl.appendChild(panel);

      // 近期成交
      const tradePanel = A.div('r2-panel-small r2-market-panel');
      const recent = history.slice(-10).reverse();
      tradePanel.appendChild(A.el('div', { cls: 'r2-market-h', text: '近期成交（最近 ' + recent.length + ' 笔，共 ' + history.length + ' 笔）' }));
      if (recent.length === 0) {
        tradePanel.appendChild(A.el('div', { cls: 'r2-market-line r2-muted', text: '还没有任何交易记录。' }));
      }
      for (const t of recent) {
        tradePanel.appendChild(A.el('div', {
          cls: 'r2-market-line',
          text: '第 ' + (t.day || 0) + ' 天 · ' + leaderName(W, t.leaderId) + (t.side === 'buy' ? ' 买入 ' : ' 卖出 ') +
            A.itemName(t.itemId) + ' ×' + (t.qty || 0) + ' @ ' + A.fmtNum(t.price),
        }));
      }
      contentEl.appendChild(tradePanel);

      contentEl.scrollTop = top;
    }

    function refreshAll() {
      const W = A.world();
      if (!W || typeof W.hasGame !== 'function') {
        renderNoticePage('贸易市场', '世界模块未就绪', ['世界模块未就绪：R2.world 尚未加载。', '需要 js/r2/r2-world-data.js 与 js/r2/r2-world.js。']);
        return;
      }
      if (!W.hasGame()) {
        renderNoticePage('贸易市场', '对局尚未开始', [
          '对局尚未开始：请先在领袖选择界面选择领袖并启程。',
          '世界层创建后，至少拥有一座通讯站才能进行市场交易。',
        ]);
        return;
      }
      const player = W.playerLeader();
      if (!player) {
        renderNoticePage('贸易市场', '尚未识别玩家', ['世界层尚未识别当前玩家领袖，请重新开始对局。']);
        return;
      }
      // 硬门禁：至少一座通讯站才允许打开贸易市场页面（R2.world 计数/接口 + R1 已建成通讯站）
      const gate = A.commStations();
      let canOpen = gate.ok;
      try {
        if (typeof W.hasCommStation === 'function') canOpen = canOpen || !!W.hasCommStation(player);
        if (typeof W.canDiplomacy === 'function') canOpen = canOpen || !!W.canDiplomacy(player);
      } catch (err) { /* 按 gate 结果处理 */ }
      if (!canOpen) {
        renderNoticePage('贸易市场', '需要通讯站', [
          '至少拥有一座通讯站，才能打开贸易市场页面。',
          '通讯站需要先研究相关科技（T3 解锁）并在母港建造。',
          '当前检查：世界层识别通讯站 ' + gate.world + ' 座，R1 已建成通讯站 ' + gate.r1 + ' 座。',
          '建成后点击“刷新”即可进入。',
        ]);
        return;
      }
      let goods = [];
      try { goods = W.marketGoods() || []; } catch (err) { goods = []; }
      if (!Array.isArray(goods)) {
        // 兼容 { goods: [...] } 形状
        if (goods && Array.isArray(goods.goods)) goods = goods.goods;
        else goods = [];
      }
      goods = goods.filter(function (g) { return g && typeof g.id === 'string' && !isForbiddenGood(g.id); });
      let history = [];
      try { history = typeof W.marketHistory === 'function' ? (W.marketHistory() || []) : []; } catch (err) { history = []; }
      if (!Array.isArray(history)) history = [];
      // 近期成交也只显示当前在售物资，避免 API 返回的战略物品（科技/研究数据/数据库核心/船体模块）出现在页面
      const allowedIds = Object.create(null);
      for (const g of goods) allowedIds[g.id] = true;
      history = history.filter(function (t) { return t && allowedIds[t.itemId] && !isForbiddenGood(t.itemId); });
      let resources = {};
      try { resources = typeof W.resources === 'function' ? (W.resources(player) || {}) : {}; } catch (err) { resources = {}; }
      const openGate = { ok: true, world: gate.world, r1: gate.r1, playerId: gate.playerId, total: gate.total };
      if (!skeletonBuilt) buildSkeleton();
      let day = 0;
      try { day = typeof dss !== 'undefined' && dss.time && typeof dss.time.day === 'number' ? dss.time.day : 0; } catch (err) { day = 0; }
      head.subEl.textContent = '玩家：' + leaderName(W, player) + ' · 第 ' + day + ' 天 · 能量块 ' + (Number(resources.energy_block) || 0);
      renderContent(W, player, goods, history, resources, openGate);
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
    label: '贸易市场',
    order: 70,
    render: render,
    leave: function () {
      if (dispose) {
        try { dispose(); } catch (err) { /* 忽略 */ }
        dispose = null;
      }
    },
  });
})();
