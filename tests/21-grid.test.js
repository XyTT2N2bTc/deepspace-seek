// @ts-check
// [模块职责] 块 C js/21-grid.js 的单测：层登记、按层读写格子、同层互斥、格子标签 tagsAt 与矩形标签谓词 match（含 requiresAny）。
// [公开接口] 无（node --test 直接运行）；test 名＝tmp/plan/acceptance/C.feature 的 Scenario 标题，外层 describe 名＝档位（本文件只有 @P0）。
// [覆盖与扩展点] 行为改了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）；夹具 background() 即 C.feature 的 Background，dss.build 是替身。
// [本棒未写的档] 无（P0 全完成；本文件无 P1/P2 场景）。
'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load, plain, ROOT } = require('./_harness.js');

/**
 * 日志里含某段文本的条数。
 * @param {any[][]} entries
 * @param {string} s
 */
function count(entries, s) {
  return entries.filter((e) => e.map(String).join(' ').includes(s)).length;
}

/**
 * 最小的建筑状态。
 * @param {string} type
 */
function st(type) {
  return {
    type,
    hp: 0,
    power: 0,
    stop: {},
  };
}

/**
 * 载入四个脚本；patch 给定时先改写 21-grid.js 的源码再载入（模拟某一行登记被包掉）。
 * @param {(code: string) => string} [patch]
 */
function loadAll(patch) {
  if (!patch) {
    return load(['00-core', '20-place', '21-grid', '25-avatar']);
  }
  const env = load(['00-core', '20-place']);
  for (const name of ['21-grid', '25-avatar']) {
    const file = path.join(ROOT, 'js', name + '.js');
    const code = fs.readFileSync(file, 'utf8');
    vm.runInContext(name === '21-grid' ? patch(code) : code, env.ctx, { filename: file });
  }
  return env;
}

/**
 * C.feature 的 Background：装建筑替身，登记地点、地板种类与区域。
 * 建筑替身：types 是测试登记的类型表；def(type) 返回表项或 undefined；field(type, 键) 按同一张表读，没写的键或未登记的类型给零值（tags 为 []）。
 * @param {(code: string) => string} [patch]
 */
function background(patch) {
  const { dss, logs } = loadAll(patch);
  const build = {
    /** @type {Record<string, any>} */
    types: {},
    defCalls: 0,
    /** @type {Array<[string, string]>} */
    fieldCalls: [],
  };
  dss.build = {
    def(type) {
      build.defCalls += 1;
      return build.types[type];
    },
    field(type, key) {
      build.fieldCalls.push([type, key]);
      const d = build.types[type];
      const v = d ? d[key] : undefined;
      if (v === undefined || v === null) {
        return key === 'tags' ? [] : 0;
      }
      return v;
    },
  };
  dss.place.register('sec', { kind: 'sector', parent: null, state: 'open' });
  dss.place.register('sys', { kind: 'system', parent: 'sec', state: 'open' });
  dss.place.register('planet', { kind: 'body', parent: 'sys', state: 'open', size: 3, tags: ['vacuum', 'rock'] });
  dss.place.register('moon', { kind: 'body', parent: 'sys', state: 'open' });
  dss.place.register('blk', { kind: 'block', parent: 'planet', zone: 'surface', w: 4, h: 3, state: 'available' });
  dss.place.register('stn', { kind: 'block', parent: 'planet', zone: 'orbit', w: 6, h: 6, state: 'open', floor: null, tags: ['vacuum', 'powered'] });
  dss.floor.register('void', { tags: ['vacuum', 'low_gravity'] });
  dss.floor.register('deck', { tags: ['station', 'low_gravity'] });
  dss.floor.register('bare_f', {});
  dss.area.register('sp', { block: 'stn', x: 0, y: 0, w: 6, h: 4, floor: 'void' });
  dss.area.register('dk', { block: 'stn', x: 1, y: 1, w: 4, h: 2, floor: 'deck' });
  dss.area.register('bare', { block: 'stn', x: 0, y: 4, w: 3, h: 1, floor: 'bare_f' });
  dss.place.register('hid', { kind: 'block', parent: 'planet', zone: 'surface', state: 'hidden' });
  dss.place.register('far', { kind: 'block', parent: 'moon', zone: 'surface', state: 'hidden' });
  dss.place.register('orb', { kind: 'block', parent: 'moon', zone: 'orbit' });
  return {
    dss,
    logs,
    build,
  };
}

