// @ts-check
// [模块职责] R3 扩展（r3-time-speed）：为游戏添加多档时间加速（1x/2x/5x/10x/30x）、
//   底栏流速按钮（- / 流速 / +）与快捷键（1-5 切档，+/- 调速，Space 暂停/继续）；
//   同步按倍率推进 R2 秒级自动生产计时器（R2.base.auto.tick），保持 2D 太空战斗仍为 1x 实时。
// [公开接口]
//   R2.r3Speed.version           版本号（1）
//   R2.r3Speed.tiers             速度档定义数组
//   R2.r3Speed.unlockAll()       解锁全部速度档与暂停
//   R2.r3Speed.getIndex()        当前速度档下标（0..4）
//   R2.r3Speed.getMultiplier()   当前倍率（相对 msPerDay[0] = 30000）
//   R2.r3Speed.getLabel()        当前倍率显示文字（如 '1x'、'10x'）
//   R2.r3Speed.setSpeed(i, opts) 切换速度档（默认同时取消暂停）
//   R2.r3Speed.speedUp()         升一档并取消暂停
//   R2.r3Speed.speedDown()       降一档（保持当前暂停状态）
//   R2.r3Speed.cycleSpeed()      循环切档并取消暂停
//   R2.r3Speed.togglePause()     切换暂停/继续（领袖选择页不响应）
// [注意事项]
//   1. 必须保留 dss.cfg.msPerDay[0] = 30000（R2 用来把秒级配方折算成 1x 天数）。
//   2. dss.time.loadState 会在 newgame / load 时重置 unlocked，因此在外层包裹以保证全部档位始终可用。
//   3. 仅包裹 R2.base.auto.tick（单次分片 <= 5000ms），不改 dss.frame 的原始 dt，以免 2D 太空战斗被加速。
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;

  const TIERS = [
    { index: 0, msPerDay: 30000, mult: 1, label: '1x' },
    { index: 1, msPerDay: 15000, mult: 2, label: '2x' },
    { index: 2, msPerDay: 6000, mult: 5, label: '5x' },
    { index: 3, msPerDay: 3000, mult: 10, label: '10x' },
    { index: 4, msPerDay: 1000, mult: 30, label: '30x' },
  ];

  const MAX_AUTO_TICK_SLICE = 5000;
  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  let loadStateWrapped = false;
  let autoTickWrapped = false;
  let navWrapped = false;
  let refreshingNav = false;

  if (dss && dss.cfg) {
    dss.cfg.msPerDay = TIERS.map(function (t) { return t.msPerDay; });
  }

  function tierCount() {
    if (dss && dss.cfg && Array.isArray(dss.cfg.msPerDay) && dss.cfg.msPerDay.length > 0) {
      return dss.cfg.msPerDay.length;
    }
    return TIERS.length;
  }

  function unlockAll() {
    if (!dss || !dss.time || typeof dss.time.unlock !== 'function') return;
    const count = tierCount();
    for (let i = 0; i < count; i += 1) {
      try {
        dss.time.unlock(i);
      } catch (err) {
        // 忽略宿主或自定义 cfg 下越界档位
      }
    }
    try {
      dss.time.unlock('pause');
    } catch (err) {
      // 忽略异常
    }
  }

  function wrapLoadState() {
    if (loadStateWrapped) return;
    if (!dss || !dss.time || typeof dss.time.loadState !== 'function') return;
    const oldLoadState = dss.time.loadState;
    dss.time.loadState = function (data) {
      const res = oldLoadState.apply(this, arguments);
      unlockAll();
      return res;
    };
    loadStateWrapped = true;
  }

  function getIndex() {
    if (!dss || !dss.time) return 0;
    const raw = Number(dss.time.speed);
    const maxIdx = Math.max(0, tierCount() - 1);
    if (!Number.isInteger(raw) || raw < 0 || raw > maxIdx) return 0;
    return raw;
  }

  function getMultiplier() {
    if (!dss || !dss.cfg || !Array.isArray(dss.cfg.msPerDay)) return 1;
    const idx = getIndex();
    const base = Number(dss.cfg.msPerDay[0]) || 30000;
    const cur = Number(dss.cfg.msPerDay[idx]) || 30000;
    if (!(base > 0) || !(cur > 0)) return 1;
    return base / cur;
  }

  function getLabel() {
    const idx = getIndex();
    if (TIERS[idx] && TIERS[idx].label) return TIERS[idx].label;
    return Math.round(getMultiplier()) + 'x';
  }

  function refreshNav() {
    if (refreshingNav) return;
    if (!R2.ui || !R2.ui.booted || typeof R2.ui.zn !== 'function') return;
    refreshingNav = true;
    try {
      R2.ui.zn();
    } finally {
      refreshingNav = false;
    }
  }

  function setSpeed(index, opts) {
    if (!dss || !dss.time || typeof dss.time.setSpeed !== 'function') return false;
    const num = Number(index);
    if (!Number.isFinite(num)) return false;
    const maxIdx = Math.max(0, tierCount() - 1);
    const target = Math.max(0, Math.min(maxIdx, Math.round(num)));
    unlockAll();
    const ok = !!dss.time.setSpeed(target);
    const shouldUnpause = !opts || opts.unpause !== false;
    if (shouldUnpause && dss.time.paused && typeof dss.time.setPaused === 'function') {
      dss.time.setPaused(false);
    }
    refreshNav();
    return ok;
  }

  function speedUp() {
    const maxIdx = Math.max(0, tierCount() - 1);
    return setSpeed(Math.min(maxIdx, getIndex() + 1), { unpause: true });
  }

  function speedDown() {
    return setSpeed(Math.max(0, getIndex() - 1), { unpause: false });
  }

  function cycleSpeed() {
    const count = tierCount();
    if (count <= 0) return false;
    return setSpeed((getIndex() + 1) % count, { unpause: true });
  }

  function togglePause() {
    if (R2.ui && R2.ui.current === 'leader') return false;
    if (R2.ui && typeof R2.ui.togglePause === 'function') {
      R2.ui.togglePause();
      return true;
    }
    if (!dss || !dss.time || typeof dss.time.setPaused !== 'function') return false;
    if (typeof dss.time.unlock === 'function') dss.time.unlock('pause');
    else dss.time.pauseUnlocked = true;
    const ok = !!dss.time.setPaused(!dss.time.paused);
    refreshNav();
    return ok;
  }

  function wrapAutoTick() {
    if (autoTickWrapped) return;
    if (!R2.base || !R2.base.auto || typeof R2.base.auto.tick !== 'function') return;
    const oldTick = R2.base.auto.tick;
    R2.base.auto.tick = function (payload) {
      if (!payload || !(payload.dt > 0) || (dss && dss.time && dss.time.paused)) {
        return oldTick.apply(this, arguments);
      }
      const mult = getMultiplier();
      if (!(mult > 1)) {
        return oldTick.apply(this, arguments);
      }
      let remaining = payload.dt * mult;
      let lastRes;
      while (remaining > 0 && !(dss && dss.time && dss.time.paused)) {
        const slice = Math.min(MAX_AUTO_TICK_SLICE, remaining);
        remaining -= slice;
        lastRes = oldTick.call(this, Object.assign({}, payload, { dt: slice }));
      }
      return lastRes;
    };
    autoTickWrapped = true;
  }

  function makeNavButton(text, key, title, opts) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gm26' + (opts && opts.active ? ' active' : '');
    btn.textContent = text;
    btn.title = title;
    if (typeof btn.setAttribute === 'function') {
      btn.setAttribute('data-r3-speed', key);
    }
    if (btn.style) {
      btn.style.minWidth = opts && opts.minWidth ? opts.minWidth : '42px';
      btn.style.padding = opts && opts.padding ? opts.padding : '0 6px';
      btn.style.fontSize = opts && opts.fontSize ? opts.fontSize : '16px';
    }
    if (opts && opts.disabled) {
      btn.disabled = true;
    }
    if (opts && typeof opts.onClick === 'function' && typeof btn.addEventListener === 'function') {
      btn.addEventListener('click', opts.onClick);
    }
    return btn;
  }

  function appendNavSpeedControls() {
    if (!hasDom || !R2.ui || !R2.ui.navEl || R2.ui.navEl.hidden) return;
    if (R2.ui.current === 'leader') return;
    if (!dss || !dss.time) return;

    const navEl = R2.ui.navEl;
    if (typeof navEl.querySelectorAll === 'function') {
      const oldBtns = navEl.querySelectorAll('[data-r3-speed]');
      for (let i = 0; i < oldBtns.length; i += 1) {
        const node = oldBtns[i];
        if (node && typeof node.remove === 'function') {
          node.remove();
        }
      }
    }

    const idx = getIndex();
    const maxIdx = Math.max(0, tierCount() - 1);
    const label = getLabel();

    const downBtn = makeNavButton('-', 'down', '减速（-）', {
      minWidth: '42px',
      padding: '0 6px',
      fontSize: '16px',
      disabled: idx <= 0,
      onClick: function () { speedDown(); },
    });
    const cycleBtn = makeNavButton(
      label,
      'cycle',
      '时间流速：' + label + '（点击循环；快捷键 1-5 切档，+/- 调速，Space/P 暂停）',
      {
        minWidth: '68px',
        padding: '0 8px',
        fontSize: '17px',
        active: !dss.time.paused && idx > 0,
        onClick: function () { cycleSpeed(); },
      }
    );
    const upBtn = makeNavButton('+', 'up', '加速（+ / =）', {
      minWidth: '42px',
      padding: '0 6px',
      fontSize: '16px',
      disabled: idx >= maxIdx,
      onClick: function () { speedUp(); },
    });

    navEl.appendChild(downBtn);
    navEl.appendChild(cycleBtn);
    navEl.appendChild(upBtn);
  }

  function wrapNavRender() {
    if (navWrapped) return;
    if (!R2.ui || typeof R2.ui.zn !== 'function') return;
    const oldZn = R2.ui.zn;
    R2.ui.zn = function () {
      const res = oldZn.apply(this, arguments);
      appendNavSpeedControls();
      return res;
    };
    navWrapped = true;
  }

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function parseDigitHotkey(e) {
    const code = String(e.code || '');
    const m = /^(?:Digit|Numpad)([1-5])$/.exec(code);
    if (m) return Number(m[1]);
    const key = String(e.key || '');
    if (key >= '1' && key <= '5') return Number(key);
    return 0;
  }

  function onKeyDown(e) {
    if (!e) return;
    if (!R2.ui || !R2.ui.booted || R2.ui.current === 'leader') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableTarget(e.target) || isEditableTarget(hasDom ? document.activeElement : null)) return;

    const digit = parseDigitHotkey(e);
    if (digit >= 1 && digit <= 5) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      setSpeed(digit - 1, { unpause: true });
      return;
    }

    const code = String(e.code || '');
    const key = String(e.key || '');

    if (code === 'Equal' || code === 'NumpadAdd' || key === '+' || key === '=') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      speedUp();
      return;
    }

    if (code === 'Minus' || code === 'NumpadSubtract' || key === '-' || key === '_') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      speedDown();
      return;
    }

    if (code === 'Space') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      togglePause();
    }
  }

  wrapLoadState();
  unlockAll();
  wrapAutoTick();
  wrapNavRender();

  if (dss && typeof dss.on === 'function') {
    dss.on('newgame', function () {
      unlockAll();
    });
    dss.on('boot', function () {
      wrapLoadState();
      unlockAll();
      wrapAutoTick();
      wrapNavRender();
      refreshNav();
    });
    dss.on('speed', function () {
      refreshNav();
    });
  }

  if (hasDom && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', onKeyDown);
  }

  R2.r3Speed = {
    version: 1,
    tiers: TIERS,
    unlockAll,
    getIndex,
    getMultiplier,
    getLabel,
    setSpeed,
    speedUp,
    speedDown,
    cycleSpeed,
    togglePause,
  };
})();
