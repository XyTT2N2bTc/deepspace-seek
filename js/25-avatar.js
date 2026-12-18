// @ts-check
// [模块职责] 块 C 化身，加载序号 5：DS 娘的化身（唯一一台，来自地球科技，目前无法造第二台）在区块里的位置与暂存电量，瞬移，以及 avatar 存档提供者。
// [公开接口]
//   dss.avatar.state（运行期状态 { block, x, y, carry }，即存档 global.avatar 的值）
//   dss.avatar.get()、dss.avatar.teleport(block, x, y)、dss.avatar.move(dx, dy)、dss.avatar.repair(addr)
//   dss.avatar.absorb(addr)、dss.avatar.discharge(addr)、dss.avatar.onBlockRemove(payload)（blockremove 事件的处理，载入期已挂）
//   dss.avatar.save()、dss.avatar.load(data)（存档提供者 avatar 的两个函数）
//   单一入口（同一语义只走这里，tests/20-place.test.js 的邻接表门禁逐条核对）：
//     dss.avatar.blank()（缺省状态）、dss.avatar.isIn(block)（化身是否在某区块）、dss.avatar.arrive(block, x, y, teleport)（落位并发 avatarmove）
//   cfg 键：avatarCollide（走动时建筑是否挡路，缺省 false，未裁）
//   事件：avatarmove { block, x, y, teleport }、avatarrepair { block, x, y }、avatarcharge { action, block, x, y, amount }（本文件发出）；blockremove（本文件处理）
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改行为：重赋值或包裹 dss.avatar.<函数>，例如给瞬移加条件就包裹 dss.avatar.teleport（内部互调已全部经 dss 查找，覆盖即生效）；
//   - 加状态：往 dss.avatar.state 上加新键，并包裹 dss.avatar.save 与 dss.avatar.load 把它带进存档（load 收到 undefined 时须重置为缺省）；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
// [本棒未写的档] 无（P0/P1/P2 全完成）。
// 载入期只做定义与登记，不碰 document、window、localStorage、requestAnimationFrame（final/interfaces.md §1 第 5 条）。
// 运行期依赖：dss.place.state/get、dss.grid.hasFloor/passable（块 C）；dss.build.get/isBuilt/field/maintain/container/charge、dss.item.remove、dss.wormhole.coreOf（块 D）；cfg 键 energyItem、unpackYield 的缺省由 js/30-item.js 给。

globalThis.dss = globalThis.dss || {};
dss.avatar = dss.avatar || {};

// —— 全局规则键（每键一行）——
// 走动时建筑是否挡路〔未裁〕：false＝化身可以走到有建筑的格子上。
dss.cfg.avatarCollide = false;

/**
 * 化身的缺省状态（唯一入口）：还没放进世界、不带电。载入期的初值与存档提供者 load 的缺省共用；每次返回新对象。
 * @returns {{ block: string|null, x: number, y: number, carry: number }}
 */
dss.avatar.blank = function () {
  return { block: null, x: 0, y: 0, carry: 0 };
};

/** @type {{ block: string|null, x: number, y: number, carry: number }} 运行期状态：所在区块（null＝还没放进世界）、格坐标、暂存电量（整数，单位「电」） */
dss.avatar.state = dss.avatar.blank();

/**
 * 化身是否在某个区块里（唯一入口）。载能、放电、亲手维修的「同区块」与随拆区块瞬移共用；还没放进世界时恒为 false。
 * @param {string} block 区块 id
 * @returns {boolean}
 */
dss.avatar.isIn = function (block) {
  const s = dss.avatar.state;
  return s.block !== null && s.block === block;
};

/**
 * 把化身落到某格并发 avatarmove { block, x, y, teleport }（改位置的唯一入口）。不做任何检查：能不能去由 teleport、move 等调用方判；carry 不变。
 * @param {string} block 区块 id
 * @param {number} x
 * @param {number} y
 * @param {boolean} teleport 事件里的 teleport：true＝瞬移，false＝走过去
 * @returns {void}
 */
dss.avatar.arrive = function (block, x, y, teleport) {
  const s = dss.avatar.state;
  s.block = block;
  s.x = x;
  s.y = y;
  dss.emit('avatarmove', { block, x, y, teleport });
};

/**
 * [P0] 化身当前状态的拷贝（改返回值不影响运行期）。
 * @returns {{ block: string|null, x: number, y: number, carry: number }} carry 为暂存电量（整数）
 */
dss.avatar.get = function () {
  const s = dss.avatar.state;
  return { block: s.block, x: s.x, y: s.y, carry: s.carry };
};

