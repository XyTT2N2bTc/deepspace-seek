// [模块职责] 块 D 物品 js/30-item.js 的单测：框架物品与 cfg 键、容器、需求单。
// [对照] 每个 test 名＝验收场景标题（规划者的 D.feature），档位见 scenario 的第一个参数。
// [覆盖与扩展点] 测试同受 0 删除约束：行为改了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

/**
 * 登记一个验收场景；档位只作标记（grep 用），测试名就是场景标题。
 * @param {'@P0'|'@P1'|'@P2'} tier
 * @param {string} title
 * @param {() => void} fn
 */
function scenario(tier, title, fn) {
  test(title, fn);
}

/** 新上下文：只载入核心与物品，登记 ore（stack 10）与 metal。 */
function items() {
  const env = load(['00-core', '30-item']);
  env.dss.item.register('ore', { name: '矿石', stack: 10 });
  env.dss.item.register('metal', { name: '金属' });
  return env;
}

scenario('@P0', '框架物品在载入时登记', () => {
  const { dss } = items();
  assert.equal(dss.cfg.energyItem, 'energy_block');
  assert.equal(dss.item.known(dss.cfg.energyItem), true);
  assert.equal(dss.cfg.cargoDroneItem, 'cargo_drone');
  assert.equal(dss.item.known(dss.cfg.cargoDroneItem), true);
  assert.equal(dss.cfg.workDroneItem, 'work_drone');
  assert.equal(dss.item.known(dss.cfg.workDroneItem), true);
  assert.equal(dss.item.get('energy_block').stack, 999);
  assert.equal(dss.cfg.energyPerBlock, 1000);
  assert.equal(dss.cfg.unpackYield, 900);
  assert.equal(dss.cfg.stackMax, 999);
  assert.equal(dss.item.known('nope'), false);
  assert.throws(() => dss.item.register('bad', { stack: 0 }), { name: 'RangeError' });
  assert.equal(dss.item.known('bad'), false);
  dss.item.set('ore', 'stack', 1);
  assert.equal(dss.item.get('ore').stack, 1);
  assert.deepEqual(plain(dss.item.ids()), ['energy_block', 'cargo_drone', 'work_drone', 'ore', 'metal']);
});

scenario('@P0', '容器先补同种堆再占空格', () => {
  const { dss } = items();
  const c = dss.item.container(3);
  assert.deepEqual(plain(c), { slots: 3, items: [null, null, null] });
  assert.equal(dss.item.add(c, 'ore', 15), 0);
  assert.deepEqual(plain(c.items), [{ id: 'ore', n: 10 }, { id: 'ore', n: 5 }, null]);
  assert.equal(dss.item.add(c, 'ore', 20), 5);
  assert.equal(dss.item.count(c, 'ore'), 30);
  assert.throws(() => dss.item.add(c, 'ore', -1), { name: 'RangeError' });
  assert.throws(() => dss.item.add(c, 'ore', 1.5), { name: 'RangeError' });
  assert.throws(() => dss.item.container(-1), { name: 'RangeError' });
  assert.deepEqual(plain(dss.item.container(0)), { slots: 0, items: [] });
  assert.throws(() => dss.item.count({ items: '' }, 'ore'), { name: 'TypeError' });
});

scenario('@P0', '未登记物品按 stackMax 堆叠且只告警一次', () => {
  const { dss, logs } = items();
  const c = dss.item.container(2);
  assert.equal(dss.cfg.stackMax, 999);
  assert.equal(dss.item.stackOf('ore'), 10);
  assert.equal(logs.warn.length, 0);
  assert.equal(dss.item.stackOf('gone'), 999);
  assert.equal(dss.item.add(c, 'gone', 1000), 0);
  assert.deepEqual(plain(c.items), [{ id: 'gone', n: 999 }, { id: 'gone', n: 1 }]);
  assert.equal(logs.warn.length, 1);
  assert.ok(logs.warn[0].join(' ').includes('gone'));
  assert.equal(dss.item.space(c, 'gone'), 998);
  assert.deepEqual(plain(dss.item.addMany(c, { gone: 1 }, { dryRun: true })), {});
  assert.equal(logs.warn.length, 1);
  assert.throws(() => dss.item.stackOf(3), { name: 'TypeError' });
});

scenario('@P0', '取出全有或全无', () => {
  const { dss } = items();
  const c = dss.item.container(3);
  dss.item.add(c, 'ore', 12);
  assert.equal(dss.item.remove(c, 'ore', 13), false);
  assert.equal(dss.item.count(c, 'ore'), 12);
  // 从格序靠后的堆先取：取 3 个后第 2 格清空、第 1 格剩 9
  assert.equal(dss.item.remove(c, 'ore', 3), true);
  assert.deepEqual(plain(c.items), [{ id: 'ore', n: 9 }, null, null]);
  assert.equal(dss.item.remove(c, 'ore', 9), true);
  assert.deepEqual(plain(c.items), [null, null, null]);
});

scenario('@P0', '需求单检查与扣除', () => {
  const { dss } = items();
  const c = dss.item.container(3);
  dss.item.add(c, 'ore', 5);
  dss.item.add(c, 'metal', 2);
  assert.equal(dss.item.has(c, { ore: 5, metal: 2 }), true);
  assert.equal(dss.item.has(c, { ore: 6 }), false);
  assert.equal(dss.item.has(c, { ore: 5, metal: undefined }), true);
  assert.throws(() => dss.item.has(c, { ore: -1 }), { name: 'RangeError' });
  const before = plain(c);
  assert.equal(dss.item.take(c, { ore: 3, metal: 3 }), false);
  assert.deepEqual(plain(c), before);
  assert.equal(dss.item.take(c, { ore: 3, metal: 2 }), true);
  assert.throws(() => dss.item.has(null, {}), { name: 'TypeError' });
  assert.throws(() => dss.item.take(null, {}), { name: 'TypeError' });
  assert.deepEqual(plain(dss.item.contents(c)), { ore: 2 });
});

scenario('@P0', '一次放入多种物品并报告余量', () => {
  const { dss } = items();
  const c = dss.item.container(2);
  dss.item.add(c, 'ore', 8);
  const before = plain(c);
  assert.deepEqual(plain(dss.item.addMany(c, { ore: 5, metal: 3 }, { dryRun: true })), { metal: 3 });
  assert.deepEqual(plain(c), before);
  assert.deepEqual(plain(dss.item.addMany(c, { ore: 5, metal: 3 })), { metal: 3 });
  assert.equal(dss.item.count(c, 'ore'), 13);
  assert.equal(dss.item.count(c, 'metal'), 0);
  assert.deepEqual(plain(dss.item.contents(c)), { ore: 13 });
  assert.deepEqual(plain(dss.item.addMany(c, {})), {});
});
