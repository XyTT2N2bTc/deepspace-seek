// @ts-check
// [模块职责] 块 E，加载序号 10：计划任务表（dss.task）、点击机器的作业（dss.job）、两种无人机的占用派生与维护升级（dss.drone）、机器配方（dss.recipe）。
//   无人机没有逐架状态：货运无人机与工程无人机都是存在本区块虫洞核心容器里的物品，占用由进行中的任务与作业派生，不从容器取出、不存档。
//   任务存在区块节点的 tasks 键上，作业存在建筑状态的 job 键上（final/interfaces.md §4），都随世界树存读档。
//   生产全靠点：点一下机器＝取货＋补货＋开工，没有自动续、没有每月生产、没有补货或退货任务。
// [公开接口]
//   dss.task.register/def/known/ids（任务种类登记）、dss.task.add/get/list/all/progress/cancel（任务表）
//   dss.task.settle(mode)（结算到期任务）、dss.task.checkKinds()（对未登记种类告警）、dss.task.cancelAnchored(block, x, y)（取消锚任务）、dss.task.moveAnchor(block, from, to)（改写锚格）
//   dss.job.operate(addr)（点一下机器）、dss.job.progress(addr)（作业读条）、dss.job.monthEnd(day)（月作业结束日）、dss.job.announce()（发本日结束作业的 jobdone）
//   dss.drone.workNeed/cargoNeed（一单要几架）、dss.drone.work/cargo（本区块 { total, used, free }）
//   dss.drone.maintain(addr)（派维护）、dss.drone.maintainDays(addr)（维护天数）、dss.drone.upgrade(addr, from)（升级、修舱段）
//   dss.drone.coreBox(block)（本区块核心容器）、dss.drone.anchorType(block, at)（任务锚建筑的类型）、dss.drone.demand(items)（抄清单去 undefined）
//   dss.drone.doneBuild/doneScan/doneMaintain/doneUpgrade（四种任务的到期处理）
//   dss.recipe.register/get/has/ids/set、dss.recipe.of(type)（按机器取配方；配方 ID 就是机器类型 ID）
//   任务种类：build、scan、maintain、upgrade；标签：off_grid
//   cfg 键：maintainTokensPerDay（维护每建造天花的算力）、maintainDaysPercent（维护天数占建造工期的百分比）
//   事件：发 taskstart、taskdone、taskblocked、taskcancel、jobcollect、jobstart、jobdone；处理 day、month、load、unbuild、buildmove
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改数值/定义：在后加载的新文件里写 dss.recipe.set('机器 ID', 'tokens', 8000); 这样一行改一个键，或同 ID 再 register 覆盖；调全局规则直接重新赋值 dss.cfg.<键> = 值;
//   - 加配方：新文件里一行 dss.recipe.register('机器类型 ID', { in: { ore: 4 }, out: { metal: 2 } }); 一台机器只认与它同 ID 的那一条；
//   - 加任务种类：新文件里一行 dss.task.register('你的种类', { done: (...a) => dss.你的模块.函数(...a) });
//   - 改行为：重赋值或包裹 dss.task.<函数>、dss.job.<函数>、dss.drone.<函数>、dss.recipe.<函数>（事件钩子与内部互调全部经 dss 查找，覆盖即生效）；
//     例：dss.drone.workNeed = (old => function (type) { return old.call(this, type) * 2; })(dss.drone.workNeed);
//     想做多配方：重赋值 dss.recipe.of；想做自动续：在新文件里挂 dss.on('jobdone', ...) 再调 dss.job.operate；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）；
//     配方或任务种类的登记行被注释掉后不会报错：机器只取货不开工、任务留着不结算，各告警一次。
// [本棒未写的档] 无（P0/P1/P2 全完成）。
//   R1 有意不做、也没有留占位的：电网约束结算（只登记了 off_grid 标签）、自动续与每月生产、补货与退货任务、逐架无人机状态。
// 载入期只做定义、登记与 dss.on 挂钩子；别块（place、build、item、wormhole、compute、time）一律在运行期才调用。

globalThis.dss = globalThis.dss || {};
dss.task = dss.task || {};
dss.drone = dss.drone || {};
dss.job = dss.job || {};
dss.recipe = dss.recipe || {};

// —— 全局规则键（每键一行；函数在运行期才读，后人在新文件里重新赋值即可调参）——
// 维护一次花的算力＝建筑定义的 buildDays × 本键〔暂定〕
dss.cfg.maintainTokensPerDay = 1000;
// 维护任务的天数＝建造工期的百分之几（整数百分比，向上取整，至少 1 天）
dss.cfg.maintainDaysPercent = 10;

// —— 任务种类登记（final/interfaces.md §11.1）——

/** 任务种类登记表本体；dss.task.register 等经它读写。 */
dss.task.table = dss.task.table || dss.registry('task', {
  settle: 'day',
  anchored: false,
  work: false,
  cargo: false,
});

/**
 * 登记任务种类（一行一条）。同 ID 再登记后者覆盖并告警。
 * @param {string} kind snake_case
 * @param {{ settle?: 'day'|'month', anchored?: boolean, work?: boolean, cargo?: boolean, done: (block: string, id: string, task: any) => boolean }} def
 *   settle：'day'（缺省）＝day 事件里结算到期日不晚于今天的；'month'＝只在 month 事件里结算。
 *   anchored：为真时锚建筑被单拆即取消。work：占工程无人机。cargo：占货运无人机。
 *   done：到期处理，返回 true＝完成并删任务；返回 false＝今天办不成，到期日改为明天再试。允许任意附加字段。
 *   done 不是函数或 settle 不是 'day'/'month' 时 throw TypeError。
 * @returns {any} 存入的定义
 */
