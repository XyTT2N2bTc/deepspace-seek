// @ts-check
// [模块职责] 块 B 时间，加载序号 2：游戏内日期（从开局第 0 天起的天数）、历法推算、按天推进并发 day/month/year 事件、速度档与暂停的解锁、time 存档提供者。
// [公开接口]
//   状态（都由 dss.time.loadState 写出初值，载入期以 undefined 调一次）：
//         dss.time.day（从开局第 0 天起过了多少天，非负整数，唯一的日期状态）、dss.time.speed（当前速度档下标，指向 dss.cfg.msPerDay）、
//         dss.time.paused（是否暂停，升级解锁后才可置 true）、dss.time.unlocked（已解锁的速度档下标数组，默认只有 dss.cfg.defaultSpeed）、
//         dss.time.pauseUnlocked（暂停是否已解锁）、dss.time.acc（update 攒下的不足一天的毫秒零头，不存档）
//   历法：dss.time.date(day)、dss.time.format(day)、dss.time.checkDays(value, what)
//   推进：dss.time.advance(n)、dss.time.update(dtMs)
//   速度：dss.time.isSpeed(i)、dss.time.unlock(what)、dss.time.isUnlocked(what)、dss.time.setSpeed(i)、dss.time.setPaused(on)、dss.time.emitSpeed()
//   存档：dss.time.saveState()、dss.time.loadState(data)，登记为存档提供者 'time'
//   事件（本文件发出）：day { day, date }、month { day, year, month }、year { day, year }、speed { speed, paused }；订阅 tick { dt }
//   cfg 键：daysPerMonth、monthsPerYear、startYear、msPerDay（数组，每个速度档一天多少毫秒）、defaultSpeed、maxDaysPerFrame
// [覆盖与扩展点] 后人怎么扩展本文件：
//   - 改数值：在后加载的新文件里重新赋值，一行一键，例 dss.cfg.msPerDay = [30000, 10000, 3000];（加速度档就是往数组里加数，再由升级内容调 dss.time.unlock(下标)）；
//   - 改行为：重赋值或包裹 dss.time.<函数>，例 dss.time.advance = (old => function (n) { return old.call(this, n); })(dss.time.advance);（内部互调已全部经 dss.time 查找，覆盖即生效）；
//   - 跟着时间走的逻辑不要改本文件，在自己的文件里 dss.on('day' 或 'month' 或 'year', 处理函数)；同一事件的处理顺序＝脚本加载顺序；
//   - 「伪暂停」的具体含义留给升级内容棒：本棒只提供受解锁限制的 paused 位，paused 为真时 update 不推进（advance 仍可直接调）；
//   - 一个语义只有一个入口（tests/10-time.test.js 的邻接表逐条检查）：缺省状态在 loadState、天数校验在 checkDays、速度档下标范围在 isSpeed、
//     解锁查询在 isUnlocked、发 speed 事件在 emitSpeed、发 day/month/year 在 advance；要加新路径先改那张表；
//   - 废弃旧代码：无 JSDoc 的行前后插斜杠星号与星号斜杠；含 JSDoc 的函数改用 if (0) { 与 } 包起（避开星号斜杠冲突）。
// [本棒未写的档] 无（P0 全完成；本块无 P1/P2）。
// 载入期只做定义、登记与挂钩子，不碰 document、window、localStorage、requestAnimationFrame（final/interfaces.md §1 第 5 条）。

globalThis.dss = globalThis.dss || {};
dss.time = dss.time || {};

dss.cfg.daysPerMonth = 30;
dss.cfg.monthsPerYear = 12;
dss.cfg.startYear = 2401;
dss.cfg.msPerDay = [30000];
dss.cfg.defaultSpeed = 0;
dss.cfg.maxDaysPerFrame = 3;

/**
 * @typedef {object} TimeSave time 存档提供者存取的值
 * @property {number} day 从开局第 0 天起过了多少天
 * @property {number} speed 当前速度档下标
 * @property {boolean} paused 是否暂停
 * @property {number[]} unlocked 已解锁的速度档下标
 * @property {boolean} pause 暂停是否已解锁
 */

