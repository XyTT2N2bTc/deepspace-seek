// @ts-check
// [模块职责] 块 C 地点，加载序号 3：地点登记（星区 → 恒星系 → 天体 → 区块）、地点标签逐级缺省、地板种类登记、区域（批量铺地板的矩形）、地形生成与缓存、运行期世界树（只存动过的节点）及地点状态转换。
// [公开接口]
//   dss.place.register/get/has/ids/set、dss.place.list(filter)、dss.place.surfaceCount(body)、dss.place.tags(id)
//   dss.place.generate(block)、dss.place.ground(block)、dss.place.clearGround()、dss.place.groundCache（Map：区块 id → 生成结果）
//   dss.place.world（运行期世界树，即存档树的 world）、dss.place.path(id)、dss.place.node(id)、dss.place.touch(id)、dss.place.state(id)
//   dss.place.reveal(id)、dss.place.open(id)、dss.place.close(id)、dss.place.serialize()、dss.place.deserialize(world)、dss.place.checkLayers(node)
//   dss.place.kinds、dss.place.states、dss.place.zones（合法枚举值）
//   dss.place.table、dss.floor.table、dss.area.table（三张登记表本体，register/get/has/ids/set 经它读写）、dss.place.tagsTrail（dss.place.tags 逐级向上时的在途 id，防 parent 成环）
//   单一入口（同一语义只走这里，tests/20-place.test.js 的邻接表门禁逐条核对）：
//     dss.place.need(id, caller, kind)（地点须已登记、须为某 kind）、dss.place.setState(id, to)（写状态并发 placestate）、
//     dss.place.isRecord(v)（普通对象判定）、dss.place.isTagList(v)（字符串数组判定）、dss.floor.checkRef(floor, where)（floor 写法校验）、
//     dss.place.clearGround()（清地形缓存）、dss.place.path(id)（登记链）
//   dss.floor.register/get/has/ids/set（地板种类；框架地板 plain）
//   dss.area.register/get/has/ids/set、dss.area.list(block)
//   cfg 键：stationBlockW、stationBlockH、planetBlockW、planetBlockH、blocksPerSize
//   事件：placestate { id, from, to }、placeopen { id }（本文件发出）
//   框架标签（本文件登记）：vacuum、low_gravity、station、rock、powered
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改数值/定义：在后加载的新文件里调 dss.place.set(id, '点路径', 新值)、dss.floor.set(…)、dss.area.set(…) 或同 ID 再 register 覆盖（三张表的 register 与 set 都会清空地形缓存）；
//   - 改行为：重赋值或包裹 dss.place.<函数>，例如做随机地形就包裹 dss.place.generate（须用固定种子，如区块 ID：生成层不存档，读档重算须一致），改地表区块数算法就重赋值 dss.place.surfaceCount（内部互调已全部经 dss 查找，覆盖即生效）；
//   - 加新的生成层：在 dss.layer 登记 generated 为真的层，再包裹 dss.place.generate 让返回值多带一个同名键（h 行 w 列）；
//   - 放开某个地块特征的限制：把该标签的登记行前后各插一行斜杠星号、星号斜杠包掉（未登记标签在谓词里当作不存在）；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
//   - 地板只由 generate 写入：本文件没有、也不要加放地板或拆地板的函数（六轮依据 9）；要换某片地板就登记一个区域。
// [本棒未写的档] 无（P0/P1/P2 全完成）。
// 载入期只做定义与登记，不碰 document、window、localStorage、requestAnimationFrame（final/interfaces.md §1 第 5 条）。

globalThis.dss = globalThis.dss || {};
dss.place = dss.place || {};
dss.floor = dss.floor || {};
dss.area = dss.area || {};

// —— 全局规则键（每键一行；框架函数在运行期才读）——
dss.cfg.stationBlockW = 58;
dss.cfg.stationBlockH = 48;
dss.cfg.planetBlockW = 128;
dss.cfg.planetBlockH = 128;
dss.cfg.blocksPerSize = 2;

/** 地点的四种 kind，自上而下：下标即层级，下一级的 parent 必须是上一级。 */
dss.place.kinds = [
  'sector',
  'system',
  'body',
  'block',
];

/** 地点的三种状态：隐藏（未扫描）、可开（已揭示）、已开。 */
dss.place.states = [
  'hidden',
  'available',
  'open',
];

