// @ts-check
// [模块职责] 块 B 时间 js/10-time.js 的单测；只载入 00-core 与 10-time（final/interfaces.md §17）。
// [公开接口] 无（node --test 直接运行）；行为测试的 test 名＝tmp/plan/acceptance/B.feature 的 Scenario 标题；
//   另有一个不在 B.feature 里的行为测试「读时间存档时按当前 cfg 校正且缺字段或畸形存档不抛」（独立审查 F1、F3，协调者派工备注 7）；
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
  ['整数判定只在两个判定入口', /Number\.isInteger\(/, ['isDays', 'isSpeed']],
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
 * @param {string} name 'RangeError'、'TypeError' 或 'Error'
 */
function throwsNamed(fn, name) {
  assert.throws(fn, (err) => {
    assert.equal(err.name, name);
    assert.ok(String(err.message).startsWith('[dss.time] '), String(err.message));
    return true;
  });
}

/**
 * 在新上下文里按 cfg 读一份 time 存档，取读完后的状态与告警。
 * @param {any} data 传给 time 提供者 load 的值
 * @param {{ msPerDay?: number[], defaultSpeed?: number }} [cfg] 读档前改的 cfg 键
 * @returns {{ state: any, keys: string[], warns: any[][], dss: any, logs: { warn: any[][], error: any[][] } }}
 *   state＝读完后提供者 save() 的值；keys＝告警过的 warnOnce 键（排序）；warns＝console.warn 的各次参数
 */
function readSave(data, cfg) {
  const { dss, logs } = loadTime();
  Object.assign(dss.cfg, cfg || {});
  const provider = dss.save.get('time');
  provider.load(data);
  return {
    state: plain(provider.save()),
    keys: Object.keys(dss.warnedKeys).sort(),
    warns: logs.warn,
    dss,
    logs,
  };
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
  // 一月几天、一年几月取自 cfg，后人改了即生效（§14：daysPerMonth、monthsPerYear 是可调的全局规则键；B.feature 历法场景）
  dss.cfg.daysPerMonth = 10;
  dss.cfg.monthsPerYear = 4;
  assert.deepEqual(plain(dss.time.date(39)), { year: 7, month: 4, day: 10 });
  assert.deepEqual(plain(dss.time.date(45)), { year: 8, month: 1, day: 6 });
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
  // 非数不是毫秒数，按参数域抛 RangeError（§5.2 dtMs 非负有限数；§1 第 6 条）
  throwsNamed(() => dss.time.update('1000'), 'RangeError');
  assert.equal(dss.time.day, 6);

  // 达到上限时零头「截到不足一天」而不是清零（§5.2）：10500 毫秒推 3 天后还留着 500，再给 500 就满一天
  assert.equal(dss.time.update(10500), 3);
  assert.equal(dss.time.update(500), 1);
  // 单帧上限取自 cfg，后人改了即生效（§14 maxDaysPerFrame）
  dss.cfg.maxDaysPerFrame = 2;
  assert.equal(dss.time.update(10000), 2);
  assert.equal(dss.time.day, 12);

  // 每推进一天后重读暂停位：day 事件的处理函数里暂停，当帧就停，不把攒够的天数一口气推完（§5.2「paused 时直接返回 0」与 update JSDoc「当帧生效」）
  const mid = loadTime();
  mid.dss.cfg.msPerDay = [1000];
  mid.dss.time.unlock('pause');
  mid.dss.on('day', () => {
    mid.dss.time.setPaused(true);
  });
  assert.equal(mid.dss.time.update(3000), 1);
  assert.equal(mid.dss.time.day, 1);

  // 当前速度档在 cfg.msPerDay 里没有正毫秒数（配错）：抛 Error 而不是悄悄不走或乱走；经 tick 触发时由 emit 记一条错误、时间不动（§5.2 单帧推进、§1 第 6 条第三档；保留判断「非法 cfg 抛 Error」经独立审查接受，review-b §6 第 4 条）
  for (const table of [[], [0], [-5], ['x']]) {
    const bad = loadTime();
    bad.dss.cfg.msPerDay = table;
    throwsNamed(() => bad.dss.time.update(1000), 'Error');
    bad.dss.emit('tick', { dt: 1000 });
    assert.equal(bad.dss.time.day, 0, JSON.stringify(table));
    assert.equal(bad.logs.error.length, 1, JSON.stringify(table));
  }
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
  // 置 false 恒允许（§5.3），哪怕暂停还没解锁
  assert.equal(dss.time.setPaused(false), true);
  assert.deepEqual(got, [['speed', { speed: 0, paused: false }]]);
  got.length = 0;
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
  // 参数类型错是调用方编程错误（§1 第 6 条）：抛 TypeError，不当成「没解锁」悄悄返回（§5.3 unlock/setPaused 的参数域）
  throwsNamed(() => dss.time.unlock('fast'), 'TypeError');
  throwsNamed(() => dss.time.setPaused(1), 'TypeError');
  throwsNamed(() => dss.time.setPaused(undefined), 'TypeError');
  assert.equal(dss.time.paused, false);
  // 'pause' 已解锁也不是速度档：setSpeed 拒绝、不改速度（§5.3 setSpeed(i) 只收速度档下标）
  assert.equal(dss.time.setSpeed('pause'), false);
  assert.equal(dss.time.speed, 1);
  // speed 事件报的是切到的那一档（§15 speed payload）
  got.length = 0;
  assert.equal(dss.time.setSpeed(0), true);
  assert.deepEqual(got, [['speed', { speed: 0, paused: false }]]);
  // 重复解锁无操作：已解锁表里不出现重复项（§5.3 unlock/isUnlocked 幂等）
  dss.time.unlock(1);
  assert.deepEqual(plain(dss.time.saveState().unlocked), [0, 1]);
});

