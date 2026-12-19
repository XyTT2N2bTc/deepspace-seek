// @ts-check
// [模块职责] R2 平衡 A 后“正常新局无作弊到首艘船”的整局回归：真实建造链→研究数据 I→T2 科技→装配厂配方选择产船体/模块→真实船坞→组装→bridge 激活→加注/跃迁。
// [公开接口] 无（node --test tests/r2-ship-loop.test.js）。
// [依赖] tests/_harness.js 的 load；按真实顺序载入 R1 全部脚本与 R2 base/tech/world/bridge/gameover（不含 UI）。只用真实资源/配方/科技与 UI 等价 API，不使用 free 放置/注入资源；时间只做加速。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./_harness.js');

const FULL = [
  '00-core', '10-time', '20-place', '21-grid', '25-avatar', '30-item', '40-build', '45-wormhole',
  '50-compute', '60-drone', '80-start', '90-save',
  'r2/r2-base-content', 'r2/r2-base-start', 'r2/r2-base-power', 'r2/r2-base-auto',
  'r2/r2-tech-data', 'r2/r2-tech-research', 'r2/r2-tech-shipyard',
  'r2/r2-world-data', 'r2/r2-world', 'r2/r2-bridge', 'r2/r2-gameover',
];
const S = 'station_core';
const A = (x, y) => ({ block: S, x, y });

