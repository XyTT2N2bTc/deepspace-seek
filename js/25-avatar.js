// @ts-check
// [模块职责] 块 C 化身，加载序号 5：DS 娘的化身（唯一一台，来自地球科技，目前无法造第二台）在区块里的位置与暂存电量，瞬移，以及 avatar 存档提供者。
// [公开接口]
//   dss.avatar.state（运行期状态 { block, x, y, carry }，即存档 global.avatar 的值）
//   dss.avatar.get()、dss.avatar.teleport(block, x, y)
//   dss.avatar.save()、dss.avatar.load(data)（存档提供者 avatar 的两个函数）
//   事件：avatarmove { block, x, y, teleport }（本文件发出）
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改行为：重赋值或包裹 dss.avatar.<函数>，例如给瞬移加条件就包裹 dss.avatar.teleport（内部互调已全部经 dss 查找，覆盖即生效）；
//   - 加状态：往 dss.avatar.state 上加新键，并包裹 dss.avatar.save 与 dss.avatar.load 把它带进存档（load 收到 undefined 时须重置为缺省）；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
// [本棒未写的档] 未写 P1：dss.avatar.move（走动）、dss.avatar.repair（亲手维修）；未写 P2：dss.avatar.absorb/discharge（载能放电）、blockremove 瞬移钩子。不留占位。
// 载入期只做定义与登记，不碰 document、window、localStorage、requestAnimationFrame（final/interfaces.md §1 第 5 条）。
// 运行期依赖：dss.place.state、dss.grid.hasFloor（块 C）。

globalThis.dss = globalThis.dss || {};
dss.avatar = dss.avatar || {};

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
