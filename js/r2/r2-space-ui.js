// @ts-check
// [模块职责] R2 深空界面：把 R2.space 的场景画成 2D 俯视画面（DOM 定位 + 手绘图片 + 引擎文字），处理鼠标/键盘与 HUD。
//   本文件只做布局/定位/缩放/透明度/旋转；不绘制任何形状、框体、血条或特效（框体与血条用 assets/r2/ui 手绘 9-slice 图，缺图则退化为纯文字）。
// [公开接口] 登记 R2 UI 屏幕 'space'（label=深空, order=40）：R2.ui.show('space', { systemId }) 或 R2.ui.show('space', { sandbox:true }) 或 R2.ui.show('space')。
//   依赖：R2.ui（r2-shell）、R2.space（r2-space.js）、R2.ui.img/button/bg、dss.on('tick')（若存在，否则 requestAnimationFrame 兜底）。
// [操作] 左键点空白=移动到航点（惯性+自动加减速刹停）；左键点目标=选中查看信息；右键点目标=标记优先目标（右键空白=清除）；Shift=加速；Esc=清除优先/选中。
//   自动开火只由 R2.space 模拟驱动（只打敌对目标，中立/同盟不挨打）。
(function () {
  'use strict';
  const R2 = globalThis.R2 = globalThis.R2 || {};
  if (!R2.ui || typeof R2.ui.register !== 'function') {
    console.warn('[R2.space-ui] R2.ui 未加载，跳过登记');
    return;
  }
  const SP = R2.space;
  const DEG = Math.PI / 180;

  const CSS_TEXT = [
    '.r2-space { position:absolute; inset:0; overflow:hidden; color:#fff; }',
    '.r2-space-scene { position:absolute; inset:0; overflow:hidden; }',
    '.r2-space-layer, .r2-space-fxtop { position:absolute; inset:0; overflow:hidden; pointer-events:none; }',
    '.r2-space-entity { position:absolute; left:0; top:0; display:flex; align-items:center; justify-content:center; pointer-events:none; will-change:transform; }',
    '.r2-space-sprite { width:100%; height:100%; object-fit:contain; display:block; pointer-events:none; }',
    '.r2-space-ring { position:absolute; left:50%; top:50%; width:145%; height:145%; transform:translate(-50%,-50%); object-fit:contain; opacity:0; pointer-events:none; }',
    '.r2-space-label { position:absolute; left:50%; top:100%; transform:translateX(-50%); margin-top:2px; font-size:15px; line-height:1.15; white-space:nowrap; text-align:center; color:#fff; pointer-events:none; }',
    '.r2-space-proj { position:absolute; left:0; top:0; object-fit:contain; pointer-events:none; will-change:transform; }',
    '.r2-space-fx { position:absolute; left:0; top:0; object-fit:contain; pointer-events:none; will-change:transform,opacity; }',
    '.r2-space-fxtext { position:absolute; left:0; top:0; color:#fff; font-size:16px; white-space:nowrap; pointer-events:none; will-change:transform,opacity; }',
    '.r2-space-selectring { position:absolute; left:0; top:0; object-fit:contain; pointer-events:none; z-index:60; }',
    '.r2-space-shieldring { position:absolute; left:0; top:0; object-fit:contain; pointer-events:none; z-index:3; }',
    '.r2-space-hud { position:absolute; inset:0; z-index:70; pointer-events:none; }',
    '.r2-space-hud .r2-space-panel { pointer-events:auto; }',
    '.r2-space-top { position:absolute; left:0; right:0; top:0; display:flex; align-items:center; justify-content:space-between; gap:18px; padding:14px 22px; }',
    '.r2-space-title { font-size:23px; letter-spacing:1px; white-space:nowrap; }',
    '.r2-space-hint { font-size:15px; opacity:0.86; text-align:right; }',
    '.r2-space-pause { font-size:18px; white-space:nowrap; }',
    '.r2-space-hudleft { position:absolute; left:22px; bottom:26px; width:430px; max-width:44vw; }',
    '.r2-space-target { position:absolute; right:22px; top:74px; width:360px; max-width:34vw; }',
    '.r2-space-log { position:absolute; left:24px; top:76px; width:430px; max-width:44vw; font-size:15px; line-height:1.35; white-space:pre-line; pointer-events:none; }',
    '.r2-space-flash { position:absolute; left:50%; top:58px; transform:translateX(-50%); font-size:17px; white-space:nowrap; pointer-events:none; }',
    '.r2-space-row { display:flex; align-items:center; gap:8px; margin:3px 0; font-size:16px; }',
    '.r2-space-rowlabel { flex:0 0 auto; min-width:38px; }',
    '.r2-space-rowval { flex:1 1 auto; text-align:right; font-size:15px; white-space:nowrap; }',
    '.r2-space .r2-bar.r2-space-bar { flex:1 1 auto; width:170px; }',
    '.r2-space-nameline { font-size:19px; margin-bottom:4px; }',
    '.r2-space-info { font-size:15px; line-height:1.4; white-space:pre-line; margin-top:6px; }',
    '.r2-space-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:8px; }',
    '.r2-space-actions .r2-btn, .r2-space-actions button { pointer-events:auto; }',
    '.r2-space-panel { box-sizing:border-box; border:20px solid transparent; border-image-source:url("assets/r2/ui/panel_small.png"); border-image-slice:40 fill; border-image-width:20px; border-image-repeat:stretch; padding:12px; color:#111; }',
    '.r2-space-panel.r2-space-plain { border-width:0; padding:6px 10px; color:#fff; }',
    '.r2-space .r2-btn.r2-space-plain { border-width:0 !important; min-width:0 !important; min-height:0 !important; padding:2px 8px !important; color:#fff !important; }',
    '.r2-space-entry { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; }',
    '.r2-space-entrybox { width:580px; max-width:86vw; }',
    '.r2-space-entrytitle { font-size:26px; margin-bottom:8px; }',
    '.r2-space-entrytext { font-size:16px; line-height:1.55; white-space:pre-line; margin-bottom:10px; }',
    '.r2-space-dead { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; z-index:80; pointer-events:auto; }',
    '.r2-space-deadbox { width:560px; max-width:84vw; }',
    '.r2-space-deadtitle { font-size:24px; margin-bottom:6px; }',
    '.r2-space-deadtext { font-size:16px; line-height:1.5; white-space:pre-line; margin-bottom:8px; }',
    '.r2-space-missing { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; font-size:20px; color:#fff; }'
  ].join('\n');

  function injectStyle() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('r2-space-style')) return;
    const s = document.createElement('style');
    s.id = 'r2-space-style';
    s.textContent = CSS_TEXT;
    document.head.appendChild(s);
  }

  // 手绘 UI 素材是否存在的探测：缺图时 HUD 退化为纯文字（不画替代框体）
  const art = { panelSmall: null, button: null, probed: false };
  function ensureProbes() {
    if (art.probed || typeof Image === 'undefined') return;
    art.probed = true;
    function probe(path, key) {
      const im = new Image();
      im.onload = function () { art[key] = true; applyArt(); };
      im.onerror = function () { art[key] = false; applyArt(); };
      im.src = R2.asset(path);
    }
    probe('ui/panel_small.png', 'panelSmall');
    probe('ui/button.png', 'button');
  }

  let session = null;
  let renderSeq = 0;

  function applyArt() {
    if (session && session.root) {
      const panels = session.root.querySelectorAll('.r2-space-panel');
      for (const el of panels) el.classList.toggle('r2-space-plain', art.panelSmall === false);
      const btns = session.root.querySelectorAll('.r2-space-btn');
      for (const b of btns) b.classList.toggle('r2-space-plain', art.button === false);
    }
  }
  function makePanel(extraClass) {
    const d = document.createElement('div');
    d.className = 'r2-space-panel' + (extraClass ? ' ' + extraClass : '');
    if (art.panelSmall === false) d.classList.add('r2-space-plain');
    return d;
  }
  function makeButton(label, onClick, extraClass) {
    const b = R2.ui.button(label, onClick, extraClass);
    b.classList.add('r2-space-btn');
    if (extraClass) b.classList.add(extraClass);
    if (art.button === false) b.classList.add('r2-space-plain');
    return b;
  }
  function div(cls, text) {
    const d = document.createElement('div');
    if (cls) d.className = cls;
    if (text !== undefined) d.textContent = text;
    return d;
  }
  function span(cls, text) {
    const d = document.createElement('span');
    if (cls) d.className = cls;
    if (text !== undefined) d.textContent = text;
    return d;
  }
  function setText(el, text) {
    const t = String(text === undefined || text === null ? '' : text);
    if (el._txt !== t) { el._txt = t; el.textContent = t; }
  }
  function imgEl(path, cls) {
    const im = document.createElement('img');
    im.className = cls || '';
    im.alt = '';
    im.draggable = false;
    im.addEventListener('error', function () { im.dataset.failed = '1'; im.classList.add('r2-hidden'); });
    im.addEventListener('load', function () { delete im.dataset.failed; im.classList.remove('r2-hidden'); });
    if (path) { im.dataset.path = path; im.src = R2.asset(path); }
    return im;
  }
  function setImg(im, path) {
    const p = path ? String(path) : '';
    if ((im.dataset.path || '') === p) return;
    im.dataset.path = p;
    if (!p) { im.classList.add('r2-hidden'); im.removeAttribute('src'); return; }
    im.classList.remove('r2-hidden');
    im.src = R2.asset(p);
  }
  /** 只对已成功加载（或尚未失败）的图片移除 r2-hidden；缺图永远保持隐藏，不露出破图图标。 */
  function setShown(im, on) {
    if (!im) return;
    if (on && !im.dataset.failed) im.classList.remove('r2-hidden');
    else im.classList.add('r2-hidden');
  }
  function screenOf(cam, ppu, W, H, x, y) {
    return { x: (x - cam.x) * ppu + W / 2, y: (y - cam.y) * ppu + H / 2 };
  }
  function relText(rel) {
    if (rel === 'self') return '己方';
    if (rel === 'hostile') return '敌对';
    if (rel === 'ally') return '同盟';
    return '中立';
  }
  function reasonText(r) {
    const map = {
      towers_alive: '需先摧毁全部防御塔', core_alive: '需先摧毁虫洞核心', already_owner: '已是己方殖民地', too_far: '距离太远',
      no_ship: '没有可用舰船', no_target: '目标不存在', not_scanned: '尚未扫描', not_landable: '该天体不可登陆',
      owned: '他方殖民地仍在', has_core: '核心尚在', not_here: '玩家舰不在该星系', unknown: 'world 尚未发现该目标',
      cargo_full: '货舱已满', not_detected: 'world 尚未发现该目标', no_territory: '不可接管'
    };
    return map[r] || String(r || '操作失败');
  }
  function resNames(list) {
    return (list || []).map(function (r) { return (SP && SP.ITEM_NAMES && SP.ITEM_NAMES[r]) || r; }).join('、');
  }
  const KIND_Z = { star: 1, planet: 2, poi: 3, colony: 4, core: 5, tower: 6, shrine: 3, loot: 7, ship: 8 };
  const PROJ_SPRITE = { drone: 'fx/drone.png', missile: 'fx/missile.png', slug: 'fx/railgun_slug.png' };
  const SHIP_NOSE_OFFSET = (function () {
    const nose = SP && SP.cfg ? SP.cfg.artNose : 'up';
    if (nose === 'left') return 180;
    if (nose === 'right') return 0;
    if (nose === 'down') return -90;
    return 90;
  })();

  // ———————————————————————————— 会话清理 / 离开 ————————————————————————————
  function cleanupSession() {
    const s = session;
    session = null;
    if (!s) return;
    s.destroyed = true;
    try {
      if (s.dssHooked && typeof dss !== 'undefined' && dss && typeof dss.off === 'function') dss.off('tick', s.onTick);
    } catch (err) { /* 忽略 */ }
    try { if (s.rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(s.rafId); } catch (err) { /* 忽略 */ }
    try {
      if (typeof window !== 'undefined') {
        if (s.onKeyDown) window.removeEventListener('keydown', s.onKeyDown);
        if (s.onKeyUp) window.removeEventListener('keyup', s.onKeyUp);
        if (s.onBlur) window.removeEventListener('blur', s.onBlur);
      }
    } catch (err) { /* 忽略 */ }
    try {
      if (SP && s.kind === 'scene' && s.state && s.state.worldBound && SP.getState() === s.state) {
        if (SP.setBoost) SP.setBoost(false);
        SP.syncPlayerState({ reason: 'leave' });
        SP.flushResults();
      }
    } catch (err) { console.warn('[R2.space-ui] 离开同步失败', err); }
    try {
      if (s.wrap && s.wrap.parentNode) s.wrap.parentNode.removeChild(s.wrap);
    } catch (err) { /* 忽略 */ }
    try { if (s.root) s.root.textContent = ''; } catch (err) { /* 忽略 */ }
  }

  // ———————————————————————————— 入口/错误页 ————————————————————————————
  function showEntry(root, message, seq) {
    cleanupSession();
    if (seq !== renderSeq) return;
    R2.ui.setBg(root, 'bg/space.png');
    const wrap = div('r2-space');
    const holder = div('r2-space-entry');
    const box = makePanel('r2-space-entrybox');
    box.classList.add('r2-space-interactive');
    const title = div('r2-space-entrytitle', '深空');
    const text = div('r2-space-entrytext');
    text.textContent = (message ? message + '\n\n' : '') + '从星图选择已到达的星系进入 2D 深空；探索与战斗在同一空间。\n左键移动（惯性 + 自动刹停）、点击目标查看信息、右键标记优先目标、Shift 加速、自动开火只打敌对目标。';
    const actions = div('r2-space-actions');
    const sandboxBtn = makeButton('进入沙盒演练', function () {
      if (!SP) return;
      SP.openAsync({ sandbox: true }).then(function (st) {
        if (seq !== renderSeq) return;
        if (st) { startScene(root, st, seq); } else { showEntry(root, SP.lastError || '沙盒启动失败', seq); }
      });
    });
    actions.appendChild(sandboxBtn);
    if (R2.world) {
      const curBtn = makeButton('进入当前星系', function () {
        if (!SP) return;
        SP.openAsync({}).then(function (st) {
          if (seq !== renderSeq) return;
          if (st) startScene(root, st, seq); else showEntry(root, SP.lastError || '无法进入当前星系', seq);
        });
      });
      actions.appendChild(curBtn);
    }
    box.appendChild(title);
    box.appendChild(text);
    box.appendChild(actions);
    holder.appendChild(box);
    wrap.appendChild(holder);
    root.appendChild(wrap);
    session = { kind: 'entry', root: root, wrap: wrap, destroyed: false };
    applyArt();
  }

  // ———————————————————————————— 场景 ————————————————————————————
  function makeBarRow(label) {
    const row = div('r2-space-row');
    const lab = span('r2-space-rowlabel', label);
    const bar = div('r2-bar r2-space-bar');
    const fill = div('r2-bar-fill');
    bar.appendChild(fill);
    const val = span('r2-space-rowval', '');
    row.appendChild(lab); row.appendChild(bar); row.appendChild(val);
    return { row: row, fill: fill, val: val, frac: -1 };
  }
  function setBar(el, fraction) {
    const f = Math.max(0, Math.min(1, Number(fraction) || 0));
    const rounded = Math.round(f * 200) / 200;
    if (el.frac === rounded) return;
    el.frac = rounded;
    el.fill.style.width = rounded <= 0 ? '0' : 'calc(' + (rounded * 100).toFixed(1) + '% - 8px)';
  }
  function makeStat(label) {
    return { row: div('r2-space-row'), val: span('r2-space-rowval', '') };
  }

  function startScene(root, state, seq) {
    cleanupSession();
    if (seq !== renderSeq) return;
    R2.ui.setBg(root, 'bg/space.png');
    const wrap = div('r2-space');
    const scene = div('r2-space-scene');
    const layer = div('r2-space-layer');
    const fxLayer = div('r2-space-fxtop');
    scene.appendChild(layer);
    scene.appendChild(fxLayer);
    wrap.appendChild(scene);

    const hud = div('r2-space-hud');
    // 顶栏
    const top = div('r2-space-top');
    const titleEl = div('r2-space-title', '深空');
    const hintEl = div('r2-space-hint', '左键移动 · 左键点目标查看 · 右键标记优先目标 · Shift 加速');
    const pauseEl = div('r2-space-pause', '');
    top.appendChild(titleEl); top.appendChild(hintEl); top.appendChild(pauseEl);
    hud.appendChild(top);
    // 日志
    const logEl = div('r2-space-log', '');
    hud.appendChild(logEl);
    const flashEl = div('r2-space-flash', '');
    hud.appendChild(flashEl);
    // 玩家 HUD
    const left = makePanel('r2-space-hudleft');
    left.classList.add('r2-space-interactive');
    const pName = div('r2-space-nameline', '');
    const shieldRow = makeBarRow('护盾');
    const armorRow = makeBarRow('装甲');
    const pInfo = div('r2-space-info', '');
    const pActions = div('r2-space-actions');
    const clearFocusBtn = makeButton('清除优先目标', function () { if (SP) SP.clearFocus(); });
    const resetBtn = makeButton('重置沙盒', function () {
      if (SP && R2.ui && typeof R2.ui.show === 'function') R2.ui.show('space', { sandbox: true });
    });
    pActions.appendChild(clearFocusBtn);
    pActions.appendChild(resetBtn);
    left.appendChild(pName);
    left.appendChild(shieldRow.row);
    left.appendChild(armorRow.row);
    left.appendChild(pInfo);
    left.appendChild(pActions);
    hud.appendChild(left);
    // 目标信息面板
    const target = makePanel('r2-space-target');
    target.classList.add('r2-space-interactive');
    const tName = div('r2-space-nameline', '');
    const tInfo = div('r2-space-info', '');
    const tActions = div('r2-space-actions');
    const landBtn = makeButton('登陆', function () {
      if (!SP || !sess.selectedId) return;
      const r = SP.landOn(sess.selectedId);
      if (r && r.ok === false) flash('无法登陆：' + reasonText(r.reason));
      else if (r && r.ok) flash('已登陆');
    });
    const captureBtn = makeButton('登陆接管', function () {
      if (!SP || !sess.selectedId) return;
      const r = SP.landOn(sess.selectedId);
      if (r && r.ok === false) flash('无法接管：' + reasonText(r.reason));
      else if (r && r.ok) flash('已接管殖民地');
    });
    tActions.appendChild(landBtn);
    tActions.appendChild(captureBtn);
    target.appendChild(tName);
    target.appendChild(tInfo);
    target.appendChild(tActions);
    target.classList.add('r2-hidden');
    hud.appendChild(target);
    wrap.appendChild(hud);

    // 阵亡遮罩
    const dead = div('r2-space-dead r2-hidden');
    const deadBox = makePanel('r2-space-deadbox');
    deadBox.classList.add('r2-space-interactive');
    const deadTitle = div('r2-space-deadtitle', '舰船被毁');
    const deadText = div('r2-space-deadtext', '货物与数据库核心已原地掉落；舰体/科技/殖民地保留。\n回母港或己方船坞，用资源与时间重新组装舰船。');
    const deadActions = div('r2-space-actions');
    const respawnBtn = makeButton('重建沙盒舰船', function () {
      if (!SP) return;
      const r = SP.respawnPlayer();
      if (r) { sess.selectedId = null; flash('沙盒舰船已重建'); }
    });
    const baseBtn = makeButton('返回基地', function () {
      if (R2.ui && R2.ui.screens && R2.ui.screens.base) R2.ui.show('base');
    });
    deadActions.appendChild(respawnBtn);
    deadActions.appendChild(baseBtn);
    deadBox.appendChild(deadTitle);
    deadBox.appendChild(deadText);
    deadBox.appendChild(deadActions);
    dead.appendChild(deadBox);
    wrap.appendChild(dead);
    root.appendChild(wrap);

    const W0 = state.scene.width;
    const H0 = state.scene.height;
    const sess = session = {
      kind: 'scene', root: root, wrap: wrap, scene: scene, layer: layer, fxLayer: fxLayer, state: state, destroyed: false,
      els: new Map(), projEls: new Map(), fxEls: [], sharedEls: new Map(),
      selectedId: null, cam: { x: W0 * 0.2, y: H0 * 0.55, init: false }, hudRefs: {},
      flashUntil: 0, flashText: '', dssHooked: false, rafId: 0, lastNow: 0, lastRect: null
    };
    sess.hud = {
      titleEl: titleEl, hintEl: hintEl, pauseEl: pauseEl, logEl: logEl, flashEl: flashEl, left: left, target: target,
      pName: pName, shieldRow: shieldRow, armorRow: armorRow, pInfo: pInfo, clearFocusBtn: clearFocusBtn, resetBtn: resetBtn,
      tName: tName, tInfo: tInfo, landBtn: landBtn, captureBtn: captureBtn, dead: dead, deadText: deadText, deadActions: deadActions,
      deadTitle: deadTitle, respawnBtn: respawnBtn, baseBtn: baseBtn
    };
    sess.hud.respawnBtn.classList.toggle('r2-hidden', !state.sandbox);
    sess.hud.baseBtn.classList.toggle('r2-hidden', state.sandbox);

    // 选中环 / 优先目标环（手绘 select_ring）
    const selRingEl = imgEl('ui/select_ring.png', 'r2-space-selectring r2-hidden');
    const focusRingEl = imgEl('ui/select_ring.png', 'r2-space-selectring r2-hidden');
    focusRingEl.style.opacity = '0.8';
    layer.appendChild(selRingEl);
    layer.appendChild(focusRingEl);
    sess.selRingEl = selRingEl;
    sess.focusRingEl = focusRingEl;

    // 闪烁/操作提示
    function flash(text) { sess.flashText = String(text); sess.flashUntil = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) + 2600; }

    // 鼠标
    function onDown(ev) {
      if (sess.destroyed || !sess.state) return;
      if (ev.button !== 0 && ev.button !== 2) return;
      const rect = scene.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const ppu = rect.height / (SP.cfg.viewUnits || 120);
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const wx = sess.cam.x + (mx - rect.width / 2) / ppu;
      const wy = sess.cam.y + (my - rect.height / 2) / ppu;
      const hit = SP.entityAt(wx, wy);
      if (ev.button === 0) {
        if (hit) sess.selectedId = hit.id;
        else {
          if (!SP.setWaypoint(wx, wy)) flash('无法移动：没有可用舰船');
        }
      } else {
        if (ev.preventDefault) ev.preventDefault();
        if (hit) {
          if (SP.setFocus(hit.id)) {
            if (hit.relation !== 'hostile') flash('已标记优先目标；自动开火只攻击敌对目标，不会攻击' + relText(hit.relation));
          }
        } else SP.clearFocus();
      }
    }
    function onCtx(ev) { if (ev && ev.preventDefault) ev.preventDefault(); }
    scene.addEventListener('mousedown', onDown);
    wrap.addEventListener('contextmenu', onCtx);
    sess.onCtx = onCtx;

    // 键盘（Shift 加速 / Esc 清除）
    sess.onKeyDown = function (ev) {
      if (sess.destroyed) return;
      if (ev.key === 'Shift') { SP.setBoost(true); }
      else if (ev.key === 'Escape') { SP.clearFocus(); sess.selectedId = null; }
    };
    sess.onKeyUp = function (ev) { if (ev.key === 'Shift') SP.setBoost(false); };
    sess.onBlur = function () { SP.setBoost(false); };
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', sess.onKeyDown);
      window.addEventListener('keyup', sess.onKeyUp);
      window.addEventListener('blur', sess.onBlur);
    }

    // 主循环：跟随 dss 的 tick（与全局时钟一致；dss.time.paused 时暂停模拟），没有 dss 时才用 rAF 兜底
    sess.onTick = function (payload) {
      if (sess.destroyed) return;
      if (SP.getState() !== sess.state) return;
      const rawMs = payload && typeof payload.dt === 'number' ? payload.dt : 16.7;
      const dtMs = Math.max(0, Math.min(rawMs, 100));
      const realDt = dtMs / 1000;
      const paused = SP.isPaused();
      if (!paused && realDt > 0) SP.step(realDt);
      const fxList = SP.drainFx();
      renderFrame(realDt, fxList, paused);
    };
    if (typeof dss !== 'undefined' && dss && typeof dss.on === 'function') {
      dss.on('tick', sess.onTick);
      sess.dssHooked = true;
    } else if (typeof requestAnimationFrame === 'function') {
      sess.lastNow = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      const loop = function (now) {
        if (sess.destroyed) return;
        const dt = Math.min(100, Math.max(0, now - sess.lastNow));
        sess.lastNow = now;
        sess.onTick({ dt: dt });
        sess.rafId = requestAnimationFrame(loop);
      };
      sess.rafId = requestAnimationFrame(loop);
    }

    // 实体 DOM
    function createEntityEl() {
      const el = div('r2-space-entity');
      const ring = imgEl(null, 'r2-space-ring');
      ring.classList.add('r2-hidden');
      ring.src = R2.asset('fx/shield_ring.png');
      const sprite = imgEl(null, 'r2-space-sprite');
      const label = div('r2-space-label', '');
      el.appendChild(ring);
      el.appendChild(sprite);
      el.appendChild(label);
      layer.appendChild(el);
      return { root: el, ring: ring, sprite: sprite, label: label, spritePath: '', labelText: '', ringOpacity: -1, rotation: 99999, z: -1, sizeKey: '' };
    }
    function ensureSelectedValid() {
      if (!sess.selectedId) return;
      const e = sess.state.entities.find(function (x) { return x.id === sess.selectedId; });
      if (!e || !e.alive || !simVisible(e)) sess.selectedId = null;
    }
    function simVisible(e) {
      if (!e || !e.alive) return false;
      if (e.ownerId !== null && e.ownerId === sess.state.player.leaderId) return true;
      if (e.kind === 'star' || e.kind === 'planet') return true;
      if (e.visible === true) return true;
      return !!(e.detected || e.scanned);
    }

    function renderFrame(realDt, fxList, paused) {
      const stateNow = SP.getState();
      const st = sess.state;
      if (stateNow !== st) return;
      const rect = scene.getBoundingClientRect();
      const W = rect.width;
      const H = rect.height;
      if (W < 20 || H < 20) return;
      const ppu = H / (SP.cfg.viewUnits || 120);
      const cam = sess.cam;
      const primary = SP.getPlayerShip();
      if (primary && primary.alive !== false) {
        if (!cam.init) { cam.x = primary.x; cam.y = primary.y; cam.init = true; }
        else {
          const k = 1 - Math.exp(-4.5 * Math.max(0, realDt));
          cam.x += (primary.x - cam.x) * k;
          cam.y += (primary.y - cam.y) * k;
        }
      }

      // —— 实体 ——
      const seen = Object.create(null);
      for (const e of st.entities) {
        if (!e.alive) continue;
        if (!simVisible(e)) {
          const old = sess.els.get(e.id);
          if (old && !old.root.classList.contains('r2-hidden')) old.root.classList.add('r2-hidden');
          seen[e.id] = true;
          continue;
        }
        // 未扫描的殖民地附属（核心/防御塔）不单独显示；未扫描的殖民地由地标的“未知信号”代表
        if ((e.kind === 'core' || e.kind === 'tower') && !e.scanned && !(e.ownerId !== null && e.ownerId === sess.state.player.leaderId)) {
          const hiddenEl = sess.els.get(e.id);
          if (hiddenEl && !hiddenEl.root.classList.contains('r2-hidden')) hiddenEl.root.classList.add('r2-hidden');
          seen[e.id] = true;
          continue;
        }
        seen[e.id] = true;
        let el = sess.els.get(e.id);
        if (!el) { el = createEntityEl(); sess.els.set(e.id, el); }
        if (el.root.classList.contains('r2-hidden')) el.root.classList.remove('r2-hidden');
        const bigBody = e.kind === 'star' || e.kind === 'planet';
        const known = e.scanned || bigBody || (e.ownerId !== null && e.ownerId === st.player.leaderId);
        const spritePath = known ? (e.sprite || '') : 'space/poi_anomaly.png';
        setImg(el.sprite, spritePath);
        el.spritePath = spritePath;
        // 尺寸与位置
        const px = Math.max(4, (e.size || 4) * ppu);
        const sizeKey = Math.round(px) + 'x' + Math.round(e.size * 100);
        if (el.sizeKey !== sizeKey) {
          el.sizeKey = sizeKey;
          el.root.style.width = px.toFixed(1) + 'px';
          el.root.style.height = px.toFixed(1) + 'px';
        }
        const sc = screenOf(cam, ppu, W, H, e.x, e.y);
        el.root.style.transform = 'translate(' + sc.x.toFixed(1) + 'px,' + sc.y.toFixed(1) + 'px) translate(-50%,-50%)';
        const z = KIND_Z[e.kind] || 2;
        if (el.z !== z) { el.z = z; el.root.style.zIndex = String(z); }
        // 旋转（仅舰船/防御塔；手绘船头默认朝上 → +90°）
        let rot = 0;
        if (e.kind === 'ship' || e.kind === 'tower') rot = Math.round(e.angle / DEG) + SHIP_NOSE_OFFSET;
        if (el.rotation !== rot) { el.rotation = rot; el.sprite.style.transform = rot === 0 ? '' : 'rotate(' + rot + 'deg)'; }
        // 文字
        const label = known ? (e.name || '') : '未知信号';
        if (el.labelText !== label) { el.labelText = label; el.label.textContent = label; }
        // 个人护盾环（fx/shield_ring.png）
        const hasShield = (e.kind === 'ship' || e.kind === 'tower') && e.maxShield > 0 && e.shield > 0.01;
        const op = hasShield ? Math.round((0.18 + 0.5 * (e.shield / e.maxShield)) * 100) / 100 : 0;
        if (el.ringOpacity !== op) {
          el.ringOpacity = op;
          el.ring.style.opacity = String(op);
          setShown(el.ring, op > 0);
        }
      }
      // 移除已消失的实体元素
      for (const key of Array.from(sess.els.keys())) {
        if (seen[key]) continue;
        const el = sess.els.get(key);
        if (el && el.root.parentNode) el.root.parentNode.removeChild(el.root);
        sess.els.delete(key);
      }
      // —— 殖民地共享盾环 ——
      for (const c of st.colonies) {
        let el = sess.sharedEls.get(c.id);
        const marker = st.entities.find(function (x) { return x.kind === 'colony' && x.id === c.id; });
        const visible = marker && simVisible(marker);
        const frac = c.shared.max > 0 ? c.shared.value / c.shared.max : 0;
        if (!el) {
          el = imgEl('fx/shield_ring.png', 'r2-space-shieldring');
          layer.appendChild(el);
          sess.sharedEls.set(c.id, el);
        }
        if (!visible || frac <= 0.01) { el.classList.add('r2-hidden'); continue; }
        setShown(el, true);
        if (el.dataset.failed) continue;
        const sc = screenOf(cam, ppu, W, H, c.x, c.y);
        const d = Math.max(8, c.radius * 2.7) * ppu;
        el.style.width = d.toFixed(1) + 'px';
        el.style.height = d.toFixed(1) + 'px';
        el.style.left = '0';
        el.style.top = '0';
        el.style.transform = 'translate(' + sc.x.toFixed(1) + 'px,' + sc.y.toFixed(1) + 'px) translate(-50%,-50%)';
        el.style.opacity = String(Math.round((0.2 + 0.5 * frac) * 100) / 100);
      }
      for (const key of Array.from(sess.sharedEls.keys())) {
        if (st.colonies.some(function (c) { return c.id === key; })) continue;
        const el = sess.sharedEls.get(key);
        if (el && el.parentNode) el.parentNode.removeChild(el);
        sess.sharedEls.delete(key);
      }
      // —— 投射物 ——
      const projSeen = Object.create(null);
      for (const p of st.projectiles) {
        if (!p.alive) continue;
        projSeen[p.id] = true;
        let el = sess.projEls.get(p.id);
        if (!el) {
          el = imgEl(PROJ_SPRITE[p.sub] || 'fx/missile.png', 'r2-space-proj');
          el.dataset.sprite = p.sub || 'missile';
          fxLayer.appendChild(el);
          sess.projEls.set(p.id, el);
        }
        const knownOwner = (function () {
          const oe = st.entities.find(function (x) { return x.id === p.ownerEntityId; });
          if (!oe) return true;
          if (p.ownerRelation === 'self') return true;
          return !!(oe.detected || oe.scanned || (oe.ownerId !== null && oe.ownerId === st.player.leaderId));
        })();
        if (!knownOwner) { el.classList.add('r2-hidden'); continue; }
        setShown(el, true);
        if (el.dataset.failed) continue;
        const sc = screenOf(cam, ppu, W, H, p.x, p.y);
        const ang = Math.atan2(p.vy, p.vx) / DEG;
        if (p.sub === 'slug') {
          el.style.width = (3.4 * ppu).toFixed(1) + 'px';
          el.style.height = (0.9 * ppu).toFixed(1) + 'px';
        } else {
          el.style.width = (2.2 * ppu).toFixed(1) + 'px';
          el.style.height = (2.2 * ppu).toFixed(1) + 'px';
        }
        el.style.transform = 'translate(' + sc.x.toFixed(1) + 'px,' + sc.y.toFixed(1) + 'px) rotate(' + ang.toFixed(1) + 'deg) translate(-50%,-50%)';
      }
      for (const key of Array.from(sess.projEls.keys())) {
        if (projSeen[key]) continue;
        const el = sess.projEls.get(key);
        if (el && el.parentNode) el.parentNode.removeChild(el);
        sess.projEls.delete(key);
      }
      // —— 新特效（由模拟 drain 出来）——
      for (const f of fxList) {
        if (!f) continue;
        const rec = { f: f, el: null, age: 0, ttl: Math.max(0.05, Number(f.ttl) || 0.3) };
        if (f.type === 'text') {
          const d = div('r2-space-fxtext', String(f.text || ''));
          fxLayer.appendChild(d);
          rec.el = d;
        } else if (f.type === 'beam') {
          const im = imgEl('fx/laser.png', 'r2-space-fx');
          fxLayer.appendChild(im);
          rec.el = im;
        } else if (f.type === 'hit') {
          const im = imgEl('fx/hit.png', 'r2-space-fx');
          fxLayer.appendChild(im);
          rec.el = im;
        } else if (f.type === 'intercept') {
          const im = imgEl('fx/hit.png', 'r2-space-fx');
          fxLayer.appendChild(im);
          rec.el = im;
        } else if (f.type === 'explosion') {
          const im = imgEl('fx/explosion.png', 'r2-space-fx');
          fxLayer.appendChild(im);
          rec.el = im;
        } else if (f.type === 'launch') {
          // 发射只作为占位事件：若素材存在则显示一个小闪光
          const im = imgEl('fx/hit.png', 'r2-space-fx');
          fxLayer.appendChild(im);
          rec.el = im;
          rec.ttl = 0.12;
        } else {
          continue;
        }
        sess.fxEls.push(rec);
      }
      // —— 更新/ ageing 特效 ——
      for (let i = sess.fxEls.length - 1; i >= 0; i -= 1) {
        const rec = sess.fxEls[i];
        rec.age += realDt;
        const t = Math.min(1, rec.age / rec.ttl);
        if (rec.age >= rec.ttl) {
          const el = rec.el;
          if (el && el.parentNode) el.parentNode.removeChild(el);
          sess.fxEls.splice(i, 1);
          continue;
        }
        const f = rec.f;
        const el = rec.el;
        if (!el) continue;
        if (f.type === 'beam') {
          const a = screenOf(cam, ppu, W, H, f.x1, f.y1);
          const b = screenOf(cam, ppu, W, H, f.x2, f.y2);
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.sqrt(dx * dx + dy * dy);
          el.style.width = Math.max(2, len).toFixed(1) + 'px';
          el.style.height = Math.max(3, 0.6 * ppu).toFixed(1) + 'px';
          el.style.transform = 'translate(' + ((a.x + b.x) / 2).toFixed(1) + 'px,' + ((a.y + b.y) / 2).toFixed(1) + 'px) rotate(' + (Math.atan2(dy, dx) / DEG).toFixed(1) + 'deg) translate(-50%,-50%)';
          el.style.opacity = String(1 - t);
        } else if (f.type === 'explosion') {
          const s = screenOf(cam, ppu, W, H, f.x, f.y);
          const size = (22 * (f.scale || 1)) * ppu;
          el.style.width = size.toFixed(1) + 'px';
          el.style.height = size.toFixed(1) + 'px';
          el.style.transform = 'translate(' + s.x.toFixed(1) + 'px,' + s.y.toFixed(1) + 'px) scale(' + (0.6 + 0.5 * t).toFixed(3) + ') translate(-50%,-50%)';
          el.style.opacity = String(1 - t);
        } else if (f.type === 'text') {
          const s = screenOf(cam, ppu, W, H, f.x, f.y + (f.y < st.scene.height / 2 ? 4 : 4));
          el.style.transform = 'translate(' + s.x.toFixed(1) + 'px,' + (s.y - 12 * t).toFixed(1) + 'px) translate(-50%,-50%)';
          el.style.opacity = String(t > 0.6 ? Math.max(0, (1 - t) / 0.4) : 1);
        } else {
          const s = screenOf(cam, ppu, W, H, f.x, f.y);
          const base = f.type === 'launch' ? 3 : 6;
          el.style.width = (base * ppu).toFixed(1) + 'px';
          el.style.height = (base * ppu).toFixed(1) + 'px';
          el.style.transform = 'translate(' + s.x.toFixed(1) + 'px,' + s.y.toFixed(1) + 'px) translate(-50%,-50%)';
          el.style.opacity = String(1 - t);
        }
      }

      // —— 选中/优先环 ——
      ensureSelectedValid();
      function placeRing(el, id, scale) {
        if (!id) { el.classList.add('r2-hidden'); return; }
        const e = st.entities.find(function (x) { return x.id === id; });
        if (!e || !e.alive || !simVisible(e)) { el.classList.add('r2-hidden'); return; }
        if (el.dataset.failed) { el.classList.add('r2-hidden'); return; }
        el.classList.remove('r2-hidden');
        const sc = screenOf(cam, ppu, W, H, e.x, e.y);
        const d = Math.max(5, (e.size || 5) * scale) * ppu;
        el.style.width = d.toFixed(1) + 'px';
        el.style.height = d.toFixed(1) + 'px';
        el.style.transform = 'translate(' + sc.x.toFixed(1) + 'px,' + sc.y.toFixed(1) + 'px) translate(-50%,-50%)';
      }
      placeRing(sess.selRingEl, sess.selectedId, 1.6);
      const focusId = SP.getFocusId ? SP.getFocusId() : null;
      placeRing(sess.focusRingEl, focusId, 2.0);

      // —— HUD ——
      const hudR = sess.hud;
      setText(hudR.titleEl, '深空 · ' + st.systemName + (st.sandbox ? ' · 沙盒演练' : ''));
      setText(hudR.pauseEl, paused ? '已暂停（全局暂停）' : '');
      const pl = st.player.leaderId;
      setText(hudR.logEl, st.logs.slice(-6).map(function (l) { return l.text; }).join('\n'));
      const nowMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      setText(hudR.flashEl, nowMs < sess.flashUntil ? sess.flashText : '');
      if (primary && primary.alive) {
        setText(hudR.pName, primary.name + ' · ' + (primary.hullName || primary.hullId) + (primary.boost ? ' · 加速中' : ''));
        setBar(hudR.shieldRow, primary.maxShield > 0 ? primary.shield / primary.maxShield : 0);
        setText(hudR.shieldRow.val, Math.round(primary.shield) + '/' + Math.round(primary.maxShield));
        setBar(hudR.armorRow, primary.maxArmor > 0 ? primary.armor / primary.maxArmor : 0);
        setText(hudR.armorRow.val, Math.round(primary.armor) + '/' + Math.round(primary.maxArmor));
        const focusEnt = primary.focusTargetId ? st.entities.find(function (x) { return x.id === primary.focusTargetId; }) : null;
        const lines = [];
        lines.push('速度 ' + Math.hypot(primary.vx, primary.vy).toFixed(1) + ' / ' + primary.maxSpeed.toFixed(1) + ' · 扫描 ' + Math.round(primary.scanRange));
        lines.push('货舱 ' + primary.cargo.used + '/' + primary.cargo.capacity + (primary.cargo.items.db_core ? ' · 数据库核心 ' + primary.cargo.items.db_core : ''));
        if (primary.weapons.length) {
          lines.push('武器：' + primary.weapons.map(function (w) {
            const d = w.def;
            return (d.name || d.id) + '（' + (d.pd ? '点防' : d.kind === 'energy' ? '能量' : '动能') + ' 射程' + d.range + ' 冷却' + d.cooldown + 's 射界' + d.arc + '°）';
          }).join('；'));
        } else {
          lines.push('武器：无（探索/运输舰）');
        }
        lines.push('优先目标：' + (focusEnt ? focusEnt.name + (focusEnt.scanned ? '（' + relText(focusEnt.relation) + '）' : '（未知）') : '无'));
        setText(hudR.pInfo, lines.join('\n'));
      } else {
        setText(hudR.pName, st.player.dead ? '舰船被毁' : '无可用舰船');
        setBar(hudR.shieldRow, 0);
        setText(hudR.shieldRow.val, '—');
        setBar(hudR.armorRow, 0);
        setText(hudR.armorRow.val, '—');
        setText(hudR.pInfo, '等待可用舰船');
      }
      hudR.resetBtn.classList.toggle('r2-hidden', !st.sandbox);
      hudR.clearFocusBtn.classList.toggle('r2-hidden', !focusId);
      // 目标面板
      if (sess.selectedId) {
        const info = SP.getTargetInfo(sess.selectedId);
        if (info) {
          hudR.target.classList.remove('r2-hidden');
          setText(hudR.tName, info.name + ' · ' + info.kindLabel + (info.scanned ? ' · ' + info.relationLabel : ' · 未知信号'));
          setText(hudR.tInfo, targetText(info));
          hudR.landBtn.classList.toggle('r2-hidden', !(info.actions && info.actions.land));
          hudR.captureBtn.classList.toggle('r2-hidden', !(info.actions && info.actions.capture));
        } else {
          hudR.target.classList.add('r2-hidden');
        }
      } else {
        hudR.target.classList.add('r2-hidden');
      }
      // 阵亡遮罩
      if (st.player.dead) {
        hudR.dead.classList.remove('r2-hidden');
        if (st.sandbox) {
          setText(hudR.deadTitle, '舰船被毁');
          setText(hudR.deadText, '货物与数据库核心已原地掉落（可被回收）。\n沙盒模式：可重建演练舰船继续测试。');
        } else {
          setText(hudR.deadTitle, '舰船被毁');
          setText(hudR.deadText, '货物与数据库核心已原地掉落；舰体/科技/殖民地保留。\n回母港或己方船坞，用资源与时间重新组装舰船（船坞界面）。');
        }
      } else if (!hudR.dead.classList.contains('r2-hidden')) {
        hudR.dead.classList.add('r2-hidden');
      }
    }

    function targetText(info) {
      const lines = [];
      if (info.detected === false && info.scanned === false) lines.push('尚未探测：靠近后自动扫描');
      if (info.scanned) lines.push('距离 ' + (info.distance === null || info.distance === undefined ? '—' : info.distance));
      if (info.kind === 'ship') {
        lines.push('船体：' + (info.hullName || info.hullId));
        lines.push('护盾 ' + info.shield + '/' + info.maxShield + ' · 装甲 ' + info.armor + '/' + info.maxArmor);
        lines.push('速度 ' + info.speed + ' / ' + info.maxSpeed + ' · 扫描 ' + Math.round(info.scanRange || 0));
        if (info.weapons && info.weapons.length) {
          lines.push('武器：');
          for (const w of info.weapons) {
            lines.push('  ' + w.name + '（' + (w.pd ? '点防/能量' : w.kind === 'energy' ? '能量' : '动能') + ' 伤害' + w.damage + (w.shots > 1 ? '×' + w.shots : '') + ' 射程' + w.range + ' 冷却' + w.cooldown + 's 射界' + w.arc + '°' + (w.tracking === 'guided' ? ' 制导' : w.tracking === 'weak' ? ' 弱追踪' : '') + '）');
          }
        } else lines.push('武器：无');
        if (info.cargo) {
          const items = Object.keys(info.cargo.items);
          lines.push('货舱 ' + info.cargo.used + '/' + info.cargo.capacity + (items.length ? '：' + items.map(function (k) { return k + '×' + info.cargo.items[k]; }).join('、') : '（空）'));
        }
      } else if (info.kind === 'tower') {
        lines.push('类型：' + info.name + (info.moduleName ? ' · 模块：' + info.moduleName : ''));
        lines.push('护盾 ' + info.shield + '/' + info.maxShield + ' · 装甲 ' + info.armor + '/' + info.maxArmor);
        lines.push('共享盾贡献 +' + info.sharedContribution);
        if (info.colony) {
          lines.push('所属殖民地：' + info.colony.name + '（' + relText(info.colony.relation) + '）');
          lines.push('殖民地共享盾 ' + info.colony.sharedShield.value + '/' + info.colony.sharedShield.max + ' · 防御塔 ' + info.colony.towersAlive + '/' + info.colony.towersTotal);
          lines.push('核心 ' + (info.colony.coreAlive ? '装甲 ' + info.colony.coreArmor + '/' + info.colony.coreMaxArmor : '已毁'));
        }
        if (info.weapons && info.weapons.length) lines.push('武器：' + info.weapons.map(function (w) { return w.name + '(' + (w.pd ? '点防' : w.kind === 'energy' ? '能量' : '动能') + ' 射程' + w.range + ')'; }).join('、'));
      } else if (info.kind === 'core' || info.kind === 'colony') {
        const col = info.colony;
        if (col) {
          lines.push('殖民地：' + col.name + '（' + relText(col.relation) + '）');
          lines.push('核心：' + (col.coreAlive ? '纯装甲 ' + col.coreArmor + '/' + col.coreMaxArmor : '已毁') + ' · 防御塔 ' + col.towersAlive + '/' + col.towersTotal);
          lines.push('殖民地共享盾 ' + col.sharedShield.value + '/' + col.sharedShield.max + (col.towersAlive > 0 ? '（5 秒未受核心/共享盾伤害后 5%/s 回充）' : '（无防御塔，不再回充）'));
          lines.push('登陆条件：清空全部防御塔与虫洞核心');
          if (col.captureReady) lines.push('防御已清空，可登陆接管' + (info.actions && info.actions.capture ? '（在附近）' : '（靠近殖民地）'));
          else if (col.ownerId === st.player.leaderId) lines.push('己方殖民地');
        } else if (info.kind === 'core') {
          lines.push('纯装甲 ' + info.armor + '/' + info.maxArmor + '（无个人护盾，受殖民地共享盾保护）');
        }
      } else if (info.kind === 'planet') {
        lines.push('类型：' + (info.planetType || '行星') + (info.landable === false ? '（不可登陆）' : '（可登陆）'));
        if (info.scanned) lines.push('资源：' + (info.resources && info.resources.length ? resNames(info.resources) : '无'));
        else lines.push('资源：待扫描');
        if (info.homeLeaderId) lines.push('母星：' + info.homeLeaderId);
      } else if (info.kind === 'star') {
        lines.push('恒星（大目标，肉眼可见）');
      } else if (info.kind === 'shrine') {
        lines.push('深空神龛/数据库遗迹');
        lines.push(info.hasCore ? '检测到可搬运的数据库核心（靠近后自动拾取，占 1 个货舱格）' : '核心已被取走');
      } else if (info.kind === 'poi') {
        lines.push('探索点：' + (info.poiName || info.poiKind));
        if (info.scanned && info.resources && info.resources.length) lines.push('资源：' + resNames(info.resources));
        else lines.push('未知信号 → 进入扫描范围自动扫描确认');
      } else if (info.kind === 'loot') {
        lines.push('掉落物：' + info.itemName + ' ×' + info.count + '（靠近自动拾取）');
        if (info.coreId) lines.push('数据库核心：' + info.coreId);
      }
      if (info.localOnly) lines.push('（本地目标，不回写 world）');
      if (info.layoutSynthesized) lines.push('（殖民地防御为默认生成布局）');
      return lines.join('\n');
    }

    // 首帧：立即渲染（若 dss 下一帧还没来）
    try { renderFrame(0.016, SP.drainFx(), SP.isPaused()); } catch (err) { console.error('[R2.space-ui] 首帧渲染失败', err); }
    applyArt();
  }

  // ———————————————————————————— 渲染入口 ————————————————————————————
  function render(root, arg) {
    renderSeq += 1;
    const seq = renderSeq;
    cleanupSession();
    injectStyle();
    ensureProbes();
    if (!SP || typeof SP.openAsync !== 'function') {
      root.textContent = '';
      const m = div('r2-space-missing', 'R2.space 未加载（检查 js/r2/r2-space.js 是否在 index.html 中排在 r2-space-ui.js 之前）');
      root.appendChild(m);
      return;
    }
    const a = (arg && typeof arg === 'object') ? arg : {};
    // 已在场景中且没有指定新目标：继续当前场景（从其它界面返回）
    const existing = SP.getState && SP.getState();
    if (existing && !a.systemId && !a.system && !a.sandbox) {
      startScene(root, existing, seq);
      return;
    }
    // 先给一个简短提示，异步打开后挂载
    let opened;
    try { opened = SP.openAsync(a); } catch (err) { opened = Promise.resolve(null); }
    Promise.resolve(opened).then(function (st) {
      if (seq !== renderSeq) return;
      if (st) startScene(root, st, seq);
      else showEntry(root, SP.lastError || '无法进入深空', seq);
    }).catch(function (err) {
      if (seq !== renderSeq) return;
      console.error('[R2.space-ui] 打开场景失败', err);
      showEntry(root, '打开场景失败：' + (err && err.message ? err.message : err), seq);
    });
  }

  function leave() {
    renderSeq += 1;
    cleanupSession();
  }

  R2.ui.register('space', { label: '深空', order: 40, render: render, leave: leave });
})();