dss.task.register = function (kind, def) {
  if (def !== null && typeof def === 'object') {
    if (typeof def.done !== 'function') {
      throw new TypeError('[dss.task] 任务种类须有 done 函数：' + String(kind));
    }
    if (def.settle !== undefined && def.settle !== 'day' && def.settle !== 'month') {
      throw new TypeError('[dss.task] settle 须为 day 或 month：' + String(kind));
    }
  }
  return dss.task.table.register(kind, def);
};

/**
 * 读任务种类定义。
 * @param {string} kind
 * @returns {any} 定义，未登记为 undefined
 */
dss.task.def = function (kind) {
  return dss.task.table.get(kind);
};

/**
 * 任务种类是否已登记。
 * @param {string} kind
 * @returns {boolean}
 */
dss.task.known = function (kind) {
  return dss.task.table.has(kind);
};

/**
 * 全部任务种类 ID。
 * @returns {string[]} 按首次登记顺序
 */
dss.task.ids = function () {
  return dss.task.table.ids();
};

// —— 任务表 ——

/**
 * 排一条任务：touch 区块，写进区块节点的 tasks，发 taskstart { block, task, kind, at, startDay, endDay }。不做玩法检查。
 * @param {string} block 区块 ID
 * @param {{ kind: string, at: [number, number], days: number, data?: object }} spec
 *   kind 未登记 throw Error；days 不是正整数 throw RangeError；at 不是两个整数的数组、data 给了却不是对象 throw TypeError。
 *   at 一律是锚建筑的左上角；data 须为纯 JSON（如 scan 任务的 { target }）。
 * @returns {string} 任务 ID，形如 'task_12'；开始日＝今天，到期日＝今天 + days
 */
dss.task.add = function (block, spec) {
  if (spec === null || typeof spec !== 'object') {
    throw new TypeError('[dss.task] add 的第二个参数须为对象');
  }
  const kind = spec.kind;
  if (!dss.task.known(kind)) {
    throw new Error('[dss.task] 任务种类未登记：' + String(kind));
  }
  if (!Number.isInteger(spec.days) || spec.days < 1) {
    throw new RangeError('[dss.task] days 须为正整数：' + String(spec.days));
  }
  const at = spec.at;
  if (!Array.isArray(at) || at.length !== 2 || !Number.isInteger(at[0]) || !Number.isInteger(at[1])) {
    throw new TypeError('[dss.task] at 须为两个整数的数组');
  }
  if (spec.data !== undefined && (spec.data === null || typeof spec.data !== 'object')) {
    throw new TypeError('[dss.task] data 须为对象');
  }
  const node = dss.place.touch(block);
  if (!node.tasks) {
    node.tasks = {};
  }
  const id = dss.uid('task');
  const startDay = dss.time.day;
  const endDay = startDay + spec.days;
  /** @type {any} */
  const task = {
    kind,
    startDay,
    endDay,
    at: [at[0], at[1]],
  };
  if (spec.data !== undefined) {
    task.data = JSON.parse(JSON.stringify(spec.data));
  }
  node.tasks[id] = task;
  dss.emit('taskstart', {
    block,
    task: id,
    kind,
    at: [at[0], at[1]],
    startDay,
    endDay,
  });
  return id;
};

/**
 * 读一条任务。不 touch。
 * @param {string} block
 * @param {string} id
 * @returns {any} 任务的浅拷贝加 id；不存在为 undefined
 */
dss.task.get = function (block, id) {
  const node = dss.place.node(block);
  if (!node || !node.tasks || !Object.prototype.hasOwnProperty.call(node.tasks, id)) {
    return undefined;
  }
  return {
    ...node.tasks[id],
    id,
  };
};

/**
 * 列出区块内的任务（按 id 生成顺序），含种类未登记的。区块没动过返回 []，不 touch。
 * @param {string} block
 * @param {{ kind?: string, at?: [number, number] }} [filter] 按种类、按锚格筛
 * @returns {any[]} 每条为任务的浅拷贝加 id
 */
dss.task.list = function (block, filter) {
  const node = dss.place.node(block);
  const tasks = node && node.tasks ? node.tasks : {};
  const f = filter || {};
  const out = [];
  for (const id of Object.keys(tasks)) {
    const t = tasks[id];
    if (f.kind !== undefined && t.kind !== f.kind) {
      continue;
    }
    if (f.at !== undefined && (t.at[0] !== f.at[0] || t.at[1] !== f.at[1])) {
      continue;
    }
    out.push({
      ...t,
      id,
    });
  }
  return out;
};

/**
 * 列出所有动过区块的任务（区块按地点登记顺序，区内按 id 生成顺序）。不 touch。
 * @param {{ kind?: string }} [filter]
 * @returns {any[]} 每条为任务的浅拷贝加 id 与 block
 */
