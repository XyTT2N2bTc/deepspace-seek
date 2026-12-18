// @ts-check
// [模块职责] 块 C js/20-place.js 的单测：地点登记、标签逐级缺省、地板种类、区域、地形生成与缓存、世界树节点与状态转换、序列化。
// [公开接口] 无（node --test 直接运行）；test 名＝tmp/plan/acceptance/C.feature 的 Scenario 标题，外层 describe 名＝档位（@P0、@P1、@P2）。
//   另有一组「单一入口门禁」：块 C 三个源文件（20-place、21-grid、25-avatar）的邻接表 EDGES（语义 → 单一入口 → 调用方），由源文本判。
// [覆盖与扩展点] 行为改了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）；夹具 background() 即 C.feature 的 Background。
//   后人给块 C 的入口加了新的调用方、或加了新的单一入口：在后面追加一张新表与新测试并把旧门禁包起作废（表与源码须一致，否则门禁红）。
// [本棒未写的档] 无（P0/P1/P2 全完成）。
'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, plain, ROOT } = require('./_harness.js');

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
    // 加固（独立审查 F3；interfaces.md §7.1「size 正整数」「w、h 宽高」、§1 第 6 条）：天体的 size、区块的 w、h 须为正整数，否则 TypeError 且不进表
    for (const bad of [0, -1, 1.25, '3', null, NaN]) {
      assert.throws(() => p.register('x_size', { kind: 'body', parent: 'sys', size: bad }), { name: 'TypeError', message: /^\[dss\.place\]/ }, 'size ' + String(bad));
      assert.throws(() => p.register('x_w', { kind: 'block', parent: 'planet', w: bad, h: 2 }), { name: 'TypeError', message: /^\[dss\.place\]/ }, 'w ' + String(bad));
      assert.throws(() => p.register('x_h', { kind: 'block', parent: 'planet', w: 2, h: bad }), { name: 'TypeError', message: /^\[dss\.place\]/ }, 'h ' + String(bad));
    }
    for (const id of ['x_size', 'x_w', 'x_h']) {
      assert.equal(p.has(id), false, id);
    }
    p.register('x_one', { kind: 'block', parent: 'planet', w: 1, h: 1 });
    assert.deepEqual(plain(dss.grid.size('x_one')), { w: 1, h: 1 });
    assert.equal(p.register('x_body', { kind: 'body', parent: 'sys', size: 1 }).size, 1);
    // 加固（清洁者 U4；interfaces.md §7.1 tags 为 string[]、state 三值、§1 第 6 条）：校验拒绝须是本模块前缀的 TypeError 且不进表
    assert.throws(() => p.register('x_tags', { kind: 'sector', parent: null, tags: 'vacuum' }), { name: 'TypeError', message: /^\[dss\.place\]/ });
    assert.throws(() => p.register('x_tags', { kind: 'sector', parent: null, tags: ['vacuum', 1] }), { name: 'TypeError', message: /^\[dss\.place\]/ });
    assert.throws(() => p.register('x_state', { kind: 'sector', parent: null, state: 'closed' }), { name: 'TypeError', message: /^\[dss\.place\]/ });
    assert.throws(() => dss.floor.register('x_floor', { tags: [null] }), { name: 'TypeError', message: /^\[dss\.floor\]/ });
    assert.equal(p.has('x_tags'), false);
    assert.equal(p.has('x_state'), false);
    assert.equal(dss.floor.has('x_floor'), false);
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
    // 加固（独立审查 F5；interfaces.md §1 第 6 条）：parent 成环时抛带 [dss.place] 前缀的 Error，不是栈溢出（RangeError）
    p.register('loop_a', { kind: 'block', parent: 'loop_b' });
    p.register('loop_b', { kind: 'block', parent: 'loop_a' });
    p.register('loop_self', { kind: 'block', parent: 'loop_self' });
    for (const id of ['loop_a', 'loop_b', 'loop_self']) {
      assert.throws(() => p.tags(id), { name: 'Error', message: /^\[dss\.place\]/ }, id);
    }
    assert.deepEqual(plain(p.tags('blk')), ['vacuum', 'rock']);
    // 抛错后不留残余：环上有人写了 tags，环就断了
    p.register('loop_b', { kind: 'block', parent: 'loop_a', tags: ['rock'] });
    assert.deepEqual(plain(p.tags('loop_a')), ['rock']);
  });

  test('天体地表区块数按尺寸推出', () => {
    const { dss } = background();
    assert.equal(dss.cfg.blocksPerSize, 2);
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
    assert.equal(dss.area.has('dk2'), true);
    assert.equal(dss.area.has('unregistered'), false);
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
    assert.equal(p.get('stn').name, '站');
    assert.notEqual(p.ground('stn'), beforePlace);
    const beforeFloor = p.ground('stn');
    dss.floor.set('deck', 'tags', ['powered']);
    assert.deepEqual(plain(dss.floor.get('deck').tags), ['powered']);
    assert.notEqual(p.ground('stn'), beforeFloor);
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
    // 加固（假成功排查；interfaces.md §4 规则 7 区块不变量）：coreOf 给不出核心（undefined）也不算有核心
    const coreOf = dss.wormhole.coreOf;
    dss.wormhole.coreOf = () => undefined;
    assert.equal(p.open('blk'), false);
    assert.equal(p.state('blk'), 'available');
    assert.deepEqual(events, []);
    dss.wormhole.coreOf = coreOf;
    assert.throws(() => p.open('nope'), { name: 'Error', message: /^\[dss\.place\]/ });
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
    // 加固（独立审查 F1；interfaces.md §1 第 11 条「层未登记」）：存档里未登记的层原样保留、不参与尺寸检查，按 layer:<id> 只告警一次
    const saved = w.children.sec.children.sys.children.planet.children.blk;
    saved.layers.pipe_gone = [[st('relay')]];
    p.deserialize(w);
    p.deserialize(w);
    assert.equal(logs.warn.filter((e) => has(e, 'pipe_gone')).length, 1);
    assert.equal(logs.warn.filter((e) => has(e, 'blk building')).length, 3);
    assert.deepEqual(plain(p.node('blk').layers.pipe_gone), [[st('relay')]]);
    assert.deepEqual(plain(p.serialize().children.sec.children.sys.children.planet.children.blk.layers.pipe_gone), [[st('relay')]]);
    assert.throws(() => p.deserialize(5), { name: 'TypeError', message: /^\[dss\.place\]/ });
    assert.throws(() => p.deserialize([]), { name: 'TypeError', message: /^\[dss\.place\]/ });
    assert.deepEqual(plain(p.node('blk').layers.pipe_gone), [[st('relay')]]);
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

// —— 单一入口门禁（块 C 三个源文件；由源文本判）——

/** 函数外的载入期代码在邻接表里的名字。 */
const TOP = '<顶层>';

/**
 * 块 C 的邻接表：语义 what → 单一入口 entry → 调用方 callers（边＝函数全名）。
 * raw：这个语义的裸写法，只准出现在入口函数体内（files 限定查哪些源文件，不写＝三个都查）；probe：一行裸写法样本，供门禁自测敏感性。
 */
const EDGES = [
  {
    what: '地点须已登记、须为某 kind',
    entry: 'dss.place.need',
    callers: ['dss.place.surfaceCount', 'dss.place.tags', 'dss.place.state', 'dss.place.reveal', 'dss.place.close', 'dss.grid.size'],
    raw: /须为已登记的|的地点未登记：/,
    probe: "throw new TypeError('x 须为已登记的 block：' + id);",
  },
  {
    what: '登记链（自星区到该地点）',
    entry: 'dss.place.path',
    callers: ['dss.place.node', 'dss.place.touch'],
    raw: /kinds\.indexOf/,
    probe: 'const rank = dss.place.kinds.indexOf(def.kind);',
  },
  {
    what: '普通对象判定',
    entry: 'dss.place.isRecord',
    callers: ['dss.place.register', 'dss.area.register', 'dss.place.deserialize', 'dss.grid.put', 'dss.grid.each'],
    raw: /typeof \w+ [!=]== 'object' (?:&&|\|\|) !?Array\.isArray/,
    probe: "if (v === null || typeof v !== 'object' || Array.isArray(v)) {",
  },
  {
    what: '字符串数组判定',
    entry: 'dss.place.isTagList',
    callers: ['dss.place.register', 'dss.floor.register', 'dss.layer.match'],
    raw: /\.(?:every|some)\(\(\w+\) => typeof \w+ [!=]== 'string'\)/,
    probe: "if (!Array.isArray(l) || l.some((s) => typeof s !== 'string')) {",
  },
  {
    what: 'floor 写法校验（地板种类 id 或 null）',
    entry: 'dss.floor.checkRef',
    callers: ['dss.place.register', 'dss.area.register', 'dss.place.generate'],
    raw: /!== null && typeof [\w.]+ !== 'string'/,
    probe: "if (a.floor !== null && typeof a.floor !== 'string') {",
  },
  {
    what: '清空地形缓存',
    entry: 'dss.place.clearGround',
    callers: ['dss.place.register', 'dss.floor.register', 'dss.area.register', TOP],
    raw: /^\s+dss\.place\.groundCache = /,
    probe: 'dss.place.groundCache = new Map();',
  },
  {
    what: '写地点状态并发 placestate',
    entry: 'dss.place.setState',
    callers: ['dss.place.reveal', 'dss.place.open', 'dss.place.close'],
    raw: /emit\('placestate'|\.state = (?!function)/,
    files: ['20-place'],
    probe: "dss.emit('placestate', { id, from, to });",
  },
  {
    what: '矩形参数校验',
    entry: 'dss.grid.checkRect',
    callers: ['dss.grid.canPlace', 'dss.layer.match', 'dss.place.generate'],
    raw: /\b[wh] < 1\b/,
    probe: 'if (w < 1 || h < 1) {',
  },
  {
    what: '层须已登记',
    entry: 'dss.layer.need',
    callers: ['dss.grid.layerOf', 'dss.layer.tagsAt'],
    raw: /\] 层未登记：'/,
    probe: "throw new Error('[dss.grid] 层未登记：' + id);",
  },
  {
    what: 'layer 参数解析（缺省 building、可要求存档层）',
    entry: 'dss.grid.layerOf',
    callers: ['dss.grid.get', 'dss.grid.at', 'dss.grid.canPlace', 'dss.grid.put', 'dss.grid.clear', 'dss.grid.each'],
    raw: /=== undefined \? 'building'/,
    probe: "const id = layer === undefined ? 'building' : layer;",
  },
  {
    what: '读存档层矩阵',
    entry: 'dss.grid.matrix',
    callers: ['dss.grid.get', 'dss.grid.put', 'dss.grid.clear', 'dss.grid.each'],
    raw: /layers\[[^\]]+\](?! = )/,
    files: ['21-grid'],
    probe: 'const m = node.layers[def.id];',
  },
  {
    what: '按区块尺寸新建矩阵',
    entry: 'dss.grid.sheet',
    callers: ['dss.place.generate', 'dss.grid.put'],
    raw: /new Array\(/,
    probe: 'rows.push(new Array(size.w).fill(null));',
  },
  {
    what: '这一格有没有地板',
    entry: 'dss.grid.hasFloor',
    callers: ['dss.grid.canPlace', 'dss.grid.passable', 'dss.layer.tagsAt', 'dss.avatar.teleport', 'dss.avatar.move'],
    raw: /'floor'\) === 'string'/,
    probe: "return typeof dss.grid.get(block, x, y, 'floor') === 'string';",
  },
  {
    what: '标签去重并入',
    entry: 'dss.layer.union',
    callers: ['dss.layer.tagsAt', 'dss.layer.match'],
    raw: /if \(!\w+\.includes\(/,
    files: ['21-grid'],
    probe: 'if (!out.includes(t)) {',
  },
  {
    what: '化身的缺省状态',
    entry: 'dss.avatar.blank',
    callers: ['dss.avatar.load', TOP],
    raw: /block: null/,
    probe: 'dss.avatar.state = { block: null, x: 0, y: 0, carry: 0 };',
  },
  {
    what: '化身是否在某区块',
    entry: 'dss.avatar.isIn',
    callers: ['dss.avatar.repair', 'dss.avatar.absorb', 'dss.avatar.discharge', 'dss.avatar.onBlockRemove'],
    raw: /\.block [!=]== (?!null|')/,
    files: ['25-avatar'],
    probe: 'if (s.block !== addr.block) {',
  },
  {
    what: '化身落位并发 avatarmove',
    entry: 'dss.avatar.arrive',
    callers: ['dss.avatar.teleport', 'dss.avatar.move', 'dss.avatar.onBlockRemove'],
    raw: /emit\('avatarmove'/,
    probe: "dss.emit('avatarmove', { block, x, y, teleport: true });",
  },
  {
    what: '未登记的层当作不存在并告警一次',
    entry: 'dss.layer.known',
    callers: ['dss.layer.match', 'dss.place.checkLayers'],
    raw: /warnOnce\('layer:'/,
    probe: "dss.warnOnce('layer:' + id, '层未登记');",
  },
];

/**
 * 读块 C 的三个源文件。
 * @returns {Record<string, string>} 文件名（去 .js）→ 源文本
 */
function readSources() {
  /** @type {Record<string, string>} */
  const out = {};
  for (const name of ['20-place', '21-grid', '25-avatar']) {
    out[name] = fs.readFileSync(path.join(ROOT, 'js', name + '.js'), 'utf8');
  }
  return out;
}

/**
 * 把源文本拆成代码行（跳过空行、// 注释与 JSDoc），每行带所在的公开函数全名（函数外为 TOP）。
 * @param {Record<string, string>} sources
 * @returns {Array<{ file: string, fn: string, text: string }>}
 */
function codeLines(sources) {
  const out = [];
  for (const file of Object.keys(sources)) {
    let fn = TOP;
    for (const text of sources[file].split('\n')) {
      const head = text.match(/^(dss\.\w+\.\w+) = function/);
      if (head) {
        fn = head[1];
      }
      const t = text.trim();
      if (t !== '' && !t.startsWith('//') && !t.startsWith('/**') && !t.startsWith('*')) {
        out.push({ file, fn, text });
      }
      if (text === '};') {
        fn = TOP;
      }
    }
  }
  return out;
}

/**
 * 按邻接表核对源码，返回违规清单（空＝表与源码一致）：
 *  - 调用方：源码里调用入口的函数集合须与表里的 callers 完全相同（表有源无、源有表无都算）；
 *  - 裸写法：raw 须在入口函数体内出现（入口没被掏空），且不得出现在入口之外（没有绕过入口的第二条路径）。
 * @param {Record<string, string>} sources
 * @param {typeof EDGES} edges
 * @returns {string[]}
 */
function audit(sources, edges) {
  const lines = codeLines(sources);
  const bad = [];
  for (const e of edges) {
    const real = Array.from(new Set(lines.filter((l) => l.fn !== e.entry && l.text.includes(e.entry + '(')).map((l) => l.fn))).sort();
    const want = e.callers.slice().sort();
    if (real.join() !== want.join()) {
      bad.push(e.entry + ' 的调用方与表不符：表 [' + want.join() + ']，源 [' + real.join() + ']');
    }
    const found = lines.filter((l) => (!e.files || e.files.includes(l.file)) && e.raw.test(l.text));
    if (!found.some((l) => l.fn === e.entry)) {
      bad.push(e.entry + ' 体内没有裸写法：' + e.what);
    }
    for (const l of found.filter((h) => h.fn !== e.entry)) {
      bad.push(e.entry + ' 的裸写法出现在入口之外：' + l.fn + '｜' + l.text.trim());
    }
  }
  return bad;
}

/**
 * 违规清单里含某段文本的条数。
 * @param {string[]} list
 * @param {string} s
 */
function hits(list, s) {
  return list.filter((m) => m.includes(s)).length;
}

describe('单一入口门禁', () => {
  test('块 C 同一语义只走单一入口（邻接表与源码一致）', () => {
    const sources = readSources();
    assert.deepEqual(audit(sources, EDGES), []);
    const known = new Set(codeLines(sources).map((l) => l.fn));
    for (const e of EDGES) {
      for (const fn of [e.entry, ...e.callers]) {
        assert.ok(known.has(fn), e.entry + '：表里的函数在源码里没有：' + fn);
      }
      const file = e.files ? e.files[0] : '20-place';
      // 敏感性 1：源码多出一个调用方（源有表无）即红
      const called = { ...sources, [file]: sources[file] + 'dss.zz.probe = function () {\n  ' + e.entry + '();\n};\n' };
      assert.equal(hits(audit(called, [e]), '调用方与表不符'), 1, e.entry + ' 多一个调用方');
      // 敏感性 2：表里多写一个调用方（表有源无）即红
      assert.equal(hits(audit(sources, [{ ...e, callers: [...e.callers, 'dss.zz.ghost'] }]), '调用方与表不符'), 1, e.entry + ' 表多一条边');
      // 敏感性 3：入口之外再写一遍裸写法（第二条路径）即红
      const bypass = { ...sources, [file]: sources[file] + 'dss.zz.probe = function () {\n  ' + e.probe + '\n};\n' };
      assert.equal(hits(audit(bypass, [e]), '裸写法出现在入口之外'), 1, e.entry + ' 绕过入口');
      // 敏感性 4：入口函数体被掏空即红
      const home = Object.keys(sources).find((f) => sources[f].includes('\n' + e.entry + ' = function'));
      const from = sources[home].indexOf('\n' + e.entry + ' = function');
      const bodyStart = sources[home].indexOf('\n', from + 1);
      const bodyEnd = sources[home].indexOf('\n};\n', from);
      const gutted = { ...sources, [home]: sources[home].slice(0, bodyStart) + sources[home].slice(bodyEnd) };
      assert.equal(hits(audit(gutted, [e]), '体内没有裸写法'), 1, e.entry + ' 被掏空');
    }
  });
});
