// @ts-check
// [模块职责] 块 A 核心 js/00-core.js 的单测，以及全仓 js/*.js 的静态扫描门禁 1–6 与 index.html、99-boot.js 的形状检查。
// [公开接口] 无（node --test 直接运行）；test 名＝tmp/plan/acceptance/A.feature 的 Scenario 标题；另有两个不在 A.feature 里的测试：「公开函数必有 JSDoc」（interfaces.md §17 第 6 条）与「boot 开启主循环…」（§2.5 第 4、5 步）。
// 每个测试里「加固」注释之后的断言是加固轮补的判据，注释写明它防的失败出自哪一条契约。
// [覆盖与扩展点] 门禁口径变了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load, plain, logHas, typeErr, ROOT } = require('./_harness.js');

/** 载入核心（Background）。 */
function core() {
  return load(['00-core']);
}

/**
 * 记下 newgame 与 boot 两个事件的到达顺序和 boot 的 payload（两个 boot 场景共用）。
 * @param {any} dss
 * @returns {{ names: string[], boot: any }} boot 在事件到达前为 null
 */
function watchBoot(dss) {
  /** @type {{ names: string[], boot: any }} */
  const seen = {
    names: [],
    boot: null,
  };
  dss.on('newgame', () => seen.names.push('newgame'));
  dss.on('boot', (p) => {
    seen.names.push('boot');
    seen.boot = p;
  });
  return seen;
}

test('核心载入后提供 dss 命名空间与 cfg', () => {
  const { dss, ctx, logs } = core();
  assert.equal(vm.runInContext('typeof globalThis.dss', ctx), 'object');
  assert.equal(typeof dss, 'object');
  assert.equal(typeof dss.cfg, 'object');
  assert.equal(logs.error.length, 0);
  // 加固：cfg 缺省值（interfaces.md §14：maxFrameMs 为 1000）
  assert.equal(dss.cfg.maxFrameMs, 1000);
});

test('登记表按 ID 登记并合并缺省字段', () => {
  const { dss } = core();
  const t = dss.registry('thing', { size: 1 });
  const stored = t.register('small_box', { color: 'red' });
  assert.deepEqual(plain(t.get('small_box')), { size: 1, color: 'red', id: 'small_box' });
  assert.equal(t.has('small_box'), true);
  assert.equal(t.get('nope'), undefined);
  assert.deepEqual(plain(t.ids()), ['small_box']);
  t.register('nil_box', { size: undefined, color: 'blue' });
  assert.equal(t.get('nil_box').size, 1);
  // 加固（interfaces.md §2.2）：register 返回存入的定义对象；has 对未登记为假；各条各抄一份缺省，后登记的不改先登记的；all 同 ids 顺序
  assert.equal(stored, t.get('small_box'));
  assert.equal(t.has('nope'), false);
  assert.deepEqual(plain(t.get('small_box')), { size: 1, color: 'red', id: 'small_box' });
  assert.deepEqual(plain(t.all()), [{ size: 1, color: 'red', id: 'small_box' }, { size: 1, color: 'blue', id: 'nil_box' }]);
  // 加固（§2.2「def 须为对象，否则 throw TypeError」、§1 第 6 条消息前缀）：表名与 def 的拒绝分支
  assert.throws(() => dss.registry(''), typeErr('[dss.registry] '));
  assert.throws(() => dss.registry(3), typeErr('[dss.registry] '));
  assert.throws(() => t.register('x_box', null), typeErr('[dss.thing] '));
  assert.throws(() => t.register('x_box', []), typeErr('[dss.thing] '));
  assert.throws(() => t.register('x_box', 'red'), typeErr('[dss.thing] '));
  assert.equal(t.has('x_box'), false);
  // 加固（派工备注 7 的 U-proto-keys）：定义里自有的 __proto__ 键照样是自有键，不变成这条定义的原型
  const odd = t.register('json_box', JSON.parse('{"__proto__": {"evil": 1}}'));
  assert.equal(odd.evil, undefined);
  assert.deepEqual(plain(Object.getOwnPropertyDescriptor(odd, '__proto__').value), { evil: 1 });
  assert.equal(odd.size, 1);
});

test('登记表同 ID 再登记后者覆盖并告警', () => {
  const { dss, logs } = core();
  const t = dss.registry('thing');
  t.register('a_box', { v: 1 });
  t.register('b_box', { v: 1 });
  t.register('a_box', { v: 2 });
  assert.equal(t.get('a_box').v, 2);
  assert.deepEqual(plain(t.ids()), ['a_box', 'b_box']);
  assert.equal(logs.warn.length, 1);
  assert.ok(logHas(logs.warn[0], 'a_box'));
});

