// @ts-check
// R2 入口形状测试：index.html 必须按顺序加载 R1 与 R2 的经典脚本、R2 样式，且所有脚本文件真实存在。
// 旧的“index.html 不含界面”断言已在 tests/00-core.test.js 外用 if (0) 包起，因为 R2 的界面由脚本在 boot 后创建。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const scripts = [
  'js/00-core.js',
  'js/10-time.js',
  'js/20-place.js',
  'js/21-grid.js',
  'js/25-avatar.js',
  'js/30-item.js',
  'js/40-build.js',
  'js/45-wormhole.js',
  'js/50-compute.js',
  'js/60-drone.js',
  'js/80-start.js',
  'js/90-save.js',
  'js/r2/r2-base-content.js',
  'js/r2/r2-base-start.js',
  'js/r2/r2-base-power.js',
  'js/r2/r2-base-auto.js',
  'js/r2/r2-tech-data.js',
  'js/r2/r2-tech-research.js',
  'js/r2/r2-tech-shipyard.js',
  'js/r2/r2-ai-runtime.js',
  'js/r2/r2-world-data.js',
  'js/r2/r2-world.js',
  'js/r2/r2-bridge.js',
  'js/r2/r2-shell.js',
  'js/r2/r2-leader.js',
  'js/r2/r2-base-ui.js',
  'js/r2/r2-fullscreen.js',
  'js/r2/r2-admin-kit.js',
  'js/r2/r2-screen-tech.js',
  'js/r2/r2-screen-shipyard.js',
  'js/r2/r2-screen-diplomacy.js',
  'js/r2/r2-screen-market.js',
  'js/r2/r2-screen-terminal.js',
  'js/r2/r2-starmap-ui.js',
  'js/r2/r2-space.js',
  'js/r2/r2-space-ui.js',
  'js/r2/r2-gameover.js',
  'js/99-boot.js',
];
const css = [
  'js/r2/r2.css',
  'js/r2/r2-base-ui.css',
  'js/r2/r2-admin.css',
  'js/r2/r2-starmap.css',
  'js/r2/r2-fullscreen.css',
];

test('index.html 按顺序加载全部 R1/R2 经典脚本与 R2 样式', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const found = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.deepEqual(found, scripts);
  assert.equal(found[found.length - 1], 'js/99-boot.js');
  assert.ok(!html.includes('type="module"'));
  for (const file of scripts) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), 'missing script ' + file);
  }
  for (const file of css) {
    assert.ok(html.includes('<link rel="stylesheet" href="' + file + '">'), 'missing css link ' + file);
    assert.ok(fs.existsSync(path.join(ROOT, file)), 'missing css ' + file);
  }
});
