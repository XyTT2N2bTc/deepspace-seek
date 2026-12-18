// @ts-check
// [模块职责] 块 A 存档，加载序号 12：在 js/00-core.js 建好的 dss.save 上补其余方法——版本与迁移、生成与装回存档树、新开局重置、localStorage 读写清（异常降级）、core 提供者与月度自动存档。只做通用 JSON 读写，不解释区块级字段。
// [公开接口]
//   dss.save.version（整数，当前 1）、dss.save.migrations（from → 迁移函数）
//   dss.save.migrate(from, fn)、dss.save.dump()、dss.save.restore(root)、dss.save.reset()
//   dss.save.save()、dss.save.load()、dss.save.clear()
//   dss.save.wellFormed(root)（存档树结构是否合格，restore 在迁移前后各判一次）、dss.save.applyTree(world, global)（restore 与 reset 共用的装回入口）、dss.save.storage(what, who, use, absent, failed)（唯一的 localStorage 入口，异常降级）
//   dss.save.coreSave()、dss.save.coreLoad(data)（提供者 core：{ uid }）、dss.save.autosave()（month 钩子）
//   cfg 键：saveKey（'dss_save'）、autosaveMonthly（true）
//   事件：save、load（本文件发出）；订阅 month
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改数值/定义：在后加载的新文件里重新赋值 dss.cfg.saveKey 等；升版时重赋值 dss.save.version 并 dss.save.migrate(旧版, fn) 登记迁移；
//   - 改行为：重赋值或包裹 dss.save.<函数>（内部互调已全部经 dss 查找，覆盖即生效）；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
//   - 开发阶段不考虑存档继承：R1 不登记任何迁移（人示）。
//   - 世界树经运行期的 dss.place.serialize/deserialize 读写（块 C）；dss.place 不在时世界树按 { children: {} } 处理。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
// 载入期只做定义、登记与挂钩子，不碰 localStorage（final/interfaces.md §1 第 5 条）。

globalThis.dss = globalThis.dss || {};
dss.save = dss.save || {};

dss.cfg.saveKey = 'dss_save';
dss.cfg.autosaveMonthly = true;

/** 当前存档版本，整数。升版时后人在后续文件重赋值并登记迁移。 */
dss.save.version = 1;

/** @type {Record<number, Function>} from 版 → 升到 from+1 版的迁移函数 */
dss.save.migrations = dss.save.migrations || {};

/**
 * 登记从 from 版升到 from+1 版的迁移函数。同 from 再登记＝覆盖并 console.warn。
 * @param {number} from 正整数，否则 throw TypeError
 * @param {(root: any) => any} fn 可原地改 root 或返回新 root
 * @returns {void}
 */
dss.save.migrate = function (from, fn) {
  if (!Number.isInteger(from) || from < 1) {
    throw new TypeError('[dss.save] migrate 的 from 须为正整数：' + String(from));
  }
  if (typeof fn !== 'function') {
    throw new TypeError('[dss.save] migrate 的 fn 须为函数：' + from);
  }
  if (dss.save.migrations[from]) {
    console.warn('[dss.save] 重复登记迁移，后者覆盖：' + from);
  }
  dss.save.migrations[from] = fn;
};

/**
 * 生成存档树（不写存储）。
 * @returns {{ version: number, global: Record<string, any>, world: any }} global 按登记顺序收集各提供者 save()（undefined 省略）
 */
dss.save.dump = function () {
  /** @type {Record<string, any>} */
  const global = {};
  for (const key of dss.save.ids()) {
    const v = dss.save.get(key).save();
    if (v !== undefined) {
      global[key] = v;
    }
  }
  const world = dss.place && dss.place.serialize ? dss.place.serialize() : { children: {} };
  return { version: dss.save.version, global, world };
};

