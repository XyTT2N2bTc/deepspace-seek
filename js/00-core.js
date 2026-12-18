// @ts-check
// [模块职责] 块 A 核心，加载序号 1：命名空间 dss、可调参数 dss.cfg、登记表工厂、事件、实例 ID、一次性告警、启动与主循环、标签谓词，以及存档提供者登记表（dss.save.register 等）。
// [公开接口]
//   dss.cfg（对象）；cfg 键 maxFrameMs（单帧 dt 上限毫秒）
//   dss.registry(name, defaults, opts) → 登记表 { name, register, get, has, ids, all, set }
//   dss.setOwn(obj, key, value)（写自有键的唯一入口；键名 __proto__ 也写成自有数据属性）
//   dss.on(name, fn)、dss.off(name, fn)、dss.emit(name, payload)
//   dss.uid(prefix)、dss.uidCount（计数器，存于存档 global.core.uid，由 js/90-save.js 读写）
//   dss.warnOnce(key, ...msg)、dss.warnedKeys（本次运行已告警的键）
//   dss.booted（布尔）、dss.boot()、dss.frame(now)（主循环一帧）、dss.requestFrame()（预约下一帧）
//   dss.tag.register/get/has/ids/set、dss.tag.match(have, rule)
//   dss.save.register/get/has/ids/set（存档提供者登记表；其余存档方法在 js/90-save.js）
//   事件：newgame、boot、tick（本文件发出）
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改数值/定义：在后加载的新文件里调 dss.<模块>.set(id, '点路径', 新值) 或同 ID 再 register 覆盖；调参直接重新赋值 dss.cfg.<键> = 值;
//   - 改行为：重赋值或包裹 dss.<函数>，例 dss.emit = (old => function (n, p) { return old.call(this, n, p); })(dss.emit);（内部互调已全部经 dss 查找，覆盖即生效）；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
// 载入期只做定义与登记，不碰 document、window、localStorage、requestAnimationFrame（final/interfaces.md §1 第 5 条）。

globalThis.dss = globalThis.dss || {};

/** @type {Record<string, any>} 可调参数；后加载的文件直接重新赋值即可调参 */
dss.cfg = dss.cfg || {};
dss.cfg.maxFrameMs = 1000;

/** 载入期为 false；dss.boot() 第 0 步置 true，此后登记表的 set 抛错。 */
dss.booted = false;

/** snake_case 的 ID 文法：登记 ID、uid 前缀共用。 */
dss.idPattern = /^[a-z][a-z0-9_]*$/;

/**
 * 给对象写一个自有键（登记表合并与 set 写键的唯一入口）。键名为 '__proto__' 时写成自有数据属性，不改对象的原型；其余键普通赋值。
 * @param {any} obj
 * @param {string} key
 * @param {any} value
 * @returns {void}
 */
dss.setOwn = function (obj, key, value) {
  if (key === '__proto__') {
    Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
  } else {
    obj[key] = value;
  }
};

/**
 * 新建一张登记表。各模块的 register/get/has/ids/set 都由它提供。
 * @template T
 * @param {string} name 表名，用于告警与报错前缀，如 'item'
 * @param {Partial<T>} [defaults] 缺省字段；register 做浅合并 {...defaults, ...def, id}，跳过 def 中值为 undefined 的键
 * @param {{ onSet?: (id: string) => void }} [opts] 可选回调（建筑表用 onSet 重算生效定义）
 * @returns {any} 登记表 { name, register, get, has, ids, all, set }
 */