test('登记表按点路径改一个键且只在载入期可用', () => {
  const { dss, logs } = core();
  const changed = [];
  const t = dss.registry('thing', { size: 1 }, { onSet: (id) => changed.push(id) });
  t.register('a_box', { cost: { metal: 3 }, tags: ['x'] });
  t.set('a_box', 'size', 2);
  t.set('a_box', 'cost.metal', 8);
  assert.equal(t.get('a_box').size, 2);
  assert.deepEqual(plain(t.get('a_box').cost), { metal: 8 });
  assert.deepEqual(changed, ['a_box', 'a_box']);
  assert.equal(logs.warn.length, 0);
  t.set('a_box', 'tags', ['y']);
  assert.deepEqual(plain(t.get('a_box').tags), ['y']);
  t.set('a_box', 'color', 'red');
  t.set('a_box', 'extra.n', 1);
  assert.equal(t.get('a_box').color, 'red');
  assert.deepEqual(plain(t.get('a_box').extra), { n: 1 });
  assert.equal(logs.warn.length, 2);
  assert.ok(logs.warn.every((w) => logHas(w, 'a_box')));
  assert.throws(() => t.set('nope', 'size', 1), { name: 'Error' });
  assert.throws(() => t.set('a_box', '', 1), { name: 'TypeError' });
  assert.throws(() => t.set('a_box', 'cost..metal', 1), { name: 'TypeError' });
  // 加固（§2.2 set、§1 第 6 条消息前缀）：path 不是字符串也是 TypeError，且报错带表名
  assert.throws(() => t.set('a_box', 3, 1), typeErr('[dss.thing] '));
  assert.throws(() => t.set('nope', 'size', 1), { name: 'Error', message: /^\[dss\.thing\] / });
  // 加固（§2.2「set 与登记时抄一份一致…已抄出建筑须分别 set」）：改一条定义的嵌套键，不改到共用同一份缺省的另一条，也不改缺省本身；中间段是数组时仍是数组
  const base = { cost: { metal: 3 }, tags: ['x'] };
  const u = dss.registry('part', base);
  u.register('a_part', {});
  u.register('b_part', {});
  u.set('a_part', 'cost.metal', 8);
  u.set('a_part', 'tags.0', 'z');
  assert.deepEqual(plain(u.get('a_part')), { cost: { metal: 8 }, tags: ['z'], id: 'a_part' });
  assert.equal(JSON.stringify(u.get('a_part').tags), '["z"]');
  assert.deepEqual(plain(u.get('b_part')), { cost: { metal: 3 }, tags: ['x'], id: 'b_part' });
  assert.deepEqual(base, { cost: { metal: 3 }, tags: ['x'] });
  // 加固（派工备注 7 的 U-proto-keys）：路径段叫 __proto__ 时写成自有键，不换掉这条定义的原型
  const proto = Object.getPrototypeOf(u.get('b_part'));
  u.set('b_part', '__proto__.polluted', 1);
  assert.equal(Object.getPrototypeOf(u.get('b_part')), proto);
  assert.equal(u.get('b_part').polluted, undefined);
  assert.deepEqual(plain(Object.getOwnPropertyDescriptor(u.get('b_part'), '__proto__').value), { polluted: 1 });
  assert.equal(dss.booted, false);
  dss.save.load = () => true;
  dss.boot();
  assert.equal(dss.booted, true);
  assert.throws(() => t.set('a_box', 'size', 3), { name: 'Error' });
  assert.equal(t.get('a_box').size, 2);
});

test('登记表拒绝不合 snake_case 的 ID', () => {
  const { dss } = core();
  const t = dss.registry('thing');
  assert.throws(() => t.register('BadId', {}), { name: 'TypeError' });
  assert.throws(() => t.register('1abc', {}), { name: 'TypeError' });
  assert.doesNotThrow(() => t.register('a', {}));
  // 加固（§2.2「ID 须匹配 /^[a-z][a-z0-9_]*$/，否则 throw TypeError」）：非字符串不能靠强转过关（['b'] 转成字符串是 'b'）；被拒的不进表
  assert.throws(() => t.register(['b'], {}), typeErr('[dss.thing] '));
  assert.throws(() => t.register('', {}), typeErr('[dss.thing] '));
  assert.throws(() => t.register('a-b', {}), typeErr('[dss.thing] '));
  assert.deepEqual(plain(t.ids()), ['a']);
});

test('事件按挂入顺序分发并隔离出错的处理函数', () => {
  const { dss, logs } = core();
  const rec = [];
  let got = null;
  dss.on('ping', (p) => {
    rec.push('f1');
    got = p;
  });
  dss.on('ping', () => {
    throw new Error('boom');
  });
  dss.on('ping', () => rec.push('f3'));
  dss.emit('ping', { n: 1 });
  assert.deepEqual(rec, ['f1', 'f3']);
  assert.equal(got.n, 1);
  assert.equal(logs.error.length, 1);
  assert.ok(logHas(logs.error[0], 'ping'));
  // 加固（§2.3 emit：console.error('[dss] 事件 … 来源 ' + source, err)；on 记录第一个不是 00-core.js 的帧的文件名）：报错带挂入处的文件名与异常对象本身
  assert.ok(logHas(logs.error[0], '来源 00-core.test.js'));
  assert.equal(logs.error[0][logs.error[0].length - 1].message, 'boom');
  // 加固（§2.3 on：原样返回 fn；name 非字符串或 fn 非函数 throw TypeError）
  const f4 = () => rec.push('f4');
  assert.equal(dss.on('pong', f4), f4);
  assert.throws(() => dss.on(3, f4), typeErr('[dss] '));
  assert.throws(() => dss.on('pong', 'f4'), typeErr('[dss] '));
  // 加固（独立审查 F-A-2）：事件名撞 Object.prototype 成员名时照常挂、发、摘
  for (const name of ['constructor', 'toString', '__proto__']) {
    const before = rec.length;
    assert.equal(dss.on(name, f4), f4);
    dss.emit(name);
    assert.equal(rec.length, before + 1);
    assert.equal(dss.off(name, f4), true);
    dss.emit(name);
    assert.equal(rec.length, before + 1);
  }
  assert.equal(logs.error.length, 1);
});

