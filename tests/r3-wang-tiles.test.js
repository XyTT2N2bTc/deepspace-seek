// @ts-check
// R3 王氏瓦片单元测试（tests/r3-wang-tiles.test.js）
// 运行：node --test --test-force-exit tests/r3-wang-tiles.test.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const SCRIPT_CODE = fs.readFileSync(path.join(ROOT, 'js', 'r3', 'r3-wang-tiles.js'), 'utf8');

function setupHeadless() {
  const sandbox = { console, Math, Number, String, Object, Array, Map };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: 'js/r3/r3-wang-tiles.js' });
  return sandbox.R2.r3Wang;
}

function makeMockTile(x, y, bg) {
  const ds = {};
  const tile = {
    nodeType: 1,
    classList: {
      contains(cls) { return cls === 'm1oy'; },
    },
    style: {
      left: x * 48 + 'px',
      top: y * 48 + 'px',
      backgroundImage: bg,
      backgroundSize: '',
      backgroundPosition: '',
      transform: '',
    },
  };
  Object.defineProperty(tile, 'dataset', {
    get() { return ds; },
    enumerable: true,
    configurable: true,
  });
  return tile;
}

function setupDomEnv() {
  const tiles = [];
  const container = {
    querySelectorAll(sel) {
      return sel === '.m1oy' ? tiles : [];
    },
  };

  const documentObj = {
    querySelector(sel) {
      return sel === '.htz .d3a6' ? container : null;
    },
  };

  const windowObj = {};
  const R2 = {
    ui: {
      current: 'base',
      show(screen) {
        this.current = screen;
        return true;
      },
    },
  };

  const sandbox = {
    console,
    Math,
    Number,
    String,
    Object,
    Array,
    Map,
    R2,
    window: windowObj,
    document: documentObj,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: 'js/r3/r3-wang-tiles.js' });

  return {
    wang: sandbox.R2.r3Wang,
    tiles,
    container,
  };
}

test('无 DOM 环境中加载不抛错且数学与路径接口可用', () => {
  const wang = setupHeadless();
  assert.ok(wang && wang.version === 1);
  const idx = wang.wangIndex(3, 5, wang.seeds.station_deck);
  assert.ok(Number.isInteger(idx) && idx >= 0 && idx <= 15);
  assert.equal(wang.getSheet('station_deck'), 'assets/r3/tiles/station_deck_wang.png');
  assert.equal(wang.getSheet('station_vacuum'), 'assets/r3/tiles/station_vacuum_wang.png');
  assert.equal(wang.getSheet('planet_surface'), 'assets/r3/tiles/planet_surface_wang.png');
  assert.equal(wang.getSheet('damaged_hull'), 'assets/r3/tiles/damaged_hull_wang.png');
  assert.equal(wang.getSheet('unknown'), null);
});

test('assets/r3/tiles 下全部 4 张王氏瓦片精灵表存在且为有效 PNG', () => {
  const wang = setupHeadless();
  const types = ['station_deck', 'station_vacuum', 'planet_surface', 'damaged_hull'];
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const t of types) {
    const rel = wang.getSheet(t);
    assert.ok(rel, 'missing sheet url for ' + t);
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), 'missing png file ' + full);
    const buf = fs.readFileSync(full);
    assert.ok(buf.length > 1000, 'png file too small: ' + full);
    assert.ok(buf.subarray(0, 8).equals(pngSig), 'invalid png header: ' + full);
  }
});

test('32x32 网格王氏边界无缝拼接不变量（全部 4 种地形种子）', () => {
  const wang = setupHeadless();
  const types = ['station_deck', 'planet_surface', 'station_vacuum', 'damaged_hull'];
  for (const t of types) {
    const seed = wang.seeds[t];
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        const cur = wang.wangIndex(x, y, seed);
        if (x + 1 < 32) {
          const right = wang.wangIndex(x + 1, y, seed);
          assert.equal((cur >> 1) & 1, (right >> 3) & 1, t + ' E!=W at ' + x + ',' + y);
        }
        if (y + 1 < 32) {
          const down = wang.wangIndex(x, y + 1, seed);
          assert.equal((cur >> 2) & 1, down & 1, t + ' S!=N at ' + x + ',' + y);
        }
      }
    }
  }
});

