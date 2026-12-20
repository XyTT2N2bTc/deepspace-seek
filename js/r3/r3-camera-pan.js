// @ts-check
// [模块职责] R3 扩展（r3-camera-pan）：放宽母港地图（base）的视角平移边界，
//   允许鼠标拖动和 WASD 平移超过外层真空地块边缘，方便把上下左右边缘移出 HUD/底栏遮挡区，
//   同时保持滚轮缩放锚点与格子点击/建造判定 100% 精确。
// [公开接口]
//   R2.r3Pan.version                    版本号（1）
//   R2.r3Pan.cfg                        { keepRatio, keepMaxPx }
//   R2.r3Pan.parseTransform(el)         解析 transform 中的 translate/scale
//   R2.r3Pan.getOffset()                返回当前超出 R2 原生钳制的附加偏移 { x, y }
//   R2.r3Pan.resetOffset()              将附加偏移归零并同步 mapEl.style.left/top
//   R2.r3Pan.applyOffset(map, vp, x, y) 按安全边界钳制并应用附加偏移
// [实现说明]
//   r2-base-ui.js 的 Ne() 只改 mapEl.style.transform，De() 用 mapEl.getBoundingClientRect() 拾取格子；
//   因此把超出 R2 原生边界的余量写入 mapEl.style.left/top，不会覆盖 R2 的 transform，也不会让点选偏移。
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  const cfg = {
    keepRatio: 0.22,
    keepMaxPx: 180,
  };

  let extraX = 0;
  let extraY = 0;
  /** @type {any} */
  let activeMapEl = null;
  let uiShowWrapped = false;

  /**
   * @type {null | {
   *   id: any,
   *   button: number,
   *   startX: number,
   *   startY: number,
   *   lastX: number,
   *   lastY: number,
   *   moved: boolean,
   *   beforeX: number,
   *   beforeY: number,
   * }}
   */
  let drag = null;

  /**
   * @type {null | {
   *   clientX: number,
   *   clientY: number,
   *   worldX: number,
   *   worldY: number,
   * }}
   */
  let wheelSnap = null;

  /**
   * 解析元素的 CSS transform: translate(Xpx, Ypx) scale(Z)。
   * @param {any} el
   * @returns {{ panX: number, panY: number, scale: number }}
   */
  function parseTransform(el) {
    const raw = el && el.style && el.style.transform ? String(el.style.transform) : '';
    let panX = 0;
    let panY = 0;
    let scale = 1;
    const tm = /translate\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px\s*\)/.exec(raw);
    if (tm) {
      const x = parseFloat(tm[1]);
      const y = parseFloat(tm[2]);
      if (Number.isFinite(x)) panX = x;
      if (Number.isFinite(y)) panY = y;
    }
    const sm = /scale\(\s*([-\d.]+)\s*\)/.exec(raw);
    if (sm) {
      const s = parseFloat(sm[1]);
      if (Number.isFinite(s) && s > 0) scale = s;
    }
    return { panX, panY, scale };
  }

  function getBaseEls() {
    if (!hasDom || typeof document.querySelector !== 'function') return null;
    if (!R2.ui || R2.ui.current !== 'base') return null;
    const vpEl = document.querySelector('.htz .d3a6');
    const mapEl = document.querySelector('.htz .rj4r');
    if (!vpEl || !mapEl) return null;
    if (mapEl !== activeMapEl) {
      extraX = 0;
      extraY = 0;
      activeMapEl = mapEl;
    }
    return { vpEl, mapEl };
  }

  function isInside(target, container) {
    if (!target || !container) return false;
    if (target === container) return true;
    if (typeof container.contains === 'function') {
      return !!container.contains(target);
    }
    return false;
  }

  function resetOffset() {
    extraX = 0;
    extraY = 0;
    if (activeMapEl && activeMapEl.style) {
      activeMapEl.style.left = '0px';
      activeMapEl.style.top = '0px';
    }
  }

  /**
   * 按安全范围钳制并写入 mapEl.style.left/top，确保至少保留一小条地图在视口内。
   * @param {any} mapEl
   * @param {any} vpEl
   * @param {number} x
   * @param {number} y
   * @returns {{ x: number, y: number }}
   */
  function applyOffset(mapEl, vpEl, x, y) {
    if (!mapEl || !mapEl.style || !vpEl) {
      return { x: extraX, y: extraY };
    }
    const tr = parseTransform(mapEl);
    const vw = (Number(vpEl.clientWidth) || 0) > 20 ? Number(vpEl.clientWidth) : 1200;
    const vh = (Number(vpEl.clientHeight) || 0) > 20 ? Number(vpEl.clientHeight) : 560;
    const mapW = (parseFloat(mapEl.style.width) || 0) * tr.scale;
    const mapH = (parseFloat(mapEl.style.height) || 0) * tr.scale;

    const keepX = Math.min(cfg.keepMaxPx, vw * cfg.keepRatio);
    const keepY = Math.min(cfg.keepMaxPx, vh * cfg.keepRatio);

    let visX = tr.panX + x;
    let visY = tr.panY + y;

    const minVisX = keepX - mapW;
    const maxVisX = vw - keepX;
    const minVisY = keepY - mapH;
    const maxVisY = vh - keepY;

    visX = Math.min(maxVisX, Math.max(minVisX, visX));
    visY = Math.min(maxVisY, Math.max(minVisY, visY));

    extraX = visX - tr.panX;
    extraY = visY - tr.panY;

    mapEl.style.left = extraX.toFixed(2) + 'px';
    mapEl.style.top = extraY.toFixed(2) + 'px';
    activeMapEl = mapEl;
    return { x: extraX, y: extraY };
  }

  function isPlacingBuilding() {
    if (!hasDom || typeof document.querySelector !== 'function') return false;
    const ghost = document.querySelector('.htz .o7xd3');
    if (!ghost || !ghost.classList || typeof ghost.classList.contains !== 'function') return false;
    return !ghost.classList.contains('pqh');
  }

  function onPointerDownCapture(e) {
    if (!e) return;
    if (e.button !== 0 && e.button !== 1) return;
    const els = getBaseEls();
    if (!els) return;
    if (!isInside(e.target, els.vpEl)) return;
    if (e.button === 0 && isPlacingBuilding()) {
      drag = null;
      return;
    }
    drag = {
      id: e.pointerId,
      button: e.button,
      startX: Number(e.clientX) || 0,
      startY: Number(e.clientY) || 0,
      lastX: Number(e.clientX) || 0,
      lastY: Number(e.clientY) || 0,
      moved: false,
      beforeX: 0,
      beforeY: 0,
    };
  }

  function onPointerMoveCapture(e) {
    if (!drag || !e || e.pointerId !== drag.id) return;
    const els = getBaseEls();
    if (!els) return;
    const before = parseTransform(els.mapEl);
    drag.beforeX = before.panX;
    drag.beforeY = before.panY;
  }

  function onPointerMoveBubble(e) {
    if (!drag || !e || e.pointerId !== drag.id) return;
    const els = getBaseEls();
    if (!els) {
      drag = null;
      return;
    }
    const cx = Number(e.clientX) || 0;
    const cy = Number(e.clientY) || 0;
    const dx = cx - drag.lastX;
    const dy = cy - drag.lastY;

    if (!drag.moved) {
      if (Math.abs(cx - drag.startX) + Math.abs(cy - drag.startY) > 5) {
        drag.moved = true;
      }
    }

    if (drag.moved) {
      const after = parseTransform(els.mapEl);
      const r2Dx = after.panX - drag.beforeX;
      const r2Dy = after.panY - drag.beforeY;
      const remX = dx - r2Dx;
      const remY = dy - r2Dy;
      if (remX !== 0 || remY !== 0) {
        applyOffset(els.mapEl, els.vpEl, extraX + remX, extraY + remY);
      }
    }

    drag.lastX = cx;
    drag.lastY = cy;
  }

  function onPointerEndBubble(e) {
    if (!drag) return;
    if (!e || e.pointerId === drag.id) {
      drag = null;
    }
  }

  function onWheelCapture(e) {
    wheelSnap = null;
    if (!e) return;
    const els = getBaseEls();
    if (!els) return;
    if (!isInside(e.target, els.vpEl)) return;
    if (typeof els.mapEl.getBoundingClientRect !== 'function') return;
    const r = els.mapEl.getBoundingClientRect();
    const tr = parseTransform(els.mapEl);
    if (!r || !(tr.scale > 0)) return;
    const cx = Number(e.clientX) || 0;
    const cy = Number(e.clientY) || 0;
    wheelSnap = {
      clientX: cx,
      clientY: cy,
      worldX: (cx - r.left) / tr.scale,
      worldY: (cy - r.top) / tr.scale,
    };
  }

  function onWheelBubble() {
    if (!wheelSnap) return;
    const snap = wheelSnap;
    wheelSnap = null;
    const els = getBaseEls();
    if (!els) return;
    if (typeof els.vpEl.getBoundingClientRect !== 'function') return;
    const o = els.vpEl.getBoundingClientRect();
    const tr = parseTransform(els.mapEl);
    const wantVisX = (snap.clientX - o.left) - snap.worldX * tr.scale;
    const wantVisY = (snap.clientY - o.top) - snap.worldY * tr.scale;
    applyOffset(els.mapEl, els.vpEl, wantVisX - tr.panX, wantVisY - tr.panY);
  }

  function onClickBubble(e) {
    if (!e || !e.target) return;
    if (!R2.ui || R2.ui.current !== 'base') return;
    const t = e.target;
    const text = String(t.textContent || '').trim();
    if (text !== '居中' && text !== '全图') return;
    const baseRoot = hasDom && typeof document.querySelector === 'function' ? document.querySelector('.htz') : null;
    if (baseRoot && !isInside(t, baseRoot)) return;
    resetOffset();
  }

  function wrapUiShow() {
    if (uiShowWrapped) return;
    if (!R2.ui || typeof R2.ui.show !== 'function') return;
    const oldShow = R2.ui.show;
    R2.ui.show = function (screen, arg) {
      if (screen !== 'base') {
        drag = null;
        wheelSnap = null;
        resetOffset();
        activeMapEl = null;
      }
      const res = oldShow.apply(this, arguments);
      if (screen === 'base') {
        getBaseEls();
      }
      return res;
    };
    uiShowWrapped = true;
  }

  if (hasDom && typeof window.addEventListener === 'function') {
    window.addEventListener('pointerdown', onPointerDownCapture, { capture: true });
    window.addEventListener('pointermove', onPointerMoveCapture, { capture: true });
    window.addEventListener('pointermove', onPointerMoveBubble);
    window.addEventListener('pointerup', onPointerEndBubble);
    window.addEventListener('pointercancel', onPointerEndBubble);
    window.addEventListener('wheel', onWheelCapture, { capture: true });
    window.addEventListener('wheel', onWheelBubble);
    window.addEventListener('click', onClickBubble);
  }

  wrapUiShow();

  if (dss && typeof dss.on === 'function') {
    dss.on('boot', function () {
      wrapUiShow();
    });
  }

  R2.r3Pan = {
    version: 1,
    cfg,
    parseTransform,
    getOffset: function () { return { x: extraX, y: extraY }; },
    resetOffset,
    applyOffset,
  };
})();
