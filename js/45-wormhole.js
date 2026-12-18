// @ts-check
// [模块职责] 块 D 虫洞核心与虫洞运输，加载序号 8：找区块的虫洞核心、算跨区块运费、虫洞运输的唯一入口 send。
// [公开接口]
//   dss.wormhole.isCoreType(type)（判断「是不是核心」只此一处）、isCore(addr)、coresIn(filter)（枚举核心只此一处）、coreOf(block)、cores()
//   dss.wormhole.hops(fromBlock, toBlock)、freight(fromBlock, toBlock)
//   dss.wormhole.send(src, dst, items, opts)
//   cfg 键：freightBase、freightPerHop
//   事件：wormhole { from, to, items, freight, purpose }（send 跨区块成功时发；同区块不发）
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改数值：在后加载的新文件里重新赋值 dss.cfg.freightBase = 值; 或 dss.cfg.freightPerHop = 值;
//   - 改运费算法（运费规则还没定型）：重赋值 dss.wormhole.freight 或 dss.wormhole.hops，例：
//       dss.wormhole.freight = function (fromBlock, toBlock) { return fromBlock === toBlock ? 0 : 1; };
//   - 改行为：重赋值或包裹 dss.wormhole.<函数>（内部互调已全部经 dss 查找，覆盖即生效）；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
// [本棒未写的档] 无（P0 全完成；本文件无 P1/P2）。
// 设定：每个已开区块恰有一座虫洞核心（建筑定义里 core 为真），它的容器就是这个区块的仓库；跨区块搬东西只能走虫洞，当场到、不排任务，运费是能量块，由来源付。
// 运行期依赖：dss.build.get/list/field/container（js/40-build.js）、dss.item.*（js/30-item.js）、dss.place.get（地点登记）。
// 载入期只做定义与登记，不碰 document、window、localStorage、requestAnimationFrame。

globalThis.dss = globalThis.dss || {};
dss.wormhole = dss.wormhole || {};

dss.cfg.freightBase = 1; // 跨区块运费的起步价（能量块个数）〔待定〕
dss.cfg.freightPerHop = 1; // 每多一跳加收的能量块个数〔待定〕

/**
 * 这个建筑类型是不是虫洞核心（定义里 core 为 true）。类型未登记的不算。本文件判断「是不是核心」只此一处。
 * @param {string} type 建筑类型 ID
 * @returns {boolean}
 */
dss.wormhole.isCoreType = function (type) {
  return dss.build.field(type, 'core') === true;
};

/**
 * 该地址上是不是一座虫洞核心（含核心工地）。类型未登记的建筑不算。
 * @param {{ block: string, x: number, y: number }} addr 建筑任一占格
 * @returns {boolean}
 */
dss.wormhole.isCore = function (addr) {
  const g = dss.build.get(addr);
  return g !== null && dss.wormhole.isCoreType(g.type);
};

/**
 * 列出虫洞核心（含核心工地）的左上角地址，按 dss.build.list 的顺序；coreOf 与 cores 共用，枚举核心只此一处。不 touch。
 * @param {{ block?: string }} [filter] 原样传给 dss.build.list；省略＝全部区块
 * @returns {Array<{ block: string, x: number, y: number }>}
 */
dss.wormhole.coresIn = function (filter) {
  return dss.build.list(filter).filter((e) => dss.wormhole.isCoreType(e.type)).map((e) => ({ block: e.block, x: e.x, y: e.y }));
};

/**
 * 某区块的虫洞核心（含核心工地）。不 touch。
 * @param {string} block
 * @returns {{ block: string, x: number, y: number } | null} 左上角地址；没有为 null
 */
dss.wormhole.coreOf = function (block) {
  return dss.wormhole.coresIn({ block })[0] || null;
};

/**
 * 所有虫洞核心（含核心工地），按 dss.build.list 的顺序。
 * @returns {Array<{ block: string, x: number, y: number }>}
 */
dss.wormhole.cores = function () {
  return dss.wormhole.coresIn();
};

/**
 * 两个区块在地点树上隔几跳：同区块 0、同天体 1（含轨道空间站与地表）、同星系不同天体 2、同星区不同星系 3、不同星区 4。
 * @param {string} fromBlock 未登记 throw Error
 * @param {string} toBlock 未登记 throw Error
 * @returns {number} 0 到 4
 */
dss.wormhole.hops = function (fromBlock, toBlock) {
  let a = fromBlock;
  let b = toBlock;
  for (let n = 0; n < 4; n += 1) {
    const da = dss.place.get(a);
    const db = dss.place.get(b);
    if (!da || !db) {
      throw new Error('[dss.wormhole] 地点未登记：' + String(da ? b : a));
    }
    if (a === b) {
      return n;
    }
    a = da.parent;
    b = db.parent;
  }
  return 4;
};

