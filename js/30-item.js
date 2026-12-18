// @ts-check
// [模块职责] 块 D 物品，加载序号 6：物品登记表、三种框架物品（能量块、货运无人机、工程无人机）、通用容器与需求单。
// [公开接口]
//   dss.item.register(id, def)、get(id)、known(id)、ids()、set(id, 点路径, 值)（登记表；known 就是登记表的 has，改名避开需求单的 has）
//   dss.item.container(slots)、count(c, id)、space(c, id)、stackOf(id)、add(c, id, n)、remove(c, id, n)
//   dss.item.demand(list)（需求单规范化）、sum(lists)（几份清单相加）、addMany(c, items, opts)、contents(c)、has(c, demand)、take(c, demand)
//   cfg 键：stackMax、energyItem、cargoDroneItem、workDroneItem、energyPerBlock、unpackYield
//   事件：无（容器操作不发事件，由需要可见结果的调用方发）
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 加物品：在后加载的新文件里写一行 dss.item.register('新物品', { name: '显示名', stack: 99, sprite: 'PNG 路径表键' });（允许任意附加字段）
//   - 改数值/定义：dss.item.set(id, 'stack', 新值); 或同 ID 再 register 覆盖；全局规则直接重新赋值 dss.cfg.<键> = 值;
//   - 改行为：重赋值或包裹 dss.item.<函数>（内部互调已全部经 dss 查找，覆盖即生效），例：
//       dss.item.stackOf = (old => function (id) { return old.call(this, id) * 2; })(dss.item.stackOf);
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
//   - 登记行被注释掉的物品：留在容器里不报错，按 dss.cfg.stackMax 堆叠并告警一次（见 stackOf）。
// [本棒未写的档] 无（P0 全完成；本文件无 P1/P2）。
// 容器是存档树里的普通对象 { slots, items }：items 长度恒等于 slots，空格为 null，有货为 { id, n }。没有背包，物品只存在于容器里。
// 载入期只做定义与登记，不碰 document、window、localStorage、requestAnimationFrame。

globalThis.dss = globalThis.dss || {};
dss.item = dss.item || {};

dss.cfg.stackMax = 999; // 物品堆叠上限的缺省（登记时没写 stack 的取它；未登记物品也按它堆叠）
dss.cfg.energyItem = 'energy_block'; // 标准能量块的物品 ID：既是钱也是虫洞运费
dss.cfg.cargoDroneItem = 'cargo_drone'; // 货运无人机的物品 ID（存在本区块虫洞核心里，占用由任务派生）
dss.cfg.workDroneItem = 'work_drone'; // 工程无人机的物品 ID（同上）
dss.cfg.energyPerBlock = 1000; // 1 个能量块等于多少电
dss.cfg.unpackYield = 900; // 解包 1 个能量块得多少电

/** 物品登记表本体；dss.item.register 等经它读写。 */
dss.item.table = dss.item.table || dss.registry('item', {});

/**
 * 登记一种物品（一行一条）。没写 stack 的在登记时取当时的 dss.cfg.stackMax；读取时以定义里的 stack 为准。
 * @param {string} id snake_case
 * @param {{ name?: string, stack?: number, sprite?: string }} def 允许任意附加字段；stack 写了须为正整数，否则 throw RangeError
 * @returns {any} 存入的定义（带 id 与 stack）
 */
dss.item.register = function (id, def) {
  if (def === null || typeof def !== 'object' || Array.isArray(def)) {
    throw new TypeError('[dss.item] 定义须为对象：' + String(id));
  }
  if (def.stack !== undefined && (!Number.isInteger(def.stack) || def.stack < 1)) {
    throw new RangeError('[dss.item] stack 须为正整数：' + String(id));
  }
  const full = def.stack === undefined ? { ...def, stack: dss.cfg.stackMax } : def;
  return dss.item.table.register(id, full);
};

/**
 * @param {string} id
 * @returns {any} 物品定义，未登记为 undefined
 */
dss.item.get = function (id) {
  return dss.item.table.get(id);
};

/**
 * 是否已登记（登记表的 has；改名避开需求单的 has）。
 * @param {string} id
 * @returns {boolean}
 */
dss.item.known = function (id) {
  return dss.item.table.has(id);
};

/**
 * @returns {string[]} 按首次登记顺序的物品 ID
 */
dss.item.ids = function () {
  return dss.item.table.ids();
};

/**
 * 改已登记物品的一个键（只在载入期用，一行改一个键）。
 * @param {string} id
 * @param {string} path 点路径，如 'stack'
 * @param {any} value
 * @returns {void}
 */
