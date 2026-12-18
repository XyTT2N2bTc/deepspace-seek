// @ts-check
// [模块职责] 块 A 存档 js/90-save.js 的单测；dss.place 用替身（final/interfaces.md §17）。
// [公开接口] 无（node --test 直接运行）；test 名＝tmp/plan/acceptance/A.feature 的 Scenario 标题。
// [覆盖与扩展点] 存档行为变了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load, plain, ROOT } = require('./_harness.js');

/**
 * 给 dss.place 装替身。
 * @param {any} dss
 * @param {any} world serialize 的返回值
 * @returns {any[]} deserialize 收到的参数记录
 */
function stubPlace(dss, world) {
  const got = [];
  dss.place = {
    serialize: () => world,
    deserialize: (w) => {
      got.push(w);
    },
  };
  return got;
}

/**
 * 日志条目是否含某段文本。
 * @param {any[]} entry
 * @param {string} s
 */
function has(entry, s) {
  return entry.map(String).join(' ').includes(s);
}

test('载入期在 90-save.js 之前登记存档提供者不报错', () => {
  const { dss, ctx, logs } = load(['00-core']);
  const reg = dss.save.register;
  const seen = [];
  dss.save.register('probe', { save: () => ({ n: 1 }), load: (d) => seen.push(d) });
  assert.equal(logs.error.length, 0);
  assert.equal(dss.save.has('probe'), true);
  const file = path.join(ROOT, 'js', '90-save.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  stubPlace(dss, { children: {} });
  assert.equal(logs.error.length, 0);
  assert.equal(dss.save.register, reg);
  const ids = plain(dss.save.ids());
  assert.ok(ids.indexOf('probe') >= 0 && ids.indexOf('probe') < ids.indexOf('core'));
  assert.deepEqual(plain(dss.save.dump().global.probe), { n: 1 });
  dss.save.reset();
  assert.equal(seen.length, 1);
  assert.equal(seen[0], undefined);
});

test('存档树往返保持 global 与 world', () => {
  const a = load(['00-core', '90-save']);
  const world = { children: { s: { state: 'open', children: {} } } };
  stubPlace(a.dss, world);
  a.dss.save.register('demo', { save: () => ({ a: 1 }), load: () => 0 });
  const root = a.dss.save.dump();
  assert.equal(root.version, a.dss.save.version);
  assert.deepEqual(plain(root.global.demo), { a: 1 });
  assert.deepEqual(plain(root.world), world);
  const b = load(['00-core', '90-save']);
  const worlds = stubPlace(b.dss, null);
  const seen = [];
  const ev = [];
  b.dss.save.register('demo', { save: () => undefined, load: (d) => seen.push(d) });
  b.dss.on('load', (p) => ev.push(p.version));
  assert.equal(b.dss.save.restore(plain(root)), true);
  assert.deepEqual(plain(seen), [{ a: 1 }]);
  assert.deepEqual(plain(worlds), [world]);
  assert.deepEqual(ev, [b.dss.save.version]);
});

test('提供者返回 undefined 时该键不写入存档且读档时收到 undefined', () => {
  const { dss } = load(['00-core', '90-save']);
  stubPlace(dss, { children: {} });
  const seen = [];
  dss.save.register('quiet', { save: () => undefined, load: (d) => seen.push(d) });
  const root = dss.save.dump();
  assert.equal(Object.prototype.hasOwnProperty.call(root.global, 'quiet'), false);
  assert.equal(dss.save.restore(root), true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0], undefined);
});

test('迁移按版本依次执行', () => {
  const { dss, logs } = load(['00-core', '90-save']);
  stubPlace(dss, { children: {} });
  const seen = [];
  dss.save.register('x', { save: () => undefined, load: (d) => seen.push(d) });
  dss.save.version = 3;
  dss.save.migrate(1, (r) => {
    r.global.x = 1;
  });
  dss.save.migrate(2, (r) => {
    r.global.x += 1;
  });
  assert.equal(dss.save.restore({ version: 1, global: {}, world: { children: {} } }), true);
  assert.deepEqual(seen, [2]);
  assert.equal(dss.save.restore({ version: 4, global: {}, world: { children: {} } }), false);
  assert.equal(logs.error.length, 1);
  assert.deepEqual(seen, [2]);
});

