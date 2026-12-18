// @ts-check
// [模块职责] 块 D 建筑，加载序号 7：建筑登记（框架模板、抄录、生效定义、字段唯一入口与零值表）、实例查询、放置、工地、拆除与停工原因。
// [公开接口]
//   登记 [P0]：dss.build.registry（登记表，存初始副本）、cats（七类）、register(id, def)、extend(baseId, id, fields)、set(id, 点路径, 值)、
//             def(id)、known(id)、ids()、field(id, 点路径)（读字段的唯一入口）、zero（零值表）、recompute(id?)、source(id)、checkDef(id, def)、clone(v)
//   框架内容 [P0]：建筑模板 building_template、标签 no_remove_block
//   实例 [P0]：checkAddr(addr)、checkAmount(n, what)、entry(block, x, y, obj)、get(addr)、list(filter)、container(addr)、isWorking(addr)、isBuilt(addr)
//   放置与拆除 [P0]：fit(block, type, x, y, ignore)（几何与地块特征，place 与 move 共用）、prepay(block, type, from)（非免费放置的资源检查）、
//             place(block, type, x, y, opts)、distanceFactor(block, x, y)、buildDays(block, type, x, y)、finish(addr)、
//             refund(addr)、remove(addr, opts)、setStop(addr, reason, on)、onLoad()
//   耐久 [P1]：wear(addr, n)、maintain(addr)、wearAll()（每月固定磨损）
//   按格产出 [P1]：yieldCells(addr)、yieldCount(addr)、yieldOut(addr, perCell)
//   扫描与升级 [P1]：scan(addr, target)、finishUpgrade(addr)
//   储电 [P2]：charge(addr, amount)、drain(addr, amount)
//   核心转移与拆区块 [P2]：move(addr, nx, ny)、removeBlock(block, to, opts)
//   cfg 键：buildFactorTiles、scanDays、scanSlots
//   事件（发出）：build、buildready、unbuild（via 'single' 与 'block'）、buildstop、buildmaintain、buildupgrade、buildcharge、buildmove、blockremove；（处理）load、month
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 加建筑：在后加载的新文件里从模板或已有建筑抄一份，一个字段一行、带尾逗号，嵌套对象逐行展开：
//       dss.build.extend('building_template', 'my_house', {
//         cat: 'decor',
//         cost: {
//           metal: 2,
//         },
//       });
//   - 改一个数：dss.build.set('my_house', 'cost.metal', 3);（只在载入期可用；先 set 模板、后 extend 的才带上新值，已抄出的要分别 set）
//   - 去掉一个字段：set 回零值，或把那一行用斜杠星号与星号斜杠包起；没写的字段一律按零值读（数 0、布尔 false、列表 []、对象 {}、字符串 ''）。
//   - 加一个非数字段：加一行 dss.build.zero.<键> = <零值>; 模板与旧建筑都不用动；读它用 dss.build.field(type, '<键>')。
//   - 读建筑定义字段只许经 dss.build.field（A 的门禁逐行扫描）；本文件里行尾带「dss:def-raw」记号的行是仅有的例外（def、field、recompute、entry 的实现）。
//   - 做修正栈（科技、加成）：包裹 dss.build.recompute，从初始副本重算生效定义（同字段百分比相加、整数、只取整一次，不改 w、h）。
//   - 改行为：重赋值或包裹 dss.build.<函数>（内部互调已全部经 dss 查找，覆盖即生效），例：
//       dss.build.distanceFactor = function (block, x, y) { return 1; };
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
//   - 登记行被注释掉的建筑类型：存档里的实例原地保留、转为空闲（不工作、不磨损），可拆（只返还容器内容），读档时告警一次。
// [本棒未写的档] 无（P0/P1/P2 全完成）。电网结算、修正栈、放地板本棒不做（不属于本块任何一档），没有为它们留占位。
// 三份数据：初始副本（dss.build.registry，只由载入期的 register、extend、set 写）→ 生效定义（dss.build.defs，预先算好，读取 O(1)）；抄录来源（dss.build.sources）。
// 建筑实例只存状态（type、hp、power、stop、inv、job），存在区块 building 层的左上角格里；定义永远从登记读。
// 本文件内部把 get、list 给的建筑记录直接当地址传（记录带 block 与左上角 x、y，本身就是合法地址），不另拼一份。
// 运行期依赖：dss.grid、dss.place、dss.layer（地点与网格）、dss.item、dss.wormhole、dss.compute.spend、dss.time.day、dss.task.add、dss.drone.work/cargo/workNeed/cargoNeed。
// 载入期只做定义与登记，不碰 document、window、localStorage、requestAnimationFrame，也不碰 dss.task 与 dss.drone。

globalThis.dss = globalThis.dss || {};
dss.build = dss.build || {};

dss.cfg.buildFactorTiles = 64; // 离虫洞核心每远这么多格，工期与计时作业多一倍〔暂定〕

/** 建筑七类。 */
dss.build.cats = [
  'production',
  'processing',
  'logistics',
  'compute',
  'decor',
  'research',
  'transport',
];

/** 建筑登记表本体：存初始副本；set 之后经 onSet 重算生效定义。 */
dss.build.registry = dss.build.registry || dss.registry('build', {}, { onSet: (id) => dss.build.recompute(id) });

/** @type {Record<string, any>} 生效定义：类型 ID → 预先算好的定义（只由 recompute 写）。 */
dss.build.defs = dss.build.defs || Object.create(null);

/** @type {Record<string, { from: string | null, fields: string[] }>} 抄录来源：类型 ID → 从哪抄的、覆盖了哪些字段。 */
dss.build.sources = dss.build.sources || Object.create(null);

/**
 * 深拷贝一个纯 JSON 值（JSON 往返）。
 * @param {any} v
 * @returns {any}
 */
dss.build.clone = function (v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
};

/**
 * 校验建筑定义（只校验写了的键，不合 throw TypeError）：cat 为七类之一；w、h 为正整数；yieldTag 为字符串；
 * upgrade 为 null 或升级定义（days 正整数、to 为 null 或类型 ID、tokens 写了须为非负整数、cost 写了须为对象）。
 * @param {string} id 报错时带上
 * @param {any} def
 * @returns {void}
 */