/**
 * 把世界树与各提供者的数据装回运行期（restore 与 reset 共用的唯一装回入口）：dss.place.deserialize(world)，再按登记顺序对每个提供者 load(global[key])。
 * @param {any} world 世界树；undefined＝清空（新开局）
 * @param {Record<string, any>} global 模块键 → 数据；没有的键该提供者收到 undefined（只认自有键：提供者键叫 constructor 时不会读到 Object.prototype 上的同名成员）
 * @returns {void}
 */
dss.save.applyTree = function (world, global) {
  if (dss.place && dss.place.deserialize) {
    dss.place.deserialize(world);
  }
  for (const key of dss.save.ids()) {
    dss.save.get(key).load(Object.prototype.hasOwnProperty.call(global, key) ? global[key] : undefined);
  }
};

/**
 * 存档树结构是否合格：root 是对象，global 与 world 都是对象，version 是整数。
 * @param {any} root
 * @returns {boolean}
 */
dss.save.wellFormed = function (root) {
  return !!root && typeof root === 'object' && !!root.global && typeof root.global === 'object' && !!root.world && typeof root.world === 'object' && Number.isInteger(root.version);
};

/**
 * 把存档树装回运行期状态：先按版本依次迁移，再 dss.place.deserialize(world)，再按登记顺序对每个提供者 load(global[key])，最后发 load 事件。
 * 版本高于当前、缺某一步迁移、root 非对象或缺 global/world、迁移后的结果缺 global/world：console.error 并返回 false，不改任何状态。
 * @param {any} root
 * @returns {boolean}
 */
dss.save.restore = function (root) {
  if (!dss.save.wellFormed(root)) {
    console.error('[dss.save] 存档结构不对，拒绝读档（来源 js/90-save.js）', root);
    return false;
  }
  if (root.version > dss.save.version) {
    console.error('[dss.save] 存档版本 ' + root.version + ' 高于当前 ' + dss.save.version + '，拒绝读档（来源 js/90-save.js）');
    return false;
  }
  for (let from = root.version; from < dss.save.version; from += 1) {
    if (typeof dss.save.migrations[from] !== 'function') {
      console.error('[dss.save] 缺少从版本 ' + from + ' 升级的迁移，拒绝读档（来源 js/90-save.js）');
      return false;
    }
  }
  let r = root;
  for (let from = r.version; from < dss.save.version; from += 1) {
    const out = dss.save.migrations[from](r);
    if (out && typeof out === 'object') {
      r = out;
    }
    r.version = from + 1;
  }
  if (!dss.save.wellFormed(r)) {
    console.error('[dss.save] 迁移后的存档结构不对，拒绝读档（来源 js/90-save.js）', r);
    return false;
  }
  dss.save.applyTree(r.world, r.global);
  dss.emit('load', { version: dss.save.version });
  return true;
};

/**
 * 新开局重置：dss.place.deserialize(undefined)；每个提供者 load(undefined)。不发事件（newgame 由 boot 发）。
 * @returns {void}
 */
dss.save.reset = function () {
  // 无原型的空对象：任何键（含 constructor 这类 Object.prototype 上有的名字）读出来都是 undefined
  dss.save.applyTree(undefined, Object.create(null));
};

/**
 * 唯一的 localStorage 入口（异常降级）：无 localStorage（node）时返回 absent；有则返回 use(localStorage)；
 * 访问 localStorage 或 use 抛异常（QuotaExceededError、SecurityError 等）时 console.error('[dss.save] …', err)（带来源）并返回 failed，不抛出。
 * @param {string} what 这次在做什么，写进报错，如 '写入本地存储'
 * @param {string} who 调用方函数名，写进报错来源，如 'save'
 * @param {(storage: any) => any} use 拿到 localStorage 后做的事
 * @param {any} absent 无 localStorage 时的返回值
 * @param {any} failed 抛异常时的返回值
 * @returns {any}
 */
dss.save.storage = function (what, who, use, absent, failed) {
  try {
    if (typeof localStorage === 'undefined') {
      return absent;
    }
    return use(localStorage);
  } catch (err) {
    console.error('[dss.save] ' + what + '失败（来源 js/90-save.js ' + who + '）', err);
    return failed;
  }
};

