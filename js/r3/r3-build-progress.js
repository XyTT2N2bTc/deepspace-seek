(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;

  const STYLE_ID = 'r3-build-progress-style';
  const BUILD_LAYER_SELECTOR = '.htz .rqba';
  const MAP_SELECTOR = '.htz .rj4r';

  const BUILD_CSS = [
    '/* R3 Build Progress: visual indicators for buildings under construction */',
    '.htz .rqba .yfpm.r3-constructing {',
    '  background: repeating-linear-gradient(45deg, rgba(246, 196, 69, 0.22), rgba(246, 196, 69, 0.22) 8px, rgba(246, 196, 69, 0.06) 8px, rgba(246, 196, 69, 0.06) 16px);',
    '  outline: 3px dashed #ffd666;',
    '  outline-offset: -3px;',
    '  box-sizing: border-box;',
    '}',
    '.htz .rqba .yfpm.r3-constructing > img.l8h {',
    '  opacity: 0.48;',
    '  filter: grayscale(0.4) brightness(1.15);',
    '}',
    '.r3-build-badge {',
    '  position: absolute;',
    '  top: -24px;',
    '  left: 50%;',
    '  transform: translateX(-50%);',
    '  z-index: 6;',
    '  pointer-events: none;',
    '  background: rgba(20, 16, 8, 0.92);',
    '  color: #ffd666;',
    '  border: 2px solid #f6c445;',
    '  border-radius: 4px;',
    '  padding: 2px 8px;',
    '  font: 700 16px/1.2 "Microsoft YaHei", sans-serif;',
    '  white-space: nowrap;',
    '  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.65);',
    '}',
    '.r3-build-bar {',
    '  position: absolute;',
    '  left: 4px;',
    '  right: 4px;',
    '  bottom: 4px;',
    '  height: 8px;',
    '  background: rgba(12, 14, 18, 0.88);',
    '  border: 2px solid rgba(246, 196, 69, 0.85);',
    '  border-radius: 3px;',
    '  overflow: hidden;',
    '  pointer-events: none;',
    '  z-index: 6;',
    '}',
    '.r3-build-bar-fill {',
    '  height: 100%;',
    '  background: linear-gradient(90deg, #e69d20, #ffd666);',
    '  transition: width 0.2s ease;',
    '}',
  ].join('\n');

  let styleEl = null;
  let observedLayer = null;
  let layerObserver = null;
  let uiHooked = false;
  let eventsBound = false;
  let pollTimer = null;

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
    st.textContent = BUILD_CSS;
    if (typeof document.head.appendChild === 'function') {
      document.head.appendChild(st);
    }
    styleEl = st;
    return styleEl;
  }

  function getTaskProgress(task, currentDay) {
    if (!task || typeof task !== 'object') {
      return { pct: 12, remainingDays: null, label: '施工中' };
    }
    const start = Number(task.startDay);
    const end = Number(task.endDay);
    const day = Number(currentDay);
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(day)) {
      return { pct: 12, remainingDays: null, label: '施工中' };
    }
    const total = Math.max(1, end - start);
    const elapsed = Math.max(0, day - start);
    const pct = Math.max(8, Math.min(100, Math.round((elapsed / total) * 100)));
    const remainingDays = Math.max(0, end - day);
    const label = remainingDays > 0 ? ('施工 ' + remainingDays + '天') : '即将完工';
    return { pct: pct, remainingDays: remainingDays, label: label };
  }

  function getActiveBlockId() {
    try {
      if (R2.base && typeof R2.base.currentBlock === 'function') {
        const b = R2.base.currentBlock();
        if (b) return b;
      }
    } catch (_e) {}
    try {
      if (dss && dss.place && typeof dss.place.ids === 'function') {
        const ids = dss.place.ids();
        if (ids.indexOf('station_core') >= 0) return 'station_core';
        if (ids.length > 0) return ids[0];
      }
    } catch (_e) {}
    return null;
  }

  function getTilePx(mapEl, blockId) {
    try {
      if (mapEl && blockId && dss && dss.grid && typeof dss.grid.size === 'function') {
        const sz = dss.grid.size(blockId);
        if (sz && sz.w > 0) {
          const w = (typeof mapEl.offsetWidth === 'number' && mapEl.offsetWidth > 0)
            ? mapEl.offsetWidth
            : parseFloat(mapEl.style && mapEl.style.width);
          if (Number.isFinite(w) && w > 0) {
            return w / sz.w;
          }
        }
      }
    } catch (_e) {}
    return 48;
  }

  function getBuildTasksMap(blockId) {
    const map = {};
    if (!blockId || !dss || !dss.task || typeof dss.task.rows !== 'function') return map;
    try {
      const rows = dss.task.rows(blockId);
      if (!rows || typeof rows !== 'object') return map;
      const keys = Object.keys(rows);
      for (let i = 0; i < keys.length; i += 1) {
        const t = rows[keys[i]];
        if (t && t.kind === 'build' && Array.isArray(t.at) && t.at.length === 2) {
          map[t.at[0] + ',' + t.at[1]] = t;
        }
      }
    } catch (_e) {}
    return map;
  }

  function isUnderConstructionByGrid(blockId, gx, gy) {
    if (!blockId || !dss || !dss.build || typeof dss.build.get !== 'function') return false;
    try {
      const b = dss.build.get({ block: blockId, x: gx, y: gy });
      return Boolean(b && b.obj && b.obj.stop && b.obj.stop.build === true);
    } catch (_e) {
      return false;
    }
  }

  function ensureOverlay(el) {
    let badge = el.querySelector ? el.querySelector('.r3-build-badge') : null;
    if (!badge && typeof document.createElement === 'function') {
      badge = document.createElement('span');
      badge.className = 'r3-build-badge';
      if (typeof el.appendChild === 'function') el.appendChild(badge);
    }
    let bar = el.querySelector ? el.querySelector('.r3-build-bar') : null;
    let fill = bar && bar.querySelector ? bar.querySelector('.r3-build-bar-fill') : null;
    if (!bar && typeof document.createElement === 'function') {
      bar = document.createElement('div');
      bar.className = 'r3-build-bar';
      fill = document.createElement('div');
      fill.className = 'r3-build-bar-fill';
      if (typeof bar.appendChild === 'function') bar.appendChild(fill);
      if (typeof el.appendChild === 'function') el.appendChild(bar);
    } else if (!fill && bar && typeof document.createElement === 'function') {
      fill = document.createElement('div');
      fill.className = 'r3-build-bar-fill';
      if (typeof bar.appendChild === 'function') bar.appendChild(fill);
    }
    return { badge: badge, bar: bar, fill: fill };
  }

  function clearOverlay(el) {
    if (el.classList && typeof el.classList.remove === 'function') {
      el.classList.remove('r3-constructing');
    }
    if (!el.querySelector) return;
    const badge = el.querySelector('.r3-build-badge');
    if (badge && typeof badge.remove === 'function') badge.remove();
    else if (badge && el.removeChild) el.removeChild(badge);
    const bar = el.querySelector('.r3-build-bar');
    if (bar && typeof bar.remove === 'function') bar.remove();
    else if (bar && el.removeChild) el.removeChild(bar);
  }

  function observeLayer(layer) {
    if (typeof MutationObserver !== 'function') {
      observedLayer = layer || null;
      return;
    }
    if (layer === observedLayer && layerObserver) return;
    if (layerObserver && typeof layerObserver.disconnect === 'function') {
      layerObserver.disconnect();
    }
    layerObserver = null;
    observedLayer = layer || null;
    if (!layer) return;
    layerObserver = new MutationObserver(function () {
      refresh();
    });
    layerObserver.observe(layer, { childList: true });
  }

  function refresh() {
    if (typeof document === 'undefined' || !document.querySelector) return 0;
    const layer = document.querySelector(BUILD_LAYER_SELECTOR);
    if (!layer) return 0;
    observeLayer(layer);

    const mapEl = document.querySelector(MAP_SELECTOR);
    const blockId = getActiveBlockId();
    const tilePx = getTilePx(mapEl, blockId);
    const tasksMap = getBuildTasksMap(blockId);
    const currentDay = (dss && dss.time && typeof dss.time.day === 'number') ? dss.time.day : 0;

    const nodes = layer.querySelectorAll ? layer.querySelectorAll('.yfpm') : [];
    let count = 0;

    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      const labelEl = el.querySelector ? el.querySelector('.hh5') : null;
      const hasSiteText = Boolean(labelEl && String(labelEl.textContent || '').indexOf('（工地）') >= 0);

      let gx = NaN;
      let gy = NaN;
      if (el.style) {
        const left = parseFloat(el.style.left);
        const top = parseFloat(el.style.top);
        if (Number.isFinite(left) && Number.isFinite(top) && tilePx > 0) {
          gx = Math.round(left / tilePx);
          gy = Math.round(top / tilePx);
        }
      }
      const taskKey = (Number.isInteger(gx) && Number.isInteger(gy)) ? (gx + ',' + gy) : null;
      const task = (taskKey && Object.prototype.hasOwnProperty.call(tasksMap, taskKey)) ? tasksMap[taskKey] : null;
      const constructing = hasSiteText || Boolean(task) || (
        Number.isInteger(gx) && Number.isInteger(gy) && isUnderConstructionByGrid(blockId, gx, gy)
      );

      if (constructing) {
        if (el.classList && typeof el.classList.add === 'function') {
          el.classList.add('r3-constructing');
        }
        const ov = ensureOverlay(el);
        const prog = getTaskProgress(task, currentDay);
        if (ov.badge && ov.badge.textContent !== prog.label) {
          ov.badge.textContent = prog.label;
        }
        if (ov.fill && ov.fill.style) {
          const w = prog.pct + '%';
          if (ov.fill.style.width !== w) ov.fill.style.width = w;
        }
        count += 1;
      } else {
        clearOverlay(el);
      }
    }

    return count;
  }

  function bindEvents() {
    if (eventsBound) return;
    if (dss && typeof dss.on === 'function') {
      const evs = ['build', 'taskstart', 'taskdone', 'taskcancel', 'day', 'load', 'newgame'];
      for (let i = 0; i < evs.length; i += 1) {
        try {
          dss.on(evs[i], function () {
            if (typeof document !== 'undefined') refresh();
          });
        } catch (_e) {}
      }
    }
    eventsBound = true;
  }

  function hookUiShow() {
    if (uiHooked || !R2.ui || typeof R2.ui.show !== 'function') return;
    if (R2.ui.show._r3BuildProgressWrapped) {
      uiHooked = true;
      return;
    }
    const origShow = R2.ui.show;
    const wrapped = function (screenName) {
      const res = origShow.apply(this, arguments);
      if (screenName === 'base' && typeof setTimeout === 'function') {
        setTimeout(function () {
          injectStyle();
          refresh();
        }, 60);
      }
      return res;
    };
    wrapped._r3BuildProgressWrapped = true;
    R2.ui.show = wrapped;
    uiHooked = true;
  }

  function install() {
    injectStyle();
    bindEvents();
    hookUiShow();
    if (typeof document !== 'undefined' && typeof setInterval === 'function' && !pollTimer) {
      pollTimer = setInterval(refresh, 500);
    }
    refresh();
    return Boolean(styleEl);
  }

  R2.r3BuildProgress = {
    STYLE_ID: STYLE_ID,
    BUILD_CSS: BUILD_CSS,
    install: install,
    refresh: refresh,
    getTaskProgress: getTaskProgress,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', install, { once: true });
    } else {
      install();
    }
  }
})();