dss.build.checkDef = function (id, def) {
  const bad = (msg) => {
    throw new TypeError('[dss.build] ' + msg + '：' + String(id));
  };
  if (def === null || typeof def !== 'object' || Array.isArray(def)) {
    bad('定义须为对象');
  }
  if (def.cat !== undefined && !dss.build.cats.includes(def.cat)) {
    bad('cat 须为七类之一');
  }
  for (const k of ['w', 'h']) {
    if (def[k] !== undefined && (!Number.isInteger(def[k]) || def[k] < 1)) {
      bad(k + ' 须为正整数');
    }
  }
  if (def.yieldTag !== undefined && typeof def.yieldTag !== 'string') {
    bad('yieldTag 须为字符串');
  }
  const u = def.upgrade;
  if (u !== undefined && u !== null) {
    if (typeof u !== 'object' || Array.isArray(u)) {
      bad('upgrade 须为 null 或升级定义');
    }
    if (!Number.isInteger(u.days) || u.days < 1) {
      bad('upgrade.days 须为正整数');
    }
    if (u.to !== null && typeof u.to !== 'string') {
      bad('upgrade.to 须写明：null 或建筑类型 ID');
    }
    if (u.tokens !== undefined && (!Number.isInteger(u.tokens) || u.tokens < 0)) {
      bad('upgrade.tokens 须为非负整数');
    }
    if (u.cost !== undefined && (u.cost === null || typeof u.cost !== 'object' || Array.isArray(u.cost))) {
      bad('upgrade.cost 须为对象');
    }
  }
};

/**
 * 登记建筑或模板：原样登记，不合并任何缺省；没写的字段经 dss.build.field 按零值读。
 * 登记后重算它的生效定义，抄录来源记 { from: null, fields: 定义里写了的键 }。同 ID 再登记＝覆盖（告警一次）。
 * @param {string} id snake_case
 * @param {Record<string, any>} def 字段见下方 building_template 与零值表；校验见 checkDef（不合 throw TypeError）；允许任意附加字段
 * @returns {any} 存入的初始副本（带 id）
 */
dss.build.register = function (id, def) {
  dss.build.checkDef(id, def);
  const stored = dss.build.registry.register(id, def);
  dss.build.sources[id] = { from: null, fields: Object.keys(def).filter((k) => def[k] !== undefined) };
  dss.build.recompute(id);
  return stored;
};

/**
 * 从模板或已有建筑抄录一份再登记：深拷贝 baseId 的初始副本，template 不继承（只在 fields.template 为 true 时为真），
 * 再把 fields 的每个键深拷贝覆盖上去（嵌套对象整块替换，不合并；值为 undefined 的键跳过）。
 * 登记时抄一份，之后与来源互不影响。抄录来源记 { from: baseId, fields: fields 里写了的键（书写顺序） }。
 * @param {string} baseId 未登记 throw Error
 * @param {string} id
 * @param {Record<string, any>} fields 非对象 throw TypeError
 * @returns {any} 存入的初始副本（带 id）
 */
dss.build.extend = function (baseId, id, fields) {
  const base = dss.build.registry.get(baseId);
  if (!base) {
    throw new Error('[dss.build] extend 的来源未登记：' + String(baseId));
  }
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new TypeError('[dss.build] extend 的覆盖字段须为对象：' + String(id));
  }
  const copy = dss.build.clone(base);
  delete copy.id;
  copy.template = fields.template === true;
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  for (const k of keys) {
    copy[k] = dss.build.clone(fields[k]);
  }
  const stored = dss.build.register.call(dss.build, id, copy);
  dss.build.sources[id] = { from: baseId, fields: keys };
  return stored;
};

/**
 * 改初始副本的一个键并重算生效定义（只在载入期用，一行改一个键；dss.booted 为真时 throw Error）。
 * @param {string} id 未登记 throw Error
 * @param {string} path 点路径，如 'hp'、'cost.metal'；定义里没有的键告警后照写
 * @param {any} value 原样写入（对象、数组整块替换）
 * @returns {void}
 */
dss.build.set = function (id, path, value) {
  dss.build.registry.set(id, path, value);
};

/**
 * 整份生效定义，O(1)，只读。只用于整份查看或测试；产品代码读单个字段一律经 dss.build.field。
 * @param {string} id
 * @returns {any} 未登记返回 undefined
 */
dss.build.def = function (id) {
  return dss.build.defs[id]; // dss:def-raw
};

/**
 * @param {string} id
 * @returns {boolean} 建筑类型是否已登记
 */
dss.build.known = function (id) {
  return dss.build.registry.has(id);
};

/**
 * @returns {string[]} 按首次登记顺序的建筑类型 ID（含模板）
 */
dss.build.ids = function () {
  return dss.build.registry.ids();
};

/**
 * 读建筑定义字段的唯一入口，O(1)。沿点路径在生效定义里逐段取值；
 * 读不到（类型未登记、没写、中间段不是对象、值为 undefined 或 null）就给零值：dss.build.zero[完整点路径]，表里没有则 0。
 * 零值是对象或数组时每次新给一份。取到的值原样返回（只读，别改）。
 * @param {string} id 建筑类型 ID
 * @param {string} path 键或点路径，如 'hp'、'cost.metal'、'upgrade.to'；不是非空字符串 throw TypeError
 * @returns {any}
 */
dss.build.field = function (id, path) {
  if (typeof path !== 'string' || path === '') {
    throw new TypeError('[dss.build] field 的路径须为非空字符串：' + String(id));
  }
  let cur = dss.build.def(id); // dss:def-raw
  for (const seg of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, seg)) {
      cur = undefined;
      break;
    }
    cur = cur[seg]; // dss:def-raw
  }
  if (cur !== undefined && cur !== null) {
    return cur;
  }
  const zero = Object.prototype.hasOwnProperty.call(dss.build.zero, path) ? dss.build.zero[path] : 0;
  return zero !== null && typeof zero === 'object' ? dss.build.clone(zero) : zero;
};

/**
 * 从初始副本整体重算生效定义（id 省略＝全部）。本棒没有修正栈：生效定义就是初始副本的深拷贝。
 * 触发时机：register、extend 之后，set 之后（登记表的 onSet），读档（load 事件）。
 * @param {string} [id] 给了却未登记 throw Error
 * @returns {void}
 */
dss.build.recompute = function (id) {
  const ids = id === undefined ? dss.build.ids() : [id];
  for (const one of ids) {
    const init = dss.build.registry.get(one);
    if (!init) {
      throw new Error('[dss.build] recompute 的类型未登记：' + String(one));
    }
    dss.build.defs[one] = dss.build.clone(init); // dss:def-raw
  }
};

/**
 * 抄录来源：这个类型是从哪抄的、覆盖了哪些字段。
 * @param {string} id
 * @returns {{ from: string | null, fields: string[] } | undefined} 拷贝；未登记返回 undefined
 */
dss.build.source = function (id) {
  const s = dss.build.sources[id];
  return s ? { from: s.from, fields: s.fields.slice() } : undefined;
};

