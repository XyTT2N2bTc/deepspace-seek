// @ts-check
// [模块职责] 块 C 化身，加载序号 5：DS 娘的化身（唯一一台，来自地球科技，目前无法造第二台）在区块里的位置与暂存电量，瞬移，以及 avatar 存档提供者。
// [公开接口]
//   dss.avatar.state（运行期状态 { block, x, y, carry }，即存档 global.avatar 的值）
//   dss.avatar.get()、dss.avatar.teleport(block, x, y)、dss.avatar.move(dx, dy)、dss.avatar.repair(addr)
//   dss.avatar.save()、dss.avatar.load(data)（存档提供者 avatar 的两个函数）
//   cfg 键：avatarCollide（走动时建筑是否挡路，缺省 false，未裁）
//   事件：avatarmove { block, x, y, teleport }、avatarrepair { block, x, y }（本文件发出）
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改行为：重赋值或包裹 dss.avatar.<函数>，例如给瞬移加条件就包裹 dss.avatar.teleport（内部互调已全部经 dss 查找，覆盖即生效）；
//   - 加状态：往 dss.avatar.state 上加新键，并包裹 dss.avatar.save 与 dss.avatar.load 把它带进存档（load 收到 undefined 时须重置为缺省）；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
// [本棒未写的档] 未写 P2：dss.avatar.absorb/discharge（载能放电）、blockremove 瞬移钩子。不留占位。
// 载入期只做定义与登记，不碰 document、window、localStorage、requestAnimationFrame（final/interfaces.md §1 第 5 条）。
// 运行期依赖：dss.place.state、dss.grid.hasFloor/passable（块 C）；dss.build.get/isBuilt/field/maintain（块 D，只在 repair 里）。

globalThis.dss = globalThis.dss || {};
dss.avatar = dss.avatar || {};

// —— 全局规则键（每键一行）——
// 走动时建筑是否挡路〔未裁〕：false＝化身可以走到有建筑的格子上。
dss.cfg.avatarCollide = false;

/** @type {{ block: string|null, x: number, y: number, carry: number }} 运行期状态：所在区块（null＝还没放进世界）、格坐标、暂存电量（整数，单位「电」） */
dss.avatar.state = { block: null, x: 0, y: 0, carry: 0 };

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
  const s = dss.avatar.state;
  s.block = block;
  s.x = x;
  s.y = y;
  dss.emit('avatarmove', { block, x, y, teleport: true });
  return true;
};

/**
 * [P1] 走一格（上下左右）。成功发 avatarmove { block, x, y, teleport: false }。
 * @param {number} dx -1、0 或 1
 * @param {number} dy -1、0 或 1；dx、dy 须恰有一个非 0，否则 throw RangeError（不能斜走、不能原地）
 * @returns {boolean} 化身还没放进世界（block 为 null）、目标出界或没有地板返回 false；dss.cfg.avatarCollide 为真且目标格有建筑也返回 false
 */
dss.avatar.move = function (dx, dy) {
  const steps = [-1, 0, 1];
  if (!steps.includes(dx) || !steps.includes(dy) || (dx === 0) === (dy === 0)) {
    throw new RangeError('[dss.avatar] move 的 dx、dy 须取 -1/0/1 且恰有一个非 0');
  }
  const s = dss.avatar.state;
  if (s.block === null) {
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
  s.x = x;
  s.y = y;
  dss.emit('avatarmove', { block: s.block, x, y, teleport: false });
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
  if (dss.avatar.state.block === null || dss.avatar.state.block !== addr.block) {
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
  dss.avatar.state = {
    block: typeof d.block === 'string' ? d.block : null,
    x: Number.isInteger(d.x) ? d.x : 0,
    y: Number.isInteger(d.y) ? d.y : 0,
    carry: Number.isInteger(d.carry) ? d.carry : 0,
  };
};

dss.save.register('avatar', { save: function () { return dss.avatar.save(); }, load: function (data) { dss.avatar.load(data); } });
