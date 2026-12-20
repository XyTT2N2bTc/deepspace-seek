(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;

  const DEFAULT_SEED = 240101;
  let explicitSeed = null;
  let installed = false;
  let hooksBound = false;

  function hashSeed(seed, salt) {
    const str = String(seed === undefined || seed === null ? DEFAULT_SEED : seed) + '|' + String(salt || '');
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function mulberry32(seedU32) {
    let a = seedU32 >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randInt(rng, min, max) {
    return min + Math.floor(rng() * (max - min + 1));
  }

  function getSeed() {
    if (explicitSeed !== null && explicitSeed !== undefined) {
      return explicitSeed;
    }
    try {
      if (R2.world && R2.world.state && R2.world.state.seed !== undefined && R2.world.state.seed !== null) {
        return R2.world.state.seed;
      }
    } catch (_e) {}
    try {
      if (R2.r3Save && typeof R2.r3Save.getCurrentSeed === 'function') {
        const s = R2.r3Save.getCurrentSeed();
        if (s !== undefined && s !== null && s !== '') return s;
      }
    } catch (_e) {}
    return DEFAULT_SEED;
  }

  function hasFloorType(id) {
    try {
      if (dss && dss.floor && typeof dss.floor.has === 'function') return dss.floor.has(id);
      if (dss && dss.floor && typeof dss.floor.get === 'function') return Boolean(dss.floor.get(id));
    } catch (_e) {}
    return true;
  }

  function inCenterLandingZone(x, y, cx, cy, half) {
    return Math.abs(x - cx) <= half && Math.abs(y - cy) <= half;
  }

  function paintBlob(floor, w, h, startX, startY, targetCount, tileType, rng, predicate) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let x = startX;
    let y = startY;
    let painted = 0;
    const maxSteps = targetCount * 8;
    const frontier = [[startX, startY]];

    for (let step = 0; step < maxSteps && painted < targetCount; step += 1) {
      if (frontier.length > 0 && rng() < 0.65) {
        const pick = Math.floor(rng() * frontier.length);
        x = frontier[pick][0];
        y = frontier[pick][1];
      }
      if (x >= 0 && x < w && y >= 0 && y < h && predicate(x, y, floor[y][x])) {
        if (floor[y][x] !== tileType) {
          floor[y][x] = tileType;
          painted += 1;
        }
        frontier.push([x, y]);
      }
      const d = dirs[Math.floor(rng() * dirs.length)];
      x = Math.max(0, Math.min(w - 1, x + d[0]));
      y = Math.max(0, Math.min(h - 1, y + d[1]));
    }
    return painted;
  }

  function generateSurface(floor, w, h, rng) {
    const hasOre = hasFloorType('ore_vein');
    const hasRare = hasFloorType('rare_ore_vein');
    if (!hasOre && !hasRare) return floor;

    const cx = Math.floor(w / 2);
    const cy = Math.floor(h / 2);
    const pad = 2;
    const landingHalf = 2; // 5x5 central safe zone

    // Clear static test rectangles back to 'plain'
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (floor[y][x] === 'ore_vein' || floor[y][x] === 'rare_ore_vein') {
          floor[y][x] = 'plain';
        }
      }
    }

    const canPaint = function (x, y) {
      if (x < pad || x >= w - pad || y < pad || y >= h - pad) return false;
      if (inCenterLandingZone(x, y, cx, cy, landingHalf)) return false;
      return true;
    };

    const oreCenters = [];

    if (hasOre) {
      const clusterCount = randInt(rng, 3, 5);
      let totalOre = 0;
      for (let i = 0; i < clusterCount; i += 1) {
        let sx = cx;
        let sy = cy;
        for (let tries = 0; tries < 24; tries += 1) {
          const tx = randInt(rng, pad + 1, Math.max(pad + 1, w - pad - 2));
          const ty = randInt(rng, pad + 1, Math.max(pad + 1, h - pad - 2));
          if (!inCenterLandingZone(tx, ty, cx, cy, landingHalf + 1)) {
            sx = tx;
            sy = ty;
            break;
          }
        }
        if (inCenterLandingZone(sx, sy, cx, cy, landingHalf)) {
          sx = Math.max(pad, Math.min(w - pad - 1, pad + 2));
          sy = Math.max(pad, Math.min(h - pad - 1, pad + 2));
        }
        const size = randInt(rng, 12, 28);
        totalOre += paintBlob(floor, w, h, sx, sy, size, 'ore_vein', rng, function (x, y, cur) {
          return canPaint(x, y) && cur === 'plain';
        });
        oreCenters.push([sx, sy]);
      }
      if (totalOre === 0 && w > 6 && h > 6) {
        floor[pad][pad] = 'ore_vein';
        oreCenters.push([pad, pad]);
      }
    }

    if (hasRare) {
      const rareCount = randInt(rng, 1, 3);
      let totalRare = 0;
      for (let i = 0; i < rareCount; i += 1) {
        let sx = Math.max(pad, w - pad - 3);
        let sy = Math.max(pad, h - pad - 3);
        if (oreCenters.length > 0 && rng() < 0.6) {
          const base = oreCenters[Math.floor(rng() * oreCenters.length)];
          sx = Math.max(pad, Math.min(w - pad - 1, base[0] + randInt(rng, -3, 3)));
          sy = Math.max(pad, Math.min(h - pad - 1, base[1] + randInt(rng, -3, 3)));
        } else {
          for (let tries = 0; tries < 24; tries += 1) {
            const tx = randInt(rng, pad + 1, Math.max(pad + 1, w - pad - 2));
            const ty = randInt(rng, pad + 1, Math.max(pad + 1, h - pad - 2));
            if (!inCenterLandingZone(tx, ty, cx, cy, landingHalf + 2)) {
              sx = tx;
              sy = ty;
              break;
            }
          }
        }
        if (inCenterLandingZone(sx, sy, cx, cy, landingHalf)) {
          sx = Math.max(pad, w - pad - 2);
          sy = Math.max(pad, h - pad - 2);
        }
        const size = randInt(rng, 5, 14);
        totalRare += paintBlob(floor, w, h, sx, sy, size, 'rare_ore_vein', rng, function (x, y, cur) {
          return canPaint(x, y) && (cur === 'plain' || cur === 'ore_vein');
        });
      }
      if (totalRare === 0 && w > 6 && h > 6) {
        floor[h - pad - 1][w - pad - 1] = 'rare_ore_vein';
      }
    }

    // Guarantee central 5x5 landing zone stays strictly 'plain'
    for (let y = Math.max(0, cy - landingHalf); y <= Math.min(h - 1, cy + landingHalf); y += 1) {
      for (let x = Math.max(0, cx - landingHalf); x <= Math.min(w - 1, cx + landingHalf); x += 1) {
        floor[y][x] = 'plain';
      }
    }

    return floor;
  }

  function generateStation(floor, w, h, rng) {
    const hasOre = hasFloorType('ore_vein');
    const hasRare = hasFloorType('rare_ore_vein');
    if (!hasOre && !hasRare) return floor;

    // Candidate outer vacuum zones (guaranteed not to touch station_deck or opening buildings)
    const zones = [
      { x0: 10, y0: 10, x1: 13, y1: 13 },
      { x0: 44, y0: 10, x1: 47, y1: 13 },
      { x0: 10, y0: 34, x1: 13, y1: 37 },
      { x0: 44, y0: 34, x1: 47, y1: 37 },
      { x0: 54, y0: 14, x1: Math.min(w - 1, 57), y1: Math.min(h - 1, 33) },
    ];

    // Fisher-Yates shuffle using seeded RNG
    const picked = zones.slice();
    for (let i = picked.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = picked[i];
      picked[i] = picked[j];
      picked[j] = tmp;
    }

    const pocketCount = randInt(rng, 2, 3);
    const onlyVacuum = function (x, y, cur) {
      return cur === 'station_vacuum';
    };

    for (let i = 0; i < pocketCount && i < picked.length; i += 1) {
      const z = picked[i];
      if (z.x0 >= w || z.y0 >= h || z.x1 < z.x0 || z.y1 < z.y0) continue;
      const sx = randInt(rng, z.x0, Math.min(w - 1, z.x1));
      const sy = randInt(rng, z.y0, Math.min(h - 1, z.y1));
      const inZone = function (x, y, cur) {
        return onlyVacuum(x, y, cur) && x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1;
      };
      if (hasOre) {
        paintBlob(floor, w, h, sx, sy, randInt(rng, 4, 8), 'ore_vein', rng, inZone);
      }
      if (hasRare && i === 0) {
        paintBlob(floor, w, h, sx, sy, randInt(rng, 1, 2), 'rare_ore_vein', rng, function (x, y, cur) {
          return x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1 && (cur === 'ore_vein' || cur === 'station_vacuum');
        });
      }
    }

    return floor;
  }

  function applyProceduralTerrain(block, made) {
    if (!made || !Array.isArray(made.floor) || made.floor.length === 0) return made;
    let def = null;
    try {
      if (dss && dss.place && typeof dss.place.get === 'function') def = dss.place.get(block);
    } catch (_e) {
      def = null;
    }
    const h = made.floor.length;
    const w = Array.isArray(made.floor[0]) ? made.floor[0].length : 0;
    if (w === 0 || h === 0) return made;

    const seed = getSeed();
    const rng = mulberry32(hashSeed(seed, block));

    if (def && def.zone === 'surface') {
      generateSurface(made.floor, w, h, rng);
    } else if (block === 'station_core') {
      generateStation(made.floor, w, h, rng);
    }
    return made;
  }

  function generateForBlock(block) {
    if (!dss || !dss.place || typeof dss.place.generate !== 'function') return null;
    return dss.place.generate(block);
  }

  function regenerateAll() {
    if (dss && dss.place && typeof dss.place.clearGround === 'function') {
      dss.place.clearGround();
    }
  }

  function setSeed(seed) {
    explicitSeed = seed === undefined || seed === null || seed === '' ? null : seed;
    regenerateAll();
    return getSeed();
  }

  function wrapPlaceGenerate() {
    if (!dss || !dss.place || typeof dss.place.generate !== 'function') return;
    if (dss.place.generate._r3TerrainWrapped) return;
    const origGenerate = dss.place.generate;
    const wrapped = function (block) {
      const made = origGenerate.apply(this, arguments);
      return applyProceduralTerrain(block, made);
    };
    wrapped._r3TerrainWrapped = true;
    dss.place.generate = wrapped;
  }

  function wrapWorldInit() {
    if (!R2.world) return;
    const methods = ['init', 'newWorld'];
    for (let i = 0; i < methods.length; i += 1) {
      const name = methods[i];
      if (typeof R2.world[name] === 'function' && !R2.world[name]._r3TerrainWrapped) {
        const orig = R2.world[name];
        const wrapped = function () {
          const res = orig.apply(this, arguments);
          explicitSeed = null;
          regenerateAll();
          return res;
        };
        wrapped._r3TerrainWrapped = true;
        R2.world[name] = wrapped;
      }
    }
  }

  function bindHooks() {
    if (hooksBound) return;
    if (dss && typeof dss.on === 'function') {
      try {
        dss.on('newgame', function () {
          regenerateAll();
        });
      } catch (_e) {}
      try {
        dss.on('load', function () {
          regenerateAll();
        });
      } catch (_e) {}
    }
    wrapWorldInit();
    hooksBound = true;
  }

  function install() {
    wrapPlaceGenerate();
    bindHooks();
    regenerateAll();
    installed = true;
    return installed;
  }

  R2.r3Terrain = {
    DEFAULT_SEED: DEFAULT_SEED,
    hashSeed: hashSeed,
    mulberry32: mulberry32,
    getSeed: getSeed,
    setSeed: setSeed,
    generateForBlock: generateForBlock,
    regenerateAll: regenerateAll,
    install: install,
  };

  install();
})();