// —— 框架模板：只留非 0 缺省（desc 是唯一的空值例外）；各建筑经 dss.build.extend('building_template', …) 抄到 ——
dss.build.register('building_template', {
  template: true, // 模板：不能放置；extend 抄出的建筑不继承这个标记
  sprite: 'placeholder', // PNG 路径表的键
  cat: 'production', // 七类之一：production、processing、logistics、compute、decor、research、transport
  name: '建筑模板', // 显示名
  desc: '', // 描述文字（背景故事一类），先留空；后人用 dss.build.set(id, 'desc', '…') 填
  w: 1, // 占地宽，正整数（升级不许改）
  h: 1, // 占地高，正整数（升级不许改）
  tokens: 5000, // 建造花的算力〔暂定〕
  buildDays: 1, // 声明的建造天数，正数；工期、维护工期与货运无人机占用都按它算
  hp: 30, // 耐久上限；写 0＝不磨损、不用维护〔暂定〕
  wear: 1, // 每月固定扣的耐久
  layer: 'building', // 建筑所在的存档层
  readLayers: ['floor'], // 放置时读哪几层的格子标签
});

// —— 零值表：完整点路径 → 没写时 dss.build.field 给的值（数字段零值是 0，不入表）——
dss.build.zero = dss.build.zero || {};
dss.build.zero.template = false; // 是不是模板
dss.build.zero.sprite = ''; // PNG 路径表的键
dss.build.zero.cat = ''; // 类别
dss.build.zero.name = ''; // 显示名
dss.build.zero.desc = ''; // 描述文字
dss.build.zero.cost = {}; // 建造材料需求单：物品 ID → 个数
dss.build.zero.noRemove = false; // 不可拆毁（虫洞核心与未修舱段写 true）
dss.build.zero.core = false; // 虫洞核心标记
dss.build.zero.scan = false; // 扫描阵列标记
dss.build.zero.battery = false; // 为真时 powerCap 当电网电池容量（电力本棒不结算）
dss.build.zero.layer = ''; // 所在的存档层
dss.build.zero.readLayers = []; // 放置时读哪几层的格子标签
dss.build.zero.tags = []; // 建筑自身带的标签
dss.build.zero.requires = []; // 放置白名单：占格每一格都得有
dss.build.zero.forbids = []; // 放置黑名单：占格每一格都不能有
dss.build.zero.requiresAny = []; // 放置「至少一格」白名单
dss.build.zero.upgrade = null; // 升级定义 { cost, tokens, days, to }；null＝不能升级
dss.build.zero['upgrade.cost'] = {}; // 升级材料需求单
dss.build.zero['upgrade.to'] = null; // 升级到期结果：null＝移除建筑；类型 ID＝原地换型
dss.build.zero.yieldTag = ''; // 非空时按占格里带该标签的格逐格出产

dss.tag.register('no_remove_block', { name: '不能整块拆除' });

// —— 实例查询 ——

/**
 * 校验建筑地址。
 * @param {any} addr 须为 { block: 字符串, x: 整数, y: 整数 }，否则 throw TypeError
 * @returns {void}
 */
dss.build.checkAddr = function (addr) {
  if (addr === null || typeof addr !== 'object' || typeof addr.block !== 'string' || !Number.isInteger(addr.x) || !Number.isInteger(addr.y)) {
    throw new TypeError('[dss.build] 地址须为 { block, x, y }');
  }
};

/**
 * 校验一个量（磨损量、电量；wear、charge、drain 共用）。
 * @param {any} n 须为非负整数，否则 throw RangeError
 * @param {string} what 报错时写的量名，如 '磨损量'、'电量'
 * @returns {void}
 */
dss.build.checkAmount = function (n, what) {
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError('[dss.build] ' + what + '须为非负整数：' + String(n));
  }
};

/**
 * 拼一条建筑记录（get 与 list 共用）。
 * @param {string} block
 * @param {number} x 左上角
 * @param {number} y 左上角
 * @param {any} obj 建筑状态
 * @returns {{ block: string, x: number, y: number, type: string, def: any, obj: any }} def 为 null 表示类型未登记
 */
dss.build.entry = function (block, x, y, obj) {
  const type = obj.type;
  return { block, x, y, type, def: dss.build.known(type) ? dss.build.def(type) : null, obj }; // dss:def-raw
};

/**
 * 按地址取建筑（building 层）。
 * @param {{ block: string, x: number, y: number }} addr 建筑任一占格
 * @returns {{ block: string, x: number, y: number, type: string, def: any, obj: any } | null}
 *   x、y 为左上角；obj 是存档里的活对象；def 为 null 表示类型未登记（只用来判 null，读字段一律用 dss.build.field）；空格返回 null
 */
dss.build.get = function (addr) {
  dss.build.checkAddr(addr);
  const hit = dss.grid.at(addr.block, addr.x, addr.y);
  return hit ? dss.build.entry(addr.block, hit.x, hit.y, hit.obj) : null;
};

/**
 * 列出所有动过的区块（地点登记顺序，区块内按 y 再 x）里的建筑，每座一次，含工地与类型未登记的。不 touch。
 * @param {{ block?: string, type?: string, cat?: string }} [filter] 按区块、类型、类别过滤；按类别过滤时跳过类型未登记的
 * @returns {Array<{ block: string, x: number, y: number, type: string, def: any, obj: any }>}
 */
dss.build.list = function (filter) {
  const f = filter || {};
  const blocks = f.block !== undefined ? [f.block] : dss.place.list({ kind: 'block' });
  /** @type {any[]} */
  const out = [];
  for (const block of blocks) {
    dss.grid.each(block, function (obj, x, y) {
      if (f.type !== undefined && obj.type !== f.type) {
        return;
      }
      if (f.cat !== undefined && (!dss.build.known(obj.type) || dss.build.field(obj.type, 'cat') !== f.cat)) {
        return;
      }
      out.push(dss.build.entry(block, x, y, obj));
    });
  }
  return out;
};

/**
 * 建筑的容器。
 * @param {{ block: string, x: number, y: number }} addr
 * @returns {any} 容器 { slots, items }；没有建筑或没有容器（slots 为 0）返回 null；类型未登记的建筑有 inv 就返回
 */
dss.build.container = function (addr) {
  const g = dss.build.get(addr);
  return g && g.obj.inv ? g.obj.inv : null;
};

/**
 * 是否在工作：有建筑、类型已登记且没有任何停工原因。
 * @param {{ block: string, x: number, y: number }} addr
 * @returns {boolean}
 */
dss.build.isWorking = function (addr) {
  const g = dss.build.get(addr);
  return g !== null && dss.build.known(g.type) && Object.keys(g.obj.stop).length === 0;
};

/**
 * 是否已建成：有建筑且不是工地（停工原因里没有 build）。
 * @param {{ block: string, x: number, y: number }} addr
 * @returns {boolean}
 */
dss.build.isBuilt = function (addr) {
  const g = dss.build.get(addr);
  return g !== null && g.obj.stop.build !== true;
};

// —— 放置、工地与拆除 ——