dss.task.all = function (filter) {
  const f = filter || {};
  const out = [];
  for (const block of dss.place.list({ kind: 'block' })) {
    for (const t of dss.task.list(block, { kind: f.kind })) {
      out.push({
        ...t,
        block,
      });
    }
  }
  return out;
};

/**
 * 任务读条进度：(今天 - 开始日) ÷ (到期日 - 开始日)，夹在 0 到 1 之间。
 * @param {string} block
 * @param {string} id
 * @returns {number|null} 任务不存在为 null
 */
dss.task.progress = function (block, id) {
  const t = dss.task.get(block, id);
  if (!t) {
    return null;
  }
  return Math.min(1, Math.max(0, (dss.time.day - t.startDay) / (t.endDay - t.startDay)));
};

/**
 * 取消任务：删除并发 taskcancel { block, task, kind, reason }。
 * @param {string} block
 * @param {string} id
 * @param {string} reason 取消原因，如 'anchor'（锚建筑被拆）
 * @returns {boolean} 任务不存在返回 false
 */
dss.task.cancel = function (block, id, reason) {
  const t = dss.task.get(block, id);
  if (!t) {
    return false;
  }
  delete dss.place.node(block).tasks[id];
  dss.emit('taskcancel', {
    block,
    task: id,
    kind: t.kind,
    reason,
  });
  return true;
};

// —— 结算 ——

/**
 * 结算到期任务：收齐结算方式为 mode、到期日不晚于今天的任务，按到期日再按生成顺序逐条调它种类的 done。
 * done 返回真：删任务，发 taskdone { block, task, kind }；否则到期日改为明天，发 taskblocked { block, task, kind }。
 * 种类未登记的任务留着不结算，每个种类只告警一次。
 * @param {'day'|'month'} mode day 事件传 'day'，month 事件传 'month'
 * @returns {number} 本次完成并删掉的任务数
 */
dss.task.settle = function (mode) {
  const today = dss.time.day;
  const due = [];
  for (const t of dss.task.all()) {
    const kindDef = dss.task.def(t.kind);
    if (!kindDef) {
      dss.warnOnce('task:' + t.kind, '[dss.task] 任务种类未登记，留着不结算：' + t.kind);
      continue;
    }
    if (kindDef.settle === mode && t.endDay <= today) {
      due.push(t);
    }
  }
  // 稳定排序：到期日相同的保持收集顺序（区块登记顺序，区内 id 生成顺序）
  due.sort((a, b) => a.endDay - b.endDay);
  let finished = 0;
  for (const t of due) {
    const node = dss.place.node(t.block);
    const live = node && node.tasks ? node.tasks[t.id] : undefined;
    const kindDef = dss.task.def(t.kind);
    if (!live || !kindDef) {
      // 被前一条任务的到期处理取消了
      continue;
    }
    const hit = {
      block: t.block,
      task: t.id,
      kind: t.kind,
    };
    if (kindDef.done(t.block, t.id, live)) {
      delete node.tasks[t.id];
      finished += 1;
      dss.emit('taskdone', hit);
    } else {
      live.endDay = today + 1;
      dss.emit('taskblocked', hit);
    }
  }
  return finished;
};

/**
 * 对任务表里种类未登记（含登记行被注释掉）的任务各告警一次。读档后调用。
 * @returns {string[]} 任务表里出现的未登记种类（去重）
 */
dss.task.checkKinds = function () {
  const unknown = [];
  for (const t of dss.task.all()) {
    if (!dss.task.known(t.kind) && !unknown.includes(t.kind)) {
      unknown.push(t.kind);
      dss.warnOnce('task:' + t.kind, '[dss.task] 任务种类未登记，留着不结算：' + t.kind);
    }
  }
  return unknown;
};

/**
 * 取消以某座建筑为锚的任务：本区块里 at 等于 (x, y) 且种类的 anchored 为真的任务逐条 cancel（reason 'anchor'），占用的无人机随之空出。
 * @param {string} block
 * @param {number} x 被拆建筑左上角
 * @param {number} y
 * @returns {number} 取消的条数
 */
dss.task.cancelAnchored = function (block, x, y) {
  let n = 0;
  for (const t of dss.task.list(block, { at: [x, y] })) {
    const kindDef = dss.task.def(t.kind);
    if (kindDef && kindDef.anchored && dss.task.cancel(block, t.id, 'anchor')) {
      n += 1;
    }
  }
  return n;
};

/**
 * 建筑搬家后改写任务锚格：本区块里 at 等于 from 的任务改成 to（核心转移用）。到期日不重算，作业不动。
 * @param {string} block
 * @param {[number, number]} from 搬家前的左上角
 * @param {[number, number]} to 搬家后的左上角
 * @returns {number} 改写的条数
 */
dss.task.moveAnchor = function (block, from, to) {
  const node = dss.place.node(block);
  if (!node || !node.tasks) {
    return 0;
  }
  let n = 0;
  for (const id of Object.keys(node.tasks)) {
    const t = node.tasks[id];
    if (t.at[0] === from[0] && t.at[1] === from[1]) {
      t.at = [to[0], to[1]];
      n += 1;
    }
  }
  return n;
};

// —— 无人机占用（final/interfaces.md §11.4）——

/**
 * 本区块虫洞核心的容器（两种无人机都存在这里）。不 touch。
 * @param {string} block
 * @returns {any} 容器；区块没有核心为 null
 */
