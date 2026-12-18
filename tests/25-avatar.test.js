// @ts-check
// [模块职责] 块 C js/25-avatar.js 的单测：化身（DS 娘）的位置、瞬移、走动、载能放电、亲手维修、随拆区块瞬移与存档。
// [公开接口] 无（node --test 直接运行）；test 名＝tmp/plan/acceptance/C.feature 的 Scenario 标题，外层 describe 名＝档位（@P0、@P1、@P2）。
// [覆盖与扩展点] 行为改了只能追加新测试，把旧测试用 if (0) { 与 } 包起作废（0 删除）；夹具 background() 即 C.feature 的 Background，dss.build、dss.item、dss.wormhole 是替身。
// [本棒未写的档] 无（P0/P1/P2 全完成）。
'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./_harness.js');

/**
 * 最小的建筑状态。
 * @param {string} type
 * @param {object} [more] 并进状态的其它键
 */
function st(type, more) {
  return {
    type,
    hp: 0,
    power: 0,
    stop: {},
    ...more,
  };
}

/**
 * C.feature 的 Background：载入四个脚本，装虫洞、建筑与物品替身，登记地点、地板种类与区域，并记录化身事件。
 * 建筑替身：types 是测试登记的类型表；get 经真实的 dss.grid.at 解指针；maintain、charge 记录调用。
 */