/**
 * 某类型的建筑能不能落在 (x, y)：几何与地块特征两项检查（place 第 3、4 步与 move 第 2、3 步共用，只此一处）。
 *  - 几何：dss.grid.canPlace(block, x, y, w, h, { layer })；给了 ignore 时传 { ignore, layer }（核心转移时忽略自己原来的占格）→ 'blocked'
 *  - 地块特征：dss.layer.match(block, readLayers, x, y, w, h, { requires, forbids, requiresAny }) → { reason: 'tags', missing, forbidden }
 * 纯检查，不改状态。类型是否登记、w 与 h 是否读作 0、layer 是否可用由调用方先查。
 * @param {string} block
 * @param {string} type 建筑类型 ID
 * @param {number} x 左上角
 * @param {number} y 左上角
 * @param {[number, number]} [ignore] 几何检查时当作空着的那座建筑的左上角
 * @returns {{ ok: true } | { ok: false, reason: 'blocked' } | { ok: false, reason: 'tags', missing: string[], forbidden: string[] }}
 */
dss.build.fit = function (block, type, x, y, ignore) {
  const w = dss.build.field(type, 'w');
  const h = dss.build.field(type, 'h');
  const layer = dss.build.field(type, 'layer');
  if (!dss.grid.canPlace(block, x, y, w, h, ignore ? { ignore, layer } : { layer })) {
    return { ok: false, reason: 'blocked' };
  }
  const rule = {
    requires: dss.build.field(type, 'requires'),
    forbids: dss.build.field(type, 'forbids'),
    requiresAny: dss.build.field(type, 'requiresAny'),
  };
  const hit = dss.layer.match(block, dss.build.field(type, 'readLayers'), x, y, w, h, rule);
  return hit.ok ? { ok: true } : { ok: false, reason: 'tags', missing: hit.missing, forbidden: hit.forbidden };
};

/**
 * 非免费放置的资源检查（place 第 6–8 步）。通过时算力已经扣掉；材料只演算、不取（由 place 在写格前正式取）。
 *  6. 材料（cost 非空时）：没给 from → 'no_source'；经 dss.wormhole.send 演算不通过 → 它的 reason
 *  7. 无人机（建虫洞核心不检查）：工程无人机不够 → 'no_work_drone'；货运无人机不够 → 'no_drone'
 *  8. 算力（tokens 大于 0 时，最后检查）：dss.compute.spend(tokens, 'build') 不成 → 'compute'
 * @param {string} block 要放置的区块
 * @param {string} type 建筑类型 ID
 * @param {{ block: string, x: number, y: number }} [from] 出材料的虫洞核心
 * @returns {{ ok: true } | { ok: false, reason: 'no_source'|'source_not_core'|'missing_items'|'freight'|'no_work_drone'|'no_drone'|'compute' }}
 */
dss.build.prepay = function (block, type, from) {
  const cost = dss.item.demand(dss.build.field(type, 'cost'));
  if (Object.keys(cost).length > 0) {
    if (!from) {
      return { ok: false, reason: 'no_source' };
    }
    const dry = dss.wormhole.send(from, { block }, cost, { purpose: 'build', dryRun: true });
    if (!dry.ok) {
      return { ok: false, reason: dry.reason };
    }
  }
  if (!dss.build.field(type, 'core')) {
    if (dss.drone.work(block).free < dss.drone.workNeed(type)) {
      return { ok: false, reason: 'no_work_drone' };
    }
    if (dss.drone.cargo(block).free < dss.drone.cargoNeed(type, cost)) {
      return { ok: false, reason: 'no_drone' };
    }
  }
  const tokens = dss.build.field(type, 'tokens');
  if (tokens > 0 && !dss.compute.spend(tokens, 'build')) {
    return { ok: false, reason: 'compute' };
  }
  return { ok: true };
};

/**
 * 放置建筑（全有或全无）。免费放置当场建成；否则成为工地并排一条 build 任务，到期由任务调 finish 建成。
 * 抛错：type 未登记、w 或 h 读作 0、layer 未登记或是生成层 → throw Error。
 * 检查顺序与 reason：
 *  1. 类型是模板 → 'template'
 *  2. 区块状态：虫洞核心（core 为真）——本区块已有核心 → 'core_exists'，区块 hidden → 'not_available'；其它建筑——区块不是 open → 'not_open'
 *  3. 几何（出界、没有地板、被占）→ 'blocked'（第 3、4 步见 fit）
 *  4. 占格在 readLayers 各层上的格子标签不满足 requires、forbids、requiresAny → { reason: 'tags', missing, forbidden }
 *  5. opts.free 为真：跳过 6–8（第 6–8 步见 prepay）
 *  6. 材料（cost 非空时）：没给 opts.from → 'no_source'；经 dss.wormhole.send 演算不通过 → 'source_not_core'、'missing_items' 或 'freight'
 *  7. 无人机（建虫洞核心不检查）：工程无人机不够 → 'no_work_drone'；货运无人机不够 → 'no_drone'
 *  8. 算力（tokens 大于 0 时，最后检查）：dss.compute.spend(tokens, 'build') 不成 → 'compute'
 * 执行：正式取料 → 写进格子（工地带停工原因 build）→ 非免费时排 build 任务 → emit('build', { block, x, y, type, from, task, endDay })
 *（免费或 cost 为空时 from 为 null；免费时 task、endDay 为 null）→ 免费时随即 finish。
 * @param {string} block 区块 ID
 * @param {string} type 建筑类型 ID
 * @param {number} x 左上角
 * @param {number} y 左上角
 * @param {{ from?: { block: string, x: number, y: number }, free?: boolean }} [opts] from：出材料的虫洞核心（可在别的区块，来源付运费）；free：免费放置
 * @returns {{ ok: true, addr: { block: string, x: number, y: number }, task: string | null }
 *         | { ok: false, reason: 'template'|'core_exists'|'not_available'|'not_open'|'blocked'|'no_source'|'source_not_core'|'missing_items'|'freight'|'no_work_drone'|'no_drone'|'compute' }
 *         | { ok: false, reason: 'tags', missing: string[], forbidden: string[] }}
 */