/** 区块的两种 zone：地表区块、轨道空间站区块；只决定缺省尺寸。 */
dss.place.zones = [
  'surface',
  'orbit',
];

/** @type {Map<string, { floor: Array<Array<string | null>> }>} 生成层缓存：区块 id → dss.place.generate 的结果；不存档 */
dss.place.groundCache = new Map();

/**
 * 清空全部地形缓存。地点、区域、地板种类三张表的 register 与 set 都会调用；后人改了影响地形的别的东西时也调它。
 * @returns {void}
 */
dss.place.clearGround = function () {
  dss.place.groundCache = new Map();
};

/**
 * 是否是字符串数组（唯一入口）。地点与地板种类的 tags、dss.layer.match 的 layers 与规则各键共用。
 * @param {any} v
 * @returns {boolean}
 */
dss.place.isTagList = function (v) {
  return Array.isArray(v) && v.every((t) => typeof t === 'string');
};

/**
 * 是否是普通对象（唯一入口）：非 null、非数组的对象。定义、建筑状态、世界树的判定共用。
 * @param {any} v
 * @returns {boolean}
 */
dss.place.isRecord = function (v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
};

/**
 * 取已登记地点的定义（「地点须已登记」「须为某 kind」的唯一校验入口）。
 * @param {string} id 地点 id
 * @param {string} caller 调用方全名，如 'dss.place.reveal'；报错消息以其模块为前缀（[dss.place] reveal …）
 * @param {string} [kind] 给了就还要求是这种 kind（sector/system/body/block）
 * @returns {any} 地点定义
 * 给了 kind 而 id 未登记或不是该 kind：throw TypeError；没给 kind 而 id 未登记：throw Error。
 */
dss.place.need = function (id, caller, kind) {
  const def = dss.place.get(id);
  if (def && (kind === undefined || def.kind === kind)) {
    return def;
  }
  const cut = caller.lastIndexOf('.');
  const who = '[' + caller.slice(0, cut) + '] ' + caller.slice(cut + 1);
  if (kind === undefined) {
    throw new Error(who + ' 的地点未登记：' + String(id));
  }
  throw new TypeError(who + ' 须为已登记的 ' + kind + '：' + String(id));
};

/** 地点登记表本体；dss.place.register 等经它读写。 */
dss.place.table = dss.place.table || dss.registry('place', { state: 'hidden', pos: [0, 0] }, { onSet: function () { dss.place.clearGround(); } });

/** 地板种类登记表本体；dss.floor.register 等经它读写。 */
dss.floor.table = dss.floor.table || dss.registry('floor', {}, { onSet: function () { dss.place.clearGround(); } });

/** 区域登记表本体；dss.area.register 等经它读写。 */
dss.area.table = dss.area.table || dss.registry('area', {}, { onSet: function () { dss.place.clearGround(); } });

// —— 地点登记（final/interfaces.md §7.1）——

/**
 * 登记一个地点（一行一条）。登记时不检查上级是否存在（允许乱序），touch 时才查。
 * @param {string} id snake_case
 * @param {{ kind: 'sector'|'system'|'body'|'block', parent: string|null, name?: string, state?: 'hidden'|'available'|'open', pos?: [number, number], tags?: string[], size?: number, zone?: 'surface'|'orbit', w?: number, h?: number, floor?: string|null }} def
 *   kind：星区 / 恒星系 / 天体 / 区块；parent：sector 为 null，其余为上一级的 id；state 缺省 'hidden'；pos 缺省 [0, 0]；
 *   tags：写了（含 []）＝本地点声明的标签，不写＝沿用上级；
 *   仅 body：size 天体尺寸，缺省 1；
 *   仅 block：zone 缺省 'surface'；w、h 不写则运行期按 zone 取 dss.cfg 的缺省尺寸；floor 整块先铺的地板种类，缺省 'plain'，null＝先不铺（只有区域铺到的格子有地板）。
 *   允许任意附加字段。
 * @returns {any} 存入的定义
 * kind、state、zone 不是合法值，tags 不是字符串数组，floor 既不是字符串也不是 null，天体的 size 或区块的 w、h 写了却不是正整数：throw TypeError。
 */