function background() {
  const { dss, logs } = load(['00-core', '20-place', '21-grid', '25-avatar']);
  /** @type {Record<string, any>} */
  const cores = {};
  dss.wormhole = {
    coreOf: (b) => cores[b] || null,
  };
  const build = {
    /** @type {Record<string, any>} */
    types: {},
    /** @type {any[]} */
    maintainCalls: [],
    maintainOk: true,
  };
  dss.build = {
    field(type, key) {
      const d = build.types[type];
      const v = d ? d[key] : undefined;
      if (v === undefined || v === null) {
        return key === 'tags' ? [] : 0;
      }
      return v;
    },
    get(addr) {
      const a = dss.grid.at(addr.block, addr.x, addr.y);
      if (!a) {
        return null;
      }
      return {
        block: addr.block,
        x: a.x,
        y: a.y,
        type: a.obj.type,
        def: build.types[a.obj.type] || null,
        obj: a.obj,
      };
    },
    isBuilt(addr) {
      const got = dss.build.get(addr);
      return !!got && got.obj.stop.build !== true;
    },
    container(addr) {
      const got = dss.build.get(addr);
      return got && got.obj.inv ? got.obj.inv : null;
    },
    maintain(addr) {
      build.maintainCalls.push(plain(addr));
      return build.maintainOk;
    },
    charge(addr, amount) {
      const got = dss.build.get(addr);
      const n = Math.min(amount, dss.build.field(got.type, 'powerCap') - got.obj.power);
      got.obj.power += n;
      return n;
    },
  };
  dss.item = {
    count(c, id) {
      return c.items.reduce((sum, it) => sum + (it && it.id === id ? it.n : 0), 0);
    },
    remove(c, id, n) {
      const it = c.items.find((s) => s && s.id === id && s.n >= n);
      if (!it) {
        return false;
      }
      it.n -= n;
      return true;
    },
  };
  /** @type {Array<[string, any]>} */
  const events = [];
  for (const name of ['avatarmove', 'avatarcharge', 'avatarrepair']) {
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
  /**
   * 经存档提供者把化身直接摆到某处（不走瞬移的检查）。
   * @param {{ block: string|null, x: number, y: number, carry: number }} s
   */
  const setAvatar = (s) => dss.save.get('avatar').load(s);
  return {
    dss,
    logs,
    cores,
    build,
    events,
    setAvatar,
  };
}

describe('@P0', () => {
  test('化身瞬移只到已开区块里有地板的格', () => {
    const { dss, cores, events } = background();
    const a = dss.avatar;
    assert.deepEqual(plain(a.get()), { block: null, x: 0, y: 0, carry: 0 });
    assert.equal(a.teleport('blk', 3, 2), false);
    cores.blk = { block: 'blk', x: 0, y: 0 };
    assert.equal(dss.place.open('blk'), true);
    assert.equal(a.teleport('blk', 3, 2), true);
    assert.deepEqual(events, [['avatarmove', { block: 'blk', x: 3, y: 2, teleport: true }]]);
    assert.deepEqual(plain(a.get()), { block: 'blk', x: 3, y: 2, carry: 0 });
    assert.equal(a.teleport('blk', 4, 0), false);
    assert.equal(a.teleport('hid', 0, 0), false);
    assert.deepEqual(plain(a.get()), { block: 'blk', x: 3, y: 2, carry: 0 });
    assert.equal(a.teleport('stn', 0, 4), true);
    assert.equal(a.teleport('stn', 4, 5), false);
    assert.deepEqual(plain(a.get()), { block: 'stn', x: 0, y: 4, carry: 0 });
    assert.equal(events.length, 2);
    a.get().x = 99;
    assert.equal(a.get().x, 0);
  });

  test('化身存档往返与新开局缺省', () => {
    const { dss, setAvatar } = background();
    const provider = dss.save.get('avatar');
    setAvatar({ block: 'blk', x: 2, y: 1, carry: 40 });
    assert.deepEqual(plain(dss.avatar.get()), { block: 'blk', x: 2, y: 1, carry: 40 });
    const saved = provider.save();
    assert.deepEqual(plain(saved), { block: 'blk', x: 2, y: 1, carry: 40 });
    saved.x = 99;
    assert.equal(dss.avatar.get().x, 2);
    provider.load(undefined);
    assert.deepEqual(plain(dss.avatar.get()), { block: null, x: 0, y: 0, carry: 0 });
    // 加固（变异存活项；interfaces.md §7.4 存档值 { block, x, y, carry }，carry 为整数）：类型不对的键按缺省、多余的键不带进存档
    provider.load({ block: 7, x: 1.5, y: '2', carry: NaN, extra: 1 });
    assert.deepEqual(plain(dss.avatar.get()), { block: null, x: 0, y: 0, carry: 0 });
    assert.deepEqual(Object.keys(provider.save()).sort(), ['block', 'carry', 'x', 'y']);
    setAvatar({ block: 'blk', x: 2, y: 1, carry: 40 });
    provider.load(null);
    assert.deepEqual(plain(dss.avatar.get()), { block: null, x: 0, y: 0, carry: 0 });
    setAvatar({ block: 'blk', x: 2, y: 1, carry: 40 });
    provider.load('garbage');
    assert.deepEqual(plain(dss.avatar.get()), { block: null, x: 0, y: 0, carry: 0 });
  });
});

describe('@P1', () => {
  test('化身四方向走动并可选碰撞', () => {
    const { dss, events, setAvatar } = background();
    const a = dss.avatar;
    assert.equal(dss.cfg.avatarCollide, false);
    assert.equal(a.move(1, 0), false);
    dss.grid.put('blk', 1, 0, 1, 1, st('relay'));
    setAvatar({ block: 'blk', x: 0, y: 0, carry: 0 });
    dss.cfg.avatarCollide = false;
    assert.equal(a.move(1, 0), true);
    assert.deepEqual(plain(a.get()), { block: 'blk', x: 1, y: 0, carry: 0 });
    assert.deepEqual(events, [['avatarmove', { block: 'blk', x: 1, y: 0, teleport: false }]]);
    dss.cfg.avatarCollide = true;
    setAvatar({ block: 'blk', x: 0, y: 0, carry: 0 });
    assert.equal(a.move(1, 0), false);
    assert.equal(a.move(-1, 0), false);
    assert.deepEqual(plain(a.get()), { block: 'blk', x: 0, y: 0, carry: 0 });
    assert.equal(a.move(0, 1), true);
    assert.deepEqual(plain(a.get()), { block: 'blk', x: 0, y: 1, carry: 0 });
    assert.throws(() => a.move(1, 1), { name: 'RangeError' });
    assert.throws(() => a.move(0, 0), { name: 'RangeError' });
    assert.throws(() => a.move(2, 0), { name: 'RangeError' });
    dss.cfg.avatarCollide = false;
    assert.equal(a.teleport('stn', 0, 4), true);
    assert.equal(a.move(0, 1), false);
    assert.deepEqual(plain(a.get()), { block: 'stn', x: 0, y: 4, carry: 0 });
    assert.equal(events.length, 3);
    // 加固（独立审查 F2；interfaces.md §7.4 move、§1 第 11 条）：存档里化身所在的区块已未登记（登记行被包掉）或不是区块时走不动，返回 false、不抛、不发事件
    for (const gone of ['ghost', 'planet']) {
      setAvatar({ block: gone, x: 0, y: 0, carry: 0 });
      assert.equal(a.move(1, 0), false, gone);
      assert.deepEqual(plain(a.get()), { block: gone, x: 0, y: 0, carry: 0 });
      assert.throws(() => a.move(1, 1), { name: 'RangeError', message: /^\[dss\.avatar\]/ });
    }
    assert.equal(events.length, 3);
  });

  test('化身亲手维修免费且当场修好', () => {
    const { dss, build, events, setAvatar } = background();
    const a = dss.avatar;
    build.types.mill = {
      hp: 30,
    };
    build.types.core = {
      hp: 0,
    };
    dss.grid.put('blk', 1, 0, 2, 2, st('mill'));
    dss.grid.put('blk', 3, 0, 1, 1, st('core'));
    dss.grid.put('blk', 0, 2, 1, 1, st('mill', { stop: { build: true } }));
    dss.grid.put('blk', 2, 2, 1, 1, st('gone_t'));
    setAvatar({ block: 'blk', x: 0, y: 0, carry: 0 });
    assert.equal(typeof dss.compute, 'undefined');
    assert.equal(typeof dss.drone, 'undefined');
    assert.deepEqual(plain(a.repair({ block: 'blk', x: 2, y: 1 })), { ok: true });
    assert.equal(build.maintainCalls.length, 1);
    const fixed = build.maintainCalls[0];
    assert.equal(fixed.block, 'blk');
    const owner = dss.grid.at('blk', fixed.x, fixed.y);
    assert.deepEqual([owner.x, owner.y], [1, 0]);
    assert.deepEqual(events, [['avatarrepair', { block: 'blk', x: 1, y: 0 }]]);
    assert.deepEqual(plain(a.repair({ block: 'blk', x: 3, y: 0 })), { ok: false, reason: 'no_wear' });
    assert.deepEqual(plain(a.repair({ block: 'blk', x: 0, y: 2 })), { ok: false, reason: 'not_ready' });
    assert.deepEqual(plain(a.repair({ block: 'blk', x: 2, y: 2 })), { ok: false, reason: 'no_building' });
    assert.deepEqual(plain(a.repair({ block: 'blk', x: 0, y: 0 })), { ok: false, reason: 'no_building' });
    setAvatar({ block: 'stn', x: 0, y: 4, carry: 0 });
    assert.deepEqual(plain(a.repair({ block: 'blk', x: 2, y: 1 })), { ok: false, reason: 'far' });
    setAvatar({ block: null, x: 0, y: 0, carry: 0 });
    assert.deepEqual(plain(a.repair({ block: 'blk', x: 2, y: 1 })), { ok: false, reason: 'far' });
    assert.equal(build.maintainCalls.length, 1);
    assert.equal(events.length, 1);
    // 加固（假成功排查；followups 已裁「maintain 失败报 no_wear」）：dss.build.maintain 没修成时不得报成功、不发 avatarrepair
    setAvatar({ block: 'blk', x: 0, y: 0, carry: 0 });
    build.maintainOk = false;
    assert.deepEqual(plain(a.repair({ block: 'blk', x: 2, y: 1 })), { ok: false, reason: 'no_wear' });
    assert.equal(build.maintainCalls.length, 2);
    assert.equal(events.length, 1);
  });
});

describe('@P2', () => {
  test('化身一次载一块能量块的电并放进建筑', () => {
    const { dss, build, events, setAvatar } = background();
    const a = dss.avatar;
    dss.cfg.energyItem = 'energy_block';
    dss.cfg.unpackYield = 900;
    build.types.store = {
      slots: 1,
    };
    build.types.cell = {
      powerCap: 1000,
    };
    const inv = {
      slots: 1,
      items: [
        {
          id: 'energy_block',
          n: 1,
        },
      ],
    };
    dss.grid.put('blk', 0, 0, 2, 1, st('store', { inv }));
    dss.grid.put('blk', 3, 0, 1, 1, st('cell', { power: 400 }));
    dss.grid.put('blk', 0, 2, 1, 1, st('cell', { power: 1000 }));
    const A = { block: 'blk', x: 1, y: 0 };
    const B = { block: 'blk', x: 3, y: 0 };
    assert.deepEqual(plain(a.absorb(A)), { ok: false, reason: 'far' });
    setAvatar({ block: 'blk', x: 2, y: 2, carry: 0 });
    assert.deepEqual(plain(a.discharge(B)), { ok: false, reason: 'empty' });
    assert.deepEqual(plain(a.absorb({ block: 'blk', x: 2, y: 2 })), { ok: false, reason: 'no_container' });
    assert.deepEqual(plain(a.absorb(B)), { ok: false, reason: 'no_container' });
    assert.deepEqual(events, []);
    assert.deepEqual(plain(a.absorb(A)), { ok: true });
    assert.equal(a.get().carry, 900);
    assert.equal(dss.item.count(inv, 'energy_block'), 0);
    assert.deepEqual(events, [['avatarcharge', { action: 'absorb', block: 'blk', x: 0, y: 0, amount: 900 }]]);
    assert.deepEqual(plain(a.absorb(A)), { ok: false, reason: 'full' });
    assert.deepEqual(plain(a.discharge({ block: 'blk', x: 2, y: 2 })), { ok: false, reason: 'no_building' });
    assert.deepEqual(plain(a.discharge({ block: 'blk', x: 0, y: 2 })), { ok: false, reason: 'no_room' });
    assert.equal(a.get().carry, 900);
    assert.deepEqual(plain(a.discharge(B)), { ok: true, amount: 600 });
    assert.equal(a.get().carry, 300);
    assert.deepEqual(events[1], ['avatarcharge', { action: 'discharge', block: 'blk', x: 3, y: 0, amount: 600 }]);
    setAvatar({ block: 'stn', x: 0, y: 4, carry: 300 });
    assert.deepEqual(plain(a.discharge(B)), { ok: false, reason: 'far' });
    setAvatar({ block: 'blk', x: 2, y: 2, carry: 0 });
    assert.deepEqual(plain(a.discharge(B)), { ok: false, reason: 'empty' });
    assert.deepEqual(plain(a.absorb(A)), { ok: false, reason: 'no_energy' });
    assert.equal(a.get().carry, 0);
    assert.equal(events.length, 2);
  });

  test('化身所在区块被拆时瞬移到目标核心', () => {
    const { dss, cores, events, setAvatar, logs } = background();
    setAvatar({ block: 'blk', x: 2, y: 1, carry: 40 });
    cores.stn = { block: 'stn', x: 0, y: 4 };
    dss.emit('blockremove', { block: 'blk', to: 'stn', items: {}, freight: 0 });
    assert.deepEqual(plain(dss.avatar.get()), { block: 'stn', x: 0, y: 4, carry: 40 });
    assert.deepEqual(events, [['avatarmove', { block: 'stn', x: 0, y: 4, teleport: true }]]);
    dss.emit('blockremove', { block: 'hid', to: 'stn', items: {}, freight: 0 });
    assert.deepEqual(plain(dss.avatar.get()), { block: 'stn', x: 0, y: 4, carry: 40 });
    assert.equal(events.length, 1);
    assert.equal(logs.error.length, 0);
    // 加固（吞错误排查；followups 已裁「目标无核心时 console.error、留在原处」）：不得悄悄瞬移或悄悄吞掉
    setAvatar({ block: 'blk', x: 2, y: 1, carry: 40 });
    dss.emit('blockremove', { block: 'blk', to: 'hid', items: {}, freight: 0 });
    assert.deepEqual(plain(dss.avatar.get()), { block: 'blk', x: 2, y: 1, carry: 40 });
    assert.equal(events.length, 1);
    assert.equal(logs.error.length, 1);
    assert.ok(logs.error[0].map(String).join(' ').startsWith('[dss.avatar]'));
    assert.ok(logs.error[0].map(String).join(' ').includes('hid'));
  });
});
