// @ts-check
// [模块职责] 块 B 算力，加载序号 9：算力容量与基础消耗的汇总、两根算力条（本月已花 spent、下月已预支 planned）、当场花与预支下月、月结、compute 存档提供者。
// [公开接口]
//   状态：dss.compute.state { spent, planned }（即存档值，由 dss.compute.loadState 写出初值；读一律用 dss.compute.spent()、dss.compute.planned()）
//   汇总：dss.compute.sum(key)、dss.compute.capacity()、dss.compute.base()、dss.compute.available()（下月可用＝容量减基础消耗，不为负）
//   本月：dss.compute.tokens()、dss.compute.overdraft()、dss.compute.spend(n, reason)、dss.compute.spent()
//   下月：dss.compute.plan(n, reason)、dss.compute.planned()
//   校验：dss.compute.checkCost(fn, n, reason)（spend 与 plan 共用的参数校验）
//   月结：dss.compute.settle(e)（本文件挂在 month 事件上）
//   存档：dss.compute.saveState()、dss.compute.loadState(data)（读档校验，不合用的值按 0 并告警一次，不抛）、dss.compute.loadBar(d, key)，登记为存档提供者 'compute'
//   事件（本文件发出）：computespend { n, reason, tokens, overdraft }、computeplan { n, reason, planned, available }、overdraft { amount, day }；订阅 month
//   cfg 键：无
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改数值：算力数值都写在建筑定义上（compute＝提供的容量，load＝基础消耗），在后加载的新文件里写一行 dss.build.set(建筑 id, 'compute', 新值);，本文件没有可调的数；
//   - 改行为：重赋值或包裹 dss.compute.<函数>，例 dss.compute.capacity = (old => function () { return old.call(this) + 加成; })(dss.compute.capacity);（内部互调已全部经 dss.compute 查找，覆盖即生效）；
//   - 透支的后果本棒不做：在自己的文件里 dss.on('overdraft', 处理函数) 接；月结顺序＝脚本加载顺序（本文件 50，先于 60 的按月任务）；
//   - 读建筑字段只经 dss.build.field(type, 键)，不得读建筑的整份定义（js 写法门禁会判红）；
//   - 一个语义只有一个入口（tests/50-compute.test.js 的邻接表逐条检查）：读建筑在 sum、容量减基础消耗在 available、读两根条在 spent 与 planned、
//     参数校验在 checkCost、零状态在 loadState；要加新路径先改那张表；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
// 算力单位即 token，全整数（百万量级），本文件只做整数加减比较，不做乘除。
// 运行期依赖 dss.build.list、dss.build.isWorking、dss.build.field（js/40-build.js）；载入期只用 dss.on 与 dss.save.register，不碰 DOM。

globalThis.dss = globalThis.dss || {};
dss.compute = dss.compute || {};

/**
 * 读档时取一根算力条的值：没写按 0（不告警）；写了但不是非负有限数（负数、NaN、字符串等）按 0，
 * 并经 dss.warnOnce('compute:load:' + key, …) 告警一次。
 * @param {Record<string, any>} d 存档里的 compute 对象
 * @param {string} key 'spent' 或 'planned'
 * @returns {number}
 */
dss.compute.loadBar = function (d, key) {
  const v = d[key];
  if (v === undefined) {
    return 0;
  }
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
    return v;
  }
  dss.warnOnce('compute:load:' + key, '[dss.compute] 存档 compute.' + key + ' 不是非负有限数，按 0 读：', v);
  return 0;
};

/**
 * compute 存档提供者的 load，也是两根算力条的唯一初值来源（本文件载入期以 undefined 调一次）：
 * 整个换掉 dss.compute.state { spent, planned }（本月已花、下月已预支，即存档值）。不抛、不发事件。
 * @param {{ spent?: number, planned?: number } | undefined} data undefined（新开局或存档里没有 compute）两者归 0；缺哪个键哪个按 0；
 *   不是对象（null、数、字符串）按新开局读并经 dss.warnOnce('compute:load', …) 告警一次；各键的值经 dss.compute.loadBar 校验
 * @returns {void}
 */
dss.compute.loadState = function (data) {
  let d = data;
  if (d === undefined) {
    d = {};
  } else if (d === null || typeof d !== 'object') {
    dss.warnOnce('compute:load', '[dss.compute] 存档里的 compute 不是对象，按新开局读：', data);
    d = {};
  }
  dss.compute.state = {
    spent: dss.compute.loadBar(d, 'spent'),
    planned: dss.compute.loadBar(d, 'planned'),
  };
};

dss.compute.loadState(undefined);

/**
 * compute 存档提供者的 save：取两根算力条。
 * @returns {{ spent: number, planned: number }}
 */
dss.compute.saveState = function () {
  return {
    spent: dss.compute.spent(),
    planned: dss.compute.planned(),
  };
};

/**
 * 本月已花的量。
 * @returns {number}
 */
dss.compute.spent = function () {
  return dss.compute.state.spent;
};

/**
 * 下月已预支的量（界面第二根算力条据此与 available() 画）。
 * @returns {number}
 */
dss.compute.planned = function () {
  return dss.compute.state.planned;
};

