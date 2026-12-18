// @ts-check
// [模块职责] 块 A 核心 js/00-core.js 的单测，以及全仓 js/*.js 的静态扫描门禁 1–6 与 index.html、99-boot.js 的形状检查。
// [公开接口] 无（node --test 直接运行）；test 名＝tmp/plan/acceptance/A.feature 的 Scenario 标题。
// [覆盖与扩展点] 门禁口径变了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load, plain, ROOT } = require('./_harness.js');

/** 载入核心（Background）。 */
function core() {
  return load(['00-core']);
}

/**
 * 日志条目是否含某段文本。
 * @param {any[]} entry
 * @param {string} s
 */
function has(entry, s) {
  return entry.map(String).join(' ').includes(s);
}

test('核心载入后提供 dss 命名空间与 cfg', () => {
  const { dss, ctx, logs } = core();
  assert.equal(vm.runInContext('typeof globalThis.dss', ctx), 'object');
  assert.equal(typeof dss, 'object');
  assert.equal(typeof dss.cfg, 'object');
  assert.equal(logs.error.length, 0);
});

test('登记表按 ID 登记并合并缺省字段', () => {
  const { dss } = core();
  const t = dss.registry('thing', { size: 1 });
  t.register('small_box', { color: 'red' });
  assert.deepEqual(plain(t.get('small_box')), { size: 1, color: 'red', id: 'small_box' });
  assert.equal(t.has('small_box'), true);
  assert.equal(t.get('nope'), undefined);
  assert.deepEqual(plain(t.ids()), ['small_box']);
  t.register('nil_box', { size: undefined, color: 'blue' });
  assert.equal(t.get('nil_box').size, 1);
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
  assert.ok(has(logs.warn[0], 'a_box'));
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
  assert.ok(logs.warn.every((w) => has(w, 'a_box')));
  assert.throws(() => t.set('nope', 'size', 1), { name: 'Error' });
  assert.throws(() => t.set('a_box', '', 1), { name: 'TypeError' });
  assert.throws(() => t.set('a_box', 'cost..metal', 1), { name: 'TypeError' });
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
  assert.ok(has(logs.error[0], 'ping'));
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
});

test('uid 生成自增且带前缀的实例 ID', () => {
  const { dss } = core();
  assert.equal(dss.uid('task'), 'task_1');
  assert.equal(dss.uid('task'), 'task_2');
  assert.throws(() => dss.uid('Task'), { name: 'TypeError' });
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
});

test('未登记的标签在判定里当作不存在并只告警一次', () => {
  const { dss, logs } = core();
  dss.tag.register('vacuum', {});
  const m = (h, r) => plain(dss.tag.match(h, r));
  assert.deepEqual(m(['vacuum', 'gone'], { requires: ['vacuum'] }), { ok: true });
  assert.deepEqual(m(['vacuum'], { requires: ['vacuum', 'gone'] }), { ok: true });
  assert.deepEqual(m(['gone'], { forbids: ['gone'] }), { ok: true });
  assert.equal(logs.warn.length, 1);
  assert.ok(has(logs.warn[0], 'gone'));
  assert.equal(logs.error.length, 0);
  dss.tag.register('gone', {});
  assert.deepEqual(m(['gone'], { forbids: ['gone'] }), { ok: false, missing: [], forbidden: ['gone'] });
});

test('warnOnce 同一个键只告警一次', () => {
  const { dss, logs } = core();
  assert.equal(dss.warnOnce('build:old_mill', '类型未登记', 'old_mill'), true);
  assert.equal(logs.warn.length, 1);
  assert.ok(has(logs.warn[0], 'old_mill'));
  assert.equal(dss.warnOnce('build:old_mill', '…'), false);
  assert.equal(logs.warn.length, 1);
  assert.equal(dss.warnOnce('task:x', '…'), true);
  assert.equal(logs.warn.length, 2);
  assert.throws(() => dss.warnOnce(3), { name: 'TypeError' });
});

test('boot 在无存档时重置并发 newgame 与 boot', () => {
  const { dss, ctx, logs } = core();
  let resets = 0;
  const ev = [];
  let bootPayload = null;
  dss.save.load = () => false;
  dss.save.reset = () => {
    resets += 1;
  };
  dss.on('newgame', () => ev.push('newgame'));
  dss.on('boot', (p) => {
    ev.push('boot');
    bootPayload = p;
  });
  assert.equal(typeof ctx.requestAnimationFrame, 'undefined');
  dss.boot();
  assert.deepEqual(ev, ['newgame', 'boot']);
  assert.equal(bootPayload.loaded, false);
  assert.equal(resets, 1);
  assert.equal(logs.error.length, 0);
  dss.boot();
  assert.equal(logs.warn.length, 1);
  assert.deepEqual(ev, ['newgame', 'boot']);
});