test('tick 事件驱动时间推进', () => {
  const { dss, logs } = loadTime();
  dss.cfg.msPerDay = [1000];
  dss.emit('tick', { dt: 1000 });
  assert.equal(dss.time.day, 1);
  assert.equal(logs.error.length, 0);
  // tick 没带合用的 dt：update 的 RangeError 不被钩子吞掉，由 emit 记一条错误（§1 第 6 条第三档），时间不动
  dss.emit('tick', {});
  assert.equal(dss.time.day, 1);
  assert.equal(logs.error.length, 1);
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

  // 新上下文与存档时同配置（两个速度档）；配置缩短后的读档见下一个测试（独立审查 F2：旧测试用缺省 cfg 读旧档，把未校正行为钉死）
  const b = loadTime();
  b.dss.cfg.msPerDay = [30000, 10000];
  const provider = b.dss.save.get('time');
  const got = record(b.dss, ['speed', 'day']);
  provider.load(saved);
  assert.equal(b.dss.time.day, 45);
  assert.equal(b.dss.time.speed, 1);
  assert.equal(b.dss.time.paused, true);
  assert.equal(b.dss.time.isUnlocked(1), true);
  assert.equal(b.dss.time.isUnlocked('pause'), true);
  assert.deepEqual(plain(provider.save()), { day: 45, speed: 1, paused: true, unlocked: [0, 1], pause: true });
  // 合用的存档读入不告警、不发事件
  assert.equal(b.logs.warn.length, 0);
  assert.equal(got.length, 0);
  // 存出去的是拷贝：改存档对象不影响运行期（§3 提供者 save 返回 JSON 可序列化快照；变异 T32）
  provider.save().unlocked.length = 0;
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
  // 新开局不告警；缺省档不是 0 时新开局选中并解锁的是缺省档
  assert.equal(b.logs.warn.length, 0);
  const c = readSave(undefined, { msPerDay: [30000, 10000], defaultSpeed: 1 });
  assert.deepEqual(c.state, { day: 0, speed: 1, paused: false, unlocked: [1], pause: false });
  assert.equal(c.warns.length, 0);
});

