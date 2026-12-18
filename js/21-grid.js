// @ts-check
// [模块职责] 块 C 网格与层，加载序号 4：层登记（地板层是生成层，建筑层是存档层）、按层读写区块里的格子（左上角存状态、其余占格存坐标指针）、同层互斥、格子标签与矩形标签谓词。
// [公开接口]
//   dss.layer.register/get/has/ids/set、dss.layer.table（层登记表本体）、dss.layer.tagsAt(block, layer, x, y)、dss.layer.match(block, layers, x, y, w, h, rule)
//   dss.grid.size(block)、dss.grid.layerOf(layer, saved)、dss.grid.inside(block, x, y)、dss.grid.hasFloor(block, x, y)
//   dss.grid.get(block, x, y, layer)（唯一按格读层入口）、dss.grid.at(block, x, y, layer)
//   dss.grid.canPlace(block, x, y, w, h, opts)、dss.grid.put(block, x, y, w, h, obj, layer)、dss.grid.clear(block, x, y, layer)
//   dss.grid.each(block, fn, layer)、dss.grid.passable(block, x, y)、dss.grid.distance(x1, y1, x2, y2)
//   单一入口（同一语义只走这里，tests/20-place.test.js 的邻接表门禁逐条核对）：
//     dss.layer.known(id)（未登记的层当作不存在并告警一次）、
//     dss.layer.need(id)（层须已登记）、dss.grid.layerOf(layer, saved)（layer 参数解析）、dss.layer.union(into, tags)（标签去重并入）、
//     dss.grid.checkRect(x, y, w, h, where)（矩形参数校验）、dss.grid.sheet(block, fill)（h 行 w 列的新矩阵）、
//     dss.grid.matrix(block, layer)（读存档层矩阵）、dss.grid.hasFloor(block, x, y)（有没有地板）
//   层标签与层（本文件登记）：标签 floor、building；层 floor（生成层）、building（存档层）
//   本文件不发事件、没有 cfg 键（区块缺省尺寸的 cfg 键在 js/20-place.js）
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 加一层（如管线层）：在后加载的新文件里写两行 dss.tag.register('pipe', { name: '管线层' }); 与 dss.layer.register('pipe', { tag: 'pipe' });，之后 dss.grid.* 的 layer 参数传 'pipe' 即可，矩阵在首次 put 时才建、不同层互不占位；
//   - 放开同层互斥（同一层同一格可叠放）：把该层层标签的登记行前后各插一行斜杠星号、星号斜杠包掉；
//   - 改定义：dss.layer.set(id, '点路径', 新值) 或同 ID 再 register 覆盖；
//   - 改行为：重赋值或包裹 dss.grid.<函数>、dss.layer.<函数>（内部互调已全部经 dss 查找，覆盖即生效）；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
//   - 没有地板的格子（dss.grid.get(block, x, y, 'floor') 为 null）与出界同等处理；生成层不能经本文件写，地板只由 dss.place.generate 写入。
//   - 画面棒查一格：get(…, 'floor') 为 null 或 undefined＝太空或出界；at(…) 非 null＝按建筑画；否则按地板画。
// [本棒未写的档] 无（P0 全完成；本文件无 P1/P2）。
// 载入期只做定义与登记，不碰 document、window、localStorage、requestAnimationFrame（final/interfaces.md §1 第 5 条）。
// 运行期依赖：dss.place.need/ground/node/touch/tags/isRecord/isTagList、dss.floor.get（js/20-place.js）、dss.tag.match、dss.warnOnce（js/00-core.js）、dss.build.field（js/40-build.js，只在读存档层格子标签时）。

globalThis.dss = globalThis.dss || {};
dss.layer = dss.layer || {};
dss.grid = dss.grid || {};

// —— 层登记（final/interfaces.md §7.6）——

/** 层登记表本体；dss.layer.register 等经它读写。 */
dss.layer.table = dss.layer.table || dss.registry('layer', { generated: false });

