/* R2：全屏地图 + 可收起 UI 窗口（独立补丁；不依赖 base-ui 的内部私有函数）。 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.querySelector) return;
  var state = { hud: true, side: false, build: false, nav: true, mapbar: true };
  var root = null, dock = null;
  var items = [
    ['hud', '状态', ['.r2-base-top']],
    ['side', '殖民地', ['.r2-base-side']],
    ['build', '建造', ['.r2-base-build']],
    ['nav', '导航', ['#r2-nav']],
    ['mapbar', '地图栏', ['.r2-base-maphead', '.r2-base-mapstatus']]
  ];
  function navEl() { return document.querySelector('#r2-nav'); }
  function targets(key) {
    for (var i = 0; i < items.length; i += 1) if (items[i][0] === key) return items[i][2];
    return [];
  }
  function show(list, open) {
    for (var i = 0; i < list.length; i += 1) {
      var el = list[i] === '#r2-nav' ? navEl() : (root ? root.querySelector(list[i]) : null);
      if (el) el.classList.toggle('r2fs-collapsed', !open);
    }
  }
  function updateDock() {
    if (!dock) return;
    var bs = dock.querySelectorAll('button[data-key]');
    for (var i = 0; i < bs.length; i += 1) bs[i].setAttribute('aria-expanded', state[bs[i].getAttribute('data-key')] ? 'true' : 'false');
  }
  function applyState() {
    if (!root) return;
    root.classList.add('r2fs-base');
    root.classList.toggle('r2fs-hud-closed', !state.hud);
    root.classList.toggle('r2fs-side-open', state.side);
    show(targets('hud'), state.hud);
    show(targets('side'), state.side);
    show(targets('build'), state.build);
    show(targets('nav'), state.nav);
    show(targets('mapbar'), state.mapbar);
    updateDock();
  }
  function makeDock(r) {
    var d = r.querySelector('.r2fs-dock');
    if (d) return d;
    d = document.createElement('div');
    d.className = 'r2fs-dock';
    for (var i = 0; i < items.length; i += 1) {
      (function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = item[1];
        b.title = '展开/收起 ' + item[1];
        b.setAttribute('data-key', item[0]);
        b.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); state[item[0]] = !state[item[0]]; applyState(); });
        d.appendChild(b);
      }(items[i]));
    }
    r.appendChild(d);
    return d;
  }
  function fitMap(r) {
    var bs = r.querySelectorAll('button');
    for (var i = 0; i < bs.length; i += 1) {
      if (String(bs[i].textContent || '').trim() === '全图') { bs[i].click(); return; }
    }
    for (var j = 0; j < bs.length; j += 1) {
      if (String(bs[j].textContent || '').trim() === '居中') { bs[j].click(); return; }
    }
  }
  function sync() {
    var r = document.querySelector('.r2-base');
    if (!r || !r.isConnected || !(r.offsetWidth || r.offsetHeight)) {
      if (root) show(targets('nav'), true);
      root = null; dock = null;
      return;
    }
    if (root !== r) {
      root = r;
      root.classList.add('r2fs-base');
      state = { hud: true, side: false, build: false, nav: true, mapbar: true };
      dock = makeDock(root);
      setTimeout(function () { if (root === r) fitMap(r); }, 180);
    }
    if (!dock || !root.contains(dock)) dock = makeDock(root);
    applyState();
  }
  window.setInterval(sync, 250);
  sync();
})();