/**
 * 对在工作的建筑求某个定义字段之和：遍历 dss.build.list()，dss.build.isWorking 为假的（工地、停工、类型未登记）先跳过，
 * 其余累加 dss.build.field(type, key)（没写按 0）。
 * @param {string} key 建筑定义字段名，如 'compute'、'load'
 * @returns {number}
 */
dss.compute.sum = function (key) {
  let total = 0;
  for (const it of dss.build.list()) {
    if (dss.build.isWorking({ block: it.block, x: it.x, y: it.y })) {
      total += dss.build.field(it.type, key);
    }
  }
  return total;
};

/**
 * 当前算力容量：在工作的建筑的 compute 字段之和。不存档。
 * @returns {number}
 */
dss.compute.capacity = function () {
  return dss.compute.sum('compute');
};

/**
 * 当前基础消耗：在工作的建筑的 load 字段之和。不存档。
 * @returns {number}
 */
dss.compute.base = function () {
  return dss.compute.sum('load');
};

/**
 * 每月可自由支配的算力：max(0, capacity() - base())。预支下月时即「下月可用」（按调用当时汇总）。
 * @returns {number}
 */
dss.compute.available = function () {
  return Math.max(0, dss.compute.capacity() - dss.compute.base());
};

/**
 * 本月剩余 token：max(0, available() - spent())，即 max(0, capacity() - base() - spent)（spent 不为负）。只看本月已花，不扣下月已预支。
 * @returns {number}
 */
dss.compute.tokens = function () {
  return Math.max(0, dss.compute.available() - dss.compute.spent());
};

/**
 * 本月透支量：max(0, spent() - available())，即 max(0, spent - max(0, capacity() - base()))。
 * @returns {number}
 */
dss.compute.overdraft = function () {
  return Math.max(0, dss.compute.spent() - dss.compute.available());
};

/**
 * spend 与 plan 共用的参数校验（调用方编程错误，消息以 '[dss.compute] ' + fn 开头）。
 * @param {string} fn 调用它的函数名，'spend' 或 'plan'，只用于报错消息
 * @param {any} n 数量：须为正有限数，否则 throw RangeError
 * @param {any} reason 用途标识：须为字符串，否则 throw TypeError
 * @returns {void}
 */
dss.compute.checkCost = function (fn, n, reason) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) {
    throw new RangeError('[dss.compute] ' + fn + ' 的数量须为正有限数：' + String(n));
  }
  if (typeof reason !== 'string') {
    throw new TypeError('[dss.compute] ' + fn + ' 的用途须为字符串：' + String(reason));
  }
};

/**
 * 当场花 n 点算力（本月已花）。允许挪用基础消耗：spent + n <= capacity() 时扣并返回 true；否则不扣返回 false（玩法拒绝，不抛不打日志）。
 * 调用方：建造、维护、升级含修舱段。点击机器开工调 plan。
 * 成功时发 computespend { n, reason, tokens, overdraft }（扣完之后的剩余与透支）。
 * @param {number} n 正有限数，否则 throw RangeError
 * @param {string} reason 用途标识，如 'drone'、'build'；非字符串 throw TypeError
 * @returns {boolean}
 */
dss.compute.spend = function (n, reason) {
  dss.compute.checkCost('spend', n, reason);
  if (!(dss.compute.spent() + n <= dss.compute.capacity())) {
    return false;
  }
  dss.compute.state.spent += n;
  dss.emit('computespend', { n, reason, tokens: dss.compute.tokens(), overdraft: dss.compute.overdraft() });
  return true;
};

/**
 * 预支下月算力（点击机器开工用）。下月可用＝available()（按调用当时汇总）。
 * planned + n <= 下月可用 时记下并返回 true；否则不改返回 false（玩法拒绝，不抛不打日志）。不碰 spent，不挪用基础消耗。
 * 成功时发 computeplan { n, reason, planned, available }（planned 为记下之后的量）。
 * @param {number} n 正有限数，否则 throw RangeError
 * @param {string} reason 用途标识，如 'job'；非字符串 throw TypeError
 * @returns {boolean}
 */
dss.compute.plan = function (n, reason) {
  dss.compute.checkCost('plan', n, reason);
  const available = dss.compute.available();
  if (!(dss.compute.planned() + n <= available)) {
    return false;
  }
  dss.compute.state.planned += n;
  dss.emit('computeplan', { n, reason, planned: dss.compute.planned(), available });
  return true;
};

/**
 * 月结（month 事件时调）：刚结束的月有透支就先发 overdraft { amount, day }；再把预支转为本月已花、预支归 0。
 * 转过来的预支超出新月可用（例如计算阵列停工）时照转，算作新月透支，不退预支。
 * @param {{ day: number }} e month 事件的 payload，day 原样写进 overdraft 事件
 * @returns {void}
 */
dss.compute.settle = function (e) {
  const amount = dss.compute.overdraft();
  if (amount > 0) {
    dss.emit('overdraft', { amount, day: e.day });
  }
  dss.compute.state.spent = dss.compute.planned();
  dss.compute.state.planned = 0;
};

dss.on('month', function (e) {
  dss.compute.settle(e);
});

dss.save.register('compute', { save: function () { return dss.compute.saveState(); }, load: function (data) { dss.compute.loadState(data); } });
