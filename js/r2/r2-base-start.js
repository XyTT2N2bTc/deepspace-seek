// R2 base · 新开局覆写、库存与存档（加载顺序 1/4，content → start → power → auto）
// [模块职责]
//   - 新开局覆写：R1 的 newgame 先跑（80-start.js），本文件后注册的 newgame 钩子负责：
//       移除 R1 给的开局功能建筑（solar_panel ×2、drone_factory、asteroid_catcher、metal_smelter、basic_compute_array、basic_scan_array）；
//       保留虫洞核心与 4 节未修舱体；核心容器重建为 20 格；写入统一初始物资 金属 100 / 矿石 50 / 能量块 5 / 货运无人机 4 / 工程无人机 16。
//       核心基础算力容量 100000 / 基础消耗 0 由 r2-base-content.js 通过 dss.build.set('wormhole_core','compute',100000) 接入 dss.compute 的容量/消耗统计（load 未写按 0）。
//   - 共享库存（按核心容器）：inventory/coreContainer/count/hasItems/takeItems/addItems，以及跨已开区块核心汇总的 network* 接口。
//   - 存档提供者：dss.save.register('r2_base', …)，存 { auto.enabled, researchLevel, power.last }（建筑级选择 obj.r2Recipe / 电力状态本身随世界树存档）。
// [公开 API（R2.base.*，本文件部分）]
//   state / defaultState() / resetState() / saveState() / loadState(data)、newGame()、initialItems、coreOf(block)、
//   inventory(block)、coreInventory(block)（inventory 别名）、coreContainer(block)、count(block,item)、hasItems(block,items)、
//   takeItems(block,items)、addItems(block,items)、networkInventory()、networkCount(item)、networkHas(items)、networkTake(items)、networkAdd(items)、
//   storageCapacity(block)、computeStatus()、operate(addr)
// [依赖] 运行期用 dss.build、dss.item、dss.wormhole、dss.place、dss.avatar、dss.compute、dss.job、dss.task、dss.grid、dss.save。
//   载入期只做状态初始化、dss.on('newgame') 与 dss.save.register；不碰 document/window/localStorage。
// [存档键] r2_base（只此一个；不与 tech/world 的键冲突）。
// [缺省说明] 默认 block 参数：省略时取化身所在区块，化身为空时取 'station_core'。
{
  globalThis.R2 = globalThis.R2 || {};
  R2.base = R2.base || {};

  /** R1 开局放置、R2 要移除的 6 种功能建筑（核心与未修舱段保留）。 */
  R2.base.legacyOpeningTypes = ['solar_panel', 'drone_factory', 'asteroid_catcher', 'metal_smelter', 'basic_compute_array', 'basic_scan_array'];

  /**
   * 缺省状态（每次返回新对象）。
   * @returns {{ auto: { enabled: boolean }, researchLevel: number, power: { last: Record<string, any> } }}
   */
  R2.base.defaultState = function () {
    return {
      auto: { enabled: true },
      researchLevel: 1,
      power: { last: {} },
    };
  };

  /** 运行期状态（存档提供者 r2_base 的镜像）。 */
  R2.base.resetState = function () {
    R2.base.state = R2.base.defaultState();
  };
  R2.base.resetState();

  /**
   * 存档提供者 r2_base 的 save：取当前 R2 基础状态。
   * @returns {{ v: number, auto: { enabled: boolean }, researchLevel: number, power: { last: Record<string, any> } }}
   */
  R2.base.saveState = function () {
    const s = R2.base.state || R2.base.defaultState();
    return {
      v: 2,
      auto: { enabled: s.auto.enabled !== false },
      researchLevel: Number.isInteger(s.researchLevel) && s.researchLevel >= 1 && s.researchLevel <= 5 ? s.researchLevel : 1,
      power: { last: JSON.parse(JSON.stringify(s.power && s.power.last ? s.power.last : {})) },
    };
  };

  /**
   * 存档提供者 r2_base 的 load：undefined/不合法按新开局缺省；不抛。
   * @param {any} data
   * @returns {void}
   */
  R2.base.loadState = function (data) {
    const s = R2.base.defaultState();
    if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
      if (data.auto && typeof data.auto === 'object' && typeof data.auto.enabled === 'boolean') {
        s.auto.enabled = data.auto.enabled;
      }
      if (Number.isInteger(data.researchLevel) && data.researchLevel >= 1 && data.researchLevel <= 5) {
        s.researchLevel = data.researchLevel;
      }
      if (data.power && typeof data.power === 'object' && data.power.last && typeof data.power.last === 'object' && !Array.isArray(data.power.last)) {
        try {
          s.power.last = JSON.parse(JSON.stringify(data.power.last));
        } catch (err) {
          console.error('[R2.base] r2_base 存档的 power.last 无法解析，按空处理', err);
        }
      }
    }
    R2.base.state = s;
  };

  dss.save.register('r2_base', {
    save: function () {
      return R2.base.saveState();
    },
    load: function (data) {
      R2.base.loadState(data);
    },
  });

  // ===================== 新开局覆写（后注册的 newgame 钩子） =====================

  /**
   * 新开局清理：移除 R1 的 6 种功能建筑（不返还、不发事件，直接清格；只清这 6 种，不碰其他模块后来放的东西），
   * 重建核心容器为 20 格并写入 R2.base.initialItems。由 newgame 钩子调用；可单独调用。
   * @returns {void}
   */
  R2.base.newGame = function () {
    const block = 'station_core';
    if (!dss.place.has(block)) {
      console.error('[R2.base] 新开局找不到 station_core 区块');
      return;
    }
    for (const e of dss.build.list({ block })) {
      if (R2.base.legacyOpeningTypes.indexOf(e.type) < 0) {
        continue;
      }
      try {
        dss.task.cancelAnchored(e.block, e.x, e.y);
      } catch (err) {
        console.error('[R2.base] 新开局清理锚定任务失败：' + e.type, err);
      }
      try {
        dss.grid.clear(e.block, e.x, e.y, dss.build.field(e.type, 'layer') || 'building');
      } catch (err) {
        console.error('[R2.base] 新开局移除旧建筑失败：' + e.type, err);
      }
    }
    const core = dss.wormhole.coreOf(block);
    if (!core) {
      console.error('[R2.base] 新开局空间站没有虫洞核心，物资未写入');
      return;
    }
    const g = dss.build.get(core);
    if (!g) {
      console.error('[R2.base] 新开局取不到虫洞核心实例');
      return;
    }
    g.obj.inv = dss.item.container(20);
    g.obj.power = 0;
    const left = dss.item.addMany(g.obj.inv, R2.base.initialItems);
    if (Object.keys(left).length > 0) {
      console.error('[R2.base] 开局物资放不下核心容器：', left);
    }
  };

  dss.on('newgame', function () {
    R2.base.resetState();
    R2.base.newGame();
  });

  // ===================== 缺省区块解析 / 核心查询 =====================

  /**
   * 解析区块参数：省略/空串时取化身所在区块，否则 'station_core'。
   * @param {string} [block]
   * @returns {string}
   */
  R2.base._block = function (block) {
    if (typeof block === 'string' && block !== '') {
      return block;
    }
    const s = dss.avatar && dss.avatar.state ? dss.avatar.state : null;
    if (s && typeof s.block === 'string' && s.block !== '') {
      return s.block;
    }
    return 'station_core';
  };

  /**
   * 区块的虫洞核心地址。
   * @param {string} [block]
   * @returns {{ block: string, x: number, y: number } | null}
   */
  R2.base.coreOf = function (block) {
    return dss.wormhole.coreOf(R2.base._block(block));
  };

  /**
   * 按核心读库存：{ block, core, slots, items }；没有核心或容器时 slots=0、items={}。
   * @param {string} [block]
   * @returns {{ block: string, core: { block: string, x: number, y: number } | null, slots: number, items: Record<string, number> }}
   */
  R2.base.inventory = function (block) {
    const b = R2.base._block(block);
    const core = dss.wormhole.coreOf(b);
    if (!core) {
      return { block: b, core: null, slots: 0, items: {} };
    }
    const g = dss.build.get(core);
    const box = g && g.obj.inv ? g.obj.inv : null;
    if (!box) {
      return { block: b, core, slots: 0, items: {} };
    }
    return { block: b, core, slots: box.slots, items: dss.item.contents(box) };
  };

  /**
   * inventory 的别名（按核心读库存）。
   * @param {string} [block]
   * @returns {any}
   */
  R2.base.coreInventory = function (block) {
    return R2.base.inventory(block);
  };

  /**
   * 区块虫洞核心的活容器（可直接传给 dss.item.*）；没有为 null。
   * @param {string} [block]
   * @returns {any | null}
   */
  R2.base.coreContainer = function (block) {
    const core = dss.wormhole.coreOf(R2.base._block(block));
    if (!core) {
      return null;
    }
    const g = dss.build.get(core);
    return g && g.obj.inv ? g.obj.inv : null;
  };

  /**
   * 某物品在区块核心容器里的数量。
   * @param {string} block
   * @param {string} item
   * @returns {number}
   */
  R2.base.count = function (block, item) {
    const box = R2.base.coreContainer(block);
    return box ? dss.item.count(box, item) : 0;
  };

  /**
   * 区块核心容器是否满足整份需求单。
   * @param {string} block
   * @param {Record<string, number>} items
   * @returns {boolean}
   */
  R2.base.hasItems = function (block, items) {
    const box = R2.base.coreContainer(block);
    return box ? dss.item.has(box, items) : false;
  };

  /**
   * 从区块核心容器按需求单全有或全无地取出。
   * @param {string} block
   * @param {Record<string, number>} items
   * @returns {boolean}
   */
  R2.base.takeItems = function (block, items) {
    const box = R2.base.coreContainer(block);
    return box ? dss.item.take(box, items) : false;
  };

  /**
   * 往区块核心容器放物品；返回放不下的余量清单（{}＝全放下）。
   * @param {string} block
   * @param {Record<string, number>} items
   * @returns {Record<string, number>}
   */
  R2.base.addItems = function (block, items) {
    const demand = dss.item.demand(items);
    const box = R2.base.coreContainer(block);
    if (!box) {
      return demand;
    }
    return dss.item.addMany(box, demand);
  };

  // ===================== 跨区块核心的汇总库存（近似共享库存；R1 的容器不改） =====================

  /**
   * 所有已开区块的核心容器（按区块登记顺序）。
   * @returns {Array<{ block: string, core: any, box: any }>}
   */
  R2.base._openCoreBoxes = function () {
    const out = [];
    for (const block of dss.place.list({ kind: 'block' })) {
      if (dss.place.state(block) !== 'open') {
        continue;
      }
      const core = dss.wormhole.coreOf(block);
      if (!core) {
        continue;
      }
      const box = dss.build.container(core);
      if (box) {
        out.push({ block, core, box });
      }
    }
    return out;
  };

  /**
   * 跨所有已开区块核心的物品汇总（不修改任何容器）。
   * @returns {Record<string, number>}
   */
  R2.base.networkInventory = function () {
    const out = {};
    for (const part of R2.base._openCoreBoxes()) {
      const c = dss.item.contents(part.box);
      for (const id of Object.keys(c)) {
        out[id] = (out[id] || 0) + c[id];
      }
    }
    return out;
  };

  /**
   * 跨所有已开区块核心某物品的总数。
   * @param {string} item
   * @returns {number}
   */
  R2.base.networkCount = function (item) {
    return R2.base.networkInventory()[item] || 0;
  };

  /**
   * 跨所有已开区块核心是否满足整份需求单。
   * @param {Record<string, number>} items
   * @returns {boolean}
   */
  R2.base.networkHas = function (items) {
    const demand = dss.item.demand(items);
    const have = R2.base.networkInventory();
    return Object.keys(demand).every((id) => (have[id] || 0) >= demand[id]);
  };

  /**
   * 跨所有已开区块核心按需求单取出（先汇总检查，全有才扣；按区块登记顺序逐块扣）。
   * @param {Record<string, number>} items
   * @returns {boolean}
   */
  R2.base.networkTake = function (items) {
    const demand = dss.item.demand(items);
    if (!R2.base.networkHas(demand)) {
      return false;
    }
    const boxes = R2.base._openCoreBoxes();
    for (const id of Object.keys(demand)) {
      let left = demand[id];
      for (const part of boxes) {
        if (left <= 0) {
          break;
        }
        const have = dss.item.count(part.box, id);
        if (have <= 0) {
          continue;
        }
        const cut = Math.min(left, have);
        dss.item.remove(part.box, id, cut);
        left -= cut;
      }
    }
    return true;
  };

  /**
   * 往已开区块核心加物品（按区块登记顺序放，放满再去下一块）；返回最终放不下的余量。
   * @param {Record<string, number>} items
   * @returns {Record<string, number>}
   */
  R2.base.networkAdd = function (items) {
    const demand = dss.item.demand(items);
    const boxes = R2.base._openCoreBoxes();
    for (const id of Object.keys(demand)) {
      let left = demand[id];
      for (const part of boxes) {
        if (left <= 0) {
          break;
        }
        const rest = dss.item.add(part.box, id, left);
        left = rest;
      }
      demand[id] = left;
    }
    const out = {};
    for (const id of Object.keys(demand)) {
      if (demand[id] > 0) {
        out[id] = demand[id];
      }
    }
    return out;
  };

  /**
   * 仓储容量汇总（核心容器 + 同区块已建成仓库容器；仓库同区块自动接入的近似口径）。
   * @param {string} [block]
   * @returns {{ block: string, coreSlots: number, warehouseSlots: number, warehouses: number, totalSlots: number }}
   */
  R2.base.storageCapacity = function (block) {
    const b = R2.base._block(block);
    let coreSlots = 0;
    let warehouseSlots = 0;
    let warehouses = 0;
    const core = dss.wormhole.coreOf(b);
    if (core) {
      const g = dss.build.get(core);
      if (g && g.obj.inv) {
        coreSlots = g.obj.inv.slots;
      }
    }
    for (const e of dss.build.list({ block: b })) {
      if (!dss.build.known(e.type) || !dss.build.field(e.type, 'storage')) {
        continue;
      }
      const here = { block: e.block, x: e.x, y: e.y };
      if (!dss.build.isBuilt(here)) {
        continue;
      }
      const g = dss.build.get(here);
      if (g && g.obj.inv) {
        warehouseSlots += g.obj.inv.slots;
        warehouses += 1;
      }
    }
    return {
      block: b,
      coreSlots,
      warehouseSlots,
      warehouses,
      totalSlots: coreSlots + warehouseSlots,
    };
  };

  /**
   * 算力状态（直接读 dss.compute；核心基础容量 100000 已通过 wormhole_core 的 compute 字段计入 capacity）。
   * @returns {{ capacity: number, base: number, available: number, tokens: number, spent: number, planned: number, overdraft: number }}
   */
  R2.base.computeStatus = function () {
    return {
      capacity: dss.compute.capacity(),
      base: dss.compute.base(),
      available: dss.compute.available(),
      tokens: dss.compute.tokens(),
      spent: dss.compute.spent(),
      planned: dss.compute.planned(),
      overdraft: dss.compute.overdraft(),
    };
  };

  /**
   * 手动开工/收工的兼容入口：等价 dss.job.operate(addr)（R1 手动 API 保持可用，自动循环另见 R2.base.auto）。
   * @param {{ block: string, x: number, y: number }} addr
   * @returns {any}
   */
  R2.base.operate = function (addr) {
    return dss.job.operate(addr);
  };
}