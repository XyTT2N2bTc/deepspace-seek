// @ts-check
// R3 母港自由视角超边界平移单元测试（tests/r3-camera-pan.test.js）
// 运行：node --test --test-force-exit tests/r3-camera-pan.test.js
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const SCRIPT_CODE = fs.readFileSync(path.join(ROOT, 'js', 'r3', 'r3-camera-pan.js'), 'utf8');

function createEmitter(parent) {
  const cap = new Map();
  const bub = new Map();
  return {
    addEventListener(type, fn, opts) {
      const m = (typeof opts === 'boolean' ? opts : !!(opts && opts.capture)) ? cap : bub;
      const arr = m.get(type) || [];
      arr.push(fn);
      m.set(type, arr);
    },
    dispatchEvent(ev) {
      if (!ev.target) ev.target = this;
      const chain = [];
      let cur = this;
      while (cur) {
        chain.push(cur);
        cur = cur.__parent || null;
      }
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        const list = chain[i].__cap.get(ev.type);
        if (list) for (const fn of list.slice()) fn.call(chain[i], ev);
      }
      for (let i = 0; i < chain.length; i += 1) {
        if (i > 0 && !ev.bubbles) break;
        const list = chain[i].__bub.get(ev.type);
        if (list) for (const fn of list.slice()) fn.call(chain[i], ev);
      }
    },
    __cap: cap,
    __bub: bub,
    __parent: parent || null,
  };
}

function setupEnv() {
  const win = createEmitter(null);
  const vpEl = Object.assign(createEmitter(win), {
    clientWidth: 1000,
    clientHeight: 600,
    contains(t) { return t === this || t === mapEl || t === centerBtn || t === fitBtn; },
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; },
  });
  const mapEl = Object.assign(createEmitter(vpEl), {
    style: {
      width: '800px',
      height: '500px',
      left: '0px',
      top: '0px',
      transform: 'translate(100.00px,50.00px) scale(1.00000)',
    },
    getBoundingClientRect() {
      const tr = R2.r3Pan.parseTransform(this);
      const lx = parseFloat(this.style.left) || 0;
      const ly = parseFloat(this.style.top) || 0;
      const w = (parseFloat(this.style.width) || 0) * tr.scale;
      const h = (parseFloat(this.style.height) || 0) * tr.scale;
      return { left: tr.panX + lx, top: tr.panY + ly, width: w, height: h };
    },
  });

  const state = { placing: false };
  const ghostEl = {
    classList: {
      contains(cls) { return cls === 'pqh' ? !state.placing : false; },
    },
  };
  const centerBtn = Object.assign(createEmitter(vpEl), { textContent: '居中' });
  const fitBtn = Object.assign(createEmitter(vpEl), { textContent: '全图' });
  const baseRoot = {
    contains(t) { return vpEl.contains(t); },
  };

  const documentObj = {
    querySelector(sel) {
      if (sel === '.htz .d3a6') return vpEl;
      if (sel === '.htz .rj4r') return mapEl;
      if (sel === '.htz .o7xd3') return ghostEl;
      if (sel === '.htz') return baseRoot;
      return null;
    },
  };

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
    window: win,
    document: documentObj,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox, { filename: 'js/r3/r3-camera-pan.js' });

  function pointer(type, props) {
    const ev = Object.assign({ type, bubbles: true, target: vpEl, pointerId: 1, button: 0, clientX: 500, clientY: 300 }, props);
    vpEl.dispatchEvent(ev);
  }

  return {
    R2,
    pan: sandbox.R2.r3Pan,
    win,
    vpEl,
    mapEl,
    centerBtn,
    fitBtn,
    state,
    pointer,
  };
}

test('无 DOM 环境安全加载且 parseTransform 正确解析', () => {
  const sandbox = { console, Math, Number, String, Object, Array, Map };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  assert.doesNotThrow(() => {
    vm.runInContext(SCRIPT_CODE, sandbox, { filename: 'js/r3/r3-camera-pan.js' });
  });
  const tr = sandbox.R2.r3Pan.parseTransform({ style: { transform: 'translate(-123.50px, 45.25px) scale(1.25000)' } });
  assert.equal(tr.panX, -123.5);
  assert.equal(tr.panY, 45.25);
  assert.equal(tr.scale, 1.25);
});