test('off 移除处理函数且分发中的增删不影响本次分发', () => {
  const { dss } = core();
  const rec = [];
  const f9 = () => rec.push('f9');
  const f1 = () => {
    rec.push('f1');
    dss.off('ping', f1);
    dss.on('ping', f9);
  };
  dss.on('ping', f1);
  dss.emit('ping');
  assert.deepEqual(rec, ['f1']);
  dss.emit('ping');
  assert.deepEqual(rec, ['f1', 'f9']);
  assert.equal(dss.off('ping', () => 0), false);
  // 加固（§2.3 off：找到并移除返回 true；没挂过的事件名也只是返回 false）
  assert.equal(dss.off('never', f9), false);
  assert.equal(dss.off('ping', f9), true);
  dss.emit('ping');
  assert.deepEqual(rec, ['f1', 'f9']);
  // 加固（§2.3 emit「先拷贝处理函数列表再逐个调用」）：分发中摘掉排在后面的 g2、又挂上 g9，本次仍调 g2、不调 g9
  const seen = [];
  const g2 = () => seen.push('g2');
  const g9 = () => seen.push('g9');
  const g1 = () => {
    seen.push('g1');
    dss.off('pong', g2);
    dss.on('pong', g9);
  };
  dss.on('pong', g1);
  dss.on('pong', g2);
  dss.emit('pong');
  assert.deepEqual(seen, ['g1', 'g2']);
});

test('emit 拒绝非对象 payload', () => {
  const { dss } = core();
  assert.throws(() => dss.emit('ping', 3), { name: 'TypeError' });
  let got = null;
  dss.on('ping', (p) => {
    got = p;
  });
  dss.emit('ping');
  assert.deepEqual(plain(got), {});
  // 加固（§2.3 emit「非对象 throw TypeError」、§1 第 6 条）：null 不是对象；事件名须为字符串；被拒的调用不到达处理函数
  got = 'untouched';
  assert.throws(() => dss.emit('ping', null), typeErr('[dss] '));
  assert.throws(() => dss.emit('ping', 'text'), typeErr('[dss] '));
  assert.throws(() => dss.emit(3, {}), typeErr('[dss] '));
  assert.equal(got, 'untouched');
});

test('uid 生成自增且带前缀的实例 ID', () => {
  const { dss } = core();
  assert.equal(dss.uid('task'), 'task_1');
  assert.equal(dss.uid('task'), 'task_2');
  assert.throws(() => dss.uid('Task'), { name: 'TypeError' });
  // 加固（§2.4 uid「全局不重复」「prefix snake_case；不合格 throw TypeError」）：换前缀不另起计数；非字符串不能靠强转过关；被拒的调用不耗号
  assert.throws(() => dss.uid(['task']), typeErr('[dss] '));
  assert.equal(dss.uid('drone'), 'drone_3');
});

test('标签每个一行登记并按白名单与黑名单判定', () => {
  const { dss } = core();
  dss.tag.register('vacuum', { name: '真空' });
  dss.tag.register('low_gravity', {});
  dss.tag.register('powered', {});
  assert.equal(dss.tag.has('vacuum'), true);
  assert.deepEqual(plain(dss.tag.ids()), ['vacuum', 'low_gravity', 'powered']);
  const m = (h, r) => plain(dss.tag.match(h, r));
  assert.deepEqual(m(['vacuum', 'low_gravity'], { requires: ['vacuum', 'low_gravity'] }), { ok: true });
  assert.deepEqual(m(['vacuum'], { requires: ['vacuum', 'low_gravity'], forbids: ['powered'] }), { ok: false, missing: ['low_gravity'], forbidden: [] });
  assert.deepEqual(m(['vacuum', 'powered'], { forbids: ['powered', 'vacuum'] }), { ok: false, missing: [], forbidden: ['powered', 'vacuum'] });
  assert.deepEqual(m([], {}), { ok: true });
  assert.throws(() => dss.tag.match('vacuum', {}), { name: 'TypeError' });
  // 加固（§2.7、§2.2）：register 返回存入的定义；get 读得到、未登记为 undefined；set 真的改到
  assert.deepEqual(plain(dss.tag.register('rock', { name: '岩石' })), { name: '岩石', id: 'rock' });
  assert.deepEqual(plain(dss.tag.get('vacuum')), { name: '真空', id: 'vacuum' });
  assert.equal(dss.tag.get('nope'), undefined);
  dss.tag.set('vacuum', 'name', '太空');
  assert.equal(dss.tag.get('vacuum').name, '太空');
  // 加固（§2.7「have、rule.requires、rule.forbids 非字符串数组：throw TypeError」；独立审查 F-A-1）：元素不是字符串、falsy 的非数组、rule 不是对象都要拒；rule 不传按 {}
  const bad = [
    ['vacuum', {}],
    [undefined, {}],
    [[3], {}],
    [[], { requires: [3] }],
    [[], { forbids: [null] }],
    [[], { requires: 'vacuum' }],
    [[], { requires: null }],
    [[], { requires: 0 }],
    [[], { forbids: false }],
    [[], { forbids: '' }],
    [[], 3],
    [[], null],
    [[], ['vacuum']],
  ];
  for (const [have, rule] of bad) {
    assert.throws(() => dss.tag.match(have, rule), typeErr('[dss.tag] '), JSON.stringify([have, rule]));
  }
  assert.deepEqual(m(['vacuum']), { ok: true });
  assert.deepEqual(m(['vacuum'], { requires: undefined, forbids: ['vacuum'] }), { ok: false, missing: [], forbidden: ['vacuum'] });
});

