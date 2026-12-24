// @ts-check
// [模块职责] R4 类 Galgame 对话演出界面（r4-dialogue-ui）：
//   以本仓库手绘黑白纸墨美学（panel.png / paper.png / 楷体宋体 / 墨线边框）承载 R2.r4.dialogue 状态机：
//   - 全屏暗幕舞台（#r4-dialogue-overlay，z-index: 9000），含顶部标题/进度/控制栏（自动/记录/跳过/关闭）
//   - 双人竖版 480x640 立绘舞台（左/右槽位），当前说话者高亮微抬，倾听侧压暗，支持 bounce / shake / pulse 动效
//   - 底部手绘纸墨对话框：角色铭牌、24ms/字打字机、点击/空格/回车即时补全或推进、闪烁 ▼ 提示符
//   - 分支选项浮层：数字快捷键 1-4 与提示标签
//   - 历史记录弹窗（#r4-dialogue-log）与非侵入深空通讯浮动角标（#r4-comm-fab）
//   - 捕获阶段键盘监听，优先拦截 Esc / Space / Enter / 1-4，确保与 R3 r3-esc-back.js 零冲突
//   - 全局时钟自动暂停护盾：开播前记录 dss.time.paused 并暂停，收尾后精准恢复
// [公开接口]
//   R2.r4.dialogueUI.isOpen()           当前对话舞台是否处于打开状态
//   R2.r4.dialogueUI.isLogOpen()        当前历史记录弹窗是否打开
//   R2.r4.dialogueUI.openLog()          打开本幕对话历史记录
//   R2.r4.dialogueUI.closeLog()         关闭历史记录弹窗
//   R2.r4.dialogueUI.toggleAuto()       切换自动播放模式
//   R2.r4.dialogueUI.isAuto()           查询当前是否处于自动播放
//   R2.r4.dialogueUI.render(snap)       手动刷新当前舞台快照
//   R2.r4.dialogueUI.refreshCommBadge() 刷新右上角待播深空通讯角标
//   R2.r4.dialogueUI.mount()            在 DOM 就绪时挂载样式、舞台与监听
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const r4 = R2.r4 = R2.r4 || {};
  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  const STYLE_ID = 'r4-dialogue-ui-style';
  const OVERLAY_ID = 'r4-dialogue-overlay';
  const LOG_ID = 'r4-dialogue-log';
  const COMM_FAB_ID = 'r4-comm-fab';
  const TYPE_INTERVAL_MS = 24;

  const CATEGORY_LABELS = Object.freeze({
    prologue: '序章',
    main: '主线',
    meet: '初遇',
    bond: '羁绊',
    gift: '赠礼',
    chat: '闲聊',
    quest: '委托',
    milestone: '里程碑',
    story: '剧情',
  });

  const VALID_MOODS = Object.freeze({
    bounce: true,
    shake: true,
    pulse: true,
  });

  let mounted = false;
  let subscribed = false;
  let uiShowHooked = false;
  let autoMode = false;
  let logOpen = false;
  let openState = false;

  // 时钟自动暂停护盾状态
  let pauseShieldActive = false;
  let prevPaused = false;

  // 打字机与自动播放计时器
  let typeTimer = null;
  let autoTimer = null;
  let typingFullText = '';
  let typingShown = 0;
  let isTyping = false;
  let lastStepKey = '';

  /** @type {any} */
  let dom = null;

  function getDss() {
    return globalThis.dss || null;
  }

  function dlg() {
    return r4.dialogue || null;
  }

  function core() {
    return r4.core || null;
  }

  function assetUrl(rel) {
    if (typeof R2.asset === 'function') return R2.asset(rel);
    return 'assets/r2/' + String(rel || '').replace(/^\/+/, '');
  }

  function isDomReady() {
    return hasDom && Boolean(document.body);
  }

  function clearTypeTimer() {
    if (typeTimer !== null) {
      if (typeof clearInterval === 'function') clearInterval(typeTimer);
      typeTimer = null;
    }
  }

  function clearAutoTimer() {
    if (autoTimer !== null) {
      if (typeof clearTimeout === 'function') clearTimeout(autoTimer);
      autoTimer = null;
    }
  }

  function engagePauseShield() {
    if (pauseShieldActive) return;
    const dss = getDss();
    if (!dss || !dss.time) return;
    try {
      prevPaused = Boolean(dss.time.paused);
      pauseShieldActive = true;
      if (!prevPaused) {
        dss.time.pauseUnlocked = true;
        if (typeof dss.time.setPaused === 'function') {
          dss.time.setPaused(true);
        } else {
          dss.time.paused = true;
        }
        if (R2.ui && typeof R2.ui.zn === 'function') {
          R2.ui.zn();
        }
      }
    } catch (_e) {}
  }

  function releasePauseShield() {
    if (!pauseShieldActive) return;
    const engine = dlg();
    if (engine && typeof engine.isPlaying === 'function' && engine.isPlaying()) {
      return;
    }
    pauseShieldActive = false;
    const dss = getDss();
    if (!dss || !dss.time) return;
    try {
      if (typeof dss.time.setPaused === 'function') {
        dss.time.setPaused(prevPaused);
      } else {
        dss.time.paused = prevPaused;
      }
      if (R2.ui && typeof R2.ui.zn === 'function') {
        R2.ui.zn();
      }
    } catch (_e) {}
  }

  function buildStylesheet() {
    const paperUrl = assetUrl('bg/paper.png');
    const panelUrl = assetUrl('ui/panel.png');
    return [
      '/* R4 类 Galgame 手绘纸墨对话舞台样式 */',
      '#' + OVERLAY_ID + ' {',
      '  position: fixed; inset: 0; z-index: 9000;',
      '  background: rgba(10, 12, 16, 0.72);',
      '  display: flex; flex-direction: column; justify-content: space-between;',
      '  padding: 14px 22px 20px; box-sizing: border-box;',
      '  font-family: "KaiTi", "STKaiti", "Kaiti SC", "Songti SC", "Noto Serif CJK SC", serif;',
      '  color: #1a1a1a; user-select: none; -webkit-user-select: none;',
      '}',
      '#' + OVERLAY_ID + '[hidden] { display: none !important; }',
      '.r4-dlg-topbar {',
      '  flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px;',
      '  background: rgba(250, 246, 238, 0.96) url("' + paperUrl + '") center / cover no-repeat;',
      '  border: 2px solid #1a1a1a; box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.45);',
      '  border-radius: 3px; padding: 7px 14px; max-width: 1080px; width: 100%; margin: 0 auto;',
      '  box-sizing: border-box;',
      '}',
      '.r4-dlg-meta { display: flex; align-items: center; gap: 10px; min-width: 0; }',
      '.r4-dlg-cat {',
      '  display: inline-block; padding: 2px 8px; border-radius: 2px;',
      '  background: #1a1a1a; color: #faf6ee; font-size: 12px; font-weight: 700; letter-spacing: 1px;',
      '  flex: 0 0 auto;',
      '}',
      '.r4-dlg-title {',
      '  font-size: 18px; font-weight: 700; color: #161616; letter-spacing: 1px;',
      '  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;',
      '}',
      '.r4-dlg-progress {',
      '  font-size: 13px; color: #4d473d; font-weight: 700; flex: 0 0 auto;',
      '  padding: 1px 7px; border: 1px solid #998f7e; border-radius: 2px; background: rgba(255,255,255,0.65);',
      '}',
      '.r4-dlg-controls { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; flex-wrap: wrap; }',
      '.r4-dlg-ctrl {',
      '  appearance: none; cursor: pointer; background: #faf6ee; color: #1a1a1a;',
      '  border: 2px solid #1a1a1a; box-shadow: 2px 2px 0 rgba(0,0,0,0.3);',
      '  border-radius: 2px; padding: 4px 10px; font-size: 13px; font-weight: 700; font-family: inherit;',
      '  transition: transform 0.08s ease, background 0.12s ease;',
      '}',
      '.r4-dlg-ctrl:hover { background: #efe6d4; transform: translate(-1px, -1px); }',
      '.r4-dlg-ctrl.is-active { background: #1a1a1a; color: #faf6ee; }',
      '.r4-dlg-stage {',
      '  position: relative; flex: 1 1 auto; min-height: 0;',
      '  max-width: 1080px; width: 100%; margin: 0 auto;',
      '  display: flex; align-items: flex-end; justify-content: space-between; gap: 24px;',
      '  padding: 10px 36px 0; box-sizing: border-box; pointer-events: none;',
      '}',
      '.r4-dlg-slot {',
      '  position: relative; flex: 0 0 auto; display: flex; flex-direction: column; align-items: center;',
      '  justify-content: flex-end; transition: transform 0.22s ease, filter 0.22s ease, opacity 0.22s ease;',
      '  opacity: 0; transform: translateY(10px) scale(0.95);',
      '}',
      '.r4-dlg-slot.has-actor { opacity: 1; }',
      '.r4-dlg-slot.is-speaking { filter: brightness(1.04); transform: translateY(-8px) scale(1.04); z-index: 3; }',
      '.r4-dlg-slot.is-dim { filter: brightness(0.62) saturate(0.84); transform: translateY(2px) scale(0.96); z-index: 1; }',
      '.r4-dlg-portrait-wrap {',
      '  height: clamp(190px, 38vh, 300px); aspect-ratio: 3 / 4;',
      '  background: rgba(250, 246, 238, 0.92);',
      '  border: 3px solid #1a1a1a; box-shadow: 5px 5px 0 rgba(0, 0, 0, 0.5);',
      '  border-radius: 4px; overflow: hidden; display: flex; align-items: flex-end; justify-content: center;',
      '}',
      '.r4-dlg-portrait {',
      '  width: 100%; height: 100%; object-fit: cover; object-position: top center; display: block;',
      '}',
      '.r4-dlg-slot-tag {',
      '  margin-top: 6px; padding: 2px 10px; background: rgba(26, 26, 26, 0.88); color: #faf6ee;',
      '  border-radius: 2px; font-size: 13px; font-weight: 700; letter-spacing: 1px;',
      '}',
      '.r4-dlg-slot.bounce, .r4-dlg-slot.r4-mood-bounce { animation: r4DlgBounce 0.42s ease; }',
      '.r4-dlg-slot.shake, .r4-dlg-slot.r4-mood-shake { animation: r4DlgShake 0.36s ease; }',
      '.r4-dlg-slot.pulse, .r4-dlg-slot.r4-mood-pulse { animation: r4DlgPulse 0.55s ease; }',
      '@keyframes r4DlgBounce {',
      '  0% { transform: translateY(-8px) scale(1.04); }',
      '  35% { transform: translateY(-22px) scale(1.06); }',
      '  70% { transform: translateY(-5px) scale(1.03); }',
      '  100% { transform: translateY(-8px) scale(1.04); }',
      '}',
      '@keyframes r4DlgShake {',
      '  0%, 100% { transform: translate(0, -8px) scale(1.04); }',
      '  20% { transform: translate(-8px, -8px) scale(1.04); }',
      '  40% { transform: translate(8px, -8px) scale(1.04); }',
      '  60% { transform: translate(-5px, -8px) scale(1.04); }',
      '  80% { transform: translate(5px, -8px) scale(1.04); }',
      '}',
      '@keyframes r4DlgPulse {',
      '  0%, 100% { transform: translateY(-8px) scale(1.04); filter: brightness(1.04); }',
      '  50% { transform: translateY(-10px) scale(1.08); filter: brightness(1.16); }',
      '}',
      '.r4-dlg-choices {',
      '  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);',
      '  width: min(560px, calc(100% - 32px)); z-index: 6; pointer-events: auto;',
      '  background: rgba(250, 246, 238, 0.97) url("' + paperUrl + '") center / cover no-repeat;',
      '  border: 3px solid #1a1a1a; box-shadow: 6px 6px 0 rgba(0, 0, 0, 0.55);',
      '  border-radius: 4px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px;',
      '  box-sizing: border-box;',
      '}',
      '.r4-dlg-choices[hidden] { display: none !important; }',
      '.r4-dlg-choice-prompt { font-size: 16px; font-weight: 700; color: #2b261f; border-bottom: 1px solid #c9beaa; padding-bottom: 6px; }',
      '.r4-dlg-choice-btn {',
      '  appearance: none; cursor: pointer; text-align: left;',
      '  display: flex; align-items: center; justify-content: space-between; gap: 10px;',
      '  padding: 10px 14px; background: #faf6ee; color: #161616;',
      '  border: 2px solid #1a1a1a; box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.3);',
      '  border-radius: 3px; font-family: inherit; font-size: 16px; font-weight: 700;',
      '  transition: transform 0.08s ease, background 0.12s ease;',
      '}',
      '.r4-dlg-choice-btn:hover:not(:disabled) { background: #f2e6cf; transform: translate(-1px, -1px); }',
      '.r4-dlg-choice-btn:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }',
      '.r4-dlg-choice-main { display: flex; align-items: center; gap: 10px; min-width: 0; }',
      '.r4-dlg-choice-key {',
      '  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;',
      '  width: 24px; height: 24px; border-radius: 2px; background: #1a1a1a; color: #faf6ee;',
      '  font-size: 13px; font-weight: 700;',
      '}',
      '.r4-dlg-choice-hint {',
      '  flex: 0 0 auto; font-size: 12px; padding: 2px 7px; border-radius: 2px;',
      '  background: #f6e7c8; border: 1px solid #7d5419; color: #4d3006;',
      '}',
      '.r4-dlg-box-wrap {',
      '  position: relative; flex: 0 0 auto; max-width: 1080px; width: 100%; margin: 8px auto 0;',
      '  padding-top: 18px; box-sizing: border-box;',
      '}',
      '.r4-dlg-nameplate {',
      '  position: absolute; top: 0; left: 22px; z-index: 4;',
      '  background: #1a1a1a; color: #faf6ee; border: 2px solid #1a1a1a;',
      '  box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.35); border-radius: 3px 3px 0 0;',
      '  padding: 4px 18px; font-size: 18px; font-weight: 700; letter-spacing: 2px;',
      '}',
      '.r4-dlg-nameplate[hidden] { display: none !important; }',
      '.r4-dlg-box {',
      '  position: relative; min-height: 132px; cursor: pointer; box-sizing: border-box;',
      '  background: rgba(250, 246, 238, 0.98) url("' + paperUrl + '") center / cover no-repeat;',
      '  border: 3px solid #1a1a1a; box-shadow: 6px 6px 0 rgba(0, 0, 0, 0.55);',
      '  border-radius: 4px; padding: 26px 32px 28px;',
      '}',
      '.r4-dlg-box.has-panel-border {',
      '  border-image-source: url("' + panelUrl + '");',
      '  border-image-slice: 64 fill;',
      '  border-image-width: 24px;',
      '}',
      '.r4-dlg-text {',
      '  margin: 0; font-size: 20px; line-height: 1.75; color: #161616;',
      '  min-height: 70px; white-space: pre-wrap; word-break: break-word;',
      '}',
      '.r4-dlg-text.is-narration { font-style: italic; color: #363027; }',
      '.r4-dlg-footer {',
      '  position: absolute; right: 18px; bottom: 10px; display: flex; align-items: center; gap: 10px;',
      '  font-size: 13px; color: #5b5346;',
      '}',
      '.r4-dlg-next-ind {',
      '  display: inline-block; font-size: 16px; color: #1a1a1a; font-weight: 700;',
      '  animation: r4DlgBlink 0.95s infinite ease-in-out;',
      '}',
      '.r4-dlg-next-ind[hidden] { display: none !important; }',
      '@keyframes r4DlgBlink {',
      '  0%, 100% { opacity: 1; transform: translateY(0); }',
      '  50% { opacity: 0.25; transform: translateY(3px); }',
      '}',
      '#' + LOG_ID + ' {',
      '  position: fixed; inset: 0; z-index: 9100; background: rgba(10, 12, 16, 0.65);',
      '  display: flex; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box;',
      '  font-family: "KaiTi", "STKaiti", "Kaiti SC", "Songti SC", "Noto Serif CJK SC", serif;',
      '}',
      '#' + LOG_ID + '[hidden] { display: none !important; }',
      '.r4-log-card {',
      '  width: min(760px, 100%); max-height: 78vh; display: flex; flex-direction: column;',
      '  background: #faf6ee url("' + paperUrl + '") center / cover no-repeat;',
      '  border: 3px solid #1a1a1a; box-shadow: 6px 6px 0 rgba(0, 0, 0, 0.55);',
      '  border-radius: 4px; overflow: hidden; color: #1a1a1a;',
      '}',
      '.r4-log-head {',
      '  flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between;',
      '  padding: 12px 18px; border-bottom: 2px solid #1a1a1a; background: rgba(242, 234, 219, 0.9);',
      '}',
      '.r4-log-title { font-size: 20px; font-weight: 700; letter-spacing: 2px; margin: 0; }',
      '.r4-log-body { flex: 1 1 auto; overflow-y: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 10px; }',
      '.r4-log-entry {',
      '  padding: 8px 12px; border-left: 3px solid #1a1a1a; background: rgba(255, 255, 255, 0.72);',
      '  border-radius: 0 3px 3px 0;',
      '}',
      '.r4-log-speaker { font-size: 14px; font-weight: 700; color: #2b261f; margin-bottom: 3px; }',
      '.r4-log-line { font-size: 16px; line-height: 1.6; color: #1a1a1a; white-space: pre-wrap; }',
      '#' + COMM_FAB_ID + ' {',
      '  position: fixed; bottom: 72px; right: 16px; z-index: 8200;',
      '  appearance: none; cursor: pointer;',
      '  background: rgba(250, 246, 238, 0.97); color: #1a1a1a;',
      '  border: 2px solid #1a1a1a; box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.45);',
      '  border-radius: 3px; padding: 8px 14px; font-size: 14px; font-weight: 700;',
      '  font-family: "KaiTi", "STKaiti", "Kaiti SC", "Songti SC", "Noto Serif CJK SC", serif;',
      '  animation: r4CommPulse 2.2s infinite ease-in-out;',
      '}',
      '#' + COMM_FAB_ID + '.r4-comm-beside-tracker { bottom: 72px; right: 16px; }',
      '#' + COMM_FAB_ID + ':hover { background: #f2e4c7; transform: translate(-1px, -1px); }',
      '#' + COMM_FAB_ID + '[hidden] { display: none !important; }',
      '@keyframes r4CommPulse {',
      '  0%, 100% { box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.45); }',
      '  50% { box-shadow: 3px 3px 0 rgba(124, 61, 18, 0.65), 0 0 10px rgba(186, 128, 36, 0.45); }',
      '}',
      '@media (max-width: 720px) {',
      '  #' + OVERLAY_ID + ' { padding: 10px 10px 14px; }',
      '  .r4-dlg-stage { padding: 6px 8px 0; gap: 10px; }',
      '  .r4-dlg-portrait-wrap { height: clamp(140px, 30vh, 210px); }',
      '  .r4-dlg-text { font-size: 17px; }',
      '  #' + COMM_FAB_ID + '.r4-comm-beside-tracker { top: 66px; right: 16px; }',
      '}',
    ].join('\n');
  }

  function ensureStyle() {
    if (!isDomReady()) return;
    if (core() && typeof core().ensureBaseStyle === 'function') {
      core().ensureBaseStyle();
    }
    if (document.getElementById(STYLE_ID)) return;
    const head = document.head || document.body;
    if (!head || typeof head.appendChild !== 'function') return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = buildStylesheet();
    head.appendChild(style);
  }

  function createSlot(side) {
    const slot = document.createElement('div');
    slot.className = 'r4-dlg-slot r4-dlg-slot-' + side;
    slot.setAttribute('data-side', side);
    const wrap = document.createElement('div');
    wrap.className = 'r4-dlg-portrait-wrap';
    const img = document.createElement('img');
    img.className = 'r4-dlg-portrait';
    img.alt = '';
    wrap.appendChild(img);
    const tag = document.createElement('div');
    tag.className = 'r4-dlg-slot-tag';
    slot.appendChild(wrap);
    slot.appendChild(tag);
    return { root: slot, img: img, tag: tag };
  }

  function buildDom() {
    if (!isDomReady()) return null;
    if (dom && dom.overlay && dom.overlay.parentNode) return dom;

    const existingOverlay = document.getElementById(OVERLAY_ID);
    if (existingOverlay && existingOverlay.parentNode) {
      existingOverlay.parentNode.removeChild(existingOverlay);
    }
    const existingLog = document.getElementById(LOG_ID);
    if (existingLog && existingLog.parentNode) {
      existingLog.parentNode.removeChild(existingLog);
    }
    const existingFab = document.getElementById(COMM_FAB_ID);
    if (existingFab && existingFab.parentNode) {
      existingFab.parentNode.removeChild(existingFab);
    }

    const overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '深空对话演出');

    // 顶部栏
    const topbar = document.createElement('div');
    topbar.className = 'r4-dlg-topbar';

    const meta = document.createElement('div');
    meta.className = 'r4-dlg-meta';
    const catEl = document.createElement('span');
    catEl.className = 'r4-dlg-cat';
    const titleEl = document.createElement('span');
    titleEl.className = 'r4-dlg-title';
    const progressEl = document.createElement('span');
    progressEl.className = 'r4-dlg-progress';
    meta.appendChild(catEl);
    meta.appendChild(titleEl);
    meta.appendChild(progressEl);

    const controls = document.createElement('div');
    controls.className = 'r4-dlg-controls';

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'r4-dlg-ctrl';
    autoBtn.textContent = '自动 (Auto)';
    autoBtn.addEventListener('click', function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      toggleAuto();
    });

    const logBtn = document.createElement('button');
    logBtn.type = 'button';
    logBtn.className = 'r4-dlg-ctrl';
    logBtn.textContent = '记录 (Log)';
    logBtn.addEventListener('click', function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      if (logOpen) closeLog(); else openLog();
    });

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'r4-dlg-ctrl';
    skipBtn.textContent = '跳过 (Skip)';
    skipBtn.addEventListener('click', function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      clearTypeTimer();
      clearAutoTimer();
      if (dlg() && typeof dlg().skip === 'function') dlg().skip();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'r4-dlg-ctrl';
    closeBtn.textContent = '关闭 (Esc)';
    closeBtn.addEventListener('click', function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      if (dlg() && typeof dlg().close === 'function') dlg().close();
    });

    controls.appendChild(autoBtn);
    controls.appendChild(logBtn);
    controls.appendChild(skipBtn);
    controls.appendChild(closeBtn);

    topbar.appendChild(meta);
    topbar.appendChild(controls);

    // 舞台与左右立绘槽
    const stage = document.createElement('div');
    stage.className = 'r4-dlg-stage';
    const leftSlot = createSlot('left');
    const rightSlot = createSlot('right');

    // 分支选项面板
    const choicesEl = document.createElement('div');
    choicesEl.className = 'r4-dlg-choices';
    choicesEl.hidden = true;

    stage.appendChild(leftSlot.root);
    stage.appendChild(choicesEl);
    stage.appendChild(rightSlot.root);

    // 底部对话框
    const boxWrap = document.createElement('div');
    boxWrap.className = 'r4-dlg-box-wrap';

    const nameplate = document.createElement('div');
    nameplate.className = 'r4-dlg-nameplate';
    nameplate.hidden = true;

    const box = document.createElement('div');
    box.className = 'r4-dlg-box';

    const textEl = document.createElement('p');
    textEl.className = 'r4-dlg-text';

    const footer = document.createElement('div');
    footer.className = 'r4-dlg-footer';
    const hintEl = document.createElement('span');
    hintEl.className = 'r4-dlg-keyhint';
    hintEl.textContent = '点击 / Space 继续';
    const nextInd = document.createElement('span');
    nextInd.className = 'r4-dlg-next-ind';
    nextInd.textContent = '▼';
    nextInd.hidden = true;
    footer.appendChild(hintEl);
    footer.appendChild(nextInd);

    box.appendChild(textEl);
    box.appendChild(footer);
    box.addEventListener('click', function () {
      handleAdvanceAction();
    });

    boxWrap.appendChild(nameplate);
    boxWrap.appendChild(box);

    overlay.appendChild(topbar);
    overlay.appendChild(stage);
    overlay.appendChild(boxWrap);

    // 历史记录弹窗
    const logModal = document.createElement('div');
    logModal.id = LOG_ID;
    logModal.hidden = true;
    logModal.setAttribute('role', 'dialog');
    logModal.setAttribute('aria-modal', 'true');
    logModal.setAttribute('aria-label', '对话历史记录');
    logModal.addEventListener('click', function (ev) {
      if (ev && ev.target === logModal) closeLog();
    });

    const logCard = document.createElement('div');
    logCard.className = 'r4-log-card';
    const logHead = document.createElement('div');
    logHead.className = 'r4-log-head';
    const logTitle = document.createElement('h3');
    logTitle.className = 'r4-log-title';
    logTitle.textContent = '通讯对话记录';
    const logCloseBtn = document.createElement('button');
    logCloseBtn.type = 'button';
    logCloseBtn.className = 'r4-dlg-ctrl';
    logCloseBtn.textContent = '关闭 (Esc)';
    logCloseBtn.addEventListener('click', function () {
      closeLog();
    });
    logHead.appendChild(logTitle);
    logHead.appendChild(logCloseBtn);

    const logBody = document.createElement('div');
    logBody.className = 'r4-log-body';

    logCard.appendChild(logHead);
    logCard.appendChild(logBody);
    logModal.appendChild(logCard);

    // 非侵入右上通讯队列角标
    const commFab = document.createElement('button');
    commFab.id = COMM_FAB_ID;
    commFab.type = 'button';
    commFab.hidden = true;
    commFab.textContent = '✉ 收到深空通讯 (0)';
    commFab.addEventListener('click', function () {
      if (dlg() && typeof dlg().playNextQueued === 'function') {
        dlg().playNextQueued();
      }
    });

    document.body.appendChild(overlay);
    document.body.appendChild(logModal);
    document.body.appendChild(commFab);

    dom = {
      overlay: overlay,
      catEl: catEl,
      titleEl: titleEl,
      progressEl: progressEl,
      autoBtn: autoBtn,
      logBtn: logBtn,
      skipBtn: skipBtn,
      closeBtn: closeBtn,
      leftSlot: leftSlot,
      rightSlot: rightSlot,
      choicesEl: choicesEl,
      nameplate: nameplate,
      box: box,
      textEl: textEl,
      hintEl: hintEl,
      nextInd: nextInd,
      logModal: logModal,
      logBody: logBody,
      commFab: commFab,
    };
    return dom;
  }

  function scheduleAutoAdvance() {
    clearAutoTimer();
    if (!autoMode || !openState || logOpen) return;
    const engine = dlg();
    const snap = engine && typeof engine.getActive === 'function' ? engine.getActive() : null;
    if (!snap || !snap.current || snap.current.type === 'choice') return;
    if (typeof setTimeout !== 'function') return;
    const delay = Math.max(1200, Math.min(3600, typingFullText.length * 45 + 600));
    autoTimer = setTimeout(function () {
      autoTimer = null;
      if (!autoMode || !openState || logOpen || isTyping) return;
      const cur = dlg() && typeof dlg().getActive === 'function' ? dlg().getActive() : null;
      if (!cur || !cur.current || cur.current.type === 'choice') return;
      if (dlg() && typeof dlg().next === 'function') dlg().next();
    }, delay);
  }

  function finishTyping() {
    clearTypeTimer();
    isTyping = false;
    typingShown = typingFullText.length;
    if (dom && dom.textEl) {
      dom.textEl.textContent = typingFullText;
    }
    const engine = dlg();
    const snap = engine && typeof engine.getActive === 'function' ? engine.getActive() : null;
    if (dom && dom.nextInd) {
      dom.nextInd.hidden = Boolean(snap && snap.current && snap.current.type === 'choice');
    }
    scheduleAutoAdvance();
  }

  function startTypewriter(fullText) {
    clearTypeTimer();
    clearAutoTimer();
    typingFullText = String(fullText || '');
    if (dom && dom.textEl) {
      dom.textEl.setAttribute('data-full-text', typingFullText);
    }
    if (!typingFullText || typeof setInterval !== 'function') {
      finishTyping();
      return;
    }
    isTyping = true;
    typingShown = 1;
    if (dom && dom.textEl) {
      dom.textEl.textContent = typingFullText.slice(0, typingShown);
    }
    if (dom && dom.nextInd) {
      dom.nextInd.hidden = true;
    }
    if (typingShown >= typingFullText.length) {
      finishTyping();
      return;
    }
    typeTimer = setInterval(function () {
      typingShown += 1;
      if (dom && dom.textEl) {
        dom.textEl.textContent = typingFullText.slice(0, typingShown);
      }
      if (typingShown >= typingFullText.length) {
        finishTyping();
      }
    }, TYPE_INTERVAL_MS);
  }

  function handleAdvanceAction() {
    if (!openState || logOpen) return false;
    const engine = dlg();
    if (!engine || typeof engine.getActive !== 'function') return false;
    const snap = engine.getActive();
    if (!snap || !snap.current) return false;
    if (snap.current.type === 'choice') return false;
    if (isTyping) {
      finishTyping();
      return true;
    }
    clearAutoTimer();
    if (typeof engine.next === 'function') {
      engine.next();
      return true;
    }
    return false;
  }

  function updateSlot(slotObj, actor, isActiveSpeaker, mood) {
    const root = slotObj.root;
    const classes = ['r4-dlg-slot', 'r4-dlg-slot-' + String(root.getAttribute('data-side') || '')];
    if (actor && actor.id) {
      classes.push('has-actor');
      classes.push(isActiveSpeaker ? 'is-speaking' : 'is-dim');
      const m = String(mood || actor.mood || '');
      if (isActiveSpeaker && VALID_MOODS[m]) {
        classes.push(m);
        classes.push('r4-mood-' + m);
      }
      const src = actor.portrait || assetUrl('leaders/' + actor.id + '.png');
      if (slotObj.img.getAttribute('src') !== src) {
        slotObj.img.src = src;
      }
      slotObj.img.alt = actor.name || actor.id;
      slotObj.tag.textContent = actor.name || actor.id;
      root.hidden = false;
    } else {
      root.hidden = true;
    }
    root.className = classes.join(' ');
  }

  function renderChoices(current) {
    if (!dom || !dom.choicesEl) return;
    const host = dom.choicesEl;
    while (host.firstChild) host.removeChild(host.firstChild);

    if (!current || current.type !== 'choice' || !Array.isArray(current.options)) {
      host.hidden = true;
      return;
    }

    const promptEl = document.createElement('div');
    promptEl.className = 'r4-dlg-choice-prompt';
    promptEl.textContent = current.prompt || '请选择回应：';
    host.appendChild(promptEl);

    for (let i = 0; i < current.options.length; i += 1) {
      const opt = current.options[i];
      const idx = i;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'r4-dlg-choice-btn';
      btn.setAttribute('data-choice-index', String(idx));
      if (opt.disabled) btn.disabled = true;

      const main = document.createElement('span');
      main.className = 'r4-dlg-choice-main';
      const keyBadge = document.createElement('span');
      keyBadge.className = 'r4-dlg-choice-key';
      keyBadge.textContent = String(idx + 1);
      const labelSpan = document.createElement('span');
      labelSpan.textContent = opt.label || '';
      main.appendChild(keyBadge);
      main.appendChild(labelSpan);
      btn.appendChild(main);

      if (opt.hint) {
        const hintSpan = document.createElement('span');
        hintSpan.className = 'r4-dlg-choice-hint';
        hintSpan.textContent = opt.hint;
        btn.appendChild(hintSpan);
      }

      btn.addEventListener('click', function (ev) {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        if (opt.disabled) return;
        if (dlg() && typeof dlg().choose === 'function') {
          dlg().choose(idx);
        }
      });

      host.appendChild(btn);
    }

    host.hidden = false;
  }

  function renderLogEntries() {
    if (!dom || !dom.logBody) return;
    const body = dom.logBody;
    while (body.firstChild) body.removeChild(body.firstChild);
    const engine = dlg();
    const snap = engine && typeof engine.getActive === 'function' ? engine.getActive() : null;
    const list = snap && Array.isArray(snap.transcript) ? snap.transcript : [];
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'r4-log-entry';
      empty.textContent = '暂无对话记录。';
      body.appendChild(empty);
      return;
    }
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      const row = document.createElement('div');
      row.className = 'r4-log-entry';
      const sp = document.createElement('div');
      sp.className = 'r4-log-speaker';
      sp.textContent = item.name || '旁白';
      const line = document.createElement('div');
      line.className = 'r4-log-line';
      line.textContent = item.text || '';
      row.appendChild(sp);
      row.appendChild(line);
      body.appendChild(row);
    }
  }

  function refreshAutoButton() {
    if (!dom || !dom.autoBtn) return;
    dom.autoBtn.textContent = autoMode ? '自动中 (Auto)' : '自动 (Auto)';
    if (autoMode) {
      dom.autoBtn.className = 'r4-dlg-ctrl is-active';
    } else {
      dom.autoBtn.className = 'r4-dlg-ctrl';
    }
  }

  function refreshCommBadge() {
    if (!isDomReady()) return;
    if (!dom) mount();
    if (!dom || !dom.commFab) return;
    const engine = dlg();
    const q = engine && typeof engine.getQueue === 'function' ? engine.getQueue() : [];
    const playing = Boolean(engine && typeof engine.isPlaying === 'function' && engine.isPlaying());
    const onLeader = Boolean(R2.ui && R2.ui.current === 'leader');
    const shouldShow = q.length > 0 && !playing && !onLeader;
    dom.commFab.hidden = !shouldShow;
    if (shouldShow) {
      dom.commFab.textContent = '✉ 收到深空通讯 (' + q.length + ')';
      const tracker = typeof document.getElementById === 'function' ? document.getElementById('r4-quest-tracker') : null;
      const trackerVisible = Boolean(tracker && !tracker.hidden);
      dom.commFab.className = trackerVisible ? 'r4-comm-beside-tracker' : '';
    }
  }

  function render(snapshot) {
    const engine = dlg();
    const snap = snapshot !== undefined
      ? snapshot
      : (engine && typeof engine.getActive === 'function' ? engine.getActive() : null);

    if (!snap || !snap.current) {
      openState = false;
      logOpen = false;
      lastStepKey = '';
      clearTypeTimer();
      clearAutoTimer();
      isTyping = false;
      typingFullText = '';
      typingShown = 0;
      if (dom) {
        dom.overlay.hidden = true;
        dom.logModal.hidden = true;
        dom.choicesEl.hidden = true;
      }
      releasePauseShield();
      refreshCommBadge();
      return;
    }

    engagePauseShield();
    openState = true;

    if (!isDomReady()) return;
    if (!mounted) mount();
    if (!dom) return;

    dom.overlay.hidden = false;
    dom.catEl.textContent = CATEGORY_LABELS[snap.category] || String(snap.category || '剧情');
    dom.titleEl.textContent = String(snap.title || snap.sceneId || '深空通讯');
    const stepNum = Math.min(Number(snap.total) || 1, (Number(snap.index) || 0) + 1);
    const totalNum = Math.max(1, Number(snap.total) || 1);
    dom.progressEl.textContent = stepNum + ' / ' + totalNum;
    refreshAutoButton();

    const cur = snap.current;
    const activeSide = cur.type === 'say' ? cur.side : null;
    const stage = snap.stage || {};
    updateSlot(dom.leftSlot, stage.left, activeSide === 'left', cur.mood);
    updateSlot(dom.rightSlot, stage.right, activeSide === 'right', cur.mood);

    const stepKey = String(snap.sceneId || '') + '#' + String(snap.index) + '#' + String(cur.type) + '#' + String(cur.text || cur.prompt || '');
    const isNewStep = stepKey !== lastStepKey;
    lastStepKey = stepKey;

    if (cur.type === 'choice') {
      clearTypeTimer();
      clearAutoTimer();
      isTyping = false;
      dom.nameplate.hidden = true;
      dom.textEl.className = 'r4-dlg-text is-narration';
      dom.textEl.textContent = cur.prompt || '请选择回应：';
      dom.hintEl.textContent = '按 1–4 或点击选项';
      dom.nextInd.hidden = true;
      renderChoices(cur);
    } else {
      renderChoices(null);
      if (cur.type === 'say' && cur.name) {
        dom.nameplate.textContent = cur.name;
        dom.nameplate.hidden = false;
        dom.textEl.className = 'r4-dlg-text';
      } else {
        dom.nameplate.hidden = true;
        dom.textEl.className = 'r4-dlg-text is-narration';
      }
      dom.hintEl.textContent = '点击 / Space 继续';
      if (isNewStep) {
        startTypewriter(cur.text || '');
      }
    }

    if (logOpen) {
      renderLogEntries();
      dom.logModal.hidden = false;
    }
    refreshCommBadge();
  }

  function openLog() {
    if (!openState) return false;
    logOpen = true;
    clearAutoTimer();
    if (dom && dom.logModal) {
      renderLogEntries();
      dom.logModal.hidden = false;
    }
    return true;
  }

  function closeLog() {
    if (!logOpen) return false;
    logOpen = false;
    if (dom && dom.logModal) {
      dom.logModal.hidden = true;
    }
    if (!isTyping) scheduleAutoAdvance();
    return true;
  }

  function toggleAuto() {
    autoMode = !autoMode;
    refreshAutoButton();
    if (autoMode && !isTyping) {
      scheduleAutoAdvance();
    } else {
      clearAutoTimer();
    }
    return autoMode;
  }

  function isAuto() {
    return autoMode;
  }

  function isOpen() {
    return openState;
  }

  function isLogOpen() {
    return logOpen;
  }

  function isEscapeEvent(e) {
    if (!e) return false;
    return e.key === 'Escape' || e.key === 'Esc' || e.code === 'Escape';
  }

  function stopEvent(e) {
    if (!e) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
  }

  function onKeyDownCapture(e) {
    if (!openState || !e) return;

    if (isEscapeEvent(e)) {
      stopEvent(e);
      if (logOpen) {
        closeLog();
      } else if (dlg() && typeof dlg().close === 'function') {
        dlg().close();
      }
      return;
    }

    if (logOpen) {
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const key = String(e.key || '');
    const code = String(e.code || '');

    // 阻止 P 键在对话暂停护盾生效时干扰全局时钟状态
    if (key.toLowerCase() === 'p') {
      stopEvent(e);
      return;
    }

    const engine = dlg();
    const snap = engine && typeof engine.getActive === 'function' ? engine.getActive() : null;
    const cur = snap ? snap.current : null;

    if (cur && cur.type === 'choice' && key >= '1' && key <= '4') {
      const idx = Number(key) - 1;
      const opts = Array.isArray(cur.options) ? cur.options : [];
      if (opts[idx] && !opts[idx].disabled) {
        stopEvent(e);
        if (typeof engine.choose === 'function') {
          engine.choose(idx);
        }
      }
      return;
    }

    if (key === ' ' || code === 'Space' || key === 'Enter' || code === 'Enter') {
      stopEvent(e);
      if (!cur || cur.type !== 'choice') {
        handleAdvanceAction();
      }
    }
  }

  function ensureSubscription() {
    if (subscribed) return;
    const engine = dlg();
    if (!engine || typeof engine.subscribe !== 'function') return;
    subscribed = true;
    engine.subscribe(function (snap) {
      render(snap);
    });
  }

  function hookUiShow() {
    if (uiShowHooked) return;
    if (!R2.ui || typeof R2.ui.show !== 'function') return;
    uiShowHooked = true;
    const origShow = R2.ui.show;
    R2.ui.show = function r4DialogueUiWrappedShow(id, opts) {
      const res = origShow.call(this, id, opts);
      refreshCommBadge();
      return res;
    };
  }

  function mount() {
    ensureSubscription();
    if (!isDomReady()) return false;
    if (!mounted) {
      mounted = true;
      ensureStyle();
      buildDom();
      hookUiShow();
      if (typeof window.addEventListener === 'function') {
        window.addEventListener('keydown', onKeyDownCapture, true);
      }
      const dss = getDss();
      if (dss && typeof dss.on === 'function') {
        dss.on('boot', function () {
          refreshCommBadge();
        });
      }
    }
    const engine = dlg();
    if (engine && typeof engine.getActive === 'function') {
      const active = engine.getActive();
      if (active) {
        render(active);
      } else {
        refreshCommBadge();
      }
    }
    return true;
  }

  r4.dialogueUI = {
    isOpen: isOpen,
    isLogOpen: isLogOpen,
    openLog: openLog,
    closeLog: closeLog,
    toggleAuto: toggleAuto,
    isAuto: isAuto,
    render: render,
    refreshCommBadge: refreshCommBadge,
    mount: mount,
    finishTyping: finishTyping,
  };

  ensureSubscription();
  if (hasDom) {
    if (document.body) {
      mount();
    } else if (typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', function () {
        mount();
      });
    }
  }
})();