/**
 * time 存档提供者的 load，也是全部时间状态的唯一初值来源（本文件载入期以 undefined 调一次）：
 * 装回 dss.time.day、speed、paused、unlocked（拷贝）、pauseUnlocked，并清掉不足一天的零头 acc。
 * 存档值原样装回，不按当前 dss.cfg.msPerDay 校验。
 * @param {TimeSave | undefined} data
 *   undefined（新开局或存档里没有 time）归 { day: 0, speed: dss.cfg.defaultSpeed, paused: false, unlocked: [dss.cfg.defaultSpeed], pause: false }
 * @returns {void}
 */
dss.time.loadState = function (data) {
  const d = data || {
    day: 0,
    speed: dss.cfg.defaultSpeed,
    paused: false,
    unlocked: [dss.cfg.defaultSpeed],
    pause: false,
  };
  dss.time.day = d.day;
  dss.time.speed = d.speed;
  dss.time.paused = d.paused;
  dss.time.unlocked = d.unlocked.slice();
  dss.time.pauseUnlocked = d.pause;
  dss.time.acc = 0;
};

dss.time.loadState(undefined);

/**
 * time 存档提供者的 save：取当前时间状态。
 * @returns {TimeSave}
 */
dss.time.saveState = function () {
  return {
    day: dss.time.day,
    speed: dss.time.speed,
    paused: dss.time.paused,
    unlocked: dss.time.unlocked.slice(),
    pause: dss.time.pauseUnlocked,
  };
};

/**
 * 校验天数参数：须为非负整数，否则 throw RangeError，消息为 '[dss.time] ' + what + '须为非负整数：' + 值。
 * @param {any} value 待校验的值
 * @param {string} what 这个参数叫什么，如 '天数'、'advance 的天数'
 * @returns {void}
 */
dss.time.checkDays = function (value, what) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError('[dss.time] ' + what + '须为非负整数：' + String(value));
  }
};

/**
 * 把天数换算成年月日。
 * @param {number} [day] 缺省 dss.time.day；非负整数，否则 throw RangeError
 * @returns {{ year: number, month: number, day: number }} 月、日从 1 起；year = dss.cfg.startYear + floor(day / (daysPerMonth * monthsPerYear))
 */
dss.time.date = function (day) {
  const d = day === undefined ? dss.time.day : day;
  dss.time.checkDays(d, '天数');
  const perMonth = dss.cfg.daysPerMonth;
  const perYear = perMonth * dss.cfg.monthsPerYear;
  const inYear = d % perYear;
  return {
    year: dss.cfg.startYear + Math.floor(d / perYear),
    month: Math.floor(inYear / perMonth) + 1,
    day: (inYear % perMonth) + 1,
  };
};

/**
 * 把天数格式化成日期文字。
 * @param {number} [day] 缺省 dss.time.day；非负整数，否则 throw RangeError
 * @returns {string} 'YYYY.MM.DD'，年补足 4 位，月日补足 2 位
 */
dss.time.format = function (day) {
  const date = dss.time.date(day);
  return [
    String(date.year).padStart(4, '0'),
    String(date.month).padStart(2, '0'),
    String(date.day).padStart(2, '0'),
  ].join('.');
};

/**
 * 推进 n 天。每天：dss.time.day 加 1，发 day { day, date }；逢某月第 1 天再发 month { day, year, month }；
 * 逢某年第 1 月第 1 天再发 year { day, year }。顺序固定 日→月→年；payload 里的日期都指推进后的新一天。
 * 不看 paused（paused 只挡 update）。
 * @param {number} [n=1] 非负整数，否则 throw RangeError；0 为无操作
 * @returns {number} 推进后的 dss.time.day
 */
dss.time.advance = function (n) {
  const count = n === undefined ? 1 : n;
  dss.time.checkDays(count, 'advance 的天数');
  for (let i = 0; i < count; i += 1) {
    dss.time.day += 1;
    const day = dss.time.day;
    const date = dss.time.date(day);
    dss.emit('day', { day, date });
    if (date.day === 1) {
      dss.emit('month', { day, year: date.year, month: date.month });
      if (date.month === 1) {
        dss.emit('year', { day, year: date.year });
      }
    }
  }
  return dss.time.day;
};

/**
 * 主循环每帧调用（由本文件挂的 tick 钩子调）。paused 时直接返回 0，暂停期间的毫秒不累加。
 * 累加 dtMs；每满 dss.cfg.msPerDay[dss.time.speed] 毫秒推进一天，单次最多推进 dss.cfg.maxDaysPerFrame 天，
 * 达到上限后丢弃多余累加（零头截到不足一天）。每推进一天后重读速度与暂停，事件处理函数里调速或暂停当帧生效。
 * 当前速度档在 dss.cfg.msPerDay 里不是正数（下标越界或配错）时 throw Error。
 * @param {number} dtMs 非负有限数，否则 throw RangeError
 * @returns {number} 本次推进的天数
 */