dss.place.register = function (id, def) {
  if (!dss.place.isRecord(def)) {
    throw new TypeError('[dss.place] 定义须为对象：' + String(id));
  }
  if (!dss.place.kinds.includes(def.kind)) {
    throw new TypeError('[dss.place] kind 须为 sector/system/body/block：' + String(id));
  }
  if (def.state !== undefined && !dss.place.states.includes(def.state)) {
    throw new TypeError('[dss.place] state 须为 hidden/available/open：' + String(id));
  }
  if (def.tags !== undefined && !dss.place.isTagList(def.tags)) {
    throw new TypeError('[dss.place] tags 须为字符串数组：' + String(id));
  }
  const counts = def.kind === 'body' ? ['size'] : (def.kind === 'block' ? ['w', 'h'] : []);
  for (const k of counts) {
    if (def[k] !== undefined && !(Number.isInteger(def[k]) && def[k] > 0)) {
      throw new TypeError('[dss.place] ' + k + ' 须为正整数：' + String(id));
    }
  }
  const d = { ...def };
  if (def.kind === 'body' && def.size === undefined) {
    d.size = 1;
  }
  if (def.kind === 'block') {
    if (def.zone === undefined) {
      d.zone = 'surface';
    } else if (!dss.place.zones.includes(def.zone)) {
      throw new TypeError('[dss.place] zone 须为 surface/orbit：' + String(id));
    }
    if (def.floor === undefined) {
      d.floor = 'plain';
    } else {
      dss.floor.checkRef(def.floor, '[dss.place] 地点 ' + String(id));
    }
  }
  const out = dss.place.table.register(id, d);
  dss.place.clearGround();
  return out;
};

/**
 * @param {string} id
 * @returns {any} 地点定义，未登记为 undefined
 */
dss.place.get = function (id) {
  return dss.place.table.get(id);
};

/**
 * @param {string} id
 * @returns {boolean} 是否已登记
 */
dss.place.has = function (id) {
  return dss.place.table.has(id);
};

/**
 * @returns {string[]} 按首次登记顺序的地点 ID
 */
dss.place.ids = function () {
  return dss.place.table.ids();
};

/**
 * 改已登记地点的一个键（只在载入期用）；会清空地形缓存。不重跑 register 的校验。
 * @param {string} id
 * @param {string} path 点路径
 * @param {any} value
 * @returns {void}
 */
dss.place.set = function (id, path, value) {
  dss.place.table.set(id, path, value);
};

/**
 * 按条件列出已登记地点 id（登记顺序）。filter 里写了的键都须与定义里的同名键相等。
 * @param {{ kind?: string, parent?: string, zone?: string }} [filter] 不给＝全部
 * @returns {string[]}
 */
dss.place.list = function (filter) {
  const f = filter || {};
  const keys = Object.keys(f).filter((k) => f[k] !== undefined);
  return dss.place.ids().filter((id) => {
    const def = dss.place.get(id);
    return keys.every((k) => def[k] === f[k]);
  });
};

/**
 * 天体的地表区块数：定义里的 size × dss.cfg.blocksPerSize。只给数，地表区块仍由内容逐个 register。后人改算法：重赋值本函数。
 * @param {string} body 天体 id；未登记或不是 body throw TypeError
 * @returns {number} 非负整数
 */
dss.place.surfaceCount = function (body) {
  const def = dss.place.need(body, 'dss.place.surfaceCount', 'body');
  return def.size * dss.cfg.blocksPerSize;
};

/** @type {string[]} dss.place.tags 正在逐级向上取上级标签的地点 id（防 parent 成环）；每次调用结束（含抛错）即退回原样，不存档 */
dss.place.tagsTrail = [];

/**
 * 地点的生效标签：定义写了 tags 键就返回它的拷贝；没写则逐级取上级的生效标签；到顶或上级未登记为 []。
 * 取「替换」不取「合并」：下级写了就不再并上上级的。派生值，不存档。
 * @param {string} id 未登记 throw Error
 * @returns {string[]}
 * 逐级向上时 parent 成环（登记不检查上级，写错了才会有）：throw Error。
 */
dss.place.tags = function (id) {
  const def = dss.place.need(id, 'dss.place.tags');
  if (Array.isArray(def.tags)) {
    return def.tags.slice();
  }
  if (typeof def.parent !== 'string' || !dss.place.has(def.parent)) {
    return [];
  }
  const trail = dss.place.tagsTrail;
  if (trail.includes(id)) {
    throw new Error('[dss.place] tags 逐级取上级时 parent 成环：' + trail.concat(id).join(' → '));
  }
  trail.push(id);
  try {
    // 仍经 dss.place.tags 查找上级：后人包裹本函数时，下级沿用到的也是包裹后的结果
    return dss.place.tags(def.parent);
  } finally {
    trail.pop();
  }
};