dss.drone.coreBox = function (block) {
  const core = dss.wormhole.coreOf(block);
  return core ? dss.build.container(core) : null;
};

/**
 * 任务锚格上建筑的类型。
 * @param {string} block
 * @param {[number, number]} at 任务的锚格
 * @returns {string|null} 锚格上没有建筑或类型未登记为 null（这样的任务不计无人机占用）
 */
dss.drone.anchorType = function (block, at) {
  const b = dss.build.get({
    block,
    x: at[0],
    y: at[1],
  });
  return b && dss.build.known(b.type) ? b.type : null;
};

/**
 * 工程无人机一单需要量：建筑格数 w × h；虫洞核心（core 为真）为 0，建核心不占无人机。
 * @param {string} type 建筑类型；未登记 throw Error
 * @returns {number} 非负整数
 */
dss.drone.workNeed = function (type) {
  if (!dss.build.known(type)) {
    throw new Error('[dss.drone] 建筑类型未登记：' + String(type));
  }
  if (dss.build.field(type, 'core')) {
    return 0;
  }
  return dss.build.field(type, 'w') * dss.build.field(type, 'h');
};

/**
 * 货运无人机一单需要量：max(1, ceil(件数 ÷ max(1, 建筑定义的 buildDays)))；虫洞核心为 0。
 * @param {string} type 建筑类型；未登记 throw Error
 * @param {Record<string, number>} items 物品清单；值为 undefined 的键不计；其余值须为非负整数，否则 throw RangeError
 * @returns {number} 非负整数；清单为空也至少 1 架（核心除外）
 */
dss.drone.cargoNeed = function (type, items) {
  if (!dss.build.known(type)) {
    throw new Error('[dss.drone] 建筑类型未登记：' + String(type));
  }
  if (items === null || typeof items !== 'object') {
    throw new TypeError('[dss.drone] cargoNeed 的清单须为对象');
  }
  if (dss.build.field(type, 'core')) {
    return 0;
  }
  let n = 0;
  for (const id of Object.keys(items)) {
    const v = items[id];
    if (v === undefined) {
      continue;
    }
    if (!Number.isInteger(v) || v < 0) {
      throw new RangeError('[dss.drone] 清单里的数量须为非负整数：' + id);
    }
    n += v;
  }
  return Math.max(1, Math.ceil(n / Math.max(1, dss.build.field(type, 'buildDays'))));
};

/**
 * 本区块工程无人机（派生，不存档，不 touch）。
 * total＝核心容器里 dss.cfg.workDroneItem 的个数；used＝本区块 work 为真的任务按锚建筑 workNeed 求和
 * （种类未登记、锚格没有建筑或建筑类型未登记的任务不计）；free＝max(0, total - used)，used 可以多于 total。
 * @param {string} block
 * @returns {{ total: number, used: number, free: number }}
 */
dss.drone.work = function (block) {
  const c = dss.drone.coreBox(block);
  const total = c ? dss.item.count(c, dss.cfg.workDroneItem) : 0;
  let used = 0;
  for (const t of dss.task.list(block)) {
    const kindDef = dss.task.def(t.kind);
    if (!kindDef || !kindDef.work) {
      continue;
    }
    const type = dss.drone.anchorType(block, t.at);
    if (type !== null) {
      used += dss.drone.workNeed(type);
    }
  }
  return {
    total,
    used,
    free: Math.max(0, total - used),
  };
};

/**
 * 本区块货运无人机（派生，不存档，不 touch）。
 * total＝核心容器里 dss.cfg.cargoDroneItem 的个数；
 * used＝本区块 cargo 为真的任务按锚建筑造价的 cargoNeed 求和 ＋ 进行中的作业（今天 < job.end）按 job.in 的 cargoNeed 求和
 * （种类未登记、锚格没有建筑或建筑类型未登记的不计）；free＝max(0, total - used)。
 * @param {string} block
 * @returns {{ total: number, used: number, free: number }}
 */
dss.drone.cargo = function (block) {
  const c = dss.drone.coreBox(block);
  const total = c ? dss.item.count(c, dss.cfg.cargoDroneItem) : 0;
  let used = 0;
  for (const t of dss.task.list(block)) {
    const kindDef = dss.task.def(t.kind);
    if (!kindDef || !kindDef.cargo) {
      continue;
    }
    const type = dss.drone.anchorType(block, t.at);
    if (type !== null) {
      used += dss.drone.cargoNeed(type, dss.build.field(type, 'cost'));
    }
  }
  for (const b of dss.build.list({ block })) {
    const job = b.obj.job;
    if (job && dss.time.day < job.end && dss.build.known(b.type)) {
      used += dss.drone.cargoNeed(b.type, job.in);
    }
  }
  return {
    total,
    used,
    free: Math.max(0, total - used),
  };
};

// —— 四种任务的到期处理（签名同任务种类定义的 done；登记行经 dss.drone 转调，重赋值即生效）——

/**
 * build 任务到期：把工地建成（dss.build.finish）。
 * @param {string} block
 * @param {string} id 任务 ID
 * @param {any} task 任务状态，at 为工地左上角
 * @returns {boolean} 恒为 true（任务完成）
 */
dss.drone.doneBuild = function (block, id, task) {
  dss.build.finish({
    block,
    x: task.at[0],
    y: task.at[1],
  });
  return true;
};