/**
 * 登记一个层（一行一条）。
 * @param {string} id 层名，如 'floor'
 * @param {{ tag: string, generated?: boolean, name?: string }} def
 *   tag：层标签，这一层的每件内容都带它，同层互斥靠它判定；
 *   generated：true＝生成层（只由 dss.place.generate 写入、不存档）；false（缺省）＝存档层（存在区块节点的 layers[id]，首次 put 才建矩阵）。
 *   允许任意附加字段。
 * @returns {any} 存入的定义
 * tag 不是非空字符串：throw TypeError。
 */
dss.layer.register = function (id, def) {
  if (def === null || typeof def !== 'object' || typeof def.tag !== 'string' || def.tag === '') {
    throw new TypeError('[dss.layer] 层须写层标签 tag（字符串）：' + String(id));
  }
  return dss.layer.table.register(id, def);
};

/**
 * @param {string} id
 * @returns {any} 层定义，未登记为 undefined
 */
dss.layer.get = function (id) {
  return dss.layer.table.get(id);
};

/**
 * @param {string} id
 * @returns {boolean} 是否已登记
 */
dss.layer.has = function (id) {
  return dss.layer.table.has(id);
};

/**
 * @returns {string[]} 按首次登记顺序的层 ID
 */
dss.layer.ids = function () {
  return dss.layer.table.ids();
};

/**
 * 改已登记层的一个键（只在载入期用）。
 * @param {string} id
 * @param {string} path 点路径
 * @param {any} value
 * @returns {void}
 */
dss.layer.set = function (id, path, value) {
  dss.layer.table.set(id, path, value);
};

/**
 * 层是否已登记（「未登记的层当作不存在」的唯一入口）：未登记时 dss.warnOnce('layer:' + id, …) 告警一次并返回 false（final/interfaces.md §1 第 11 条）。
 * dss.layer.match（未登记的层不提供标签）与读档检查 dss.place.checkLayers（存档里该层的矩阵原样保留不读）共用。
 * @param {string} id 层 id
 * @returns {boolean}
 */
dss.layer.known = function (id) {
  if (dss.layer.has(id)) {
    return true;
  }
  dss.warnOnce('layer:' + id, '[dss.layer] 层未登记，当作不存在（不提供标签；存档里该层的矩阵原样保留不读）：' + id);
  return false;
};

/**
 * 取已登记层的定义（「层须已登记」的唯一校验入口）。
 * @param {string} id 层 id
 * @returns {any} 层定义（带 id、tag、generated）
 * 层未登记：throw Error。
 */
dss.layer.need = function (id) {
  const def = dss.layer.get(id);
  if (!def) {
    throw new Error('[dss.layer] 层未登记：' + String(id));
  }
  return def;
};

/**
 * 把 tags 里 into 还没有的标签按顺序接到 into 末尾（标签去重并入的唯一入口）。原地改 into。
 * @param {string[]} into
 * @param {string[]} tags
 * @returns {string[]} into 本身
 */
dss.layer.union = function (into, tags) {
  for (const t of tags) {
    if (!into.includes(t)) {
      into.push(t);
    }
  }
  return into;
};

// —— 网格（final/interfaces.md §7.3）——

/**
 * 区块的登记尺寸：定义里写了 w、h 就用它，没写按 zone 取 dss.cfg.stationBlockW/H（orbit）或 planetBlockW/H（surface）。
 * @param {string} block 区块 id；未登记或不是 block throw TypeError
 * @returns {{ w: number, h: number }}
 */
dss.grid.size = function (block) {
  const def = dss.place.need(block, 'dss.grid.size', 'block');
  const orbit = def.zone === 'orbit';
  return {
    w: def.w === undefined ? (orbit ? dss.cfg.stationBlockW : dss.cfg.planetBlockW) : def.w,
    h: def.h === undefined ? (orbit ? dss.cfg.stationBlockH : dss.cfg.planetBlockH) : def.h,
  };
};