test('平衡 A 正常新局无作弊闭环：到首艘船并激活/加注/跃迁', () => {
  const h = load(FULL, { storage: true });
  const dss = h.dss;
  dss.boot();
  const R2 = h.ctx.R2;
  const B = R2.base;
  const T = R2.tech;
  const W = R2.world;
  W.start('deepseek', 2, { seed: 20261219 });
  const core = () => dss.wormhole.coreOf(S);
  const box = () => dss.build.container(core());
  const inv = (item) => dss.item.count(box(), item);
  const cargo = () => dss.drone.cargo(S);
  const built = (x, y) => dss.build.isBuilt(A(x, y));
  const builtOf = (type) => dss.build.list({ block: S }).filter((b) => b.type === type && built(b.x, b.y));
  const advance = (n) => { for (let i = 0; i < n; i += 1) dss.time.advance(1); };
  const advanceUntil = (fn, maxDays) => {
    for (let i = 0; i < (maxDays || 300); i += 1) {
      if (fn()) return true;
      dss.time.advance(1);
    }
    return !!fn();
  };
  const findSpot = (type, deckOnly) => {
    if (deckOnly) {
      for (let y = 14; y <= 31; y += 1) for (let x = 14; x <= 41; x += 1) {
        try { const f = dss.build.fit(S, type, x, y); if (f && f.ok) return { x, y }; } catch (err) { /* skip */ }
      }
      return null;
    }
    for (let y = 0; y <= 46; y += 1) for (let x = 0; x <= 56; x += 1) {
      try { const f = dss.build.fit(S, type, x, y); if (f && f.ok) return { x, y }; } catch (err) { /* skip */ }
    }
    return null;
  };
  const place = (type, x, y) => {
    const r = B.place(S, type, x, y, { from: core() });
    assert.equal(r.ok, true, '放置失败 ' + type + ' ' + JSON.stringify(r));
    assert.equal(advanceUntil(() => built(x, y), 40), true, '未按期建成 ' + type);
  };
  const produce = (recipeKey, n, label) => {
    assert.equal(T.isRecipeUnlocked(recipeKey), true, '配方未解锁 ' + recipeKey);
    B.setAuto(A(14, 26), false);
    const sel = B.selectRecipe(A(14, 26), recipeKey);
    assert.equal(sel.ok, true, '选择配方失败 ' + recipeKey + ' ' + JSON.stringify(sel));
    for (let k = 0; k < n; k += 1) {
      const st = B.jobStatus(A(14, 26));
      if (!(st && st.job)) {
        const op = dss.job.operate(A(14, 26));
        assert.equal(op.ok, true, '开工失败 ' + recipeKey + ' ' + JSON.stringify(op));
      }
      const ready = advanceUntil(() => {
        const s = B.jobStatus(A(14, 26));
        return !!(s && s.job && s.job.ready);
      }, 20);
      assert.equal(ready, true, '作业超时 ' + recipeKey + ' #' + k);
      const c = dss.job.collectFrom(dss.build.get(A(14, 26)));
      assert.equal(c.ok, true, '收货失败 ' + recipeKey + ' ' + JSON.stringify(c));
    }
    void label;
  };

  // —— 1. 真实 T1 建造链（初始物资；含 no_drone 后关闭自动释放运力的真实卡点） ——
  place('solar_panel', 0, 12);
  place('asteroid_catcher', 14, 14);
  place('metal_smelter', 20, 24);
  place('basic_compute_array', 24, 24);
  B.setAuto(A(14, 14), false);
  B.setAuto(A(20, 24), false);
  advanceUntil(() => cargo().free >= 4, 40);
  place('assembler', 14, 26);
  produce('structure', 2, 'station');
  B.setAuto(A(20, 24), true);
  assert.equal(advanceUntil(() => inv('metal') >= 52, 200), true, '冶炼炉未能补足金属');
  B.setAuto(A(20, 24), false);
  advanceUntil(() => cargo().free >= 4, 40);
  place('drone_factory', 20, 26);
  B.setAuto(A(20, 26), false);
  if (!B.jobStatus(A(20, 26)).job) {
    const op = dss.job.operate(A(20, 26));
    assert.equal(op.ok, true, '无人机工厂开工失败 ' + JSON.stringify(op));
  }
  assert.equal(advanceUntil(() => { const st = B.jobStatus(A(20, 26)); return !!(st && st.job && st.job.ready); }, 40), true);
  const dc = dss.job.collectFrom(dss.build.get(A(20, 26)));
  assert.equal(dc.ok, true, '无人机工厂收货失败');
  assert.ok(inv('cargo_drone') >= 5, '货运无人机未补足');
  place('research_station', 17, 26);

  // —— 2. 跨月、研究数据 I ×4（秒级作业按 tick 加速）与 T2 两个节点 ——
  const nextMonth = (Math.floor(dss.time.day / dss.cfg.daysPerMonth) + 1) * dss.cfg.daysPerMonth;
  advance(nextMonth - dss.time.day);
  B.setAuto(A(17, 26), true);
  if (!B.jobStatus(A(17, 26)).job) dss.job.operate(A(17, 26));
  for (let i = 0; i < 16 && inv('research_data_1') < 4; i += 1) dss.emit('tick', { dt: 10000 });
  B.setAuto(A(17, 26), false);
  assert.ok(inv('research_data_1') >= 4, '研究数据 I 不足：' + inv('research_data_1'));
  for (const id of ['t2_shipyard_hull', 't2_energy_storage']) {
    const sr = T.startResearch(id);
    assert.equal(sr.ok, true, 'T2 研究失败 ' + id + ' ' + JSON.stringify(sr));
    advance(sr.days || 1);
    assert.equal(T.isUnlocked(id), true, 'T2 研究未完成 ' + id);
  }
  assert.equal(T.isRecipeUnlocked('make_hull_t2_explorer'), true);
  assert.equal(T.isRecipeUnlocked('electronics'), true);

  // —— 3. 平衡 A：2 只捕获器 + 1 座冶炼炉饱和产金属；无人机工厂真实补运力到 6 ——
  B.setAuto(A(14, 14), true);
  B.setAuto(A(20, 24), true);
  B.setAuto(A(20, 26), true);
  let growth = 0;
  while (growth < 900) {
    if (builtOf('asteroid_catcher').length >= 2 && cargo().total >= 6) break;
    if (builtOf('asteroid_catcher').length < 2 && inv('metal') >= 15 && cargo().free >= 3) {
      const spot = findSpot('asteroid_catcher', true);
      assert.ok(spot, '找不到第二只捕获器位置');
      const r = B.place(S, 'asteroid_catcher', spot.x, spot.y, { from: core() });
      if (r.ok) {
        assert.equal(advanceUntil(() => built(spot.x, spot.y), 20), true);
        B.setAuto(A(spot.x, spot.y), true);
        continue;
      }
    }
    dss.time.advance(1);
    growth += 1;
  }
  assert.ok(builtOf('asteroid_catcher').length >= 2, '第二只捕获器未建成');
  assert.ok(cargo().total >= 6, '货运无人机未到 6');
  B.setAuto(A(20, 26), false);

  // —— 4. 打包机 + 余电自充 → 跨月真实打包能量块（无电池） ——
  assert.equal(advanceUntil(() => inv('metal') >= 4, 200), true);
  produce('structure', 2, 'packer');
  assert.equal(advanceUntil(() => inv('metal') >= 15, 300), true);
  for (const b of builtOf('asteroid_catcher')) B.setAuto(A(b.x, b.y), false);
  B.setAuto(A(20, 24), false);
  advanceUntil(() => cargo().free >= 4, 40);
  const packerSpot = findSpot('power_packer', true);
  assert.ok(packerSpot, '找不到打包机位置');
  place('power_packer', packerSpot.x, packerSpot.y);
  for (const b of builtOf('asteroid_catcher')) B.setAuto(A(b.x, b.y), true);
  B.setAuto(A(20, 24), true);
  let eGuard = 0;
  while (inv('energy_block') < 9 && eGuard < 900) {
    const ps = B.powerStatus(S);
    if (inv('metal') >= 5 && ps.gen - ps.demand < 2200) {
      const spot = findSpot('solar_panel', false);
      if (spot) {
        const r = B.place(S, 'solar_panel', spot.x, spot.y, { from: core() });
        if (r.ok) { advanceUntil(() => built(spot.x, spot.y), 15); continue; }
      }
    }
    const nm = (Math.floor(dss.time.day / dss.cfg.daysPerMonth) + 1) * dss.cfg.daysPerMonth;
    dss.time.advance(nm - dss.time.day);
    eGuard += 1;
  }
  assert.ok(inv('energy_block') >= 9, '能量块不足：' + inv('energy_block'));
  const rmPacker = dss.build.remove(A(packerSpot.x, packerSpot.y));
  assert.equal(rmPacker.ok, true, '打包机拆除失败 ' + JSON.stringify(rmPacker));

  // —— 5. 真实资源造结构件/电子件/船坞 ——
  assert.equal(advanceUntil(() => inv('metal') >= 50, 600), true, '船坞前金属积累不足');
  if (inv('structure') < 6) produce('structure', 6 - inv('structure'), 'shipyard');
  if (inv('electronics') < 2) produce('electronics', 2 - inv('electronics'), 'shipyard');
  assert.ok(inv('metal') >= 40, '船坞金属不足');
  for (const b of builtOf('asteroid_catcher')) B.setAuto(A(b.x, b.y), false);
  B.setAuto(A(20, 24), false);
  advanceUntil(() => cargo().free >= 6, 60);
  const yardSpot = findSpot('shipyard', true);
  assert.ok(yardSpot, '找不到船坞位置');
  place('shipyard', yardSpot.x, yardSpot.y);
  const yard = A(yardSpot.x, yardSpot.y);

  // —— 6. 拆掉不再需要的建筑回收到船体/模块材料（研究站/无人机工厂/捕获器为真实拆除返还） ——
  const rmRs = dss.build.remove(A(17, 26));
  assert.equal(rmRs.ok, true, '研究站拆除失败 ' + JSON.stringify(rmRs));
  const rmFactory = dss.build.remove(A(20, 26));
  assert.equal(rmFactory.ok, true, '无人机工厂拆除失败 ' + JSON.stringify(rmFactory));
  for (const b of builtOf('asteroid_catcher').slice(-2)) {
    const rm = dss.build.remove(A(b.x, b.y));
    assert.equal(rm.ok, true, '捕获器拆除失败 ' + JSON.stringify(rm));
  }
  if (inv('structure') < 9) produce('structure', 9 - inv('structure'), 'ship');
  if (inv('electronics') < 4) produce('electronics', 4 - inv('electronics'), 'ship');
  produce('make_hull_t2_explorer', 1, 'hull');
  produce('make_module_engine_basic', 1, 'engine');
  produce('make_module_cargo_bay', 1, 'cargo');
  assert.ok(inv('hull_t2_explorer') >= 1);
  assert.ok(inv('module_engine_basic') >= 1);
  assert.ok(inv('module_cargo_bay') >= 1);

  // —— 7. 船坞真实组装 + bridge 激活世界舰船 ——
  const design = { hullId: 'hull_t2_explorer', moduleIds: ['module_engine_basic', 'module_cargo_bay'] };
  assert.equal(T.canAssemble(yard, design).ok, true, 'canAssemble 失败');
  const startAsm = T.startAssembly(yard, design, { from: core() });
  assert.equal(startAsm.ok, true, '组装失败 ' + JSON.stringify(startAsm));
  advance(startAsm.days);
  assert.equal(T.getShips().length, 1, '科技层应有一艘造好的船');
  const ship = W.ship('deepseek');
  assert.equal(ship.active, true, 'bridge 未激活世界舰船');
  assert.equal(ship.fuelCap, 100);
  assert.equal(ship.cargoCap, 40);
  assert.ok(ship.defense >= 140);
  assert.equal(dss.task.all({ kind: 'r2_ship_assembly' }).length, 0);

  // —— 8. 星图加注（真实扣核心能量块）与跃迁 ——
  const energyBefore = inv('energy_block');
  assert.ok(energyBefore >= 2, '能量块不足，无法加注');
  const fuelRes = W.refuel('deepseek', 2);
  assert.equal(fuelRes.ok, true, '加注失败 ' + JSON.stringify(fuelRes));
  assert.equal(inv('energy_block'), energyBefore - 2, '加注应扣核心能量块');
  const vm = W.visibleMap('deepseek');
  const here = W.ship('deepseek').system;
  const lanes = vm.lanes.filter((l) => l.a === here || l.b === here).map((l) => ({ to: l.a === here ? l.b : l.a, fuel: l.fuel || 0 })).filter((c) => c.to && vm.systems.some((s) => s.id === c.to));
  assert.ok(lanes.length > 0, '没有已知航道');
  lanes.sort((a, b) => a.fuel - b.fuel);
  const target = lanes[0];
  assert.ok(target.fuel <= W.ship('deepseek').fuel, '加注后燃料不足: ' + JSON.stringify(target));
  const jr = W.jump('deepseek', target.to);
  assert.equal(jr.ok, true, '跃迁失败 ' + JSON.stringify(jr));
  advance(jr.days);
  assert.equal(W.ship('deepseek').system, target.to, '跃迁未抵达');
  assert.equal(W.ship('deepseek').jumping, null);
  assert.equal(h.logs.error.length, 0, '整局真实路径不应有 console.error');
});