dss.build.place = function (block, type, x, y, opts) {
  const o = opts || {};
  if (!dss.build.known(type)) {
    throw new Error('[dss.build] place 的类型未登记：' + String(type));
  }
  const w = dss.build.field(type, 'w');
  const h = dss.build.field(type, 'h');
  if (w === 0 || h === 0) {
    throw new Error('[dss.build] 建筑定义须写 w、h：' + type);
  }
  const layer = dss.build.field(type, 'layer');
  if (!dss.layer.has(layer) || dss.layer.get(layer).generated) {
    throw new Error('[dss.build] 建筑的 layer 未登记或是生成层：' + type + ' ' + String(layer));
  }
  if (dss.build.field(type, 'template')) {
    return { ok: false, reason: 'template' };
  }
  const core = dss.build.field(type, 'core');
  const state = dss.place.state(block);
  if (core && dss.wormhole.coreOf(block) !== null) {
    return { ok: false, reason: 'core_exists' };
  }
  if (core && state === 'hidden') {
    return { ok: false, reason: 'not_available' };
  }
  if (!core && state !== 'open') {
    return { ok: false, reason: 'not_open' };
  }
  const site = dss.build.fit(block, type, x, y);
  if (!site.ok) {
    return site;
  }
  const cost = dss.item.demand(dss.build.field(type, 'cost'));
  const paid = !o.free && Object.keys(cost).length > 0;
  if (!o.free) {
    const pre = dss.build.prepay(block, type, o.from);
    if (!pre.ok) {
      return pre;
    }
  }
  const days = o.free ? 0 : dss.build.buildDays(block, type, x, y);
  if (paid && !dss.wormhole.send(o.from, { block }, cost, { purpose: 'build' }).ok) {
    throw new Error('[dss.build] place 演算通过而正式取料失败：' + type);
  }
  /** @type {any} */
  const obj = { type, hp: dss.build.field(type, 'hp'), power: 0, stop: { build: true } };
  const slots = dss.build.field(type, 'slots');
  if (slots > 0) {
    obj.inv = dss.item.container(slots);
  }
  dss.grid.put(block, x, y, w, h, obj, layer);
  const task = o.free ? null : dss.task.add(block, { kind: 'build', at: [x, y], days });
  const endDay = o.free ? null : dss.time.day + days;
  dss.emit('build', { block, x, y, type, from: paid ? o.from.block : null, task, endDay });
  if (o.free) {
    dss.build.finish({ block, x, y });
  }
  return { ok: true, addr: { block, x, y }, task };
};

/**
 * 距离修正系数（建造工期与计时作业共用）：1 + d / dss.cfg.buildFactorTiles〔暂定〕。
 * d 是 (x, y) 到本区块虫洞核心左上角的直线距离；本区块还没有核心时 d 按 0。
 * @param {string} block
 * @param {number} x
 * @param {number} y
 * @returns {number} ≥ 1
 */
dss.build.distanceFactor = function (block, x, y) {
  const core = dss.wormhole.coreOf(block);
  const d = core ? dss.grid.distance(x, y, core.x, core.y) : 0;
  return 1 + d / dss.cfg.buildFactorTiles;
};

/**
 * 建造工期：max(1, ceil(声明的 buildDays × dss.build.distanceFactor(block, x, y)))。
 * @param {string} block
 * @param {string} type 未登记 throw Error
 * @param {number} x
 * @param {number} y
 * @returns {number} ≥ 1 的整数（天）
 */
dss.build.buildDays = function (block, type, x, y) {
  if (!dss.build.known(type)) {
    throw new Error('[dss.build] buildDays 的类型未登记：' + String(type));
  }
  return Math.max(1, Math.ceil(dss.build.field(type, 'buildDays') * dss.build.distanceFactor(block, x, y)));
};

/**
 * 工地建成（build 任务到期时调用，免费放置也调用）：清掉停工原因 build，emit('buildready', { block, x, y, type })；
 * 建成的是虫洞核心且区块还是 available 时，随后 dss.place.open(block) 打开区块。
 * @param {{ block: string, x: number, y: number }} addr
 * @returns {boolean} 没有建筑或不是工地返回 false
 */
dss.build.finish = function (addr) {
  const g = dss.build.get(addr);
  if (!g || dss.build.isBuilt(g)) {
    return false;
  }
  dss.build.setStop(g, 'build', false);
  dss.emit('buildready', { block: g.block, x: g.x, y: g.y, type: g.type });
  if (dss.build.field(g.type, 'core') && dss.place.state(g.block) === 'available') {
    dss.place.open(g.block);
  }
  return true;
};

/**
 * 拆掉一座建筑时该返还的东西：容器内容 ＋ 造价全额（类型未登记的只有容器内容）。
 * 作业（obj.job）的原料与产出不计入：拆机不退。remove 与 removeBlock 共用。
 * @param {{ block: string, x: number, y: number }} addr
 * @returns {Record<string, number>} 物品 ID → 个数；没有建筑为 {}
 */
dss.build.refund = function (addr) {
  const g = dss.build.get(addr);
  if (!g) {
    return {};
  }
  return dss.item.sum([g.obj.inv ? dss.item.contents(g.obj.inv) : {}, dss.item.demand(dss.build.field(g.type, 'cost'))]);
};

/**
 * 拆除一座建筑（两步式溢出确认）。返还（见 refund）当场放进本区块虫洞核心的容器，不扣算力、不排任务。
 * 检查顺序与 reason：
 *  1. 没有建筑 → 'no_building'
 *  2. 定义写了 noRemove → 'no_remove'
 *  3. 核心容器放不下全部返还且没带 opts.destroyOverflow → 'overflow'（附全部返还 returns 与放不下的 overflow；不改任何状态）
 * 执行：清掉占格；能放的放进核心，放不下的销毁；emit('unbuild', { block, x, y, type, returned, destroyed, via: 'single' })。
 * @param {{ block: string, x: number, y: number }} addr
 * @param {{ destroyOverflow?: boolean }} [opts] destroyOverflow：确认销毁放不下的部分
 * @returns {{ ok: true, returned: Record<string, number>, destroyed: Record<string, number> }
 *         | { ok: false, reason: 'no_building'|'no_remove' }
 *         | { ok: false, reason: 'overflow', returns: Record<string, number>, overflow: Record<string, number> }}
 */
dss.build.remove = function (addr, opts) {
  const g = dss.build.get(addr);
  if (!g) {
    return { ok: false, reason: 'no_building' };
  }
  if (dss.build.field(g.type, 'noRemove')) {
    return { ok: false, reason: 'no_remove' };
  }
  const returns = dss.build.refund(g);
  const core = dss.wormhole.coreOf(g.block);
  const into = core && !(core.x === g.x && core.y === g.y) ? dss.build.container(core) : null;
  const overflow = into ? dss.item.addMany(into, returns, { dryRun: true }) : { ...returns };
  if (Object.keys(overflow).length > 0 && !(opts && opts.destroyOverflow)) {
    return { ok: false, reason: 'overflow', returns, overflow };
  }
  dss.grid.clear(g.block, g.x, g.y, dss.build.field(g.type, 'layer') || 'building');
  const destroyed = into ? dss.item.addMany(into, returns) : overflow;
  /** @type {Record<string, number>} */
  const returned = {};
  for (const id of Object.keys(returns)) {
    const n = returns[id] - (Object.hasOwn(destroyed, id) ? destroyed[id] : 0);
    if (n > 0) {
      returned[id] = n;
    }
  }
  dss.emit('unbuild', { block: g.block, x: g.x, y: g.y, type: g.type, returned, destroyed, via: 'single' });
  return { ok: true, returned, destroyed };
};