// 防的真实失败：独立审查 F1（后人缩短 cfg.msPerDay 后读旧档，update 每帧抛错、时间冻结；出处 tmp/dispatch/followups.md 第 2 条，协调者自裁）
// 与 F3（缺字段的存档在读档时抛 TypeError 打断启动；协调者派工备注 7：缺字段回落缺省并 warnOnce，不抛）。
test('读时间存档时按当前 cfg 校正且缺字段或畸形存档不抛', () => {
  const three = { msPerDay: [30000, 10000, 3000] };
  const ok = { day: 45, speed: 0, paused: false, unlocked: [0], pause: false };

  // F1：存档选的是速度档 1，当前配置只剩档 0 → 档 1 从已解锁里去掉，速度回落到最高的已解锁档，各告警一次
  const cut = readSave({ day: 45, speed: 1, paused: false, unlocked: [0, 1], pause: false });
  assert.deepEqual(cut.state, ok);
  assert.deepEqual(cut.keys, ['time:load:speed', 'time:load:unlocked']);
  assert.equal(cut.warns.length, 2);
  assert.ok(cut.warns.every((w) => String(w[0]).startsWith('[dss.time] ')), String(cut.warns[0][0]));
  // 读完时间照常走：tick 不再每帧报错
  cut.dss.emit('tick', { dt: 30000 });
  assert.equal(cut.dss.time.day, 46);
  assert.equal(cut.logs.error.length, 0);
  // 同一个键再读一遍不重复告警
  cut.dss.save.get('time').load({ day: 45, speed: 1, paused: false, unlocked: [0, 1], pause: false });
  assert.equal(cut.warns.length, 2);

  // 越界的速度回落到「最高」的已解锁档：不是缺省档，也不是数组里最后一个
  const high = readSave({ day: 1, speed: 3, paused: false, unlocked: [0, 2, 1, 3], pause: false }, three);
  assert.deepEqual(high.state, { day: 1, speed: 2, paused: false, unlocked: [0, 2, 1], pause: false });
  assert.deepEqual(high.keys, ['time:load:speed', 'time:load:unlocked']);
  // 范围内但没解锁的速度同样回落；已解锁表本身合用就不为它告警
  const locked = readSave({ day: 1, speed: 1, paused: false, unlocked: [0, 2], pause: false }, three);
  assert.deepEqual(locked.state, { day: 1, speed: 2, paused: false, unlocked: [0, 2], pause: false });
  assert.deepEqual(locked.keys, ['time:load:speed']);
  // 速度不是数（哪怕恰好是已解锁的 'pause'）也回落
  const word = readSave({ day: 1, speed: 'pause', paused: false, unlocked: [0, 1], pause: true }, three);
  assert.deepEqual(word.state, { day: 1, speed: 1, paused: false, unlocked: [0, 1], pause: true });
  assert.deepEqual(word.keys, ['time:load:speed']);
  // 同一份再读一遍（此时暂停已是解锁状态）结果不变（独立审查 F1/F3；协调者派工备注 7）
  word.dss.save.get('time').load({ day: 1, speed: 'pause', paused: false, unlocked: [0, 1], pause: true });
  assert.equal(word.dss.time.speed, 1);
  // 没写速度回落缺省档，不是最高档
  const noSpeed = readSave({ day: 1, paused: false, unlocked: [0, 2], pause: false }, three);
  assert.deepEqual(noSpeed.state, { day: 1, speed: 0, paused: false, unlocked: [0, 2], pause: false });
  assert.deepEqual(noSpeed.keys, ['time:load:speed']);

  // 已解锁表：不是下标的项（负数、小数、'pause'、越界）去掉并告警；重复的并掉、缺省档补上都不算毛病
  const junk = readSave({ day: 1, speed: 1, paused: false, unlocked: [1, -1, 1.5, 'pause', 9], pause: false }, three);
  assert.deepEqual(junk.state, { day: 1, speed: 1, paused: false, unlocked: [0, 1], pause: false });
  assert.deepEqual(junk.keys, ['time:load:unlocked']);
  const dup = readSave({ day: 1, speed: 1, paused: false, unlocked: [1, 1, 2], pause: false }, three);
  assert.deepEqual(dup.state, { day: 1, speed: 1, paused: false, unlocked: [0, 1, 2], pause: false });
  assert.deepEqual(dup.keys, []);
  // 缺省档不是 0 时，补上的是缺省档
  const other = readSave({ day: 2, speed: 0, paused: false, unlocked: [0], pause: false }, { msPerDay: [30000, 10000], defaultSpeed: 1 });
  assert.deepEqual(other.state, { day: 2, speed: 0, paused: false, unlocked: [1, 0], pause: false });
  assert.deepEqual(other.keys, []);
  const notList = readSave({ day: 1, speed: 0, paused: false, unlocked: 'all', pause: false }, three);
  assert.deepEqual(notList.state, { day: 1, speed: 0, paused: false, unlocked: [0], pause: false });
  assert.deepEqual(notList.keys, ['time:load:unlocked']);

  // 天数：只收非负整数（0 合用）
  assert.deepEqual(readSave({ day: 0, speed: 0, paused: false, unlocked: [0], pause: false }).keys, []);
  for (const day of [-1, 1.5, '3', null]) {
    const bad = readSave({ day, speed: 0, paused: false, unlocked: [0], pause: false });
    assert.deepEqual(bad.state, { day: 0, speed: 0, paused: false, unlocked: [0], pause: false }, String(day));
    assert.deepEqual(bad.keys, ['time:load:day'], String(day));
  }

  // 暂停：暂停没解锁的存档不能读成暂停着（否则没有恢复按钮，时间永远不走）；两个键都只收布尔
  const stuck = readSave({ day: 1, speed: 0, paused: true, unlocked: [0], pause: false });
  assert.deepEqual(stuck.state, { day: 1, speed: 0, paused: false, unlocked: [0], pause: false });
  assert.deepEqual(stuck.keys, ['time:load:paused']);
  const pausedWord = readSave({ day: 1, speed: 0, paused: 'yes', unlocked: [0], pause: true });
  assert.deepEqual(pausedWord.state, { day: 1, speed: 0, paused: false, unlocked: [0], pause: true });
  assert.deepEqual(pausedWord.keys, ['time:load:paused']);
  const pauseNum = readSave({ day: 1, speed: 0, paused: true, unlocked: [0], pause: 1 });
  assert.deepEqual(pauseNum.state, { day: 1, speed: 0, paused: false, unlocked: [0], pause: false });
  assert.deepEqual(pauseNum.keys, ['time:load:pause', 'time:load:paused']);

  // F3：缺字段（含全缺）与根本不是对象的存档都不抛，按新开局的值读，每个字段告警一次
  const fresh = { day: 0, speed: 0, paused: false, unlocked: [0], pause: false };
  const all = ['time:load:day', 'time:load:pause', 'time:load:paused', 'time:load:speed', 'time:load:unlocked'];
  for (const data of [{}, null, 7, 'x', []]) {
    const bad = readSave(data);
    assert.deepEqual(bad.state, fresh, JSON.stringify(data));
    assert.deepEqual(bad.keys, all, JSON.stringify(data));
    assert.equal(bad.warns.length, 5, JSON.stringify(data));
  }
  const part = readSave({ day: 5 });
  assert.deepEqual(part.state, { day: 5, speed: 0, paused: false, unlocked: [0], pause: false });
  assert.deepEqual(part.keys, all.filter((k) => k !== 'time:load:day'));
  // 告警里带着回落后的值与存档原值，便于排查
  const dayWarn = readSave({ day: -1, speed: 0, paused: false, unlocked: [0], pause: false }).warns[0];
  assert.ok(String(dayWarn[0]).includes('time.day') && String(dayWarn[0]).includes('改用 0'), String(dayWarn[0]));
  assert.deepEqual(plain(dayWarn[1]), { day: -1, speed: 0, paused: false, unlocked: [0], pause: false });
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
  assert.deepEqual(Array.from(used).sort(), ['cfg', 'emit', 'on', 'save', 'time', 'warnOnce']);
});
