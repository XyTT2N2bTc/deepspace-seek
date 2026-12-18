// @ts-check
// [模块职责] 块 A 存档 js/90-save.js 的单测；dss.place 用替身（final/interfaces.md §17）。
// [公开接口] 无（node --test 直接运行）；test 名＝tmp/plan/acceptance/A.feature 的 Scenario 标题；另有三个不在 A.feature 里的测试：「restore 拒绝结构不对的存档树…」（interfaces.md §3 restore、§4 SaveRoot）、「core 提供者存取实例 ID 计数器…」（§3 末尾 core 提供者）与「dss.place 缺失时 dump、restore、reset 降级不抛」（90-save.js 文件注释 [覆盖与扩展点]；独立审查 §5 第 3 条保留判断）。
// 每个测试里「加固」注释之后的断言是加固轮补的判据，注释写明它防的失败出自哪一条契约。
// [覆盖与扩展点] 存档行为变了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, run, plain, logHas, typeErr } = require('./_harness.js');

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

test('载入期在 90-save.js 之前登记存档提供者不报错', () => {
  const { dss, ctx, logs } = load(['00-core']);
  const reg = dss.save.register;
  const seen = [];
  dss.save.register('probe', { save: () => ({ n: 1 }), load: (d) => seen.push(d) });
  assert.equal(logs.error.length, 0);
  assert.equal(dss.save.has('probe'), true);
  run(ctx, '90-save');
  const worlds = stubPlace(dss, { children: {} });
  const events = [];
  dss.on('load', () => events.push('load'));
  dss.on('save', () => events.push('save'));
  assert.equal(logs.error.length, 0);
  assert.equal(dss.save.register, reg);
  const ids = plain(dss.save.ids());
  assert.ok(ids.indexOf('probe') >= 0 && ids.indexOf('probe') < ids.indexOf('core'));
  assert.deepEqual(plain(dss.save.dump().global.probe), { n: 1 });
  dss.save.reset();
  assert.equal(seen.length, 1);
  assert.equal(seen[0], undefined);
  // 加固（interfaces.md §3 reset「dss.place.deserialize(undefined)…不发事件」）：世界树收到的是 undefined，不是空树；不发 load 或 save
  assert.equal(worlds.length, 1);
  assert.equal(worlds[0], undefined);
  assert.deepEqual(events, []);
  // 加固（§3 register 的 def 须有 save 与 load；§1 第 6 条）：缺函数的提供者当场拒掉，不留到存读档时才炸；被拒的不进表
  assert.throws(() => dss.save.register('bad', { save: () => 1 }), typeErr('[dss.save] '));
  assert.throws(() => dss.save.register('bad', { load: () => 1 }), typeErr('[dss.save] '));
  assert.throws(() => dss.save.register('bad', null), typeErr('[dss.save] '));
  assert.equal(dss.save.has('bad'), false);
  // 加固（§3「同表挂出 get/has/ids/set」）：get 读得到登记的那一条、未登记为 undefined；set 真的改到
  assert.equal(dss.save.get('probe').id, 'probe');
  assert.equal(dss.save.get('nope'), undefined);
  dss.save.set('probe', 'save', () => ({ n: 2 }));
  assert.deepEqual(plain(dss.save.dump().global.probe), { n: 2 });
});

test('存档树往返保持 global 与 world', () => {
  const a = load(['00-core', '90-save']);
  // 加固（§3「dss.save.version = 1」）
  assert.equal(a.dss.save.version, 1);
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
  const order = [];
  const deserialize = b.dss.place.deserialize;
  b.dss.place.deserialize = (w) => {
    order.push('world');
    deserialize(w);
  };
  b.dss.save.register('demo', { save: () => undefined, load: (d) => order.push('demo') && seen.push(d) });
  b.dss.on('load', (p) => ev.push(p.version));
  assert.equal(b.dss.save.restore(plain(root)), true);
  assert.deepEqual(plain(seen), [{ a: 1 }]);
  assert.deepEqual(plain(worlds), [world]);
  assert.deepEqual(ev, [b.dss.save.version]);
  // 加固（§3 restore 第 3 步「dss.place.deserialize(root.world)；再…每个提供者 load」）：先世界树、后提供者
  assert.deepEqual(order, ['world', 'demo']);
  // 加固（§3 dump「version: dss.save.version」）：升版后 dump 带新版本号，不是写死的 1
  a.dss.save.version = 5;
  assert.equal(a.dss.save.dump().version, 5);
});

