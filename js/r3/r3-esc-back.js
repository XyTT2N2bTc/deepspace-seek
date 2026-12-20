// @ts-check
// [模块职责] R3 扩展（r3-esc-back）：提供统一的 Esc 返回上一级功能，兼容 R2 各界面本地 Esc 行为：
//   1. 关闭结算弹窗（.qci9t）
//   2. 在 2D 太空（space）中，若本帧按 Esc 前存在目标选中或优先目标，让 r2-space-ui.js 先清除选中；再次按 Esc 返回上一级
//   3. 在母港（base）中，先让 r2-base-ui.js 取消建造/选中格子（通过 defaultPrevented）；若无，则依次收起已展开的建造/殖民地浮层；不会退回领袖选择页
//   4. 在输入框聚焦时，Esc 仅失焦退出编辑，不跳转界面
//   5. 其他界面按导航历史栈返回上一级（自动去重防环）；历史为空时，space 优先回 starmap，其余回 base
// [公开接口]
//   R2.r3Esc.version        版本号（1）
//   R2.r3Esc.back()         程序化触发一次返回上一级
//   R2.r3Esc.getHistory()   获取当前导航历史栈副本
//   R2.r3Esc.clearHistory() 清空导航历史栈
// [监听顺序说明]
//   r2-base-ui.js 与 r2-space-ui.js 都是在各自 render() 内动态向 window 注册冒泡阶段 keydown 监听。
//   因此在包裹 R2.ui.show 时，每次切换界面完成渲染后都会把本模块的冒泡监听重新挂到末尾，确保一定晚于界面本地 Esc 处理。
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  const MAX_HISTORY = 20;
  /** @type {string[]} */
  const history = [];

  let navigatingBack = false;
  let spaceHadSelection = false;
  let uiShowWrapped = false;

  function clearHistory() {
    history.length = 0;
  }

  function isEscapeEvent(e) {
    if (!e) return false;
    return e.key === 'Escape' || e.key === 'Esc' || e.code === 'Escape';
  }

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function detectSpaceSelection() {
    try {
      if (R2.space && typeof R2.space.getState === 'function') {
        const st = R2.space.getState();
        if (st && st.player && st.player.focusTargetId) {
          return true;
        }
      }
    } catch (err) {
      // 忽略外部状态读取异常
    }
    if (hasDom && typeof document.querySelector === 'function') {
      const targetPanel = document.querySelector('.w2q');
      if (targetPanel && targetPanel.classList && typeof targetPanel.classList.contains === 'function') {
        if (!targetPanel.classList.contains('pqh')) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * 捕获阶段快照：r2-space-ui.js 处理 Esc 时不会调用 preventDefault()，
   * 因此需要在其执行前记录当前 2D 太空是否存在选中/优先目标。
   */
  function onKeyDownCapture(e) {
    if (!isEscapeEvent(e)) return;
    spaceHadSelection = false;
    if (R2.ui && R2.ui.current === 'space') {
      spaceHadSelection = detectSpaceSelection();
    }
  }

  /**
   * 执行一次“返回上一级”判定。
   * @param {{ fromKey?: boolean }} [opts]
   * @returns {{ ok: boolean, action: string, panel?: string, from?: string, to?: string }}
   */
  function back(opts) {
    // 优先级 1：关闭结算弹窗
    if (hasDom && typeof document.querySelector === 'function') {
      const modal = document.querySelector('.qci9t');
      if (modal && modal.isConnected !== false) {
        if (R2.gameover && typeof R2.gameover.close === 'function') {
          R2.gameover.close();
        } else if (modal.parentNode && typeof modal.parentNode.removeChild === 'function') {
          modal.parentNode.removeChild(modal);
        }
        return { ok: true, action: 'close_gameover' };
      }
    }

    const ui = R2.ui;
    if (!ui || !ui.current) {
      return { ok: false, action: 'noop' };
    }

    const cur = ui.current;

    // 优先级 2：2D 太空本地 Esc 已清除选中/优先目标，本次不再跳转界面
    if (opts && opts.fromKey && cur === 'space' && spaceHadSelection) {
      spaceHadSelection = false;
      return { ok: true, action: 'space_clear' };
    }

    // 优先级 3：母港界面依次收起已展开的建造 / 殖民地浮层，不退回领袖选择页
    if (cur === 'base') {
      if (hasDom && typeof document.querySelector === 'function') {
        const panelKeys = ['build', 'side'];
        for (let i = 0; i < panelKeys.length; i += 1) {
          const key = panelKeys[i];
          const btn = document.querySelector('.htz .r2fs-dock button[data-key="' + key + '"][aria-expanded="true"]');
          if (btn && btn.isConnected !== false && typeof btn.click === 'function') {
            btn.click();
            return { ok: true, action: 'close_panel', panel: key };
          }
        }
      }
      return { ok: false, action: 'noop' };
    }

    // 优先级 4：领袖选择页或未启动时不处理
    if (cur === 'leader' || ui.booted === false) {
      return { ok: false, action: 'noop' };
    }

    // 优先级 5：弹出历史栈或按默认父级回退
    const screens = ui.screens || {};
    /** @type {string | null} */
    let dest = null;
    while (history.length > 0) {
      const candidate = history.pop();
      if (candidate && candidate !== cur && candidate !== 'leader' && screens[candidate]) {
        dest = candidate;
        break;
      }
    }

    if (!dest) {
      if (cur === 'space') {
        dest = screens.starmap ? 'starmap' : (screens.base ? 'base' : null);
      } else {
        dest = screens.base ? 'base' : null;
      }
    }

    if (!dest || typeof ui.show !== 'function') {
      return { ok: false, action: 'noop' };
    }

    navigatingBack = true;
    try {
      ui.show(dest);
    } finally {
      navigatingBack = false;
    }
    return { ok: true, action: 'back', from: cur, to: dest };
  }

  function onKeyDown(e) {
    if (!isEscapeEvent(e)) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) {
      spaceHadSelection = false;
      return;
    }
    if (e.defaultPrevented) {
      spaceHadSelection = false;
      return;
    }
    if (!R2.ui || !R2.ui.booted) {
      spaceHadSelection = false;
      return;
    }

    const active = hasDom && document.activeElement ? document.activeElement : null;
    const editable = isEditableTarget(active) ? active : (isEditableTarget(e.target) ? e.target : null);
    if (editable) {
      if (typeof editable.blur === 'function') {
        editable.blur();
      }
      if (typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
      spaceHadSelection = false;
      return;
    }

    const res = back({ fromKey: true });
    spaceHadSelection = false;
    if (res && res.ok && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
  }

  function rebindBubbleListener() {
    if (!hasDom || typeof window.addEventListener !== 'function') return;
    if (typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', onKeyDown);
    }
    window.addEventListener('keydown', onKeyDown);
  }

  function wrapUiShow() {
    if (uiShowWrapped) return;
    if (!R2.ui || typeof R2.ui.show !== 'function') return;
    const oldShow = R2.ui.show;
    R2.ui.show = function (screen, arg) {
      const prev = R2.ui.current;
      if (!navigatingBack) {
        if (screen === 'base' || screen === 'leader') {
          clearHistory();
        } else if (prev && prev !== screen && prev !== 'leader') {
          // 去重防环：若目标界面已在历史中，先移除旧记录，再把上一级压栈，确保逐级返回不会来回跳
          const dupScreenIdx = history.indexOf(screen);
          if (dupScreenIdx !== -1) {
            history.splice(dupScreenIdx, 1);
          }
          const dupPrevIdx = history.indexOf(prev);
          if (dupPrevIdx !== -1) {
            history.length = dupPrevIdx + 1;
          } else {
            history.push(prev);
            while (history.length > MAX_HISTORY) {
              history.shift();
            }
          }
        }
      }
      const res = oldShow.apply(this, arguments);
      rebindBubbleListener();
      return res;
    };
    uiShowWrapped = true;
  }

  if (hasDom && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', onKeyDownCapture, { capture: true });
    rebindBubbleListener();
  }

  wrapUiShow();

  if (dss && typeof dss.on === 'function') {
    dss.on('newgame', clearHistory);
    dss.on('r2_world_start', clearHistory);
    dss.on('boot', function () {
      wrapUiShow();
      rebindBubbleListener();
    });
  }

  R2.r3Esc = {
    version: 1,
    back: function () { return back({ fromKey: false }); },
    getHistory: function () { return history.slice(); },
    clearHistory: clearHistory,
  };
})();