// —— 停工原因 ——

/**
 * 设或清一个停工原因（如 'build' 工地、'wear' 磨损见底、'power' 缺电）。有变化时 emit('buildstop', { block, x, y, reason, on })。
 * @param {{ block: string, x: number, y: number }} addr
 * @param {string} reason 非空字符串，否则 throw TypeError
 * @param {boolean} on true＝设上，false＝清掉
 * @returns {boolean} 没有建筑返回 false；有建筑返回 true（不论有没有变化）
 */
dss.build.setStop = function (addr, reason, on) {
  if (typeof reason !== 'string' || reason === '') {
    throw new TypeError('[dss.build] 停工原因须为非空字符串');
  }
  const g = dss.build.get(addr);
  if (!g) {
    return false;
  }
  const had = g.obj.stop[reason] === true;
  if (on && !had) {
    g.obj.stop[reason] = true;
  } else if (!on && had) {
    delete g.obj.stop[reason];
  }
  if (!!on !== had) {
    dss.emit('buildstop', { block: g.block, x: g.x, y: g.y, reason, on: !!on });
  }
  return true;
};

// —— 读档 ——

/**
 * 读档后的处理（load 事件调用）：先重算全部生效定义；再对类型未登记的建筑告警一次（dss.warnOnce('build:' + type, …)），
 * 并对容器里的每种物品调 dss.item.stackOf（未登记的物品由它告警一次）。
 * @returns {void}
 */
dss.build.onLoad = function () {
  dss.build.recompute();
  for (const e of dss.build.list()) {
    if (!dss.build.known(e.type)) {
      dss.warnOnce('build:' + e.type, '[dss.build] 建筑类型未登记，转为空闲：' + e.type);
    }
    if (e.obj.inv) {
      for (const id of Object.keys(dss.item.contents(e.obj.inv))) {
        dss.item.stackOf(id);
      }
    }
  }
};

dss.on('load', function () {
  dss.build.onLoad();
});

// —— [P1] 耐久：磨损与维护 ——

/**
 * [P1] 磨损：定义的 hp 大于 0 且 n 大于 0 时，当前耐久减 n（封底 0）；从正数变成 0 时设上停工原因 wear。
 * 磨损停工只挡新开工，不中断已开工的作业。
 * @param {{ block: string, x: number, y: number }} addr
 * @param {number} n 非负整数，否则 throw RangeError
 * @returns {boolean} 没有建筑、类型未登记或定义的 hp 为 0（不磨损）返回 false
 */
dss.build.wear = function (addr, n) {
  dss.build.checkAmount(n, '磨损量');
  const g = dss.build.get(addr);
  if (!g || !dss.build.known(g.type) || dss.build.field(g.type, 'hp') === 0) {
    return false;
  }
  const before = g.obj.hp;
  g.obj.hp = Math.max(0, before - n);
  if (before > 0 && g.obj.hp === 0) {
    dss.build.setStop(g, 'wear', true);
  }
  return true;
};

/**
 * [P1] 维护：耐久回满（定义的 hp），清掉停工原因 wear，emit('buildmaintain', { block, x, y })。不碰作业。
 * @param {{ block: string, x: number, y: number }} addr
 * @returns {boolean} 没有建筑、类型未登记或定义的 hp 为 0（不用维护）返回 false
 */
dss.build.maintain = function (addr) {
  const g = dss.build.get(addr);
  if (!g || !dss.build.known(g.type) || dss.build.field(g.type, 'hp') === 0) {
    return false;
  }
  g.obj.hp = dss.build.field(g.type, 'hp');
  dss.build.setStop(g, 'wear', false);
  dss.emit('buildmaintain', { block: g.block, x: g.x, y: g.y });
  return true;
};

/**
 * [P1] 月度固定磨损（month 事件调用）：每座类型已登记、定义的 hp 大于 0 且已建成的建筑，按定义的 wear 磨损一次。
 * 工地、hp 为 0 的（虫洞核心、未修舱段）与类型未登记的不磨损。
 * @returns {void}
 */
dss.build.wearAll = function () {
  for (const e of dss.build.list()) {
    if (dss.build.known(e.type) && dss.build.field(e.type, 'hp') > 0 && dss.build.isBuilt(e)) {
      dss.build.wear(e, dss.build.field(e.type, 'wear'));
    }
  }
};

dss.on('month', function () {
  dss.build.wearAll();
});

// —— [P1] 按格产出（采矿机）——

/**
 * [P1] 产出计数的格：建筑占格中，在 readLayers 各层的格子标签（dss.layer.tagsAt 的并集）里带 yieldTag 的那些格。
 * 每次现数，不缓存；纯读，不 touch。readLayers 里未登记的层不提供标签并告警一次。
 * @param {{ block: string, x: number, y: number }} addr
 * @returns {Array<[number, number]>} 格坐标（按 y 再 x）；没有建筑、类型未登记或没写 yieldTag 为 []
 */
dss.build.yieldCells = function (addr) {
  const g = dss.build.get(addr);
  /** @type {Array<[number, number]>} */
  const cells = [];
  const tag = g ? dss.build.field(g.type, 'yieldTag') : '';
  if (!g || tag === '') {
    return cells;
  }
  const layers = dss.build.field(g.type, 'readLayers').filter((id) => {
    if (dss.layer.has(id)) {
      return true;
    }
    dss.warnOnce('layer:' + id, '[dss.build] 层未登记，不提供标签：' + id);
    return false;
  });
  const w = dss.build.field(g.type, 'w');
  const h = dss.build.field(g.type, 'h');
  for (let y = g.y; y < g.y + h; y += 1) {
    for (let x = g.x; x < g.x + w; x += 1) {
      if (layers.some((id) => (dss.layer.tagsAt(g.block, id, x, y) || []).includes(tag))) {
        cells.push([x, y]);
      }
    }
  }
  return cells;
};

/**
 * [P1] 产量倍数：采矿机计占格中带 vein 的格数；调用方改为 yieldOut。纯读，不 touch，O(w×h)。
 * @param {{ block: string, x: number, y: number }} addr
 * @returns {number} 没有建筑或类型未登记为 0；没写 yieldTag 为 1；否则为 yieldCells 的格数（0 到 w×h）
 */
dss.build.yieldCount = function (addr) {
  const g = dss.build.get(addr);
  if (!g || !dss.build.known(g.type)) {
    return 0;
  }
  return dss.build.field(g.type, 'yieldTag') === '' ? 1 : dss.build.yieldCells(addr).length;
};