// —— 地板种类（final/interfaces.md §7.1）——

/**
 * 校验「铺哪种地板」的写法（唯一入口）：须为地板种类 id（字符串）或 null（没有地板）。不检查该地板种类是否已登记。
 * 区块定义的 floor、区域定义的 floor 与生成地形时的复查共用。
 * @param {any} floor
 * @param {string} where 报错消息的开头，如 '[dss.area] 区域 sp'
 * @returns {void}
 * 既不是字符串也不是 null：throw TypeError。
 */
dss.floor.checkRef = function (floor, where) {
  if (floor !== null && typeof floor !== 'string') {
    throw new TypeError(where + ' 的 floor 须为地板种类 id 或 null');
  }
};

/**
 * 登记一种地板（一行一条）。地板不可拆毁，没有放地板、拆地板的入口：格子上是哪种地板只由 dss.place.generate 决定。
 * @param {string} id snake_case
 * @param {{ name?: string, tags?: string[], sprite?: string }} def
 *   tags：写了（含 []）＝这种地板声明的地块特征；不写＝格子沿用区块、天体的标签。sprite：PNG 路径表键。
 *   允许任意附加字段（如 yields 供采矿机读，本文件不读不校验）。
 * @returns {any} 存入的定义
 * tags 不是字符串数组：throw TypeError。
 */
dss.floor.register = function (id, def) {
  if (def && def.tags !== undefined && !dss.place.isTagList(def.tags)) {
    throw new TypeError('[dss.floor] tags 须为字符串数组：' + String(id));
  }
  const out = dss.floor.table.register(id, def);
  dss.place.clearGround();
  return out;
};

/**
 * @param {string} id
 * @returns {any} 地板种类定义，未登记为 undefined
 */
dss.floor.get = function (id) {
  return dss.floor.table.get(id);
};

/**
 * @param {string} id
 * @returns {boolean} 是否已登记
 */
dss.floor.has = function (id) {
  return dss.floor.table.has(id);
};

/**
 * @returns {string[]} 按首次登记顺序的地板种类 ID
 */
dss.floor.ids = function () {
  return dss.floor.table.ids();
};

/**
 * 改已登记地板种类的一个键（只在载入期用）；会清空地形缓存。
 * @param {string} id
 * @param {string} path 点路径
 * @param {any} value
 * @returns {void}
 */
dss.floor.set = function (id, path, value) {
  dss.floor.table.set(id, path, value);
};

// —— 区域（final/interfaces.md §7.5）：地图生成用的批量铺地板工具，不存档 ——

/**
 * 登记一个区域（一行一条）：区块里的一个矩形，生成地形时把矩形内的格子改成 floor 这种地板。
 * 区域可重叠，后登记的覆盖先登记的。登记时不检查区块与矩形，generate 时才查。
 * @param {string} id snake_case
 * @param {{ block: string, x: number, y: number, w: number, h: number, floor: string|null, name?: string }} def
 *   block：所在区块 id；x、y：矩形左上角；w、h：宽高，正整数；floor：铺的地板种类 id，null＝改为没有地板。允许任意附加字段。
 * @returns {any} 存入的定义
 * floor 既不是字符串也不是 null：throw TypeError。
 */
dss.area.register = function (id, def) {
  if (!dss.place.isRecord(def)) {
    throw new TypeError('[dss.area] 定义须为对象：' + String(id));
  }
  dss.floor.checkRef(def.floor, '[dss.area] 区域 ' + String(id));
  const out = dss.area.table.register(id, def);
  dss.place.clearGround();
  return out;
};

/**
 * @param {string} id
 * @returns {any} 区域定义，未登记为 undefined
 */
dss.area.get = function (id) {
  return dss.area.table.get(id);
};

/**
 * @param {string} id
 * @returns {boolean} 是否已登记
 */
dss.area.has = function (id) {
  return dss.area.table.has(id);
};

/**
 * @returns {string[]} 按首次登记顺序的区域 ID
 */
dss.area.ids = function () {
  return dss.area.table.ids();
};