test('R2 钳制时可继续超出真空边缘平移，并受安全边界保护', () => {
  const env = setupEnv();
  // 模拟 R2 在地图小于视口时把 panX/panY 锁死在 (100, 50)
  env.pointer('pointerdown', { pointerId: 1, button: 1, clientX: 400, clientY: 300 });
  env.pointer('pointermove', { pointerId: 1, button: 1, clientX: 520, clientY: 380 });
  env.pointer('pointerup', { pointerId: 1, button: 1, clientX: 520, clientY: 380 });

  const off = env.pan.getOffset();
  assert.equal(off.x, 120);
  assert.equal(off.y, 80);
  assert.equal(env.mapEl.style.left, '120.00px');
  assert.equal(env.mapEl.style.top, '80.00px');

  // 极端拖动时仍保留一小条地图在视口内（keepX=180, keepY=132）
  env.pointer('pointerdown', { pointerId: 2, button: 1, clientX: 100, clientY: 100 });
  env.pointer('pointermove', { pointerId: 2, button: 1, clientX: 2500, clientY: 2000 });
  env.pointer('pointerup', { pointerId: 2, button: 1, clientX: 2500, clientY: 2000 });
  const clamped = env.pan.getOffset();
  assert.equal(100 + clamped.x, 1000 - 180);
  assert.equal(50 + clamped.y, 600 - 132);
});

test('R2 部分平移时仅接管被钳制的余量（1:1 跟手不双倍）', () => {
  const env = setupEnv();
  // 模拟 R2 在 vpEl 上只消费了 40px（100 -> 140），剩余 60px 由 r3-camera-pan 接管
  env.vpEl.addEventListener('pointermove', () => {
    env.mapEl.style.transform = 'translate(140.00px,50.00px) scale(1.00000)';
  });
  env.pointer('pointerdown', { pointerId: 3, button: 0, clientX: 300, clientY: 300 });
  env.pointer('pointermove', { pointerId: 3, button: 0, clientX: 400, clientY: 300 });
  env.pointer('pointerup', { pointerId: 3, button: 0, clientX: 400, clientY: 300 });

  assert.equal(env.pan.getOffset().x, 60);
});

test('放置模式下忽略左键拖动，但中键拖动（WASD）仍可平移', () => {
  const env = setupEnv();
  env.state.placing = true;

  env.pointer('pointerdown', { pointerId: 4, button: 0, clientX: 300, clientY: 300 });
  env.pointer('pointermove', { pointerId: 4, button: 0, clientX: 450, clientY: 300 });
  env.pointer('pointerup', { pointerId: 4, button: 0, clientX: 450, clientY: 300 });
  assert.equal(env.pan.getOffset().x, 0);

  env.pointer('pointerdown', { pointerId: 5, button: 1, clientX: 300, clientY: 300 });
  env.pointer('pointermove', { pointerId: 5, button: 1, clientX: 450, clientY: 300 });
  env.pointer('pointerup', { pointerId: 5, button: 1, clientX: 450, clientY: 300 });
  assert.equal(env.pan.getOffset().x, 150);
});

test('滚轮缩放在超边界偏移下仍保持鼠标锚点不漂移', () => {
  const env = setupEnv();
  env.pan.applyOffset(env.mapEl, env.vpEl, 100, 40);
  // 鼠标位于 (500, 290)，此时 worldX = (500 - (100+100))/1 = 300, worldY = (290 - (50+40))/1 = 200
  env.vpEl.addEventListener('wheel', () => {
    // 模拟 R2 缩放并重新居中钳制到 translate(0, 0) scale(1.5)
    env.mapEl.style.transform = 'translate(0.00px,0.00px) scale(1.50000)';
  });
  env.vpEl.dispatchEvent({ type: 'wheel', bubbles: true, target: env.vpEl, clientX: 500, clientY: 290 });
  const r = env.mapEl.getBoundingClientRect();
  assert.ok(Math.abs((500 - r.left) / 1.5 - 300) < 0.1);
  assert.ok(Math.abs((290 - r.top) / 1.5 - 200) < 0.1);
});

test('点击居中/全图或离开母港会重置附加偏移', () => {
  const env = setupEnv();
  env.pan.applyOffset(env.mapEl, env.vpEl, 120, 60);
  assert.equal(env.pan.getOffset().x, 120);

  env.centerBtn.dispatchEvent({ type: 'click', bubbles: true, target: env.centerBtn });
  assert.equal(env.pan.getOffset().x, 0);
  assert.equal(env.mapEl.style.left, '0px');

  env.pan.applyOffset(env.mapEl, env.vpEl, -90, 50);
  env.fitBtn.dispatchEvent({ type: 'click', bubbles: true, target: env.fitBtn });
  assert.equal(env.pan.getOffset().x, 0);

  env.pan.applyOffset(env.mapEl, env.vpEl, 80, -40);
  env.R2.ui.show('starmap');
  assert.equal(env.pan.getOffset().x, 0);
  assert.equal(env.pan.getOffset().y, 0);
});
