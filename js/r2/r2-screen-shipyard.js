// @ts-check
// [模块职责] R2 船坞全屏界面（screen id: shipyard，导航 order 30）：已解锁船体/模块图鉴、槽位与属性、
//   当前船坞建造进度、第一艘船的装配方案、缺少的船体/模块/资源提示、开始/取消组装（真实 R2.tech API）。
// [公开接口] R2.ui.register('shipyard', { label:'船坞', order:30, render(root,arg), leave() })。render 可选 arg.hull 预选船体。
// [依赖] js/r2/r2-admin-kit.js、r2-shell.js；运行时 R2.tech 的 listHulls/listModules/listShipModules/listAssemblies/
//   getAssembly/startAssembly(startShipBuild/buildShip)/cancelAssembly/canAssemble/assemblyCost/shipStats/countItem/
//   hullUnlockNodes/moduleUnlockNodes/isBuildingUnlocked/buildingUnlockNodes；R1 dss.build/dss.recipe 只读查询。
// [子屏幕] 事件节流全量刷新；'tick' 只更新进度条；leave() 退订全部监听。
(function () {
  'use strict';
  const R2 = (globalThis.R2 = globalThis.R2 || {});
  const A = R2.ui && R2.ui.admin;
  if (!A) {
    console.error('[r2.screen.shipyard] 缺少 js/r2/r2-admin-kit.js，船坞界面不加载');
    return;
  }

  const SCREEN = 'shipyard';
  const SLOT_LABEL = { engine: '引擎', weapon: '武器', defense: '防御', function: '功能' };
  const SLOT_ORDER = ['engine', 'weapon', 'defense', 'function'];
  const FULL_EVENTS = [
    'r2_assembly_start',
    'r2_assembly_cancel',
    'r2_ship_built',
    'r2_ship_removed',
    'r2_research_done',
    'r2_world_tech',
    'r2_world_start',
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

  function nodeName(T, id) {
    try {
      const n = T.getNode ? T.getNode(id) : null;
      return n && n.name ? n.name : String(id);
    } catch (err) {
      return String(id);
    }
  }

  function nodeNames(T, ids) {
    if (!Array.isArray(ids) || ids.length === 0) return '';
    return ids.map(function (id) { return nodeName(T, id); }).join('、');
  }

  function ensurePlayer(T) {
    try {
      const p = typeof T.getPlayer === 'function' ? T.getPlayer() : null;
      const W = A.world();
      let worldLeader = null;
      if (W && typeof W.playerLeader === 'function') worldLeader = W.playerLeader();
      if (!worldLeader && R2.state && R2.state.leader) worldLeader = R2.state.leader;
      if (!worldLeader) return;
      if (!p || p.leaderId !== worldLeader) {
        if (typeof T.setPlayer === 'function') T.setPlayer(worldLeader);
      } else if (!p.culture && typeof T.setPlayer === 'function') {
        T.setPlayer(p.leaderId);
      }
    } catch (err) {
      console.warn('[r2.screen.shipyard] 同步玩家失败', err);
    }
  }

  function playerLabel(T) {
    let p = null;
    try { p = typeof T.getPlayer === 'function' ? T.getPlayer() : null; } catch (err) { p = null; }
    if (!p || (!p.leaderId && !p.culture)) return '玩家：尚未识别';
    let name = p.leaderId || '';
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

  /** 界面里给船体/模块解锁失败原因加上解锁节点。 */
  function unlockReason(res) {
    const r = res || {};
    return A.reasonText(r.reason);
  }

  /** 船体/模块的装配厂制造配方信息。 */
  function recipeInfo(itemId, def) {
    let recipe = def && def.recipe ? def.recipe : null;
    let days = recipe && recipe.days !== undefined ? recipe.days : null;
    let cost = recipe && recipe.in ? recipe.in : null;
    let name = recipe && recipe.name ? recipe.name : '';
    if (!cost && def && def.cost) cost = def.cost;
    if (days === null && def && def.recipeDays !== undefined) days = def.recipeDays;
    if (!name && def && def.name) name = '制造' + def.name;
    return { name: name, cost: cost || null, days: days };
  }

  function costText(cost) {
    if (!cost || typeof cost !== 'object') return '（配方未登记）';
    const parts = Object.keys(cost).map(function (k) { return A.itemName(k) + '×' + cost[k]; });
    return parts.length ? parts.join('、') : '（无原料）';
  }

  function mountNotice(rootEl, arg, lines) {
    const actions = [{ label: '刷新', onClick: function () { R2.ui.show(SCREEN, arg); } }];
    const back = A.backTarget();
    if (back) actions.push({ label: back.label, onClick: function () { A.go(back.id); } });
    A.notice(rootEl, { title: '船坞', subtitle: '船体与模块组装', lines: lines, actions: actions });
    return function stop() { /* 说明页无监听 */ };
  }

  /**
   * 挂载船坞屏幕。返回清理函数。
   * @param {HTMLElement} rootEl
   * @param {{hull?: string}} arg
   */
  function mount(rootEl, arg) {
    const T = A.tech();
    const startFn = T && (T.startAssembly || T.startShipBuild || T.buildShip);
    if (!T || typeof T.listHulls !== 'function' || typeof T.listModules !== 'function' || typeof startFn !== 'function') {
      return mountNotice(rootEl, arg, [
        '船坞组装模块未就绪：需要 R2.tech 的 listHulls / listModules / startAssembly（别名 startShipBuild、buildShip）。',
        '请确认 js/r2/r2-tech-shipyard.js 已由页面加载。',
        '模块接入后点击“刷新”即可使用。',
      ]);
    }
    ensurePlayer(T);

    const state = {
      hullId: arg && typeof arg.hull === 'string' ? arg.hull : null,
      userPickedHull: false,
      picked: [],
      yardKey: null,
      message: { text: '', kind: '' },
    };

    let hulls = [];
    let modules = [];
    let ships = [];
    let yards = [];
    let hullMap = Object.create(null);
    let moduleMap = Object.create(null);
    let loadErrors = [];
    let stopEvents = null;
    let stopTick = null;
    let liveBars = [];
    let liveYardBars = [];

    A.clear(rootEl);
    A.setPaper(rootEl);
    const wrap = A.div('r2-admin r2-ship');
    const status = A.statusBar();
    const back = A.backTarget();

    const head = A.header('船坞', '', [
      {
        label: '刷新',
        title: '重新读取船体、模块、船坞与组装进度',
        onClick: function () {
          refreshAll();
          setMessage('已刷新船坞状态', 'ok');
        },
      },
    ]);
    if (back) {
      head.tools.appendChild(A.button(back.label, function () {
        if (!A.go(back.id)) setMessage('返回目标尚未接入', 'err');
      }, { title: '关闭船坞并返回' }));
    }

    const leftScroll = A.div('r2-ship-left r2-admin-scroll');
    const rightScroll = A.div('r2-ship-right r2-admin-scroll');
    const body = A.div('r2-admin-body', [leftScroll, rightScroll]);
    wrap.appendChild(head.el);
    wrap.appendChild(body);
    wrap.appendChild(status.el);
    rootEl.appendChild(wrap);

    function setMessage(text, kind) {
      state.message = { text: text || '', kind: kind || '' };
      status.set(state.message.text, state.message.kind);
    }

    // ———————————————————— 基础查询 ————————————————————
    function countItem(itemId) {
      let n = 0;
      try {
        if (typeof T.countItem === 'function') n = Number(T.countItem(itemId)) || 0;
      } catch (err) {
        n = 0;
      }
      if (!n && typeof dss !== 'undefined' && dss.item && dss.build && typeof dss.build.list === 'function') {
        try {
          for (const e of dss.build.list()) {
            if (e && e.obj && e.obj.inv && Array.isArray(e.obj.inv.items)) {
              n += dss.item.count(e.obj.inv, itemId);
            }
          }
        } catch (err) { /* 忽略 */ }
      }
      return n;
    }

    function currentHull() {
      return state.hullId ? hullMap[state.hullId] || null : null;
    }

    function unlockNodesForHull(hull) {
      try {
        if (hull && typeof T.hullUnlockNodes === 'function') {
          const ids = T.hullUnlockNodes(hull.id);
          if (Array.isArray(ids)) return ids;
        }
      } catch (err) { /* 忽略 */ }
      return [];
    }

    function unlockNodesForModule(mod) {
      try {
        if (mod && typeof T.moduleUnlockNodes === 'function') {
          const ids = T.moduleUnlockNodes(mod.id);
          if (Array.isArray(ids)) return ids;
        }
      } catch (err) { /* 忽略 */ }
      return [];
    }

    function slotCounts(hull) {
      const counts = { engine: 0, weapon: 0, defense: 0, function: 0 };
      if (hull && Array.isArray(hull.slotLayout)) {
        for (const s of hull.slotLayout) if (counts[s] !== undefined) counts[s] += 1;
      } else if (hull && hull.slots) {
        for (const s of SLOT_ORDER) counts[s] = hull.slots[s] || 0;
      }
      return SLOT_ORDER.filter(function (s) { return counts[s] > 0; }).map(function (s) { return SLOT_LABEL[s] + '×' + counts[s]; }).join('、');
    }

    function statsLine(hullId) {
      let st = null;
      try {
        if (typeof T.shipStats === 'function') st = T.shipStats(hullId, []);
      } catch (err) { st = null; }
      if (!st) return '属性：读取失败';
      return '盾 ' + A.fmtNum(st.maxShield) + ' · 甲 ' + A.fmtNum(st.maxArmor) +
        ' · 速度 ' + A.fmtNum(st.speed) + ' · 燃料 ' + A.fmtNum(st.fuel) +
        ' · 货舱 ' + A.fmtNum(st.cargo) + ' · 扫描 ' + A.fmtNum(st.scan);
    }

    function availableModules(slot) {
      return modules.filter(function (m) {
        return m.slot === slot && m.unlocked && m.ship !== false;
      });
    }

    function defaultPicks(hull) {
      const counts = { engine: 0, weapon: 0, defense: 0, function: 0 };
      const picks = [];
      if (!hull || !Array.isArray(hull.slotLayout)) return picks;
      for (const slot of hull.slotLayout) {
        const list = availableModules(slot);
        if (list.length === 0) picks.push('');
        else picks.push(list[Math.min(counts[slot], list.length - 1)].id);
        counts[slot] = (counts[slot] || 0) + 1;
      }
      return picks;
    }

    function sanitizePicks(hull) {
      if (!hull || !hull.unlocked || !Array.isArray(hull.slotLayout)) return [];
      const counts = { engine: 0, weapon: 0, defense: 0, function: 0 };
      const picks = [];
      for (let i = 0; i < hull.slotLayout.length; i += 1) {
        const slot = hull.slotLayout[i];
        const list = availableModules(slot);
        let id = state.picked[i];
        if (!list.some(function (m) { return m.id === id; })) {
          id = list.length ? list[Math.min(counts[slot], list.length - 1)].id : '';
        }
        picks.push(id);
        counts[slot] = (counts[slot] || 0) + 1;
      }
      return picks;
    }

    function designOf() {
      const hull = currentHull();
      if (!hull || !hull.unlocked) return { hullId: state.hullId || null, moduleIds: [] };
      return { hullId: hull.id, moduleIds: state.picked.filter(function (x) { return typeof x === 'string' && x !== ''; }) };
    }

    function findYards() {
      const out = [];
      if (typeof dss === 'undefined' || !dss.build || typeof dss.build.list !== 'function') return out;
      let rows = [];
      try { rows = dss.build.list(); } catch (err) { return out; }
      for (const e of rows) {
        if (!e || typeof e.type !== 'string') continue;
        let isYard = e.type === 'shipyard' || e.type.indexOf('shipyard_') === 0;
        if (!isYard && typeof T.shipyardAt === 'function') {
          try { isYard = !!T.shipyardAt({ block: e.block, x: e.x, y: e.y }); } catch (err) { isYard = false; }
        }
        if (!isYard) continue;
        const addr = { block: e.block, x: e.x, y: e.y };
        let built = false;
        let working = false;
        try {
          built = typeof dss.build.isBuilt === 'function' && dss.build.isBuilt(addr);
          working = typeof dss.build.isWorking === 'function' && dss.build.isWorking(addr);
        } catch (err) { /* 忽略 */ }
        out.push({ entry: e, addr: addr, key: e.block + ',' + e.x + ',' + e.y, built: built, working: working });
      }
      return out;
    }

    function selectedYard() {
      if (!state.yardKey) return null;
      for (const y of yards) if (y.key === state.yardKey) return y;
      return null;
    }

    function yardAssembly(yard) {
      if (!yard) return null;
      try {
        if (typeof T.getAssembly === 'function') return T.getAssembly(yard.addr);
        if (typeof T.shipyardProgress === 'function') {
          const p = T.shipyardProgress(yard.addr);
          return p && typeof p === 'object' ? p : null;
        }
        if (typeof T.listAssemblies === 'function') {
          const list = T.listAssemblies() || [];
          for (const a of list) {
            const sy = a && (a.shipyard || {});
            if (sy.block === yard.addr.block && sy.x === yard.addr.x && sy.y === yard.addr.y) return a;
          }
        }
      } catch (err) {
        console.warn('[r2.screen.shipyard] 读取组装进度失败', err);
      }
      return null;
    }

    function refreshData() {
      loadErrors = [];
      try {
        hulls = T.listHulls() || [];
      } catch (err) {
        hulls = [];
        loadErrors.push('读取船体失败：' + String(err && err.message ? err.message : err));
      }
      try {
        modules = T.listModules() || [];
      } catch (err) {
        modules = [];
        loadErrors.push('读取模块失败：' + String(err && err.message ? err.message : err));
      }
      hullMap = Object.create(null);
      for (const h of hulls) hullMap[h.id] = h;
      moduleMap = Object.create(null);
      for (const m of modules) moduleMap[m.id] = m;
      try {
        ships = T.getShips ? (T.getShips() || []) : [];
      } catch (err) { ships = []; }
      yards = findYards();
      if (state.yardKey && !yards.some(function (y) { return y.key === state.yardKey; })) state.yardKey = null;
      if (!state.yardKey && yards.length > 0) {
        const built = yards.filter(function (y) { return y.built; });
        state.yardKey = (built[0] || yards[0]).key;
      }
      // 船体选择：默认第一艘已解锁的；用户手动选过就保留
      if (state.hullId && !hullMap[state.hullId]) {
        state.hullId = null;
        state.userPickedHull = false;
      }
      if (!state.hullId) {
        const unlockedHull = hulls.filter(function (h) { return h.unlocked; })[0];
        state.hullId = unlockedHull ? unlockedHull.id : (hulls[0] ? hulls[0].id : null);
        state.picked = [];
      }
      const hull = currentHull();
      if (hull && hull.unlocked) {
        state.picked = sanitizePicks(hull);
      } else {
        state.picked = [];
      }
    }

    // ———————————————————— 失败原因文案 ————————————————————
    function shipyardReason(res) {
      const r = res || {};
      let text = r.reason === 'busy' ? '当前船坞正在组装其他舰船' : A.reasonText(r.reason);
      if (r.reason === 'missing_items') {
        if (r.detail && r.detail.overflow) {
          text += '：' + Object.keys(r.detail.overflow).map(function (k) { return A.itemName(k) + '×' + r.detail.overflow[k]; }).join('、');
        }
      } else if (r.reason === 'hull_locked' && Array.isArray(r.requiredNodes)) {
        text += '：' + nodeNames(T, r.requiredNodes);
      } else if (r.reason === 'module_locked' && Array.isArray(r.moduleIds)) {
        text += '：' + r.moduleIds.map(function (id) { return A.itemName(id); }).join('、');
      } else if (r.reason === 'missing_modules' && Array.isArray(r.missingSlots)) {
        text += '：' + r.missingSlots.map(function (s) { return SLOT_LABEL[s.slot] + ' 缺 ' + (s.need - s.have) + ' 个'; }).join('、');
      } else if (r.reason === 'too_many_modules' && Array.isArray(r.overSlots)) {
        text += '：' + r.overSlots.map(function (s) { return SLOT_LABEL[s.slot] + ' 多 ' + (s.have - s.need) + ' 个'; }).join('、');
      } else if (r.reason === 'module_not_ship') {
        text += r.moduleId ? '（' + A.itemName(r.moduleId) + '）' : '';
      } else if (r.reason === 'unknown_module' && r.moduleId) {
        text += '（' + r.moduleId + '）';
      } else if (r.reason === 'unknown_hull' && r.hullId) {
        text += '（' + r.hullId + '）';
      } else if (r.reason === 'not_working' && r.site) {
        text += '';
      }
      return text;
    }

    /** 当前方案的阻塞原因（船体/槽位/资源/船坞）。 */
    function blockersFor(design, yard) {
      const out = [];
      const hull = hullMap[design.hullId];
      if (!hull) {
        out.push('尚未选择船体');
        return out;
      }
      if (!hull.unlocked) {
        const ids = unlockNodesForHull(hull);
        out.push('船体尚未解锁' + (ids.length ? '：需掌握 ' + nodeNames(T, ids) : '（当前科技无法解锁该船体）'));
        return out;
      }
      if (!Array.isArray(hull.slotLayout) || state.picked.length !== hull.slotLayout.length || state.picked.some(function (x) { return !x; })) {
        out.push('槽位尚未填满：请为每个槽位选择已解锁模块');
      }
      let cost = {};
      try {
        if (typeof T.assemblyCost === 'function') cost = T.assemblyCost(design) || {};
      } catch (err) { cost = {}; }
      const missing = [];
      for (const itemId of Object.keys(cost)) {
        const have = countItem(itemId);
        if (have < cost[itemId]) missing.push(A.itemName(itemId) + ' ×' + (cost[itemId] - have));
      }
      if (missing.length > 0) out.push('缺少物品：' + missing.join('、') + '（船体与模块物品需先在装配厂制造）');
      if (!yard) {
        out.push('没有已建成的船坞：请先解锁并建造船坞');
        return out;
      }
      if (!yard.built) out.push('当前船坞尚未建成');
      else if (!yard.working) out.push('当前船坞处于停工状态' + (A.stopText(yard.entry.obj.stop) ? '（' + A.stopText(yard.entry.obj.stop) + '）' : ''));
      else {
        const asm = yardAssembly(yard);
        if (asm) out.push('当前船坞正在组装：' + (asm.hullName || A.itemName(asm.hullId || '')) + '（' + A.pct(asm.progress) + '）');
      }
      // 进一步用真实 API 检查（会预演虫洞材料/船坞状态/任务）；缺物品细节由上面的列表负责
      if (typeof T.canAssemble === 'function') {
        let check = null;
        try { check = T.canAssemble(yard.addr, design); } catch (err) { check = { ok: false, reason: String(err && err.message ? err.message : err) }; }
        if (check && check.ok === false) {
          const reason = check.reason;
          // 缺物品与“已有组装”的提示已经在上面的列表里给出，不重复追加
          const skip = reason === 'busy' || (reason === 'missing_items' && missing.length > 0);
          if (!skip) {
            const txt = shipyardReason(check);
            if (!out.some(function (s) { return s.indexOf(txt) >= 0; })) out.push('无法开工：' + txt);
          }
        }
      }
      return out;
    }

    // ———————————————————— 操作 ————————————————————
    function selectYard(key) {
      state.yardKey = key;
      refreshAll();
    }

    function selectHull(hullId) {
      state.hullId = hullId;
      state.userPickedHull = true;
      const hull = hullMap[hullId];
      state.picked = hull && hull.unlocked ? defaultPicks(hull) : [];
      refreshAll();
    }

    function setPick(index, moduleId) {
      state.picked[index] = moduleId;
      refreshAll();
    }

    function startBuild() {
      const yard = selectedYard();
      const design = designOf();
      const fn = T.startAssembly || T.startShipBuild || T.buildShip;
      if (!yard) { setMessage('无法开始建造：没有已建成的船坞', 'err'); return; }
      if (!fn) { setMessage('无法开始建造：R2.tech 未提供 startAssembly', 'err'); return; }
      let res;
      try {
        res = fn.call(T, yard.addr, design);
      } catch (err) {
        setMessage('开始建造出错：' + String(err && err.message ? err.message : err), 'err');
        refreshAll();
        return;
      }
      if (!res || res.ok === false) {
        setMessage('无法开始建造：' + shipyardReason(res || {}), 'err');
      } else {
        setMessage('已开始组装：' + A.itemName(res.hullId) + '（' + (res.days || 0) + ' 天后完成）', 'ok');
      }
      refreshAll();
    }

    function cancelBuild(yard) {
      if (!yard) return;
      const fn = T.cancelAssembly || T.cancelShipBuild;
      if (!fn) { setMessage('无法取消：R2.tech 未提供 cancelAssembly', 'err'); return; }
      let res;
      try { res = fn.call(T, yard.addr); } catch (err) { res = { ok: false, reason: String(err && err.message ? err.message : err) }; }
      if (!res || res.ok === false) {
        setMessage('无法取消组装：' + shipyardReason(res || {}), 'err');
      } else {
        const parts = ['已取消当前组装，材料退回来源核心'];
        if (res.refunded && typeof res.refunded === 'object') {
          const t = Object.keys(res.refunded).map(function (k) { return A.itemName(k) + '×' + res.refunded[k]; }).join('、');
          if (t) parts.push('退回：' + t);
        }
        setMessage(parts.join('，'), 'ok');
      }
      refreshAll();
    }

    // ———————————————————— 面板：船坞与进度 ————————————————————
    function boxText() {
      try {
        if (typeof dss === 'undefined' || !dss.build || typeof dss.build.known !== 'function' ||
            !dss.build.known('shipyard') || typeof dss.build.field !== 'function') return '';
        const cost = dss.build.field('shipyard', 'cost');
        const days = dss.build.field('shipyard', 'days');
        const parts = [];
        if (cost && typeof cost === 'object' && Object.keys(cost).length) parts.push('造价：' + costText(cost));
        if (days) parts.push('工期：' + days + ' 天');
        return parts.join('；');
      } catch (err) {
        return '';
      }
    }

    function buildYardPanel() {
      const panel = A.div('r2-panel-small r2-ship-panel');
      panel.appendChild(A.el('div', { cls: 'r2-ship-h', text: '船坞与建造进度' }));
      if (yards.length === 0) {
        panel.appendChild(A.el('div', { cls: 'r2-ship-line', text: '尚未发现已放置的船坞（R1 建筑列表里没有 shipyard）。' }));
        let unlocked = null;
        try { if (typeof T.isBuildingUnlocked === 'function') unlocked = !!T.isBuildingUnlocked('shipyard'); } catch (err) { unlocked = null; }
        let reqNodes = [];
        try { if (typeof T.buildingUnlockNodes === 'function') reqNodes = T.buildingUnlockNodes('shipyard') || []; } catch (err) { reqNodes = []; }
        let known = false;
        try { known = typeof dss !== 'undefined' && dss.build && typeof dss.build.known === 'function' && dss.build.known('shipyard'); } catch (err) { known = false; }
        if (unlocked === null) {
          panel.appendChild(A.el('div', { cls: 'r2-ship-line', text: '无法读取船坞解锁状态（R2.tech 建筑解锁查询不可用）。' }));
        } else if (!unlocked) {
          panel.appendChild(A.el('div', {
            cls: 'r2-ship-line',
            text: '船坞尚未解锁：需要先研究科技' + (reqNodes.length ? '「' + nodeNames(T, reqNodes) + '」' : '（通常是 T2「船坞 / 第一艘船 / 基础舰船模块」）') + '。',
          }));
        } else if (!known) {
          panel.appendChild(A.el('div', { cls: 'r2-ship-line', text: '科技已解锁船坞，但船坞建筑定义尚未加载（R2.base 未就绪）。' }));
        } else {
          panel.appendChild(A.el('div', { cls: 'r2-ship-line', text: '船坞科技已解锁，但尚未建造。请在母港建造船坞。' + (boxText() ? '（' + boxText() + '）' : '') }));
        }
        const jumpNode = reqNodes[0] || 't2_shipyard_hull';
        if (R2.ui.screens && R2.ui.screens.tech) {
          panel.appendChild(A.div('r2-ship-row', [
            A.button('前往科技树查看', function () { A.go('tech', { node: jumpNode }); }, { title: '打开科技树并选中相关节点' }),
          ]));
        }
        return panel;
      }
      for (const y of yards) {
        const e = y.entry;
        const selected = y.key === state.yardKey;
        const card = A.div('r2-ship-yardcard' + (selected ? ' selected' : ''));
        const stateParts = [];
        stateParts.push(y.built ? '已建成' : '施工中');
        if (y.built && !y.working) stateParts.push('停工' + (A.stopText(e.obj.stop) ? '：' + A.stopText(e.obj.stop) : ''));
        const titleRow = A.div('r2-ship-yardhead', [
          A.el('span', { cls: 'r2-ship-strong', text: '船坞 · ' + y.addr.block + ' (' + y.addr.x + ',' + y.addr.y + ')' }),
          A.el('span', { cls: 'r2-ship-meta', text: stateParts.join(' · ') }),
        ]);
        card.appendChild(titleRow);
        if (!selected) {
          card.appendChild(A.button('设为当前船坞', function () { selectYard(y.key); }, { title: '选这个船坞作为本页的组装目标' }));
        } else {
          card.appendChild(A.el('div', { cls: 'r2-ship-line r2-ship-strong', text: '当前操作船坞' }));
        }
        const asm = yardAssembly(y);
        if (asm) {
          const modNames = Array.isArray(asm.moduleIds) ? asm.moduleIds.map(function (id) { return A.itemName(id); }).join('、') : '';
          card.appendChild(A.el('div', {
            cls: 'r2-ship-line',
            text: '正在组装：' + (asm.hullName || A.itemName(asm.hullId || '')) + (modNames ? '（' + modNames + '）' : ''),
          }));
          const bar = A.progressBar(asm.progress || 0);
          card.appendChild(bar.el);
          const liveText = A.el('div', { cls: 'r2-ship-line' });
          card.appendChild(liveText);
          const update = function (cur) {
            if (!cur) return;
            bar.set(cur.progress || 0);
            liveText.textContent = '进度 ' + A.pct(cur.progress || 0) + ' · 剩余 ' + A.fmtNum(cur.remainingDays) + ' 天' +
              '（第 ' + A.fmtNum(cur.startDay) + ' 天 → 第 ' + A.fmtNum(cur.endDay) + ' 天）';
          };
          update(asm);
          liveYardBars.push({ yard: y, bar: bar, text: liveText });
          liveBars.push({ bar: bar, text: liveText });
          card.appendChild(A.div('r2-ship-row', [
            A.button('取消组装', function () { cancelBuild(y); }, { title: '取消并把船体/模块退回来源核心（空间不足会拒绝）' }),
          ]));
        } else if (y.built && y.working) {
          card.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: '空闲：可以在下方装配方案里开始组装。' }));
        } else if (!y.built) {
          card.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: '船坞仍在施工，建成后才能组装舰船。' }));
        } else {
          card.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: '船坞处于停工状态，需先恢复运行（电力/原料等）。' }));
        }
        panel.appendChild(card);
      }
      return panel;
    }

    // ———————————————————— 面板：装配方案 ————————————————————
    function buildDesignPanel() {
      const panel = A.div('r2-panel r2-ship-design');
      const hull = currentHull();
      panel.appendChild(A.el('div', { cls: 'r2-ship-h', text: '装配方案' }));
      if (!hull) {
        panel.appendChild(A.el('div', { cls: 'r2-ship-line', text: '没有可用的船体定义（R2.tech 的船体表为空）。' }));
        return panel;
      }
      const icon = A.iconSlot(A.hullAsset(hull.id), hull.name, 'r2-ship-hull-icon');
      panel.appendChild(A.div('r2-ship-hullhead', [
        icon,
        A.div('r2-ship-hulltitle', [
          A.el('div', { cls: 'r2-ship-strong', text: hull.name + '（T' + hull.tier + ' · ' + A.cultureName(hull.cultureKey || hull.culture) + '）' }),
          A.el('div', { cls: 'r2-ship-line r2-muted', text: '槽位：' + slotCounts(hull) + ' · 组装 ' + (hull.assemblyDays || 0) + ' 天' }),
        ]),
      ]));
      panel.appendChild(A.el('div', { cls: 'r2-ship-line', text: '基础属性：' + statsLine(hull.id) }));

      if (!hull.unlocked) {
        const reqNodes = unlockNodesForHull(hull);
        panel.appendChild(A.el('div', {
          cls: 'r2-ship-line r2-ship-strong',
          text: '该船体尚未解锁' + (reqNodes.length ? '：需先掌握 ' + nodeNames(T, reqNodes) : '（当前科技无法解锁）') +
            (hull.cultureKey && hull.cultureKey !== 'shared' ? '；属于' + A.cultureName(hull.cultureKey) + '分支' : ''),
        }));
        if (R2.ui.screens && R2.ui.screens.tech && reqNodes[0]) {
          panel.appendChild(A.div('r2-ship-row', [
            A.button('前往科技树', function () { A.go('tech', { node: reqNodes[0] }); }, { title: '打开科技树并选中解锁节点' }),
          ]));
        }
        return panel;
      }

      // 每个槽位一个下拉选择（只列已解锁可装舰模块）
      const picks = state.picked;
      for (let i = 0; i < hull.slotLayout.length; i += 1) {
        const slot = hull.slotLayout[i];
        const list = availableModules(slot);
        const row = A.div('r2-ship-slotrow');
        row.appendChild(A.el('span', { cls: 'r2-ship-slotlabel', text: SLOT_LABEL[slot] + '槽' }));
        if (list.length === 0) {
          row.appendChild(A.el('span', { cls: 'r2-ship-line r2-admin-err', text: '没有已解锁的' + SLOT_LABEL[slot] + '模块，请先研究对应科技。' }));
        } else {
          const sel = A.el('select', { cls: 'r2-ship-select', attrs: { 'aria-label': SLOT_LABEL[slot] + '槽模块' } });
          // 当前选择若不在已解锁列表里，给一个“未选择”占位
          if (!picks[i]) {
            const ph = A.el('option', { text: '— 请选择 —' });
            ph.value = '';
            sel.appendChild(ph);
          }
          for (const m of list) {
            const opt = A.el('option', { text: m.name + '（T' + m.tier + '）' });
            opt.value = m.id;
            if (m.id === picks[i]) opt.selected = true;
            sel.appendChild(opt);
          }
          sel.addEventListener('change', function () { setPick(i, sel.value); });
          row.appendChild(sel);
        }
        const picked = picks[i] ? moduleMap[picks[i]] : null;
        if (picked) {
          const ic = A.iconSlot(A.moduleAsset(picked), picked.name, 'r2-ship-modicon');
          if (ic) row.appendChild(ic);
          row.appendChild(A.el('span', { cls: 'r2-ship-meta', text: '库存 ' + countItem(picked.id) }));
        }
        panel.appendChild(row);
      }

      const design = designOf();
      const slotsFilled = picks.length === hull.slotLayout.length && picks.every(function (x) { return !!x; });
      let stats = null;
      try {
        if (typeof T.shipStats === 'function') stats = T.shipStats(hull.id, design.moduleIds);
      } catch (err) { stats = null; }
      if (stats) {
        panel.appendChild(A.el('div', {
          cls: 'r2-ship-line',
          text: '当前属性：盾 ' + A.fmtNum(stats.maxShield) + ' · 甲 ' + A.fmtNum(stats.maxArmor) +
            ' · 速度 ' + A.fmtNum(stats.speed) + ' · 燃料 ' + A.fmtNum(stats.fuel) +
            ' · 货舱 ' + A.fmtNum(stats.cargo) + ' · 扫描 ' + A.fmtNum(stats.scan) +
            ' · 武器 ' + A.fmtNum(stats.weaponCount) + ' · DPS ' + A.fmtNum(stats.dps) +
            (slotsFilled ? '' : '（槽位未填满）'),
        }));
      }

      // 组装消耗
      let cost = {};
      try { if (typeof T.assemblyCost === 'function') cost = T.assemblyCost(design) || {}; } catch (err) { cost = {}; }
      panel.appendChild(A.el('div', { cls: 'r2-ship-h r2-ship-subh', text: '组装消耗（船体物品 ×1 + 每个模块物品 ×1）' }));
      const costRow = A.div('r2-ship-costs');
      for (const itemId of Object.keys(cost)) {
        const have = countItem(itemId);
        const okay = have >= cost[itemId];
        const cell = A.div('r2-ship-costcell' + (okay ? '' : ' missing'));
        const ic = A.iconSlot(A.itemAsset(itemId), A.itemName(itemId), 'r2-ship-costicon');
        if (ic) cell.appendChild(ic);
        cell.appendChild(A.el('span', { cls: 'r2-ship-line', text: A.itemName(itemId) + ' ×' + cost[itemId] + '（现有 ' + have + '）' + (okay ? '' : ' 缺少') }));
        costRow.appendChild(cell);
      }
      panel.appendChild(costRow);

      // 装配厂制造信息（只读）
      panel.appendChild(A.el('div', { cls: 'r2-ship-h r2-ship-subh', text: '装配厂制造信息（只读）' }));
      panel.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: '以下物品在母港装配厂制造；本页不操作装配厂。' }));
      const costItems = Object.keys(cost);
      for (const itemId of costItems) {
        const def = itemId === hull.id ? hull : moduleMap[itemId];
        const info = recipeInfo(itemId, def);
        panel.appendChild(A.el('div', {
          cls: 'r2-ship-line',
          text: '制造' + A.itemName(itemId) + '：' + costText(info.cost) + (info.days ? ' · ' + info.days + ' 天' : '') +
            '（现有物品 ' + countItem(itemId) + '）',
        }));
      }

      // 阻塞原因与操作
      const yard = selectedYard();
      const blockers = blockersFor(design, yard);
      if (blockers.length > 0) {
        panel.appendChild(A.el('div', { cls: 'r2-ship-h r2-ship-subh', text: '还不能开工' }));
        const ul = A.el('ul', { cls: 'r2-ship-blockers' });
        for (const b of blockers) ul.appendChild(A.el('li', { text: b }));
        panel.appendChild(ul);
      } else {
        panel.appendChild(A.el('div', { cls: 'r2-ship-line r2-ship-strong', text: '条件满足，可以开始组装。' }));
      }
      const noShips = ships.length === 0;
      if (noShips) {
        panel.appendChild(A.el('div', { cls: 'r2-ship-line', text: '当前还没有舰船：完成这次组装后会得到第一艘船。' }));
      }
      panel.appendChild(A.div('r2-ship-row', [
        A.button('开始建造', startBuild, {
          disabled: blockers.length > 0,
          title: blockers.length > 0 ? blockers[0] : '消耗船体与模块物品并在船坞开始组装',
        }),
      ]));
      return panel;
    }

    // ———————————————————— 面板：已建成舰船 ————————————————————
    function buildShipsPanel() {
      const panel = A.div('r2-panel-small r2-ship-panel');
      panel.appendChild(A.el('div', { cls: 'r2-ship-h', text: '已建成舰船（' + ships.length + '）' }));
      if (ships.length === 0) {
        panel.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: '尚未建成舰船。组装完成后会出现在这里，并由世界层/深空层接管为现役舰。' }));
        return panel;
      }
      for (const s of ships.slice(-8).reverse()) {
        const st = s.stats || {};
        panel.appendChild(A.el('div', {
          cls: 'r2-ship-line',
          text: (s.hullName || A.itemName(s.hullId || '')) + '（' + (s.id || '?') + '）· 盾 ' + A.fmtNum(st.maxShield !== undefined ? st.maxShield : s.maxShield) +
            ' · 甲 ' + A.fmtNum(st.maxArmor !== undefined ? st.maxArmor : s.maxArmor) +
            (s.builtDay !== undefined ? ' · 第 ' + s.builtDay + ' 天建成' : ''),
        }));
      }
      return panel;
    }

    // ———————————————————— 面板：船体图鉴 ————————————————————
    function buildHullPanel() {
      const panel = A.div('r2-panel-small r2-ship-panel');
      const unlockedCount = hulls.filter(function (h) { return h.unlocked; }).length;
      panel.appendChild(A.el('div', { cls: 'r2-ship-h', text: '船体图鉴（已解锁 ' + unlockedCount + ' / ' + hulls.length + '）' }));
      if (hulls.length === 0) {
        panel.appendChild(A.el('div', { cls: 'r2-ship-line', text: '没有船体数据。' }));
        return panel;
      }
      const grid = A.div('r2-ship-hullgrid');
      for (const h of hulls) {
        const selected = state.hullId === h.id;
        const card = A.el('button', {
          cls: 'r2-ship-hullcard r2-panel-small' + (selected ? ' selected' : '') + (h.unlocked ? ' unlocked' : ' locked'),
          attrs: { type: 'button', 'data-hull': h.id },
          title: h.desc || h.name,
          onClick: function () { selectHull(h.id); },
        });
        const ic = A.iconSlot(A.hullAsset(h.id), h.name, 'r2-ship-hullcard-img');
        if (ic) card.appendChild(ic);
        card.appendChild(A.el('div', { cls: 'r2-ship-strong', text: h.name + ' · T' + h.tier + ' · ' + A.cultureName(h.cultureKey || h.culture) }));
        card.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: '槽位：' + slotCounts(h) + ' · 组装 ' + (h.assemblyDays || 0) + ' 天 · 库存 ' + countItem(h.id) }));
        card.appendChild(A.el('div', { cls: 'r2-ship-line', text: statsLine(h.id) }));
        if (h.desc) card.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: h.desc }));
        if (h.unlocked) {
          card.appendChild(A.el('div', { cls: 'r2-ship-line r2-ship-strong', text: '已解锁 · 库存船体 ' + countItem(h.id) }));
        } else {
          const reqNodes = unlockNodesForHull(h);
          card.appendChild(A.el('div', { cls: 'r2-ship-line r2-admin-err', text: '未解锁' + (reqNodes.length ? '：需掌握 ' + nodeNames(T, reqNodes) : '（当前科技无法解锁）') }));
        }
        const info = recipeInfo(h.id, h);
        card.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: '装配厂：' + costText(info.cost) + (info.days ? ' · ' + info.days + ' 天' : '') }));
        grid.appendChild(card);
      }
      panel.appendChild(grid);
      return panel;
    }

    // ———————————————————— 面板：模块图鉴 ————————————————————
    function buildModulePanel() {
      const panel = A.div('r2-panel-small r2-ship-panel');
      const unlockedCount = modules.filter(function (m) { return m.unlocked; }).length;
      panel.appendChild(A.el('div', { cls: 'r2-ship-h', text: '模块图鉴（已解锁 ' + unlockedCount + ' / ' + modules.length + '）' }));
      if (modules.length === 0) {
        panel.appendChild(A.el('div', { cls: 'r2-ship-line', text: '没有模块数据。' }));
        return panel;
      }
      const grid = A.div('r2-ship-modgrid');
      for (const m of modules) {
        const shipOk = m.ship !== false;
        const card = A.div('r2-ship-modcard' + (m.unlocked ? ' unlocked' : ' locked'));
        const ic = A.iconSlot(A.moduleAsset(m), m.name, 'r2-ship-modcard-img');
        if (ic) card.appendChild(ic);
        const main = A.div('r2-ship-modmain', [
          A.el('div', { cls: 'r2-ship-strong', text: m.name + ' · T' + m.tier + ' · ' + SLOT_LABEL[m.slot] + '槽' }),
          A.el('div', { cls: 'r2-ship-line r2-muted', text: A.cultureName(m.cultureKey || m.culture) + ' · 库存 ' + countItem(m.id) + (shipOk ? '' : ' · 仅防御塔，不可装舰') }),
        ]);
        if (m.unlocked) {
          main.appendChild(A.el('div', { cls: 'r2-ship-line r2-ship-strong', text: '已解锁' }));
        } else {
          const reqNodes = unlockNodesForModule(m);
          main.appendChild(A.el('div', { cls: 'r2-ship-line r2-admin-err', text: '未解锁' + (reqNodes.length ? '：需掌握 ' + nodeNames(T, reqNodes) : '（当前科技无法解锁）') }));
        }
        if (m.desc) main.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: m.desc }));
        const info = recipeInfo(m.id, m);
        main.appendChild(A.el('div', { cls: 'r2-ship-line r2-muted', text: '装配厂：' + costText(info.cost) + (info.days ? ' · ' + info.days + ' 天' : '') }));
        card.appendChild(main);
        grid.appendChild(card);
      }
      panel.appendChild(grid);
      return panel;
    }

    // ———————————————————— 渲染与刷新 ————————————————————
    function renderHead() {
      head.subEl.textContent = playerLabel(T) + '　船坞 ' + (yards.length ? yards.length + ' 座' : '尚未建造') +
        '　船体 ' + hulls.filter(function (h) { return h.unlocked; }).length + '/' + hulls.length +
        '　模块 ' + modules.filter(function (m) { return m.unlocked; }).length + '/' + modules.length +
        (ships.length ? '　已建成舰船 ' + ships.length : '');
    }

    function renderLeft() {
      const top = leftScroll.scrollTop;
      liveBars = liveBars.filter(function (lb) { return liveYardBars.indexOf(lb) < 0; });
      liveYardBars = [];
      A.clear(leftScroll);
      for (const e of loadErrors) leftScroll.appendChild(A.el('div', { cls: 'r2-ship-line r2-admin-err', text: e }));
      leftScroll.appendChild(buildYardPanel());
      leftScroll.appendChild(buildDesignPanel());
      leftScroll.appendChild(buildShipsPanel());
      leftScroll.scrollTop = top;
    }

    function renderRight() {
      const top = rightScroll.scrollTop;
      A.clear(rightScroll);
      rightScroll.appendChild(buildHullPanel());
      rightScroll.appendChild(buildModulePanel());
      rightScroll.scrollTop = top;
    }

    function refreshAll() {
      refreshData();
      renderHead();
      renderLeft();
      renderRight();
      status.set(state.message.text, state.message.kind);
    }

    /** tick：只更新当前组装进度条；组装完成/消失时再触发全量刷新。 */
    function lightTick() {
      if (liveYardBars.length === 0) return;
      let anyGone = false;
      for (const live of liveYardBars) {
        const asm = yardAssembly(live.yard);
        if (!asm) { anyGone = true; continue; }
        live.bar.set(asm.progress || 0);
        if (live.text && live.text.isConnected !== false) {
          live.text.textContent = '进度 ' + A.pct(asm.progress || 0) + ' · 剩余 ' + A.fmtNum(asm.remainingDays) + ' 天' +
            '（第 ' + A.fmtNum(asm.startDay) + ' 天 → 第 ' + A.fmtNum(asm.endDay) + ' 天）';
        }
      }
      if (anyGone) refreshAll();
    }

    refreshAll();
    status.set(state.message.text, state.message.kind);
    stopEvents = A.watch(FULL_EVENTS, function () { refreshAll(); }, 180);
    stopTick = A.watch(['tick'], function () { lightTick(); }, 300);

    return function stop() {
      if (stopEvents) { stopEvents(); stopEvents = null; }
      if (stopTick) { stopTick(); stopTick = null; }
      liveBars = [];
      liveYardBars = [];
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
    label: '船坞',
    order: 30,
    render: render,
    leave: function () {
      if (dispose) {
        try { dispose(); } catch (err) { /* 忽略 */ }
        dispose = null;
      }
    },
  });
})();