/**
 * 改已登记区域的一个键（只在载入期用）；会清空地形缓存。
 * @param {string} id
 * @param {string} path 点路径
 * @param {any} value
 * @returns {void}
 */
dss.area.set = function (id, path, value) {
  dss.area.table.set(id, path, value);
};

/**
 * @param {string} block 区块 id
 * @returns {string[]} 该区块登记的区域 id（登记顺序）；没有为 []
 */
dss.area.list = function (block) {
  return dss.area.ids().filter((id) => dss.area.get(id).block === block);
};

// —— 地形生成与缓存（final/interfaces.md §7.1）——

/**
 * 地形生成入口：生成区块的全部生成层。不 touch、不改状态，同一份登记下结果恒同（每次返回新对象）。
 * R1 只有 floor 层：h 行 w 列，floor[y][x] 为地板种类 id 或 null（没有地板：不可选取、不可建造、化身走不进，和出界一样）。
 * 先整块填区块定义的 floor（缺省 'plain'；null 则全为 null），再按登记顺序套用本区块各区域，后登记的覆盖先登记的。
 * 后人做随机地形须用固定种子（如区块 ID）：生成层不存档，读档重算须保持一致。
 * @param {string} block 区块 id；未登记或不是 block throw TypeError
 * @returns {{ floor: Array<Array<string | null>> }}
 * 区域的 x、y、w、h 不是整数、w 或 h 小于 1、或矩形越出区块：throw RangeError。
 */
dss.place.generate = function (block) {
  const size = dss.grid.size(block);
  const def = dss.place.get(block);
  /** @type {Array<Array<string | null>>} */
  const floor = dss.grid.sheet(block, def.floor === undefined ? 'plain' : def.floor);
  for (const id of dss.area.list(block)) {
    const a = dss.area.get(id);
    dss.grid.checkRect(a.x, a.y, a.w, a.h, '[dss.place] 区域 ' + id);
    if (a.x < 0 || a.y < 0 || a.x + a.w > size.w || a.y + a.h > size.h) {
      throw new RangeError('[dss.place] 区域的矩形越出区块：' + id + ' → ' + block);
    }
    dss.floor.checkRef(a.floor, '[dss.place] 区域 ' + id);
    for (let y = a.y; y < a.y + a.h; y += 1) {
      for (let x = a.x; x < a.x + a.w; x += 1) {
        floor[y][x] = a.floor;
      }
    }
  }
  return { floor };
};

/**
 * 生成层的缓存读取：首次调 dss.place.generate(block) 填缓存并冻结，之后 O(1) 返回同一个只读对象。不 touch。
 * 地点、区域、地板种类三张表的 register 或 set 调用时缓存全部清空（区块缺省尺寸的 cfg 键在运行期改了要自己调 dss.place.clearGround()）。
 * 读单格地板一律经 dss.grid.get(block, x, y, 'floor')。
 * @param {string} block 区块 id；未登记或不是 block throw TypeError
 * @returns {{ floor: Array<Array<string | null>> }}
 */
dss.place.ground = function (block) {
  const cache = dss.place.groundCache;
  const hit = cache.get(block);
  if (hit) {
    return hit;
  }
  const made = dss.place.generate(block);
  for (const k of Object.keys(made)) {
    made[k].forEach((row) => Object.freeze(row));
    Object.freeze(made[k]);
  }
  Object.freeze(made);
  cache.set(block, made);
  return made;
};

// —— 状态与世界树（final/interfaces.md §4、§7.2）——

/** @type {{ children: Record<string, any> }} 运行期世界树，即存档树的 world：只含动过（touch 过）的节点 */
dss.place.world = { children: {} };

/**
 * 从星区到 id 的登记链（自上而下的 id 列表）。不读世界树。
 * @param {string} id
 * @returns {string[] | null} id 未登记、上级缺失或 kind 层级不符（sector → system → body → block，sector 的 parent 须为 null）时为 null
 */
dss.place.path = function (id) {
  let cur = dss.place.get(id);
  if (!cur) {
    return null;
  }
  let rank = dss.place.kinds.indexOf(cur.kind);
  if (rank < 0) {
    return null;
  }
  const out = [id];
  while (rank > 0) {
    const up = typeof cur.parent === 'string' ? dss.place.get(cur.parent) : undefined;
    if (!up || dss.place.kinds.indexOf(up.kind) !== rank - 1) {
      return null;
    }
    out.unshift(up.id);
    cur = up;
    rank -= 1;
  }
  if (cur.parent !== null && cur.parent !== undefined) {
    return null;
  }
  return out;
};