/**
 * 解析各函数的 layer 参数：不给＝'building'；须为已登记的层。
 * @param {string} [layer]
 * @param {boolean} [saved] 为真时还要求是存档层（生成层不能经网格写，也没有建筑可查）
 * @returns {any} 层定义（带 id、tag、generated）
 * 层未登记，或 saved 为真而该层是生成层：throw Error。
 */
dss.grid.layerOf = function (layer, saved) {
  const def = dss.layer.need(layer === undefined ? 'building' : layer);
  if (saved && def.generated) {
    throw new Error('[dss.grid] 生成层只由地图生成写入，不能按存档层读写：' + def.id);
  }
  return def;
};

/**
 * 校验矩形参数（唯一入口）：x、y、w、h 须为整数且 w、h 不小于 1。不管是否越界。
 * dss.grid.canPlace、dss.layer.match 与生成地形时套用区域共用。
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {string} where 报错消息的开头，如 '[dss.grid] canPlace'
 * @returns {void}
 * 不合格：throw RangeError。
 */
dss.grid.checkRect = function (x, y, w, h, where) {
  if (![x, y, w, h].every((n) => Number.isInteger(n)) || w < 1 || h < 1) {
    throw new RangeError(where + ' 的 x、y、w、h 须为整数且 w、h 不小于 1');
  }
};

/**
 * 按区块登记尺寸新建一张 h 行 w 列、每格都是 fill 的矩阵（唯一入口）。生成地板层与首次建存档层矩阵共用。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {any} fill 每格的初值（各格共用同一个值，只传 null 或字符串这类不可变值）
 * @returns {any[][]}
 */
dss.grid.sheet = function (block, fill) {
  const size = dss.grid.size(block);
  const rows = [];
  for (let y = 0; y < size.h; y += 1) {
    rows.push(new Array(size.w).fill(fill));
  }
  return rows;
};

/**
 * 读区块某个存档层的矩阵（唯一入口）。只读：不 touch、不创建。
 * @param {string} block 区块 id
 * @param {string} layer 存档层 id（调用方已经 dss.grid.layerOf 解析过）
 * @returns {any[][] | undefined} 区块没动过或该层矩阵还没建为 undefined
 */
dss.grid.matrix = function (block, layer) {
  const node = dss.place.node(block);
  return node && node.layers ? node.layers[layer] : undefined;
};

/**
 * (x, y) 是否是区块界内的整数格。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
dss.grid.inside = function (block, x, y) {
  const size = dss.grid.size(block);
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < size.w && y < size.h;
};

/**
 * 这一格是否在界内且有地板。没有地板的格子与出界同等处理：不可选取、不可建造、化身走不进。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
dss.grid.hasFloor = function (block, x, y) {
  return typeof dss.grid.get(block, x, y, 'floor') === 'string';
};

/**
 * 某层的原始格值（唯一按格读层入口）。不 touch。
 *  - 出界：undefined；
 *  - 生成层（floor）：地板种类 id，没有地板为 null（读 dss.place.ground(block)，O(1)）；
 *  - 存档层（building）：没有地板为 undefined；否则为格值——null（空格；区块没动过或该层矩阵还没建也是 null）、建筑状态（左上角格）或 [x, y]（指向左上角的坐标指针）。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {number} x
 * @param {number} y
 * @param {string} [layer='building'] 未登记 throw Error
 * @returns {any}
 */
dss.grid.get = function (block, x, y, layer) {
  const def = dss.grid.layerOf(layer);
  if (!dss.grid.inside(block, x, y)) {
    return undefined;
  }
  const ground = dss.place.ground(block);
  if (def.generated) {
    const made = ground[def.id];
    return made ? made[y][x] : null;
  }
  if (ground.floor[y][x] === null) {
    return undefined;
  }
  const m = dss.grid.matrix(block, def.id);
  if (!m || !m[y] || m[y][x] === undefined) {
    return null;
  }
  return m[y][x];
};

/**
 * 按格查存档层上的建筑并解指针。不 touch。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {number} x 建筑的任一占格
 * @param {number} y
 * @param {string} [layer='building'] 未登记或是生成层 throw Error
 * @returns {{ x: number, y: number, obj: any } | null} 左上角坐标与建筑状态；空格、出界或没有地板为 null
 */