dss.item.set = function (id, path, value) {
  dss.item.table.set(id, path, value);
};

dss.item.register(dss.cfg.energyItem, { name: '标准能量块' });
dss.item.register(dss.cfg.cargoDroneItem, { name: '货运无人机' });
dss.item.register(dss.cfg.workDroneItem, { name: '工程无人机' });

/**
 * 新建一个空容器。
 * @param {number} slots 格数，非负整数，否则 throw RangeError
 * @returns {{ slots: number, items: Array<{ id: string, n: number } | null> }} items 全为 null
 */
dss.item.container = function (slots) {
  if (!Number.isInteger(slots) || slots < 0) {
    throw new RangeError('[dss.item] 容器格数须为非负整数：' + String(slots));
  }
  const items = [];
  for (let i = 0; i < slots; i += 1) {
    items.push(null);
  }
  return { slots, items };
};

/**
 * 校验容器形状（本文件各容器函数的入口检查）。
 * @param {any} c 须为 { slots, items: 数组 }，否则 throw TypeError
 * @returns {void}
 */
dss.item.check = function (c) {
  if (c === null || typeof c !== 'object' || !Array.isArray(c.items)) {
    throw new TypeError('[dss.item] 不是容器');
  }
};

/**
 * 校验件数。
 * @param {any} n 须为非负整数，否则 throw RangeError
 * @param {string} id 报错时带上的物品 ID
 * @returns {void}
 */
dss.item.checkCount = function (n, id) {
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError('[dss.item] 件数须为非负整数：' + String(id) + ' ' + String(n));
  }
};

/**
 * 堆叠上限：已登记取定义里的 stack；未登记（含登记行被注释掉的）取 dss.cfg.stackMax 并以 dss.warnOnce('item:' + id, …) 告警一次。
 * @param {string} id 非字符串 throw TypeError
 * @returns {number}
 */
dss.item.stackOf = function (id) {
  if (typeof id !== 'string') {
    throw new TypeError('[dss.item] 物品 ID 须为字符串：' + String(id));
  }
  const def = dss.item.get(id);
  if (def) {
    return def.stack;
  }
  dss.warnOnce('item:' + id, '[dss.item] 物品未登记，按 stackMax 堆叠：' + id);
  return dss.cfg.stackMax;
};

/**
 * 容器里某物品的总数。
 * @param {{ items: Array<{ id: string, n: number } | null> }} c
 * @param {string} id
 * @returns {number}
 */
dss.item.count = function (c, id) {
  dss.item.check(c);
  let n = 0;
  for (const it of c.items) {
    if (it && it.id === id) {
      n += it.n;
    }
  }
  return n;
};

/**
 * 还能放进多少个 id：补满已有同种堆 ＋ 空格 × 堆叠上限。
 * @param {{ items: Array<{ id: string, n: number } | null> }} c
 * @param {string} id
 * @returns {number}
 */
dss.item.space = function (c, id) {
  dss.item.check(c);
  const stack = dss.item.stackOf(id);
  let n = 0;
  for (const it of c.items) {
    if (it === null) {
      n += stack;
    } else if (it.id === id && it.n < stack) {
      n += stack - it.n;
    }
  }
  return n;
};

/**
 * 放入 n 个：先补已有同种堆（按格序），再占空格（按格序）。
 * @param {{ items: Array<{ id: string, n: number } | null> }} c
 * @param {string} id
 * @param {number} n 非负整数，否则 throw RangeError
 * @returns {number} 放不下的余量（0＝全放下）
 */
dss.item.add = function (c, id, n) {
  dss.item.check(c);
  dss.item.checkCount(n, id);
  const stack = dss.item.stackOf(id);
  let left = n;
  for (const it of c.items) {
    if (left > 0 && it && it.id === id && it.n < stack) {
      const put = Math.min(left, stack - it.n);
      it.n += put;
      left -= put;
    }
  }
  for (let i = 0; i < c.items.length && left > 0; i += 1) {
    if (c.items[i] === null) {
      const put = Math.min(left, stack);
      c.items[i] = { id, n: put };
      left -= put;
    }
  }
  return left;
};

/**
 * 取出 n 个，全有或全无；从格序靠后的堆先取，取空的格置 null。
 * @param {{ items: Array<{ id: string, n: number } | null> }} c
 * @param {string} id
 * @param {number} n 非负整数，否则 throw RangeError
 * @returns {boolean} 数量不够返回 false 且不改容器
 */
