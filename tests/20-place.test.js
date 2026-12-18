// @ts-check
// [模块职责] 块 C js/20-place.js 的单测：地点登记、标签逐级缺省、地板种类、区域、地形生成与缓存、世界树节点与状态转换、序列化。
// [公开接口] 无（node --test 直接运行）；test 名＝tmp/plan/acceptance/C.feature 的 Scenario 标题，外层 describe 名＝档位（@P0、@P1、@P2）。
// [覆盖与扩展点] 行为改了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）；夹具 background() 即 C.feature 的 Background。
// [本棒未写的档] 无（P0/P1/P2 全完成）。
'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

/**
 * 日志条目是否含某段文本。
 * @param {any[]} entry
 * @param {string} s
 */
function has(entry, s) {
  return entry.map(String).join(' ').includes(s);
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
 * C.feature 的 Background：载入四个脚本，装虫洞替身，登记地点、地板种类与区域，并记录本块事件。
 * @returns {{ dss: any, logs: { warn: any[][], error: any[][] }, cores: Record<string, any>, events: Array<[string, any]> }}
 */
function background() {
  const { dss, logs } = load(['00-core', '20-place', '21-grid', '25-avatar']);
  /** @type {Record<string, any>} */
  const cores = {};
  dss.wormhole = {
    coreOf: (b) => cores[b] || null,
  };
  /** @type {Array<[string, any]>} */
  const events = [];
  for (const name of ['placestate', 'placeopen']) {
    dss.on(name, (p) => events.push([name, plain(p)]));
  }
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
    cores,
    events,
  };
}

