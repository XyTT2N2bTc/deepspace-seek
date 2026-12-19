// @ts-check
// R2 终局层：监听世界胜利事件，在任何屏幕上方显示胜负结算；提供“查看终端”和“重新开始”。
// 只使用手绘背景/面板/按钮图片，不程序绘制美术。
(function () {
  'use strict';
  const R2 = globalThis.R2 = globalThis.R2 || {};
  const LINE = { explore: '探索胜利', industry: '工业胜利', conquest: '征服胜利' };
  let overlay = null;
  let shownFor = null;

  /** 取得当前终局信息。 */
  function currentVictory() {
    try {
      if (R2.world && typeof R2.world.victory === 'function') {
        const v = R2.world.victory();
        if (v && v.gameOver) return v;
      }
    } catch (err) { /* 降级 */ }
    return null;
  }

  /** 从事件/终局对象里拆出 winner。 */
  function winnerOf(payload, fallback) {
    if (payload && payload.winner) return payload.winner;
    if (fallback && fallback.winner) return fallback.winner;
    if (payload && payload.leaderId) return payload;
    return null;
  }

  /** 显示结算层。 */
  function show(payload) {
    if (typeof document === 'undefined' || !document.body) return;
    const victory = currentVictory();
    const winner = winnerOf(payload, victory) || {};
    const leaderId = String(winner.leaderId || winner.id || '');
    const line = String(winner.line || (payload && payload.line) || (victory && victory.winner && victory.winner.line) || '');
    const day = winner.day !== undefined ? winner.day : (payload && payload.day !== undefined ? payload.day : (victory && victory.winner && victory.winner.day));
    const key = leaderId + '|' + line + '|' + day;
    if (shownFor === key && overlay && document.body.contains(overlay)) return;
    shownFor = key;
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    if (!R2.ui || !R2.ui.ensure) return;
    R2.ui.ensure();
    const root = R2.ui.root || document.body;
    const player = R2.world && typeof R2.world.playerLeader === 'function' ? R2.world.playerLeader() : (R2.state && R2.state.leader);
    let name = leaderId;
    try {
      if (R2.world && typeof R2.world.leaderInfo === 'function') {
        const info = R2.world.leaderInfo(leaderId);
        if (info && info.name) name = String(info.name);
      }
    } catch (err) { /* 降级 */ }
    const won = leaderId === player;
    overlay = document.createElement('div');
    overlay.className = 'r2-gameover';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.backgroundImage = 'url("' + R2.asset('bg/paper.png') + '")';
    const card = document.createElement('div');
    card.className = 'r2-gameover-card r2-panel';
    const title = document.createElement('div');
    title.className = 'r2-gameover-title';
    title.textContent = won ? '你赢了' : '对局结束';
    card.appendChild(title);
    const lineText = document.createElement('div');
    lineText.className = 'r2-gameover-line';
    lineText.textContent = (winner.leaderId || leaderId ? (won ? '你' : name) : '一位领袖') + ' 达成' + (LINE[line] || line || '胜利') + (day !== undefined && day !== null ? '（第 ' + day + ' 天）' : '') + '。';
    card.appendChild(lineText);
    const hint = document.createElement('div');
    hint.className = 'r2-gameover-hint';
    hint.textContent = '对局已经结束。可以查看数据库终端里的胜利进度，或清空本局存档重新选择领袖。';
    card.appendChild(hint);
    const actions = document.createElement('div');
    actions.className = 'r2-gameover-actions';
    const terminal = R2.ui.button('查看数据库终端', function () {
      close();
      if (R2.ui.screens && R2.ui.screens.terminal) R2.ui.show('terminal');
    });
    const restart = R2.ui.button('重新开始', function () {
      try {
        if (typeof dss !== 'undefined' && dss.save && typeof dss.save.clear === 'function') dss.save.clear();
      } catch (err) { console.warn('[R2.gameover] clear save failed', err); }
      try { window.location.reload(); } catch (err) { close(); }
    });
    const stay = R2.ui.button('留在本页', function () { close(); });
    actions.appendChild(terminal);
    actions.appendChild(restart);
    actions.appendChild(stay);
    card.appendChild(actions);
    overlay.appendChild(card);
    root.appendChild(overlay);
  }

  /** 关闭结算层。 */
  function close() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    shownFor = null;
  }

  R2.gameover = { show: show, close: close };

  if (typeof dss !== 'undefined' && dss && typeof dss.on === 'function') {
    dss.on('r2_world_victory', function (payload) { show(payload); });
    dss.on('boot', function () {
      try {
        const v = currentVictory();
        if (v) show(v);
      } catch (err) { /* 不阻塞启动 */ }
    });
  }
})();