/**
 * 跨区块虫洞运费（能量块个数）〔待定〕：同区块 0；否则 dss.cfg.freightBase + dss.cfg.freightPerHop × 跳数（跳数见 hops）。
 * 运费规则还没定型，后人改算法：重赋值本函数。
 * @param {string} fromBlock
 * @param {string} toBlock
 * @returns {number} 非负整数
 */
dss.wormhole.freight = function (fromBlock, toBlock) {
  const hops = dss.wormhole.hops(fromBlock, toBlock);
  return hops === 0 ? 0 : dss.cfg.freightBase + dss.cfg.freightPerHop * hops;
};

/**
 * 虫洞运输唯一入口（建造取料、升级材料、拆区块都调本函数）。全有或全无，当场到、不排任务。
 * 检查顺序与 reason：
 *  1. src 不是虫洞核心（也不是带容器 c 的汇总池）→ 'source_not_core'
 *  2. dst 给了 x、y 却不是虫洞核心 → 'target_not_core'
 *  3. 来源容器里 items 不够 → 'missing_items'
 *  4. 除 items 外，来源容器里还得另有运费那么多个能量块，不够 → 'freight'
 *  5. dst 是虫洞核心而它的容器放不下 → 'no_room'（附放不下的清单 overflow）
 * 正式执行：从来源扣 items 与运费（运费销毁）；dst 是虫洞核心则放进它的容器，只给 block 则算消耗掉；
 * 跨区块时 emit('wormhole', { from, to, items, freight, purpose })，同区块不发。
 * @param {{ block: string, x: number, y: number } | { block: string, c: any }} src 虫洞核心地址，或汇总池 { block, c: 容器 }（拆区块用）
 * @param {{ block: string } | { block: string, x: number, y: number }} dst 只给 block＝消耗；给地址＝须为虫洞核心并放入其容器
 * @param {Record<string, number | undefined>} items 遵需求单规范（值为 undefined 的键当作没有；其余须为非负整数，否则 throw RangeError）
 * @param {{ purpose: string, dryRun?: boolean }} opts purpose 写进事件（如 'build'、'upgrade'、'unbuild_block'），非字符串 throw TypeError；dryRun 为真只检查不执行
 * @returns {{ ok: true, freight: number }
 *         | { ok: false, reason: 'source_not_core'|'target_not_core'|'missing_items'|'freight' }
 *         | { ok: false, reason: 'no_room', overflow: Record<string, number> }}
 */
dss.wormhole.send = function (src, dst, items, opts) {
  if (!opts || typeof opts.purpose !== 'string') {
    throw new TypeError('[dss.wormhole] send 的 opts.purpose 须为字符串');
  }
  if (!src || typeof src.block !== 'string' || !dst || typeof dst.block !== 'string') {
    throw new TypeError('[dss.wormhole] send 的 src、dst 须带区块 ID');
  }
  const list = dss.item.demand(items);
  const pool = /** @type {any} */ (src).c;
  const from = pool || (dss.wormhole.isCore(/** @type {any} */ (src)) ? dss.build.container(/** @type {any} */ (src)) : null);
  if (!from) {
    return { ok: false, reason: 'source_not_core' };
  }
  const toCore = /** @type {any} */ (dst).x !== undefined || /** @type {any} */ (dst).y !== undefined;
  const into = toCore && dss.wormhole.isCore(/** @type {any} */ (dst)) ? dss.build.container(/** @type {any} */ (dst)) : null;
  if (toCore && !into) {
    return { ok: false, reason: 'target_not_core' };
  }
  if (!dss.item.has(from, list)) {
    return { ok: false, reason: 'missing_items' };
  }
  const energy = dss.cfg.energyItem;
  const freight = dss.wormhole.freight(src.block, dst.block);
  const pay = { ...list, [energy]: (Object.hasOwn(list, energy) ? list[energy] : 0) + freight };
  if (!dss.item.has(from, pay)) {
    return { ok: false, reason: 'freight' };
  }
  if (into) {
    const overflow = dss.item.addMany(into, list, { dryRun: true });
    if (Object.keys(overflow).length > 0) {
      return { ok: false, reason: 'no_room', overflow };
    }
  }
  if (opts.dryRun) {
    return { ok: true, freight };
  }
  dss.item.take(from, pay);
  if (into) {
    dss.item.addMany(into, list);
  }
  if (src.block !== dst.block) {
    dss.emit('wormhole', { from: src.block, to: dst.block, items: list, freight, purpose: opts.purpose });
  }
  return { ok: true, freight };
};