/**
 * [P0] 瞬移到任一已开区块的任一有地板的界内格。
 * 成功发 avatarmove { block, x, y, teleport: true }。
 * @param {string} block 区块 id；未登记 throw Error
 * @param {number} x
 * @param {number} y
 * @returns {boolean} 区块不是 'open'、出界或该格没有地板返回 false、位置不变
 */
dss.avatar.teleport = function (block, x, y) {
  if (dss.place.state(block) !== 'open' || !dss.grid.hasFloor(block, x, y)) {
    return false;
  }
  dss.avatar.arrive(block, x, y, true);
  return true;
};

/**
 * [P1] 走一格（上下左右）。成功发 avatarmove { block, x, y, teleport: false }。
 * @param {number} dx -1、0 或 1
 * @param {number} dy -1、0 或 1；dx、dy 须恰有一个非 0，否则 throw RangeError（不能斜走、不能原地）
 * @returns {boolean} 化身还没放进世界（block 为 null）、所在区块未登记或不是区块（旧存档）、目标出界或没有地板返回 false；dss.cfg.avatarCollide 为真且目标格有建筑也返回 false
 */
dss.avatar.move = function (dx, dy) {
  const steps = [-1, 0, 1];
  if (!steps.includes(dx) || !steps.includes(dy) || (dx === 0) === (dy === 0)) {
    throw new RangeError('[dss.avatar] move 的 dx、dy 须取 -1/0/1 且恰有一个非 0');
  }
  const s = dss.avatar.state;
  // 所在区块取自存档：它的登记行被包掉（未登记）或不再是区块时，和没放进世界一样走不动，不抛（final/interfaces.md §1 第 11 条）
  const here = s.block === null ? undefined : dss.place.get(s.block);
  if (!here || here.kind !== 'block') {
    return false;
  }
  const x = s.x + dx;
  const y = s.y + dy;
  if (!dss.grid.hasFloor(s.block, x, y)) {
    return false;
  }
  if (dss.cfg.avatarCollide && !dss.grid.passable(s.block, x, y)) {
    return false;
  }
  dss.avatar.arrive(s.block, x, y, false);
  return true;
};

/**
 * [P1] 亲手维修（维护死锁的兜底）：化身与建筑在同一区块即可（不要求相邻），免费、不占工程无人机、不花算力、当场修好。
 * 拒绝（依序）：化身不在 addr.block（'far'）、该格没有建筑或建筑类型未登记（'no_building'）、还是工地（'not_ready'）、这种建筑没有耐久（'no_wear'）。
 * 执行：dss.build.maintain(addr)（它发 buildmaintain）；它返回 true 后再发 avatarrepair { block, x, y }（左上角）。
 * @param {{ block: string, x: number, y: number }} addr 建筑的任一占格
 * @returns {{ ok: true } | { ok: false, reason: 'far'|'no_building'|'not_ready'|'no_wear' }}
 */
dss.avatar.repair = function (addr) {
  if (!dss.avatar.isIn(addr.block)) {
    return { ok: false, reason: 'far' };
  }
  const got = dss.build.get(addr);
  if (!got || got.def === null) {
    return { ok: false, reason: 'no_building' };
  }
  if (!dss.build.isBuilt(addr)) {
    return { ok: false, reason: 'not_ready' };
  }
  if (!(dss.build.field(got.type, 'hp') > 0) || !dss.build.maintain(addr)) {
    return { ok: false, reason: 'no_wear' };
  }
  dss.emit('avatarrepair', { block: got.block, x: got.x, y: got.y });
  return { ok: true };
};

/**
 * [P2] 载能：从同区块 addr 建筑的容器里取 1 个能量块（dss.cfg.energyItem），暂存电量 carry 置为 dss.cfg.unpackYield（视同解压；一次只暂存一块）。
 * 同区块即可，不要求相邻。成功发 avatarcharge { action: 'absorb', block, x, y, amount }（x、y 为建筑左上角）。
 * 拒绝（依序）：carry 大于 0（'full'）、化身不在 addr.block（'far'）、该格没有建筑或建筑没有容器（'no_container'）、容器里没有能量块（'no_energy'）。
 * @param {{ block: string, x: number, y: number }} addr 建筑的任一占格
 * @returns {{ ok: true } | { ok: false, reason: 'full'|'far'|'no_container'|'no_energy' }}
 */