test('缺少中间一步迁移时拒绝读档', () => {
  const { dss, logs } = load(['00-core', '90-save']);
  const worlds = stubPlace(dss, { children: {} });
  dss.save.version = 3;
  dss.save.migrate(1, (r) => {
    r.global.x = 1;
  });
  const root = { version: 1, global: {}, world: { children: {} } };
  assert.equal(dss.save.restore(root), false);
  assert.equal(logs.error.length, 1);
  assert.equal(worlds.length, 0);
  assert.equal(root.global.x, undefined);
});

test('本地存储读写与损坏存档的另存', () => {
  const { dss, ctx, logs, storage } = load(['00-core', '90-save'], { storage: true });
  stubPlace(dss, { children: {} });
  dss.save.save();
  assert.equal(dss.save.load(), true);
  assert.ok(storage.has(dss.cfg.saveKey));
  storage.set(dss.cfg.saveKey, '{坏');
  assert.equal(dss.save.load(), false);
  assert.equal(storage.get(dss.cfg.saveKey + '_corrupt'), '{坏');
  assert.equal(logs.error.length, 1);
  delete ctx.localStorage;
  assert.equal(dss.save.load(), false);
  assert.equal(logs.error.length, 1);
  assert.equal(logs.warn.length, 0);
  assert.deepEqual(plain(dss.save.save()), plain(dss.save.dump()));
});

test('本地存储抛异常时 save/load/clear 不抛、返回失败并记错误，恢复后正常', () => {
  const { dss, ctx, logs, storage } = load(['00-core', '90-save'], { storage: true });
  stubPlace(dss, { children: {} });
  const real = ctx.localStorage;
  const boom = (name) => () => {
    const e = new Error(name);
    e.name = name;
    throw e;
  };
  ctx.localStorage = { getItem: () => null, setItem: boom('QuotaExceededError'), removeItem: () => undefined };
  const saves = [];
  dss.on('save', (p) => saves.push(p));
  let r;
  assert.doesNotThrow(() => {
    r = dss.save.save();
  });
  assert.equal(r, null);
  assert.equal(saves.length, 0);
  assert.equal(logs.error.length, 1);
  assert.ok(has(logs.error[0], 'dss.save'));
  ctx.localStorage = { getItem: boom('SecurityError'), setItem: () => undefined, removeItem: boom('SecurityError') };
  let a;
  let b;
  assert.doesNotThrow(() => {
    a = dss.save.load();
    b = dss.save.clear();
  });
  assert.equal(a, false);
  assert.equal(b, false);
  assert.equal(logs.error.length, 3);
  assert.ok(has(logs.error[1], 'dss.save') && has(logs.error[2], 'dss.save'));
  ctx.localStorage = real;
  const root = dss.save.save();
  assert.equal(typeof root.version, 'number');
  assert.equal(saves.length, 1);
  assert.equal(dss.save.load(), true);
  assert.ok(storage.has(dss.cfg.saveKey));
});

test('月度自动存档受 cfg 开关控制', () => {
  const { dss, storage } = load(['00-core', '90-save'], { storage: true });
  stubPlace(dss, { children: {} });
  assert.equal(dss.cfg.autosaveMonthly, true);
  dss.emit('month', { day: 30, year: 2401, month: 2 });
  assert.ok(storage.has(dss.cfg.saveKey));
  dss.cfg.autosaveMonthly = false;
  storage.clear();
  dss.emit('month', { day: 30, year: 2401, month: 2 });
  assert.equal(storage.has(dss.cfg.saveKey), false);
});