dss.registry = function (name, defaults, opts) {
  if (typeof name !== 'string' || name === '') {
    throw new TypeError('[dss.registry] 表名须为非空字符串');
  }
  const prefix = '[dss.' + name + '] ';
  const base = defaults || {};
  /** @type {Map<string, any>} */
  const items = new Map();
  return {
    name,
    register(id, def) {
      if (typeof id !== 'string' || !dss.idPattern.test(id)) {
        throw new TypeError(prefix + 'ID 须为 snake_case：' + String(id));
      }
      if (def === null || typeof def !== 'object' || Array.isArray(def)) {
        throw new TypeError(prefix + '定义须为对象：' + id);
      }
      const merged = { ...base };
      for (const k of Object.keys(def)) {
        if (def[k] !== undefined) {
          dss.setOwn(merged, k, def[k]);
        }
      }
      merged.id = id;
      if (items.has(id)) {
        console.warn(prefix + '重复登记，后者覆盖：' + id);
      }
      items.set(id, merged);
      return merged;
    },
    get(id) {
      return items.get(id);
    },
    has(id) {
      return items.has(id);
    },
    ids() {
      return Array.from(items.keys());
    },
    all() {
      return Array.from(items.values());
    },
    set(id, path, value) {
      if (dss.booted) {
        throw new Error(prefix + 'set 只在载入期可用：' + String(id));
      }
      if (typeof path !== 'string') {
        throw new TypeError(prefix + 'set 的路径须为字符串：' + String(id));
      }
      const segs = path.split('.');
      if (segs.some((s) => s === '')) {
        throw new TypeError(prefix + 'set 的路径段不能为空：' + String(id) + ' ' + path);
      }
      if (!items.has(id)) {
        throw new Error(prefix + 'set 的 ID 未登记：' + String(id));
      }
      let obj = items.get(id);
      let missing = false;
      for (let i = 0; i < segs.length - 1; i += 1) {
        const k = segs[i];
        const cur = obj[k];
        if (cur === null || typeof cur !== 'object') {
          missing = true;
          dss.setOwn(obj, k, {});
        } else {
          // 写时复制：中间层对象可能与缺省或调用方字面量共享，先浅拷贝再写
          dss.setOwn(obj, k, Array.isArray(cur) ? cur.slice() : { ...cur });
        }
        obj = obj[k];
      }
      const last = segs[segs.length - 1];
      if (!missing && !Object.prototype.hasOwnProperty.call(obj, last)) {
        missing = true;
      }
      if (missing) {
        console.warn(prefix + 'set 的键在定义里没有，照写：' + id + ' ' + path);
      }
      dss.setOwn(obj, last, value);
      if (opts && typeof opts.onSet === 'function') {
        opts.onSet(id);
      }
    },
  };
};

/** @type {Record<string, Array<{ fn: Function, source: string }>>} 事件名 → 处理函数列表（按挂入顺序）；无原型对象，事件名可以是 constructor、__proto__ 这类名字 */
dss.handlers = dss.handlers || Object.create(null);

/**
 * 取调用栈里第一个不是 00-core.js 的帧的文件名，作为事件处理函数的来源。
 * @returns {string} 文件名（不含目录），取不到为 '?'
 */
dss.callerFile = function () {
  const stack = String(new Error().stack || '').split('\n');
  for (const line of stack) {
    const m = line.match(/([^\s()\\/]+\.js):\d+:\d+\)?\s*$/);
    if (m && m[1] !== '00-core.js') {
      return m[1];
    }
  }
  return '?';
};

/**
 * 挂事件处理函数。处理函数按挂入顺序调用。
 * @param {string} name 事件名，小写英文
 * @param {(payload: any) => void} fn
 * @returns {Function} 原样返回 fn，便于 off
 */
dss.on = function (name, fn) {
  if (typeof name !== 'string' || typeof fn !== 'function') {
    throw new TypeError('[dss] on 的参数须为 (字符串, 函数)');
  }
  const list = dss.handlers[name] || (dss.handlers[name] = []);
  list.push({ fn, source: dss.callerFile() });
  return fn;
};

/**
 * 移除事件处理函数（移除最早挂入的那一个）。
 * @param {string} name
 * @param {Function} fn
 * @returns {boolean} 找到并移除返回 true
 */
dss.off = function (name, fn) {
  const list = dss.handlers[name];
  if (!list) {
    return false;
  }
  const i = list.findIndex((h) => h.fn === fn);
  if (i < 0) {
    return false;
  }
  list.splice(i, 1);
  return true;
};

/**
 * 发事件。先拷贝处理函数列表再逐个调用（处理中 on/off 不影响本次分发）；每个处理函数单独 try/catch，出错时 console.error 带来源后继续。
 * @param {string} name
 * @param {object} [payload] 缺省为 {}；非对象 throw TypeError
 * @returns {void}
 */