/**
 * [P0] 运行期节点；只读，不创建。
 * @param {string} id
 * @returns {any} PlaceNode 或 BlockNode；没动过（或登记链不成立）返回 undefined
 */
dss.place.node = function (id) {
  const path = dss.place.path(id);
  if (!path) {
    return undefined;
  }
  let n = dss.place.world;
  for (const pid of path) {
    if (!n.children || !Object.prototype.hasOwnProperty.call(n.children, pid)) {
      return undefined;
    }
    n = n.children[pid];
  }
  return n;
};

/**
 * [P0] 取或创建节点（连同缺失的祖先）。新节点为 { state: 登记的初始状态, children: {} }，区块节点另带 layers: {}。
 * 只在改地点状态、放建筑、排任务时调用；只读查询不得调用（final/interfaces.md §4 规则 2）。
 * @param {string} id id 未登记、上级缺失或 kind 层级不符 throw Error
 * @returns {any} PlaceNode 或 BlockNode
 */
dss.place.touch = function (id) {
  const path = dss.place.path(id);
  if (!path) {
    throw new Error('[dss.place] touch 的地点未登记、上级缺失或 kind 层级不符：' + String(id));
  }
  let n = dss.place.world;
  for (const pid of path) {
    if (!n.children) {
      n.children = {};
    }
    if (!Object.prototype.hasOwnProperty.call(n.children, pid)) {
      const def = dss.place.get(pid);
      /** @type {any} */
      const made = { state: def.state, children: {} };
      if (def.kind === 'block') {
        made.layers = {};
      }
      n.children[pid] = made;
    }
    n = n.children[pid];
  }
  return n;
};

/**
 * [P0] 地点当前状态：节点有就取节点的，否则取登记的初始状态。不 touch。
 * @param {string} id 未登记 throw Error
 * @returns {'hidden'|'available'|'open'}
 */
dss.place.state = function (id) {
  const def = dss.place.need(id, 'dss.place.state');
  const n = dss.place.node(id);
  return n ? n.state : def.state;
};

/**
 * 写地点状态的唯一入口：touch 该地点，把节点的 state 改为 to，再发 placestate { id, from, to }（from 为改之前的状态）。
 * 不做任何前提检查：能不能转由 dss.place.reveal、open、close 各自判；后人加新的状态转换也经它写。
 * @param {string} id 未登记、上级缺失或 kind 层级不符 throw Error
 * @param {'hidden'|'available'|'open'} to
 * @returns {void}
 */
dss.place.setState = function (id, to) {
  const from = dss.place.state(id);
  dss.place.touch(id).state = to;
  dss.emit('placestate', { id, from, to });
};

/**
 * [P1] 揭示：区块 hidden → available。只做状态转换，不查扫描阵列、不收费、不计时（扫描的前提由 dss.build.scan 判）；
 * 由 E 的 scan 任务到期时调用，剧情与测试可直接调用。
 * 成功：touch，state 置 'available'，发 placestate { id, from: 'hidden', to: 'available' }。
 * @param {string} id 区块 id；未登记或不是 block throw TypeError
 * @returns {boolean} state 不是 'hidden' 返回 false、什么都不变
 */
dss.place.reveal = function (id) {
  dss.place.need(id, 'dss.place.reveal', 'block');
  if (dss.place.state(id) !== 'hidden') {
    return false;
  }
  dss.place.setState(id, 'available');
  return true;
};

/**
 * [P0] 开区块的状态转换：available → open。只由 D 在虫洞核心建成时调用（dss.build.finish），本函数不收费。
 * 守不变量（已开的区块恰有一座虫洞核心）：state 不是 'available' 或 dss.wormhole.coreOf(id) 为 null（给不出核心，含 undefined）时返回 false、什么都不变。
 * 成功：touch，state 置 'open'，先发 placestate { id, from: 'available', to: 'open' }，再发 placeopen { id }。
 * @param {string} id 未登记 throw Error
 * @returns {boolean}
 */
dss.place.open = function (id) {
  if (dss.place.state(id) !== 'available' || !dss.wormhole.coreOf(id)) {
    return false;
  }
  dss.place.setState(id, 'open');
  dss.emit('placeopen', { id });
  return true;
};

