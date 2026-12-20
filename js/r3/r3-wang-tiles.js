// @ts-check
// [模块职责] R3 扩展（r3-wang-tiles）：使用 assets/r3/tiles/ 下手绘/精绘的 4x4 王氏瓦片精灵表（16 种边界组合），
//   在母港/殖民地地图渲染后即时替换重复刺眼的单张地板与真空贴图，让空间站甲板、舱外真空、行星地表与破损舱段层次清晰且无缝拼接。
// [公开接口]
//   R2.r3Wang.version              版本号（1）
//   R2.r3Wang.tileSize             单格像素尺寸（48）
//   R2.r3Wang.seeds                各王氏地形的哈希种子表
//   R2.r3Wang.sheets               各王氏地形对应的 4x4 精灵表路径映射
//   R2.r3Wang.hash2(x, y, seed)    确定性 2D 整数哈希（返回 uint32）
//   R2.r3Wang.edgeH(x, y, seed)    共享水平边色（0/1）
//   R2.r3Wang.edgeV(x, y, seed)    共享垂直边色（0/1）
//   R2.r3Wang.wangIndex(x, y, s)   计算格子 (x,y) 的 4 位王氏编号（N=1, E=2, S=4, W=8）
//   R2.r3Wang.tilePosition(idx)    将 0..15 编号映射为 4x4 精灵表的 CSS background-position
//   R2.r3Wang.getSheet(type)       返回指定地形的 4x4 PNG 精灵表路径
//   R2.r3Wang.applyTileElement(el) 对单个 .m1oy 节点应用王氏瓦片或矿脉镜像
//   R2.r3Wang.applyAll(root)       批量应用或恢复容器内所有 .m1oy 节点
//   R2.r3Wang.setEnabled(on)       开关王氏瓦片并立即刷新当前地图
//   R2.r3Wang.isEnabled()          查询当前开关状态
// [资源说明]
//   精灵表均为独立新增的 PNG（assets/r3/tiles/*_wang.png），未改动任何 assets/r2/* 文件；
//   不使用运行时 canvas 读像素，在 file:// 协议下零污染、零运行时绘制开销。
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  const TILE_SIZE = 48;

  const SEEDS = {
    station_deck: 11,
    planet_surface: 29,
    station_vacuum: 47,
    damaged_hull: 73,
  };

  const SHEET_URLS = {
    station_deck: 'assets/r3/tiles/station_deck_wang.png',
    planet_surface: 'assets/r3/tiles/planet_surface_wang.png',
    station_vacuum: 'assets/r3/tiles/station_vacuum_wang.png',
    damaged_hull: 'assets/r3/tiles/damaged_hull_wang.png',
  };

  const ORE_TERRAINS = {
    ore_vein: true,
    rare_ore_vein: true,
  };

  const TILE_RE = /(station_deck|planet_surface|station_vacuum|damaged_hull|ore_vein|rare_ore_vein)\.png/i;

  let enabled = true;
  /** @type {any} */
  let observer = null;
  let observedEl = null;
  let uiShowWrapped = false;

  /**
   * 确定性 2D 整数哈希（无符号 32 位）。
   * @param {number} ix
   * @param {number} iy
   * @param {number} seed
   * @returns {number}
   */
  function hash2(ix, iy, seed) {
    let h = (Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1)) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  }

  /**
   * 共享水平边色：格子 (x,y) 的北边 = 格子 (x,y-1) 的南边。
   * @param {number} x
   * @param {number} y
   * @param {number} seed
   * @returns {number} 0 或 1
   */
  function edgeH(x, y, seed) {
    return hash2(x, y, seed ^ 0x9e3779b1) & 1;
  }

  /**
   * 共享垂直边色：格子 (x,y) 的西边 = 格子 (x-1,y) 的东边。
   * @param {number} x
   * @param {number} y
   * @param {number} seed
   * @returns {number} 0 或 1
   */
  function edgeV(x, y, seed) {
    return hash2(x, y, seed ^ 0x85ebca6b) & 1;
  }

  /**
   * 计算 2 边色王氏瓦片编号（0..15）：N=1, E=2, S=4, W=8。
   * @param {number} x
   * @param {number} y
   * @param {number} seed
   * @returns {number}
   */
  function wangIndex(x, y, seed) {
    const n = edgeH(x, y, seed);
    const e = edgeV(x + 1, y, seed);
    const s = edgeH(x, y + 1, seed);
    const w = edgeV(x, y, seed);
    return n | (e << 1) | (s << 2) | (w << 3);
  }

  /**
   * 将王氏编号映射为 4x4 精灵表的 CSS background-position。
   * @param {number} idx 0..15
   * @returns {{ col: number, row: number, css: string }}
   */
  function tilePosition(idx) {
    const n = idx & 15;
    const col = n & 3;
    const row = (n >> 2) & 3;
    const px = ((col * 100) / 3).toFixed(4) + '%';
    const py = ((row * 100) / 3).toFixed(4) + '%';
    return { col, row, css: px + ' ' + py };
  }

  /**
   * 返回指定地形的 4x4 王氏精灵表 PNG 路径。
   * @param {string} type
   * @returns {string | null}
   */
  function getSheet(type) {
    if (!Object.prototype.hasOwnProperty.call(SHEET_URLS, type)) return null;
    return SHEET_URLS[type];
  }

  function detectTileType(bgImage) {
    if (!bgImage) return null;
    const m = TILE_RE.exec(String(bgImage));
    return m ? m[1].toLowerCase() : null;
  }

  function getStore(el) {
    if (el.dataset) return el.dataset;
    if (!el._r3Data) el._r3Data = {};
    return el._r3Data;
  }

  function restoreTileElement(el) {
    if (!el || !el.style) return false;
    const ds = getStore(el);
    if (ds.r3OrigBg !== undefined) {
      el.style.backgroundImage = ds.r3OrigBg;
      el.style.backgroundSize = '';
      el.style.backgroundPosition = '';
      el.style.transform = '';
      delete ds.r3Wang;
      return true;
    }
    return false;
  }

  /**
   * 对单个地砖 DOM 节点应用王氏瓦片（或矿脉镜像）。
   * @param {any} el
   * @returns {boolean}
   */
  function applyTileElement(el) {
    if (!el || !el.style) return false;
    const ds = getStore(el);

    if (!enabled) {
      return restoreTileElement(el);
    }

    if (ds.r3OrigBg === undefined && el.style.backgroundImage) {
      ds.r3OrigBg = el.style.backgroundImage;
    }

    const type = detectTileType(ds.r3OrigBg || el.style.backgroundImage);
    if (!type) return false;

    const x = Math.round((parseFloat(el.style.left) || 0) / TILE_SIZE);
    const y = Math.round((parseFloat(el.style.top) || 0) / TILE_SIZE);

    if (Object.prototype.hasOwnProperty.call(SHEET_URLS, type)) {
      const sheetUrl = getSheet(type);
      if (!sheetUrl) return false;
      const idx = wangIndex(x, y, SEEDS[type]);
      const pos = tilePosition(idx);
      el.style.backgroundImage = 'url("' + sheetUrl + '")';
      el.style.backgroundSize = '400% 400%';
      el.style.backgroundPosition = pos.css;
      ds.r3Wang = type + ':' + idx;
      return true;
    }

    if (Object.prototype.hasOwnProperty.call(ORE_TERRAINS, type)) {
      const flip = (hash2(x, y, 101) & 1) === 1;
      el.style.transform = flip ? 'scaleX(-1)' : '';
      ds.r3Wang = type + ':' + (flip ? 'flip' : 'norm');
      return true;
    }

    return false;
  }

  function applyAllIn(root) {
    if (!hasDom) return 0;
    const container = root || (typeof document.querySelector === 'function' ? document.querySelector('.htz .d3a6') : null);
    if (!container || typeof container.querySelectorAll !== 'function') return 0;
    const nodes = container.querySelectorAll('.m1oy');
    let count = 0;
    for (let i = 0; i < nodes.length; i += 1) {
      if (applyTileElement(nodes[i])) count += 1;
    }
    return count;
  }

  function disconnectObserver() {
    if (observer && typeof observer.disconnect === 'function') {
      try {
        observer.disconnect();
      } catch (err) {
        // 忽略清理异常
      }
    }
    observedEl = null;
  }

  function handleMutations(records) {
    if (!enabled || !records) return;
    for (let i = 0; i < records.length; i += 1) {
      const added = records[i] && records[i].addedNodes;
      if (!added) continue;
      for (let j = 0; j < added.length; j += 1) {
        const node = added[j];
        if (!node || node.nodeType !== 1) continue;
        if (node.classList && typeof node.classList.contains === 'function' && node.classList.contains('m1oy')) {
          applyTileElement(node);
        } else if (typeof node.querySelectorAll === 'function') {
          const inner = node.querySelectorAll('.m1oy');
          for (let k = 0; k < inner.length; k += 1) {
            applyTileElement(inner[k]);
          }
        }
      }
    }
  }

  function attachObserver() {
    if (!hasDom || typeof MutationObserver !== 'function') return;
    if (typeof document.querySelector !== 'function') return;
    const container = document.querySelector('.htz .d3a6');
    if (!container) {
      disconnectObserver();
      return;
    }
    if (observedEl === container) {
      applyAllIn(container);
      return;
    }
    disconnectObserver();
    if (!observer) {
      observer = new MutationObserver(handleMutations);
    }
    observer.observe(container, { childList: true, subtree: true });
    observedEl = container;
    applyAllIn(container);
  }

  function setEnabled(on) {
    enabled = !!on;
    applyAllIn();
    return enabled;
  }

  function wrapUiShow() {
    if (uiShowWrapped) return;
    if (!R2.ui || typeof R2.ui.show !== 'function') return;
    const oldShow = R2.ui.show;
    R2.ui.show = function (screen, arg) {
      const res = oldShow.apply(this, arguments);
      if (screen === 'base') {
        attachObserver();
      } else {
        disconnectObserver();
      }
      return res;
    };
    uiShowWrapped = true;
    if (R2.ui.current === 'base') {
      attachObserver();
    }
  }

  wrapUiShow();

  if (dss && typeof dss.on === 'function') {
    dss.on('boot', function () {
      wrapUiShow();
      if (R2.ui && R2.ui.current === 'base') {
        attachObserver();
      }
    });
  }

  R2.r3Wang = {
    version: 1,
    tileSize: TILE_SIZE,
    seeds: SEEDS,
    sheets: SHEET_URLS,
    hash2,
    edgeH,
    edgeV,
    wangIndex,
    tilePosition,
    getSheet,
    applyTileElement,
    applyAll: applyAllIn,
    setEnabled,
    isEnabled: function () { return enabled; },
  };
})();