/**
 * scan 任务到期：揭示 task.data.target 指的区块（dss.place.reveal）。
 * @param {string} block
 * @param {string} id 任务 ID
 * @param {any} task 任务状态，data.target 为要揭示的区块 ID；没写 target 时什么都不揭示
 * @returns {boolean} 恒为 true（任务完成）
 */
dss.drone.doneScan = function (block, id, task) {
  if (task.data && typeof task.data.target === 'string') {
    dss.place.reveal(task.data.target);
  }
  return true;
};

/**
 * maintain 任务到期：把机器的耐久补满（dss.build.maintain）。
 * @param {string} block
 * @param {string} id 任务 ID
 * @param {any} task 任务状态，at 为被维护机器左上角
 * @returns {boolean} 恒为 true（任务完成）
 */
dss.drone.doneMaintain = function (block, id, task) {
  dss.build.maintain({
    block,
    x: task.at[0],
    y: task.at[1],
  });
  return true;
};

/**
 * upgrade 任务到期：升级建筑或修好舱段（dss.build.finishUpgrade）。
 * @param {string} block
 * @param {string} id 任务 ID
 * @param {any} task 任务状态，at 为被升级建筑左上角
 * @returns {boolean} 恒为 true（任务完成）
 */
dss.drone.doneUpgrade = function (block, id, task) {
  dss.build.finishUpgrade({
    block,
    x: task.at[0],
    y: task.at[1],
  });
  return true;
};

// —— 配方（final/interfaces.md §11.7）——

/** 配方登记表本体；dss.recipe.register 等经它读写。 */
dss.recipe.table = dss.recipe.table || dss.registry('recipe', {
  in: {},
  out: {},
  mode: 'month',
  days: 0,
  tokens: 0,
});

/**
 * 登记机器的生产配方（一行一条）。配方 ID 就是建筑类型 ID；同 ID 再登记后者覆盖并告警；登记时不检查建筑是否已登记。
 * @param {string} id 建筑类型 ID
 * @param {{ in?: Record<string, number>, out?: Record<string, number>, mode?: 'month'|'timer', days?: number, tokens?: number, name?: string }} def
 *   in：开工时从本区块核心扣的原料（缺省 {}）。out：一单的产出（缺省 {}；采矿机这类按格出产的写 {}）。
 *   mode：'month'（缺省）＝到下一个月第 1 天结束；'timer'＝过 days 天乘距离系数后结束。
 *   days：计时天数（缺省 0）。tokens：开工时预支下月的算力（缺省 0＝不预支）。
 *   in/out 不是对象、mode 不是 'month'/'timer'、days 或 tokens 不是数 throw TypeError；tokens 为负或不是整数 throw RangeError。
 * @returns {any} 存入的定义
 */
dss.recipe.register = function (id, def) {
  if (def !== null && typeof def === 'object') {
    for (const k of ['in', 'out']) {
      const v = def[k];
      if (v !== undefined && (v === null || typeof v !== 'object' || Array.isArray(v))) {
        throw new TypeError('[dss.recipe] ' + k + ' 须为对象：' + String(id));
      }
    }
    if (def.mode !== undefined && def.mode !== 'month' && def.mode !== 'timer') {
      throw new TypeError('[dss.recipe] mode 须为 month 或 timer：' + String(id));
    }
    if (def.days !== undefined && (typeof def.days !== 'number' || !Number.isFinite(def.days))) {
      throw new TypeError('[dss.recipe] days 须为数：' + String(id));
    }
    if (def.tokens !== undefined) {
      if (typeof def.tokens !== 'number' || Number.isNaN(def.tokens)) {
        throw new TypeError('[dss.recipe] tokens 须为数：' + String(id));
      }
      if (!Number.isInteger(def.tokens) || def.tokens < 0) {
        throw new RangeError('[dss.recipe] tokens 须为非负整数：' + String(id));
      }
    }
  }
  return dss.recipe.table.register(id, def);
};

/**
 * 读配方。
 * @param {string} id 建筑类型 ID
 * @returns {any} 配方定义，未登记为 undefined
 */
dss.recipe.get = function (id) {
  return dss.recipe.table.get(id);
};

/**
 * 配方是否已登记。
 * @param {string} id 建筑类型 ID
 * @returns {boolean}
 */
dss.recipe.has = function (id) {
  return dss.recipe.table.has(id);
};

/**
 * 全部配方 ID。
 * @returns {string[]} 按首次登记顺序
 */
dss.recipe.ids = function () {
  return dss.recipe.table.ids();
};

/**
 * 改已登记配方的一个键（只在载入期用），例：dss.recipe.set('metal_smelter', 'tokens', 8000);
 * @param {string} id 建筑类型 ID
 * @param {string} path 点路径，如 'tokens'、'in.ore'
 * @param {any} value
 * @returns {void}
 */
dss.recipe.set = function (id, path, value) {
  dss.recipe.table.set(id, path, value);
};

/**
 * 按机器取配方，O(1)。R1 一台机器一条配方（就是 get）；后人做多配方时重赋值本函数。
 * @param {string} type 建筑类型 ID
 * @returns {any} 配方定义，没有为 undefined
 */
dss.recipe.of = function (type) {
  return dss.recipe.get(type);
};

// —— 点击机器与作业（final/interfaces.md §11.3）——

