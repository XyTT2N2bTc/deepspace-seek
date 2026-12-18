// [模块职责] 块 D 虫洞核心与虫洞运输 js/45-wormhole.js 的单测。
// [对照] 每个 test 名＝验收场景标题（规划者的 D.feature），档位见 scenario 的第一个参数。
// [替身] 与建筑单测共用同一份替身世界：tests/40-build.test.js 导出的 world()。
// [覆盖与扩展点] 测试同受 0 删除约束：行为改了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废。
'use strict';

const assert = require('node:assert/strict');
const { plain } = require('./_harness.js');

// 只取替身库，不在本进程重跑建筑场景；取完清掉缓存，免得同进程里随后载入 40-build.test.js 时拿到没登记场景的那一份。
globalThis.dssFixtureOnly = true;
const { world, scenario, reason, at } = require('./40-build.test.js');
delete globalThis.dssFixtureOnly;
delete require.cache[require.resolve('./40-build.test.js')];

scenario('@P0', '虫洞运输唯一入口的检查顺序与全有或全无', () => {
  const fx = world();
  const { dss } = fx;
  const send = dss.wormhole.send;
  const energy = dss.cfg.energyItem;
  const src = dss.wormhole.coreOf('b2');
  const dst = dss.wormhole.coreOf('b');
  const c2 = fx.core('b2');
  dss.item.add(c2, 'ore', 2);
  dss.item.add(c2, energy, 1);
  dss.build.extend('building_template', 'box', { cat: 'logistics', slots: 4 });
  const box = fx.free('b', 'box', 5, 5);
  dss.item.add(dss.build.container(box), 'ore', 5);
  fx.reset();
  assert.equal(dss.wormhole.freight('b2', 'b'), 2);
  assert.deepEqual(plain(send(src, { block: 'b' }, { ore: 1 }, { purpose: 'build', dryRun: true })), { ok: false, reason: 'freight' });
  assert.equal(reason(send(box, { block: 'b' }, { ore: 1 }, { purpose: 'build' })), 'source_not_core');
  assert.equal(reason(send(src, box, { ore: 1 }, { purpose: 'x' })), 'target_not_core');
  assert.equal(reason(send(src, { block: 'b' }, { ore: 9 }, { purpose: 'build' })), 'missing_items');
  dss.item.add(c2, energy, 1);
  fx.fill(fx.core('b'));
  const before = [plain(c2), plain(fx.core('b'))];
  assert.deepEqual(plain(send(src, dst, { ore: 1 }, { purpose: 'x' })), { ok: false, reason: 'no_room', overflow: { ore: 1 } });
  assert.deepEqual([plain(c2), plain(fx.core('b'))], before);
  // 演算通过也不改任何状态、不发事件
  assert.deepEqual(plain(send(src, { block: 'b' }, { ore: 1 }, { purpose: 'x', dryRun: true })), { ok: true, freight: 2 });
  assert.deepEqual([plain(c2), plain(fx.core('b'))], before);
  assert.deepEqual(fx.timeline, []);
  assert.deepEqual(plain(send(src, { block: 'b' }, { ore: 1 }, { purpose: 'x' })), { ok: true, freight: 2 });
  assert.deepEqual(plain(dss.item.contents(c2)), { ore: 1 });
  assert.deepEqual(fx.events('wormhole'), [{ from: 'b2', to: 'b', items: { ore: 1 }, freight: 2, purpose: 'x' }]);
  assert.deepEqual(plain(send(dst, { block: 'b' }, {}, { purpose: 'x' })), { ok: true, freight: 0 });
  assert.equal(fx.events('wormhole').length, 1);
  assert.throws(() => send(src, { block: 'b' }, { ore: 1 }, {}), { name: 'TypeError' });
  assert.throws(() => send(src, { block: 'b' }, { ore: -1 }, { purpose: 'x' }), { name: 'RangeError' });
  // 目标是虫洞核心时放进它的容器（来源付运费，值为 undefined 的键当作没有）
  dss.item.add(c2, energy, 2);
  assert.equal(dss.item.remove(fx.core('b'), 'metal', 999), true);
  assert.deepEqual(plain(send(src, dst, { ore: 1, metal: undefined }, { purpose: 'x' })), { ok: true, freight: 2 });
  assert.deepEqual(plain(dss.item.contents(c2)), {});
  assert.equal(dss.item.count(fx.core('b'), 'ore'), 1);
  dss.item.register('constructor', { stack: 2 });
  dss.cfg.energyItem = 'constructor';
  dss.item.add(c2, 'constructor', 2);
  assert.deepEqual(plain(send(src, { block: 'b' }, {}, { purpose: 'x' })), { ok: true, freight: 2 });
  assert.equal(dss.item.count(c2, 'constructor'), 0);
});

