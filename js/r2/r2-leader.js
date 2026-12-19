// @ts-check
// R2 领袖选择：读取 R2.world 的领袖（若尚未加载则用同 ID 的静态表），选择 2/4/8 人大地图后启动世界。
(function () {
  'use strict';
  const R2 = globalThis.R2 = globalThis.R2 || {};
  const FALLBACK = [
    { id: 'deepseek', name: 'DeepSeek', culture: 'cn', cultureName: '东陆共同体', home: '空间站' },
    { id: 'qwen', name: 'Qwen', culture: 'cn', cultureName: '东陆共同体', home: '行星地表' },
    { id: 'kimi', name: 'Kimi', culture: 'cn', cultureName: '东陆共同体', home: '小行星残骸' },
    { id: 'glm', name: 'GLM', culture: 'cn', cultureName: '东陆共同体', home: '空间站' },
    { id: 'gpt', name: 'GPT', culture: 'us', cultureName: '西环联合会', home: '行星地表' },
    { id: 'claude', name: 'Claude', culture: 'us', cultureName: '西环联合会', home: '空间站' },
    { id: 'gemini', name: 'Gemini', culture: 'us', cultureName: '西环联合会', home: '小行星残骸' },
    { id: 'grok', name: 'Grok', culture: 'us', cultureName: '西环联合会', home: '行星地表' },
  ];

  /** 取世界的领袖表；兼容数组或函数。 */
  function leaders() {
    try {
      const w = globalThis.R2 && R2.world;
      if (w) {
        if (Array.isArray(w.leaders)) return w.leaders;
        if (typeof w.leaders === 'function') {
          const list = w.leaders();
          if (Array.isArray(list)) return list;
        }
        if (typeof w.getLeaders === 'function') {
          const list2 = w.getLeaders();
          if (Array.isArray(list2)) return list2;
        }
      }
    } catch (err) {
      console.warn('[R2.leader] leaders() failed', err);
    }
    return FALLBACK;
  }

  /** 归一化一条领袖记录。 */
  function norm(x) {
    const id = String(x.id || x.leaderId || x.key || '');
    const fb = FALLBACK.find(function (f) { return f.id === id; });
    return {
      id: id,
      name: String(x.name || x.label || (fb && fb.name) || id),
      culture: String(x.culture || (fb && fb.culture) || ''),
      cultureName: String(x.cultureName || (fb && fb.cultureName) || x.culture || ''),
      home: String(x.home || x.homePort || (fb && fb.home) || ''),
    };
  }

  /** 渲染领袖选择屏。 */
  function render(root) {
    R2.ui.setBg(root, 'bg/title.png');
    const wrap = document.createElement('div');
    wrap.className = 'r2-leader';

    // 标题：优先手绘 logo；缺图时显示文字。
    const logo = R2.ui.img('ui/logo.png', '深空求索', 'r2-leader-logo');
    const fallbackTitle = document.createElement('div');
    fallbackTitle.className = 'r2-leader-title-fallback';
    fallbackTitle.textContent = '深空求索';
    logo.addEventListener('load', function () { fallbackTitle.classList.add('r2-hidden'); });
    wrap.appendChild(logo);
    wrap.appendChild(fallbackTitle);

    const list = leaders().map(norm).filter(function (x) { return x.id; });
    let picked = list.length ? list[0].id : null;
    let mapSize = 4;

    const grid = document.createElement('div');
    grid.className = 'r2-leader-grid';
    const cards = [];
    for (const leader of list) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'r2-leader-card' + (leader.id === picked ? ' selected' : '');
      card.dataset.leader = leader.id;
      const portrait = R2.ui.img('leaders/' + leader.id + '.png', leader.name, 'r2-leader-portrait');
      card.appendChild(portrait);
      const name = document.createElement('div');
      name.className = 'r2-leader-name';
      name.textContent = leader.name;
      card.appendChild(name);
      const culture = document.createElement('div');
      culture.className = 'r2-leader-culture';
      culture.textContent = (leader.cultureName || '') + (leader.home ? ' · ' + leader.home : '');
      card.appendChild(culture);
      card.addEventListener('click', function () {
        picked = leader.id;
        for (const c of cards) c.classList.toggle('selected', c.dataset.leader === picked);
        updateStart();
      });
      cards.push(card);
      grid.appendChild(card);
    }
    wrap.appendChild(grid);

    const hint = document.createElement('div');
    hint.className = 'r2-leader-hint';
    hint.textContent = '选择一位领袖与地图规模';

    const controls = document.createElement('div');
    controls.className = 'r2-leader-controls';
    const sizes = [
      { value: 2, label: '2 人 · 小地图' },
      { value: 4, label: '4 人 · 中地图' },
      { value: 8, label: '8 人 · 大地图' },
    ];
    const sizeButtons = [];
    for (const s of sizes) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'r2-btn' + (s.value === mapSize ? ' selected' : '');
      b.textContent = s.label;
      b.addEventListener('click', function () {
        mapSize = s.value;
        for (const x of sizeButtons) x.classList.toggle('selected', x.dataset.value === String(mapSize));
      });
      b.dataset.value = String(s.value);
      sizeButtons.push(b);
      controls.appendChild(b);
    }
    const start = R2.ui.button('启程', function () { startGame(); });
    controls.appendChild(start);
    wrap.appendChild(controls);
    wrap.appendChild(hint);
    root.appendChild(wrap);

    /** 刷新按钮可用状态与提示。 */
    function updateStart() {
      start.disabled = !picked;
      hint.textContent = picked ? '已选择 ' + (list.find(function (l) { return l.id === picked; }) || {}).name : '请选择领袖';
    }

    /** 开始：调用 R2.world.start，成功进入母港。 */
    function startGame() {
      if (!picked || start.disabled) return;
      start.disabled = true;
      hint.textContent = '正在建立星图……';
      const world = globalThis.R2 && R2.world;
      const call = world && typeof world.start === 'function'
        ? function () { return world.start(picked, mapSize); }
        : null;
      if (!call) {
        // 世界模块还没接上时的开发降级；最终应使用真正的 R2.world。
        R2.state.leader = picked;
        R2.state.mapSize = mapSize;
        hint.textContent = '世界模块尚未加载';
        start.disabled = false;
        return;
      }
      Promise.resolve()
        .then(call)
        .then(function (result) {
          if (result === false || (result && result.ok === false)) {
            hint.textContent = '启动失败：' + String((result && (result.reason || result.error)) || '未知原因');
            start.disabled = false;
            return;
          }
          R2.state.leader = picked;
          R2.state.mapSize = mapSize;
          if (R2.world && R2.world.playerLeader) {
            try { R2.state.leader = R2.world.playerLeader() || picked; } catch (err) { /* 保持 picked */ }
          }
          if (R2.ui.screens.base) {
            R2.ui.show('base');
          } else {
            hint.textContent = '世界已创建；母港界面尚未接入';
            start.disabled = false;
          }
        })
        .catch(function (err) {
          console.error('[R2.leader] start failed', err);
          hint.textContent = '启动失败：' + String(err && err.message ? err.message : err);
          start.disabled = false;
        });
    }

    updateStart();
  }

  R2.ui.register('leader', {
    label: '领袖',
    nav: false,
    order: 0,
    render: render,
  });
})();
