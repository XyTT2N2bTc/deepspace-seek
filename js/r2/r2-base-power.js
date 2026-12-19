// R2 base · 电力（加载顺序 2/4，content → start → power → auto）
// [模块职责] 电力网格、月度结算、电池储电、能量打包/解包、同天体激光输电、给 tech 的全局电力池 API。
// [设计口径（design-notes 第 5、32 条；design-v0.2）]
//   - 空间站等带 powered 标签的区块＝整块一个电网；其它区块由电力塔（powerRange>0 且已建成、在工作）作节点，
//     节点中心距离 ≤ 两者较大覆盖半径即并网；建筑矩形到节点中心的最近距离 ≤ 节点半径即接入该电网，否则不在任何电网内。
//   - 月初（month 事件）结算“即将开始的这个月”的预算：发电＝电网内已建成且在工作的 powerGen 之和；
//     用电＝电网内在运行的耗电建筑的 powerUse 之和。“在运行”＝已建成且没有除 power 外的停工原因，
//     且满足其一：powerAlways（炮塔/屏障/计算阵列/扫描阵列/通讯站/终端）、有进行中的作业、或自动循环对该建筑开启（默认开启）。
//     供能顺序：本月发电 → 电网内建筑自带储电（obj.power，powerCap>0 且非电池建筑）→ 网内电池（battery=true 的已建成且在工作建筑）；
//     总供给不足则整个电网本月停工（给电网内全部耗电建筑设 stop.power，不动储电）；下月重新预算，避免“停一月、开一月”的振荡。
//     发电余量先充电网内建筑自带储电（各建筑之间轮流充，最多充到各自 powerCap），充不完的再进网内电池（受 powerCap 限制）。
//     这样只靠 T1 太阳能、没有 T2 电池时，研究站/装配厂等也能靠自带缓冲运行；电池是额外扩容，不是唯一可用池。
//     不在任何电网内的耗电建筑每月设 stop.power（无电可用）。
//   - 电网本月停工时不执行打包/解包与激光输电（不抽走储电）。
//   - 解包：解包机（unpack>0，已建成且在工作）每月最多 unpack 次，每次从本区块核心容器取 1 能量块 → 先充网内电池、再充建筑自带储电，共 +unpackYield(900)
//     （都放不下就停手）；打包：打包机（pack>0）每月最多 pack 次，每次先扣电网内建筑自带储电、再扣网内电池，共 packCost(1100) → 本区块核心容器 +1 能量块（核心放不下就停手）。
//     打包/解包不需要额外耗电（powerUse 为 0）。
//   - 激光：激光发射站（laserRate>0，已建成且在工作，所在块带 vacuum 标签）每月把至多 laserRate 电从本块网内电池送到
//     同一天体（block.parent 相同）其它已开、带 vacuum 标签区块的电池（不损耗，只能充进接收方电池）；无手动选目标，按区块登记顺序自动送。
//   - 建筑自带储电缓冲（powerCap 1000/2000）是保守缺省，供“先吃自带储电”、月度余电自充和 DS 娘手动充电（avatar.discharge）。
//   - 开工单次耗电：某建筑自己的自带储电 → 同一电网其它建筑的自带储电 → 电网电池（全有或全无）。
// [公开 API]
//   R2.base.power.gridsOf(block)、gridOfAddr(block,x,y)、blockStatus(block)、status(block?)、settle(e)、settleBlock(block,e)、laserPass()、
//   powerAvailable(amount?)、powerSpend(amount)、powerRefund(amount)、stored()、capacity()、pool()、packCost、unpackYield、last(block)
//   R2.base.powerStatus(block?)、R2.base.powerAvailable(amount?)、R2.base.powerSpend(amount)、R2.base.powerRefund(amount)、
//   R2.base.powerLast(block)、R2.base.installPowerAdapter()
//   powerAvailable(amount 省略)＝全局可用储电总量（已开区块内已建成建筑的自带储电 + 电池储电）；给 amount → boolean；
//   powerSpend(amount) 全有或全无从全局可用池扣（先建筑自带储电、再电池；boolean）；powerRefund(amount)→实际回充进池的数量（先建筑自带储电、再电池）。
//   启动（boot 事件）若有 R2.tech.setPowerAdapter 就注入 { available, spend, refund }。
// [依赖] 运行期用 dss.build、dss.item、dss.wormhole、dss.place（标签/父级）、dss.time、dss.cfg.*；自动循环/研究等级通过 R2.base.auto / R2.base.state 运行时读取。
//   载入期只挂钩子；不碰 document/window/localStorage。
// [存档] 不新开提供者；月度快照写进 R2.base.state.power.last（由 start 文件的 r2_base 存档携带）。电池电量与 stop.power 随建筑状态存世界树。
{
  globalThis.R2 = globalThis.R2 || {};
  R2.base = R2.base || {};

  /** 电力模块命名空间。 */
  R2.base.power = R2.base.power || {};

  /** 打包 1 个能量块要消耗的电（design-notes：1100 电 → 1 能量块）。 */
  R2.base.power.packCost = 1100;

  /** 解包 1 个能量块得到的电（design-notes：1 能量块 → 900 电；与 dss.cfg.unpackYield 默认一致）。 */
  R2.base.power.unpackYield = 900;

  /**
   * 建筑字段读取（统一入口）。
   * @param {string} type
   * @param {string} key
   * @returns {any}
   */
  R2.base.power._f = function (type, key) {
    return dss.build.field(type, key);
  };

  /**
   * 拼地址。
   * @param {any} e 建筑记录
   * @returns {{ block: string, x: number, y: number }}
   */
  R2.base.power._addr = function (e) {
    return { block: e.block, x: e.x, y: e.y };
  };

  /**
   * 区块内已建成建筑（含停工/缺电的）。
   * @param {string} block
   * @returns {any[]}
   */
  R2.base.power._built = function (block) {
    const out = [];
    for (const e of dss.build.list({ block })) {
      if (dss.build.isBuilt({ block: e.block, x: e.x, y: e.y })) {
        out.push(e);
      }
    }
    return out;
  };

  /**
   * 建筑中心（占格矩形中心）。
   * @param {any} e
   * @returns {{ x: number, y: number }}
   */
  R2.base.power._center = function (e) {
    const w = R2.base.power._f(e.type, 'w');
    const h = R2.base.power._f(e.type, 'h');
    return { x: e.x + (w - 1) / 2, y: e.y + (h - 1) / 2 };
  };

  /**
   * 节点建筑是否覆盖某建筑（节点中心到建筑矩形最近格的距离 ≤ 节点 powerRange）。
   * @param {any} node 节点建筑（电力塔等）
   * @param {any} b 被覆盖检查的建筑
   * @returns {boolean}
   */
  R2.base.power._covers = function (node, b) {
    const range = R2.base.power._f(node.type, 'powerRange');
    if (!(range > 0)) {
      return false;
    }
    const c = R2.base.power._center(node);
    const bw = R2.base.power._f(b.type, 'w');
    const bh = R2.base.power._f(b.type, 'h');
    const nx = Math.max(b.x, Math.min(c.x, b.x + bw - 1));
    const ny = Math.max(b.y, Math.min(c.y, b.y + bh - 1));
    return dss.grid.distance(c.x, c.y, nx, ny) <= range;
  };

  /**
   * 区块的电网划分。
   * @param {string} block
   * @returns {{ block: string, powered: boolean, grids: Array<{ id: string, nodes: any[], buildings: any[] }>, unpowered: any[] }}
   */
  R2.base.power.gridsOf = function (block) {
    const all = R2.base.power._built(block);
    if (dss.place.tags(block).includes('powered')) {
      return { block, powered: true, grids: [{ id: block + ':all', nodes: [], buildings: all }], unpowered: [] };
    }
    const nodes = all.filter((e) => R2.base.power._f(e.type, 'powerRange') > 0 && dss.build.isWorking(R2.base.power._addr(e)));
    const parent = nodes.map((_, i) => i);
    const find = (i) => {
      let cur = i;
      while (parent[cur] !== cur) {
        parent[cur] = parent[parent[cur]];
        cur = parent[cur];
      }
      return cur;
    };
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const ci = R2.base.power._center(nodes[i]);
        const cj = R2.base.power._center(nodes[j]);
        const reach = Math.max(R2.base.power._f(nodes[i].type, 'powerRange'), R2.base.power._f(nodes[j].type, 'powerRange'));
        if (dss.grid.distance(ci.x, ci.y, cj.x, cj.y) <= reach) {
          const ri = find(i);
          const rj = find(j);
          if (ri !== rj) {
            parent[ri] = rj;
          }
        }
      }
    }
    const byRoot = new Map();
    nodes.forEach((n, i) => {
      const r = find(i);
      if (!byRoot.has(r)) {
        byRoot.set(r, { id: block + ':grid' + byRoot.size, nodes: [], buildings: [] });
      }
      byRoot.get(r).nodes.push(n);
    });
    const grids = Array.from(byRoot.values());
    const unpowered = [];
    for (const b of all) {
      let attached = false;
      for (const g of grids) {
        if (g.nodes.some((n) => R2.base.power._covers(n, b))) {
          g.buildings.push(b);
          attached = true;
          break;
        }
      }
      if (!attached) {
        unpowered.push(b);
      }
    }
    return { block, powered: false, grids, unpowered };
  };

  /**
   * 某建筑所在电网（不在任何电网/未建成返回 null）。
   * @param {string} block
   * @param {number} x 左上角
   * @param {number} y
   * @returns {{ grid: any, powered: boolean } | null}
   */
  R2.base.power.gridOfAddr = function (block, x, y) {
    const info = R2.base.power.gridsOf(block);
    for (const g of info.grids) {
      if (g.buildings.some((e) => e.x === x && e.y === y)) {
        return { grid: g, powered: info.powered };
      }
    }
    return null;
  };

  /**
   * 电网内已建成且在工作的电池。
   * @param {any} grid
   * @returns {any[]}
   */
  R2.base.power._batteries = function (grid) {
    return grid.buildings.filter((e) => R2.base.power._f(e.type, 'battery') === true && dss.build.known(e.type) && dss.build.isWorking(R2.base.power._addr(e)));
  };

  /**
   * 电网内已建成且在工作的发电建筑。
   * @param {any} grid
   * @returns {any[]}
   */
  R2.base.power._generators = function (grid) {
    return grid.buildings.filter((e) => R2.base.power._f(e.type, 'powerGen') > 0 && dss.build.known(e.type) && dss.build.isWorking(R2.base.power._addr(e)));
  };

  /**
   * 是否是耗电建筑（powerUse>0）。
   * @param {any} e
   * @returns {boolean}
   */
  R2.base.power._isConsumer = function (e) {
    return R2.base.power._f(e.type, 'powerUse') > 0;
  };

  /**
   * 该建筑本月是否算“在运行”（要计月度耗电）。口径见文件头。
   * @param {any} e
   * @returns {boolean}
   */
  R2.base.power._operating = function (e) {
    if (!R2.base.power._isConsumer(e) || !dss.build.known(e.type)) {
      return false;
    }
    const stop = e.obj && e.obj.stop ? e.obj.stop : {};
    for (const k of Object.keys(stop)) {
      if (stop[k] === true && k !== 'power') {
        return false;
      }
    }
    if (R2.base.power._f(e.type, 'powerAlways')) {
      return true;
    }
    if (e.obj && e.obj.job) {
      return true;
    }
    const auto = R2.base.auto;
    if (auto && typeof auto.isEnabled === 'function' && auto.isEnabled(e)) {
      try {
        if (R2.base.recipeOf(e)) {
          return true;
        }
      } catch (err) {
        console.error('[R2.base] 电力结算解析配方失败：' + e.type, err);
      }
    }
    return false;
  };

  /**
   * 电网发电量（本月）。
   * @param {any} grid
   * @returns {number}
   */
  R2.base.power._genOf = function (grid) {
    let gen = 0;
    for (const g of R2.base.power._generators(grid)) {
      gen += R2.base.power._f(g.type, 'powerGen');
    }
    return gen;
  };

  /**
   * 电网用电量（本月预算）。
   * @param {any} grid
   * @returns {number}
   */
  R2.base.power._demandOf = function (grid) {
    let demand = 0;
    for (const c of grid.buildings) {
      if (R2.base.power._operating(c)) {
        demand += R2.base.power._f(c.type, 'powerUse');
      }
    }
    return demand;
  };

  /**
   * 电网电池储电与容量。
   * @param {any} grid
   * @returns {{ stored: number, cap: number }}
   */
  R2.base.power._batteryOf = function (grid) {
    let stored = 0;
    let cap = 0;
    for (const b of R2.base.power._batteries(grid)) {
      stored += b.obj.power || 0;
      cap += R2.base.power._f(b.type, 'powerCap');
    }
    return { stored, cap };
  };

  /**
   * 电网内可储电的非电池建筑（自带储电缓冲 powerCap>0，例如研究站/装配厂/船坞/炮塔等），按列表顺序。
   * @param {any} grid
   * @returns {any[]}
   */
  R2.base.power._gridBufferBuildings = function (grid) {
    return grid.buildings.filter((e) => dss.build.known(e.type) && R2.base.power._f(e.type, 'battery') !== true && R2.base.power._f(e.type, 'powerCap') > 0);
  };

  /**
   * 电网内建筑自带储电之和（所有 powerCap>0 的非电池建筑）。
   * @param {any} grid
   * @returns {number}
   */
  R2.base.power._buffersOf = function (grid) {
    let total = 0;
    for (const c of R2.base.power._gridBufferBuildings(grid)) {
      total += c.obj.power || 0;
    }
    return total;
  };

  /**
   * 电网内建筑自带储电的剩余容量之和。
   * @param {any} grid
   * @returns {number}
   */
  R2.base.power._bufferRoomOf = function (grid) {
    let room = 0;
    for (const c of R2.base.power._gridBufferBuildings(grid)) {
      room += Math.max(0, R2.base.power._f(c.type, 'powerCap') - (c.obj.power || 0));
    }
    return room;
  };

  /**
   * 把电轮流充进电网内各建筑的自带储电（fair round-robin，最多充到各自 powerCap），返回实充量。
   * @param {any} grid
   * @param {number} amount
   * @returns {number}
   */
  R2.base.power._chargeGridBuffers = function (grid, amount) {
    const targets = R2.base.power._gridBufferBuildings(grid);
    let left = amount;
    let guard = 0;
    while (left > 0 && targets.length > 0 && guard < 100000) {
      guard += 1;
      let moved = false;
      for (const b of targets) {
        if (left <= 0) {
          break;
        }
        const cap = R2.base.power._f(b.type, 'powerCap');
        const room = cap - (b.obj.power || 0);
        if (room <= 0) {
          continue;
        }
        const share = Math.min(room, Math.max(1, Math.ceil(left / targets.length)));
        const got = dss.build.charge(R2.base.power._addr(b), share);
        if (got > 0) {
          left -= got;
          moved = true;
        }
      }
      if (!moved) {
        break;
      }
    }
    return amount - left;
  };

  /**
   * 从电网内建筑的自带储电取电：优先取“正在运行”的耗电建筑自己的缓冲，再取其它建筑的缓冲；返回实取量。
   * @param {any} grid
   * @param {number} amount
   * @returns {number}
   */
  R2.base.power._drainGridBuffers = function (grid, amount) {
    const all = R2.base.power._gridBufferBuildings(grid);
    const first = all.filter((c) => R2.base.power._operating(c));
    const rest = all.filter((c) => !R2.base.power._operating(c));
    let left = amount;
    for (const c of first.concat(rest)) {
      if (left <= 0) {
        break;
      }
      const got = dss.build.drain(R2.base.power._addr(c), Math.min(left, c.obj.power || 0));
      left -= got;
    }
    return amount - left;
  };

  /**
   * 电池充电：依次充到各电池的 powerCap，返回实充量。
   * @param {any[]} batteries
   * @param {number} amount
   * @returns {number}
   */
  R2.base.power._chargeBatteries = function (batteries, amount) {
    let left = amount;
    for (const b of batteries) {
      if (left <= 0) {
        break;
      }
      const got = dss.build.charge(R2.base.power._addr(b), left);
      left -= got;
    }
    return amount - left;
  };

  /**
   * 电池放电：依次抽到不够为止，返回实放量。
   * @param {any[]} batteries
   * @param {number} amount
   * @returns {number}
   */
  R2.base.power._drainBatteries = function (batteries, amount) {
    let left = amount;
    for (const b of batteries) {
      if (left <= 0) {
        break;
      }
      const got = dss.build.drain(R2.base.power._addr(b), Math.min(left, b.obj.power || 0));
      left -= got;
    }
    return amount - left;
  };

  /**
   * 区块核心容器（没有为 null）。
   * @param {string} block
   * @returns {any | null}
   */
  R2.base.power._coreBox = function (block) {
    const core = dss.wormhole.coreOf(block);
    if (!core) {
      return null;
    }
    const g = dss.build.get(core);
    return g && g.obj.inv ? g.obj.inv : null;
  };

  /**
   * 对某电网执行能量解包、打包（电网未停工才调用）。先解包（能量块 → 电网储电：先电池、再建筑自带储电），
   * 再打包（电网储电 → 能量块：先建筑自带储电、再电池）。
   * @param {string} block
   * @param {any} grid
   * @param {any[]} batteries
   * @returns {{ unpacked: number, packed: number }}
   */
  R2.base.power._convert = function (block, grid, batteries) {
    let unpacked = 0;
    let packed = 0;
    const energy = dss.cfg.energyItem;
    const yieldPer = R2.base.power.unpackYield;
    for (const u of grid.buildings) {
      if (!dss.build.known(u.type)) {
        continue;
      }
      const max = R2.base.power._f(u.type, 'unpack');
      if (!(max > 0) || !dss.build.isWorking(R2.base.power._addr(u))) {
        continue;
      }
      for (let i = 0; i < max; i += 1) {
        const box = R2.base.power._coreBox(block);
        if (!box || dss.item.count(box, energy) < 1) {
          break;
        }
        const batteryRoom = batteries.reduce((n, b) => n + Math.max(0, R2.base.power._f(b.type, 'powerCap') - (b.obj.power || 0)), 0);
        const room = batteryRoom + R2.base.power._bufferRoomOf(grid);
        if (room < yieldPer) {
          break;
        }
        dss.item.remove(box, energy, 1);
        const chargedToBattery = R2.base.power._chargeBatteries(batteries, yieldPer);
        const charged = chargedToBattery + (chargedToBattery < yieldPer ? R2.base.power._chargeGridBuffers(grid, yieldPer - chargedToBattery) : 0);
        if (charged < yieldPer) {
          console.error('[R2.base] 解包充电不足：' + charged + ' / ' + yieldPer + '（' + block + '）');
        }
        unpacked += 1;
      }
    }
    for (const p of grid.buildings) {
      if (!dss.build.known(p.type)) {
        continue;
      }
      const max = R2.base.power._f(p.type, 'pack');
      if (!(max > 0) || !dss.build.isWorking(R2.base.power._addr(p))) {
        continue;
      }
      for (let i = 0; i < max; i += 1) {
        const have = batteries.reduce((n, b) => n + (b.obj.power || 0), 0) + R2.base.power._buffersOf(grid);
        if (have < R2.base.power.packCost) {
          break;
        }
        const box = R2.base.power._coreBox(block);
        if (!box || dss.item.space(box, energy) < 1) {
          break;
        }
        let paid = R2.base.power._drainGridBuffers(grid, R2.base.power.packCost);
        if (paid < R2.base.power.packCost) {
          paid += R2.base.power._drainBatteries(batteries, R2.base.power.packCost - paid);
        }
        if (paid < R2.base.power.packCost) {
          // 理论上前面的 have 检查保证够；万一不够就把已扣的退回
          R2.base.power._chargeBatteries(batteries, paid);
          break;
        }
        const rest = dss.item.add(box, energy, 1);
        if (rest > 0) {
          // 理论上前面的 space 检查保证放得下；万一放不下就把电退回（先建筑自带储电、再电池）
          const back = R2.base.power._chargeGridBuffers(grid, R2.base.power.packCost);
          if (back < R2.base.power.packCost) {
            R2.base.power._chargeBatteries(batteries, R2.base.power.packCost - back);
          }
          break;
        }
        packed += 1;
      }
    }
    return { unpacked, packed };
  };

  /**
   * 某区块当前电力快照（不结算、不写存档）。
   * @param {string} block
   * @returns {any}
   */
  R2.base.power.blockStatus = function (block) {
    const info = R2.base.power.gridsOf(block);
    let gen = 0;
    let demand = 0;
    let stored = 0;
    let batteryCap = 0;
    let buffers = 0;
    const grids = [];
    for (const g of info.grids) {
      const gg = R2.base.power._genOf(g);
      const dd = R2.base.power._demandOf(g);
      const bb = R2.base.power._batteryOf(g);
      const buf = R2.base.power._buffersOf(g);
      const consumers = g.buildings.filter((e) => R2.base.power._isConsumer(e)).length;
      const failed = g.buildings.some((e) => e.obj && e.obj.stop && e.obj.stop.power === true);
      gen += gg;
      demand += dd;
      stored += bb.stored;
      batteryCap += bb.cap;
      buffers += buf;
      grids.push({ id: g.id, nodes: g.nodes.length, consumers, gen: gg, demand: dd, stored: bb.stored, batteryCap: bb.cap, buffers: buf, failed });
    }
    let unpoweredGen = 0;
    for (const e of info.unpowered) {
      unpoweredGen += R2.base.power._f(e.type, 'powerGen') || 0;
    }
    return {
      block,
      powered: info.powered,
      grids,
      gen,
      demand,
      stored,
      batteryCap,
      buffers,
      unpowered: info.unpowered.length,
      unpoweredGen,
      last: R2.base.power.last(block),
    };
  };

  /**
   * 电力状态：给 block → 该区块快照；不给 → 所有有建筑区块的快照 + 合计 + 上次月度快照。
   * @param {string} [block]
   * @returns {any}
   */
  R2.base.power.status = function (block) {
    if (block !== undefined && block !== null) {
      return R2.base.power.blockStatus(R2.base._block(block));
    }
    const blocks = [];
    const totals = { gen: 0, demand: 0, stored: 0, batteryCap: 0, buffers: 0 };
    for (const id of dss.place.list({ kind: 'block' })) {
      const hasAny = dss.build.list({ block: id }).length > 0;
      if (!hasAny) {
        continue;
      }
      const s = R2.base.power.blockStatus(id);
      blocks.push(s);
      totals.gen += s.gen;
      totals.demand += s.demand;
      totals.stored += s.stored;
      totals.batteryCap += s.batteryCap;
      totals.buffers += s.buffers;
    }
    return { blocks, totals, last: R2.base.state.power.last };
  };

  /**
   * 某区块上次月度结算快照（没有为 null）。
   * @param {string} [block]
   * @returns {any | null}
   */
  R2.base.power.last = function (block) {
    const b = R2.base._block(block);
    return R2.base.state.power.last[b] || null;
  };

  /**
   * 结算一个区块的全部电网（month 事件调用；可单独调用）。会写 stop.power、扣/充电池与自带储电、执行打包解包、写 state.power.last。
   * @param {string} block
   * @param {{ day?: number, year?: number, month?: number }} [e]
   * @returns {any}
   */
  R2.base.power.settleBlock = function (block, e) {
    const info = R2.base.power.gridsOf(block);
    const result = {
      block,
      powered: info.powered,
      day: e && Number.isInteger(e.day) ? e.day : dss.time.day,
      year: e && Number.isInteger(e.year) ? e.year : 0,
      month: e && Number.isInteger(e.month) ? e.month : 0,
      gen: 0,
      demand: 0,
      failed: false,
      stored: 0,
      batteryCap: 0,
      buffers: 0,
      unpowered: 0,
      unpacked: 0,
      packed: 0,
      lasers: [],
    };
    for (const g of info.grids) {
      const gen = R2.base.power._genOf(g);
      const demand = R2.base.power._demandOf(g);
      const batteries = R2.base.power._batteries(g);
      const bb = R2.base.power._batteryOf(g);
      const buffers = R2.base.power._buffersOf(g);
      const supply = gen + buffers + bb.stored;
      let gridFailed = false;
      if (demand > supply) {
        gridFailed = true;
        for (const c of g.buildings) {
          if (R2.base.power._isConsumer(c)) {
            dss.build.setStop(R2.base.power._addr(c), 'power', true);
          }
        }
      } else {
        let remaining = demand;
        const genUsed = Math.min(gen, remaining);
        remaining -= genUsed;
        if (remaining > 0) {
          remaining -= R2.base.power._drainGridBuffers(g, remaining);
        }
        if (remaining > 0) {
          remaining -= R2.base.power._drainBatteries(batteries, remaining);
        }
        if (remaining > 0) {
          gridFailed = true;
        }
        if (!gridFailed) {
          for (const c of g.buildings) {
            if (R2.base.power._isConsumer(c) && c.obj.stop && c.obj.stop.power) {
              dss.build.setStop(R2.base.power._addr(c), 'power', false);
            }
          }
        }
        // 发电余量：先充电网内各建筑的自带储电（轮流充到 powerCap），充不完的再进电池
        const leftover = gen - genUsed;
        if (leftover > 0) {
          const rest = leftover - R2.base.power._chargeGridBuffers(g, leftover);
          if (rest > 0) {
            R2.base.power._chargeBatteries(batteries, rest);
          }
        }
      }
      if (gridFailed) {
        result.failed = true;
      } else {
        const conv = R2.base.power._convert(block, g, batteries);
        result.unpacked += conv.unpacked;
        result.packed += conv.packed;
      }
      const after = R2.base.power._batteryOf(g);
      result.gen += gen;
      result.demand += demand;
      result.stored += after.stored;
      result.batteryCap += after.cap;
      result.buffers += R2.base.power._buffersOf(g);
    }
    // 未接入任何电网的耗电建筑：无电可用
    for (const b of info.unpowered) {
      if (R2.base.power._isConsumer(b)) {
        dss.build.setStop(R2.base.power._addr(b), 'power', true);
      }
    }
    result.unpowered = info.unpowered.length;
    R2.base.state.power.last[block] = result;
    return result;
  };

  /**
   * 区块内已建成且在工作的电池（不要求接入电网；激光输电按区块取电池）。
   * @param {string} block
   * @returns {any[]}
   */
  R2.base.power._batteriesInBlock = function (block) {
    return R2.base.power._built(block).filter((e) => R2.base.power._f(e.type, 'battery') === true && dss.build.known(e.type) && dss.build.isWorking(R2.base.power._addr(e)));
  };

  /**
   * 同天体真空区块激光输电（月度结算末尾调用一次）：发射站从本块网内电池取电，充进同天体其它已开真空区块的电池。
   * @returns {Array<{ from: string, to: string, amount: number }>}
   */
  R2.base.power.laserPass = function () {
    const transfers = [];
    for (const e of dss.build.list()) {
      if (!dss.build.known(e.type)) {
        continue;
      }
      const rate = R2.base.power._f(e.type, 'laserRate');
      if (!(rate > 0)) {
        continue;
      }
      const here = R2.base.power._addr(e);
      if (!dss.build.isBuilt(here) || !dss.build.isWorking(here)) {
        continue;
      }
      if (!dss.place.tags(e.block).includes('vacuum')) {
        continue;
      }
      const def = dss.place.get(e.block);
      const body = def ? def.parent : null;
      if (!body) {
        continue;
      }
      const srcLast = R2.base.state.power.last[e.block];
      if (srcLast && srcLast.failed) {
        continue;
      }
      const srcBatteries = R2.base.power._batteriesInBlock(e.block);
      let available = Math.min(rate, srcBatteries.reduce((n, b) => n + (b.obj.power || 0), 0));
      if (available <= 0) {
        continue;
      }
      for (const targetBlock of dss.place.list({ kind: 'block' })) {
        if (available <= 0) {
          break;
        }
        if (targetBlock === e.block) {
          continue;
        }
        const tdef = dss.place.get(targetBlock);
        if (!tdef || tdef.parent !== body) {
          continue;
        }
        if (dss.place.state(targetBlock) !== 'open' || !dss.place.tags(targetBlock).includes('vacuum')) {
          continue;
        }
        const tb = R2.base.power._batteriesInBlock(targetBlock);
        const room = tb.reduce((n, b) => n + Math.max(0, R2.base.power._f(b.type, 'powerCap') - (b.obj.power || 0)), 0);
        if (room <= 0) {
          continue;
        }
        const send = Math.min(available, room);
        const got = R2.base.power._drainBatteries(srcBatteries, send);
        if (got <= 0) {
          break;
        }
        const charged = R2.base.power._chargeBatteries(tb, got);
        if (charged < got) {
          R2.base.power._chargeBatteries(srcBatteries, got - charged);
        }
        available -= charged;
        if (charged > 0) {
          transfers.push({ from: e.block, to: targetBlock, amount: charged });
        }
      }
    }
    return transfers;
  };

  /**
   * 月度电力总结算（month 钩子调用）：所有已开区块逐块结算，再做激光输电并写入各区块的 last.lasers。
   * @param {{ day?: number, year?: number, month?: number }} [e] month 事件 payload
   * @returns {{ day: number, year: number, month: number, blocks: Record<string, any>, lasers: Array<{ from: string, to: string, amount: number }> }}
   */
  R2.base.power.settle = function (e) {
    const payload = e && typeof e === 'object' ? e : {};
    const day = Number.isInteger(payload.day) ? payload.day : dss.time.day;
    const blocks = {};
    for (const block of dss.place.list({ kind: 'block' })) {
      if (dss.place.state(block) !== 'open') {
        continue;
      }
      blocks[block] = R2.base.power.settleBlock(block, { day, year: payload.year, month: payload.month });
    }
    const lasers = R2.base.power.laserPass();
    for (const t of lasers) {
      if (blocks[t.from]) {
        blocks[t.from].lasers.push(t);
      }
    }
    return { day, year: Number.isInteger(payload.year) ? payload.year : 0, month: Number.isInteger(payload.month) ? payload.month : 0, blocks, lasers };
  };

  // ===================== 全局可用电力池（给 tech 的研究耗电 / 其它全局开销） =====================

  /**
   * 所有已开区块里已建成且在工作的电池（按区块登记顺序、区块内按列表顺序）。
   * @returns {any[]}
   */
  R2.base.power._allBatteries = function () {
    const out = [];
    for (const block of dss.place.list({ kind: 'block' })) {
      if (dss.place.state(block) !== 'open') {
        continue;
      }
      const info = R2.base.power.gridsOf(block);
      for (const g of info.grids) {
        for (const b of R2.base.power._batteries(g)) {
          out.push(b);
        }
      }
    }
    return out;
  };

  /**
   * 全局可用储电：所有已开区块内已建成建筑的自带储电缓冲（非电池、powerCap>0）与电池（battery=true）。
   * 不要求建筑在电网内或正在工作：储存在建筑里的电就是可用的电。
   * @returns {{ buffers: any[], batteries: any[] }}
   */
  R2.base.power._energyStores = function () {
    const buffers = [];
    const batteries = [];
    for (const block of dss.place.list({ kind: 'block' })) {
      if (dss.place.state(block) !== 'open') {
        continue;
      }
      for (const e of R2.base.power._built(block)) {
        if (!dss.build.known(e.type)) {
          continue;
        }
        if (R2.base.power._f(e.type, 'battery') === true) {
          batteries.push(e);
        } else if (R2.base.power._f(e.type, 'powerCap') > 0) {
          buffers.push(e);
        }
      }
    }
    return { buffers, batteries };
  };

  /**
   * 全局可用储电总量（建筑自带储电 + 电池）。
   * @returns {number}
   */
  R2.base.power.stored = function () {
    const s = R2.base.power._energyStores();
    let n = 0;
    for (const e of s.buffers) {
      n += e.obj.power || 0;
    }
    for (const e of s.batteries) {
      n += e.obj.power || 0;
    }
    return n;
  };

  /**
   * 全局可用储电容量（建筑自带储电容量 + 电池容量）。
   * @returns {number}
   */
  R2.base.power.capacity = function () {
    const s = R2.base.power._energyStores();
    let n = 0;
    for (const e of s.buffers) {
      n += R2.base.power._f(e.type, 'powerCap');
    }
    for (const e of s.batteries) {
      n += R2.base.power._f(e.type, 'powerCap');
    }
    return n;
  };

  /**
   * 全局可用储电的构成。
   * @returns {{ buffers: number, batteries: number, total: number }}
   */
  R2.base.power.pool = function () {
    const s = R2.base.power._energyStores();
    let buffers = 0;
    let batteries = 0;
    for (const e of s.buffers) {
      buffers += e.obj.power || 0;
    }
    for (const e of s.batteries) {
      batteries += e.obj.power || 0;
    }
    return { buffers, batteries, total: buffers + batteries };
  };

  /**
   * 从全局池取电：先建筑自带储电、再电池；返回实取量。
   * @param {number} amount
   * @returns {number}
   */
  R2.base.power._spendPool = function (amount) {
    const s = R2.base.power._energyStores();
    let left = amount;
    for (const e of s.buffers) {
      if (left <= 0) {
        break;
      }
      const got = dss.build.drain(R2.base.power._addr(e), Math.min(left, e.obj.power || 0));
      left -= got;
    }
    for (const e of s.batteries) {
      if (left <= 0) {
        break;
      }
      const got = dss.build.drain(R2.base.power._addr(e), Math.min(left, e.obj.power || 0));
      left -= got;
    }
    return amount - left;
  };

  /**
   * 往全局池充电：先建筑自带储电（各建筑轮流充到各自 powerCap）、再电池；返回实充量。
   * @param {number} amount
   * @returns {number}
   */
  R2.base.power._refillPool = function (amount) {
    const s = R2.base.power._energyStores();
    const buffers = s.buffers;
    let left = amount;
    let guard = 0;
    while (left > 0 && buffers.length > 0 && guard < 100000) {
      guard += 1;
      let moved = false;
      for (const e of buffers) {
        if (left <= 0) {
          break;
        }
        const room = R2.base.power._f(e.type, 'powerCap') - (e.obj.power || 0);
        if (room <= 0) {
          continue;
        }
        const share = Math.min(room, Math.max(1, Math.ceil(left / buffers.length)));
        const got = dss.build.charge(R2.base.power._addr(e), share);
        if (got > 0) {
          left -= got;
          moved = true;
        }
      }
      if (!moved) {
        break;
      }
    }
    if (left > 0) {
      left -= R2.base.power._chargeBatteries(s.batteries, left);
    }
    return amount - left;
  };

  /**
   * 全局可用电力池检查：给 amount → 是否够；不给 → 当前总量（建筑自带储电 + 电池）。
   * @param {number} [amount] 非负有限数
   * @returns {boolean | number}
   */
  R2.base.power.powerAvailable = function (amount) {
    if (amount === undefined) {
      return R2.base.power.stored();
    }
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
      throw new RangeError('[R2.base] powerAvailable 的数量须为非负有限数：' + String(amount));
    }
    return R2.base.power.stored() >= amount;
  };

  /**
   * 从全局可用池扣电（全有或全无；先建筑自带储电、再电池）。够则扣并返回 true，不够返回 false 且不改任何储电。
   * @param {number} amount 非负整数
   * @returns {boolean}
   */
  R2.base.power.powerSpend = function (amount) {
    if (!Number.isInteger(amount) || amount < 0) {
      throw new RangeError('[R2.base] powerSpend 的数量须为非负整数：' + String(amount));
    }
    if (amount === 0) {
      return true;
    }
    if (R2.base.power.stored() < amount) {
      return false;
    }
    const left = amount - R2.base.power._spendPool(amount);
    return left === 0;
  };

  /**
   * 把电回充进全局可用池（先建筑自带储电、再电池，各受 powerCap 限制）；返回实际回充量。
   * @param {number} amount 非负整数
   * @returns {number}
   */
  R2.base.power.powerRefund = function (amount) {
    if (!Number.isInteger(amount) || amount < 0) {
      throw new RangeError('[R2.base] powerRefund 的数量须为非负整数：' + String(amount));
    }
    if (amount === 0) {
      return 0;
    }
    return R2.base.power._refillPool(amount);
  };

  // ===================== 配方/作业的单次耗电（研究站每批 100..1600 电） =====================

  /**
   * 某建筑能否支付一笔单次耗电（自带储电 → 同一电网其它建筑自带储电 → 电网电池；不在电网内就只有自带储电）。
   * @param {any} b 建筑记录
   * @param {number} amount 非负整数
   * @returns {boolean}
   */
  R2.base.power.canPayEnergy = function (b, amount) {
    if (!(amount > 0)) {
      return true;
    }
    let total = b.obj && typeof b.obj.power === 'number' ? b.obj.power : 0;
    const hit = R2.base.power.gridOfAddr(b.block, b.x, b.y);
    if (hit) {
      for (const c of R2.base.power._gridBufferBuildings(hit.grid)) {
        if (c.block === b.block && c.x === b.x && c.y === b.y) {
          continue;
        }
        total += c.obj.power || 0;
      }
      for (const bat of R2.base.power._batteries(hit.grid)) {
        total += bat.obj.power || 0;
      }
    }
    return total >= amount;
  };

  /**
   * 支付一笔单次耗电：先扣建筑自带储电，再扣同一电网其它建筑自带储电，最后扣电网电池（全有或全无；成功返回 true）。
   * @param {any} b 建筑记录
   * @param {number} amount 非负整数
   * @returns {boolean}
   */
  R2.base.power.payEnergy = function (b, amount) {
    if (!(amount > 0)) {
      return true;
    }
    if (!R2.base.power.canPayEnergy(b, amount)) {
      return false;
    }
    let left = amount;
    if (b.obj && b.obj.power > 0) {
      left -= dss.build.drain(R2.base.power._addr(b), Math.min(left, b.obj.power));
    }
    if (left > 0) {
      const hit = R2.base.power.gridOfAddr(b.block, b.x, b.y);
      if (hit) {
        for (const c of R2.base.power._gridBufferBuildings(hit.grid)) {
          if (left <= 0) {
            break;
          }
          if (c.block === b.block && c.x === b.x && c.y === b.y) {
            continue;
          }
          left -= dss.build.drain(R2.base.power._addr(c), Math.min(left, c.obj.power || 0));
        }
        if (left > 0) {
          left -= R2.base.power._drainBatteries(R2.base.power._batteries(hit.grid), left);
        }
      }
    }
    return left === 0;
  };

  // ===================== 给 tech 的稳定顶层别名 / 适配器 =====================

  /**
   * 电力状态（顶层别名）：给 block → 该区块快照；不给 → 全部区块快照与合计。
   * @param {string} [block]
   * @returns {any}
   */
  R2.base.powerStatus = function (block) {
    return R2.base.power.status(block);
  };

  /**
   * 全局电力池可用量检查（顶层别名，同 R2.base.power.powerAvailable）。
   * @param {number} [amount]
   * @returns {boolean | number}
   */
  R2.base.powerAvailable = function (amount) {
    return R2.base.power.powerAvailable(amount);
  };

  /**
   * 从全局可用电力池扣电（顶层别名，同 R2.base.power.powerSpend）。
   * @param {number} amount
   * @returns {boolean}
   */
  R2.base.powerSpend = function (amount) {
    return R2.base.power.powerSpend(amount);
  };

  /**
   * 向全局可用电力池回充电（顶层别名，同 R2.base.power.powerRefund）。
   * @param {number} amount
   * @returns {number}
   */
  R2.base.powerRefund = function (amount) {
    return R2.base.power.powerRefund(amount);
  };

  /**
   * 某区块上次月度电力结算快照（顶层别名）。
   * @param {string} [block]
   * @returns {any | null}
   */
  R2.base.powerLast = function (block) {
    return R2.base.power.last(block);
  };

  /**
   * 若 R2.tech.setPowerAdapter 存在，注入 { available, spend, refund } 三个函数（tech 优先直接用 R2.base 同名 API，adapter 是兜底）。
   * @returns {boolean} 找到并注入返回 true
   */
  R2.base.installPowerAdapter = function () {
    try {
      if (typeof R2.tech !== 'undefined' && R2.tech && typeof R2.tech.setPowerAdapter === 'function') {
        R2.tech.setPowerAdapter({
          available: R2.base.powerAvailable,
          spend: R2.base.powerSpend,
          refund: R2.base.powerRefund,
        });
        return true;
      }
    } catch (err) {
      console.error('[R2.base] 注入电力适配器给 R2.tech 失败', err);
    }
    return false;
  };

  dss.on('boot', function () {
    R2.base.installPowerAdapter();
  });

  dss.on('month', function (e) {
    try {
      R2.base.power.settle(e);
    } catch (err) {
      console.error('[R2.base] 月度电力结算出错', err);
    }
  });

  R2.base.installPowerAdapter();
}