// 不在 A.feature 里：90-save.js 文件注释 [覆盖与扩展点]「dss.place 不在时世界树按 { children: {} } 处理」与独立审查 review-a.md §5 第 3 条保留判断。
// 基线变异 S08（dump 不防 dss.place 不存在）与 S10（applyTree 不防 dss.place 不存在）存活：原先所有存档测试都先装 place 替身，降级路径没有断言。
test('dss.place 缺失时 dump、restore、reset 降级不抛', () => {
  const { dss, logs } = load(['00-core', '90-save']);
  const seen = [];
  dss.save.register('probe', { save: () => ({ n: 1 }), load: (d) => seen.push(d) });
  assert.equal(dss.place, undefined);
  const root = dss.save.dump();
  assert.deepEqual(plain(root.world), { children: {} });
  assert.deepEqual(plain(root.global.probe), { n: 1 });
  assert.equal(dss.save.restore({ version: 1, global: { probe: { n: 2 } }, world: { children: {} } }), true);
  assert.equal(dss.save.reset(), undefined);
  assert.equal(seen.length, 2);
  assert.deepEqual(plain(seen[0]), { n: 2 });
  assert.equal(seen[1], undefined);
  assert.equal(dss.uid('task'), 'task_1');
  assert.equal(logs.error.length, 0);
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
  // 加固（独立审查 F-A-3；§3 restore「load(root.global[key])」、reset「load(undefined)」）：提供者键撞 Object.prototype 成员名、存档里又没有这个键时，收到的是 undefined，不是继承来的函数
  const got = [];
  dss.save.register('constructor', { save: () => undefined, load: (d) => got.push(d) });
  assert.equal(dss.save.restore(plain(dss.save.dump())), true);
  dss.save.reset();
  assert.equal(got.length, 2);
  assert.equal(got[0], undefined);
  assert.equal(got[1], undefined);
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
  // 加固（§3 migrate「from 正整数，否则 throw TypeError」「同 from 再登记＝覆盖并 console.warn」）
  const b = load(['00-core', '90-save']);
  stubPlace(b.dss, { children: {} });
  const got = [];
  const versions = [];
  const ev = [];
  b.dss.save.register('x', { save: () => undefined, load: (d) => got.push(d) });
  b.dss.on('load', (p) => ev.push(p.version));
  b.dss.save.version = 3;
  for (const from of [0, -1, 1.5, '1', undefined]) {
    assert.throws(() => b.dss.save.migrate(from, () => undefined), typeErr('[dss.save] '), String(from));
  }
  assert.throws(() => b.dss.save.migrate(1, 'fn'), typeErr('[dss.save] '));
  b.dss.save.migrate(1, () => {
    throw new Error('被覆盖掉的旧迁移不该再被调用');
  });
  assert.equal(b.logs.warn.length, 0);
  b.dss.save.migrate(1, (r) => {
    versions.push(r.version);
    r.global.x = 1;
  });
  assert.equal(b.logs.warn.length, 1);
  assert.ok(logHas(b.logs.warn[0], 'dss.save'));
  // 加固（§3 migrate「可原地改 root 或返回新 root」；restore 第 1 步「每步后 root.version = from + 1」、第 4 步 load 事件带当前版本）
  b.dss.save.migrate(2, (r) => {
    versions.push(r.version);
    return { version: r.version, global: { x: r.global.x + 1 }, world: r.world };
  });
  assert.equal(b.dss.save.restore({ version: 1, global: {}, world: { children: {} } }), true);
  assert.deepEqual(versions, [1, 2]);
  assert.deepEqual(got, [2]);
  assert.deepEqual(ev, [3]);
  // 加固（§3 restore「console.error 并返回 false，不改任何状态」；加固轮探针 D6）：迁移交回缺 world 或缺 global 的树时拒绝读档，不拿 undefined 去清空世界树
  for (const broken of [{ global: {} }, { world: { children: {} } }]) {
    const c = load(['00-core', '90-save']);
    const worlds = stubPlace(c.dss, { children: {} });
    const loads = [];
    c.dss.save.register('x', { save: () => undefined, load: (d) => loads.push(d) });
    c.dss.on('load', () => loads.push('load 事件'));
    c.dss.save.version = 2;
    c.dss.save.migrate(1, () => broken);
    assert.equal(c.dss.save.restore({ version: 1, global: {}, world: { children: {} } }), false);
    assert.equal(c.logs.error.length, 1);
    assert.equal(worlds.length, 0);
    assert.deepEqual(loads, []);
  }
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

// 不在 A.feature 里：interfaces.md §3 restore「root 非对象或缺 global/world：console.error 并返回 false」、§4 SaveRoot「version 整数」。
test('restore 拒绝结构不对的存档树且不改任何状态', () => {
  const { dss, logs } = load(['00-core', '90-save']);
  const worlds = stubPlace(dss, { children: {} });
  const loads = [];
  dss.save.register('x', { save: () => undefined, load: (d) => loads.push(d) });
  dss.on('load', () => loads.push('load 事件'));
  const w = { children: {} };
  const bad = [
    null,
    undefined,
    3,
    'text',
    { version: 1, world: w },
    { version: 1, global: {} },
    { version: 1, global: 3, world: w },
    { version: 1, global: {}, world: 'w' },
    { global: {}, world: w },
    { version: '1', global: {}, world: w },
    { version: 1.5, global: {}, world: w },
  ];
  bad.forEach((root, i) => {
    assert.equal(dss.save.restore(root), false, JSON.stringify(root));
    assert.equal(logs.error.length, i + 1, JSON.stringify(root));
  });
  assert.equal(worlds.length, 0);
  assert.deepEqual(loads, []);
  assert.equal(dss.save.restore({ version: 1, global: {}, world: w }), true);
  assert.deepEqual(loads, [undefined, 'load 事件']);
});

// 不在 A.feature 里：interfaces.md §3 末尾「90-save.js 自身登记提供者 core：{ uid }，load(undefined) 归 0」、§2.4 uid「全局不重复」。
test('core 提供者存取实例 ID 计数器，坏数据报错后归 0', () => {
  const { dss, logs } = load(['00-core', '90-save']);
  stubPlace(dss, { children: {} });
  dss.uid('task');
  dss.uid('task');
  const root = plain(dss.save.dump());
  assert.deepEqual(root.global.core, { uid: 2 });
  dss.save.reset();
  assert.equal(dss.uid('task'), 'task_1');
  assert.equal(dss.save.restore(root), true);
  assert.equal(dss.uid('task'), 'task_3');
  assert.equal(dss.save.restore({ version: 1, global: { core: { uid: 0 } }, world: { children: {} } }), true);
  assert.equal(dss.uid('task'), 'task_1');
  assert.equal(logs.error.length, 0);
  // 存档里有 core 但 uid 不是非负整数：归 0 之外必须报错（加固轮探针 D7：原先一声不吭归 0，之后新发的实例 ID 会与存档里已有的撞）
  const bad = [{ uid: '7' }, { uid: -1 }, { uid: 1.5 }, { uid: null }, {}, 3];
  bad.forEach((core, i) => {
    dss.uid('task');
    assert.equal(dss.save.restore({ version: 1, global: { core }, world: { children: {} } }), true);
    assert.equal(dss.uid('task'), 'task_1', JSON.stringify(core));
    assert.equal(logs.error.length, i + 1, JSON.stringify(core));
    assert.ok(logHas(logs.error[i], 'dss.save'));
  });
});

test('本地存储读写与损坏存档的另存', () => {
  const { dss, ctx, logs, storage } = load(['00-core', '90-save'], { storage: true });
  stubPlace(dss, { children: {} });
  // 加固（§14「saveKey 缺省 dss_save」；§3 save/load/clear 都读 dss.cfg.saveKey）：换一个键跑完本场景，写死键名的实现过不了
  assert.equal(dss.cfg.saveKey, 'dss_save');
  dss.cfg.saveKey = 'slot_b';
  const real = ctx.localStorage;
  let saved = 0;
  dss.on('save', () => {
    saved += 1;
  });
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
  // 加固（§3 save「写入成功后 emit save」、clear「无 localStorage 时无操作（返回 true）」）：没有 localStorage 时没写成，不发 save 事件；clear 返回 true
  assert.equal(saved, 1);
  assert.equal(dss.save.clear(), true);
  assert.equal(logs.error.length, 1);
  assert.ok(logHas(logs.error[0], '已另存到 slot_b_corrupt'));
  ctx.localStorage = real;
  // 加固（§3 load「@returns restore 的结果」）：存储里是合法 JSON 但 restore 拒收（版本过高）时，load 返回 false，不谎报读档成功
  storage.set(dss.cfg.saveKey, JSON.stringify({ version: dss.save.version + 1, global: {}, world: { children: {} } }));
  assert.equal(dss.save.load(), false);
  assert.equal(logs.error.length, 2);
  // 加固（§3 clear「删除 localStorage[dss.cfg.saveKey]」）：真的删掉存档键、只删这一个键，之后 load 按无存档处理（不打日志）
  assert.equal(dss.save.clear(), true);
  assert.equal(storage.has(dss.cfg.saveKey), false);
  assert.equal(storage.get(dss.cfg.saveKey + '_corrupt'), '{坏');
  assert.equal(dss.save.load(), false);
  assert.equal(logs.error.length, 2);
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
  assert.ok(logHas(logs.error[0], 'dss.save'));
  // 加固（§3「console.error('[dss.save] …', err)（带来源）」）：报错带来源文件与异常对象本身
  assert.ok(logHas(logs.error[0], '来源 js/90-save.js'));
  assert.equal(logs.error[0][logs.error[0].length - 1].name, 'QuotaExceededError');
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
  assert.ok(logHas(logs.error[1], 'dss.save') && logHas(logs.error[2], 'dss.save'));
  ctx.localStorage = real;
  const root = dss.save.save();
  assert.equal(typeof root.version, 'number');
  assert.equal(saves.length, 1);
  assert.equal(dss.save.load(), true);
  assert.ok(storage.has(dss.cfg.saveKey));
  // 加固（interfaces.md §15 save 事件的 payload { version }）
  assert.equal(saves[0].version, dss.save.version);
  // 加固（§3 load「损坏另存」也包 try/catch；加固轮探针 D5）：存档损坏、另存又写不进去时，报错不得说「已另存」
  ctx.localStorage = { getItem: () => '{坏', setItem: boom('QuotaExceededError'), removeItem: () => undefined };
  assert.equal(dss.save.load(), false);
  assert.equal(logs.error.length, 5);
  assert.ok(logs.error.slice(3).every((e) => !logHas(e, '已另存')));
  assert.ok(logHas(logs.error[4], '未能另存'));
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