dss.emit = function (name, payload) {
  if (typeof name !== 'string') {
    throw new TypeError('[dss] emit 的事件名须为字符串');
  }
  const p = payload === undefined ? {} : payload;
  if (p === null || typeof p !== 'object') {
    throw new TypeError('[dss] emit 的 payload 须为对象：' + name);
  }
  const list = (dss.handlers[name] || []).slice();
  for (const h of list) {
    try {
      h.fn(p);
    } catch (err) {
      console.error('[dss] 事件 ' + name + ' 的处理函数出错，来源 ' + h.source, err);
    }
  }
};

/** 实例 ID 计数器；存于存档 global.core.uid（js/90-save.js 的 core 提供者读写）。 */
dss.uidCount = 0;

/**
 * 生成存档内唯一的实例 ID，形如 'task_12'。
 * @param {string} prefix snake_case；不合格 throw TypeError
 * @returns {string} prefix + '_' + 正整数，自 1 递增，全局不重复
 */
dss.uid = function (prefix) {
  if (typeof prefix !== 'string' || !dss.idPattern.test(prefix)) {
    throw new TypeError('[dss] uid 的前缀须为 snake_case：' + String(prefix));
  }
  dss.uidCount += 1;
  return prefix + '_' + dss.uidCount;
};

/** @type {Record<string, true>} 本次运行已告警过的键，不存档；无原型对象，键可以是 constructor、__proto__ 这类名字 */
dss.warnedKeys = dss.warnedKeys || Object.create(null);

/**
 * 同一个 key 在本次运行中只 console.warn 一次。
 * @param {string} key 如 'build:old_mill'；非字符串 throw TypeError
 * @param {...any} msg 原样传给 console.warn
 * @returns {boolean} 本次是否真的告警了
 */
dss.warnOnce = function (key, ...msg) {
  if (typeof key !== 'string') {
    throw new TypeError('[dss] warnOnce 的键须为字符串');
  }
  if (dss.warnedKeys[key]) {
    return false;
  }
  dss.warnedKeys[key] = true;
  console.warn(...msg);
  return true;
};

/** 主循环上一帧的时间戳（毫秒）；-1＝还没有上一帧（时间戳本身可以是 0）。 */
dss.lastFrame = -1;

/**
 * 预约下一帧（唯一调用 requestAnimationFrame 的地方）：到时调 dss.frame(时间戳)。只在浏览器里可用，调用方先判 typeof requestAnimationFrame。
 * @returns {void}
 */
dss.requestFrame = function () {
  requestAnimationFrame(function (t) {
    dss.frame(t);
  });
};

/**
 * 主循环一帧：发 tick 事件（dt 为与上帧的毫秒差，上限 dss.cfg.maxFrameMs），再预约下一帧。
 * @param {number} now requestAnimationFrame 给的时间戳
 * @returns {void}
 */
dss.frame = function (now) {
  const dt = dss.lastFrame >= 0 ? Math.min(Math.max(now - dss.lastFrame, 0), dss.cfg.maxFrameMs) : 0;
  dss.lastFrame = now;
  dss.emit('tick', { dt });
  dss.requestFrame();
};

/**
 * 启动游戏。由 js/99-boot.js 调用一次；重复调用 console.warn 并直接返回。
 * 顺序：置 booted → 读档 → 无存档则 reset 并发 newgame → 发 boot → 有 requestAnimationFrame 时开主循环 → 有 addEventListener 时在 pagehide 存档。
 * @returns {void}
 */
dss.boot = function () {
  if (dss.booted) {
    console.warn('[dss] boot 重复调用，忽略');
    return;
  }
  dss.booted = true;
  const loaded = dss.save && dss.save.load ? dss.save.load() : false;
  if (!loaded) {
    if (dss.save && dss.save.reset) {
      dss.save.reset();
    }
    dss.emit('newgame', {});
  }
  dss.emit('boot', { loaded: !!loaded });
  if (typeof requestAnimationFrame === 'function') {
    dss.requestFrame();
  }
  if (typeof addEventListener === 'function') {
    addEventListener('pagehide', function () {
      if (dss.save && dss.save.save) {
        dss.save.save();
      }
    });
  }
};

// —— 标签与谓词（final/interfaces.md §2.7）——
dss.tag = dss.tag || {};

/** 标签登记表本体；dss.tag.register 等经它读写。 */
dss.tag.table = dss.tag.table || dss.registry('tag', {});

/**
 * 登记一个标签（每个标签一行）。
 * @param {string} id snake_case，如 'vacuum'
 * @param {{ name?: string }} def 显示名（中文）；允许任意附加字段
 * @returns {any} 存入的定义
 */
