(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;

  const ASSETS = Object.freeze({
    'buildings/hydroponic_bay.png': 'assets/r3/buildings/hydroponic_bay.png',
    'buildings/bio_processor.png': 'assets/r3/buildings/bio_processor.png',
    'buildings/bio_dome.png': 'assets/r3/buildings/bio_dome.png',
    'items/nutrient_gel.png': 'assets/r3/items/nutrient_gel.png',
    'items/space_crop.png': 'assets/r3/items/space_crop.png',
    'items/bio_ration.png': 'assets/r3/items/bio_ration.png',
    'items/rare_flora.png': 'assets/r3/items/rare_flora.png',
  });

  const ITEMS = [
    { id: 'nutrient_gel', name: '营养液', sprite: 'items/nutrient_gel.png', marketBase: 2 },
    { id: 'space_crop', name: '太空作物', sprite: 'items/space_crop.png', marketBase: 3 },
    { id: 'bio_ration', name: '生态口粮', sprite: 'items/bio_ration.png', marketBase: 6 },
    { id: 'rare_flora', name: '异星珍稀株', sprite: 'items/rare_flora.png', marketBase: 12 },
  ];

  const BUILDINGS = [
    {
      id: 'hydroponic_bay',
      spec: {
        cat: 'production',
        name: '水培温室',
        desc: '舱内闭环水培温室，可无投入缓慢种植太空作物，或消耗营养液大幅催熟。',
        w: 2,
        h: 2,
        powerUse: 60,
        powerCap: 400,
        cost: { metal: 8 },
        buildDays: 3,
        requires: ['station'],
        prereq: ['solar_panel'],
      },
    },
    {
      id: 'bio_processor',
      spec: {
        cat: 'processing',
        name: '生态加工坊',
        desc: '将太空作物加工为营养液、生态口粮、生物质能量块，并可解析异星珍稀株产出研究数据。',
        w: 2,
        h: 2,
        powerUse: 80,
        powerCap: 500,
        cost: { metal: 12 },
        buildDays: 4,
        requires: ['station'],
        prereq: ['hydroponic_bay'],
      },
    },
    {
      id: 'bio_dome',
      spec: {
        cat: 'production',
        name: '生态穹顶',
        desc: '大型穹顶生态舱，高产太空作物并可培育高价值异星珍稀株。',
        w: 3,
        h: 3,
        powerUse: 140,
        powerCap: 1000,
        cost: { metal: 20, structure: 4 },
        buildDays: 6,
        requires: ['station'],
        prereq: ['hydroponic_bay', 'bio_processor'],
      },
    },
  ];

  const RECIPES = [
    {
      id: 'agri_hydro_crop',
      name: '水培种植',
      building: 'hydroponic_bay',
      mode: 'timer',
      days: 2,
      tokens: 0,
      in: {},
      out: { space_crop: 3 },
      prereq: ['hydroponic_bay'],
    },
    {
      id: 'agri_hydro_boost',
      name: '营养液催熟',
      building: 'hydroponic_bay',
      mode: 'timer',
      days: 2,
      tokens: 0,
      in: { nutrient_gel: 1 },
      out: { space_crop: 7 },
      prereq: ['hydroponic_bay'],
    },
    {
      id: 'agri_nutrient',
      name: '调配营养液',
      building: 'bio_processor',
      mode: 'timer',
      days: 1,
      tokens: 0,
      in: { ore: 1, space_crop: 1 },
      out: { nutrient_gel: 3 },
      prereq: ['bio_processor'],
    },
    {
      id: 'agri_ration',
      name: '封装生态口粮',
      building: 'bio_processor',
      mode: 'timer',
      days: 2,
      tokens: 0,
      in: { space_crop: 4 },
      out: { bio_ration: 2 },
      prereq: ['bio_processor'],
    },
    {
      id: 'agri_biofuel',
      name: '生物质能量块',
      building: 'bio_processor',
      mode: 'timer',
      days: 2,
      tokens: 0,
      in: { space_crop: 3, nutrient_gel: 1 },
      out: { energy_block: 2 },
      prereq: ['bio_processor'],
    },
    {
      id: 'agri_bioresearch',
      name: '生态样本解析',
      building: 'bio_processor',
      mode: 'timer',
      days: 3,
      tokens: 0,
      in: { rare_flora: 1, bio_ration: 1 },
      out: { research_data_1: 2 },
      prereq: ['bio_processor'],
    },
    {
      id: 'agri_dome_harvest',
      name: '穹顶丰收',
      building: 'bio_dome',
      mode: 'timer',
      days: 3,
      tokens: 0,
      in: { nutrient_gel: 1 },
      out: { space_crop: 12 },
      prereq: ['bio_dome'],
    },
    {
      id: 'agri_dome_flora',
      name: '珍稀植株培育',
      building: 'bio_dome',
      mode: 'timer',
      days: 4,
      tokens: 0,
      in: { nutrient_gel: 2, energy_block: 1 },
      out: { space_crop: 4, rare_flora: 2 },
      prereq: ['bio_dome'],
    },
  ];

  const AGRI_ITEM_IDS = ITEMS.map(function (it) { return it.id; });
  const AGRI_BUILDING_IDS = new Set(BUILDINGS.map(function (b) { return b.id; }));

  let installed = false;
  let hudTimer = null;
  let styleInjected = false;
  let hudEventsBound = false;

  function wrapAsset() {
    if (typeof R2.asset !== 'function') return;
    if (R2.asset._r3AgriWrapped) return;
    const origAsset = R2.asset;
    const wrapped = function (relPath) {
      const clean = String(relPath || '').replace(/^\/+/, '');
      if (Object.prototype.hasOwnProperty.call(ASSETS, clean)) {
        return ASSETS[clean];
      }
      return origAsset.apply(this, arguments);
    };
    wrapped._r3AgriWrapped = true;
    R2.asset = wrapped;
  }

  function registerItems() {
    if (!dss || !dss.item || typeof dss.item.register !== 'function') return;
    for (let i = 0; i < ITEMS.length; i += 1) {
      const it = ITEMS[i];
      let exists = false;
      try {
        if (typeof dss.item.has === 'function') exists = dss.item.has(it.id);
        else if (typeof dss.item.get === 'function') exists = Boolean(dss.item.get(it.id));
      } catch (_e) {
        exists = false;
      }
      if (!exists) {
        dss.item.register(it.id, { name: it.name, sprite: it.sprite });
      }
    }
  }

  function registerBuildings() {
    if (!dss || !dss.build || typeof dss.build.extend !== 'function') return;
    for (let i = 0; i < BUILDINGS.length; i += 1) {
      const b = BUILDINGS[i];
      let exists = false;
      try {
        if (typeof dss.build.has === 'function') exists = dss.build.has(b.id);
        else if (typeof dss.build.ids === 'function') exists = dss.build.ids().indexOf(b.id) >= 0;
      } catch (_e) {
        exists = false;
      }
      if (!exists) {
        dss.build.extend('building_template', b.id, Object.assign({}, b.spec));
      }
    }
  }

  function registerRecipes() {
    if (!R2.base || typeof R2.base.registerRecipe !== 'function') return;
    for (let i = 0; i < RECIPES.length; i += 1) {
      const r = RECIPES[i];
      let exists = false;
      try {
        if (typeof R2.base.recipe === 'function') exists = Boolean(R2.base.recipe(r.id));
        else if (R2.base.recipeTable && Object.prototype.hasOwnProperty.call(R2.base.recipeTable, r.id)) exists = true;
      } catch (_e) {
        exists = false;
      }
      if (!exists) {
        R2.base.registerRecipe({
          id: r.id,
          name: r.name,
          building: r.building,
          mode: r.mode,
          days: r.days,
          tokens: r.tokens,
          in: Object.assign({}, r.in),
          out: Object.assign({}, r.out),
          prereq: r.prereq.slice(),
        });
      }
    }
  }

  function registerMarketGoods() {
    if (!R2.worldData || !Array.isArray(R2.worldData.marketGoods)) return;
    const goods = R2.worldData.marketGoods;
    for (let i = 0; i < ITEMS.length; i += 1) {
      const it = ITEMS[i];
      let found = false;
      for (let j = 0; j < goods.length; j += 1) {
        if (goods[j] && goods[j].id === it.id) {
          found = true;
          break;
        }
      }
      if (!found) {
        goods.push({ id: it.id, name: it.name, base: it.marketBase });
      }
    }
  }

  function getActiveBlockId() {
    try {
      if (R2.base && typeof R2.base.currentBlock === 'function') {
        const b = R2.base.currentBlock();
        if (b) return b;
      }
    } catch (_e) {}
    try {
      if (dss && dss.place && typeof dss.place.ids === 'function') {
        const ids = dss.place.ids();
        if (ids.indexOf('station_core') >= 0) return 'station_core';
      }
    } catch (_e) {}
    return null;
  }

  function getInventorySummary(blockId) {
    const out = {
      block: blockId || getActiveBlockId(),
      buildings: 0,
      items: {
        space_crop: 0,
        nutrient_gel: 0,
        bio_ration: 0,
        rare_flora: 0,
      },
      totalItems: 0,
    };
    if (!dss || !dss.build || !out.block) return out;

    try {
      if (typeof dss.build.list === 'function') {
        const list = dss.build.list({ block: out.block });
        for (let i = 0; i < list.length; i += 1) {
          if (list[i] && AGRI_BUILDING_IDS.has(list[i].type)) {
            out.buildings += 1;
          }
        }
      }
    } catch (_e) {}

    try {
      let core = null;
      if (dss.wormhole && typeof dss.wormhole.coreOf === 'function') {
        core = dss.wormhole.coreOf(out.block);
      }
      if (core && typeof dss.build.container === 'function') {
        const c = dss.build.container(core);
        if (c && dss.item && typeof dss.item.count === 'function') {
          for (let i = 0; i < AGRI_ITEM_IDS.length; i += 1) {
            const id = AGRI_ITEM_IDS[i];
            const n = Number(dss.item.count(c, id)) || 0;
            out.items[id] = n;
            out.totalItems += n;
          }
        }
      }
    } catch (_e) {}

    return out;
  }

  function injectHudStyle() {
    if (styleInjected || typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('r3-agri-style')) {
      styleInjected = true;
      return;
    }
    const st = document.createElement('style');
    st.id = 'r3-agri-style';
    st.textContent = [
      '.r3-agri-bar {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 8px;',
      '  margin-left: 12px;',
      '  padding: 1px 8px;',
      '  border-radius: 999px;',
      '  border: 1.5px solid #2b6b4d;',
      '  background: rgba(235, 250, 242, 0.95);',
      '  color: #163026;',
      '  font-size: 11px;',
      '  line-height: 1.4;',
      '  white-space: nowrap;',
      '  vertical-align: middle;',
      '  width: fit-content;',
      '  pointer-events: auto;',
      '}',
      '.r3-agri-bar[hidden] { display: none !important; }',
      '.r3-agri-chip { display: inline-flex; align-items: center; gap: 3px; }',
      '.r3-agri-chip img { width: 14px; height: 14px; object-fit: contain; filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.55)); }',
      '.r3-agri-label { color: #1f7a50; font-weight: 700; }',
      '.r3-agri-val { font-weight: 700; color: #0e241b; }',
    ].join('\n');
    document.head.appendChild(st);
    styleInjected = true;
  }

  function ensureHudBar() {
    if (typeof document === 'undefined' || !document.querySelector) return null;
    const host = document.querySelector('.htz .uwi9 .on1') || document.querySelector('.htz .uwi9');
    if (!host) return null;
    let bar = document.querySelector('.htz .uwi9 .r3-agri-bar');
    if (bar) {
      if (bar.parentElement !== host) {
        host.appendChild(bar);
      }
      return bar;
    }
    injectHudStyle();
    bar = document.createElement('span');
    bar.className = 'r3-agri-bar';
    bar.hidden = true;
    bar.title = '星际农业库存';

    const title = document.createElement('span');
    title.className = 'r3-agri-label';
    title.textContent = '生态';
    bar.appendChild(title);

    const defs = [
      ['space_crop', '作物', 'items/space_crop.png'],
      ['nutrient_gel', '营养液', 'items/nutrient_gel.png'],
      ['bio_ration', '口粮', 'items/bio_ration.png'],
      ['rare_flora', '珍稀', 'items/rare_flora.png'],
    ];
    for (let i = 0; i < defs.length; i += 1) {
      const chip = document.createElement('span');
      chip.className = 'r3-agri-chip';
      chip.setAttribute('data-item', defs[i][0]);
      const img = document.createElement('img');
      img.alt = defs[i][1];
      img.src = typeof R2.asset === 'function' ? R2.asset(defs[i][2]) : ('assets/r3/' + defs[i][2]);
      const val = document.createElement('span');
      val.className = 'r3-agri-val';
      val.textContent = '0';
      chip.appendChild(img);
      chip.appendChild(document.createTextNode(defs[i][1]));
      chip.appendChild(val);
      bar.appendChild(chip);
    }

    host.appendChild(bar);
    return bar;
  }

  function updateHud() {
    const bar = ensureHudBar();
    if (!bar) return;
    const summary = getInventorySummary();
    const shouldShow = summary.buildings > 0 || summary.totalItems > 0;
    bar.hidden = !shouldShow;
    if (!shouldShow) return;
    const chips = bar.querySelectorAll('.r3-agri-chip');
    for (let i = 0; i < chips.length; i += 1) {
      const id = chips[i].getAttribute('data-item');
      const valEl = chips[i].querySelector('.r3-agri-val');
      if (valEl) valEl.textContent = String(summary.items[id] || 0);
    }
  }

  function bindHudEvents() {
    if (hudEventsBound) return;
    if (dss && typeof dss.on === 'function') {
      const events = ['build', 'remove', 'jobend', 'itemadd', 'itemtake', 'day', 'month'];
      for (let i = 0; i < events.length; i += 1) {
        try {
          dss.on(events[i], function () {
            if (typeof document !== 'undefined') updateHud();
          });
        } catch (_e) {}
      }
    }
    if (typeof document !== 'undefined' && typeof setInterval === 'function' && !hudTimer) {
      hudTimer = setInterval(updateHud, 1000);
    }
    hudEventsBound = true;
  }

  function install() {
    wrapAsset();
    registerItems();
    registerBuildings();
    registerRecipes();
    registerMarketGoods();
    if (typeof document !== 'undefined') {
      bindHudEvents();
      updateHud();
    }
    installed = true;
    return installed;
  }

  R2.r3Agri = {
    ITEMS: ITEMS,
    BUILDINGS: BUILDINGS,
    RECIPES: RECIPES,
    ASSETS: ASSETS,
    getInventorySummary: getInventorySummary,
    updateHud: updateHud,
    install: install,
  };

  install();
})();