dss.grid.at = function (block, x, y, layer) {
  const def = dss.grid.layerOf(layer, true);
  const c = dss.grid.get(block, x, y, def.id);
  if (c === undefined || c === null) {
    return null;
  }
  if (!Array.isArray(c)) {
    return { x, y, obj: c };
  }
  const obj = dss.grid.get(block, c[0], c[1], def.id);
  if (obj === undefined || obj === null || Array.isArray(obj)) {
    return null;
  }
  return { x: c[0], y: c[1], obj };
};

/**
 * 几何上能否在 (x, y) 把 w×h 放进 opts.layer（缺省 'building'）：
 *  1. 矩形全在界内且每格都有地板；
 *  2. 同层互斥靠层标签判定：矩形内该层有内容（建筑或指针格）时，以 dss.tag.match([层标签], { forbids: [层标签] }) 判定，不通过即被占
 *     （层标签的登记行被包掉时当作不存在，互斥随之放开）。区块没动过或该层矩阵还没建视为空。
 * 只管几何，不管区块状态与地块特征（那些由 dss.build.place 判）。不 touch。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {{ ignore?: [number, number], layer?: string }} [opts] ignore：忽略左上角在这一格的那座建筑的占格（核心转移用）；layer 未登记或是生成层 throw Error
 * @returns {boolean}
 * x、y、w、h 不是整数或 w、h 小于 1：throw RangeError。
 */
dss.grid.canPlace = function (block, x, y, w, h, opts) {
  const o = opts || {};
  const def = dss.grid.layerOf(o.layer, true);
  dss.grid.checkRect(x, y, w, h, '[dss.grid] canPlace');
  for (let cy = y; cy < y + h; cy += 1) {
    for (let cx = x; cx < x + w; cx += 1) {
      if (!dss.grid.hasFloor(block, cx, cy)) {
        return false;
      }
      const c = dss.grid.get(block, cx, cy, def.id);
      if (c === null) {
        continue;
      }
      const owner = Array.isArray(c) ? c : [cx, cy];
      if (o.ignore && owner[0] === o.ignore[0] && owner[1] === o.ignore[1]) {
        continue;
      }
      if (!dss.tag.match([def.tag], { forbids: [def.tag] }).ok) {
        return false;
      }
    }
  }
  return true;
};

/**
 * 写入建筑：touch 区块；该层矩阵不存在则建（h 行 w 列全 null）；左上角格写 obj，其余占格写坐标指针 [x, y]。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {number} x 左上角
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {object} obj 建筑状态（纯 JSON 对象）；不是对象或是数组 throw TypeError
 * @param {string} [layer='building'] 未登记或是生成层 throw Error
 * @returns {void}
 * dss.grid.canPlace 为假（越界、没有地板、被占），或存档里的矩阵比登记尺寸小：throw Error。
 */
dss.grid.put = function (block, x, y, w, h, obj, layer) {
  const def = dss.grid.layerOf(layer, true);
  if (!dss.place.isRecord(obj)) {
    throw new TypeError('[dss.grid] put 的建筑状态须为对象');
  }
  if (!dss.grid.canPlace(block, x, y, w, h, { layer: def.id })) {
    throw new Error('[dss.grid] put 的位置放不下：' + block + ' (' + x + ',' + y + ') ' + w + '×' + h);
  }
  const node = dss.place.touch(block);
  if (!node.layers) {
    node.layers = {};
  }
  const m = dss.grid.matrix(block, def.id) || dss.grid.sheet(block, null);
  node.layers[def.id] = m;
  // 先逐行查完再写：缺行或某行短都不写（不能写一半，也不能把短行悄悄撑长）
  for (let cy = y; cy < y + h; cy += 1) {
    if (!Array.isArray(m[cy]) || m[cy].length < x + w) {
      throw new Error('[dss.grid] 存档里的层矩阵与登记尺寸不符，写不进：' + block + ' ' + def.id);
    }
  }
  for (let cy = y; cy < y + h; cy += 1) {
    for (let cx = x; cx < x + w; cx += 1) {
      m[cy][cx] = cx === x && cy === y ? obj : [x, y];
    }
  }
};