/**
 * 月作业的结束日：下一个月第 1 天的 day 值（今天正好是月初也排到下个月初）。
 * @param {number} day 开工日
 * @returns {number} 大于 day 的整数
 */
dss.job.monthEnd = function (day) {
  const n = dss.cfg.daysPerMonth;
  return (Math.floor(day / n) + 1) * n;
};

/**
 * 点一下机器：先取货，后补货开工。都靠点，没有自动续；批量由调用方逐台调用，各台互不影响。
 * 两段各自全有或全无：取货时核心放不下就整单不取也不开工；取货成功后开工被拒，已取的货照样留在核心，返回里带 collected。
 * 核心＝本区块虫洞核心的容器；今天＝dss.time.day。检查顺序与拒绝原因 reason：
 *  1. 'no_building'：addr 上没有建筑或类型未登记；'not_ready'：还是工地。
 *  2. 'busy'：有作业且还没到结束日。
 *  3. 取货（有已结束的作业时）：'no_room'：核心放不下这一单的产出（附 overflow，作业原样留着）；
 *     放得下就整单放进核心、删掉作业、发 jobcollect { block, x, y, type, items }。
 *  4. 'no_recipe'：这种机器没有配方（刚取过货时告警一次，配方行可能被注释掉了）。
 *  5. 'not_working'：机器停工（如磨损）。
 *  5b. 'no_yield'：dss.build.yieldOut 给出 null（R1 内容不会出现：采矿机至少一格带矿脉，矿不耗尽；后人改地板或 yieldTag 时兜底）。
 *  6. 'missing_items'：核心里原料不够。
 *  7. 'no_drone'：空闲货运无人机不够（一单要 dss.drone.cargoNeed(类型, 原料) 架，无原料也要 1 架）。
 *  8. 'compute'：配方 tokens > 0 且预支下月算力被拒（最后才查；只取货不预支）。
 * 开工：从核心扣原料；结束日按配方 mode 算——'month' 为下一个月第 1 天，'timer' 为今天 + max(1, ceil(days × 距离系数))；
 * 把 { start, end, in, out } 写进建筑状态的 job（out 取 dss.build.yieldOut(地址, 配方 out)）；发 jobstart { block, x, y, type, start, end, in, out }。
 * @param {{ block: string, x: number, y: number }} addr 机器的任一占格
 * @returns {any} 成功 { ok: true, collected, end }；
 *   { ok: false, reason: 'no_building'|'not_ready'|'busy' }；
 *   { ok: false, reason: 'no_room', overflow, collected: {} }；
 *   { ok: false, reason: 'no_recipe'|'not_working'|'no_yield'|'missing_items'|'no_drone'|'compute', collected }
 */
dss.job.operate = function (addr) {
  const b = dss.build.get(addr);
  if (!b || !dss.build.known(b.type)) {
    return {
      ok: false,
      reason: 'no_building',
    };
  }
  const here = {
    block: b.block,
    x: b.x,
    y: b.y,
  };
  if (!dss.build.isBuilt(here)) {
    return {
      ok: false,
      reason: 'not_ready',
    };
  }
  const today = dss.time.day;
  const obj = b.obj;
  if (obj.job && today < obj.job.end) {
    return {
      ok: false,
      reason: 'busy',
    };
  }
  const c = dss.drone.coreBox(b.block);
  const hadJob = !!obj.job;
  let collected = {};
  if (hadJob) {
    const done = obj.job.out;
    const overflow = c ? dss.item.addMany(c, done, { dryRun: true }) : dss.drone.demand(done);
    if (!c || Object.keys(overflow).length > 0) {
      return {
        ok: false,
        reason: 'no_room',
        overflow,
        collected: {},
      };
    }
    dss.item.addMany(c, done);
    delete obj.job;
    collected = dss.drone.demand(done);
    dss.emit('jobcollect', {
      ...here,
      type: b.type,
      items: dss.drone.demand(done),
    });
  }
  const refuse = (reason) => ({
    ok: false,
    reason,
    collected,
  });
  const r = dss.recipe.of(b.type);
  if (!r) {
    if (hadJob) {
      dss.warnOnce('recipe:' + b.type, '[dss.recipe] 机器没有配方，只取货不开工：' + b.type);
    }
    return refuse('no_recipe');
  }
  if (!dss.build.isWorking(here)) {
    return refuse('not_working');
  }
  const out = dss.build.yieldOut(here, r.out);
  if (out === null) {
    return refuse('no_yield');
  }
  if (!c || !dss.item.has(c, r.in)) {
    return refuse('missing_items');
  }
  if (dss.drone.cargo(b.block).free < dss.drone.cargoNeed(b.type, r.in)) {
    return refuse('no_drone');
  }
  if (r.tokens > 0 && !dss.compute.plan(r.tokens, 'job')) {
    return refuse('compute');
  }
  dss.item.take(c, r.in);
  const end = r.mode === 'timer'
    ? today + Math.max(1, Math.ceil(r.days * dss.build.distanceFactor(b.block, b.x, b.y)))
    : dss.job.monthEnd(today);
  obj.job = {
    start: today,
    end,
    in: dss.drone.demand(r.in),
    out,
  };
  dss.emit('jobstart', {
    ...here,
    type: b.type,
    start: today,
    end,
    in: dss.drone.demand(r.in),
    out: dss.drone.demand(out),
  });
  return {
    ok: true,
    collected,
    end,
  };
};