describe('@P0', () => {
  test('层每个一行登记且第一棒只有地板与建筑两层', () => {
    const { dss } = background();
    assert.deepEqual(plain(dss.layer.ids()), ['floor', 'building']);
    assert.equal(dss.layer.get('floor').tag, 'floor');
    assert.equal(dss.layer.get('floor').generated, true);
    assert.equal(dss.layer.get('building').tag, 'building');
    assert.equal(dss.layer.get('building').generated, false);
    assert.equal(dss.tag.has('floor'), true);
    assert.equal(dss.tag.has('building'), true);
    assert.throws(() => dss.layer.register('pipe', { generated: false }), { name: 'TypeError' });
    assert.throws(() => dss.layer.register('pipe', { tag: '' }), { name: 'TypeError' });
    assert.equal(dss.layer.has('pipe'), false);
    dss.layer.register('pipe', { tag: 'pipe' });
    assert.equal(dss.layer.ids().at(-1), 'pipe');
    assert.equal(dss.layer.get('pipe').generated, false);
    dss.layer.set('pipe', 'tag', 'building');
    assert.equal(dss.layer.get('pipe').tag, 'building');
  });

  test('地板层的格子标签取地板种类声明的否则逐级缺省', () => {
    const { dss, logs } = background();
    const t = (...a) => plain(dss.layer.tagsAt(...a));
    assert.deepEqual(t('stn', 'floor', 0, 0), ['floor', 'vacuum', 'low_gravity']);
    assert.deepEqual(t('stn', 'floor', 2, 2), ['floor', 'station', 'low_gravity']);
    assert.deepEqual(t('stn', 'floor', 0, 4), ['floor', 'vacuum', 'powered']);
    assert.deepEqual(t('blk', 'floor', 3, 2), ['floor', 'vacuum', 'rock']);
    assert.equal(dss.layer.tagsAt('stn', 'floor', 4, 4), null);
    assert.equal(dss.layer.tagsAt('stn', 'floor', 6, 0), null);
    assert.equal(dss.layer.tagsAt('stn', 'building', 4, 4), null);
    assert.equal(logs.warn.length, 0);
    dss.area.register('gone_a', { block: 'stn', x: 5, y: 0, w: 1, h: 1, floor: 'gone_f' });
    assert.deepEqual(t('stn', 'floor', 5, 0), ['floor', 'vacuum', 'powered']);
    assert.deepEqual(t('stn', 'floor', 5, 0), ['floor', 'vacuum', 'powered']);
    assert.equal(logs.warn.length, 1);
    assert.equal(count(logs.warn, 'gone_f'), 1);
    assert.throws(() => dss.layer.tagsAt('stn', 'nope', 0, 0), { name: 'Error' });
  });

  test('建筑层的格子带层标签与建筑自身的标签', () => {
    const { dss, build } = background();
    const t = (...a) => plain(dss.layer.tagsAt(...a));
    build.types.relay = {
      tags: ['off_grid'],
    };
    dss.place.touch('stn');
    dss.grid.put('stn', 1, 1, 2, 1, st('relay'));
    dss.grid.put('stn', 3, 1, 1, 1, st('gone_t'));
    assert.deepEqual(t('stn', 'building', 2, 1), ['building', 'off_grid']);
    assert.deepEqual(t('stn', 'building', 3, 1), ['building']);
    assert.deepEqual(t('stn', 'building', 4, 1), []);
    assert.equal(build.types.relay.tags.includes('building'), false);
    build.types.bare = {};
    dss.grid.put('stn', 5, 1, 1, 1, st('bare'));
    build.fieldCalls.length = 0;
    assert.deepEqual(t('stn', 'building', 5, 1), ['building']);
    assert.deepEqual(build.fieldCalls, [['bare', 'tags']]);
    assert.equal(build.defCalls, 0);
  });

  test('矩形标签谓词只读调用方声明的层', () => {
    const { dss, logs, build } = background();
    const m = (...a) => plain(dss.layer.match(...a));
    assert.deepEqual(m('stn', ['floor'], 1, 1, 4, 2, { requires: ['station'] }), { ok: true });
    assert.deepEqual(m('stn', ['floor'], 0, 0, 2, 2, { requires: ['station'] }), { ok: false, missing: ['station'], forbidden: [] });
    assert.deepEqual(m('stn', ['floor'], 0, 0, 1, 1, { requires: ['vacuum'], forbids: ['station'] }), { ok: true });
    assert.deepEqual(m('stn', ['floor'], 0, 0, 2, 2, { requires: ['vacuum'], forbids: ['station'] }), { ok: false, missing: ['vacuum'], forbidden: ['station'] });
    assert.deepEqual(m('stn', ['floor'], 3, 4, 1, 1, { requires: ['vacuum'] }).missing, ['vacuum']);
    assert.equal(logs.warn.length, 0);
    assert.deepEqual(m('blk', ['floor'], 0, 0, 4, 3, { requires: ['rock'], forbids: ['gone'] }), { ok: true });
    assert.equal(logs.warn.length, 1);
    assert.equal(count(logs.warn, 'gone'), 1);
    // off_grid 由 E 在 P2 登记；本测试不载入 E，自行登记（未登记的标签会被当作不存在）
    dss.tag.register('off_grid', { name: '不接电网' });
    build.types.relay = {
      tags: ['off_grid'],
    };
    dss.place.touch('stn');
    dss.grid.put('stn', 1, 1, 2, 1, st('relay'));
    assert.deepEqual(m('stn', ['floor'], 1, 1, 2, 1, { forbids: ['off_grid'] }), { ok: true });
    assert.deepEqual(m('stn', ['floor', 'building'], 1, 1, 2, 1, { forbids: ['off_grid'] }), { ok: false, missing: [], forbidden: ['off_grid'] });
    assert.deepEqual(m('stn', ['floor', 'nope_layer'], 1, 1, 1, 1, { requires: ['station'] }), { ok: true });
    assert.deepEqual(m('stn', ['floor', 'nope_layer'], 1, 1, 1, 1, { requires: ['station'] }), { ok: true });
    assert.equal(count(logs.warn, 'nope_layer'), 1);
    assert.equal(logs.warn.length, 2);
    assert.throws(() => dss.layer.match('stn', 'floor', 0, 0, 1, 1, {}), { name: 'TypeError' });
    assert.throws(() => dss.layer.match('stn', ['floor'], 0, 0, 0, 1, {}), { name: 'RangeError' });
    assert.throws(() => dss.layer.match('stn', ['floor'], 0.5, 0, 1, 1, {}), { name: 'RangeError' });
  });

  test('矩形标签谓词的至少一格写法', () => {
    const { dss, logs } = background();
    const m = (...a) => plain(dss.layer.match(...a));
    assert.deepEqual(m('stn', ['floor'], 0, 0, 2, 2, { requiresAny: ['station'] }), { ok: true });
    assert.deepEqual(m('stn', ['floor'], 0, 0, 1, 4, { requiresAny: ['station'] }), { ok: false, missing: ['station'], forbidden: [] });
    assert.deepEqual(m('stn', ['floor'], 0, 0, 2, 2, { requires: ['low_gravity'], requiresAny: ['station', 'vacuum'] }), { ok: true });
    assert.deepEqual(m('stn', ['floor'], 0, 0, 1, 1, { requires: ['station'], requiresAny: ['station', 'powered'] }), { ok: false, missing: ['station', 'powered'], forbidden: [] });
    assert.deepEqual(m('stn', ['floor'], 3, 4, 1, 1, { requiresAny: ['vacuum'] }).missing, ['vacuum']);
    assert.equal(logs.warn.length, 0);
    assert.deepEqual(m('stn', ['floor'], 0, 0, 1, 1, { requiresAny: ['gone_any'] }), { ok: true });
    assert.equal(logs.warn.length, 1);
    assert.equal(count(logs.warn, 'gone_any'), 1);
    assert.throws(() => dss.layer.match('stn', ['floor'], 0, 0, 1, 1, { requiresAny: 'station' }), { name: 'TypeError' });
  });

  test('放置写左上角并以坐标指针占格且层矩阵按需建立', () => {
    const { dss } = background();
    const g = dss.grid;
    const node = dss.place.touch('blk');
    assert.equal('building' in node.layers, false);
    const obj = st('relay');
    g.put('blk', 1, 0, 2, 2, obj);
    const cells = node.layers.building;
    assert.equal(cells.length, 3);
    assert.ok(cells.every((row) => row.length === 4));
    assert.equal(cells[0][1], obj);
    assert.deepEqual(plain(cells[0][2]), [1, 0]);
    assert.deepEqual(plain(cells[1][1]), [1, 0]);
    assert.deepEqual(plain(cells[1][2]), [1, 0]);
    assert.equal(cells[0][0], null);
    assert.equal(cells[2][3], null);
    const at = g.at('blk', 2, 1);
    assert.equal(at.x, 1);
    assert.equal(at.y, 0);
    assert.equal(at.obj, obj);
    assert.equal(g.at('blk', 0, 0), null);
    assert.equal(g.at('blk', 4, 0), null);
    assert.equal(g.get('blk', 4, 0), undefined);
    assert.equal(g.get('blk', 0, 0), null);
    assert.equal(g.get('blk', 1, 0, 'floor'), 'plain');
    const obj2 = st('relay');
    assert.throws(() => g.put('blk', 0, 2, 1, 1, obj2, 'floor'), { name: 'Error' });
    assert.throws(() => g.at('blk', 0, 0, 'floor'), { name: 'Error' });
    assert.throws(() => g.get('blk', 0, 0, 'nope'), { name: 'Error' });
    assert.throws(() => g.put('blk', 0, 2, 1, 1, obj2, 'nope'), { name: 'Error' });
    assert.throws(() => g.put('blk', 0, 2, 1, 1, [0, 0]), { name: 'TypeError' });
    assert.equal(g.get('blk', 0, 2), null);
    assert.equal(dss.place.node('stn'), undefined);
    g.put('stn', 0, 0, 1, 1, obj2);
    assert.equal(dss.place.node('stn').layers.building[0][0], obj2);
    assert.equal(g.distance(0, 0, 3, 4), 5);
    assert.equal(g.distance(1, 1, 1, 1), 0);
    // 加固（吞错误排查；interfaces.md §4 规则 4「矩阵形状永不改变、不修补」）：存档里的层矩阵比登记尺寸小（缺行或某行短）时 put 抛 [dss.grid] 的 Error，一格都不写
    const w = dss.place.serialize();
    const rows = w.children.sec.children.sys.children.planet.children.blk.layers.building;
    rows[1] = [null];
    dss.place.deserialize(w);
    assert.throws(() => g.put('blk', 3, 0, 1, 3, st('relay')), { name: 'Error', message: /^\[dss\.grid\]/ });
    assert.equal(g.get('blk', 3, 0), null);
    assert.deepEqual(plain(dss.place.node('blk').layers.building[1]), [null]);
    rows.length = 1;
    dss.place.deserialize(w);
    assert.throws(() => g.put('blk', 0, 2, 1, 1, st('relay')), { name: 'Error', message: /^\[dss\.grid\]/ });
    assert.equal(dss.place.node('blk').layers.building.length, 1);
  });

  test('占地检查只管越界、没有地板与同层的层标签', () => {
    const { dss, logs } = background();
    const g = dss.grid;
    g.put('blk', 1, 0, 2, 2, st('relay'));
    assert.equal(g.canPlace('blk', 0, 0, 1, 1), true);
    assert.equal(g.canPlace('blk', 0, 0, 2, 1), false);
    assert.equal(g.canPlace('blk', 3, 2, 2, 1), false);
    assert.equal(g.canPlace('blk', 3, 2, 1, 1), true);
    assert.equal(g.canPlace('hid', 0, 0, 1, 1), true);
    assert.equal(g.canPlace('stn', 0, 4, 3, 1), true);
    assert.equal(g.canPlace('stn', 2, 4, 2, 1), false);
    assert.equal(g.canPlace('stn', 0, 5, 1, 1), false);
    assert.equal(g.get('stn', 4, 4), undefined);
    assert.equal(g.get('stn', 4, 4, 'floor'), null);
    assert.equal(g.at('stn', 4, 4), null);
    assert.equal(g.passable('stn', 4, 4), false);
    assert.equal(g.passable('stn', 0, 4), true);
    assert.equal(g.passable('blk', 0, 0), true);
    assert.equal(g.passable('blk', 2, 1), false);
    assert.equal(g.passable('blk', 4, 0), false);
    assert.throws(() => g.put('stn', 3, 4, 1, 1, st('relay')), { name: 'Error' });
    assert.equal(g.canPlace('blk', 1, 1, 2, 2, { ignore: [1, 0] }), true);
    assert.equal(g.canPlace('blk', 1, 1, 2, 2), false);
    assert.throws(() => g.canPlace('blk', 0, 0, 1, 1, { layer: 'floor' }), { name: 'Error' });
    assert.throws(() => g.canPlace('blk', 0, 0, 0, 1), { name: 'RangeError' });
    assert.throws(() => g.canPlace('blk', 0, 0.5, 1, 1), { name: 'RangeError' });
    dss.layer.register('pipe', { tag: 'pipe' });
    assert.equal(g.canPlace('blk', 1, 0, 1, 1, { layer: 'pipe' }), true);
    assert.equal(logs.warn.length, 0);
    const other = background((code) => {
      const out = code.replace(/^dss\.tag\.register\('building'.*$/m, '// （测试：层标签 building 的登记行被包掉）');
      assert.notEqual(out, code);
      return out;
    });
    assert.equal(other.dss.tag.has('building'), false);
    other.dss.grid.put('blk', 1, 0, 2, 2, st('relay'));
    assert.equal(other.dss.grid.canPlace('blk', 0, 0, 2, 1), true);
    assert.equal(other.dss.grid.canPlace('stn', 4, 4, 1, 1), false);
    assert.equal(other.dss.grid.canPlace('blk', 4, 0, 1, 1), false);
    assert.equal(other.logs.warn.length, 1);
    assert.equal(count(other.logs.warn, 'building'), 1);
  });

  test('清除建筑时一并清掉所有指针格', () => {
    const { dss } = background();
    const g = dss.grid;
    const obj = st('relay');
    g.put('blk', 1, 0, 2, 2, obj);
    g.put('blk', 3, 0, 1, 1, st('relay'));
    assert.equal(g.clear('blk', 2, 1), obj);
    for (const [x, y] of [[1, 0], [2, 0], [1, 1], [2, 1]]) {
      assert.equal(g.get('blk', x, y), null, x + ',' + y);
    }
    assert.equal(g.at('blk', 3, 0).obj.type, 'relay');
    assert.equal(g.clear('blk', 2, 1), null);
    assert.equal(g.clear('hid', 0, 0), null);
    assert.equal(dss.place.node('hid'), undefined);
    assert.throws(() => g.clear('blk', 0, 0, 'floor'), { name: 'Error' });
  });

  test('each 每座建筑只访问一次', () => {
    const { dss } = background();
    const g = dss.grid;
    const big = st('relay');
    const small = st('relay');
    g.put('blk', 1, 0, 2, 2, big);
    g.put('blk', 0, 2, 1, 1, small);
    const seen = [];
    g.each('blk', (obj, x, y) => seen.push([obj, x, y]));
    assert.equal(seen.length, 2);
    assert.deepEqual(seen.map((s) => [s[1], s[2]]), [[1, 0], [0, 2]]);
    assert.equal(seen[0][0], big);
    assert.equal(seen[1][0], small);
    dss.layer.register('pipe', { tag: 'pipe' });
    let n = 0;
    g.each('blk', () => {
      n += 1;
    }, 'pipe');
    assert.equal(n, 0);
    assert.equal('pipe' in dss.place.node('blk').layers, false);
    assert.throws(() => g.each('blk', () => {}, 'floor'), { name: 'Error' });
  });
});