test('确定性与多样性：32x32 网格覆盖全部 16 种瓦片且分布均衡', () => {
  const wang = setupHeadless();
  const seed = wang.seeds.station_deck;
  const counts = new Array(16).fill(0);
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 32; x += 1) {
      const a = wang.wangIndex(x, y, seed);
      const b = wang.wangIndex(x, y, seed);
      assert.equal(a, b);
      counts[a] += 1;
    }
  }
  const total = 32 * 32;
  for (let i = 0; i < 16; i += 1) {
    assert.ok(counts[i] > 0, 'missing wang tile index ' + i);
    assert.ok(counts[i] / total < 0.20, 'index ' + i + ' overrepresented: ' + counts[i]);
  }
});

test('4x4 精灵表 UV 映射准确', () => {
  const wang = setupHeadless();
  assert.equal(wang.tilePosition(0).css, '0.0000% 0.0000%');
  assert.equal(wang.tilePosition(5).css, '33.3333% 33.3333%');
  assert.equal(wang.tilePosition(15).css, '100.0000% 100.0000%');
});

test('DOM 应用、矿脉镜像与开关恢复原始贴图', () => {
  const env = setupDomEnv();
  const { wang, tiles } = env;

  const deckTile = makeMockTile(2, 3, 'url("assets/r2/tiles/station_deck.png")');
  const planetTile = makeMockTile(4, 1, 'url("assets/r2/tiles/planet_surface.png")');
  const vacTile = makeMockTile(0, 0, 'url("assets/r2/tiles/station_vacuum.png")');
  const dmgTile = makeMockTile(1, 5, 'url("assets/r2/tiles/damaged_hull.png")');
  const oreTileA = makeMockTile(0, 0, 'url("assets/r2/tiles/ore_vein.png")');
  const oreTileB = makeMockTile(1, 0, 'url("assets/r2/tiles/rare_ore_vein.png")');
  tiles.push(deckTile, planetTile, vacTile, dmgTile, oreTileA, oreTileB);

  const count = wang.applyAll();
  assert.equal(count, 6);

  for (const [el, type] of [
    [deckTile, 'station_deck'],
    [planetTile, 'planet_surface'],
    [vacTile, 'station_vacuum'],
    [dmgTile, 'damaged_hull'],
  ]) {
    assert.equal(el.style.backgroundImage, 'url("assets/r3/tiles/' + type + '_wang.png")');
    assert.equal(el.style.backgroundSize, '400% 400%');
    const x = Math.round(parseFloat(el.style.left) / 48);
    const y = Math.round(parseFloat(el.style.top) / 48);
    const idx = wang.wangIndex(x, y, wang.seeds[type]);
    assert.equal(el.style.backgroundPosition, wang.tilePosition(idx).css);
    assert.equal(el.dataset.r3OrigBg, 'url("assets/r2/tiles/' + type + '.png")');
  }

  // 矿脉保留原贴图，只做确定性镜像
  assert.equal(oreTileA.style.backgroundImage, 'url("assets/r2/tiles/ore_vein.png")');
  assert.equal(oreTileB.style.backgroundImage, 'url("assets/r2/tiles/rare_ore_vein.png")');

  // 关闭后完整恢复
  wang.setEnabled(false);
  assert.equal(wang.isEnabled(), false);
  assert.equal(deckTile.style.backgroundImage, 'url("assets/r2/tiles/station_deck.png")');
  assert.equal(deckTile.style.backgroundSize, '');
  assert.equal(deckTile.style.backgroundPosition, '');
  assert.equal(deckTile.style.transform, '');
  assert.equal(oreTileA.style.transform, '');
  assert.equal(deckTile.dataset.r3Wang, undefined);

  // 重新开启恢复王氏瓦片
  wang.setEnabled(true);
  assert.equal(deckTile.style.backgroundImage, 'url("assets/r3/tiles/station_deck_wang.png")');
});