/**
 * 作业读条进度：(今天 - 开工日) ÷ (结束日 - 开工日)，夹在 0 到 1 之间。不 touch。
 * @param {{ block: string, x: number, y: number }} addr 机器的任一占格
 * @returns {number|null} 没有建筑或没有作业为 null；1＝已结束、等点击收走
 */
dss.job.progress = function (addr) {
  const b = dss.build.get(addr);
  if (!b || !b.obj.job) {
    return null;
  }
  const job = b.obj.job;
  return Math.min(1, Math.max(0, (dss.time.day - job.start) / (job.end - job.start)));
};

/**
 * 对结束日正好是今天的作业各发一次 jobdone { block, x, y, type, out }（day 钩子在结算任务之后调用）。
 * 作业结束不搬货：产出留在作业里等点击收走。读档不补发；磨损停工与类型未登记都不影响已开工的作业到期。
 * @returns {number} 发出的 jobdone 条数
 */
dss.job.announce = function () {
  let n = 0;
  for (const b of dss.build.list()) {
    const job = b.obj.job;
    if (job && job.end === dss.time.day) {
      n += 1;
      dss.emit('jobdone', {
        block: b.block,
        x: b.x,
        y: b.y,
        type: b.type,
        out: dss.drone.demand(job.out),
      });
    }
  }
  return n;
};

// —— 维护与升级（final/interfaces.md §11.4）——

/**
 * 抄一份物品清单，去掉值为 undefined 的键（需求单里 undefined 当作没有这一项）。
 * @param {Record<string, number>} items
 * @returns {Record<string, number>} 新对象
 */
dss.drone.demand = function (items) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const id of Object.keys(items || {})) {
    if (items[id] !== undefined) {
      out[id] = items[id];
    }
  }
  return out;
};

/**
 * 维护任务要几天：max(1, ceil(建造工期 × dss.cfg.maintainDaysPercent ÷ 100))，建造工期取 dss.build.buildDays（已含距离系数）。
 * 用整数百分比，免得 70 × 0.1 这类浮点误差多算一天。不 touch。
 * @param {{ block: string, x: number, y: number }} addr 机器的任一占格；没有建筑或类型未登记 throw Error
 * @returns {number} 不小于 1 的整数
 */
dss.drone.maintainDays = function (addr) {
  const b = dss.build.get(addr);
  if (!b || !dss.build.known(b.type)) {
    throw new Error('[dss.drone] maintainDays 的地址上没有已登记的建筑');
  }
  return Math.max(1, Math.ceil(dss.build.buildDays(b.block, b.type, b.x, b.y) * dss.cfg.maintainDaysPercent / 100));
};

/**
 * 派一条维护任务（全有或全无）。检查顺序与拒绝原因 reason：
 *  1. 'no_building'：没有建筑或类型未登记；'not_ready'：还是工地；'no_wear'：这种建筑不磨损（定义的 hp 为 0，如虫洞核心）。
 *  2. 'already'：它已经有一条维护任务。
 *  3. 'no_work_drone'：空闲工程无人机不够（要建筑格数那么多架）。
 *  4. 'compute'：本月算力不够（当场花 ceil(定义的 buildDays × dss.cfg.maintainTokensPerDay)，用途 'drone'）。
 * 通过后排一条 maintain 任务，天数＝dss.drone.maintainDays(addr)；到期由 dss.drone.doneMaintain 把耐久补满。
 * @param {{ block: string, x: number, y: number }} addr 机器的任一占格
 * @returns {{ ok: true, task: string } | { ok: false, reason: 'no_building'|'not_ready'|'no_wear'|'already'|'no_work_drone'|'compute' }}
 */
dss.drone.maintain = function (addr) {
  const refuse = (reason) => ({
    ok: false,
    reason,
  });
  const b = dss.build.get(addr);
  if (!b || !dss.build.known(b.type)) {
    return refuse('no_building');
  }
  const here = {
    block: b.block,
    x: b.x,
    y: b.y,
  };
  if (!dss.build.isBuilt(here)) {
    return refuse('not_ready');
  }
  if (dss.build.field(b.type, 'hp') === 0) {
    return refuse('no_wear');
  }
  if (dss.task.list(b.block, { kind: 'maintain', at: [b.x, b.y] }).length > 0) {
    return refuse('already');
  }
  if (dss.drone.work(b.block).free < dss.drone.workNeed(b.type)) {
    return refuse('no_work_drone');
  }
  const tokens = Math.ceil(dss.build.field(b.type, 'buildDays') * dss.cfg.maintainTokensPerDay);
  if (tokens > 0 && !dss.compute.spend(tokens, 'drone')) {
    return refuse('compute');
  }
  const task = dss.task.add(b.block, {
    kind: 'maintain',
    at: [b.x, b.y],
    days: dss.drone.maintainDays(here),
  });
  return {
    ok: true,
    task,
  };
};