dss.time.update = function (dtMs) {
  if (typeof dtMs !== 'number' || !Number.isFinite(dtMs) || dtMs < 0) {
    throw new RangeError('[dss.time] update 的毫秒数须为非负有限数：' + String(dtMs));
  }
  if (dss.time.paused) {
    return 0;
  }
  dss.time.acc += dtMs;
  let days = 0;
  while (!dss.time.paused) {
    const per = dss.cfg.msPerDay[dss.time.speed];
    if (!(per > 0)) {
      throw new Error('[dss.time] cfg.msPerDay 里没有速度档 ' + String(dss.time.speed) + ' 的正毫秒数');
    }
    if (dss.time.acc < per) {
      break;
    }
    if (days >= dss.cfg.maxDaysPerFrame) {
      dss.time.acc = dss.time.acc % per;
      break;
    }
    dss.time.acc -= per;
    dss.time.advance(1);
    days += 1;
  }
  return days;
};

dss.on('tick', function (e) {
  dss.time.update(e.dt);
});

/**
 * i 是不是 dss.cfg.msPerDay 里有的速度档下标（范围内的整数）。
 * @param {any} i
 * @returns {boolean}
 */
dss.time.isSpeed = function (i) {
  return Number.isInteger(i) && i >= 0 && i < dss.cfg.msPerDay.length;
};

/**
 * 解锁速度档或暂停（由升级内容调用；重复解锁无操作）。
 * @param {number|'pause'} what 速度档下标（须为 dss.cfg.msPerDay 范围内的整数，否则 throw RangeError）或 'pause'；其他类型 throw TypeError
 * @returns {void}
 */
dss.time.unlock = function (what) {
  if (what === 'pause') {
    dss.time.pauseUnlocked = true;
    return;
  }
  if (typeof what !== 'number') {
    throw new TypeError('[dss.time] unlock 的参数须为速度档下标或 \'pause\'：' + String(what));
  }
  if (!dss.time.isSpeed(what)) {
    throw new RangeError('[dss.time] unlock 的速度档下标越界：' + String(what));
  }
  if (!dss.time.isUnlocked(what)) {
    dss.time.unlocked.push(what);
  }
};

/**
 * 某个速度档或暂停是否已解锁。
 * @param {number|'pause'} what
 * @returns {boolean} 是否已解锁；默认仅 dss.cfg.defaultSpeed 已解锁
 */
dss.time.isUnlocked = function (what) {
  if (what === 'pause') {
    return dss.time.pauseUnlocked;
  }
  return dss.time.unlocked.includes(what);
};

/**
 * 发 speed { speed, paused }，报告当前速度档与暂停位（setSpeed、setPaused 成功后调）。
 * @returns {void}
 */
dss.time.emitSpeed = function () {
  dss.emit('speed', { speed: dss.time.speed, paused: dss.time.paused });
};

/**
 * 切换速度档。未解锁或越界返回 false 不变；成功发 speed { speed, paused } 并返回 true。
 * @param {number} i 速度档下标
 * @returns {boolean}
 */
dss.time.setSpeed = function (i) {
  if (!dss.time.isSpeed(i) || !dss.time.isUnlocked(i)) {
    return false;
  }
  dss.time.speed = i;
  dss.time.emitSpeed();
  return true;
};

/**
 * 暂停或恢复。'pause' 未解锁时置 true 返回 false 不变；置 false 恒允许。成功发 speed { speed, paused } 并返回 true。
 * @param {boolean} on 非布尔 throw TypeError
 * @returns {boolean}
 */
dss.time.setPaused = function (on) {
  if (typeof on !== 'boolean') {
    throw new TypeError('[dss.time] setPaused 的参数须为布尔：' + String(on));
  }
  if (on && !dss.time.isUnlocked('pause')) {
    return false;
  }
  dss.time.paused = on;
  dss.time.emitSpeed();
  return true;
};

dss.save.register('time', { save: function () { return dss.time.saveState(); }, load: function (data) { dss.time.loadState(data); } });
