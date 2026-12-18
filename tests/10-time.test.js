// @ts-check
// [模块职责] 块 B 时间 js/10-time.js 的单测；只载入 00-core 与 10-time（final/interfaces.md §17）。
// [公开接口] 无（node --test 直接运行）；行为测试的 test 名＝tmp/plan/acceptance/B.feature 的 Scenario 标题；
//   另有两个读源码的结构测试：邻接表「时间模块同一语义只走一条路径」与依赖检查「10-time.js 只依赖核心与自身模块」。
// [覆盖与扩展点] 时间行为变了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）。
//   给 js/10-time.js 加新路径（新函数读写状态、发事件、读 cfg）时，先在下面的 PATHS 表里加一行或加一个入口名，否则邻接表测试判红。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, ROOT } = require('./_harness.js');

/**
 * 载入被测模块：只载入 00-core 与 10-time。
 * @returns {ReturnType<typeof load>}
 */
function loadTime() {
  return load(['00-core', '10-time']);
}

/**
 * 读 js/<name>.js 的代码行：整行注释（// 与 JSDoc）换成空行，行号不变。
 * @param {string} name 文件名去 .js
 * @returns {string[]}
 */
function codeLines(name) {
  const text = fs.readFileSync(path.join(ROOT, 'js', name + '.js'), 'utf8');
  return text.split('\n').map((line) => (/^\s*(\/\/|\/\*\*|\*)/.test(line) ? '' : line));
}

/**
 * 第 i 行属于哪个公开函数：往上找最近的顶格语句开头，是 dss.<模块>.<名> = function 就取 <名>，否则算 '(顶层)'。
 * @param {string[]} lines codeLines 的结果
 * @param {number} i 行下标
 * @returns {string}
 */
function ownerOf(lines, i) {
  let j = i;
  while (j > 0 && !/^[^\s}]/.test(lines[j])) {
    j -= 1;
  }
  const m = /^dss\.\w+\.(\w+) = function/.exec(lines[j]);
  return m ? m[1] : '(顶层)';
}

/**
 * 邻接表：[语义, 这个语义在源码里的写法, 允许出现这种写法的函数（即入口）]。
 * @type {Array<[string, RegExp, string[]]>}
 */
