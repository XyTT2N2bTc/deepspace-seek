// @ts-check
// [模块职责] R3 扩展（r3-camera-wasd）：为母港地图（base）与星图（starmap）提供 WASD 平滑视角平移，
//   按住 Shift 加速；不修改任何 R2 压缩文件，通过合成指针拖动事件复用 R2 原生平移与边界钳制逻辑。
// [公开接口]
//   R2.r3Camera.version         版本号（1）
//   R2.r3Camera.cfg             { speed, boostMultiplier, threshold }
//   R2.r3Camera.resolveTarget() 返回当前可平移地图目标或 null
//   R2.r3Camera.step(dtSec)     按当前按键状态推进一帧（供 rAF 与单元测试调用）
//   R2.r3Camera.stop()          清空按键状态、结束合成拖动并取消动画帧
//   R2.r3Camera.getState()      返回当前运行状态快照（调试与测试用）
// [键位约定]
//   W/A/S/D：镜头向上/左/下/右移动（对应地图向下/右/上/左平移），支持斜向归一化；
//   Shift：加速（默认 1.8x）；
//   在输入框、带 Ctrl/Meta/Alt 组合键，以及非可平移界面（太空战斗、科技、船坞、领袖等）下不拦截。
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};

  const cfg = {
    speed: 680,
    boostMultiplier: 1.8,
    threshold: 6,
  };

  const CODE_MAP = {
    KeyW: 'w',
    KeyA: 'a',
    KeyS: 's',
    KeyD: 'd',
  };

  const KEY_MAP = {
    w: 'w',
    a: 'a',
    s: 's',
    d: 'd',
  };

  /** @type {{ w: boolean, a: boolean, s: boolean, d: boolean }} */
  const held = { w: false, a: false, s: false, d: false };

  let shiftHeld = false;
  let realPointerDown = false;
  let nextPointerId = 30001;
  let rafId = 0;
  let lastTs = 0;
  let hintWrapped = false;

  /**
   * @type {null | {
   *   screen: string,
   *   el: any,
   *   button: number,
   *   buttons: number,
   *   pointerId: number,
   *   startX: number,
   *   startY: number,
   *   curX: number,
   *   curY: number,
   *   moved: boolean,
   * }}
   */
  let drag = null;

  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  function mapWasd(e) {
    if (!e) return null;
    if (e.code && Object.prototype.hasOwnProperty.call(CODE_MAP, e.code)) {
      return CODE_MAP[e.code];
    }
    const k = String(e.key || '').toLowerCase();
    if (Object.prototype.hasOwnProperty.call(KEY_MAP, k)) {
      return KEY_MAP[k];
    }
    return null;
  }

  function isShiftEvent(e) {
    if (!e) return false;
    return e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.key === 'Shift';
  }

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function anyHeld() {
    return held.w || held.a || held.s || held.d;
  }

  function clearHeld() {
    held.w = false;
    held.a = false;
    held.s = false;
    held.d = false;
  }

  function isVisibleElement(el) {
    if (!el || el.isConnected === false) return false;
    return (Number(el.offsetWidth) || 0) > 0 || (Number(el.offsetHeight) || 0) > 0;
  }

  /**
   * 解析当前界面下可供 WASD 平移的地图视口。
   * 母港地图监听在 .htz .d3a6 上，用中键（button: 1）平移，避免放置模式误触发建造或选格；
   * 星图监听在 .ain4k 上，仅接受左键（button: 0），move/up 监听挂在 window 上。
   */
  function resolveTarget() {
    if (!hasDom || typeof document.querySelector !== 'function') return null;
    const screen = R2.ui && R2.ui.current;
    if (screen === 'base') {
      const el = document.querySelector('.htz .d3a6');
      if (!isVisibleElement(el)) return null;
      return { screen: 'base', el, button: 1, buttons: 4 };
    }
    if (screen === 'starmap') {
      const el = document.querySelector('.ain4k');
      if (!isVisibleElement(el)) return null;
      return { screen: 'starmap', el, button: 0, buttons: 1 };
    }
    return null;
  }

  function makePointerEvent(type, props) {
    const base = {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerType: 'mouse',
      isPrimary: true,
      pointerId: props.pointerId,
      button: props.button,
      buttons: props.buttons,
      clientX: props.clientX,
      clientY: props.clientY,
    };
    if (typeof PointerEvent === 'function') {
      return new PointerEvent(type, base);
    }
    const ev = new Event(type, { bubbles: true, cancelable: true });
    ev.pointerId = base.pointerId;
    ev.button = base.button;
    ev.buttons = base.buttons;
    ev.clientX = base.clientX;
    ev.clientY = base.clientY;
    ev.pointerType = 'mouse';
    ev.isPrimary = true;
    return ev;
  }

  function getViewportCenter(el) {
    if (el && typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        return {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      }
    }
    return { x: 400, y: 300 };
  }

  function dispatchOn(el, ev) {
    if (el && typeof el.dispatchEvent === 'function') {
      el.dispatchEvent(ev);
    }
  }

  function startDrag(target) {
    const center = getViewportCenter(target.el);
    const pointerId = nextPointerId++;
    const ev = makePointerEvent('pointerdown', {
      pointerId,
      button: target.button,
      buttons: target.buttons,
      clientX: center.x,
      clientY: center.y,
    });
    dispatchOn(target.el, ev);
    drag = {
      screen: target.screen,
      el: target.el,
      button: target.button,
      buttons: target.buttons,
      pointerId,
      startX: center.x,
      startY: center.y,
      curX: center.x,
      curY: center.y,
      moved: false,
    };
  }

  function endDrag() {
    if (!drag) return;
    const active = drag;
    drag = null;
    const ev = makePointerEvent('pointerup', {
      pointerId: active.pointerId,
      button: active.button,
      buttons: 0,
      clientX: active.curX,
      clientY: active.curY,
    });
    if (active.el && active.el.isConnected !== false) {
      dispatchOn(active.el, ev);
    } else if (hasDom) {
      dispatchOn(window, ev);
    }
  }

  function cancelLoop() {
    if (rafId && hasDom && typeof cancelAnimationFrame === 'function') {
      try {
        cancelAnimationFrame(rafId);
      } catch (err) {
        // 忽略宿主环境清理异常
      }
    }
    rafId = 0;
    lastTs = 0;
  }

  /**
   * 按当前 WASD 状态推进一帧平移。
   * @param {number} dtSec 距上一帧的秒数（内部钳制到 [0, 0.05]）
   * @returns {boolean} 是否处于活跃平移中
   */
  function step(dtSec) {
    const vxRaw = (held.a ? 1 : 0) - (held.d ? 1 : 0);
    const vyRaw = (held.w ? 1 : 0) - (held.s ? 1 : 0);
    if ((vxRaw === 0 && vyRaw === 0) || realPointerDown) {
      endDrag();
      return false;
    }

    const target = resolveTarget();
    if (!target) {
      endDrag();
      return false;
    }

    if (drag && (drag.el !== target.el || drag.el.isConnected === false || drag.screen !== target.screen)) {
      endDrag();
    }

    if (!drag) {
      startDrag(target);
    }

    const len = Math.hypot(vxRaw, vyRaw) || 1;
    const vx = vxRaw / len;
    const vy = vyRaw / len;
    const dt = Math.min(0.05, Math.max(0, Number(dtSec) || 0));
    const speed = cfg.speed * (shiftHeld ? cfg.boostMultiplier : 1);

    drag.curX += vx * speed * dt;
    drag.curY += vy * speed * dt;

    const manhattan = Math.abs(drag.curX - drag.startX) + Math.abs(drag.curY - drag.startY);
    if (!drag.moved) {
      if (manhattan >= cfg.threshold) {
        drag.moved = true;
        dispatchOn(drag.el, makePointerEvent('pointermove', {
          pointerId: drag.pointerId,
          button: drag.button,
          buttons: drag.buttons,
          clientX: drag.curX,
          clientY: drag.curY,
        }));
      }
    } else {
      dispatchOn(drag.el, makePointerEvent('pointermove', {
        pointerId: drag.pointerId,
        button: drag.button,
        buttons: drag.buttons,
        clientX: drag.curX,
        clientY: drag.curY,
      }));
    }

    return true;
  }

  function frame(ts) {
    rafId = 0;
    const now = Number(ts) || 0;
    const dtSec = lastTs > 0 ? Math.min(0.05, Math.max(0, (now - lastTs) / 1000)) : 1 / 60;
    lastTs = now;
    const active = step(dtSec);
    if (active && anyHeld() && !realPointerDown) {
      ensureLoop();
    } else if (!anyHeld() || realPointerDown) {
      lastTs = 0;
    }
  }

  function ensureLoop() {
    if (!hasDom || rafId || typeof requestAnimationFrame !== 'function') return;
    rafId = requestAnimationFrame(frame);
  }

  function stop() {
    clearHeld();
    shiftHeld = false;
    realPointerDown = false;
    cancelLoop();
    endDrag();
  }

  function getState() {
    return {
      held: { w: held.w, a: held.a, s: held.s, d: held.d },
      shiftHeld,
      realPointerDown,
      dragging: !!drag,
      drag: drag ? {
        screen: drag.screen,
        button: drag.button,
        pointerId: drag.pointerId,
        startX: drag.startX,
        startY: drag.startY,
        curX: drag.curX,
        curY: drag.curY,
        moved: drag.moved,
      } : null,
      running: !!rafId,
    };
  }

  function appendBaseHint() {
    if (!hasDom || typeof document.querySelector !== 'function') return;
    const hintEl = document.querySelector('.htz .s0y');
    if (!hintEl) return;
    const text = String(hintEl.textContent || '');
    if (text && !text.includes('WASD')) {
      hintEl.textContent = text + ' · WASD 平移';
    }
  }

  function wrapUiShow() {
    if (hintWrapped) return;
    if (!R2.ui || typeof R2.ui.show !== 'function') return;
    const oldShow = R2.ui.show;
    R2.ui.show = function (screen, arg) {
      const res = oldShow.apply(this, arguments);
      if (screen === 'base') {
        appendBaseHint();
      } else {
        endDrag();
      }
      return res;
    };
    hintWrapped = true;
    if (R2.ui.current === 'base') {
      appendBaseHint();
    }
  }

  function onKeyDown(e) {
    if (!e) return;
    if (isShiftEvent(e)) {
      shiftHeld = true;
      return;
    }
    if (typeof e.shiftKey === 'boolean') {
      shiftHeld = e.shiftKey;
    }

    const dir = mapWasd(e);
    if (!dir) return;

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;

    const target = resolveTarget();
    if (!target) return;

    held[dir] = true;
    if (typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
    if (!realPointerDown) {
      ensureLoop();
    }
  }

  function onKeyUp(e) {
    if (!e) return;
    if (isShiftEvent(e)) {
      shiftHeld = false;
      return;
    }
    if (typeof e.shiftKey === 'boolean') {
      shiftHeld = e.shiftKey;
    }

    const dir = mapWasd(e);
    if (!dir) return;

    held[dir] = false;
    if (!anyHeld()) {
      cancelLoop();
      endDrag();
    }
  }

  function onPointerDownCapture(e) {
    if (!e || !e.isTrusted) return;
    realPointerDown = true;
    cancelLoop();
    endDrag();
  }

  function onPointerEndCapture(e) {
    if (!e || !e.isTrusted) return;
    realPointerDown = false;
    if (anyHeld() && resolveTarget()) {
      ensureLoop();
    }
  }

  function onWheelCapture(e) {
    if (!e || !e.isTrusted) return;
    endDrag();
  }

  function onVisibilityChange() {
    if (!hasDom) return;
    if (document.hidden || document.visibilityState === 'hidden') {
      stop();
    }
  }

  R2.r3Camera = {
    version: 1,
    cfg,
    resolveTarget,
    step,
    stop,
    getState,
  };

  if (hasDom) {
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('pointerdown', onPointerDownCapture, { capture: true });
      window.addEventListener('pointerup', onPointerEndCapture, { capture: true });
      window.addEventListener('pointercancel', onPointerEndCapture, { capture: true });
      window.addEventListener('wheel', onWheelCapture, { capture: true });
      window.addEventListener('blur', stop);
    }
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    wrapUiShow();
    if (typeof globalThis.dss !== 'undefined' && globalThis.dss && typeof globalThis.dss.on === 'function') {
      globalThis.dss.on('boot', function () {
        wrapUiShow();
        if (R2.ui && R2.ui.current === 'base') {
          appendBaseHint();
        }
      });
    }
  }
})();