describe('@P0', () => {
  test('地点登记校验 kind、zone 与 floor 并按条件列出', () => {
    const { dss } = background();
    const p = dss.place;
    assert.deepEqual(plain(p.list({ kind: 'block' })), ['blk', 'stn', 'hid', 'far', 'orb']);
    assert.deepEqual(plain(p.list({ kind: 'sector' })), ['sec']);
    assert.deepEqual(plain(p.list({ parent: 'sys' })), ['planet', 'moon']);
    assert.deepEqual(plain(p.list({ zone: 'orbit' })), ['stn', 'orb']);
    assert.equal(p.list().length, p.ids().length);
    assert.throws(() => p.register('x_bad', { kind: 'moon', parent: null }), { name: 'TypeError' });
    assert.throws(() => p.register('x_bad2', { kind: 'block', parent: 'planet', zone: 'space' }), { name: 'TypeError' });
    assert.throws(() => p.register('x_bad3', { kind: 'block', parent: 'planet', floor: 3 }), { name: 'TypeError' });
    assert.equal(p.has('x_bad'), false);
    assert.equal(p.has('x_bad3'), false);
    assert.doesNotThrow(() => p.register('x_ok', { kind: 'block', parent: 'planet', floor: 'not_yet' }));
    assert.equal(p.get('x_ok').floor, 'not_yet');
    assert.equal(p.get('blk').floor, 'plain');
    assert.equal(p.get('stn').floor, null);
    assert.equal(p.get('hid').state, 'hidden');
    assert.equal(p.get('orb').state, 'hidden');
  });

  test('区块未写尺寸时按 zone 取 cfg 缺省', () => {
    const { dss } = background();
    assert.equal(dss.cfg.stationBlockW, 58);
    assert.equal(dss.cfg.stationBlockH, 48);
    assert.equal(dss.cfg.planetBlockW, 128);
    assert.equal(dss.cfg.planetBlockH, 128);
    assert.deepEqual(plain(dss.grid.size('orb')), { w: 58, h: 48 });
    assert.deepEqual(plain(dss.grid.size('hid')), { w: 128, h: 128 });
    assert.deepEqual(plain(dss.grid.size('blk')), { w: 4, h: 3 });
    assert.throws(() => dss.grid.size('planet'), { name: 'TypeError' });
  });

  test('地点标签逐级缺省且写了就替换', () => {
    const { dss } = background();
    const p = dss.place;
    for (const id of ['vacuum', 'low_gravity', 'station', 'rock', 'powered']) {
      assert.equal(dss.tag.has(id), true, id);
    }
    assert.equal(dss.tag.has('buildable'), false);
    assert.deepEqual(plain(p.tags('blk')), ['vacuum', 'rock']);
    assert.deepEqual(plain(p.tags('stn')), ['vacuum', 'powered']);
    assert.deepEqual(plain(p.tags('far')), []);
    assert.deepEqual(plain(p.tags('orb')), []);
    assert.deepEqual(plain(p.tags('planet')), ['vacuum', 'rock']);
    assert.deepEqual(plain(p.tags('sec')), []);
    p.register('flat', { kind: 'block', parent: 'planet', tags: [] });
    assert.deepEqual(plain(p.tags('flat')), []);
    p.register('lost', { kind: 'block', parent: 'no_such_body' });
    assert.deepEqual(plain(p.tags('lost')), []);
    p.tags('blk').push('powered');
    assert.deepEqual(plain(p.tags('blk')), ['vacuum', 'rock']);
    assert.throws(() => p.tags('nope'), { name: 'Error' });
  });

  test('天体地表区块数按尺寸推出', () => {
    const { dss } = background();
    assert.equal(dss.cfg.blocksPerSize, 2);
    dss.cfg.blocksPerSize = 2;
    assert.equal(dss.place.surfaceCount('planet'), 6);
    assert.equal(dss.place.surfaceCount('moon'), 2);
    assert.throws(() => dss.place.surfaceCount('blk'), { name: 'TypeError' });
  });

  test('地形生成只由区块与区域铺出每格的地板', () => {
    const { dss } = background();
    const p = dss.place;
    assert.equal(dss.floor.has('plain'), true);
    assert.equal(Object.prototype.hasOwnProperty.call(dss.floor.get('plain'), 'tags'), false);
    for (const id of ['void', 'deck', 'bare_f']) {
      assert.ok(dss.floor.ids().includes(id), id);
    }
    const g = p.generate('stn');
    assert.deepEqual(Object.keys(g), ['floor']);
    assert.equal(g.floor.length, 6);
    assert.ok(g.floor.every((row) => row.length === 6));
    assert.equal(g.floor[0][0], 'void');
    assert.equal(g.floor[2][3], 'deck');
    assert.equal(g.floor[4][0], 'bare_f');
    assert.equal(g.floor[4][3], null);
    assert.equal(g.floor[5][0], null);
    const gb = p.generate('blk').floor;
    assert.equal(gb.length, 3);
    assert.ok(gb.every((row) => row.length === 4 && row.every((c) => c === 'plain')));
    assert.deepEqual(plain(p.generate('stn')), plain(g));
    assert.notEqual(p.generate('stn'), g);
    assert.throws(() => p.generate('planet'), { name: 'TypeError' });
    assert.throws(() => p.ground('planet'), { name: 'TypeError' });
    assert.equal(p.ground('stn'), p.ground('stn'));
    dss.area.register('dk2', { block: 'stn', x: 3, y: 5, w: 1, h: 1, floor: 'deck' });
    dss.area.register('hole', { block: 'stn', x: 0, y: 0, w: 1, h: 1, floor: null });
    assert.equal(p.ground('stn').floor[5][3], 'deck');
    assert.equal(p.ground('stn').floor[0][0], null);
    const before = p.ground('stn');
    dss.floor.register('void2', { tags: ['vacuum'] });
    assert.notEqual(p.ground('stn'), before);
    dss.area.set('dk2', 'floor', 'void2');
    assert.equal(p.ground('stn').floor[5][3], 'void2');
    const beforePlace = p.ground('stn');
    p.set('stn', 'name', '站');
    assert.notEqual(p.ground('stn'), beforePlace);
    assert.throws(() => dss.area.register('a_bad', { block: 'stn', x: 0, y: 0, w: 1, h: 1, floor: 3 }), { name: 'TypeError' });
    dss.area.register('a_big', { block: 'stn', x: 5, y: 5, w: 2, h: 2, floor: 'deck' });
    assert.throws(() => p.generate('stn'), { name: 'RangeError' });
    assert.deepEqual(plain(dss.area.list('stn')).slice(0, 3), ['sp', 'dk', 'bare']);
    assert.deepEqual(plain(dss.area.list('blk')), []);
    for (const f of ['tagsAt', 'match', 'isSegment', 'isRepaired', 'complete', 'repair']) {
      assert.equal(typeof dss.area[f], 'undefined', 'dss.area.' + f);
    }
    for (const f of ['put', 'place', 'lay', 'fill', 'setAt', 'remove', 'clear', 'dig', 'destroy', 'unplace']) {
      assert.equal(typeof dss.floor[f], 'undefined', 'dss.floor.' + f);
    }
  });

  test('只读查询不创建节点', () => {
    const { dss } = background();
    dss.place.state('blk');
    dss.place.tags('blk');
    dss.place.generate('stn');
    dss.place.ground('stn');
    dss.grid.get('blk', 0, 0);
    dss.grid.get('blk', 0, 0, 'floor');
    dss.grid.canPlace('blk', 0, 0, 1, 1);
    dss.grid.each('blk', () => {});
    dss.layer.tagsAt('stn', 'floor', 0, 4);
    dss.layer.match('stn', ['floor'], 0, 0, 6, 6, { requires: ['vacuum'] });
    assert.equal(dss.place.node('blk'), undefined);
    assert.equal(dss.place.node('stn'), undefined);
    assert.equal(dss.place.node('nope'), undefined);
    assert.deepEqual(plain(dss.place.serialize()), { children: {} });
  });

  test('touch 创建区块节点及其祖先且层矩阵按需再建', () => {
    const { dss } = background();
    const p = dss.place;
    const node = p.touch('blk');
    assert.deepEqual(plain(p.serialize()), {
      children: {
        sec: {
          state: 'open',
          children: {
            sys: {
              state: 'open',
              children: {
                planet: {
                  state: 'open',
                  children: {
                    blk: {
                      state: 'available',
                      children: {},
                      layers: {},
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    assert.equal(p.node('blk'), node);
    assert.equal(p.touch('blk'), node);
    for (const k of ['cells', 'broken', 'repaired', 'tasks']) {
      assert.equal(k in node, false, k);
    }
    assert.equal('floor' in node.layers, false);
    assert.equal('layers' in p.node('planet'), false);
    assert.equal(p.state('blk'), 'available');
    assert.equal(p.state('hid'), 'hidden');
    assert.throws(() => p.state('nope'), { name: 'Error' });
    p.register('orphan', { kind: 'block', parent: 'no_such_body' });
    assert.throws(() => p.touch('orphan'), { name: 'Error' });
    p.register('sys_bad', { kind: 'system', parent: 'planet' });
    assert.throws(() => p.touch('sys_bad'), { name: 'Error' });
    assert.throws(() => p.touch('nope'), { name: 'Error' });
    assert.equal(p.node('orphan'), undefined);
    assert.equal(p.node('sys_bad'), undefined);
  });

  test('打开区块只在已有虫洞核心时完成状态转换', () => {
    const { dss, cores, events } = background();
    const p = dss.place;
    assert.equal(p.open('blk'), false);
    assert.equal(p.state('blk'), 'available');
    assert.deepEqual(events, []);
    assert.equal(p.node('blk'), undefined);
    cores.blk = { block: 'blk', x: 0, y: 0 };
    assert.equal(p.open('blk'), true);
    assert.equal(p.state('blk'), 'open');
    assert.deepEqual(events, [
      ['placestate', { id: 'blk', from: 'available', to: 'open' }],
      ['placeopen', { id: 'blk' }],
    ]);
    assert.equal(p.open('blk'), false);
    cores.hid = { block: 'hid', x: 0, y: 0 };
    assert.equal(p.open('hid'), false);
    assert.equal(events.length, 2);
  });

  test('世界树序列化往返且是深拷贝', () => {
    const { dss, logs } = background();
    const p = dss.place;
    p.touch('blk');
    dss.grid.put('blk', 0, 0, 1, 1, st('relay'));
    const w = p.serialize();
    const cells = w.children.sec.children.sys.children.planet.children.blk.layers.building;
    cells[0][0].type = 'changed';
    assert.equal(dss.grid.get('blk', 0, 0).type, 'relay');
    p.deserialize(w);
    assert.equal(dss.grid.get('blk', 0, 0).type, 'changed');
    cells[0][0].type = 'changed_again';
    assert.equal(dss.grid.get('blk', 0, 0).type, 'changed');
    assert.equal(JSON.stringify(p.serialize()).includes('"floor"'), false);
    assert.equal(logs.warn.length, 0);
    cells.pop();
    p.deserialize(w);
    assert.equal(logs.warn.length, 1);
    assert.ok(has(logs.warn[0], 'blk'));
    assert.equal(p.node('blk').layers.building.length, 2);
    p.deserialize(undefined);
    assert.deepEqual(plain(p.serialize()), { children: {} });
    assert.equal(p.node('blk'), undefined);
  });
});

describe('@P1', () => {
  test('揭示只做隐藏到可开的状态转换', () => {
    const { dss, events } = background();
    const p = dss.place;
    assert.equal(p.reveal('hid'), true);
    assert.equal(p.state('hid'), 'available');
    assert.equal(p.node('hid').state, 'available');
    assert.deepEqual(events, [['placestate', { id: 'hid', from: 'hidden', to: 'available' }]]);
    assert.equal(p.reveal('hid'), false);
    assert.equal(p.reveal('blk'), false);
    assert.equal(p.node('blk'), undefined);
    assert.equal(events.length, 1);
    assert.equal(p.reveal('far'), true);
    assert.equal(events.length, 2);
    assert.throws(() => p.reveal('planet'), { name: 'TypeError' });
    assert.throws(() => p.reveal('nope'), { name: 'TypeError' });
  });
});

describe('@P2', () => {
  test('拆区块后退回可开并清空各层与任务', () => {
    const { dss, events } = background();
    const p = dss.place;
    const node = p.touch('stn');
    dss.grid.put('stn', 0, 0, 1, 1, st('relay'));
    node.tasks = {
      task_1: {
        kind: 'build',
      },
    };
    node.extra = 1;
    assert.equal(p.close('stn'), true);
    assert.equal(p.state('stn'), 'available');
    assert.equal(p.node('stn'), node);
    assert.deepEqual(plain(node.layers), {});
    assert.deepEqual(Object.keys(node).sort(), ['children', 'layers', 'state']);
    assert.equal(dss.grid.get('stn', 0, 0), null);
    assert.deepEqual(events, [['placestate', { id: 'stn', from: 'open', to: 'available' }]]);
    assert.equal(p.close('stn'), false);
    assert.equal(p.close('hid'), false);
    assert.equal(p.node('hid'), undefined);
    assert.equal(events.length, 1);
    assert.throws(() => p.close('planet'), { name: 'TypeError' });
    assert.equal(p.state('planet'), 'open');
  });
});