/**
 * 清除 (x, y) 所在的建筑：解到左上角，该格及全部指向它的指针格置 null。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {number} x 建筑的任一占格
 * @param {number} y
 * @param {string} [layer='building'] 未登记或是生成层 throw Error
 * @returns {any} 被清除的建筑状态；空格、出界或没有地板返回 null
 */
dss.grid.clear = function (block, x, y, layer) {
  const def = dss.grid.layerOf(layer, true);
  const hit = dss.grid.at(block, x, y, def.id);
  if (!hit) {
    return null;
  }
  const m = dss.grid.matrix(block, def.id);
  m[hit.y][hit.x] = null;
  // 占格是以左上角为起点的矩形，指针格只会在它的右下方
  for (let cy = hit.y; cy < m.length; cy += 1) {
    for (let cx = hit.x; cx < m[cy].length; cx += 1) {
      const c = m[cy][cx];
      if (Array.isArray(c) && c[0] === hit.x && c[1] === hit.y) {
        m[cy][cx] = null;
      }
    }
  }
  return hit.obj;
};

/**
 * 逐个访问存档层上的建筑（按 y 再 x，每座只在左上角访问一次）。区块没动过或该层矩阵还没建时不访问、不创建。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {(obj: any, x: number, y: number) => void} fn
 * @param {string} [layer='building'] 未登记或是生成层 throw Error
 * @returns {void}
 */
dss.grid.each = function (block, fn, layer) {
  const def = dss.grid.layerOf(layer, true);
  dss.grid.size(block);
  const m = dss.grid.matrix(block, def.id);
  if (!m) {
    return;
  }
  for (let y = 0; y < m.length; y += 1) {
    for (let x = 0; x < m[y].length; x += 1) {
      const c = m[y][x];
      if (dss.place.isRecord(c)) {
        fn(c, x, y);
      }
    }
  }
};

/**
 * 可通行：界内、有地板且 building 层该格为空。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
dss.grid.passable = function (block, x, y) {
  return dss.grid.hasFloor(block, x, y) && dss.grid.get(block, x, y, 'building') === null;
};

/**
 * 两格的直线（欧氏）距离。供工期与计时作业的距离修正用。
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @returns {number}
 */
dss.grid.distance = function (x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
};

// —— 格子标签与矩形标签谓词（final/interfaces.md §7.6）——

/**
 * 某层某格的标签（派生值，不存档）。不 touch。
 *  - 出界或没有地板：null（不可选取）；
 *  - 生成层（floor）：[层标签] + 这格地板种类声明的 tags；地板种类没写 tags 或未登记（dss.warnOnce('floor:' + id, …) 一次）则用 dss.place.tags(block)（沿用区块、天体）；
 *  - 存档层（building）：空格为 []；有建筑为 [层标签] + dss.build.field(建筑类型, 'tags')（没写或类型未登记为 []）。建筑自己的 tags 里不用写层标签。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {string} layer 未登记 throw Error
 * @param {number} x
 * @param {number} y
 * @returns {string[] | null}
 */
dss.layer.tagsAt = function (block, layer, x, y) {
  const def = dss.layer.need(layer);
  if (!dss.grid.hasFloor(block, x, y)) {
    return null;
  }
  /** @type {string[]} */
  let own = [];
  if (def.generated) {
    const kind = dss.grid.get(block, x, y, def.id);
    if (typeof kind !== 'string') {
      return [];
    }
    const floorDef = dss.floor.get(kind);
    if (!floorDef) {
      dss.warnOnce('floor:' + kind, '[dss.layer] 地板种类未登记，按没写地块特征处理：' + kind);
    }
    own = floorDef && Array.isArray(floorDef.tags) ? floorDef.tags : dss.place.tags(block);
  } else {
    const hit = dss.grid.at(block, x, y, def.id);
    if (!hit) {
      return [];
    }
    const t = dss.build.field(hit.obj.type, 'tags');
    own = Array.isArray(t) ? t : [];
  }
  return dss.layer.union([def.tag], own);
};