const PATHS = [
  ['缺省状态只在 loadState 给出', /cfg\.defaultSpeed\b(?!\s*=(?!=))/, ['loadState']],
  ['载入期初值与存档读入都经 loadState', /dss\.time\.loadState\(/, ['(顶层)']],
  ['写 day：按天推进或整体装回', /dss\.time\.day\s*(\+=|=(?!=))/, ['advance', 'loadState']],
  ['写 speed：切档或整体装回', /dss\.time\.speed\s*=(?!=)/, ['loadState', 'setSpeed']],
  ['写 paused：暂停恢复或整体装回', /dss\.time\.paused\s*=(?!=)/, ['loadState', 'setPaused']],
  ['换掉 unlocked 数组', /dss\.time\.unlocked\s*=(?!=)/, ['loadState']],
  ['写 pauseUnlocked：解锁或整体装回', /dss\.time\.pauseUnlocked\s*=(?!=)/, ['loadState', 'unlock']],
  ['天数须为非负整数的校验', /须为非负整数/, ['checkDays']],
  ['整数判定只在两个校验入口', /Number\.isInteger\(/, ['checkDays', 'isSpeed']],
  ['天数换算年月日', /cfg\.(daysPerMonth|monthsPerYear|startYear)\b(?!\s*=(?!=))/, ['date']],
  ['发 day、month、year 事件', /emit\('(day|month|year)'/, ['advance']],
  ['按毫秒攒天与单帧上限', /cfg\.(msPerDay\[|maxDaysPerFrame\b(?!\s*=(?!=)))/, ['update']],
  ['速度档下标范围', /msPerDay\.length/, ['isSpeed']],
  ['速度档是否已解锁', /unlocked\.includes\(/, ['isUnlocked']],
  ['发 speed 事件', /emit\('speed'/, ['emitSpeed']],
];

/**
 * 断言 fn 抛出指定名字的错误且消息带 [dss.time] 前缀（vm 上下文里的错误类与本上下文不同，按 name 判）。
 * @param {() => any} fn
 * @param {string} name 'RangeError' 或 'TypeError'
 */
function throwsNamed(fn, name) {
  assert.throws(fn, (err) => {
    assert.equal(err.name, name);
    assert.ok(String(err.message).startsWith('[dss.time] '), String(err.message));
    return true;
  });
}

/**
 * 记录若干事件，返回 [事件名, payload] 列表（按收到顺序）。
 * @param {any} dss
 * @param {string[]} names
 * @returns {Array<[string, any]>}
 */
function record(dss, names) {
  /** @type {Array<[string, any]>} */
  const got = [];
  for (const name of names) {
    dss.on(name, (p) => {
      got.push([name, plain(p)]);
    });
  }
  return got;
}

test('历法从第 0 天推算年月日并格式化', () => {
  const { dss } = loadTime();
  assert.equal(dss.cfg.startYear, 2401);
  assert.equal(dss.cfg.daysPerMonth, 30);
  assert.equal(dss.cfg.monthsPerYear, 12);
  assert.deepEqual(plain(dss.time.date(0)), { year: 2401, month: 1, day: 1 });
  assert.deepEqual(plain(dss.time.date(29)), { year: 2401, month: 1, day: 30 });
  assert.deepEqual(plain(dss.time.date(30)), { year: 2401, month: 2, day: 1 });
  assert.deepEqual(plain(dss.time.date(359)), { year: 2401, month: 12, day: 30 });
  assert.deepEqual(plain(dss.time.date(360)), { year: 2402, month: 1, day: 1 });
  assert.equal(dss.time.format(360), '2402.01.01');
  assert.equal(dss.time.format(359), '2401.12.30');
  dss.time.day = 30;
  assert.deepEqual(plain(dss.time.date()), { year: 2401, month: 2, day: 1 });
  assert.equal(dss.time.format(), '2401.02.01');
  dss.cfg.startYear = 7;
  assert.equal(dss.time.format(0), '0007.01.01');
  throwsNamed(() => dss.time.date(-1), 'RangeError');
  throwsNamed(() => dss.time.date(1.5), 'RangeError');
});

test('推进一天按日月年顺序发事件', () => {
  const { dss } = loadTime();
  dss.time.day = 359;
  const got = record(dss, ['day', 'month', 'year']);
  assert.equal(dss.time.advance(1), 360);
  assert.deepEqual(got.map((g) => g[0]), ['day', 'month', 'year']);
  assert.deepEqual(got[0][1], { day: 360, date: { year: 2402, month: 1, day: 1 } });
  assert.deepEqual(got[1][1], { day: 360, year: 2402, month: 1 });
  assert.deepEqual(got[2][1], { day: 360, year: 2402 });
});

test('推进多天只在月初发 month', () => {
  const { dss } = loadTime();
  assert.equal(dss.time.day, 0);
  const got = record(dss, ['day', 'month', 'year']);
  assert.equal(dss.time.advance(31), 31);
  assert.equal(got.filter((g) => g[0] === 'day').length, 31);
  assert.equal(got.filter((g) => g[0] === 'month').length, 1);
  assert.equal(got.filter((g) => g[0] === 'year').length, 0);
  assert.equal(dss.time.day, 31);
  assert.deepEqual(got.find((g) => g[0] === 'month')[1], { day: 30, year: 2401, month: 2 });
  got.length = 0;
  assert.equal(dss.time.advance(0), 31);
  assert.equal(got.length, 0);
  throwsNamed(() => dss.time.advance(-1), 'RangeError');
  throwsNamed(() => dss.time.advance(0.5), 'RangeError');
  assert.equal(dss.time.day, 31);
  assert.equal(dss.time.advance(), 32);
});

test('update 按毫秒累加并受单帧上限约束', () => {
  const { dss } = loadTime();
  assert.deepEqual(plain(dss.cfg.msPerDay), [30000]);
  assert.equal(dss.cfg.maxDaysPerFrame, 3);
  dss.cfg.msPerDay = [1000];
  dss.cfg.maxDaysPerFrame = 3;
  assert.equal(dss.time.day, 0);
  assert.equal(dss.time.update(999), 0);
  assert.equal(dss.time.day, 0);
  assert.equal(dss.time.update(1), 1);
  assert.equal(dss.time.day, 1);
  assert.equal(dss.time.update(10000), 3);
  assert.equal(dss.time.day, 4);
  assert.equal(dss.time.update(0), 0);
  assert.equal(dss.time.day, 4);
  // 没到上限时不足一天的零头留着
  assert.equal(dss.time.update(1500), 1);
  assert.equal(dss.time.update(500), 1);
  assert.equal(dss.time.day, 6);
  throwsNamed(() => dss.time.update(-1), 'RangeError');
  throwsNamed(() => dss.time.update(Infinity), 'RangeError');
  throwsNamed(() => dss.time.update(NaN), 'RangeError');
});

test('默认锁速且只有解锁后才能调速与暂停', () => {
  const { dss } = loadTime();
  dss.cfg.msPerDay = [30000, 10000];
  const got = record(dss, ['speed']);
  assert.equal(dss.time.isUnlocked(0), true);
  assert.equal(dss.time.isUnlocked(1), false);
  assert.equal(dss.time.isUnlocked('pause'), false);
  assert.equal(dss.time.setSpeed(1), false);
  assert.equal(dss.time.speed, 0);
  assert.equal(dss.time.setPaused(true), false);
  assert.equal(dss.time.paused, false);
  assert.equal(got.length, 0);
  dss.time.unlock(1);
  dss.time.unlock('pause');
  assert.equal(dss.time.isUnlocked(1), true);
  assert.equal(dss.time.isUnlocked('pause'), true);
  assert.equal(dss.time.setSpeed(1), true);
  assert.equal(dss.time.speed, 1);
  assert.deepEqual(got, [['speed', { speed: 1, paused: false }]]);
  assert.equal(dss.time.setSpeed(2), false);
  assert.equal(dss.time.speed, 1);
  assert.equal(dss.time.setPaused(true), true);
  assert.equal(dss.time.paused, true);
  assert.deepEqual(got[1], ['speed', { speed: 1, paused: true }]);
  assert.equal(dss.time.update(99999), 0);
  assert.equal(dss.time.day, 0);
  assert.equal(dss.time.setPaused(false), true);
  assert.equal(dss.time.paused, false);
  // 暂停期间的毫秒不累加：恢复后要重新攒满一天（速度档 1＝10000 毫秒一天）
  assert.equal(dss.time.update(9999), 0);
  assert.equal(dss.time.update(1), 1);
  throwsNamed(() => dss.time.unlock(5), 'RangeError');
  throwsNamed(() => dss.time.unlock(-1), 'RangeError');
});

test('tick 事件驱动时间推进', () => {
  const { dss, logs } = loadTime();
  dss.cfg.msPerDay = [1000];
  dss.emit('tick', { dt: 1000 });
  assert.equal(dss.time.day, 1);
  assert.equal(logs.error.length, 0);
});

test('时间存档往返并在新开局归零', () => {
  const a = loadTime();
  a.dss.cfg.msPerDay = [30000, 10000];
  a.dss.time.advance(45);
  a.dss.time.unlock(1);
  a.dss.time.unlock('pause');
  assert.equal(a.dss.time.setSpeed(1), true);
  assert.equal(a.dss.time.setPaused(true), true);
  const saved = plain(a.dss.save.get('time').save());
  assert.deepEqual(saved, { day: 45, speed: 1, paused: true, unlocked: [0, 1], pause: true });

  const b = loadTime();
  const provider = b.dss.save.get('time');
  provider.load(saved);
  assert.equal(b.dss.time.day, 45);
  assert.equal(b.dss.time.speed, 1);
  assert.equal(b.dss.time.paused, true);
  assert.equal(b.dss.time.isUnlocked(1), true);
  assert.equal(b.dss.time.isUnlocked('pause'), true);
  // 读档得到的是拷贝：改存档对象不影响运行期
  saved.unlocked.length = 0;
  assert.equal(b.dss.time.isUnlocked(1), true);

  b.dss.cfg.msPerDay = [1000];
  b.dss.cfg.defaultSpeed = 0;
  provider.load(undefined);
  assert.equal(b.dss.time.day, 0);
  assert.equal(b.dss.time.speed, b.dss.cfg.defaultSpeed);
  assert.equal(b.dss.time.paused, false);
  assert.equal(b.dss.time.isUnlocked(1), false);
  assert.equal(b.dss.time.isUnlocked(0), true);
  assert.equal(b.dss.time.isUnlocked('pause'), false);
  assert.deepEqual(plain(provider.save()), { day: 0, speed: 0, paused: false, unlocked: [0], pause: false });
  // 新开局连不足一天的零头也清掉
  b.dss.time.update(999);
  provider.load(undefined);
  assert.equal(b.dss.time.update(1), 0);
});

test('时间模块同一语义只走一条路径', () => {
  const lines = codeLines('10-time');
  for (const [what, pattern, owners] of PATHS) {
    /** @type {Set<string>} */
    const found = new Set();
    lines.forEach((line, i) => {
      if (pattern.test(line)) {
        found.add(ownerOf(lines, i));
      }
    });
    assert.deepEqual(Array.from(found).sort(), owners.slice().sort(), what);
  }
});

test('10-time.js 只依赖核心与自身模块', () => {
  /** @type {Set<string>} */
  const used = new Set();
  for (const line of codeLines('10-time')) {
    for (const m of line.matchAll(/\bdss\.(\w+)/g)) {
      used.add(m[1]);
    }
  }
  assert.deepEqual(Array.from(used).sort(), ['cfg', 'emit', 'on', 'save', 'time']);
});