/**
 * [P1] 按格产出：对 yieldCells 的每一格，看它的地板种类（dss.grid.get(block, x, y, 'floor')）——
 * 地板已登记且写了非空的 yields（物品 ID → 个数）就加 yields，否则加 perCell；按物品 ID 相加。
 * 混压两种矿脉两样都出。矿不耗尽，采矿不改地板。纯读，不 touch，不读配方（perCell 由调用方传配方的产出）。
 * @param {{ block: string, x: number, y: number }} addr
 * @param {Record<string, number | undefined>} perCell 地板没写 yields 的格每格出什么；遵需求单规范
 * @returns {Record<string, number> | null} 新对象；没有建筑或类型未登记为 null；没写 yieldTag 为 perCell 的拷贝；相加结果为空为 null
 */
dss.build.yieldOut = function (addr, perCell) {
  const base = dss.item.demand(perCell);
  const g = dss.build.get(addr);
  if (!g || !dss.build.known(g.type)) {
    return null;
  }
  if (dss.build.field(g.type, 'yieldTag') === '') {
    return base;
  }
  const parts = dss.build.yieldCells(addr).map(([x, y]) => {
    const floor = dss.grid.get(g.block, x, y, 'floor');
    const y1 = typeof floor === 'string' && dss.floor.has(floor) ? dss.floor.get(floor).yields : undefined;
    const own = y1 !== null && typeof y1 === 'object' && !Array.isArray(y1) && Object.keys(y1).length > 0;
    return own ? dss.item.demand(y1) : base;
  });
  const out = dss.item.sum(parts);
  return Object.keys(out).length > 0 ? out : null;
};

// —— [P1] 扫描 ——

dss.cfg.scanDays = 30; // 扫描一个隐藏区块要多少天
dss.cfg.scanSlots = 1; // 一座扫描阵列同时能扫几个目标

/**
 * [P1] 开始扫描：排一条 scan 任务（dss.cfg.scanDays 天），到期由任务揭示目标区块。不花材料、算力与能量块，不占无人机。
 * target 未登记或不是区块 → throw TypeError。检查顺序与 reason：
 *  1. addr 没有建筑、类型未登记或不是扫描阵列（scan 不为真）→ 'not_scanner'
 *  2. 扫描阵列是工地或停工 → 'not_working'
 *  3. 目标区块不是 hidden → 'not_hidden'
 *  4. 目标与扫描阵列所在区块不挂在同一个天体下 → 'out_of_range'
 *  5. 已经有任务在扫这个目标 → 'scanning'
 *  6. 这座扫描阵列名下的 scan 任务数已达 dss.cfg.scanSlots → 'busy'
 * @param {{ block: string, x: number, y: number }} addr 扫描阵列
 * @param {string} target 要揭示的区块 ID
 * @returns {{ ok: true, task: string } | { ok: false, reason: 'not_scanner'|'not_working'|'not_hidden'|'out_of_range'|'scanning'|'busy' }}
 */
dss.build.scan = function (addr, target) {
  const place = dss.place.get(target);
  if (!place || place.kind !== 'block') {
    throw new TypeError('[dss.build] scan 的目标须为已登记的区块：' + String(target));
  }
  const g = dss.build.get(addr);
  if (!g || !dss.build.known(g.type) || !dss.build.field(g.type, 'scan')) {
    return { ok: false, reason: 'not_scanner' };
  }
  if (!dss.build.isWorking(addr)) {
    return { ok: false, reason: 'not_working' };
  }
  if (dss.place.state(target) !== 'hidden') {
    return { ok: false, reason: 'not_hidden' };
  }
  if (dss.place.get(g.block).parent !== place.parent) {
    return { ok: false, reason: 'out_of_range' };
  }
  if (dss.task.all({ kind: 'scan' }).some((t) => t.data && t.data.target === target)) {
    return { ok: false, reason: 'scanning' };
  }
  if (dss.task.list(g.block, { kind: 'scan', at: [g.x, g.y] }).length >= dss.cfg.scanSlots) {
    return { ok: false, reason: 'busy' };
  }
  const task = dss.task.add(g.block, { kind: 'scan', at: [g.x, g.y], days: dss.cfg.scanDays, data: { target } });
  return { ok: true, task };
};

// —— [P1] 升级到期（含修舱段）——

/**
 * [P1] 升级到期（upgrade 任务到期时调用）。定义的 upgrade.to 决定结果：
 *  - null：移除建筑（修好舱段＝腾出格子）。不返还、不发 unbuild、不受 noRemove 阻挡；
 *  - 类型 ID：原地换型——改 type、耐久取新类型的 hp、清掉停工原因 wear，容器、储电与作业保留。
 *    新类型未登记或 w、h、slots 与原类型不同 → console.error 并返回 false，不改任何状态。
 * 成功后 emit('buildupgrade', { block, x, y, type, to })（type 是升级前的类型）。
 * @param {{ block: string, x: number, y: number }} addr
 * @returns {boolean} 没有建筑、类型未登记、定义没写 upgrade 或是工地返回 false
 */
dss.build.finishUpgrade = function (addr) {
  const g = dss.build.get(addr);
  if (!g || !dss.build.known(g.type) || dss.build.field(g.type, 'upgrade') === null || !dss.build.isBuilt(addr)) {
    return false;
  }
  const to = dss.build.field(g.type, 'upgrade.to');
  if (to === null) {
    dss.grid.clear(g.block, g.x, g.y, dss.build.field(g.type, 'layer'));
  } else {
    const same = dss.build.known(to) && ['w', 'h', 'slots'].every((k) => dss.build.field(to, k) === dss.build.field(g.type, k));
    if (!same) {
      console.error('[dss.build] 升级的目标类型未登记或 w、h、slots 与原类型不同：' + g.type + ' → ' + String(to));
      return false;
    }
    g.obj.type = to;
    g.obj.hp = dss.build.field(to, 'hp');
    dss.build.setStop(g, 'wear', false);
  }
  dss.emit('buildupgrade', { block: g.block, x: g.x, y: g.y, type: g.type, to });
  return true;
};

// —— [P2] 自带储电（电网本棒不结算；这里只管单座建筑的 power 读写）——

/**
 * [P2] 充电：实收 min(amount, 定义的 powerCap − 当前储电)；实收大于 0 时 emit('buildcharge', { block, x, y, amount: 实收 })。
 * @param {{ block: string, x: number, y: number }} addr
 * @param {number} amount 非负整数（单位：电），否则 throw RangeError
 * @returns {number} 实收的电；没有建筑或 powerCap 为 0 时为 0
 */
dss.build.charge = function (addr, amount) {
  dss.build.checkAmount(amount, '电量');
  const g = dss.build.get(addr);
  if (!g) {
    return 0;
  }
  const got = Math.max(0, Math.min(amount, dss.build.field(g.type, 'powerCap') - g.obj.power));
  if (got > 0) {
    g.obj.power += got;
    dss.emit('buildcharge', { block: g.block, x: g.x, y: g.y, amount: got });
  }
  return got;
};