test('boot 在读档成功时只发 boot', () => {
  const { dss } = core();
  const ev = [];
  let bootPayload = null;
  dss.save.load = () => true;
  dss.on('newgame', () => ev.push('newgame'));
  dss.on('boot', (p) => {
    ev.push('boot');
    bootPayload = p;
  });
  dss.boot();
  assert.deepEqual(ev, ['boot']);
  assert.equal(bootPayload.loaded, true);
});

// —— 静态扫描门禁（final/interfaces.md §1 第 10、14 条，§17）——

/**
 * 去掉一行里字符串字面量的内容（保留引号），便于配平与查找。
 * @param {string} line
 * @returns {string}
 */
function stripStrings(line) {
  let out = '';
  let q = '';
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (q) {
      if (c === '\\') {
        i += 1;
      } else if (c === q) {
        q = '';
        out += c;
      }
    } else if (c === '\'' || c === '"' || c === '`') {
      q = c;
      out += c;
    } else {
      out += c;
    }
  }
  return out;
}

/**
 * 去掉行尾 // 注释（字符串外的第一个 //）。入参须已 stripStrings。
 * @param {string} s
 */
function dropTail(s) {
  const i = s.indexOf('//');
  return i < 0 ? s : s.slice(0, i);
}

/**
 * 从 s[start] 的开括号起找配对位置；本行内配不上返回 -1。
 * @param {string} s
 * @param {number} start
 */
function matchClose(s, start) {
  const open = '([{';
  const close = ')]}';
  const stack = [];
  for (let i = start; i < s.length; i += 1) {
    const c = s[i];
    if (open.includes(c)) {
      stack.push(close[open.indexOf(c)]);
    } else if (close.includes(c)) {
      if (stack.pop() !== c) {
        return -1;
      }
      if (stack.length === 0) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * 一段文本是否括号配平。
 * @param {string} s
 */
function balanced(s) {
  let d = 0;
  const stack = [];
  const open = '([{';
  const close = ')]}';
  for (const c of s) {
    if (open.includes(c)) {
      stack.push(close[open.indexOf(c)]);
      d += 1;
    } else if (close.includes(c)) {
      if (stack.pop() !== c) {
        return false;
      }
      d -= 1;
    }
  }
  return d === 0;
}

/**
 * 是否含顶层逗号（不在任何括号内）。
 * @param {string} s
 */
function topComma(s) {
  let d = 0;
  for (const c of s) {
    if ('([{'.includes(c)) {
      d += 1;
    } else if (')]}'.includes(c)) {
      d -= 1;
    } else if (c === ',' && d === 0) {
      return true;
    }
  }
  return false;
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
  const say = (i, msg) => bad.push(file + ':' + (i + 1) + ' ' + msg);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (isCommentLine(raw)) {
      continue;
    }
    const s = dropTail(stripStrings(raw));
    const cfgSet = s.match(/dss\.cfg\.[\w$]+\s*=(?!=)/g) || [];
    if (cfgSet.length > 1) {
      say(i, '一行多处 dss.cfg 赋值');
    }
    if (/dss\.build\.(register|extend)\(/.test(s)) {
      i = checkBuildBlock(lines, i, file, bad);
      continue;
    }
    const calls = Array.from(s.matchAll(/\.(register|set)\(\s*[^)\s]/g));
    if (calls.length === 0) {
      continue;
    }
    if (calls.length > 1) {
      say(i, '一行多条 register/set');
    }
    const at = /** @type {number} */ (calls[0].index) + calls[0][1].length + 1;
    if (matchClose(s, at) < 0 || !balanced(s.slice(at))) {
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
  const say = (i, msg) => bad.push(file + ':' + (i + 1) + ' ' + msg);
  const head = dropTail(stripStrings(lines[start])).trimEnd();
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
    const s = dropTail(stripStrings(raw)).trim();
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
    const rawValue = dropTail(raw.slice(raw.indexOf(':') + 1)).trim().replace(/,$/, '').trim();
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
    const s = dropTail(stripStrings(raw));
    if (/dss\.build\.def\(/.test(s) || /\.def\./.test(s) || /\.def\[/.test(s) || /\{[^}]*\bdef\b[^}]*\}\s*=(?!=)/.test(s)) {
      bad.push(file + ':' + (i + 1) + ' 直接读建筑定义字段');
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
      bad.push(file + ':' + (i + 1) + ' 公开函数缺 JSDoc');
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
});

test('公开函数必有 JSDoc', () => {
  for (const { file, text } of sources()) {
    assert.deepEqual(checkJsDoc(text, file), [], file);
  }
  assert.equal(checkJsDoc('// 说明\ndss.x.f = function () {};\n', 'bad.js').length, 1);
  assert.equal(checkJsDoc('dss.f = function () {};\n', 'bad.js').length, 1);
  assert.deepEqual(checkJsDoc('/**\n * 说明\n */\ndss.x.f = function () {};\n\n/** 说明 */\n\ndss.g = function () {};\n', 'good.js'), []);
});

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