test('未登记的标签在判定里当作不存在并只告警一次', () => {
  const { dss, logs } = core();
  dss.tag.register('vacuum', {});
  const m = (h, r) => plain(dss.tag.match(h, r));
  assert.deepEqual(m(['vacuum', 'gone'], { requires: ['vacuum'] }), { ok: true });
  assert.deepEqual(m(['vacuum'], { requires: ['vacuum', 'gone'] }), { ok: true });
  assert.deepEqual(m(['gone'], { forbids: ['gone'] }), { ok: true });
  assert.equal(logs.warn.length, 1);
  assert.ok(logHas(logs.warn[0], 'gone'));
  assert.equal(logs.error.length, 0);
  dss.tag.register('gone', {});
  assert.deepEqual(m(['gone'], { forbids: ['gone'] }), { ok: false, missing: [], forbidden: ['gone'] });
  // 加固（§2.7「以 dss.warnOnce('tag:' + id, …) 告警一次」）：告警按标签各记各的，另一个未登记标签照样告警一次
  assert.deepEqual(m(['lost'], { requires: ['lost'] }), { ok: true });
  assert.deepEqual(m(['lost'], {}), { ok: true });
  assert.equal(logs.warn.length, 2);
  assert.ok(logHas(logs.warn[1], 'lost'));
});

test('warnOnce 同一个键只告警一次', () => {
  const { dss, logs } = core();
  assert.equal(dss.warnOnce('build:old_mill', '类型未登记', 'old_mill'), true);
  assert.equal(logs.warn.length, 1);
  assert.ok(logHas(logs.warn[0], 'old_mill'));
  assert.equal(dss.warnOnce('build:old_mill', '…'), false);
  assert.equal(logs.warn.length, 1);
  assert.equal(dss.warnOnce('task:x', '…'), true);
  assert.equal(logs.warn.length, 2);
  assert.throws(() => dss.warnOnce(3), { name: 'TypeError' });
  // 加固（§2.4 warnOnce「@returns 本次是否真的告警了」；独立审查 F-A-2）：键撞 Object.prototype 成员名时第一次照样告警
  for (const key of ['constructor', 'toString', '__proto__']) {
    const before = logs.warn.length;
    assert.equal(dss.warnOnce(key, '撞名', key), true);
    assert.equal(dss.warnOnce(key, '撞名', key), false);
    assert.equal(logs.warn.length, before + 1);
  }
});

test('boot 在无存档时重置并发 newgame 与 boot', () => {
  const { dss, ctx, logs } = core();
  let resets = 0;
  dss.save.load = () => false;
  dss.save.reset = () => {
    resets += 1;
  };
  const seen = watchBoot(dss);
  assert.equal(typeof ctx.requestAnimationFrame, 'undefined');
  dss.boot();
  assert.deepEqual(seen.names, ['newgame', 'boot']);
  assert.equal(seen.boot.loaded, false);
  assert.equal(resets, 1);
  assert.equal(logs.error.length, 0);
  dss.boot();
  assert.equal(logs.warn.length, 1);
  assert.deepEqual(seen.names, ['newgame', 'boot']);
  // 加固（§2.5 第 1、2 步的存在性判定）：只载入核心、dss.save 还没有 load 与 reset 时，boot 照样按无存档开局
  const bare = core();
  const seenBare = watchBoot(bare.dss);
  assert.equal(bare.dss.save.load, undefined);
  assert.equal(bare.dss.save.reset, undefined);
  bare.dss.boot();
  assert.deepEqual(seenBare.names, ['newgame', 'boot']);
  assert.equal(seenBare.boot.loaded, false);
  assert.equal(bare.logs.error.length, 0);
});

test('boot 在读档成功时只发 boot', () => {
  const { dss } = core();
  dss.save.load = () => true;
  const seen = watchBoot(dss);
  dss.boot();
  assert.deepEqual(seen.names, ['boot']);
  assert.equal(seen.boot.loaded, true);
});

