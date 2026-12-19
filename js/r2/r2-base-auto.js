// R2 base · 自动循环（加载顺序 3/4，content → start → power → auto）
// [模块职责] 在没有 R1 手动点击的前提下，机器按配方自动开工、到期自动收货并续产；保留 R1 手动 API（dss.job.operate）兼容。
//   - 每天（day 事件，R1 的任务结算/作业播报之后）：遍历已建成、自动开启的建筑，有到期作业就收货并立即续产，没有作业就尝试开工。
//     全部走 dss.job.collectFrom / dss.job.startOn，所以配方/原料/无人机/算力/停工的检查与 R1 手动开工完全一致。
//   - 研究数据（mode 'seconds'，10/15/20/30/60 秒）在 tick 里按毫秒倒计时（暂停时不走）；到 0 即自动收货并续产。
//     配方单次耗电（recipe.power，100..1600 电）在开工时从建筑自带储电→所在电网电池扣除（经 R2.base.power.canPayEnergy/payEnergy）。
//   - 多配方：R2.base.recipeOf(b) 解析当前配方（研究站按 tech 选中的研究数据等级；其它建筑按 obj.r2Recipe 选择，否则按配方优先顺序）。
//   - 包裹 dss.job.startOn：只对 mode 'seconds' 或带 power 的配方走 R2 版开工（补秒级计时与单次耗电）；其余配方原样交回 R1。
//   - 包裹 dss.job.operate：对带 R2/tech 多配方的建筑、以及秒级作业，走 R2 版（选中的配方 + 秒级完成判定）；其余建筑原样交回 R1。
// [公开 API]
//   R2.base.auto { enabled?, isEnabled(bOrAddr)、setEnabled(on)、globalEnabled()、setAuto(addr,on)、isEnabled、jobReady(job)、step(addr)、runAll()、tick(e)、track(b)、rebuild()、timed(Map) }
//   R2.base.autoEnabled()、R2.base.setAutoEnabled(on)、R2.base.setAuto(addr,on)、R2.base.isAuto(addr)、R2.base.jobReady(addrOrBuilding)、
//   R2.base.jobStatus(addr)、R2.base.jobProgress(addr)、R2.base.production(filter?)
// [依赖] 运行期用 dss.build、dss.job、dss.drone、dss.recipe、dss.item、dss.compute、dss.time、dss.cfg、R2.base.*（content/start/power 的运行时接口）。
//   载入期只定义函数、包裹 dss.job.startOn/operate、挂钩子；不碰 document/window/localStorage。
// [缺省说明] 自动循环默认开启（R2.base.state.auto.enabled=true，随 r2_base 存档）；单机可用 R2.base.setAuto(addr,false) 关闭（obj.r2Auto=false，随世界树存档）。
//   自动循环“接管”没有额外锁定：任何已建成、开启自动且有配方的机器都会被每日自动处理；jobStatus(addr).auto 表示该机器当前是否被自动循环照看。
{
  globalThis.R2 = globalThis.R2 || {};
  R2.base = R2.base || {};

  /** 自动循环命名空间。 */
  R2.base.auto = R2.base.auto || {};

  /** 正在按毫秒倒计时的秒级作业所在建筑（运行期缓存，键 'block|x|y'；不存档，读档时按建筑 job 重建）。 */
  R2.base.auto.timed = R2.base.auto.timed || new Map();

  /**
   * 运行期键。
   * @param {any} b 建筑记录
   * @returns {string}
   */
  R2.base.auto._key = function (b) {
    return b.block + '|' + b.x + '|' + b.y;
  };

  /**
   * 把地址或建筑记录统一成建筑记录（dss.build.get 给出，带 obj）。取不到返回 null。
   * @param {any} bOrAddr
   * @returns {any | null}
   */
  R2.base.auto._asBuilding = function (bOrAddr) {
    if (!bOrAddr || typeof bOrAddr !== 'object') {
      return null;
    }
    if (typeof bOrAddr.block === 'string' && Number.isInteger(bOrAddr.x) && Number.isInteger(bOrAddr.y)) {
      if (bOrAddr.obj && typeof bOrAddr.type === 'string' && dss.build.known(bOrAddr.type)) {
        return bOrAddr;
      }
      const hit = dss.build.get({ block: bOrAddr.block, x: bOrAddr.x, y: bOrAddr.y });
      return hit && hit.obj ? hit : null;
    }
    return null;
  };

  /**
   * 自动循环全局开关是否开启（缺省 true）。
   * @returns {boolean}
   */
  R2.base.auto.globalEnabled = function () {
    const s = R2.base.state;
    return !!(s && s.auto && s.auto.enabled !== false);
  };

  /**
   * 全局开启/关闭自动循环（随 r2_base 存档）。
   * @param {boolean} on
   * @returns {boolean} 设置后的状态
   */
  R2.base.auto.setEnabled = function (on) {
    if (!R2.base.state || !R2.base.state.auto) {
      R2.base.resetState();
    }
    R2.base.state.auto.enabled = !!on;
    return R2.base.state.auto.enabled;
  };

  /**
   * 某建筑当前是否被自动循环照看（全局开 && 该建筑没有 r2Auto===false）。
   * @param {any} bOrAddr 建筑记录或地址
   * @returns {boolean}
   */
  R2.base.auto.isEnabled = function (bOrAddr) {
    const b = R2.base.auto._asBuilding(bOrAddr);
    if (!b) {
      return false;
    }
    if (!R2.base.auto.globalEnabled()) {
      return false;
    }
    return !(b.obj && b.obj.r2Auto === false);
  };

  /**
   * 单机开启/关闭自动循环（obj.r2Auto=false 存进世界树；开启时删除该键）。
   * @param {{ block: string, x: number, y: number }} addr
   * @param {boolean} on
   * @returns {{ ok: boolean, reason?: string, auto?: boolean }}
   */
  R2.base.auto.setAuto = function (addr, on) {
    const b = dss.build.get(addr);
    if (!b || !b.obj) {
      return { ok: false, reason: 'no_building' };
    }
    if (on) {
      if (Object.prototype.hasOwnProperty.call(b.obj, 'r2Auto')) {
        delete b.obj.r2Auto;
      }
    } else {
      b.obj.r2Auto = false;
    }
    return { ok: true, auto: !!on };
  };

  /**
   * 作业是否已到期可收：秒级作业看 r2LeftMs <= 0；其它按 R1 的天数（今天 >= end）。
   * @param {any} job 建筑 obj.job
   * @returns {boolean}
   */
  R2.base.auto.jobReady = function (job) {
    if (!job) {
      return true;
    }
    if (typeof job.r2LeftMs === 'number') {
      return job.r2LeftMs <= 0;
    }
    return dss.time.day >= job.end;
  };

  /**
   * 把某建筑当前作业登记进秒级倒计时表（没有秒级作业则不登记/移除）。
   * @param {any} b 建筑记录
   * @returns {void}
   */
  R2.base.auto.track = function (b) {
    if (!b || !b.obj || !b.obj.job) {
      return;
    }
    const job = b.obj.job;
    if (typeof job.r2LeftMs === 'number' && job.r2LeftMs > 0) {
      R2.base.auto.timed.set(R2.base.auto._key(b), { block: b.block, x: b.x, y: b.y });
    } else {
      R2.base.auto.timed.delete(R2.base.auto._key(b));
    }
  };

  /**
   * 按当前建筑状态重建秒级倒计时表（load 时调用）。
   * @returns {void}
   */
  R2.base.auto.rebuild = function () {
    R2.base.auto.timed.clear();
    for (const b of dss.build.list()) {
      if (b.obj && b.obj.job && typeof b.obj.job.r2LeftMs === 'number' && b.obj.job.r2LeftMs > 0) {
        R2.base.auto.timed.set(R2.base.auto._key(b), { block: b.block, x: b.x, y: b.y });
      }
    }
  };

  /**
   * 对一座建筑做一步自动循环：到期就收货并续产，没作业就开工。等价于自动版的 operate。
   * @param {{ block: string, x: number, y: number }} addr
   * @returns {any} 成功 { ok: true, collected, end? }；自动关闭 { ok: false, reason: 'auto_off' }；其余拒绝原因同 dss.job
   */
  R2.base.auto.step = function (addr) {
    const b = dss.build.get(addr);
    if (!b || !dss.build.known(b.type)) {
      return { ok: false, reason: 'no_building' };
    }
    const here = { block: b.block, x: b.x, y: b.y };
    if (!dss.build.isBuilt(here)) {
      return { ok: false, reason: 'not_ready' };
    }
    if (!R2.base.auto.isEnabled(b)) {
      return { ok: false, reason: 'auto_off' };
    }
    const job = b.obj.job;
    if (job && !R2.base.auto.jobReady(job)) {
      return { ok: false, reason: 'busy' };
    }
    const recipe = R2.base.recipeOf(b);
    if (!job && !recipe) {
      return { ok: false, reason: 'no_recipe' };
    }
    const got = dss.job.collectFrom(b);
    if (!got.ok) {
      return got;
    }
    if (recipe) {
      return dss.job.startOn(b, recipe, got.collected);
    }
    return { ok: true, collected: got.collected };
  };

  /**
   * 全部建筑的自动循环一遍（每天 day 钩子调用；也可以手动调）。逐座 try/catch，出错不影响其它建筑。
   * @returns {number} 本次成功操作（开工或收货）的建筑数
   */
  R2.base.auto.runAll = function () {
    if (!R2.base.auto.globalEnabled()) {
      return 0;
    }
    let n = 0;
    for (const e of dss.build.list()) {
      try {
        if (!dss.build.known(e.type)) {
          continue;
        }
        const here = { block: e.block, x: e.x, y: e.y };
        if (!dss.build.isBuilt(here) || !R2.base.auto.isEnabled(e)) {
          continue;
        }
        if (!(e.obj && e.obj.job) && !R2.base.recipeOf(e)) {
          continue;
        }
        const res = R2.base.auto.step(here);
        if (res && res.ok) {
          n += 1;
        }
      } catch (err) {
        console.error('[R2.base] 自动循环处理出错：' + e.type, err);
      }
    }
    return n;
  };

  /**
   * tick 钩子：按毫秒倒计时秒级作业；到 0 且自动开启就自动收货并续产（若收货失败，留到下次 day 再试）。
   * @param {{ dt?: number }} e tick 事件 payload
   * @returns {void}
   */
  R2.base.auto.tick = function (e) {
    if (!e || !(e.dt > 0) || R2.base.auto.timed.size === 0) {
      return;
    }
    if (dss.time.paused) {
      return;
    }
    for (const key of Array.from(R2.base.auto.timed.keys())) {
      const p = R2.base.auto.timed.get(key);
      const b = dss.build.get(p);
      if (!b || !b.obj || !b.obj.job || typeof b.obj.job.r2LeftMs !== 'number') {
        R2.base.auto.timed.delete(key);
        continue;
      }
      b.obj.job.r2LeftMs = Math.max(0, b.obj.job.r2LeftMs - e.dt);
      if (b.obj.job.r2LeftMs > 0) {
        continue;
      }
      if (R2.base.auto.isEnabled(b)) {
        try {
          R2.base.auto.step({ block: b.block, x: b.x, y: b.y });
        } catch (err) {
          console.error('[R2.base] 自动循环秒级收货出错：' + b.type, err);
        }
        const after = dss.build.get({ block: b.block, x: b.x, y: b.y });
        if (after && after.obj && after.obj.job && typeof after.obj.job.r2LeftMs === 'number' && after.obj.job.r2LeftMs > 0) {
          R2.base.auto.track(after);
        } else {
          R2.base.auto.timed.delete(key);
        }
      } else {
        R2.base.auto.timed.delete(key);
      }
    }
  };

  // ===================== 包裹 dss.job.startOn / dss.job.operate =====================

  /**
   * R2 版开工（仅用于 mode 'seconds' 或带 power 的配方）：检查顺序与 R1 版一致，额外做单次耗电与秒级计时。
   * @param {any} b 建筑记录
   * @param {any} recipe 配方
   * @param {Record<string, number>} collected 取货段收进核心的物品
   * @returns {any}
   */
  R2.base.auto._startOn = function (b, recipe, collected) {
    const refuse = (reason) => dss.drone.refusal(reason, { collected });
    const here = { block: b.block, x: b.x, y: b.y };
    if (!dss.build.isWorking(here)) {
      return refuse('not_working');
    }
    const out = dss.build.yieldOut(here, recipe.out);
    if (out === null) {
      return refuse('no_yield');
    }
    const box = dss.drone.coreBox(b.block);
    if (!box || !dss.item.has(box, recipe.in)) {
      return refuse('missing_items');
    }
    if (dss.drone.cargo(b.block).free < dss.drone.cargoNeed(b.type, recipe.in)) {
      return refuse('no_drone');
    }
    const power = typeof recipe.power === 'number' && recipe.power > 0 ? recipe.power : 0;
    if (power > 0 && !R2.base.power.canPayEnergy(b, power)) {
      return refuse('no_power');
    }
    if (recipe.tokens > 0 && !dss.compute.plan(recipe.tokens, 'job')) {
      return refuse('compute');
    }
    if (power > 0 && !R2.base.power.payEnergy(b, power)) {
      return refuse('no_power');
    }
    dss.item.take(box, recipe.in);
    const start = dss.time.day;
    let end;
    let totalMs = 0;
    if (recipe.mode === 'seconds') {
      totalMs = Math.round(recipe.seconds * 1000);
      const perDay = dss.cfg.msPerDay && dss.cfg.msPerDay[0] > 0 ? dss.cfg.msPerDay[0] : 30000;
      end = start + Math.max(1, Math.ceil(totalMs / perDay));
    } else if (recipe.mode === 'timer') {
      end = start + Math.max(1, Math.ceil(recipe.days * dss.build.distanceFactor(b.block, b.x, b.y)));
    } else {
      end = dss.job.monthEnd(start);
    }
    const job = {
      start,
      end,
      in: dss.drone.copyItems(recipe.in),
      out,
    };
    if (recipe.mode === 'seconds') {
      job.r2Seconds = recipe.seconds;
      job.r2TotalMs = totalMs;
      job.r2LeftMs = totalMs;
    }
    b.obj.job = job;
    dss.emit('jobstart', {
      block: b.block,
      x: b.x,
      y: b.y,
      type: b.type,
      start,
      end,
      in: dss.drone.copyItems(recipe.in),
      out: dss.drone.copyItems(out),
    });
    if (recipe.mode === 'seconds') {
      R2.base.auto.track(b);
    }
    return { ok: true, collected, end };
  };

  (function () {
    const oldStartOn = dss.job.startOn;
    dss.job.startOn = function (b, recipe, collected) {
      if (!recipe || typeof recipe !== 'object') {
        return oldStartOn.call(this, b, recipe, collected);
      }
      const needPower = typeof recipe.power === 'number' && recipe.power > 0;
      if (recipe.mode !== 'seconds' && !needPower) {
        return oldStartOn.call(this, b, recipe, collected);
      }
      return R2.base.auto._startOn(b, recipe, collected);
    };

    const oldOperate = dss.job.operate;
    dss.job.operate = function (addr) {
      const b = dss.drone.site(addr);
      if (!b) {
        return oldOperate.call(this, addr);
      }
      const managed = (R2.base.recipePref[b.type] || []).length > 0
        || R2.base._foreignRecipes(b.type).length > 0
        || dss.build.field(b.type, 'researchStation');
      const secondsJob = !!(b.obj && b.obj.job && typeof b.obj.job.r2LeftMs === 'number');
      if (!managed && !secondsJob) {
        return oldOperate.call(this, addr);
      }
      if (!dss.build.isBuilt(addr)) {
        return dss.drone.refusal('not_ready');
      }
      const job = b.obj.job;
      if (job && !R2.base.auto.jobReady(job)) {
        return dss.drone.refusal('busy');
      }
      const hadJob = !!job;
      const got = dss.job.collectFrom(b);
      if (!got.ok) {
        return got;
      }
      const recipe = R2.base.recipeOf(b);
      if (!recipe) {
        if (hadJob) {
          dss.warnOnce('recipe:' + b.type, '[dss.recipe] 机器没有配方，只取货不开工：' + b.type);
        }
        return dss.drone.refusal('no_recipe', { collected: got.collected });
      }
      return dss.job.startOn(b, recipe, got.collected);
    };
  })();

  // ===================== 查询 API（UI / tech） =====================

  /**
   * 作业读条进度（秒级作业按毫秒；其它按天，同 R1）。没有建筑/没有作业为 null。
   * @param {{ block: string, x: number, y: number }} addr
   * @returns {number | null} 0..1
   */
  R2.base.jobProgress = function (addr) {
    const b = dss.build.get(addr);
    const job = b && b.obj ? b.obj.job : null;
    if (!job) {
      return null;
    }
    if (typeof job.r2TotalMs === 'number' && typeof job.r2LeftMs === 'number' && job.r2TotalMs > 0) {
      return Math.min(1, Math.max(0, 1 - job.r2LeftMs / job.r2TotalMs));
    }
    return dss.task.elapsed(job.start, job.end);
  };

  /**
   * 兼容入口：作业是否已到期可收。传地址或建筑记录都行；取不到建筑返回 true。
   * @param {any} addrOrBuilding
   * @returns {boolean}
   */
  R2.base.jobReady = function (addrOrBuilding) {
    const b = R2.base.auto._asBuilding(addrOrBuilding);
    return b ? R2.base.auto.jobReady(b.obj.job) : true;
  };

  /**
   * 一座建筑的自动/作业状态（UI 读机器卡用）。
   * @param {{ block: string, x: number, y: number }} addr
   * @returns {any}
   */
  R2.base.jobStatus = function (addr) {
    const b = dss.build.get(addr);
    if (!b || !dss.build.known(b.type)) {
      return { ok: false, reason: 'no_building', addr: addr || null };
    }
    const here = { block: b.block, x: b.x, y: b.y };
    const job = b.obj.job || null;
    let recipe = null;
    try {
      recipe = R2.base.recipeOf(b);
    } catch (err) {
      console.error('[R2.base] 解析配方失败：' + b.type, err);
    }
    let recipeKey = '';
    if (dss.build.field(b.type, 'researchStation')) {
      const hit = R2.base.resolveRecipe(b);
      recipeKey = hit ? hit.key : '';
    } else if (b.obj.r2Recipe) {
      recipeKey = b.obj.r2Recipe;
    } else if (recipe && typeof recipe.key === 'string') {
      recipeKey = recipe.key;
    } else if ((R2.base.recipePref[b.type] || []).length === 0 && dss.recipe.has(b.type)) {
      recipeKey = b.type;
    }
    return {
      ok: true,
      block: b.block,
      x: b.x,
      y: b.y,
      type: b.type,
      name: dss.build.field(b.type, 'name'),
      built: dss.build.isBuilt(here),
      working: dss.build.isWorking(here),
      auto: R2.base.auto.isEnabled(b),
      recipeKey,
      recipeName: recipe && typeof recipe.name === 'string' && recipe.name ? recipe.name : recipeKey,
      powerUse: dss.build.field(b.type, 'powerUse'),
      stop: Object.keys(b.obj.stop || {}),
      job: job ? {
        start: job.start,
        end: job.end,
        totalMs: typeof job.r2TotalMs === 'number' ? job.r2TotalMs : null,
        leftMs: typeof job.r2LeftMs === 'number' ? job.r2LeftMs : null,
        ready: R2.base.auto.jobReady(job),
        progress: R2.base.jobProgress(here),
        in: dss.drone.copyItems(job.in),
        out: dss.drone.copyItems(job.out),
      } : null,
    };
  };

  /**
   * 所有带配方建筑的 jobStatus 列表（按 dss.build.list 顺序）。
   * @param {{ block?: string, type?: string }} [filter]
   * @returns {any[]}
   */
  R2.base.production = function (filter) {
    const f = filter || {};
    const list = f.block !== undefined || f.type !== undefined ? dss.build.list({ block: f.block, type: f.type }) : dss.build.list();
    const out = [];
    for (const e of list) {
      if (!dss.build.known(e.type)) {
        continue;
      }
      const has = dss.build.field(e.type, 'researchStation')
        || (R2.base.recipePref[e.type] || []).length > 0
        || R2.base._foreignRecipes(e.type).length > 0
        || dss.recipe.has(e.type);
      if (!has) {
        continue;
      }
      out.push(R2.base.jobStatus({ block: e.block, x: e.x, y: e.y }));
    }
    return out;
  };

  /**
   * 自动循环全局开关。
   * @returns {boolean}
   */
  R2.base.autoEnabled = function () {
    return R2.base.auto.globalEnabled();
  };

  /**
   * 设置自动循环全局开关（顶层别名）。
   * @param {boolean} on
   * @returns {boolean}
   */
  R2.base.setAutoEnabled = function (on) {
    return R2.base.auto.setEnabled(on);
  };

  /**
   * 单机自动开关（顶层别名）。
   * @param {{ block: string, x: number, y: number }} addr
   * @param {boolean} on
   * @returns {any}
   */
  R2.base.setAuto = function (addr, on) {
    return R2.base.auto.setAuto(addr, on);
  };

  /**
   * 某建筑当前是否被自动循环照看（顶层别名）。
   * @param {{ block: string, x: number, y: number }} addr
   * @returns {boolean}
   */
  R2.base.isAuto = function (addr) {
    const b = dss.build.get(addr);
    return b ? R2.base.auto.isEnabled(b) : false;
  };

  // ===================== 钩子 =====================

  dss.on('day', function () {
    try {
      R2.base.auto.runAll();
    } catch (err) {
      console.error('[R2.base] 自动循环日推进出错', err);
    }
  });

  dss.on('tick', function (e) {
    try {
      R2.base.auto.tick(e);
    } catch (err) {
      console.error('[R2.base] 自动循环 tick 出错', err);
    }
  });

  // 月初（compute 月结、电力结算之后）：电力恢复/算力预支归零后再试一次，避免停工的建筑白等一天。
  dss.on('month', function () {
    try {
      R2.base.auto.runAll();
    } catch (err) {
      console.error('[R2.base] 自动循环月推进出错', err);
    }
  });

  dss.on('load', function () {
    R2.base.auto.rebuild();
  });

  dss.on('newgame', function () {
    R2.base.auto.timed.clear();
  });
}