dss.tag.register = function (id, def) {
  return dss.tag.table.register(id, def);
};

/**
 * @param {string} id
 * @returns {any} 标签定义，未登记为 undefined
 */
dss.tag.get = function (id) {
  return dss.tag.table.get(id);
};

/**
 * @param {string} id
 * @returns {boolean} 是否已登记
 */
dss.tag.has = function (id) {
  return dss.tag.table.has(id);
};

/**
 * @returns {string[]} 按首次登记顺序的标签 ID
 */
dss.tag.ids = function () {
  return dss.tag.table.ids();
};

/**
 * 改已登记标签的一个键（只在载入期用）。
 * @param {string} id
 * @param {string} path 点路径
 * @param {any} value
 * @returns {void}
 */
dss.tag.set = function (id, path, value) {
  dss.tag.table.set(id, path, value);
};

/**
 * 谓词判定。未登记标签在 have/requires/forbids 中一律当作不存在，并以 dss.warnOnce('tag:' + id, …) 告警一次。
 * @param {string[]} have 对象带的标签
 * @param {{ requires?: string[], forbids?: string[] }} rule requires：须全有；forbids：一个都不能有
 * @returns {{ ok: true } | { ok: false, missing: string[], forbidden: string[] }} missing、forbidden 均按 rule 顺序
 * rule 不传＝{}；传了但不是对象，或 have、rule.requires、rule.forbids 不是字符串数组（requires、forbids 不写＝[]）：throw TypeError。
 */
dss.tag.match = function (have, rule) {
  const given = rule === undefined ? {} : rule;
  if (given === null || typeof given !== 'object' || Array.isArray(given)) {
    throw new TypeError('[dss.tag] match 的 rule 须为对象');
  }
  const lists = [have, given.requires === undefined ? [] : given.requires, given.forbids === undefined ? [] : given.forbids];
  for (const list of lists) {
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) {
      throw new TypeError('[dss.tag] match 的 have、requires、forbids 须为字符串数组');
    }
  }
  const [owned, requires, forbids] = lists.map((list) => list.filter((id) => {
    if (dss.tag.has(id)) {
      return true;
    }
    dss.warnOnce('tag:' + id, '[dss.tag] 标签未登记，当作不存在：' + id);
    return false;
  }));
  const missing = requires.filter((id) => !owned.includes(id));
  const forbidden = forbids.filter((id) => owned.includes(id));
  if (missing.length === 0 && forbidden.length === 0) {
    return { ok: true };
  }
  return { ok: false, missing, forbidden };
};

// —— 存档提供者登记表（final/interfaces.md §3，R8-2：载入期即可用；其余存档方法在 js/90-save.js）——
dss.save = dss.save || {};

/** 存档提供者登记表本体；dss.save.register 等经它读写。 */
dss.save.table = dss.save.table || dss.registry('save', {});

/**
 * 登记一个挂在存档根 global 上的提供者（模块级全局状态）。
 * @param {string} key global 下的键（snake_case），如 'time'
 * @param {{ save: () => any, load: (data: any) => void }} def save 返回 JSON 可序列化值（undefined＝不写入）；load 收到 undefined 时重置为缺省
 * @returns {any} 存入的定义
 */
dss.save.register = function (key, def) {
  if (!def || typeof def.save !== 'function' || typeof def.load !== 'function') {
    throw new TypeError('[dss.save] 提供者须有 save 与 load 函数：' + String(key));
  }
  return dss.save.table.register(key, def);
};

/**
 * @param {string} key
 * @returns {any} 提供者定义，未登记为 undefined
 */
dss.save.get = function (key) {
  return dss.save.table.get(key);
};

/**
 * @param {string} key
 * @returns {boolean} 是否已登记
 */
dss.save.has = function (key) {
  return dss.save.table.has(key);
};

/**
 * @returns {string[]} 按首次登记顺序的提供者键（存读档按此顺序）
 */
dss.save.ids = function () {
  return dss.save.table.ids();
};

/**
 * 改已登记提供者的一个键（只在载入期用）。
 * @param {string} key
 * @param {string} path 点路径
 * @param {any} value
 * @returns {void}
 */
dss.save.set = function (key, path, value) {
  dss.save.table.set(key, path, value);
};