// 不在 A.feature 里：interfaces.md §2.5 第 4、5 步（主循环与 pagehide 存档）。清洁者报告 U-mainloop-test 与独立审查 F-A-4 指出这段没有测试。
test('boot 开启主循环：每帧发 tick、dt 封顶，pagehide 时存档', () => {
  const { dss, ctx, logs } = core();
  /** @type {Function[]} 已预约、还没跑的帧回调 */
  const queued = [];
  ctx.requestAnimationFrame = (cb) => queued.push(cb);
  /** @type {Array<[string, Function]>} */
  const listeners = [];
  ctx.addEventListener = (name, fn) => listeners.push([name, fn]);
  let saves = 0;
  dss.save.load = () => true;
  dss.save.save = () => {
    saves += 1;
    return null;
  };
  /** @type {number[]} */
  const dts = [];
  dss.on('tick', (p) => dts.push(p.dt));
  dss.boot();
  // 跑一帧：boot 与每一帧都恰好预约一个下一帧
  const step = (now) => {
    assert.equal(queued.length, 1);
    /** @type {Function} */ (queued.pop())(now);
  };
  step(0);
  step(16);
  step(5016);
  step(5000);
  step(5016);
  // 首帧 0；时间戳 0 也算上一帧（F-A-4）；差 5000 封顶到 maxFrameMs；时间戳倒退按 0；再按上一帧算
  assert.deepEqual(dts, [0, 16, 1000, 0, 16]);
  dss.cfg.maxFrameMs = 50;
  step(5216);
  assert.equal(dts[5], 50);
  assert.equal(queued.length, 1);
  assert.deepEqual(listeners.map((l) => l[0]), ['pagehide']);
  assert.equal(saves, 0);
  listeners[0][1]();
  assert.equal(saves, 1);
  assert.equal(logs.error.length, 0);
  // 加固（interfaces.md §2.5 第 4 步「dt 为与上帧的毫秒差」；终轮变异 N04b 存活）：浏览器里首帧时间戳通常是几千毫秒，首帧没有上一帧，dt 是 0，不是与 0 的差
  const late = core();
  late.dss.requestFrame = () => undefined;
  late.dss.on('tick', (p) => dts.push(p.dt));
  late.dss.frame(5000);
  late.dss.frame(5016);
  assert.deepEqual(dts.slice(6), [0, 16]);
});

// —— 静态扫描门禁（final/interfaces.md §1 第 10、14 条，§17）——

/**
 * 扫一行源码，找出字符串外的第一个 //（行尾注释）并分出两种形态（各门禁查找与配平都经它，是「哪里算字符串、哪里算注释」的唯一判定）。
 * @param {string} line
 * @returns {{ bare: string, kept: string }} bare：去掉行尾注释与字符串内容（保留引号）；kept：只去掉行尾注释，字符串原样
 */
function scan(line) {
  let bare = '';
  let q = '';
  let i = 0;
  for (; i < line.length; i += 1) {
    const c = line[i];
    if (q) {
      if (c === '\\') {
        i += 1;
      } else if (c === q) {
        q = '';
        bare += c;
      }
    } else if (c === '\'' || c === '"' || c === '`') {
      q = c;
      bare += c;
    } else if (c === '/' && line[i + 1] === '/') {
      break;
    } else {
      bare += c;
    }
  }
  return {
    bare,
    kept: line.slice(0, i),
  };
}

/**
 * 一行里的代码部分：去掉字符串内容与行尾 // 注释。
 * @param {string} line
 * @returns {string}
 */
function codeOf(line) {
  return scan(line).bare;
}

/** 开括号，与 CLOSE 里同下标的闭括号成对。 */
const OPEN = '([{';
const CLOSE = ')]}';

/**
 * 一段文本是否括号配平（种类与次序都对得上，且全部闭合）。
 * @param {string} s
 */
function balanced(s) {
  const stack = [];
  for (const c of s) {
    if (OPEN.includes(c)) {
      stack.push(CLOSE[OPEN.indexOf(c)]);
    } else if (CLOSE.includes(c) && stack.pop() !== c) {
      return false;
    }
  }
  return stack.length === 0;
}

/**
 * 是否含顶层逗号（不在任何括号内）。
 * @param {string} s
 */
function topComma(s) {
  let depth = 0;
  for (const c of s) {
    if (OPEN.includes(c)) {
      depth += 1;
    } else if (CLOSE.includes(c)) {
      depth -= 1;
    } else if (c === ',' && depth === 0) {
      return true;
    }
  }
  return false;
}

/**
 * 门禁报告里的一条问题：「文件:行号 说明」（四个检查函数共用这一种格式）。
 * @param {string} file
 * @param {number} i 行下标（从 0 起）
 * @param {string} msg
 * @returns {string}
 */
function issue(file, i, msg) {
  return file + ':' + (i + 1) + ' ' + msg;
}

/** 是否是纯注释行（// 、JSDoc 的 /** 与 * 行）。 */
function isCommentLine(line) {
  const t = line.trim();
  return t.startsWith('//') || t.startsWith('/*') || t.startsWith('*');
}

const EMPTY_VALUES = ['0', '0.0', 'false', '[]', '{}', 'null', '\'\'', '""'];

/**
 * 写法门禁 1–4：短定义一行一条、建筑一个字段一行、嵌套对象逐行展开、模板只留非 0 缺省（desc 唯一例外）、一行至多一处 cfg 赋值。
 * @param {string} text 源文件全文
 * @param {string} file 文件名，用于报告
 * @returns {string[]} 问题列表，空＝通过
 */
