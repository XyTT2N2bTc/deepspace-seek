(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};

  const STYLE_ID = 'r3-tech-tree-style';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const CARD_W = 184;
  const CARD_H = 78;
  const COL_GAP = 86;
  const ROW_GAP = 16;
  const BAND_GAP = 42;
  const BAND_HEAD_H = 28;
  const PAD_X = 28;
  const PAD_TOP = 54;
  const PAD_BOTTOM = 36;

  const COL_LABELS = [
    'T1 基础',
    'T2 进阶',
    'T3 文化分支',
    'T4 深化',
    'T5 尖端',
    '最终奇点',
  ];

  const BAND_LABELS = {
    east: '东陆共同体分支',
    west: '西环联合会分支',
  };

  const TREE_CSS = [
    '/* R3 Tech Tree: horizontal branching tree layout with SVG connectors */',
    '.r3-tree-toolbar {',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: space-between;',
    '  gap: 8px;',
    '  padding: 6px 10px;',
    '  margin-bottom: 6px;',
    '  background: rgba(247, 244, 236, 0.96);',
    '  border: 1.5px solid #1a1a1a;',
    '  border-radius: 4px;',
    '  font: 12px/1.2 "Microsoft YaHei", sans-serif;',
    '  flex: 0 0 auto;',
    '}',
    '.r3-tree-tb-group {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 6px;',
    '}',
    '.r3-tree-btn {',
    '  padding: 3px 9px;',
    '  border: 1.5px solid #1a1a1a;',
    '  border-radius: 3px;',
    '  background: #fff;',
    '  color: #1a1a1a;',
    '  font: 600 12px/1.2 "Microsoft YaHei", sans-serif;',
    '  cursor: pointer;',
    '}',
    '.r3-tree-btn:hover { background: #1a1a1a; color: #f7f4ec; }',
    '.r3-tree-btn.active { background: #1a1a1a; color: #f7f4ec; }',
    '.r3-tree-zoom-label {',
    '  min-width: 42px;',
    '  text-align: center;',
    '  font-weight: 700;',
    '  color: #222;',
    '}',
    '.r3-tree-legend {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 10px;',
    '  font-size: 11px;',
    '  color: #444;',
    '}',
    '.r3-tree-dot {',
    '  display: inline-block;',
    '  width: 9px;',
    '  height: 9px;',
    '  border-radius: 50%;',
    '  margin-right: 3px;',
    '  vertical-align: -1px;',
    '}',
    '.r3-tree-viewport.r3-tree-mode {',
    '  position: relative !important;',
    '  display: block !important;',
    '  overflow: auto !important;',
    '  cursor: grab;',
    '  background: radial-gradient(circle at 20% 25%, rgba(25, 42, 62, 0.08), transparent 55%), repeating-linear-gradient(0deg, rgba(0, 0, 0, 0.03) 0 1px, transparent 1px 28px), repeating-linear-gradient(90deg, rgba(0, 0, 0, 0.03) 0 1px, transparent 1px 28px);',
    '  border-radius: 4px;',
    '  min-height: 360px;',
    '  max-height: calc(100vh - 255px);',
    '}',
    '.r3-tree-viewport.r3-tree-mode.r3-dragging {',
    '  cursor: grabbing;',
    '  user-select: none;',
    '}',
    '.r3-tree-scale-wrap {',
    '  position: relative;',
    '  transform-origin: 0 0;',
    '}',
    '.r3-tree-canvas {',
    '  position: relative;',
    '  transform-origin: 0 0;',
    '}',
    '.r3-tree-edges {',
    '  position: absolute;',
    '  top: 0;',
    '  left: 0;',
    '  pointer-events: none;',
    '  z-index: 1;',
    '  overflow: visible;',
    '}',
    '.r3-tree-col-head {',
    '  position: absolute;',
    '  top: 12px;',
    '  height: 28px;',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: center;',
    '  font: 700 12px/1 "Microsoft YaHei", sans-serif;',
    '  color: #1f2a36;',
    '  background: rgba(255, 255, 255, 0.9);',
    '  border: 1.5px solid #2b3a4a;',
    '  border-radius: 999px;',
    '  z-index: 2;',
    '  pointer-events: none;',
    '  box-sizing: border-box;',
    '}',
    '.r3-tree-band {',
    '  position: absolute;',
    '  border-radius: 8px;',
    '  pointer-events: none;',
    '  z-index: 0;',
    '  box-sizing: border-box;',
    '}',
    '.r3-tree-band.band-east {',
    '  background: rgba(34, 139, 96, 0.06);',
    '  border: 1.5px dashed rgba(34, 139, 96, 0.35);',
    '}',
    '.r3-tree-band.band-west {',
    '  background: rgba(58, 102, 184, 0.06);',
    '  border: 1.5px dashed rgba(58, 102, 184, 0.35);',
    '}',
    '.r3-tree-band-label {',
    '  position: absolute;',
    '  top: 6px;',
    '  left: 12px;',
    '  font: 700 11px/1 "Microsoft YaHei", sans-serif;',
    '  letter-spacing: 0.4px;',
    '}',
    '.r3-tree-band.band-east .r3-tree-band-label { color: #1b6d4b; }',
    '.r3-tree-band.band-west .r3-tree-band-label { color: #2b5096; }',
    '.r3-tree-mode .tv93 {',
    '  position: absolute !important;',
    '  margin: 0 !important;',
    '  padding: 5px 8px !important;',
    '  width: 184px !important;',
    '  height: 78px !important;',
    '  min-width: 184px !important;',
    '  max-width: 184px !important;',
    '  min-height: 78px !important;',
    '  max-height: 78px !important;',
    '  border-width: 8px !important;',
    '  box-sizing: border-box !important;',
    '  display: flex !important;',
    '  flex-direction: row !important;',
    '  align-items: center !important;',
    '  gap: 6px !important;',
    '  text-align: left !important;',
    '  overflow: hidden !important;',
    '  z-index: 3 !important;',
    '  cursor: pointer !important;',
    '  transition: box-shadow 0.15s ease, opacity 0.15s ease, transform 0.15s ease;',
    '}',
    '.r3-tree-mode .tv93 .um1qm {',
    '  width: 28px !important;',
    '  height: 28px !important;',
    '  flex: 0 0 28px !important;',
    '  object-fit: contain;',
    '}',
    '.r3-tree-mode .tv93 > div {',
    '  min-width: 0 !important;',
    '  flex: 1 1 auto !important;',
    '  overflow: hidden !important;',
    '}',
    '.r3-tree-mode .tv93 * {',
    '  font-size: 11px !important;',
    '  line-height: 1.25 !important;',
    '  overflow: hidden !important;',
    '  text-overflow: ellipsis !important;',
    '  white-space: nowrap !important;',
    '}',
    '.r3-tree-mode .tv93.selected {',
    '  box-shadow: 0 0 0 3px #f0b429, 0 4px 12px rgba(0, 0, 0, 0.28) !important;',
    '  z-index: 5 !important;',
    '}',
    '.r3-tree-mode .tv93.r3-node-related {',
    '  box-shadow: 0 0 0 2px #1f7a50, 0 2px 8px rgba(0, 0, 0, 0.2) !important;',
    '  z-index: 4 !important;',
    '}',
    '.r3-tree-mode .tv93.r3-node-dim {',
    '  opacity: 0.48 !important;',
    '}',
    '.r3-tree-mode .tv93.state-unlocked { filter: none; }',
    '.r3-tree-mode .tv93.state-available { box-shadow: 0 0 0 1.5px rgba(45, 138, 224, 0.65); }',
    '.r3-tree-mode .tv93.state-researching { box-shadow: 0 0 0 2px rgba(240, 180, 41, 0.85); }',
    '.r3-edge { fill: none; stroke-linecap: round; stroke-linejoin: round; transition: opacity 0.15s ease, stroke-width 0.15s ease; }',
    '.r3-edge.state-unlocked { stroke: #1f7a50; stroke-width: 2.2; opacity: 0.9; }',
    '.r3-edge.state-researching { stroke: #d99100; stroke-width: 2.6; stroke-dasharray: 6 4; opacity: 0.95; }',
    '.r3-edge.state-available { stroke: #2b7cd3; stroke-width: 2.2; opacity: 0.88; }',
    '.r3-edge.state-locked { stroke: #7a8694; stroke-width: 1.6; opacity: 0.55; }',
    '.r3-edge.r3-edge-highlight { stroke: #e09600 !important; stroke-width: 3.2 !important; opacity: 1 !important; }',
    '.r3-edge.r3-edge-dim { opacity: 0.14 !important; }',
    '.r3-tree-mode .tv93.r3-list-hidden { display: none !important; }',
  ].join('\n');

  const BASE_PAN_SPEED = 560;
  const SHIFT_MULT = 1.8;
  const KEY_TO_DIR = {
    KeyW: 'w',
    KeyA: 'a',
    KeyS: 's',
    KeyD: 'd',
  };

  let mode = 'tree'; // 'tree' | 'list'
  let zoom = 0.85;
  let styleEl = null;
  let observedContainer = null;
  let containerObserver = null;
  let isMutating = false;
  let uiHooked = false;
  let wasdBound = false;
  let pollTimer = null;
  let lastScroll = { left: 0, top: 0 };
  const heldKeys = { w: false, a: false, s: false, d: false };
  let shiftHeld = false;
  let rafId = null;
  let lastRafTs = null;

  function rawColumnOf(node) {
    if (!node) return 0;
    if (node.isFinal) return 5;
    const t = Number(node.tier);
    if (Number.isInteger(t) && t >= 1 && t <= 5) return t - 1;
    return 0;
  }

  function bandOf(node) {
    const c = node ? (node.cultureKey || node.culture || 'shared') : 'shared';
    if (c === 'east' || c === 'cn') return 'east';
    if (c === 'west' || c === 'us') return 'west';
    return 'shared';
  }

  function sortNodesInBucket(arr) {
    return arr.slice().sort(function (a, b) {
      const aLead = a.leaderId ? 1 : 0;
      const bLead = b.leaderId ? 1 : 0;
      if (aLead !== bLead) return aLead - bLead;
      const aCol = Number.isFinite(Number(a.column)) ? Number(a.column) : 0;
      const bCol = Number.isFinite(Number(b.column)) ? Number(b.column) : 0;
      if (aCol !== bCol) return aCol - bCol;
      if (a.leaderId && b.leaderId && a.leaderId !== b.leaderId) {
        return String(a.leaderId).localeCompare(String(b.leaderId));
      }
      return String(a.id).localeCompare(String(b.id));
    });
  }

  function computeTreeLayout(nodes) {
    const list = Array.isArray(nodes) ? nodes.filter(Boolean) : [];
    const positions = Object.create(null);
    if (list.length === 0) {
      return { width: 400, height: 200, columns: [], bands: [], positions: positions };
    }

    // Collect present raw columns and compact them
    const rawSet = new Set();
    let hasEast = false;
    let hasWest = false;
    for (let i = 0; i < list.length; i += 1) {
      rawSet.add(rawColumnOf(list[i]));
      const b = bandOf(list[i]);
      if (b === 'east') hasEast = true;
      if (b === 'west') hasWest = true;
    }
    const rawCols = Array.from(rawSet).sort(function (a, b) { return a - b; });
    const rawToCompact = {};
    const columns = rawCols.map(function (raw, idx) {
      rawToCompact[raw] = idx;
      return {
        index: idx,
        raw: raw,
        label: COL_LABELS[raw] || ('T' + (raw + 1)),
        x: PAD_X + idx * (CARD_W + COL_GAP),
        w: CARD_W,
      };
    });

    // Group into (compactCol, band) buckets
    const buckets = Object.create(null);
    let maxEastRows = 0;
    let maxWestRows = 0;
    let maxSharedRows = 0;
    let minEastCol = Infinity;
    let maxEastCol = -1;
    let minWestCol = Infinity;
    let maxWestCol = -1;

    for (let i = 0; i < list.length; i += 1) {
      const n = list[i];
      const ci = rawToCompact[rawColumnOf(n)];
      const b = bandOf(n);
      const key = ci + '|' + b;
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push(n);
    }

    const keys = Object.keys(buckets);
    for (let i = 0; i < keys.length; i += 1) {
      const parts = keys[i].split('|');
      const ci = Number(parts[0]);
      const b = parts[1];
      const len = buckets[keys[i]].length;
      if (b === 'east') {
        if (len > maxEastRows) maxEastRows = len;
        if (ci < minEastCol) minEastCol = ci;
        if (ci > maxEastCol) maxEastCol = ci;
      } else if (b === 'west') {
        if (len > maxWestRows) maxWestRows = len;
        if (ci < minWestCol) minWestCol = ci;
        if (ci > maxWestCol) maxWestCol = ci;
      } else {
        if (len > maxSharedRows) maxSharedRows = len;
      }
    }

    const heightForRows = function (rows) {
      return rows > 0 ? (rows * CARD_H + (rows - 1) * ROW_GAP) : 0;
    };

    const bands = [];
    let eastStartY = PAD_TOP;
    let westStartY = PAD_TOP;
    let contentBottom = PAD_TOP;

    if (hasEast && hasWest) {
      const eastH = heightForRows(maxEastRows);
      const westH = heightForRows(maxWestRows);
      eastStartY = PAD_TOP + BAND_HEAD_H;
      const eastBottom = eastStartY + eastH + 14;
      westStartY = eastBottom + BAND_GAP + BAND_HEAD_H;
      const westBottom = westStartY + westH + 14;
      contentBottom = Math.max(eastBottom, westBottom);

      bands.push({
        band: 'east',
        label: BAND_LABELS.east,
        x: PAD_X + minEastCol * (CARD_W + COL_GAP) - 12,
        y: eastStartY - BAND_HEAD_H,
        w: (maxEastCol - minEastCol + 1) * CARD_W + (maxEastCol - minEastCol) * COL_GAP + 24,
        h: eastH + BAND_HEAD_H + 14,
      });
      bands.push({
        band: 'west',
        label: BAND_LABELS.west,
        x: PAD_X + minWestCol * (CARD_W + COL_GAP) - 12,
        y: westStartY - BAND_HEAD_H,
        w: (maxWestCol - minWestCol + 1) * CARD_W + (maxWestCol - minWestCol) * COL_GAP + 24,
        h: westH + BAND_HEAD_H + 14,
      });
    } else if (hasEast) {
      const eastH = heightForRows(maxEastRows);
      eastStartY = PAD_TOP + BAND_HEAD_H;
      contentBottom = eastStartY + eastH + 14;
      bands.push({
        band: 'east',
        label: BAND_LABELS.east,
        x: PAD_X + minEastCol * (CARD_W + COL_GAP) - 12,
        y: eastStartY - BAND_HEAD_H,
        w: (maxEastCol - minEastCol + 1) * CARD_W + (maxEastCol - minEastCol) * COL_GAP + 24,
        h: eastH + BAND_HEAD_H + 14,
      });
    } else if (hasWest) {
      const westH = heightForRows(maxWestRows);
      westStartY = PAD_TOP + BAND_HEAD_H;
      contentBottom = westStartY + westH + 14;
      bands.push({
        band: 'west',
        label: BAND_LABELS.west,
        x: PAD_X + minWestCol * (CARD_W + COL_GAP) - 12,
        y: westStartY - BAND_HEAD_H,
        w: (maxWestCol - minWestCol + 1) * CARD_W + (maxWestCol - minWestCol) * COL_GAP + 24,
        h: westH + BAND_HEAD_H + 14,
      });
    }

    const totalCenterY = (hasEast || hasWest)
      ? Math.round((PAD_TOP + contentBottom) / 2)
      : Math.round(PAD_TOP + heightForRows(maxSharedRows) / 2);

    for (let i = 0; i < columns.length; i += 1) {
      const col = columns[i];
      for (const b of ['shared', 'east', 'west']) {
        const bucket = buckets[col.index + '|' + b];
        if (!bucket || bucket.length === 0) continue;
        const sorted = sortNodesInBucket(bucket);
        const bh = heightForRows(sorted.length);
        let startY = PAD_TOP;
        if (b === 'shared') {
          startY = Math.max(PAD_TOP, Math.round(totalCenterY - bh / 2));
        } else if (b === 'east') {
          startY = eastStartY + Math.round((heightForRows(maxEastRows) - bh) / 2);
        } else {
          startY = westStartY + Math.round((heightForRows(maxWestRows) - bh) / 2);
        }
        for (let r = 0; r < sorted.length; r += 1) {
          const n = sorted[r];
          const y = startY + r * (CARD_H + ROW_GAP);
          positions[n.id] = {
            id: n.id,
            x: col.x,
            y: y,
            w: CARD_W,
            h: CARD_H,
            col: col.index,
            band: b,
            node: n,
          };
          if (y + CARD_H + 14 > contentBottom) contentBottom = y + CARD_H + 14;
        }
      }
    }

    const width = PAD_X * 2 + columns.length * CARD_W + Math.max(0, columns.length - 1) * COL_GAP;
    const height = Math.max(240, contentBottom + PAD_BOTTOM);
    return { width: width, height: height, columns: columns, bands: bands, positions: positions };
  }

  function edgeStateOf(parentPos, childPos) {
    const p = parentPos.node || {};
    const c = childPos.node || {};
    if (p.unlocked && c.unlocked) return 'unlocked';
    if (c.researching) return 'researching';
    if (p.unlocked && c.available) return 'available';
    return 'locked';
  }

  function worstState(states) {
    if (states.indexOf('researching') >= 0) return 'researching';
    if (states.indexOf('available') >= 0) return 'available';
    if (states.every(function (s) { return s === 'unlocked'; })) return 'unlocked';
    return 'locked';
  }

  function buildEdges(layout) {
    const edges = [];
    if (!layout || !layout.positions) return edges;
    const positions = layout.positions;
    const ids = Object.keys(positions);

    const busGroups = Object.create(null);

    for (let i = 0; i < ids.length; i += 1) {
      const child = positions[ids[i]];
      const reqs = Array.isArray(child.node && child.node.requires) ? child.node.requires : [];
      const visParents = [];
      for (let j = 0; j < reqs.length; j += 1) {
        if (positions[reqs[j]]) visParents.push(positions[reqs[j]]);
      }
      if (visParents.length === 0) continue;

      const samePrevCol = visParents.length >= 3 && visParents.every(function (p) {
        return p.col === child.col - 1;
      });

      if (samePrevCol) {
        const parentIds = visParents.map(function (p) { return p.id; }).sort();
        const busKey = (child.col - 1) + '->' + child.col + ':' + parentIds.join(',');
        if (!busGroups[busKey]) {
          busGroups[busKey] = {
            parents: visParents,
            children: [],
            busX: Math.round(visParents[0].x + visParents[0].w + COL_GAP * 0.45),
          };
        }
        busGroups[busKey].children.push(child);
      } else {
        for (let j = 0; j < visParents.length; j += 1) {
          const p = visParents[j];
          const x1 = p.x + p.w;
          const y1 = Math.round(p.y + p.h / 2);
          const x2 = child.x;
          const y2 = Math.round(child.y + child.h / 2);
          const dx = Math.max(32, Math.round((x2 - x1) * 0.5));
          const d = 'M ' + x1 + ' ' + y1 + ' C ' + (x1 + dx) + ' ' + y1 + ', ' + (x2 - dx) + ' ' + y2 + ', ' + x2 + ' ' + y2;
          edges.push({
            type: 'bezier',
            from: [p.id],
            to: [child.id],
            state: edgeStateOf(p, child),
            d: d,
          });
        }
      }
    }

    const busKeys = Object.keys(busGroups);
    for (let i = 0; i < busKeys.length; i += 1) {
      const g = busGroups[busKeys[i]];
      const busX = g.busX;
      const pIds = g.parents.map(function (p) { return p.id; });
      const cIds = g.children.map(function (c) { return c.id; });
      let minY = Infinity;
      let maxY = -Infinity;
      const parts = [];
      const states = [];

      for (let j = 0; j < g.parents.length; j += 1) {
        const p = g.parents[j];
        const py = Math.round(p.y + p.h / 2);
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        parts.push('M ' + (p.x + p.w) + ' ' + py + ' L ' + busX + ' ' + py);
        states.push(p.node && p.node.unlocked ? 'unlocked' : 'locked');
      }
      for (let j = 0; j < g.children.length; j += 1) {
        const c = g.children[j];
        const cy = Math.round(c.y + c.h / 2);
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        parts.push('M ' + busX + ' ' + cy + ' L ' + c.x + ' ' + cy);
        if (c.node && c.node.unlocked) states.push('unlocked');
        else if (c.node && c.node.researching) states.push('researching');
        else if (c.node && c.node.available) states.push('available');
        else states.push('locked');
      }
      parts.push('M ' + busX + ' ' + minY + ' L ' + busX + ' ' + maxY);

      edges.push({
        type: 'bus',
        from: pIds,
        to: cIds,
        state: worstState(states),
        d: parts.join(' '),
      });
    }

    return edges;
  }

  function injectStyle() {
    if (typeof document === 'undefined' || !document.head) return;
    if (typeof document.getElementById === 'function' && document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = TREE_CSS;
    document.head.appendChild(st);
    styleEl = st;
  }

  function getTechNodesMap() {
    const map = Object.create(null);
    try {
      if (R2.tech && typeof R2.tech.getNodes === 'function') {
        const all = R2.tech.getNodes() || [];
        for (let i = 0; i < all.length; i += 1) {
          if (all[i] && all[i].id) map[all[i].id] = all[i];
        }
      }
    } catch (_e) {}
    return map;
  }

  function ensureToolbar(panelEl, containerEl) {
    if (!panelEl || typeof document === 'undefined') return null;
    let tb = panelEl.querySelector('.r3-tree-toolbar');
    if (tb) {
      updateToolbar(tb);
      return tb;
    }
    tb = document.createElement('div');
    tb.className = 'r3-tree-toolbar';

    const left = document.createElement('div');
    left.className = 'r3-tree-tb-group';

    const treeBtn = document.createElement('button');
    treeBtn.type = 'button';
    treeBtn.className = 'r3-tree-btn r3-mode-tree';
    treeBtn.textContent = '树状图';
    treeBtn.addEventListener('click', function () { setMode('tree'); });

    const listBtn = document.createElement('button');
    listBtn.type = 'button';
    listBtn.className = 'r3-tree-btn r3-mode-list';
    listBtn.textContent = '列表';
    listBtn.addEventListener('click', function () { setMode('list'); });

    const legend = document.createElement('div');
    legend.className = 'r3-tree-legend';
    legend.innerHTML = [
      '<span><i class="r3-tree-dot" style="background:#1f7a50"></i>已掌握</span>',
      '<span><i class="r3-tree-dot" style="background:#2b7cd3"></i>可研究</span>',
      '<span><i class="r3-tree-dot" style="background:#d99100"></i>研究中</span>',
      '<span><i class="r3-tree-dot" style="background:#7a8694"></i>未解锁</span>',
    ].join('');

    left.appendChild(treeBtn);
    left.appendChild(listBtn);
    left.appendChild(legend);

    const right = document.createElement('div');
    right.className = 'r3-tree-tb-group r3-zoom-group';

    const outBtn = document.createElement('button');
    outBtn.type = 'button';
    outBtn.className = 'r3-tree-btn';
    outBtn.textContent = '−';
    outBtn.title = '缩小';
    outBtn.addEventListener('click', function () { setZoom(zoom - 0.1); });

    const zoomLbl = document.createElement('span');
    zoomLbl.className = 'r3-tree-zoom-label';

    const inBtn = document.createElement('button');
    inBtn.type = 'button';
    inBtn.className = 'r3-tree-btn';
    inBtn.textContent = '＋';
    inBtn.title = '放大';
    inBtn.addEventListener('click', function () { setZoom(zoom + 0.1); });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'r3-tree-btn';
    resetBtn.textContent = '重置视图';
    resetBtn.addEventListener('click', function () {
      zoom = 0.85;
      lastScroll = { left: 0, top: 0 };
      if (containerEl) {
        containerEl.scrollLeft = 0;
        containerEl.scrollTop = 0;
      }
      renderTree();
    });

    right.appendChild(outBtn);
    right.appendChild(zoomLbl);
    right.appendChild(inBtn);
    right.appendChild(resetBtn);

    tb.appendChild(left);
    tb.appendChild(right);
    panelEl.insertBefore(tb, containerEl);
    updateToolbar(tb);
    return tb;
  }

  function updateToolbar(tb) {
    if (!tb) return;
    const tBtn = tb.querySelector('.r3-mode-tree');
    const lBtn = tb.querySelector('.r3-mode-list');
    const zGrp = tb.querySelector('.r3-zoom-group');
    const zLbl = tb.querySelector('.r3-tree-zoom-label');
    if (tBtn) tBtn.classList.toggle('active', mode === 'tree');
    if (lBtn) lBtn.classList.toggle('active', mode === 'list');
    if (zGrp) zGrp.style.display = mode === 'tree' ? 'inline-flex' : 'none';
    if (zLbl) zLbl.textContent = Math.round(zoom * 100) + '%';
  }

  function bindPan(viewport) {
    if (!viewport || viewport._r3PanBound) return;
    viewport._r3PanBound = true;
    let dragging = false;
    let sx = 0;
    let sy = 0;
    let sl = 0;
    let st = 0;

    viewport.addEventListener('mousedown', function (ev) {
      if (mode !== 'tree' || ev.button !== 0) return;
      if (ev.target && ev.target.closest && ev.target.closest('button, .tv93')) return;
      dragging = true;
      sx = ev.clientX;
      sy = ev.clientY;
      sl = viewport.scrollLeft;
      st = viewport.scrollTop;
      viewport.classList.add('r3-dragging');
    });

    viewport.addEventListener('scroll', function () {
      if (!isMutating && mode === 'tree') {
        lastScroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
      }
    });

    viewport.addEventListener('wheel', function (ev) {
      if (mode !== 'tree') return;
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      const dy = ev && typeof ev.deltaY === 'number' ? ev.deltaY : 0;
      const step = dy < 0 ? 0.08 : (dy > 0 ? -0.08 : 0);
      const oldZoom = zoom;
      const nextZoom = Math.max(0.55, Math.min(1.25, Math.round((oldZoom + step) * 100) / 100));
      if (nextZoom === oldZoom) return;

      const rect = typeof viewport.getBoundingClientRect === 'function'
        ? viewport.getBoundingClientRect()
        : { left: 0, top: 0 };
      const px = ((ev && typeof ev.clientX === 'number') ? ev.clientX : rect.left) - rect.left;
      const py = ((ev && typeof ev.clientY === 'number') ? ev.clientY : rect.top) - rect.top;
      const cx = (viewport.scrollLeft + px) / oldZoom;
      const cy = (viewport.scrollTop + py) / oldZoom;
      lastScroll = {
        left: Math.max(0, Math.round(cx * nextZoom - px)),
        top: Math.max(0, Math.round(cy * nextZoom - py)),
      };
      zoom = nextZoom;
      renderTree();
    }, { passive: false });

    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', function (ev) {
        if (!dragging) return;
        viewport.scrollLeft = sl - (ev.clientX - sx);
        viewport.scrollTop = st - (ev.clientY - sy);
      });
      window.addEventListener('mouseup', function () {
        if (!dragging) return;
        dragging = false;
        viewport.classList.remove('r3-dragging');
      });
    }
  }

  function setZoom(next) {
    zoom = Math.max(0.55, Math.min(1.25, Math.round(next * 100) / 100));
    renderTree();
  }

  function setMode(nextMode) {
    mode = nextMode === 'list' ? 'list' : 'tree';
    if (mode !== 'tree') clearWasdKeys();
    renderTree();
    return getState();
  }

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return Boolean(el.isContentEditable);
  }

  function getActiveTreeViewport() {
    if (mode !== 'tree') return null;
    if (R2.state && R2.state.screen && R2.state.screen !== 'tech') return null;
    if (typeof document === 'undefined' || !document.querySelector) return null;
    return document.querySelector('.x91gi.c69 .r3-tree-viewport.r3-tree-mode');
  }

  function mapKeyToDir(ev) {
    if (!ev) return null;
    if (ev.code && Object.prototype.hasOwnProperty.call(KEY_TO_DIR, ev.code)) {
      return KEY_TO_DIR[ev.code];
    }
    const k = String(ev.key || '').toLowerCase();
    if (k === 'w' || k === 'a' || k === 's' || k === 'd') return k;
    return null;
  }

  function hasAnyHeldKey() {
    return heldKeys.w || heldKeys.a || heldKeys.s || heldKeys.d;
  }

  function stopWasdLoop() {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
    lastRafTs = null;
  }

  function clearWasdKeys() {
    heldKeys.w = false;
    heldKeys.a = false;
    heldKeys.s = false;
    heldKeys.d = false;
    shiftHeld = false;
    stopWasdLoop();
  }

  function stepWasd(dtSec) {
    const viewport = getActiveTreeViewport();
    if (!viewport) {
      clearWasdKeys();
      return false;
    }
    let dx = (heldKeys.d ? 1 : 0) - (heldKeys.a ? 1 : 0);
    let dy = (heldKeys.s ? 1 : 0) - (heldKeys.w ? 1 : 0);
    if (dx === 0 && dy === 0) return false;
    if (dx !== 0 && dy !== 0) {
      dx *= Math.SQRT1_2;
      dy *= Math.SQRT1_2;
    }
    const dt = Math.max(0, Math.min(0.05, Number(dtSec) || 0));
    if (dt === 0) return false;
    const speed = BASE_PAN_SPEED * (shiftHeld ? SHIFT_MULT : 1);
    const nextLeft = Math.max(0, viewport.scrollLeft + dx * speed * dt);
    const nextTop = Math.max(0, viewport.scrollTop + dy * speed * dt);
    viewport.scrollLeft = nextLeft;
    viewport.scrollTop = nextTop;
    lastScroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
    return true;
  }

  function startWasdLoop() {
    if (rafId !== null || typeof requestAnimationFrame !== 'function') return;
    const frame = function (ts) {
      rafId = null;
      if (!hasAnyHeldKey()) {
        lastRafTs = null;
        return;
      }
      const now = typeof ts === 'number' ? ts : Date.now();
      const dtSec = lastRafTs === null ? (1 / 60) : (now - lastRafTs) / 1000;
      lastRafTs = now;
      if (stepWasd(dtSec) && hasAnyHeldKey()) {
        rafId = requestAnimationFrame(frame);
      } else if (hasAnyHeldKey() && getActiveTreeViewport()) {
        rafId = requestAnimationFrame(frame);
      } else {
        lastRafTs = null;
      }
    };
    rafId = requestAnimationFrame(frame);
  }

  function bindWasd() {
    if (wasdBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    window.addEventListener('keydown', function (ev) {
      if (!ev) return;
      if (ev.key === 'Shift') {
        shiftHeld = true;
        return;
      }
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const dir = mapKeyToDir(ev);
      if (!dir) return;
      if (typeof document !== 'undefined' && isEditableTarget(document.activeElement)) return;
      if (!getActiveTreeViewport()) return;
      if (typeof ev.preventDefault === 'function') ev.preventDefault();
      heldKeys[dir] = true;
      shiftHeld = Boolean(ev.shiftKey);
      startWasdLoop();
    });
    window.addEventListener('keyup', function (ev) {
      if (!ev) return;
      if (ev.key === 'Shift') {
        shiftHeld = false;
        return;
      }
      const dir = mapKeyToDir(ev);
      if (!dir) return;
      heldKeys[dir] = false;
      if (typeof ev.shiftKey === 'boolean') shiftHeld = ev.shiftKey;
      if (!hasAnyHeldKey()) stopWasdLoop();
    });
    window.addEventListener('blur', clearWasdKeys);
    wasdBound = true;
  }

  function clearTreeChrome(container) {
    const oldWraps = container.querySelectorAll('.r3-tree-scale-wrap, .r3-tree-edges, .r3-tree-col-head, .r3-tree-band');
    for (let i = 0; i < oldWraps.length; i += 1) {
      const el = oldWraps[i];
      if (el.parentElement) el.parentElement.removeChild(el);
    }
  }

  function renderTree() {
    if (typeof document === 'undefined' || !document.querySelector) return;
    const screenRoot = document.querySelector('.x91gi.c69');
    if (!screenRoot) return;
    const container = screenRoot.querySelector('.je3ka');
    const panel = screenRoot.querySelector('.k0s.ef1');
    if (!container || !panel) return;

    injectStyle();
    ensureToolbar(panel, container);
    container.classList.add('r3-tree-viewport');
    bindPan(container);

    if (container !== observedContainer && typeof MutationObserver === 'function') {
      if (containerObserver) containerObserver.disconnect();
      observedContainer = container;
      containerObserver = new MutationObserver(function () {
        if (isMutating) return;
        renderTree();
      });
      containerObserver.observe(container, { childList: true });
    }

    isMutating = true;
    try {
      const savedButtons = Array.from(container.querySelectorAll('button.tv93'));

      if (mode === 'list' || savedButtons.length === 0) {
        container.classList.remove('r3-tree-mode');
        const wrap = container.querySelector('.r3-tree-scale-wrap');
        if (wrap) {
          for (let i = 0; i < savedButtons.length; i += 1) {
            const btn = savedButtons[i];
            btn.classList.remove('r3-node-related', 'r3-node-dim');
            btn.style.left = '';
            btn.style.top = '';
            container.appendChild(btn);
          }
          clearTreeChrome(container);
        }
        return;
      }

      container.classList.add('r3-tree-mode');

      const nodesMap = getTechNodesMap();
      const visibleNodes = [];
      const btnById = Object.create(null);
      let selectedId = null;

      for (let i = 0; i < savedButtons.length; i += 1) {
        const btn = savedButtons[i];
        const id = btn.getAttribute('data-node');
        if (!id || !nodesMap[id]) continue;
        visibleNodes.push(nodesMap[id]);
        btnById[id] = btn;
        if (btn.classList.contains('selected')) selectedId = id;
      }

      if (visibleNodes.length === 0) return;

      const layout = computeTreeLayout(visibleNodes);
      const edges = buildEdges(layout);

      // Compute related nodes for lineage highlight
      const relatedIds = new Set();
      if (selectedId) {
        relatedIds.add(selectedId);
        const selNode = nodesMap[selectedId];
        if (selNode && Array.isArray(selNode.requires)) {
          for (let i = 0; i < selNode.requires.length; i += 1) {
            relatedIds.add(selNode.requires[i]);
          }
        }
        for (let i = 0; i < visibleNodes.length; i += 1) {
          const vn = visibleNodes[i];
          if (Array.isArray(vn.requires) && vn.requires.indexOf(selectedId) >= 0) {
            relatedIds.add(vn.id);
          }
        }
      }

      // Move buttons temporarily aside, clear old chrome, rebuild clean canvas
      const oldWrap = container.querySelector('.r3-tree-scale-wrap');
      const scaleWrap = document.createElement('div');
      scaleWrap.className = 'r3-tree-scale-wrap';
      scaleWrap.style.width = Math.ceil(layout.width * zoom) + 'px';
      scaleWrap.style.height = Math.ceil(layout.height * zoom) + 'px';

      const canvas = document.createElement('div');
      canvas.className = 'r3-tree-canvas';
      canvas.style.width = layout.width + 'px';
      canvas.style.height = layout.height + 'px';
      canvas.style.transform = 'scale(' + zoom + ')';

      // Branch bands
      for (let i = 0; i < layout.bands.length; i += 1) {
        const b = layout.bands[i];
        const bandEl = document.createElement('div');
        bandEl.className = 'r3-tree-band band-' + b.band;
        bandEl.style.left = b.x + 'px';
        bandEl.style.top = b.y + 'px';
        bandEl.style.width = b.w + 'px';
        bandEl.style.height = b.h + 'px';
        const lbl = document.createElement('span');
        lbl.className = 'r3-tree-band-label';
        lbl.textContent = b.label;
        bandEl.appendChild(lbl);
        canvas.appendChild(bandEl);
      }

      // Column headers
      for (let i = 0; i < layout.columns.length; i += 1) {
        const col = layout.columns[i];
        const hd = document.createElement('div');
        hd.className = 'r3-tree-col-head';
        hd.textContent = col.label;
        hd.style.left = col.x + 'px';
        hd.style.width = col.w + 'px';
        canvas.appendChild(hd);
      }

      // SVG edges layer
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'r3-tree-edges');
      svg.setAttribute('width', String(layout.width));
      svg.setAttribute('height', String(layout.height));
      svg.setAttribute('viewBox', '0 0 ' + layout.width + ' ' + layout.height);

      for (let i = 0; i < edges.length; i += 1) {
        const e = edges[i];
        const pEl = document.createElementNS(SVG_NS, 'path');
        let cls = 'r3-edge state-' + e.state;
        if (selectedId) {
          const touches = e.from.indexOf(selectedId) >= 0 || e.to.indexOf(selectedId) >= 0;
          cls += touches ? ' r3-edge-highlight' : ' r3-edge-dim';
        }
        pEl.setAttribute('class', cls);
        pEl.setAttribute('d', e.d);
        pEl.setAttribute('data-type', e.type);
        svg.appendChild(pEl);
      }
      canvas.appendChild(svg);

      // Position R2's exact .tv93 buttons inside canvas
      const posIds = Object.keys(layout.positions);
      for (let i = 0; i < posIds.length; i += 1) {
        const pos = layout.positions[posIds[i]];
        const btn = btnById[pos.id];
        if (!btn) continue;
        btn.style.left = pos.x + 'px';
        btn.style.top = pos.y + 'px';
        btn.classList.remove('r3-node-related', 'r3-node-dim');
        if (selectedId) {
          if (pos.id !== selectedId && relatedIds.has(pos.id)) {
            btn.classList.add('r3-node-related');
          } else if (!relatedIds.has(pos.id)) {
            btn.classList.add('r3-node-dim');
          }
        }
        canvas.appendChild(btn);
      }

      scaleWrap.appendChild(canvas);
      if (oldWrap && oldWrap.parentElement) oldWrap.parentElement.removeChild(oldWrap);
      container.textContent = '';
      container.appendChild(scaleWrap);

      // Restore scroll position across R2 re-renders
      container.scrollLeft = lastScroll.left;
      container.scrollTop = lastScroll.top;
    } finally {
      if (containerObserver && typeof containerObserver.takeRecords === 'function') {
        containerObserver.takeRecords();
      }
      isMutating = false;
    }
  }

  function hookUiShow() {
    if (uiHooked || !R2.ui || typeof R2.ui.show !== 'function') return;
    if (R2.ui.show._r3TechTreeWrapped) {
      uiHooked = true;
      return;
    }
    const origShow = R2.ui.show;
    const wrapped = function (screenName) {
      const res = origShow.apply(this, arguments);
      if (screenName === 'tech' && typeof setTimeout === 'function') {
        setTimeout(function () {
          renderTree();
        }, 60);
      } else if (screenName !== 'tech') {
        clearWasdKeys();
      }
      return res;
    };
    wrapped._r3TechTreeWrapped = true;
    R2.ui.show = wrapped;
    uiHooked = true;
  }

  function getState() {
    return {
      mode: mode,
      zoom: zoom,
      keys: {
        w: heldKeys.w,
        a: heldKeys.a,
        s: heldKeys.s,
        d: heldKeys.d,
        shift: shiftHeld,
      },
    };
  }

  function install() {
    injectStyle();
    hookUiShow();
    bindWasd();
    if (typeof document !== 'undefined') {
      renderTree();
      if (typeof setInterval === 'function' && !pollTimer) {
        pollTimer = setInterval(function () {
          const sr = document.querySelector && document.querySelector('.x91gi.c69 .je3ka');
          if (sr && mode === 'tree' && !sr.querySelector('.r3-tree-canvas') && sr.querySelector('button.tv93')) {
            renderTree();
          }
        }, 400);
      }
    }
    return true;
  }

  R2.r3TechTree = {
    STYLE_ID: STYLE_ID,
    CARD_W: CARD_W,
    CARD_H: CARD_H,
    computeTreeLayout: computeTreeLayout,
    buildEdges: buildEdges,
    renderTree: renderTree,
    setMode: setMode,
    setZoom: setZoom,
    stepWasd: stepWasd,
    clearWasdKeys: clearWasdKeys,
    getState: getState,
    install: install,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', install, { once: true });
    } else {
      install();
    }
  }
})();
