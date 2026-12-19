// [模块职责] R2 AI 同流程运行时：为每个 AI 领袖创建一个隔离的 R1/R2 无头实例，加载与玩家相同的
//   基地/电力/自动循环/科技/船坞模块；AI 的产线、研究、造船都直接运行这些模块，不再使用世界层的
//   抽象研究点/资源收入。世界层通过 R2.ai 同步资源、科技、舰船与已建成建筑。
// [公开接口] R2.ai.ensure/ensureAll/get/leaderIds/advanceTo/state/iframe/ready/scriptList
// [依赖] 浏览器 iframe（file:// 下同源 srcdoc），脚本列表由 SCRIPTS 固定；不依赖 R2.world 的载入期状态。
// [存档] 实例的 localStorage 使用父页面 localStorage 的前缀 __r2_ai_<leader>__，与玩家存档隔离；
//   R1/R2 自己的存档提供者负责读写，父页面不合并 AI 存档。
// [说明] 地图/舰队不在此实例内；本文件解决的是“AI 必须用玩家同一套基地/科技/造船流程”，
//   世界层仍通过 R2.world 的现有地图/外交接口行动。
(function () {
  if (typeof globalThis === 'undefined' || !globalThis.R2) return;
  var R2 = globalThis.R2;
  R2.ai = R2.ai || {};

  // 与 index.html 中玩家脚本同一顺序；不要加载 world/bridge/UI。
  var SCRIPTS = [
    'js/00-core.js', 'js/10-time.js', 'js/20-place.js', 'js/21-grid.js', 'js/25-avatar.js',
    'js/30-item.js', 'js/40-build.js', 'js/45-wormhole.js', 'js/50-compute.js', 'js/60-drone.js',
    'js/80-start.js', 'js/90-save.js',
    'js/r2/r2-base-content.js', 'js/r2/r2-base-start.js', 'js/r2/r2-base-power.js',
    'js/r2/r2-base-auto.js',
    'js/r2/r2-tech-data.js', 'js/r2/r2-tech-research.js', 'js/r2/r2-tech-shipyard.js',
    'js/r2/r2-ai-brain.js',
  ];

  var instances = new Map();
  var creating = new Map();
  var ready = false;
  var halted = false;
  var root = typeof document !== 'undefined' ? document : null;

  function storageCall(prefix, op, key, value) {
    try {
      if (op === 'get') return globalThis.localStorage.getItem(prefix + key);
      if (op === 'set') { globalThis.localStorage.setItem(prefix + key, String(value)); return true; }
      if (op === 'remove') { globalThis.localStorage.removeItem(prefix + key); return true; }
      if (op === 'clear') {
        for (var i = globalThis.localStorage.length - 1; i >= 0; i -= 1) {
          var k = globalThis.localStorage.key(i);
          if (k && k.indexOf(prefix) === 0) globalThis.localStorage.removeItem(k);
        }
        return true;
      }
      if (op === 'keys') {
        var out = [];
        for (var j = 0; j < globalThis.localStorage.length; j += 1) {
          var kk = globalThis.localStorage.key(j);
          if (kk && kk.indexOf(prefix) === 0) out.push(kk.slice(prefix.length));
        }
        return out;
      }
    } catch (err) {
      return null;
    }
    return null;
  }
  R2.aiStorageCall = storageCall;

  function makeDocument(leaderId, scripts) {
    var prefix = '__r2_ai_' + leaderId + '__';
    var base = typeof location !== 'undefined' ? location.href : '';
    var abs = [];
    for (var i = 0; i < scripts.length; i += 1) {
      try {
        abs.push(new URL(scripts[i], base).href);
      } catch (err) {
        abs.push(scripts[i]);
      }
    }
    var fake = [
      '(function(){',
      'var P=' + JSON.stringify(prefix) + ';',
      'function call(op,k,v){try{return parent.R2.aiStorageCall(P,op,k,v)}catch(e){return null}}',
      'var fake={',
      'getItem:function(k){return call("get",k)},',
      'setItem:function(k,v){call("set",k,v)},',
      'removeItem:function(k){call("remove",k)},',
      'clear:function(){call("clear")},',
      'key:function(i){var ks=call("keys")||[];return ks[i]||null}',
      '};',
      'try{Object.defineProperty(fake,"length",{get:function(){return (call("keys")||[]).length}})}catch(e){}',
      'try{Object.defineProperty(window,"localStorage",{configurable:true,get:function(){return fake}})}catch(e){try{window.localStorage=fake}catch(e2){}}',
      '})();',
    ].join('');
    var tags = [];
    for (var j = 0; j < abs.length; j += 1) {
      tags.push('<script src="' + abs[j].replace(/"/g, '&quot;') + '"></script>');
    }
    return '<!doctype html><html><head><meta charset="utf-8"><script>' + fake + '</script></head><body>' + tags.join('') + '</body></html>';
  }

  function create(leaderId) {
    if (!leaderId) return Promise.resolve(null);
    if (instances.has(leaderId)) return Promise.resolve(instances.get(leaderId));
    if (creating.has(leaderId)) return creating.get(leaderId);
    if (!root || !root.body) return Promise.resolve(null);
    var prefix = '__r2_ai_' + leaderId + '__';
    var f = root.createElement('iframe');
    f.setAttribute('data-r2-ai', leaderId);
    f.setAttribute('aria-hidden', 'true');
    f.style.cssText = 'position:fixed;left:-99999px;top:-99999px;width:16px;height:16px;border:0;opacity:0;pointer-events:none;';
    var done = new Promise(function (resolve) {
      f.addEventListener('load', function () {
        try {
          var w = f.contentWindow;
          w.dss.boot();
          if (w.R2 && w.R2.tech && typeof w.R2.tech.setPlayer === 'function') {
            w.R2.tech.setPlayer(leaderId);
          }
          // 主循环由父页面按全局日推进；这里先冻结实例时钟。
          if (w.dss.time) {
            w.dss.time.pauseUnlocked = true;
            if (typeof w.dss.time.setPaused === 'function') w.dss.time.setPaused(true);
          }
          var rec = {
            leaderId: leaderId,
            prefix: prefix,
            iframe: f,
            win: w,
            ready: true,
            lastDay: w.dss.time ? w.dss.time.day : 0,
          };
          instances.set(leaderId, rec);
          resolve(rec);
        } catch (err) {
          console.error('[R2.ai] 创建实例失败：' + leaderId, err);
          resolve(null);
        }
      });
      // 某些环境不触发 load（如被 CSP 阻止）时给一次保底探测。
      setTimeout(function () {
        if (!instances.has(leaderId)) {
          try {
            var w = f.contentWindow;
            if (w && w.dss && !w.__r2AiBooted) {
              w.__r2AiBooted = true;
              w.dss.boot();
              if (w.R2 && w.R2.tech && typeof w.R2.tech.setPlayer === 'function') w.R2.tech.setPlayer(leaderId);
              if (w.dss.time) {
                w.dss.time.pauseUnlocked = true;
                if (typeof w.dss.time.setPaused === 'function') w.dss.time.setPaused(true);
              }
              var rec = { leaderId: leaderId, prefix: prefix, iframe: f, win: w, ready: true, lastDay: w.dss.time ? w.dss.time.day : 0 };
              instances.set(leaderId, rec);
              resolve(rec);
            }
          } catch (err) {
            /* 等 load 事件 */
          }
        }
      }, 4000);
    });
    creating.set(leaderId, done);
    f.srcdoc = makeDocument(leaderId, SCRIPTS);
    root.body.appendChild(f);
    return done;
  }

  R2.ai.scriptList = SCRIPTS.slice();
  R2.ai.create = create;
  R2.ai.get = function (leaderId) { return instances.get(leaderId) || null; };
  R2.ai.iframe = function (leaderId) { var r = instances.get(leaderId); return r ? r.iframe : null; };
  R2.ai.state = function (leaderId) {
    var r = instances.get(leaderId);
    if (!r || !r.win) return null;
    var w = r.win;
    return {
      leaderId: leaderId,
      day: w.dss.time ? w.dss.time.day : 0,
      baseReady: !!(w.R2 && w.R2.base),
      techReady: !!(w.R2 && w.R2.tech),
      inventory: w.R2.base && w.R2.base.inventory ? w.R2.base.inventory('station_core') : null,
      techPlayer: w.R2.tech && w.R2.tech.getPlayer ? w.R2.tech.getPlayer() : null,
    };
  };
  R2.ai.ensureAll = function (leaderIds) {
    var ids = leaderIds || [];
    if (!ids.length) return Promise.resolve([]);
    ready = true;
    return Promise.all(ids.map(create)).then(function (list) { return list.filter(Boolean); });
  };
  R2.ai.leaderIds = function () {
    try {
      if (R2.world && typeof R2.world.activeLeaders === 'function') return R2.world.activeLeaders().slice();
    } catch (err) { /* 无世界层 */ }
    return [];
  };

  function advanceOne(rec, days) {
    var w = rec.win;
    if (!w || !w.dss || !w.dss.time) return;
    var cur = w.dss.time.day;
    if (days <= 0 || cur >= days) return;
    var n = days - cur;
    var perDay = 30000;
    try { perDay = w.dss.cfg.msPerDay[w.dss.time.speed] || 30000; } catch (err) { perDay = 30000; }
    for (var i = 0; i < n; i += 1) {
      w.dss.time.advance(1);
      // 与玩家主循环一样给秒级配方推进 1 游戏日的毫秒数；实例时钟本身保持 paused。
      var was = w.dss.time.paused;
      w.dss.time.paused = false;
      try {
        if (w.R2 && w.R2.base && w.R2.base.auto && typeof w.R2.base.auto.tick === 'function') {
          w.R2.base.auto.tick({ dt: perDay });
        }
      } catch (err) {
        console.error('[R2.ai] 秒级推进出错：' + rec.leaderId, err);
      }
      w.dss.time.paused = was;
    }
    rec.lastDay = w.dss.time.day;
  }

  R2.ai.advanceTo = function (day) {
    if (halted) return day;
    for (var rec of instances.values()) {
      advanceOne(rec, day);
    }
    return day;
  };
  /** 对局结束/淘汰/退出时冻结所有实例；新开局或读档时恢复。 */
  R2.ai.setHalted = function (on) {
    halted = !!on;
    return halted;
  };
  R2.ai.haltAll = function () { return R2.ai.setHalted(true); };
  R2.ai.resumeAll = function () { return R2.ai.setHalted(false); };
  R2.ai.isHalted = function () { return halted; };

  R2.ai.clearLeader = function (leaderId) {
    var prefix = '__r2_ai_' + leaderId + '__';
    try {
      for (var i = globalThis.localStorage.length - 1; i >= 0; i -= 1) {
        var k = globalThis.localStorage.key(i);
        if (k && k.indexOf(prefix) === 0) globalThis.localStorage.removeItem(k);
      }
    } catch (err) {
      /* 无存储时忽略 */
    }
  };
  R2.ai.clearAll = function () {
    try {
      for (var i = globalThis.localStorage.length - 1; i >= 0; i -= 1) {
        var k = globalThis.localStorage.key(i);
        if (k && k.indexOf('__r2_ai_') === 0) globalThis.localStorage.removeItem(k);
      }
    } catch (err) {
      /* 无存储时忽略 */
    }
  };
  R2.ai.destroy = function (leaderId) {
    var rec = instances.get(leaderId);
    if (!rec) return;
    try { if (rec.iframe && rec.iframe.parentNode) rec.iframe.parentNode.removeChild(rec.iframe); } catch (err) { /* 忽略 */ }
    instances.delete(leaderId);
    creating.delete(leaderId);
    R2.ai.clearLeader(leaderId);
  };
  R2.ai.destroyAll = function () {
    for (var id of Array.from(instances.keys())) R2.ai.destroy(id);
  };

  // 与父游戏日同步；父页面暂停时不会收到 day 事件，实例也自然停止。
  if (typeof dss !== 'undefined' && dss && typeof dss.on === 'function') {
    dss.on('r2_world_start', function () {
      try {
        if (R2.world && typeof R2.world.activeLeaders === 'function') {
          var ids = R2.world.activeLeaders().filter(function (id) { return id !== R2.world.playerLeader(); });
          R2.ai.destroyAll();
          R2.ai.resumeAll();
          for (var ci = 0; ci < ids.length; ci += 1) R2.ai.clearLeader(ids[ci]);
          R2.ai.ensureAll(ids);
        }
      } catch (err) {
        console.error('[R2.ai] 世界开局创建实例失败', err);
      }
    });
    dss.on('boot', function () {
      try {
        if (R2.world && typeof R2.world.isStarted === 'function' && R2.world.isStarted()) {
          var ids = R2.world.activeLeaders().filter(function (id) { return id !== R2.world.playerLeader(); });
          try {
            var v = R2.world.victory && R2.world.victory();
            R2.ai.setHalted(!!(v && v.gameOver));
          } catch (err2) { /* 按未结束处理 */ }
          R2.ai.ensureAll(ids);
        }
      } catch (err) {
        console.error('[R2.ai] 读档创建实例失败', err);
      }
    });
    dss.on('day', function (e) {
      var day = e && typeof e.day === 'number' ? e.day : (dss.time ? dss.time.day : 0);
      R2.ai.advanceTo(day);
    });
    dss.on('newgame', function () {
      // 玩家重新开局时清掉上一局 AI 的独立存档；读档不会触发 newgame。
      R2.ai.destroyAll();
      R2.ai.clearAll();
      R2.ai.resumeAll();
    });
    dss.on('r2_world_victory', function () {
      // 对局结束；已淘汰的实例由世界层 destroy，其余实例由本运行层冻结。
      R2.ai.haltAll();
    });
  }
})();