dss.avatar.absorb = function (addr) {
  const s = dss.avatar.state;
  if (s.carry > 0) {
    return { ok: false, reason: 'full' };
  }
  if (!dss.avatar.isIn(addr.block)) {
    return { ok: false, reason: 'far' };
  }
  const got = dss.build.get(addr);
  const box = got ? dss.build.container(addr) : null;
  if (!got || !box) {
    return { ok: false, reason: 'no_container' };
  }
  if (!dss.item.remove(box, dss.cfg.energyItem, 1)) {
    return { ok: false, reason: 'no_energy' };
  }
  s.carry = dss.cfg.unpackYield;
  dss.emit('avatarcharge', { action: 'absorb', block: got.block, x: got.x, y: got.y, amount: s.carry });
  return { ok: true };
};

/**
 * [P2] 放电：把暂存电量 carry 放进同区块 addr 建筑的自带储电；实放量由 dss.build.charge 决定（对方装不下的留在 carry 里），carry 减去实放量。
 * 同区块即可，不要求相邻。成功发 avatarcharge { action: 'discharge', block, x, y, amount }（x、y 为建筑左上角）。
 * 拒绝（依序）：carry 为 0（'empty'）、化身不在 addr.block（'far'）、该格没有建筑（'no_building'）、对方一点都收不下（'no_room'）。
 * @param {{ block: string, x: number, y: number }} addr 建筑的任一占格
 * @returns {{ ok: true, amount: number } | { ok: false, reason: 'empty'|'far'|'no_building'|'no_room' }} amount 为实放量
 */
dss.avatar.discharge = function (addr) {
  const s = dss.avatar.state;
  if (!(s.carry > 0)) {
    return { ok: false, reason: 'empty' };
  }
  if (!dss.avatar.isIn(addr.block)) {
    return { ok: false, reason: 'far' };
  }
  const got = dss.build.get(addr);
  if (!got) {
    return { ok: false, reason: 'no_building' };
  }
  const amount = dss.build.charge(addr, s.carry);
  if (!(amount > 0)) {
    return { ok: false, reason: 'no_room' };
  }
  s.carry -= amount;
  dss.emit('avatarcharge', { action: 'discharge', block: got.block, x: got.x, y: got.y, amount });
  return { ok: true, amount };
};

/**
 * [P2] blockremove 事件的处理：化身所在的区块被整块拆掉时，瞬移到 payload.to 区块的虫洞核心左上角，carry 不变，发 avatarmove（teleport: true）。
 * 化身不在被拆的区块时什么都不做。目标区块没有核心（不该发生）时 console.error、位置不变。
 * @param {{ block: string, to: string }} payload blockremove 的 payload（D 的 dss.build.removeBlock 发出）
 * @returns {void}
 */
dss.avatar.onBlockRemove = function (payload) {
  if (!dss.avatar.isIn(payload.block)) {
    return;
  }
  const core = dss.wormhole.coreOf(payload.to);
  if (!core) {
    console.error('[dss.avatar] 所在区块被拆，但目标区块没有虫洞核心，化身留在原处：' + String(payload.to));
    return;
  }
  dss.avatar.arrive(core.block, core.x, core.y, true);
};

/**
 * [P0] 存档提供者 avatar 的 save：存入存档 global.avatar 的值。
 * @returns {{ block: string|null, x: number, y: number, carry: number }}
 */
dss.avatar.save = function () {
  return dss.avatar.get();
};

/**
 * [P0] 存档提供者 avatar 的 load：按存档恢复，不做瞬移的检查、不发事件。
 * @param {{ block?: string|null, x?: number, y?: number, carry?: number } | undefined} data undefined＝新开局，归 { block: null, x: 0, y: 0, carry: 0 }；缺的或类型不对的键按缺省
 * @returns {void}
 */
dss.avatar.load = function (data) {
  const d = data === null || typeof data !== 'object' ? {} : data;
  const s = dss.avatar.blank();
  dss.avatar.state = {
    block: typeof d.block === 'string' ? d.block : s.block,
    x: Number.isInteger(d.x) ? d.x : s.x,
    y: Number.isInteger(d.y) ? d.y : s.y,
    carry: Number.isInteger(d.carry) ? d.carry : s.carry,
  };
};

dss.save.register('avatar', { save: function () { return dss.avatar.save(); }, load: function (data) { dss.avatar.load(data); } });

// [P2] 所在区块被拆时跟着搬走；经 dss 查找，后人包裹 dss.avatar.onBlockRemove 即可改行为。
dss.on('blockremove', function (payload) {
  dss.avatar.onBlockRemove(payload);
});
