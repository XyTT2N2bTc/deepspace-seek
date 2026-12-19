// @ts-check
// R2 UI 骨架：屏幕登记/切换、资源路径、导航、图片按钮与可用性检查。只做 DOM 布局，不画美术。
(function () {
  'use strict';
  const R2 = globalThis.R2 = globalThis.R2 || {};
  R2.version = R2.version || 2;
  R2.state = R2.state || { screen: null, leader: null, mapSize: null };

  /** 图片相对仓库根的路径。 */
  R2.asset = function (path) {
    return 'assets/r2/' + String(path || '').replace(/^\/+/, '');
  };

  R2.ui = R2.ui || {};
  R2.ui.screens = R2.ui.screens || Object.create(null);
  R2.ui.order = R2.ui.order || [];
  R2.ui.current = null;
  R2.ui.root = null;
  R2.ui.screenEl = null;
  R2.ui.navEl = null;
  R2.ui.booted = false;

  /** 读取/登记 UI 是否已在页面启动。 */
  R2.ui.hasDom = function () {
    return typeof document !== 'undefined' && !!document.body;
  };

  /** 以图片路径设置元素背景。 */
  R2.ui.bg = function (el, path) {
    if (!el) return el;
    el.style.backgroundImage = 'url("' + R2.asset(path) + '")';
    return el;
  };

  /** 创建一张图片；缺图时隐藏，不产生替代图形。 */
  R2.ui.img = function (path, alt, cls) {
    const img = document.createElement('img');
    img.src = R2.asset(path);
    img.alt = alt || '';
    if (cls) img.className = cls;
    img.addEventListener('error', function () {
      img.classList.add('r2-hidden');
    });
    return img;
  };

  /** 创建手绘图片按钮；onClick 可为 click 处理器。 */
  R2.ui.button = function (label, onClick, cls) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'r2-btn' + (cls ? ' ' + cls : '');
    btn.textContent = label;
    if (typeof onClick === 'function') btn.addEventListener('click', onClick);
    return btn;
  };

  /** 给屏幕容器设置全屏背景图。 */
  R2.ui.setBg = function (el, path) {
    return R2.ui.bg(el, path);
  };

  /** 登记一个全屏屏幕：{ label, render(el, arg), nav, order }。 */
  R2.ui.register = function (id, spec) {
    if (typeof id !== 'string' || !id) throw new TypeError('[R2.ui] screen id required');
    if (!spec || typeof spec.render !== 'function') throw new TypeError('[R2.ui] render required: ' + id);
    if (R2.ui.screens[id]) console.warn('[R2.ui] duplicate screen, overwritten: ' + id);
    R2.ui.screens[id] = spec;
    if (!R2.ui.order.includes(id)) R2.ui.order.push(id);
    if (spec.order !== undefined) {
      R2.ui.order.sort(function (a, b) {
        const oa = R2.ui.screens[a].order === undefined ? 100 : R2.ui.screens[a].order;
        const ob = R2.ui.screens[b].order === undefined ? 100 : R2.ui.screens[b].order;
        return oa - ob;
      });
    }
    if (R2.ui.booted) {
      R2.ui.ensure();
      R2.ui.renderNav();
    }
    return spec;
  };

  /** 确保根节点和屏幕/导航节点存在。 */
  R2.ui.ensure = function () {
    if (!R2.ui.hasDom()) return false;
    if (R2.ui.root && document.body.contains(R2.ui.root)) return true;
    const root = document.createElement('div');
    root.id = 'r2-root';
    const screen = document.createElement('div');
    screen.id = 'r2-screen';
    screen.className = 'r2-screen';
    const nav = document.createElement('nav');
    nav.id = 'r2-nav';
    nav.className = 'r2-nav';
    nav.hidden = true;
    root.appendChild(screen);
    root.appendChild(nav);
    document.body.appendChild(root);
    R2.ui.root = root;
    R2.ui.screenEl = screen;
    R2.ui.navEl = nav;
    return true;
  };

  /** 重画导航；只显示 nav !== false 的屏幕。 */
  R2.ui.renderNav = function () {
    if (!R2.ui.navEl) return;
    const nav = R2.ui.navEl;
    nav.textContent = '';
    const current = R2.ui.screens[R2.ui.current];
    if (current && current.nav === false) {
      nav.hidden = true;
      return;
    }
    const ids = R2.ui.order.filter(function (id) {
      return R2.ui.screens[id] && R2.ui.screens[id].nav !== false;
    });
    nav.hidden = ids.length === 0;
    for (const id of ids) {
      const spec = R2.ui.screens[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'r2-tab' + (id === R2.ui.current ? ' active' : '');
      btn.textContent = spec.label || id;
      btn.addEventListener('click', function () {
        R2.ui.show(id);
      });
      nav.appendChild(btn);
    }
    if (typeof dss !== 'undefined' && dss.time && typeof dss.time.setPaused === 'function' && ids.length > 0) {
      const pause = document.createElement('button');
      pause.type = 'button';
      pause.className = 'r2-tab' + (dss.time.paused ? ' active' : '');
      pause.textContent = dss.time.paused ? '继续' : '暂停';
      pause.title = '暂停/继续全局时钟（P）';
      pause.addEventListener('click', function () {
        togglePause();
      });
      nav.appendChild(pause);
    }
  };

  /** 切换全局暂停。设计确认暂停是全局的，研究/产线/倒计时/战斗都停。 */
  function togglePause() {
    if (typeof dss === 'undefined' || !dss.time) return;
    if (R2.ui.current === 'leader') return;
    if (!dss.time.pauseUnlocked) dss.time.pauseUnlocked = true;
    const next = !dss.time.paused;
    if (typeof dss.time.setPaused === 'function') dss.time.setPaused(next);
    R2.ui.renderNav();
  }

  R2.ui.togglePause = togglePause;

  /** 切换全屏屏幕；id 未登记时只告警并保持现场。 */
  R2.ui.show = function (id, arg) {
    if (!R2.ui.screens[id]) {
      console.warn('[R2.ui] screen not registered: ' + String(id));
      return false;
    }
    if (!R2.ui.ensure()) return false;
    const spec = R2.ui.screens[id];
    const previous = R2.ui.screens[R2.ui.current];
    if (previous && typeof previous.leave === 'function') {
      try { previous.leave(); } catch (err) { console.warn('[R2.ui] leave failed: ' + R2.ui.current, err); }
    }
    R2.ui.screenEl.textContent = '';
    R2.ui.current = id;
    R2.state.screen = id;
    try {
      spec.render(R2.ui.screenEl, arg);
    } catch (err) {
      console.error('[R2.ui] render failed: ' + id, err);
      const pre = document.createElement('pre');
      pre.textContent = String(err && err.stack ? err.stack : err);
      pre.style.whiteSpace = 'pre-wrap';
      pre.style.color = '#fff';
      R2.ui.screenEl.appendChild(pre);
    }
    if (typeof spec.enter === 'function') {
      try { spec.enter(R2.ui.screenEl, arg); } catch (err) { console.warn('[R2.ui] enter failed: ' + id, err); }
    }
    R2.ui.renderNav();
    return true;
  };

  /** 重绘当前屏幕。 */
  R2.ui.refresh = function (arg) {
    if (R2.ui.current) R2.ui.show(R2.ui.current, arg);
  };

  /** 刷新视图（例如某个无导航的屏幕内部更新）。 */
  R2.ui.boot = function () {
    if (!R2.ui.hasDom() || R2.ui.booted) return;
    R2.ui.ensure();
    R2.ui.booted = true;
    if (typeof dss !== 'undefined' && dss.time) dss.time.pauseUnlocked = true;
    R2.ui.renderNav();
    let leader = R2.state.leader;
    if (!leader && globalThis.R2 && R2.world && typeof R2.world.playerLeader === 'function') {
      try { leader = R2.world.playerLeader(); } catch (err) { console.warn('[R2.ui] playerLeader failed', err); }
    }
    if (leader) {
      R2.state.leader = leader;
      if (R2.ui.screens.base) {
        R2.ui.show('base');
        return;
      }
    }
    if (R2.ui.screens.leader) {
      R2.ui.show('leader');
      return;
    }
    if (R2.ui.screens.base) {
      R2.ui.show('base');
      return;
    }
    const first = R2.ui.order.filter(function (id) { return R2.ui.screens[id] && R2.ui.screens[id].nav !== false; })[0];
    if (first) R2.ui.show(first);
  };

  if (typeof dss !== 'undefined' && dss && typeof dss.on === 'function') {
    dss.on('boot', function () {
      R2.ui.boot();
    });
  }
  if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', function (ev) {
      if (!ev || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (String(ev.key || '').toLowerCase() !== 'p') return;
      if (!R2.ui.booted) return;
      togglePause();
    });
  }
})();
