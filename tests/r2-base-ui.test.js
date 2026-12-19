// @ts-check
// [模块职责] R2 母港界面（js/r2/r2-base-ui.js）的无 DOM 自测：载入期不碰 document、屏幕登记、纯函数辅助、样式/脚本静态门禁。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, logHas, ROOT } = require('./_harness');

const R1 = [
  '00-core',
  '10-time',
  '20-place',
  '21-grid',
  '25-avatar',
  '30-item',
  '40-build',
  '45-wormhole',
  '50-compute',
  '60-drone',
  '80-start',
  '90-save',
];
const UI = ['r2/r2-shell', 'r2/r2-leader', 'r2/r2-base-ui'];

test('载入期不碰 DOM：登记 base 屏幕与纯函数', () => {
  const env = load(R1.concat(UI));
  const R2 = env.ctx.R2;
  assert.equal(env.logs.error.length, 0, '载入期不应有 console.error');
  assert.ok(R2.ui && R2.ui.screens && R2.ui.screens.base, 'base 屏幕应已登记');
  const base = R2.ui.screens.base;
  assert.equal(base.label, '母港');
  assert.equal(base.order, 10);
  assert.equal(typeof base.render, 'function');
  assert.equal(typeof base.leave, 'function');
  assert.ok(R2.ui.order.indexOf('base') > R2.ui.order.indexOf('leader'), 'base 应排在 leader 之后');

  // 没有 document 时 boot 直接返回，不抛错
  assert.equal(R2.ui.hasDom(), false);
  assert.doesNotThrow(() => R2.ui.boot());
  assert.equal(R2.ui.booted, false);

  const ui = R2.ui.baseUi;
  assert.ok(ui && ui.version === 1);
  assert.equal(ui.itemName('metal'), '金属');
  assert.equal(ui.itemName('research_data_3'), '研究数据 III');
  assert.equal(ui.formatNumber(1234567), '1,234,567');
  assert.equal(ui.formatItems({ metal: 10, energy_block: 50, ore: 0 }), '金属 ×10、能量块 ×50');
  assert.equal(ui.floorTile('station_deck'), 'tiles/station_deck.png');
  assert.equal(ui.floorTile('plain'), 'tiles/planet_surface.png');
  assert.equal(ui.buildingImage('wormhole_core'), 'buildings/wormhole_core.png');
  assert.equal(ui.buildingImage('damaged_segment_h'), 'tiles/damaged_hull.png');
  assert.match(ui.reasonText({ reason: 'blocked' }), /位置被占用/);
  assert.match(ui.reasonText({ reason: 'missing_items' }), /材料不足/);
  assert.match(ui.reasonText({ reason: 'tags', missing: ['vein'], forbidden: [] }), /缺少：矿脉/);
  assert.equal(ui.cultureName('east'), '东陆共同体');
  assert.equal(ui.cultureName('us'), '西环联合会');
});

test('缺少 r2-shell 时只告警，不抛错', () => {
  const env = load(R1.concat(['r2/r2-base-ui']));
  assert.ok(env.logs.warn.some((entry) => logHas(entry, 'R2.ui.register 不存在')));
  assert.equal(env.logs.error.length, 0);
  assert.equal(env.ctx.R2.ui.screens, undefined, '没有 shell 时不登记任何屏幕');
});

test('多配方辅助：tech 配方门禁与无人机不足提示', () => {
  const env = load(R1.concat(UI));
  const R2 = env.ctx.R2;
  const ui = R2.ui.baseUi;
  assert.equal(typeof ui.recipeAvailable, 'function');
  assert.equal(typeof ui.droneHintText, 'function');
  // base 的船体/模块配方本身不带 unlock，必须再由 tech.isRecipeUnlocked 判定
  assert.equal(ui.recipeAvailable({ key: 'make_hull_t2_explorer', unlocked: true }), true, '没有 R2.tech 时退到 base.unlocked');
  R2.tech = { isRecipeUnlocked: (key) => key !== 'make_hull_t2_explorer' };
  assert.equal(ui.recipeAvailable({ key: 'make_hull_t2_explorer', unlocked: true }), false, 'tech 未解锁时不可用');
  assert.equal(ui.recipeAvailable({ key: 'structure', unlocked: true }), true);
  assert.equal(ui.recipeAvailable({ key: 'electronics', unlocked: false }), false, 'base 未解锁时不可用');
  assert.equal(ui.recipeAvailable(null), false);
  assert.match(ui.reasonText({ reason: 'no_drone' }), /空闲货运无人机不足/);
  assert.match(ui.reasonText({ reason: 'no_work_drone' }), /空闲工程无人机不足/);
  assert.equal(ui.droneHintText('no_drone', { free: 2, total: 4 }), '（可用 2/总 4）→ 可关闭自动循环或造无人机工厂');
  assert.match(ui.droneHintText('no_work_drone', null), /^→ 可关闭自动循环或造无人机工厂$/);
  assert.equal(ui.droneHintText('compute', { free: 1, total: 2 }), '', '其它原因不追加无人机提示');
});

test('样式与脚本不画程序化美术', () => {
  const css = fs.readFileSync(path.join(ROOT, 'js', 'r2', 'r2-base-ui.css'), 'utf8');
  assert.doesNotMatch(css, /gradient\(|box-shadow|text-shadow|border-radius/i, '不得用 CSS 渐变/阴影/圆角作画');
  const js = fs.readFileSync(path.join(ROOT, 'js', 'r2', 'r2-base-ui.js'), 'utf8');
  assert.doesNotMatch(js, /getContext\s*\(|createElement\(\s*['"]canvas['"]\s*\)/, '不得使用 Canvas 绘制');
  assert.match(js, /R2\.ui\.register\(\s*['"]base['"]/, '必须登记 base 屏幕');
  assert.match(js, /assets\/r2\//, '经由 R2.ui 的 asset 读取手绘素材');
  assert.match(js, /'recipesFor'/, '多配方列表须读取 R2.base.recipesFor');
  assert.match(js, /R2\.base\.selectRecipe|'selectRecipe'/, '切换配方须调用 R2.base.selectRecipe');
  assert.match(js, /'selectedRecipeKey'/, '当前配方须读取 R2.base.selectedRecipeKey');
  assert.match(js, /'setResearchDataLevel'/, '研究站等级切换须接到 tech/base 的 setResearchDataLevel');
  assert.match(js, /在产配方/, '选中面板须显示自动循环当前在产配方');
  assert.match(js, /可关闭自动循环或造无人机工厂/, '无人机不足文案须给出可行对策');
});