/**
 * 写入 localStorage[dss.cfg.saveKey] = JSON.stringify(dss.save.dump())，成功后发 save 事件。
 * 无 localStorage（node）时只返回 dump 结果、不发事件。访问或写入 localStorage 抛异常（QuotaExceededError、SecurityError 等）时
 * console.error('[dss.save] …', err)、不发 save 事件并返回 null，不抛出。
 * @returns {any} 存档树，失败为 null
 */
dss.save.save = function () {
  const root = dss.save.dump();
  const wrote = dss.save.storage('写入本地存储', 'save', function (storage) {
    storage.setItem(dss.cfg.saveKey, JSON.stringify(root));
    return true;
  }, undefined, false);
  if (wrote === false) {
    return null;
  }
  if (wrote === true) {
    dss.emit('save', { version: root.version });
  }
  return root;
};

/**
 * 从 localStorage 读档并 restore。
 * 无 localStorage 或无存档：返回 false（不打日志）。JSON 解析失败：原文另存到 dss.cfg.saveKey + '_corrupt'，console.error，返回 false；
 * 另存本身失败时报错写「未能另存」，不谎称已另存。
 * 访问 localStorage 抛异常时 console.error('[dss.save] …', err) 并返回 false，不抛出。
 * @returns {boolean} restore 的结果
 */
dss.save.load = function () {
  const raw = dss.save.storage('读取本地存储', 'load', function (storage) {
    return storage.getItem(dss.cfg.saveKey);
  }, null, null);
  if (raw === null || raw === undefined) {
    return false;
  }
  let root;
  try {
    root = JSON.parse(raw);
  } catch (err) {
    const kept = dss.save.storage('损坏存档另存', 'load', function (storage) {
      storage.setItem(dss.cfg.saveKey + '_corrupt', raw);
      return true;
    }, false, false);
    console.error('[dss.save] 存档损坏，' + (kept ? '已另存到 ' : '未能另存到 ') + dss.cfg.saveKey + '_corrupt（来源 js/90-save.js load）', err);
    return false;
  }
  return dss.save.restore(root);
};

/**
 * 删除 localStorage[dss.cfg.saveKey]；无 localStorage 时无操作（返回 true）。
 * 访问 localStorage 抛异常时 console.error('[dss.save] …', err) 并返回 false，不抛出。
 * @returns {boolean}
 */
dss.save.clear = function () {
  return dss.save.storage('清除本地存储', 'clear', function (storage) {
    storage.removeItem(dss.cfg.saveKey);
    return true;
  }, true, false);
};

/**
 * 提供者 core 的 save：实例 ID 计数器。
 * @returns {{ uid: number }}
 */
dss.save.coreSave = function () {
  return { uid: dss.uidCount };
};

/**
 * 提供者 core 的 load：恢复实例 ID 计数器；无数据（新开局）归 0。有数据但 uid 不是非负整数：console.error 后归 0（不静默，归 0 后新发的实例 ID 可能与存档里已有的撞）。
 * @param {any} data
 * @returns {void}
 */
dss.save.coreLoad = function (data) {
  const ok = !!data && Number.isInteger(data.uid) && data.uid >= 0;
  if (data !== undefined && !ok) {
    console.error('[dss.save] 存档里的实例 ID 计数器不是非负整数，按 0 处理（来源 js/90-save.js coreLoad）', data);
  }
  dss.uidCount = ok ? data.uid : 0;
};

dss.save.register('core', { save: function () { return dss.save.coreSave(); }, load: function (data) { dss.save.coreLoad(data); } });

/**
 * month 钩子：dss.cfg.autosaveMonthly 为真时调用 dss.save.save()。
 * @returns {void}
 */
dss.save.autosave = function () {
  if (dss.cfg.autosaveMonthly) {
    dss.save.save();
  }
};

dss.on('month', function () {
  dss.save.autosave();
});
