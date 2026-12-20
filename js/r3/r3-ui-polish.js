(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};

  const STYLE_ID = 'r3-ui-polish-style';
  const MIN_HUD_BOTTOM = 184;
  const HUD_GAP = 8;

  const POLISH_CSS = [
    '/* R3 UI Polish: prevent base screen clipping & overlaps */',
    '#s7h3n .htz.r2fs-base:not(.r2fs-hud-closed) .g34jt {',
    '  top: var(--r3-hud-bottom, 210px) !important;',
    '  left: 74px !important;',
    '}',
    '#s7h3n .htz.r2fs-base:not(.r2fs-hud-closed) .unz {',
    '  top: var(--r3-hud-bottom, 210px) !important;',
    '  bottom: 78px !important;',
    '  height: auto !important;',
    '  max-height: none !important;',
    '}',
    '#s7h3n .htz.r2fs-base.r2fs-hud-closed .g34jt {',
    '  left: 74px !important;',
    '}',
    '#s7h3n .htz.r2fs-base.r2fs-hud-closed .unz {',
    '  top: 56px !important;',
    '  bottom: 78px !important;',
    '  height: auto !important;',
    '  max-height: none !important;',
    '}',
    '#s7h3n .htz.r2fs-base .fk2fm {',
    '  left: 74px !important;',
    '  bottom: 78px !important;',
    '  max-height: 268px !important;',
    '}',
    '#r3-save-fab, .r3-save-fab {',
    '  left: 8px !important;',
    '  bottom: 82px !important;',
    '  padding: 5px 10px !important;',
    '  font-size: 12px !important;',
    '  min-width: 50px;',
    '  text-align: center;',
    '}',
    '#s7h3n .htz .sm7ko.y9m {',
    '  height: 114px !important;',
    '  flex: 0 0 136px !important;',
    '  width: 136px !important;',
    '  padding: 4px 6px !important;',
    '  gap: 2px !important;',
    '  justify-content: center !important;',
    '  box-sizing: border-box !important;',
    '}',
    '#s7h3n .htz .f35 {',
    '  padding: 4px 2px 6px 2px !important;',
    '  gap: 8px !important;',
    '}',
    '#s7h3n .htz .sm7ko.y9m .y2cot {',
    '  line-height: 1.25 !important;',
    '}',
    '#s7h3n .htz .sm7ko.y9m .mnfsg,',
    '#s7h3n .htz .sm7ko.y9m .u1o {',
    '  line-height: 1.2 !important;',
    '}',
  ].join('\n');

  let styleEl = null;
  let observedHud = null;
  let resizeObserver = null;
  let uiHooked = false;
  let windowBound = false;
  let pollTimer = null;
  let lastMetrics = { hudBottom: 210, attached: false };

  function injectStyle() {
    if (typeof document === 'undefined' || !document.head) return null;
    if (typeof document.getElementById === 'function') {
      const existing = document.getElementById(STYLE_ID);
      if (existing) {
        styleEl = existing;
        return styleEl;
      }
    }
    if (typeof document.createElement !== 'function') return null;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = POLISH_CSS;
    if (typeof document.head.appendChild === 'function') {
      document.head.appendChild(st);
    }
    styleEl = st;
    return styleEl;
  }

  function computeHudBottom(htz, uwi9) {
    if (!uwi9) return null;
    let bottom = null;
    if (typeof uwi9.offsetTop === 'number' && typeof uwi9.offsetHeight === 'number' && uwi9.offsetHeight > 0) {
      bottom = uwi9.offsetTop + uwi9.offsetHeight + HUD_GAP;
    } else if (
      typeof uwi9.getBoundingClientRect === 'function' &&
      htz &&
      typeof htz.getBoundingClientRect === 'function'
    ) {
      const ur = uwi9.getBoundingClientRect();
      const hr = htz.getBoundingClientRect();
      if (ur && hr && ur.height > 0) {
        bottom = Math.ceil(ur.bottom - hr.top + HUD_GAP);
      }
    }
    if (typeof bottom !== 'number' || !Number.isFinite(bottom)) return null;
    return Math.max(MIN_HUD_BOTTOM, Math.ceil(bottom));
  }

  function observeHud(uwi9) {
    if (typeof ResizeObserver !== 'function') {
      observedHud = uwi9 || null;
      return;
    }
    if (uwi9 === observedHud && resizeObserver) return;
    if (resizeObserver && typeof resizeObserver.disconnect === 'function') {
      resizeObserver.disconnect();
    }
    resizeObserver = null;
    observedHud = uwi9 || null;
    if (!uwi9) return;
    resizeObserver = new ResizeObserver(function () {
      syncLayout();
    });
    resizeObserver.observe(uwi9);
  }

  function syncLayout() {
    if (typeof document === 'undefined' || !document.querySelector) {
      return getMetrics();
    }
    const htz = document.querySelector('.htz.r2fs-base') || document.querySelector('.htz');
    if (!htz) {
      lastMetrics = { hudBottom: lastMetrics.hudBottom, attached: false };
      return getMetrics();
    }
    const uwi9 = htz.querySelector ? htz.querySelector('.uwi9') : null;
    if (uwi9) {
      observeHud(uwi9);
      const bottom = computeHudBottom(htz, uwi9);
      if (bottom !== null) {
        if (htz.style && typeof htz.style.setProperty === 'function') {
          htz.style.setProperty('--r3-hud-bottom', bottom + 'px');
        }
        lastMetrics = { hudBottom: bottom, attached: true };
        return getMetrics();
      }
    }
    lastMetrics = { hudBottom: lastMetrics.hudBottom, attached: true };
    return getMetrics();
  }

  function hookUiShow() {
    if (uiHooked || !R2.ui || typeof R2.ui.show !== 'function') return;
    if (R2.ui.show._r3UiPolishWrapped) {
      uiHooked = true;
      return;
    }
    const origShow = R2.ui.show;
    const wrapped = function (screenName) {
      const res = origShow.apply(this, arguments);
      if (screenName === 'base' && typeof setTimeout === 'function') {
        setTimeout(function () {
          injectStyle();
          syncLayout();
        }, 60);
      }
      return res;
    };
    wrapped._r3UiPolishWrapped = true;
    R2.ui.show = wrapped;
    uiHooked = true;
  }

  function install() {
    injectStyle();
    hookUiShow();
    if (!windowBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', syncLayout);
      windowBound = true;
    }
    if (typeof document !== 'undefined' && typeof setInterval === 'function' && !pollTimer) {
      pollTimer = setInterval(syncLayout, 500);
    }
    syncLayout();
    return Boolean(styleEl);
  }

  function getMetrics() {
    return {
      hudBottom: lastMetrics.hudBottom,
      attached: lastMetrics.attached,
      styleInjected: Boolean(styleEl),
    };
  }

  R2.r3UiPolish = {
    STYLE_ID: STYLE_ID,
    POLISH_CSS: POLISH_CSS,
    install: install,
    syncLayout: syncLayout,
    getMetrics: getMetrics,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', install, { once: true });
    } else {
      install();
    }
  }
})();