scenario('@P0', '每个已开区块恰有一座虫洞核心且不可拆毁的建筑不能单独拆', () => {
  const fx = world();
  const { dss } = fx;
  assert.deepEqual(plain(dss.wormhole.coreOf('b')), { block: 'b', x: 9, y: 9 });
  assert.equal(dss.wormhole.coreOf('a'), null);
  assert.deepEqual(plain(dss.wormhole.cores()), [{ block: 'b', x: 9, y: 9 }, { block: 'b2', x: 0, y: 0 }]);
  assert.deepEqual(plain(dss.build.remove(at('b', 9, 9))), { ok: false, reason: 'no_remove' });
  assert.notEqual(dss.build.get(at('b', 9, 9)), null);
  dss.build.extend('building_template', 'seg_t', {
    cat: 'decor',
    w: 2,
    h: 1,
    hp: 0,
    noRemove: true,
  });
  fx.free('b', 'seg_t', 4, 0);
  assert.equal(reason(dss.build.remove(at('b', 5, 0))), 'no_remove');
  assert.notEqual(dss.build.get(at('b', 4, 0)), null);
  assert.deepEqual(plain(dss.wormhole.coreOf('b')), { block: 'b', x: 9, y: 9 });
  assert.deepEqual(plain(dss.build.remove(at('b', 20, 20))), { ok: false, reason: 'no_building' });
  assert.deepEqual(fx.events('unbuild'), []);
  assert.equal(dss.place.node('a'), undefined);
  assert.equal(dss.wormhole.isCore(at('b', 20, 20)), false);
  dss.build.set('seg_t', 'core', 0);
  assert.equal(dss.wormhole.isCore(at('b', 4, 0)), false);
  assert.equal(dss.build.move(at('b', 9, 9), 8, 7).ok, true);
  assert.deepEqual(plain(dss.wormhole.coreOf('b')), { block: 'b', x: 8, y: 7 });
});

scenario('@P0', '跨区块运费按地点树跳数', () => {
  const fx = world();
  const { dss } = fx;
  fx.addPlace('p1', { kind: 'block', parent: 'P' });
  fx.addPlace('p2', { kind: 'block', parent: 'P', zone: 'orbit' });
  fx.addPlace('q1', { kind: 'block', parent: 'Q' });
  fx.addPlace('y2', { kind: 'system', parent: 's1' });
  fx.addPlace('Z', { kind: 'body', parent: 'y2' });
  fx.addPlace('z1', { kind: 'block', parent: 'Z' });
  fx.addPlace('s2', { kind: 'sector', parent: null });
  fx.addPlace('y3', { kind: 'system', parent: 's2' });
  fx.addPlace('W', { kind: 'body', parent: 'y3' });
  fx.addPlace('w1', { kind: 'block', parent: 'W' });
  assert.equal(dss.cfg.freightBase, 1);
  assert.equal(dss.cfg.freightPerHop, 1);
  assert.equal(dss.wormhole.freight('p1', 'p1'), 0);
  assert.equal(dss.wormhole.freight('p1', 'p2'), 2);
  assert.equal(dss.wormhole.freight('p1', 'q1'), 3);
  assert.equal(dss.wormhole.freight('p1', 'z1'), 4);
  assert.equal(dss.wormhole.freight('p1', 'w1'), 5);
  assert.equal(dss.wormhole.freight('w1', 'p1'), 5);
  dss.cfg.freightBase = 10;
  dss.cfg.freightPerHop = 3;
  assert.equal(dss.wormhole.freight('p1', 'q1'), 16);
  assert.equal(dss.wormhole.freight('p1', 'p1'), 0);
  assert.throws(() => dss.wormhole.freight('p1', 'nope'), { name: 'Error' });
});