/**
 * [P2] 用电：取走 min(amount, 当前储电)，不发事件。
 * @param {{ block: string, x: number, y: number }} addr
 * @param {number} amount 非负整数（单位：电），否则 throw RangeError
 * @returns {number} 实际取到的电；没有建筑为 0
 */
dss.build.drain = function (addr, amount) {
  dss.build.checkAmount(amount, '电量');
  const g = dss.build.get(addr);
  if (!g) {
    return 0;
  }
  const got = Math.min(amount, g.obj.power);
  g.obj.power -= got;
  return got;
};

// —— [P2] 核心转移与拆区块 ——

/**
 * [P2] 在区块内转移虫洞核心（即时、免费；别的建筑不能挪）。容器与状态原样带走。
 * 检查顺序与 reason：
 *  1. 没有建筑 → 'no_building'；类型未登记或不是虫洞核心 → 'not_movable'
 *  2. 新位置几何上放不下（忽略自己原来的占格）→ 'blocked'（第 2、3 步见 fit）
 *  3. 新位置的格子标签不满足 requires、forbids、requiresAny → { reason: 'tags', missing, forbidden }
 * 执行：清旧位、把同一个状态对象写到新位；emit('buildmove', { block, type, from: [x, y], to: [nx, ny] })。
 * @param {{ block: string, x: number, y: number }} addr 虫洞核心
 * @param {number} nx 新的左上角
 * @param {number} ny 新的左上角
 * @returns {{ ok: true, addr: { block: string, x: number, y: number } }
 *         | { ok: false, reason: 'no_building'|'not_movable'|'blocked' }
 *         | { ok: false, reason: 'tags', missing: string[], forbidden: string[] }}
 */
dss.build.move = function (addr, nx, ny) {
  const g = dss.build.get(addr);
  if (!g) {
    return { ok: false, reason: 'no_building' };
  }
  if (!dss.build.known(g.type) || !dss.build.field(g.type, 'core')) {
    return { ok: false, reason: 'not_movable' };
  }
  const site = dss.build.fit(g.block, g.type, nx, ny, [g.x, g.y]);
  if (!site.ok) {
    return site;
  }
  const layer = dss.build.field(g.type, 'layer');
  const obj = dss.grid.clear(g.block, g.x, g.y, layer);
  dss.grid.put(g.block, nx, ny, dss.build.field(g.type, 'w'), dss.build.field(g.type, 'h'), obj, layer);
  dss.emit('buildmove', { block: g.block, type: g.type, from: [g.x, g.y], to: [nx, ny] });
  return { ok: true, addr: { block: g.block, x: nx, y: ny } };
};

/**
 * [P2] 拆除整个区块（两步式确认，没有销毁选项）：区块里每座建筑的返还（见 refund，作业不退）汇成一池，
 * 从池里付运费后经虫洞送进 to 指的虫洞核心，然后区块回到 available。
 * 检查顺序与 reason：
 *  1. 区块不是 open → 'not_open'
 *  2. 区块带标签 no_remove_block（判定走 dss.tag.match，包掉该标签的登记行即放开）→ 'protected'
 *  3. to 不是虫洞核心，或就在本区块 → 'bad_target'
 *  4. 池里的能量块不够付运费 → 'freight'；目标核心放不下 → 'no_room'（附放不下的清单 overflow）
 *  5. 没带 opts.confirm → 'confirm'（附清单 manifest：buildings 要拆的建筑、items 送到的物品、freight 运费；不改任何状态）
 * 执行：每座建筑 emit('unbuild', { …, via: 'block' })；正式运输（发 wormhole，purpose 'unbuild_block'）；dss.place.close(block)；
 * emit('blockremove', { block, to: to.block, items, freight })。
 * @param {string} block 要拆的区块
 * @param {{ block: string, x: number, y: number }} to 接收物品的虫洞核心（别的区块）
 * @param {{ confirm?: boolean }} [opts] confirm：确认执行
 * @returns {{ ok: true, items: Record<string, number>, freight: number }
 *         | { ok: false, reason: 'not_open'|'protected'|'bad_target'|'freight' }
 *         | { ok: false, reason: 'no_room', overflow: Record<string, number> }
 *         | { ok: false, reason: 'confirm', manifest: { buildings: Array<{ x: number, y: number, type: string }>, items: Record<string, number>, freight: number } }}
 */
dss.build.removeBlock = function (block, to, opts) {
  dss.build.checkAddr(to);
  if (typeof dss.place.close !== 'function') {
    throw new Error('[dss.build] removeBlock 需要 dss.place.close');
  }
  if (dss.place.state(block) !== 'open') {
    return { ok: false, reason: 'not_open' };
  }
  if (!dss.tag.match(dss.place.tags(block), { forbids: ['no_remove_block'] }).ok) {
    return { ok: false, reason: 'protected' };
  }
  if (to.block === block || !dss.wormhole.isCore(to)) {
    return { ok: false, reason: 'bad_target' };
  }
  const parts = dss.build.list({ block }).map((e) => ({ x: e.x, y: e.y, type: e.type, returned: dss.build.refund(e) }));
  const pool = dss.item.sum(parts.map((p) => p.returned));
  const energy = dss.cfg.energyItem;
  const freight = dss.wormhole.freight(block, to.block);
  const items = { ...pool };
  if ((pool[energy] || 0) > freight) {
    items[energy] = pool[energy] - freight;
  } else {
    delete items[energy];
  }
  const slots = Object.keys(pool).reduce((n, id) => n + Math.ceil(pool[id] / dss.item.stackOf(id)), 0);
  const src = { block, c: dss.item.container(slots) };
  dss.item.addMany(src.c, pool);
  // send 用核心地址报错，整块拆除对外统一报 bad_target。
  const rejection = (result) => result.reason === 'target_not_core' ? { ok: false, reason: 'bad_target' } : result;
  const dry = dss.wormhole.send(src, to, items, { purpose: 'unbuild_block', dryRun: true });
  if (!dry.ok) {
    return rejection(dry);
  }
  if (!(opts && opts.confirm)) {
    const buildings = parts.map((p) => ({ x: p.x, y: p.y, type: p.type }));
    return { ok: false, reason: 'confirm', manifest: { buildings, items, freight } };
  }
  for (const p of parts) {
    dss.emit('unbuild', { block, x: p.x, y: p.y, type: p.type, returned: p.returned, destroyed: {}, via: 'block' });
  }
  const sent = dss.wormhole.send(src, to, items, { purpose: 'unbuild_block' });
  if (!sent.ok) {
    return rejection(sent);
  }
  if (!dss.place.close(block)) {
    throw new Error('[dss.build] 物品已送达，但来源区块关闭失败：' + block);
  }
  dss.emit('blockremove', { block, to: to.block, items, freight });
  return { ok: true, items, freight };
};