dss.item.remove = function (c, id, n) {
  dss.item.checkCount(n, id);
  if (dss.item.count(c, id) < n) {
    return false;
  }
  let left = n;
  for (let i = c.items.length - 1; i >= 0 && left > 0; i -= 1) {
    const it = c.items[i];
    if (it && it.id === id) {
      const cut = Math.min(left, it.n);
      it.n -= cut;
      left -= cut;
      if (it.n === 0) {
        c.items[i] = null;
      }
    }
  }
  return true;
};

/**
 * 需求单规范化：值为 undefined 的键当作没有这一项；其余值须为非负整数，否则 throw RangeError；清单不是对象 throw TypeError。
 * has、take、addMany 与 dss.wormhole.send 的物品清单都经它（同一规范只此一处）。
 * @param {Record<string, number | undefined>} list
 * @returns {Record<string, number>} 新对象，键序同 list
 */
dss.item.demand = function (list) {
  if (list === null || typeof list !== 'object' || Array.isArray(list)) {
    throw new TypeError('[dss.item] 物品清单须为对象');
  }
  /** @type {Record<string, number>} */
  const out = {};
  for (const id of Object.keys(list)) {
    const n = list[id];
    if (n !== undefined) {
      dss.item.checkCount(n, id);
      out[id] = n;
    }
  }
  return out;
};

/**
 * 把几份物品清单按物品 ID 相加（返还清单、按格产出、拆区块的汇总池都经它；清单相加只此一处）。
 * 只收个数大于 0 的项；键序为各清单里首次出现的顺序。入参须已是规范化的清单（见 demand），本函数不校验。
 * @param {Array<Record<string, number>>} lists
 * @returns {Record<string, number>} 新对象；全空为 {}
 */
dss.item.sum = function (lists) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const part of lists) {
    for (const id of Object.keys(part)) {
      if (part[id] > 0) {
        out[id] = (Object.hasOwn(out, id) ? out[id] : 0) + part[id];
      }
    }
  }
  return out;
};

/**
 * 一次放入多种物品（按 items 键序逐种 add）。dryRun 为真时在拷贝上演算，不改 c。
 * @param {{ slots: number, items: Array<{ id: string, n: number } | null> }} c
 * @param {Record<string, number | undefined>} items 遵需求单规范（见 demand）
 * @param {{ dryRun?: boolean }} [opts]
 * @returns {Record<string, number>} 放不下的余量清单（仅含 > 0 的键）；{}＝全放下
 */
dss.item.addMany = function (c, items, opts) {
  dss.item.check(c);
  const list = dss.item.demand(items);
  const dry = !!(opts && opts.dryRun);
  const target = dry ? { slots: c.slots, items: c.items.map((it) => (it ? { id: it.id, n: it.n } : null)) } : c;
  /** @type {Record<string, number>} */
  const left = {};
  for (const id of Object.keys(list)) {
    const rest = dss.item.add(target, id, list[id]);
    if (rest > 0) {
      left[id] = rest;
    }
  }
  return left;
};

/**
 * 容器内容清单。
 * @param {{ items: Array<{ id: string, n: number } | null> }} c
 * @returns {Record<string, number>} 物品 ID → 总数（按首次出现的格序）
 */
dss.item.contents = function (c) {
  dss.item.check(c);
  /** @type {Record<string, number>} */
  const out = {};
  for (const it of c.items) {
    if (it) {
      out[it.id] = (Object.hasOwn(out, it.id) ? out[it.id] : 0) + it.n;
    }
  }
  return out;
};

/**
 * 需求单检查：c 是否每一项都够。
 * @param {{ items: Array<{ id: string, n: number } | null> }} c
 * @param {Record<string, number | undefined>} demand 遵需求单规范（见 demand）
 * @returns {boolean}
 */
dss.item.has = function (c, demand) {
  const list = dss.item.demand(demand);
  dss.item.check(c);
  return Object.keys(list).every((id) => dss.item.count(c, id) >= list[id]);
};

/**
 * 按需求单全有或全无地取出。
 * @param {{ items: Array<{ id: string, n: number } | null> }} c
 * @param {Record<string, number | undefined>} demand 遵需求单规范（见 demand）
 * @returns {boolean} 有一项不够返回 false 且不改容器
 */
dss.item.take = function (c, demand) {
  const list = dss.item.demand(demand);
  if (!dss.item.has(c, list)) {
    return false;
  }
  for (const id of Object.keys(list)) {
    dss.item.remove(c, id, list[id]);
  }
  return true;
};