/**
 * [P2] 拆区块的状态转换：open → available。只由 D 的 dss.build.removeBlock 清空区块后调用。
 * 重置节点（final/interfaces.md §4 规则 8）：state 置 'available'、layers 置 {}，删掉除 state、children、layers 以外的全部键（含 tasks、lasers 与后人加的键），
 * 节点本身留着（记着这块已揭示）。随后发 placestate { id, from: 'open', to: 'available' }。
 * @param {string} id 区块 id；未登记或不是 block throw TypeError
 * @returns {boolean} state 不是 'open' 返回 false、什么都不变
 */
dss.place.close = function (id) {
  dss.place.need(id, 'dss.place.close', 'block');
  if (dss.place.state(id) !== 'open') {
    return false;
  }
  const n = dss.place.touch(id);
  for (const k of Object.keys(n)) {
    if (k !== 'state' && k !== 'children' && k !== 'layers') {
      delete n[k];
    }
  }
  n.layers = {};
  // 先清节点再改状态：placestate 的处理函数看到的是已经清空的区块
  dss.place.setState(id, 'available');
  return true;
};

/**
 * [P0] 运行期世界树的深拷贝（JSON 往返），只含动过的节点；地板层是生成层，不在里面。
 * @returns {{ children: Record<string, any> }}
 */
dss.place.serialize = function () {
  return JSON.parse(JSON.stringify(dss.place.world));
};

/**
 * 检查一棵（子）树里各区块的存档层矩阵是否与登记尺寸一致（h 行 w 列）；不一致的每个区块每层 console.warn 一次，不修补。
 * 未登记的地点跳过（节点留着不动）。未登记的层（如登记行被包掉）矩阵原样保留、不读也不查尺寸，经 dss.layer.known 按 layer:<id> 告警一次（final/interfaces.md §1 第 11 条）。
 * @param {{ children?: Record<string, any> }} node 世界树根或任一节点
 * @returns {void}
 */
dss.place.checkLayers = function (node) {
  for (const id of Object.keys(node.children || {})) {
    const child = node.children[id];
    if (child === null || typeof child !== 'object') {
      continue;
    }
    const def = dss.place.get(id);
    if (def && def.kind === 'block' && child.layers) {
      const size = dss.grid.size(id);
      for (const layer of Object.keys(child.layers)) {
        if (!dss.layer.known(layer)) {
          continue;
        }
        const m = child.layers[layer];
        const fits = Array.isArray(m) && m.length === size.h && m.every((row) => Array.isArray(row) && row.length === size.w);
        if (!fits) {
          console.warn('[dss.place] 存档里的层矩阵与登记尺寸不符，不修补：' + id + ' ' + layer);
        }
      }
    }
    dss.place.checkLayers(child);
  }
};

/**
 * [P0] 用存档里的世界树替换运行期世界树（深拷贝，之后再改传入的对象不影响运行期）。
 * 层矩阵行列数与登记不一致时不修补，只 console.warn（见 dss.place.checkLayers）。
 * @param {{ children: Record<string, any> } | undefined} world undefined（或 null）＝清空世界树（新开局）
 * @returns {void}
 * world 不是对象：throw TypeError。
 */
dss.place.deserialize = function (world) {
  if (world === undefined || world === null) {
    dss.place.world = { children: {} };
    return;
  }
  if (!dss.place.isRecord(world)) {
    throw new TypeError('[dss.place] deserialize 的世界树须为对象');
  }
  const copy = JSON.parse(JSON.stringify(world));
  if (copy.children === null || typeof copy.children !== 'object') {
    copy.children = {};
  }
  dss.place.world = copy;
  dss.place.checkLayers(copy);
};

// —— 框架标签与框架地板（每个一行；final/interfaces.md §7.1）——
// 地块特征写在地板种类、区块或天体的 tags 上；powered 是区块级标记（整块默认电网覆盖）。本棒只做无大气天体。
dss.tag.register('vacuum', { name: '真空' });
dss.tag.register('low_gravity', { name: '低重力' });
dss.tag.register('station', { name: '空间站内部' });
dss.tag.register('rock', { name: '岩石地表' });
dss.tag.register('powered', { name: '电网整块覆盖' });
// plain 不写 tags：铺它的格子沿用区块、天体的标签。
dss.floor.register('plain', { name: '地面' });
