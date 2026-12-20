(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;

  const STORAGE_KEY = 'r3_tutorial_v1';
  const STYLE_ID = 'r3-tutorial-style';
  const CARD_ID = 'r3-tutorial-card';
  const FAB_ID = 'r3-tutorial-fab';

  function hasBuilding(type) {
    try {
      if (!dss || !dss.build || typeof dss.build.list !== 'function') return false;
      const list = dss.build.list({ block: 'station_core' });
      for (let i = 0; i < list.length; i += 1) {
        if (list[i] && list[i].type === type) return true;
      }
    } catch (_e) {}
    return false;
  }

  function hasAnyBuilding(types) {
    for (let i = 0; i < types.length; i += 1) {
      if (hasBuilding(types[i])) return true;
    }
    return false;
  }

  function isRingVisible() {
    if (typeof document === 'undefined' || !document.querySelector) return false;
    const ring = document.querySelector('.htz .ffykw');
    if (!ring || !ring.style) return false;
    const disp = String(ring.style.display || '').trim().toLowerCase();
    return disp !== '' && disp !== 'none';
  }

  function openBuildPanel() {
    if (typeof document === 'undefined' || !document.querySelector) return;
    const btn = document.querySelector('.htz .r2fs-dock button[data-key="build"]');
    if (btn && btn.getAttribute('aria-expanded') === 'false' && typeof btn.click === 'function') {
      btn.click();
    }
  }

  function openSavePanel() {
    if (R2.r3Save && typeof R2.r3Save.openModal === 'function') {
      R2.r3Save.openModal();
      return;
    }
    if (typeof document !== 'undefined' && document.querySelector) {
      const fab = document.querySelector('#r3-save-fab, .r3-save-fab');
      if (fab && typeof fab.click === 'function') fab.click();
    }
  }

  const STEPS = [
    {
      id: 'select_building',
      title: '查看建筑详情',
      hint: '点击空间站中央的「虫洞核心」查看面板，也可用 WASD 或拖拽移动视角。',
      check: function () {
        return isRingVisible();
      },
    },
    {
      id: 'build_solar',
      title: '建造太阳能板',
      hint: '打开左侧「建造」面板，在舱外蓝色星云真空区放置 1 座太阳能板。',
      actionLabel: '打开建造',
      action: openBuildPanel,
      check: function () {
        return hasBuilding('solar_panel');
      },
    },
    {
      id: 'build_agri',
      title: '开启太空农业',
      hint: '在空间站甲板上建造 1 座「水培温室」，稳定产出太空作物。',
      actionLabel: '打开建造',
      action: openBuildPanel,
      check: function () {
        return hasBuilding('hydroponic_bay');
      },
    },
    {
      id: 'speed_up',
      title: '加速时间流逝',
      hint: '按数字键 2~5 或点击底栏「+」加速时间，等待建筑施工完成。',
      actionLabel: '2× 加速',
      action: function () {
        if (R2.r3Speed && typeof R2.r3Speed.setSpeed === 'function') {
          R2.r3Speed.setSpeed(1);
        } else if (dss && dss.time && typeof dss.time.speed === 'number') {
          dss.time.speed = 1;
        }
      },
      check: function () {
        return Boolean(dss && dss.time && Number(dss.time.speed) > 0);
      },
    },
    {
      id: 'build_industry',
      title: '拓展加工产线',
      hint: '建造 1 座「生态加工坊」、「金属冶炼炉」或「小行星捕获器」。',
      actionLabel: '打开建造',
      action: openBuildPanel,
      check: function () {
        return hasAnyBuilding(['bio_processor', 'metal_smelter', 'asteroid_catcher']);
      },
    },
    {
      id: 'explore_nav',
      title: '探索星图与科技',
      hint: '点击底栏「星图」或「科技树」，查看星系格局与科技解锁。',
      actionLabel: '去看星图',
      action: function () {
        if (R2.ui && typeof R2.ui.show === 'function') R2.ui.show('starmap');
      },
      check: function () {
        const s = R2.state && R2.state.screen;
        return s === 'starmap' || s === 'tech';
      },
    },
    {
      id: 'save_game',
      title: '保存深空进度',
      hint: '点击左下角「存档」或按 F5 快速存档，完成新手引导！',
      actionLabel: '打开存档',
      action: openSavePanel,
      check: function () {
        if (typeof document !== 'undefined' && document.querySelector) {
          return Boolean(document.querySelector('.r3-save-modal, #r3-save-modal'));
        }
        return false;
      },
    },
  ];

  const TUTORIAL_CSS = [
    '#' + CARD_ID + ' {',
    '  position: fixed;',
    '  left: 74px;',
    '  top: calc(var(--r3-hud-bottom, 210px) + 42px);',
    '  width: 276px;',
    '  z-index: 28;',
    '  background: rgba(247, 244, 236, 0.96);',
    '  color: #1a1a1a;',
    '  border: 2px solid #1a1a1a;',
    '  border-radius: 6px;',
    '  padding: 10px 12px;',
    '  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.38);',
    '  font: 12px/1.45 "Microsoft YaHei", sans-serif;',
    '  box-sizing: border-box;',
    '}',
    '#' + CARD_ID + '[hidden] { display: none !important; }',
    '.r3-tut-head {',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: space-between;',
    '  margin-bottom: 4px;',
    '}',
    '.r3-tut-step {',
    '  font-size: 11px;',
    '  font-weight: 700;',
    '  color: #1f7a50;',
    '  background: rgba(31, 122, 80, 0.12);',
    '  border: 1px solid rgba(31, 122, 80, 0.35);',
    '  border-radius: 999px;',
    '  padding: 0 7px;',
    '}',
    '.r3-tut-title {',
    '  font-size: 14px;',
    '  font-weight: 700;',
    '  margin: 2px 0 4px 0;',
    '  color: #111;',
    '}',
    '.r3-tut-hint {',
    '  margin: 0 0 8px 0;',
    '  color: #333;',
    '  font-size: 12px;',
    '  line-height: 1.45;',
    '}',
    '.r3-tut-actions {',
    '  display: flex;',
    '  flex-wrap: wrap;',
    '  gap: 5px;',
    '  margin-bottom: 7px;',
    '}',
    '.r3-tut-btn {',
    '  padding: 3px 9px;',
    '  border: 1.5px solid #1a1a1a;',
    '  border-radius: 3px;',
    '  background: #fff;',
    '  color: #1a1a1a;',
    '  font: 600 11px/1.3 "Microsoft YaHei", sans-serif;',
    '  cursor: pointer;',
    '}',
    '.r3-tut-btn:hover { background: #1a1a1a; color: #f7f4ec; }',
    '.r3-tut-btn.primary { background: #1f7a50; color: #fff; border-color: #1f7a50; }',
    '.r3-tut-btn.primary:hover { background: #165c3b; }',
    '.r3-tut-btn.ghost { border-color: #999; color: #555; }',
    '.r3-tut-keys {',
    '  border-top: 1px dashed rgba(0, 0, 0, 0.22);',
    '  padding-top: 5px;',
    '  font-size: 10.5px;',
    '  color: #555;',
    '  letter-spacing: 0.2px;',
    '}',
    '#' + FAB_ID + ' {',
    '  position: fixed;',
    '  left: 8px;',
    '  bottom: 116px;',
    '  z-index: 75;',
    '  min-width: 50px;',
    '  padding: 5px 10px;',
    '  background: #f7f4ec;',
    '  color: #1a1a1a;',
    '  border: 2px solid #1a1a1a;',
    '  border-radius: 4px;',
    '  font: 700 12px/1.1 "Microsoft YaHei", sans-serif;',
    '  text-align: center;',
    '  cursor: pointer;',
    '  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);',
    '}',
    '#' + FAB_ID + ':hover { background: #1a1a1a; color: #f7f4ec; }',
    '#' + FAB_ID + '[hidden] { display: none !important; }',
  ].join('\n');

  let state = {
    stepIndex: 0,
    completed: false,
    dismissed: false,
    minimized: false,
  };

  let styleEl = null;
  let cardEl = null;
  let fabEl = null;
  let uiHooked = false;
  let eventsBound = false;
  let pollTimer = null;

  function loadState() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage.getItem) return;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const idx = Number(parsed.stepIndex);
        state = {
          stepIndex: Number.isInteger(idx) && idx >= 0 && idx < STEPS.length ? idx : 0,
          completed: Boolean(parsed.completed),
          dismissed: Boolean(parsed.dismissed),
          minimized: Boolean(parsed.minimized),
        };
      }
    } catch (_e) {}
  }

  function saveState() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage.setItem) return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_e) {}
  }

  function isBaseScreen() {
    if (R2.state && R2.state.screen) {
      return R2.state.screen === 'base';
    }
    if (typeof document !== 'undefined' && document.querySelector) {
      const htz = document.querySelector('.htz');
      return Boolean(htz && (htz.offsetWidth > 0 || htz.offsetHeight > 0));
    }
    return false;
  }

  function injectStyle() {
    if (typeof document === 'undefined' || !document.head) return;
    if (typeof document.getElementById === 'function' && document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = TUTORIAL_CSS;
    document.head.appendChild(st);
    styleEl = st;
  }

  function render() {
    if (typeof document === 'undefined' || !document.body) return;
    injectStyle();
    if (!fabEl) {
      fabEl = document.getElementById ? document.getElementById(FAB_ID) : null;
      if (!fabEl) {
        fabEl = document.createElement('button');
        fabEl.id = FAB_ID;
        fabEl.type = 'button';
        fabEl.textContent = '引导';
        fabEl.title = '打开/收起新手引导';
        fabEl.addEventListener('click', function (ev) {
          if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
          if (state.completed || state.dismissed || state.minimized) {
            open();
          } else {
            close();
          }
        });
        document.body.appendChild(fabEl);
      }
    }

    if (!cardEl) {
      cardEl = document.getElementById ? document.getElementById(CARD_ID) : null;
      if (!cardEl) {
        cardEl = document.createElement('div');
        cardEl.id = CARD_ID;
        document.body.appendChild(cardEl);
      }
    }

    const onBase = isBaseScreen();
    const isLeader = Boolean(R2.state && R2.state.screen === 'leader');
    fabEl.hidden = isLeader || !onBase;

    const showCard = onBase && !isLeader && !state.completed && !state.dismissed && !state.minimized;
    cardEl.hidden = !showCard;
    if (!showCard) return;

    const step = STEPS[state.stepIndex] || STEPS[STEPS.length - 1];
    const isLast = state.stepIndex >= STEPS.length - 1;

    // Sync top position with dynamic --r3-hud-bottom if present on .htz
    try {
      const htz = document.querySelector ? document.querySelector('.htz') : null;
      if (htz && typeof getComputedStyle === 'function') {
        const hb = getComputedStyle(htz).getPropertyValue('--r3-hud-bottom').trim();
        if (hb) cardEl.style.top = 'calc(' + hb + ' + 42px)';
      }
    } catch (_e) {}

    cardEl.textContent = '';

    const head = document.createElement('div');
    head.className = 'r3-tut-head';
    const badge = document.createElement('span');
    badge.className = 'r3-tut-step';
    badge.textContent = '新手引导 ' + (state.stepIndex + 1) + '/' + STEPS.length;
    const minBtn = document.createElement('button');
    minBtn.type = 'button';
    minBtn.className = 'r3-tut-btn ghost';
    minBtn.textContent = '收起';
    minBtn.addEventListener('click', close);
    head.appendChild(badge);
    head.appendChild(minBtn);
    cardEl.appendChild(head);

    const title = document.createElement('div');
    title.className = 'r3-tut-title';
    title.textContent = step.title;
    cardEl.appendChild(title);

    const hint = document.createElement('p');
    hint.className = 'r3-tut-hint';
    hint.textContent = step.hint;
    cardEl.appendChild(hint);

    const actions = document.createElement('div');
    actions.className = 'r3-tut-actions';

    if (step.actionLabel && typeof step.action === 'function') {
      const actBtn = document.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'r3-tut-btn';
      actBtn.textContent = step.actionLabel;
      actBtn.addEventListener('click', function () {
        try {
          step.action();
        } catch (_e) {}
        evaluate();
      });
      actions.appendChild(actBtn);
    }

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'r3-tut-btn primary';
    nextBtn.textContent = isLast ? '完成引导' : '下一步';
    nextBtn.addEventListener('click', nextStep);
    actions.appendChild(nextBtn);

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'r3-tut-btn ghost';
    skipBtn.textContent = '跳过';
    skipBtn.addEventListener('click', skip);
    actions.appendChild(skipBtn);

    cardEl.appendChild(actions);

    const keys = document.createElement('div');
    keys.className = 'r3-tut-keys';
    keys.textContent = 'WASD 平移 · 1-5 调速 · F5 快存 · Esc 返回';
    cardEl.appendChild(keys);
  }

  function evaluate() {
    if (state.completed || state.dismissed) return getState();
    const step = STEPS[state.stepIndex];
    if (step && typeof step.check === 'function') {
      let ok = false;
      try {
        ok = Boolean(step.check());
      } catch (_e) {
        ok = false;
      }
      if (ok) {
        if (state.stepIndex >= STEPS.length - 1) {
          state.completed = true;
        } else {
          state.stepIndex += 1;
        }
        saveState();
      }
    }
    render();
    return getState();
  }

  function nextStep() {
    if (state.stepIndex >= STEPS.length - 1) {
      state.completed = true;
    } else {
      state.stepIndex += 1;
    }
    saveState();
    render();
    return getState();
  }

  function open() {
    if (state.completed || state.dismissed) {
      state.stepIndex = 0;
      state.completed = false;
      state.dismissed = false;
    }
    state.minimized = false;
    saveState();
    render();
    return getState();
  }

  function close() {
    state.minimized = true;
    saveState();
    render();
    return getState();
  }

  function skip() {
    state.dismissed = true;
    state.minimized = true;
    saveState();
    render();
    return getState();
  }

  function reset() {
    state = {
      stepIndex: 0,
      completed: false,
      dismissed: false,
      minimized: false,
    };
    saveState();
    render();
    return getState();
  }

  function getState() {
    return {
      stepIndex: state.stepIndex,
      stepId: STEPS[state.stepIndex] ? STEPS[state.stepIndex].id : null,
      total: STEPS.length,
      completed: state.completed,
      dismissed: state.dismissed,
      minimized: state.minimized,
    };
  }

  function bindEvents() {
    if (eventsBound) return;
    if (dss && typeof dss.on === 'function') {
      const evs = ['build', 'taskdone', 'day', 'speed'];
      for (let i = 0; i < evs.length; i += 1) {
        try {
          dss.on(evs[i], function () {
            evaluate();
          });
        } catch (_e) {}
      }
    }
    eventsBound = true;
  }

  function hookUiShow() {
    if (uiHooked || !R2.ui || typeof R2.ui.show !== 'function') return;
    if (R2.ui.show._r3TutorialWrapped) {
      uiHooked = true;
      return;
    }
    const origShow = R2.ui.show;
    const wrapped = function () {
      const res = origShow.apply(this, arguments);
      if (typeof setTimeout === 'function') {
        setTimeout(function () {
          evaluate();
          render();
        }, 60);
      } else {
        evaluate();
        render();
      }
      return res;
    };
    wrapped._r3TutorialWrapped = true;
    R2.ui.show = wrapped;
    uiHooked = true;
  }

  function install() {
    loadState();
    bindEvents();
    hookUiShow();
    if (typeof document !== 'undefined') {
      render();
      if (typeof setInterval === 'function' && !pollTimer) {
        pollTimer = setInterval(function () {
          if (!state.completed && !state.dismissed) {
            evaluate();
          } else {
            render();
          }
        }, 500);
      }
    }
    return true;
  }

  R2.r3Tutorial = {
    STORAGE_KEY: STORAGE_KEY,
    STEPS: STEPS,
    install: install,
    open: open,
    close: close,
    skip: skip,
    reset: reset,
    nextStep: nextStep,
    evaluate: evaluate,
    getState: getState,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', install, { once: true });
    } else {
      install();
    }
  } else {
    install();
  }
})();
