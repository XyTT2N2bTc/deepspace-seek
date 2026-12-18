// @ts-check
// [模块职责] 块 E，加载序号 10：计划任务表（dss.task）与两种无人机的占用派生（dss.drone）。
//   无人机没有逐架状态：货运无人机与工程无人机都是存在本区块虫洞核心容器里的物品，占用由进行中的任务派生，不从容器取出、不存档。
//   任务存在区块节点的 tasks 键上（final/interfaces.md §4 的 BlockNode.tasks），随世界树存读档。
// [公开接口]
//   dss.task.register/def/known/ids（任务种类登记）、dss.task.add/get/list/all/progress/cancel（任务表）
//   dss.task.settle(mode)（结算到期任务）、dss.task.checkKinds()（对未登记种类告警）、dss.task.cancelAnchored(block, x, y)（取消锚任务）
//   dss.drone.workNeed/cargoNeed（一单要几架）、dss.drone.work/cargo（本区块 { total, used, free }）
//   dss.drone.coreBox(block)（本区块核心容器）、dss.drone.anchorType(block, at)（任务锚建筑的类型）
//   dss.drone.doneBuild/doneScan/doneMaintain/doneUpgrade（四种任务的到期处理）
//   任务种类：build、scan、maintain、upgrade
//   事件：发 taskstart、taskdone、taskblocked、taskcancel；处理 day、month、load、unbuild
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改数值/定义：在后加载的新文件里同 ID 再 register 覆盖（例：dss.task.register('build', { ... })），或用登记表的 set 改一个键；
//   - 加任务种类：新文件里写一行 dss.task.register('你的种类', { done: (...a) => dss.你的模块.函数(...a) });
//   - 改行为：重赋值或包裹 dss.task.<函数>、dss.drone.<函数>（事件钩子与内部互调全部经 dss 查找，覆盖即生效）；
//     例：dss.drone.workNeed = (old => function (type) { return old.call(this, type) * 2; })(dss.drone.workNeed);
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
// [本棒未写的档] 写到本行时未写 P1（dss.job、dss.recipe、dss.drone.maintain/maintainDays/upgrade）与 P2（buildmove 钩子、off_grid 标签）。
// 载入期只做定义、登记与 dss.on 挂钩子；别块（place、build、item、wormhole、compute、time）一律在运行期才调用。

globalThis.dss = globalThis.dss || {};
dss.task = dss.task || {};
dss.drone = dss.drone || {};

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

// —— 载入期登记：R1 的四种任务（一行一条；done 写成转调，后人重赋值 dss.drone.doneXxx 即生效）——
dss.task.register('build', { anchored: true, work: true, cargo: true, done: (...a) => dss.drone.doneBuild(...a) });
dss.task.register('scan', { anchored: true, done: (...a) => dss.drone.doneScan(...a) });
dss.task.register('maintain', { anchored: true, work: true, done: (...a) => dss.drone.doneMaintain(...a) });
dss.task.register('upgrade', { anchored: true, work: true, done: (...a) => dss.drone.doneUpgrade(...a) });

// —— 载入期挂钩子（钩子里只转调 dss 上的函数）——
dss.on('day', function () {
  dss.task.settle('day');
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