/**
 * 矩形 (x, y, w, h) 在调用方声明的层上的标签谓词（不做全局各层求和）。不 touch。
 * 每格的标签＝layers 里各层 dss.layer.tagsAt 的并集；未登记的层不提供标签并 dss.warnOnce('layer:' + id, …) 一次。出界或没有地板的格子按没有任何标签算。
 *  - rule.requires：每一格都要带；missing 里是至少有一格不带的那些；
 *  - rule.forbids：每一格都不能带；forbidden 里是至少有一格带着的那些；
 *  - rule.requiresAny：其中每个标签在矩形里至少要有一格带着（等价于对矩形各格标签的并集判 requires）；没满足的接在 missing 里 requires 的缺项之后。
 * missing、forbidden 都按 rule 里的顺序、不重复。未登记的标签当作不存在并告警一次（同 dss.tag.match）。
 * @param {string} block 未登记或不是 block throw TypeError
 * @param {string[]} layers 要读的层 id；不是字符串数组 throw TypeError
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {{ requires?: string[], forbids?: string[], requiresAny?: string[] }} rule 三个键缺省都为 []；不是字符串数组 throw TypeError
 * @returns {{ ok: true } | { ok: false, missing: string[], forbidden: string[] }}
 * x、y、w、h 不是整数或 w、h 小于 1：throw RangeError。
 */
dss.layer.match = function (block, layers, x, y, w, h, rule) {
  const r = rule || {};
  const requires = r.requires === undefined ? [] : r.requires;
  const forbids = r.forbids === undefined ? [] : r.forbids;
  const requiresAny = r.requiresAny === undefined ? [] : r.requiresAny;
  if (![layers, requires, forbids, requiresAny].every((l) => dss.place.isTagList(l))) {
    throw new TypeError('[dss.layer] match 的 layers、requires、forbids、requiresAny 须为字符串数组');
  }
  dss.grid.checkRect(x, y, w, h, '[dss.layer] match');
  dss.grid.size(block);
  const known = layers.filter((id) => dss.layer.known(id));
  /** @type {string[]} */
  const missing = [];
  /** @type {string[]} */
  const forbidden = [];
  /** @type {string[]} 矩形里各格标签的并集（判 requiresAny 用） */
  const seen = [];
  for (let cy = y; cy < y + h; cy += 1) {
    for (let cx = x; cx < x + w; cx += 1) {
      /** @type {string[]} */
      const have = [];
      for (const id of known) {
        dss.layer.union(have, dss.layer.tagsAt(block, id, cx, cy) || []);
      }
      dss.layer.union(seen, have);
      const res = dss.tag.match(have, { requires, forbids });
      if (!res.ok) {
        missing.push(...res.missing);
        forbidden.push(...res.forbidden);
      }
    }
  }
  const any = dss.tag.match(seen, { requires: requiresAny });
  const outMissing = dss.layer.union([], requires.filter((t) => missing.includes(t)).concat(any.ok ? [] : any.missing));
  const outForbidden = dss.layer.union([], forbids.filter((t) => forbidden.includes(t)));
  if (outMissing.length === 0 && outForbidden.length === 0) {
    return { ok: true };
  }
  return { ok: false, missing: outMissing, forbidden: outForbidden };
};

// —— R1 的两层与层标签（每个一行；final/interfaces.md §7.6）——
// 层标签与地块特征共用一套 dss.tag；建筑层的互斥靠 building 标签，包掉它的登记行即放开。
dss.tag.register('floor', { name: '地板层' });
dss.tag.register('building', { name: '建筑层' });
dss.layer.register('floor', { tag: 'floor', generated: true, name: '地板' });
dss.layer.register('building', { tag: 'building', name: '建筑' });
