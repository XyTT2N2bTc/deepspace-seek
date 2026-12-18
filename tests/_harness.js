// @ts-check
// [模块职责] 块 A 的测试载入器：在新的 node vm 上下文里按序载入 js/ 下的经典脚本（final/interfaces.md §17）。
// [公开接口] load(names, opts)、run(ctx, name)、plain(x)、logHas(entry, s)、typeErr(prefix)、ROOT。
// [覆盖与扩展点] 后人要给上下文加全局（例如假的 requestAnimationFrame）时，在 load 返回的 ctx 上直接赋值即可，不必改本文件。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/** 仓库根目录（本文件在 tests/ 下）。 */
const ROOT = path.join(__dirname, '..');

/**
 * 内存版 localStorage，底层是一个 Map，测试可直接读写这个 Map。
 * @param {Map<string, string>} map
 * @returns {object}
 */
function memoryStorage(map) {
  return {
    getItem(k) {
      return map.has(String(k)) ? map.get(String(k)) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
    get length() {
      return map.size;
    },
  };
}

/**
 * 在已有的 vm 上下文里执行 js/ 下的一个经典脚本（读文件并执行的唯一入口；load 逐个调它，测试要在 load 返回的 ctx 上接着载入时也调它）。
 * @param {any} ctx load 返回的 ctx
 * @param {string} name 文件名去前缀路径与 .js，如 '90-save'
 * @returns {void}
 */
function run(ctx, name) {
  const file = path.join(ROOT, 'js', name + '.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
}

/**
 * 在新的 vm 上下文里按序载入 js/ 下的经典脚本。
 * @param {string[]} names 文件名去前缀路径与 .js，如 ['00-core', '10-time']
 * @param {{ storage?: boolean }} [opts] storage 为真时提供内存版 localStorage
 * @returns {{ dss: any, ctx: any, logs: { warn: any[][], error: any[][] }, storage: Map<string,string>|null }}
 *   console.warn/error 记录进 logs（不打印），console.log 照常；无 document、window、requestAnimationFrame。
 */
function load(names, opts) {
  const o = opts || {};
  /** @type {{ warn: any[][], error: any[][] }} */
  const logs = {
    warn: [],
    error: [],
  };
  const fakeConsole = {
    log: (...a) => console.log(...a),
    info: (...a) => console.log(...a),
    warn: (...a) => {
      logs.warn.push(a);
    },
    error: (...a) => {
      logs.error.push(a);
    },
  };
  const storage = o.storage ? new Map() : null;
  /** @type {any} */
  const ctx = {
    console: fakeConsole,
  };
  if (storage) {
    ctx.localStorage = memoryStorage(storage);
  }
  vm.createContext(ctx);
  for (const name of names) {
    run(ctx, name);
  }
  return {
    dss: ctx.dss,
    ctx,
    logs,
    storage,
  };
}

/**
 * 把 vm 上下文里的值转成本上下文的普通 JSON 值，便于 deepStrictEqual（跨 realm 原型不同）。
 * @param {any} x
 * @returns {any}
 */
function plain(x) {
  return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
}

/**
 * 一条日志（logs.warn / logs.error 里的一项，即一次调用的全部实参）是否含某段文本。
 * @param {any[]} entry
 * @param {string} s
 * @returns {boolean}
 */
function logHas(entry, s) {
  return entry.map(String).join(' ').includes(s);
}

/**
 * assert.throws 的期望：TypeError 且消息以 '[dss.<模块>] ' 或 '[dss] ' 开头（interfaces.md §1 第 6 条）。只验类型不够：不校验参数时往往也会在后面某处碰巧抛出 TypeError。
 * @param {string} prefix 如 '[dss.tag] '
 * @returns {{ name: string, message: RegExp }}
 */
function typeErr(prefix) {
  return {
    name: 'TypeError',
    message: new RegExp('^' + prefix.replace(/[.[\]]/g, '\\$&')),
  };
}

module.exports = {
  load,
  run,
  plain,
  logHas,
  typeErr,
  ROOT,
};