/**
 * 升级建筑，含修舱段（全有或全无）。读建筑定义的 upgrade（cost、tokens、days、to）。检查顺序与拒绝原因 reason：
 *  1. 'no_building'：没有建筑或类型未登记；'no_upgrade'：这种建筑没写 upgrade；'not_ready'：还是工地。
 *  2. 定义写错 throw：upgrade.to 写了却未登记、或它的 w/h/slots 与原类型不同 throw Error；upgrade.days 不是正整数 throw RangeError。
 *  3. 'not_open'：区块没开。
 *  4. 'already'：它已经有一条升级任务。
 *  5. 'no_source'：要材料却没给 from。
 *  6. 材料试算（dss.wormhole.send 带 dryRun）不通过：原样给它的 reason（'source_not_core'|'missing_items'|'freight' 等）。
 *  7. 'no_work_drone'：空闲工程无人机不够（要建筑格数那么多架）。
 *  8. 'compute'：upgrade.tokens > 0 且本月算力不够（当场花，用途 'drone'）。
 * 通过后正式经虫洞付材料（不要材料就不调 send），排一条 upgrade 任务读 upgrade.days 天（不按距离折算、不占货运无人机）；
 * 到期由 dss.drone.doneUpgrade 调 dss.build.finishUpgrade。
 * @param {{ block: string, x: number, y: number }} addr 被升级建筑的任一占格
 * @param {{ block: string, x: number, y: number }} [from] 出材料的虫洞核心；不要材料时可省
 * @returns {{ ok: true, task: string } | { ok: false, reason: string }}
 */
dss.drone.upgrade = function (addr, from) {
  const refuse = (reason) => ({
    ok: false,
    reason,
  });
  const b = dss.build.get(addr);
  if (!b || !dss.build.known(b.type)) {
    return refuse('no_building');
  }
  if (!dss.build.field(b.type, 'upgrade')) {
    return refuse('no_upgrade');
  }
  const here = {
    block: b.block,
    x: b.x,
    y: b.y,
  };
  if (!dss.build.isBuilt(here)) {
    return refuse('not_ready');
  }
  const to = dss.build.field(b.type, 'upgrade.to');
  if (to) {
    const same = ['w', 'h', 'slots'].every((k) => dss.build.field(to, k) === dss.build.field(b.type, k));
    if (!dss.build.known(to) || !same) {
      throw new Error('[dss.drone] 升级目标未登记或尺寸、格数与原建筑不同：' + b.type + ' → ' + String(to));
    }
  }
  const days = dss.build.field(b.type, 'upgrade.days');
  if (!Number.isInteger(days) || days < 1) {
    throw new RangeError('[dss.drone] upgrade.days 须为正整数：' + b.type);
  }
  if (dss.place.state(b.block) !== 'open') {
    return refuse('not_open');
  }
  if (dss.task.list(b.block, { kind: 'upgrade', at: [b.x, b.y] }).length > 0) {
    return refuse('already');
  }
  const cost = dss.drone.demand(dss.build.field(b.type, 'upgrade.cost'));
  const paid = Object.keys(cost).length > 0;
  const dst = {
    block: b.block,
  };
  if (paid) {
    if (!from) {
      return refuse('no_source');
    }
    const dry = dss.wormhole.send(from, dst, cost, { purpose: 'upgrade', dryRun: true });
    if (!dry.ok) {
      return refuse(dry.reason);
    }
  }
  if (dss.drone.work(b.block).free < dss.drone.workNeed(b.type)) {
    return refuse('no_work_drone');
  }
  const tokens = dss.build.field(b.type, 'upgrade.tokens');
  if (tokens > 0 && !dss.compute.spend(tokens, 'drone')) {
    return refuse('compute');
  }
  if (paid) {
    const sent = dss.wormhole.send(from, dst, cost, { purpose: 'upgrade' });
    if (!sent.ok) {
      // 试算刚通过、正式却被拒：不该发生；不排任务，把原因交回调用方
      return refuse(sent.reason);
    }
  }
  const task = dss.task.add(b.block, {
    kind: 'upgrade',
    at: [b.x, b.y],
    days,
  });
  return {
    ok: true,
    task,
  };
};

// —— 载入期登记：R1 的四种任务（一行一条；done 写成转调，后人重赋值 dss.drone.doneXxx 即生效）——
dss.task.register('build', { anchored: true, work: true, cargo: true, done: (...a) => dss.drone.doneBuild(...a) });
dss.task.register('scan', { anchored: true, done: (...a) => dss.drone.doneScan(...a) });
dss.task.register('maintain', { anchored: true, work: true, done: (...a) => dss.drone.doneMaintain(...a) });
dss.task.register('upgrade', { anchored: true, work: true, done: (...a) => dss.drone.doneUpgrade(...a) });

// —— 载入期登记：标签。电网约束 R1 不结算，这里只登记这一个标签，留给后人接电网时用（带它的建筑不受电网约束）——
dss.tag.register('off_grid', { name: '不受电网约束' });

// —— 载入期挂钩子（钩子里只转调 dss 上的函数）——
dss.on('day', function () {
  // 先结算按日任务，再报本日结束的作业
  dss.task.settle('day');
  dss.job.announce();
});
dss.on('month', function () {
  dss.task.settle('month');
});
dss.on('load', function () {
  dss.task.checkKinds();
});
dss.on('unbuild', function (p) {
  // 只管单拆；整块拆（via 'block'）随后由关区块清掉任务表
  if (p.via === 'single') {
    dss.task.cancelAnchored(p.block, p.x, p.y);
  }
});
dss.on('buildmove', function (p) {
  dss.task.moveAnchor(p.block, p.from, p.to);
});