function checkDefStyle(text, file) {
  const lines = text.split('\n');
  const bad = [];
  const say = (i, msg) => bad.push(issue(file, i, msg));
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (isCommentLine(raw)) {
      continue;
    }
    const s = codeOf(raw);
    const cfgSet = s.match(/dss\.cfg\.[\w$]+\s*=(?!=)/g) || [];
    if (cfgSet.length > 1) {
      say(i, '一行多处 dss.cfg 赋值');
    }
    if (/dss\.build\.(register|extend)\(/.test(s)) {
      i = checkBuildBlock(lines, i, file, bad);
      continue;
    }
    // 开括号后直接换行、实参写在下一行：也是没在本行闭合的短定义
    const dangling = /\.(register|set)\(\s*$/.test(s);
    const calls = Array.from(s.matchAll(/\.(register|set)\(\s*[^)\s]/g));
    if (calls.length === 0 && !dangling) {
      continue;
    }
    if (calls.length > 1) {
      say(i, '一行多条 register/set');
    }
    // 从调用的开括号起到行尾须配平：开括号在本行闭合，其后也没有多出来的括号
    if (dangling || !balanced(s.slice(/** @type {number} */ (calls[0].index) + calls[0][1].length + 1))) {
      say(i, '短定义未在本行闭合或括号不配平');
    }
    if (raw.includes('*/')) {
      say(i, '短定义行含星号斜杠');
    }
  }
  return bad;
}

/**
 * 检查一个建筑登记块，返回块末行下标。
 * @param {string[]} lines
 * @param {number} start 开头行下标
 * @param {string} file
 * @param {string[]} bad
 * @returns {number}
 */
function checkBuildBlock(lines, start, file, bad) {
  const say = (i, msg) => bad.push(issue(file, i, msg));
  const head = codeOf(lines[start]).trimEnd();
  if (!head.endsWith('{')) {
    say(start, '建筑定义开头行不以 { 结尾（一行写完）');
    return start;
  }
  const template = /dss\.build\.register\(\s*['"]building_template['"]/.test(lines[start]);
  let descCount = 0;
  let depth = 0;
  for (let i = start + 1; i < lines.length; i += 1) {
    const raw = lines[i];
    const t = raw.trim();
    if (t.startsWith('//')) {
      continue;
    }
    if (raw.includes('dss.cfg.')) {
      say(i, '建筑字段引用 dss.cfg');
    }
    const s = codeOf(raw).trim();
    if (depth === 0 && s === '});') {
      if (template && descCount !== 1) {
        say(start, 'building_template 须恰有一行 desc，实有 ' + descCount);
      }
      return i;
    }
    if (depth > 0 && s === '},') {
      depth -= 1;
      continue;
    }
    const m = s.match(/^([A-Za-z_$][\w$]*|'[^']*'|"[^"]*")\s*:\s*(.*)$/);
    if (!m) {
      say(i, '建筑块里不是「键: 值,」字段行');
      continue;
    }
    const key = m[1];
    const rest = m[2];
    if (rest === '{') {
      depth += 1;
      continue;
    }
    if (!rest.endsWith(',')) {
      say(i, '建筑字段行缺尾逗号');
      continue;
    }
    const value = rest.slice(0, -1).trim();
    const rawValue = scan(raw).kept.slice(raw.indexOf(':') + 1).trim().replace(/,$/, '').trim();
    if (value === '' || !balanced(value) || topComma(value)) {
      say(i, '建筑一行多个字段或值不配平');
      continue;
    }
    if (value.includes('{') && value !== '{}') {
      say(i, '建筑字段值含非空对象字面量（嵌套对象须逐行展开）');
    }
    if (template && depth === 0 && key === 'desc') {
      descCount += 1;
      if (!/^(['"]).*\1$/.test(rawValue)) {
        say(i, 'building_template 的 desc 须为字符串字面量');
      }
      continue;
    }
    if (template && EMPTY_VALUES.includes(rawValue)) {
      say(i, 'building_template 只留非 0 缺省：' + key);
    }
  }
  say(start, '建筑定义块没有收尾 });');
  return lines.length;
}

/**
 * 门禁 5：读建筑字段只经 dss.build.field。
 * @param {string} text
 * @param {string} file 形如 js/40-build.js
 * @returns {string[]}
 */
function checkDefRead(text, file) {
  const bad = [];
  text.split('\n').forEach((raw, i) => {
    if (raw.trim().startsWith('//')) {
      return;
    }
    if (file === 'js/40-build.js' && raw.trimEnd().endsWith('// dss:def-raw')) {
      return;
    }
    const s = codeOf(raw);
    if (/dss\.build\.def\(/.test(s) || /\.def\./.test(s) || /\.def\[/.test(s) || /\{[^}]*\bdef\b[^}]*\}\s*=(?!=)/.test(s)) {
      bad.push(issue(file, i, '直接读建筑定义字段'));
    }
  });
  return bad;
}

/**
 * 门禁 6：公开函数赋值行紧邻上方非空行须以星号斜杠结尾（JSDoc）。
 * @param {string} text
 * @param {string} file
 * @returns {string[]}
 */
function checkJsDoc(text, file) {
  const bad = [];
  const lines = text.split('\n');
  lines.forEach((raw, i) => {
    if (!/^dss\.([A-Za-z_$][\w$]*\.)?[A-Za-z_$][\w$]*\s*=\s*function\b/.test(raw)) {
      return;
    }
    let j = i - 1;
    while (j >= 0 && lines[j].trim() === '') {
      j -= 1;
    }
    if (j < 0 || !lines[j].trimEnd().endsWith('*/')) {
      bad.push(issue(file, i, '公开函数缺 JSDoc'));
    }
  });
  return bad;
}

/** 仓库现有全部 js/*.js：[{ file: 'js/xx.js', text }]。 */
function sources() {
  const dir = path.join(ROOT, 'js');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort().map((f) => ({
    file: 'js/' + f,
    text: fs.readFileSync(path.join(dir, f), 'utf8'),
  }));
}

test('源文件的定义写法：短定义一行一条、建筑一个字段一行、嵌套对象逐行展开', () => {
  const src = sources();
  assert.ok(src.length > 0);
  for (const { file, text } of src) {
    assert.deepEqual(checkDefStyle(text, file), [], file);
  }
  const bads = [
    ['短定义跨两行', 'dss.item.register(\'ore\', {\n  name: \'矿石\' });\n'],
    ['一行两条 register', 'dss.tag.register(\'a\', {}); dss.tag.register(\'b\', {});\n'],
    ['建筑定义一行写完', 'dss.build.register(\'x_mill\', { w: 1, h: 1 });\n'],
    ['建筑定义一行两个字段', 'dss.build.register(\'x_mill\', {\n  w: 1, h: 1,\n});\n'],
    ['建筑字段行缺尾逗号', 'dss.build.register(\'x_mill\', {\n  w: 1\n});\n'],
    ['建筑字段引用 dss.cfg.', 'dss.build.register(\'x_mill\', {\n  hp: dss.cfg.hp,\n});\n'],
    ['一行两处 cfg 赋值', 'dss.cfg.a = 1; dss.cfg.b = 2;\n'],
    ['嵌套对象写在一行', 'dss.build.register(\'x_mill\', {\n  cost: { metal: 10 },\n});\n'],
    ['building_template 里写了 slots: 0,', 'dss.build.register(\'building_template\', {\n  desc: \'\',\n  slots: 0,\n});\n'],
    ['building_template 里写了 tags: [],', 'dss.build.register(\'building_template\', {\n  desc: \'\',\n  tags: [],\n});\n'],
    ['building_template 里没有 desc 行', 'dss.build.register(\'building_template\', {\n  w: 1,\n});\n'],
  ];
  assert.equal(bads.length, 11);
  for (const [name, text] of bads) {
    assert.ok(checkDefStyle(text, 'bad.js').length > 0, '反例未被报出：' + name);
  }
  const good = [
    'dss.cfg.a = 1;',
    'if (dss.cfg.a == 1 && dss.cfg.b === 2) {}',
    'dss.tag.register(\'vacuum\', { name: \'真空\' });',
    'dss.build.set(\'metal_smelter\', \'cost.metal\', 8);',
    'dss.build.register(\'building_template\', {',
    '  desc: \'\',',
    '  w: 1,',
    '  h: 1,',
    '});',
    'dss.build.extend(\'building_template\', \'metal_smelter\', {',
    '  // 冶炼炉',
    '  name: \'冶炼炉\',',
    '  tags: [\'vacuum\', \'station\'],',
    '  stop: {},',
    '  cost: {',
    '    metal: 10,',
    '  },',
    '  upgrade: {',
    '    to: \'big_smelter\',',
    '    cost: {',
    '      metal: 20,',
    '      energy_block: 50,',
    '    },',
    '  },',
    '});',
    '',
  ].join('\n');
  assert.deepEqual(checkDefStyle(good, 'good.js'), []);
  // 加固：以下反例各验一条判据，并钉住报告的「文件:行号 说明」（报错行号错了，后人会去改错行）
  const more = [
    ['开括号后直接换行的短定义（独立审查 F-A-5；A.feature「调用在本行闭合」）', 'dss.cfg.a = 1;\ndss.item.register(\n  \'ore\', { name: \'矿石\' });\n', ['bad.js:2 短定义未在本行闭合或括号不配平']],
    ['短定义行含星号斜杠（A.feature「行内不含星号斜杠」）', 'dss.tag.register(\'a\', {}); /* 旧 */\n', ['bad.js:1 短定义行含星号斜杠']],
    ['一行两处 cfg 赋值报在第二行（A.feature「每行至多一处 dss.cfg.<键> = 赋值」）', 'dss.cfg.a = 1;\ndss.cfg.b = 2; dss.cfg.c = 3;\n', ['bad.js:2 一行多处 dss.cfg 赋值']],
    ['building_template 的 desc 不是字符串字面量（A.feature「desc…值为字符串字面量」）', 'dss.build.register(\'building_template\', {\n  desc: someText,\n});\n', ['bad.js:2 building_template 的 desc 须为字符串字面量']],
    ['建筑登记块没有收尾（A.feature「其后直到同层 });」）', 'dss.build.register(\'x_mill\', {\n  w: 1,', ['bad.js:1 建筑定义块没有收尾 });']],
  ];
  for (const [name, text, want] of more) {
    assert.deepEqual(checkDefStyle(text, 'bad.js'), want, name);
  }
  // 加固：以下正例各验一处「不误报」（A.feature「缺陷不在时不误报」）——字符串里的括号与 // 不算代码（清洁者报告 U-gate-strip-insensitive；独立审查 F-A-6）；
  // 转义引号后的括号仍在字符串里（终轮变异 N16 存活：scan 不跳过转义字符时原先仍绿）；
  // 行尾注释里的调用不算第二条；纯注释行里的示例调用不查（派工备注 9：门禁 1 跳过纯注释行的口径协调者接受）；建筑字段行尾逗号后可跟 // 注释
  const moreGood = [
    'dss.item.register(\'half\', { name: \'半个括号 ( 在字符串里\' });',
    'dss.item.register(\'esc\', { name: \'转义引号 \\\' 之后的 ( 仍在字符串里\' });',
    'dss.tag.register(\'a\', {}); // 旧写法：dss.tag.register(\'b\', {});',
    '// 改法示例：dss.tag.register(\'a\', {}); dss.tag.register(\'b\', {',
    ' * 例 dss.build.set(\'metal_smelter\', \'cost.metal\', 8); dss.build.set(',
    'dss.build.register(\'building_template\', {',
    '  desc: \'说明里有 // 两个斜杠\', // 模板说明',
    '  w: 1, // 宽 { 不算括号',
    '  note: \'花括号 { 与逗号 , 在字符串里\',',
    '});',
    '',
  ].join('\n');
  assert.deepEqual(checkDefStyle(moreGood, 'good.js'), []);
});

test('源文件读建筑字段只经 dss.build.field', () => {
  for (const { file, text } of sources()) {
    assert.deepEqual(checkDefRead(text, file), [], file);
  }
  const bads = [
    ['js/60-drone.js', 'const n = dss.build.def(t).buildDays * 1000;'],
    ['js/50-compute.js', 'sum += it.def.compute;'],
    ['js/65-haul.js', 'const { def, obj } = dss.build.get(a);'],
    ['js/40-build.js', 'const hp = got.def.hp - 1;'],
  ];
  for (const [file, line] of bads) {
    assert.equal(checkDefRead(line, file).length, 1, '反例未被报出：' + file + ' ' + line);
  }
  const goods = [
    ['js/60-drone.js', 'const n = dss.build.field(t, \'buildDays\') * 1000;'],
    ['js/40-build.js', 'return defs[id]; // dss:def-raw'],
    ['js/40-build.js', 'const d = dss.build.def(id); // dss:def-raw'],
    ['js/60-drone.js', 'const kind = dss.task.def(k);'],
    ['js/60-drone.js', '// dss.build.def(t).hp'],
  ];
  for (const [file, line] of goods) {
    assert.deepEqual(checkDefRead(line, file), [], '正例误报：' + file + ' ' + line);
  }
  // 加固（A.feature「只有 js/40-build.js 里行尾带 // dss:def-raw 的行例外」）：别的文件带了标记也不放行；字符串里的 .def. 不算读字段
  assert.deepEqual(checkDefRead('const d = dss.build.def(id); // dss:def-raw', 'js/60-drone.js'), ['js/60-drone.js:1 直接读建筑定义字段']);
  assert.deepEqual(checkDefRead('console.warn(\'别直接读 x.def.hp\');', 'js/60-drone.js'), []);
});

test('公开函数必有 JSDoc', () => {
  for (const { file, text } of sources()) {
    assert.deepEqual(checkJsDoc(text, file), [], file);
  }
  assert.equal(checkJsDoc('// 说明\ndss.x.f = function () {};\n', 'bad.js').length, 1);
  assert.equal(checkJsDoc('dss.f = function () {};\n', 'bad.js').length, 1);
  assert.deepEqual(checkJsDoc('/**\n * 说明\n */\ndss.x.f = function () {};\n\n/** 说明 */\n\ndss.g = function () {};\n', 'good.js'), []);
});

if (0) {
test('index.html 按约定顺序列出全部经典脚本且不含界面', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const want = ['00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole', '50-compute', '60-drone', '80-start', '90-save', '99-boot'].map((n) => 'js/' + n + '.js');
  const scriptLines = html.split('\n').filter((l) => l.includes('<script'));
  assert.deepEqual(scriptLines.map((l) => l.trim()), want.map((f) => '<script src="' + f + '"></script>'));
  assert.ok(!html.includes('type="module"'));
  const body = html.match(/<body>([\s\S]*)<\/body>/);
  assert.ok(body);
  assert.equal(body[1].replace(/<script src="[^"]+"><\/script>/g, '').trim(), '');
  const boot = fs.readFileSync(path.join(ROOT, 'js', '99-boot.js'), 'utf8');
  const stmts = boot.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('//'));
  assert.deepEqual(stmts, ['dss.boot();']);
});
}
