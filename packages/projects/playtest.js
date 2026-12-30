// 照写好的步骤玩一遍游戏，带回截图、报错和游戏状态。和发布前检查用同一个断网的浏览器。
// 步骤怎么写，看 ../formats/playtest.schema.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeContactSheet } from '../assets/sprite.js';
import { playProblems, tidy } from '../checks/index.js';
import { atMost, longStall, withGame } from '../checks/play.js';
import { playtestProblems } from '../formats/index.js';
import { findGame } from './index.js';

const defaultPlan = 'tests/playtest.json';
const mostLines = 20; // 控制台和 run 带回来的值，一段最多列几行

// 手机的大小是 iPhone 上浏览器留给网页的那一块。turned 是转一下以后的大小
const upright = { width: 393, height: 659 };
const sideways = { width: 734, height: 343 };
const screens = {
  computer: { label: '电脑', viewport: { width: 1280, height: 720 } },
  phone: { label: '手机竖着拿', device: 'Pixel 7', viewport: upright, turned: sideways },
  'phone-landscape': { label: '手机横着拿', device: 'Pixel 7 landscape', viewport: sideways, turned: upright },
  'phone-small': { label: '小屏手机', device: 'Pixel 7', viewport: { width: 320, height: 568 }, turned: { width: 568, height: 320 } }
};

async function browserScreen({ viewport, device }, safari) {
  if (!device) return { viewport };
  const { devices } = await import('playwright-core');
  const { defaultBrowserType, ...phone } = devices[safari ? device.replace('Pixel 7', 'iPhone 15') : device];
  return { ...phone, viewport, deviceScaleFactor: 2 }; // 一个点画成 2×2 个像素，忘了换算的游戏在这里就会露馅
}

// 游戏告诉外面进行到哪一步，约定见模板里的 AGENTS.md
const stateNow = 'window.__GAME__?.state?.() ?? null';
const firstLine = error => error.message.split('\n')[0];
const stuck = '页面卡住了，没有反应';

// 玩家的手：按着的键，和按在屏幕上的手指（电脑上是鼠标）。松开还是接着按，由下一步决定
async function createHands({ context, page, evaluate, look, run, touch: touchPage }, { viewport, turned }) {
  const isPhone = Boolean(turned);
  const keys = new Set();
  let drag = null; // 正在拖的那根手指：从哪里按下的，现在在哪里
  let lastPress = 0;

  // Safari 内核有自己的一套手指，见 ../checks/webkit.js
  const devtools = touchPage ? null : await context.newCDPSession(page);
  const touch = touchPage ?? ((type, touchPoints) => devtools.send('Input.dispatchTouchEvent', { type, touchPoints }));
  const finger = type => (id, [x, y]) => touch(type, [{ id, x, y }]);
  const pointer = isPhone
    ? { down: finger('touchStart'), move: finger('touchMove'), up: finger('touchEnd') }
    : {
        async down(id, at) {
          await page.mouse.move(...at);
          await page.mouse.down();
        },
        move: (id, at) => page.mouse.move(...at),
        up: () => page.mouse.up()
      };

  // 等画面再画两次。一直不画的，过 1 秒就不等了
  const redraw = () => atMost(1_000, look(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))).catch(() => {}));
  // 按下以后停一会儿再松开，不然游戏可能看不到
  const settle = () => Promise.all([sleep(80), redraw()]);

  // 位置写成 x,y，或者写 CSS 选择器，取正中间。pressing 是要按它，灰着的按钮按了没有用，先等它能按
  async function locate(place, { pressing = false } = {}) {
    const { width, height } = viewport;
    const isInside = ([x, y]) => x >= 0 && y >= 0 && x <= width && y <= height;
    if (/^\s*[\d.]+\s*,\s*[\d.]+\s*$/.test(place)) {
      const at = place.split(',').map(Number);
      if (!isInside(at)) throw Error(`${place} 在屏幕外面，屏幕是 ${width}×${height}`);
      return at;
    }
    const target = page.locator(place).filter({ visible: true }).first();
    const center = async () => {
      const { x, y, width, height } = await target.boundingBox({ timeout: 5_000 });
      return [x + width / 2, y + height / 2];
    };
    let isGrey = pressing;
    try {
      const end = performance.now() + 5_000;
      while (isGrey && performance.now() < end) {
        isGrey = await target.isDisabled({ timeout: 5_000 });
        if (isGrey) await sleep(50);
      }
      if (!isGrey) {
        const at = await center();
        if (isInside(at)) return at;
        await target.scrollIntoViewIfNeeded({ timeout: 5_000 });
        return await center();
      }
    } catch (error) {
      throw Error(error.name === 'TimeoutError' ? `等了 5 秒，页面上没有看到 ${place}` : `选择器 ${place} 不对：${firstLine(error)}`);
    }
    throw Error(`等了 5 秒，${place} 还是灰的，按不了`);
  }

  async function press(key) {
    try {
      await page.keyboard.down(key);
    } catch (error) {
      throw Error(/Unknown key/.test(error.message) ? `不认识的键 ${key}，写法例如 Space、ArrowUp、KeyW` : firstLine(error));
    }
  }

  async function holdKeys(names) {
    for (const key of [...keys].filter(key => !names.includes(key))) {
      await page.keyboard.up(key);
      keys.delete(key);
    }
    for (const key of names.filter(key => !keys.has(key))) {
      await press(key);
      keys.add(key);
      lastPress = performance.now();
    }
  }

  async function holdFinger(places) {
    if (drag && drag.from !== places?.[0]) {
      await pointer.up(1, drag.at);
      drag = null;
    }
    if (!places) return;
    const [from, to] = places;
    if (!drag) {
      drag = { from, at: await locate(from) };
      await pointer.down(1, drag.at);
    }
    const start = drag.at;
    const end = await locate(to);
    if (`${start}` === `${end}`) return;
    // 分几下移过去，和真的拖动一样。不等游戏一下一下处理完，不然画面慢的电脑上，拖一下就要好几秒
    let moving;
    for (let part = 1; part <= 8; part += 1) {
      drag.at = [0, 1].map(axis => start[axis] + (end[axis] - start[axis]) * part / 8);
      moving = pointer.move(1, drag.at).catch(() => {}); // 页面崩溃时会失败，另外有人报告
      await sleep(16);
    }
    await moving;
  }

  // 运行一段代码，等它做完，并且在画面上看得到
  async function runCode(code, seconds, end) {
    const ran = await atMost(Math.max(0, end - performance.now()), run(code).then(value => ({ value })));
    if (!ran) throw Error(`等了 ${seconds} 秒，run 里的代码还没有做完`);
    await redraw();
    return ran.value;
  }

  // 等到条件成立，或者时间到了
  async function wait(until, seconds, end) {
    while (true) {
      let failure = '';
      if (until) {
        try {
          if (await evaluate(`Boolean((state => (${until}\n))(${stateNow}))`)) return;
        } catch (error) {
          failure = firstLine(error); // 游戏还没载入完时常会这样，接着等
          if (failure.startsWith('SyntaxError')) throw Error(`until 写得不对：${failure}`);
        }
      }
      const left = end - performance.now();
      if (left <= 0) {
        if (until) throw Error(`等了 ${seconds} 秒，没有等到 ${until}${failure && `（${failure}）`}`);
        return;
      }
      await sleep(Math.min(100, left));
      // 键盘上的键按住半秒以后会自己重复，只重复最后按下的那个
      if (keys.size && performance.now() - lastPress > 500) await page.keyboard.down([...keys].at(-1));
    }
  }

  async function turn() {
    await holdFinger(null);
    [viewport, turned] = [turned, viewport];
    await page.setViewportSize(viewport);
    await redraw(); // 等游戏照新的大小排好，后面才点得准、量得准
  }

  async function scrollWheel({ at, deltaY, deltaX = 0, steps = 4 }) {
    const pos = at ? await locate(at) : [viewport.width / 2, viewport.height / 2];
    await page.mouse.move(...pos);
    const dx = deltaX / steps;
    const dy = deltaY / steps;
    for (let i = 0; i < steps; i += 1) {
      await page.mouse.wheel(dx, dy);
      await sleep(24);
    }
    await redraw();
  }

  async function pinchFingers({ at, scale, distance = 120, steps = 8 }) {
    await holdFinger(null);
    const [cx, cy] = at ? await locate(at) : [viewport.width / 2, viewport.height / 2];
    const clampX = x => Math.max(2, Math.min(viewport.width - 2, x));
    const clampY = y => Math.max(2, Math.min(viewport.height - 2, y));
    const y = clampY(cy);
    const r0 = distance / 2;
    const r1 = r0 * scale;
    const pair = r => [
      { id: 1, x: clampX(cx - r), y },
      { id: 2, x: clampX(cx + r), y }
    ];
    const startPts = pair(r0);
    await touch('touchStart', startPts);
    let current = startPts;
    for (let i = 1; i <= steps; i += 1) {
      current = pair(r0 + (r1 - r0) * (i / steps));
      await touch('touchMove', current);
      await sleep(20);
    }
    // 依次抬起两根手指，让标准 Pointer/Touch 缩放控制器（如 OrbitControls）平稳退出双指状态
    await touch('touchEnd', [current[0]]);
    await sleep(16);
    await touch('touchEnd', []);
    await settle();
  }

  // 做一步。写了 run 就返回它带回来的值
  return async function play({ turn: turning, hold = '', drag: places, move, wheel, pinch, tap, press: tapped, run: code, until, burst, seconds = code || until ? 10 : burst ? 0 : 0.3 }) {
    if (isPhone && move) throw Error('手机上没有鼠标，把 move 换成 tap 或 drag');
    if (isPhone && wheel) throw Error('手机上没有鼠标滚轮，请改用 pinch 双指缩放');
    if (!isPhone && turning) throw Error('电脑不能转，screen 写成 phone 才能用 turn');
    if (!isPhone && pinch) throw Error('电脑不支持双指缩放，screen 写成 phone 才能用 pinch，或改用 wheel');
    if (pinch && (places || tap)) throw Error('pinch 双指缩放不能和 drag、tap 写在同一屏步骤里，请分成几步写');
    if (!isPhone && [places, move, wheel, tap].filter(Boolean).length > 1) {
      throw Error(wheel ? '电脑上只有一个鼠标，drag、move、wheel 和 tap 要分成几步写' : '电脑上只有一个鼠标，drag、move 和 tap 要分成几步写');
    }
    if (turning) await turn();
    const held = hold.split(/\s+/).filter(Boolean);
    if (!held.length) await holdKeys([]);
    if (!places) await holdFinger(null);
    // 按钮的位置先找好，免得开始按住方向以后，在找按钮的几百毫秒里人已经跑过头
    const tapAt = tap && await locate(tap, { pressing: true });
    if (held.length) await holdKeys(held);
    if (places) await holdFinger(places);
    if (move) await pointer.move(1, await locate(move));
    if (wheel) await scrollWheel(wheel);
    if (pinch) await pinchFingers(pinch);
    if (tap) {
      await pointer.down(2, tapAt);
      await settle();
      await pointer.up(2, tapAt);
    }
    if (tapped) {
      const names = tapped.split(/\s+/).filter(Boolean);
      for (const key of names) await press(key);
      await settle();
      for (const key of names) await page.keyboard.up(key);
    }
    const end = performance.now() + seconds * 1_000;
    const value = code && await runCode(code, seconds, end);
    if (until || !code) await wait(until, seconds, end);
    return value;
  };
}

// 测量页面上看得见的文字和按钮有没有出界、互相遮挡或文字被裁切（沉淀自演练脚本 sizes.py）
const measureLayoutCode = `(() => {
  const W = window.innerWidth, H = window.innerHeight;
  const open = [...document.querySelectorAll('dialog[open]')].at(-1);
  const scope = open ?? document;
  const raw = [...scope.querySelectorAll('#hud > *, #say, #action, h1, h2, h3, p, button, a, [role="button"]')];
  const visible = raw.filter(el => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (el.id === 'say' && !el.classList.contains('on')) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const label = (el.getAttribute('aria-label') || el.textContent || '').trim();
    if (!label) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  });
  const items = visible.map(el => {
    const r = el.getBoundingClientRect();
    const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 12);
    const name = (el.id ? '#' + el.id : el.tagName.toLowerCase()) + '(' + label + ')';
    const clipped = el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== 'visible';
    return { el, name, l: r.left, t: r.top, r: r.right, b: r.bottom, clipped };
  });
  const issues = [];
  for (const a of items) {
    if (a.l < -0.5 || a.t < -0.5 || a.r > W + 0.5 || a.b > H + 0.5) issues.push('出界 ' + a.name);
    if (a.clipped) issues.push('截断 ' + a.name);
  }
  // 一句话换行以后，有没有哪一行只剩标点，或者逗号、句号跑到了行首。一个字一个字地量，往下又往回退了，就是换了一行
  for (const { el, name } of items) {
    if (!el.matches('#say, h1, h2, h3, p') || getComputedStyle(el).writingMode !== 'horizontal-tb') continue;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const lines = [''];
    let last = null;
    while (walker.nextNode()) {
      const { data } = walker.currentNode;
      for (let i = 0; i < data.length && i < 500; i++) {
        range.setStart(walker.currentNode, i);
        range.setEnd(walker.currentNode, i + 1);
        const box = range.getBoundingClientRect();
        if (!box.width) continue;
        if (last && box.top > last.top + 2 && box.left <= last.left) lines.push('');
        last = box;
        lines[lines.length - 1] += data[i];
      }
    }
    if (lines.length > 1 && lines.some(line => line.trim() && /^[\\s\\p{P}]+$/u.test(line))) issues.push('有一行只剩标点 ' + name);
    else if (lines.slice(1).some(line => /^\\s*[，。！？；：、”’」』）》]/.test(line))) issues.push('标点跑到了行首 ' + name);
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) {
        issues.push('重叠 ' + a.name + ' × ' + b.name);
      }
    }
  }
  return { viewport: W + '×' + H, checked: items.length, issues };
})()`;

// 仅在启用性能采集时通过 addInitScript 注入的只读探针：统计 RAF 帧率/长帧与 WebGL DrawCall/三角面，不修改游戏逻辑
const perfInitScript = `(() => {
  if (window.__WISHPLAY_PERF__) return;
  const frameDeltas = [];
  const maxSamples = 2000;
  let lastTs = null;
  let longFrames = 0;
  let frameCalls = 0;
  let frameTris = 0;
  let lastDrawCalls = 0;
  let peakDrawCalls = 0;
  let lastTriangles = 0;
  let peakTriangles = 0;
  let webglUsed = false;

  const trisOf = (mode, count) => {
    if (!Number.isFinite(count) || count <= 0) return 0;
    if (mode === 4) return Math.floor(count / 3); // TRIANGLES
    if (mode === 5 || mode === 6) return Math.max(0, count - 2); // TRIANGLE_STRIP / FAN
    return 0;
  };

  const patchGl = Proto => {
    if (!Proto || Proto.__wpPerfPatched) return;
    Proto.__wpPerfPatched = true;
    for (const fn of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const orig = Proto[fn];
      if (typeof orig !== 'function') continue;
      Proto[fn] = function (...args) {
        webglUsed = true;
        frameCalls += 1;
        const mode = args[0];
        const count = fn.startsWith('drawArrays') ? args[2] : args[1];
        const instances = fn.endsWith('Instanced') ? Math.max(1, args[fn.startsWith('drawArrays') ? 3 : 4] || 1) : 1;
        frameTris += trisOf(mode, count) * instances;
        return orig.apply(this, args);
      };
    }
  };
  if (typeof WebGLRenderingContext !== 'undefined') patchGl(WebGLRenderingContext.prototype);
  if (typeof WebGL2RenderingContext !== 'undefined') patchGl(WebGL2RenderingContext.prototype);

  const flushDraw = () => {
    if (frameCalls > 0) {
      lastDrawCalls = frameCalls;
      lastTriangles = frameTris;
      if (frameCalls > peakDrawCalls) peakDrawCalls = frameCalls;
      if (frameTris > peakTriangles) peakTriangles = frameTris;
      frameCalls = 0;
      frameTris = 0;
    }
  };

  const tick = ts => {
    flushDraw();
    if (lastTs !== null) {
      const dt = ts - lastTs;
      if (dt > 0 && dt < 2000) {
        if (frameDeltas.length < maxSamples) frameDeltas.push(dt);
        if (dt > 50) longFrames += 1;
      }
    }
    lastTs = ts;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  Object.defineProperty(window, '__WISHPLAY_PERF__', {
    enumerable: false,
    configurable: false,
    value: () => {
      flushDraw();
      const n = frameDeltas.length;
      const sorted = n ? [...frameDeltas].sort((a, b) => a - b) : [];
      const sum = sorted.reduce((a, b) => a + b, 0);
      const avgMs = n ? sum / n : 0;
      const avgFps = avgMs > 0 ? Number((1000 / avgMs).toFixed(1)) : 0;
      const p95FrameMs = n ? Number(sorted[Math.min(n - 1, Math.floor(n * 0.95))].toFixed(1)) : 0;
      const maxFrameMs = n ? Number(sorted[n - 1].toFixed(1)) : 0;
      const heapBytes = performance.memory?.usedJSHeapSize;
      let custom = null;
      try {
        if (typeof window.__GAME__?.perf === 'function') custom = window.__GAME__.perf();
      } catch {}
      return {
        frames: n,
        avgFps,
        p95FrameMs,
        maxFrameMs,
        longFrames,
        webgl: webglUsed,
        drawCalls: lastDrawCalls,
        peakDrawCalls,
        triangles: lastTriangles,
        peakTriangles,
        ...(Number.isFinite(heapBytes) && { jsHeapMB: Number((heapBytes / 1048576).toFixed(1)) }),
        ...(custom && typeof custom === 'object' ? { custom } : {})
      };
    }
  });
})();`;

// 汇总帧间隔（毫秒）为平均帧率、中位/P95/最长帧耗时和卡顿帧数（>50ms）
function summarizeFps(deltas) {
  if (!Array.isArray(deltas) || !deltas.length) return null;
  const valid = deltas.filter(d => Number.isFinite(d) && d > 0);
  if (!valid.length) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  const total = valid.reduce((sum, d) => sum + d, 0);
  const at = p => sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1))];
  const round = n => Math.round(n * 10) / 10;
  return {
    fps: round(valid.length * 1_000 / total),
    p50Ms: round(at(0.5)),
    p95Ms: round(at(0.95)),
    maxMs: round(sorted.at(-1)),
    slowFrames: valid.filter(d => d > 50).length,
    frames: valid.length
  };
}

// 在隔离环境里记录 requestAnimationFrame 的帧间隔（沉淀自演练脚本 fps.mjs）。
// 游戏改写全局对象也影响不到，截图和量布局时会暂停计时，避免把截图编码耗时算成游戏卡顿
async function createFpsMeter(context, page, safari) {
  let devtools = null;
  let call = expression => page.evaluate(expression); // Safari 内核没有隔离环境
  if (!safari) {
    devtools = await context.newCDPSession(page);
    const { frameTree } = await devtools.send('Page.getFrameTree');
    const { executionContextId: contextId } = await devtools.send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id,
      worldName: 'wishplay-fps'
    });
    call = async expression => {
      const { result, exceptionDetails } = await devtools.send('Runtime.evaluate', { expression, contextId, returnByValue: true });
      if (exceptionDetails) return null;
      return result?.value ?? null;
    };
  }
  await call(`(() => {
    const meter = { deltas: [], paused: false, last: 0, id: 0 };
    function tick(now) {
      if (!meter.paused) {
        if (meter.last > 0 && meter.deltas.length < 60000) {
          const dt = now - meter.last;
          if (dt > 0) meter.deltas.push(dt);
        }
        meter.last = now;
      }
      meter.id = requestAnimationFrame(tick);
    }
    meter.id = requestAnimationFrame(tick);
    globalThis.__wishplayFps = meter;
  })()`);
  return {
    pause: () => atMost(1_000, call('if (globalThis.__wishplayFps) { __wishplayFps.paused = true; __wishplayFps.last = 0; }')).catch(() => {}),
    resume: () => atMost(1_000, call('if (globalThis.__wishplayFps) { __wishplayFps.paused = false; __wishplayFps.last = 0; }')).catch(() => {}),
    async finish() {
      const deltas = await atMost(2_000, call(`(() => {
        const m = globalThis.__wishplayFps;
        if (!m) return [];
        cancelAnimationFrame(m.id);
        delete globalThis.__wishplayFps;
        return m.deltas;
      })()`)).catch(() => null);
      await devtools?.detach().catch(() => {});
      return summarizeFps(deltas);
    }
  };
}

// 仅在无字截图瞬间注入，保留所有元素几何尺寸与背景图标，只隐去文字字形
const noTextCss = [
  '*, *::before, *::after { color: transparent !important; text-shadow: none !important; -webkit-text-fill-color: transparent !important; -webkit-text-stroke-color: transparent !important; caret-color: transparent !important; }',
  'svg text, svg tspan { fill: transparent !important; stroke: transparent !important; }',
  '::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; }'
].join('\n');

// 在页面加载前拦截 Canvas 2D / OffscreenCanvas 的 fillText 与 strokeText（保留 measureText，避免破坏布局计算）。
// always 为 true 时全程不可逆静默（能覆盖 Phaser Text、Three.js CanvasTexture 等初始化缓存文字）；
// always 为 false 时仅在带 noText 的步骤截图期间临时开启
function createNoTextInitScript(always) {
  const locked = always ? 'true' : 'false';
  return `(() => {
    if (window.__WISHPLAY_NOTEXT__) return;
    let active = ${locked};
    let hiddenCalls = 0;
    const patch = Proto => {
      if (!Proto || Proto.__wpNoTextPatched) return;
      Proto.__wpNoTextPatched = true;
      for (const fn of ['fillText', 'strokeText']) {
        const orig = Proto[fn];
        if (typeof orig !== 'function') continue;
        Proto[fn] = function (...args) {
          if (active) {
            hiddenCalls += 1;
            return;
          }
          return orig.apply(this, args);
        };
      }
    };
    if (typeof CanvasRenderingContext2D !== 'undefined') patch(CanvasRenderingContext2D.prototype);
    if (typeof OffscreenCanvasRenderingContext2D !== 'undefined') patch(OffscreenCanvasRenderingContext2D.prototype);
    Object.defineProperty(window, '__WISHPLAY_NOTEXT__', {
      enumerable: false,
      configurable: false,
      value: Object.freeze({
        set(on) { if (!${locked}) active = Boolean(on); },
        count: () => hiddenCalls
      })
    });
  })();`;
}

// 玩一段。clock.left() 是还能玩多少毫秒，对方不等了，clock.stopped 就会有结果
async function playRun({ files, entry }, { name, screen = 'computer', steps }, clock, shoot, { checkLayout = false, checkFps = false, collectPerf = false, noText = false, safari = false, tell = () => {} } = {}) {
  const options = await browserScreen(screens[screen], safari);
  const wantPerf = collectPerf || steps.some(step => step.perf);
  const wantNoText = Boolean(noText) || steps.some(step => step.noText);
  const playOnce = () => withGame(files, entry, options, async game => {
    const { context, page, evaluate, look } = game;
    if (wantPerf) await page.addInitScript(perfInitScript);
    if (wantNoText) await page.addInitScript(createNoTextInitScript(Boolean(noText)));
    const printed = []; // 控制台最后的几行
    let earlier = 0; // 更早的有几行
    page.on('console', message => {
      const text = message.text();
      // 载入失败的文件另外会列出来。带 %c 的是引擎的启动横幅，有的还写着让人运行的命令，不转给智能体。最后一种是截图引起的
      if (/^Failed to load resource|%c|GL Driver Message/.test(text)) return;
      const line = `[${message.type()}] ${text}`;
      if (line !== printed.at(-1)) printed.push(line);
      if (printed.length > mostLines) {
        printed.shift();
        earlier += 1;
      }
    });
    const { stage } = await game.open();
    let problem = stage ? '' : '10 秒内没有出画面，或者画面一直只有一种颜色';
    let done = 0;
    const returned = []; // run 带回来的值，step 是第几步
    const shots = [];
    const layoutIssues = [];
    const perfSnapshots = [];
    let noTextShots = 0;
    const fpsMeter = checkFps && !problem ? await createFpsMeter(context, page, safari).catch(() => null) : null;
    const waitFrames = (frames, limitMs) => atMost(limitMs, look(count => new Promise(resolve => {
      let left = count;
      const step = () => {
        left -= 1;
        if (left <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }), frames).catch(() => {}));
    const setNoTextStyle = on => atMost(2_000, look((enable, css) => {
      const existing = document.querySelectorAll('style[data-wishplay-notext]');
      if (!enable) {
        for (const el of existing) el.remove();
        return;
      }
      if (existing.length) return;
      const style = document.createElement('style');
      style.dataset.wishplayNotext = '1';
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    }, on, noTextCss).catch(() => {}));
    async function withNoTextMask(hideText, work) {
      if (!hideText) return await work();
      await setNoTextStyle(true);
      try {
        if (!noText) {
          await atMost(1_000, evaluate('window.__WISHPLAY_NOTEXT__?.set?.(true)').catch(() => {}));
          await waitFrames(2, 500);
        } else {
          await waitFrames(1, 300);
        }
        return await work();
      } finally {
        await setNoTextStyle(false);
        if (!noText) {
          await atMost(1_000, evaluate('window.__WISHPLAY_NOTEXT__?.set?.(false)').catch(() => {}));
          await waitFrames(1, 300);
        }
      }
    }
    const formatShotLabel = (label, hideText) => hideText && !label.includes('（无字）') ? `${label}（无字）` : label;
    async function shot(label, { hideText = false, masked = false } = {}) {
      await fpsMeter?.pause();
      try {
        const file = masked
          ? await shoot(page, () => evaluate('true'))
          : await withNoTextMask(hideText, () => shoot(page, () => evaluate('true')));
        if (file) {
          shots.push({ name: `${name}：${masked ? label : formatShotLabel(label, hideText)}`, file });
          if (hideText) noTextShots += 1;
        } else problem ||= stuck;
        return Boolean(file);
      } finally {
        await fpsMeter?.resume();
      }
    }
    async function burstShot(baseLabel, { count = 6, every = 0.1 } = {}, { hideText = false } = {}) {
      const everyMs = Math.round(every * 1_000);
      const start = performance.now();
      const titled = formatShotLabel(baseLabel, hideText);
      await withNoTextMask(hideText, async () => {
        for (let i = 0; i < count; i += 1) {
          if (i > 0) {
            const waitMs = start + i * everyMs - performance.now();
            if (waitMs > 0) {
              const left = clock.left();
              if (left <= 0) {
                problem ||= `第 ${done} 步连拍中断：${clock.over}`;
                return;
              }
              const ticked = await Promise.race([clock.stopped, sleep(Math.min(waitMs, left), true)]);
              if (!ticked) {
                problem ||= `第 ${done} 步连拍中断：${clock.over}`;
                return;
              }
            }
          }
          if (clock.left() <= 0) {
            problem ||= `第 ${done} 步连拍中断：${clock.over}`;
            return;
          }
          const elapsed = Math.round(performance.now() - start);
          if (!await shot(`${titled} ${i + 1}/${count} (+${elapsed}ms)`, { hideText, masked: true })) return;
        }
      });
    }
    async function measureLayout(label) {
      await fpsMeter?.pause();
      try {
        const measured = await atMost(5_000, evaluate(measureLayoutCode).catch(() => null));
        if (measured?.issues?.length) {
          for (const issue of measured.issues) layoutIssues.push(`${label}（${measured.viewport}）：${issue}`);
        }
      } finally {
        await fpsMeter?.resume();
      }
    }
    async function readPerf() {
      return await atMost(5_000, evaluate('window.__WISHPLAY_PERF__?.() ?? null').catch(() => null));
    }

    const play = await createHands(game, screens[screen]);
    for (const step of steps) {
      if (problem) break;
      const left = clock.left();
      const limit = Math.min(left, (step.seconds ?? 10) * 1_000 + 8_000);
      const outcome = limit > 0 ? await Promise.race([clock.stopped, atMost(limit, play(step).then(value => ({ value }), error => ({ failure: firstLine(error) })))]) : null;
      if (!outcome || outcome.failure) {
        problem = `第 ${done + 1} 步没有做到：${outcome?.failure ?? (limit < left ? stuck : clock.over)}`;
        break;
      }
      done += 1;
      const stepHideText = Boolean(noText || step.noText);
      const stepCaptures = Boolean(step.shot || step.burst || step.noText);
      tell(`  做完第 ${done} 步，一共 ${steps.length} 步${step.shot ? `：${step.shot}` : ''}${step.burst ? `（连拍 ${step.burst.count ?? 6} 张）` : ''}${stepCaptures && stepHideText ? '（无字）' : ''}`);
      if (outcome.value !== undefined) returned.push({ step: done, value: outcome.value });
      if (step.layout || (checkLayout && stepCaptures)) await measureLayout(step.shot ?? `第 ${done} 步`);
      if (step.perf) {
        const snap = await readPerf();
        if (snap) perfSnapshots.push({ step: done, label: step.shot ?? `第 ${done} 步`, ...snap });
      }
      if (step.burst) await burstShot(step.shot ?? `第 ${done} 步`, step.burst, { hideText: stepHideText });
      else if (step.shot || step.noText) await shot(step.shot ?? `第 ${done} 步`, { hideText: stepHideText });
    }
    // 只打开看一眼时，额外采 1 秒帧率样本
    if (fpsMeter && !problem && !steps.length && clock.left() > 0) {
      await Promise.race([clock.stopped, sleep(Math.min(1_000, clock.left()), true)]);
    }
    const fps = fpsMeter ? await fpsMeter.finish() : null;
    // 问不到状态，说明页面卡死了，也就截不了图
    const answer = await atMost(5_000, evaluate(stateNow).then(state => ({ state }), () => ({ state: null })));
    const perf = wantPerf && answer ? await readPerf() : null;
    if (!answer) problem ||= stuck;
    else {
      const lastCaptured = Boolean(steps.at(-1)?.shot || steps.at(-1)?.burst || steps.at(-1)?.noText);
      if (checkLayout && (!steps.length || !lastCaptured)) await measureLayout('最后的画面');
      if (problem || !lastCaptured) await shot(problem ? '停下时的画面' : '最后的画面', { hideText: Boolean(noText) });
    }
    const canvasTextHidden = wantNoText && answer
      ? Number(await atMost(2_000, evaluate('window.__WISHPLAY_NOTEXT__?.count?.() ?? 0').catch(() => 0))) || 0
      : 0;
    const noTextInfo = noTextShots > 0 ? { mode: noText ? 'run' : 'step', shots: noTextShots, canvasTextHidden } : null;
    return { opened: Boolean(stage), done, problem, printed, earlier, returned, state: answer?.state ?? null, shots, layoutIssues, fps, perf, perfSnapshots, noTextInfo };
  }, { safari });
  let played = await playOnce();
  let { stalled } = played;
  // 一打开就没有反应，或者一直截不下画面，可能是浏览器自己卡住了；这个程序停住过，没做到的也不能怪游戏。换个新的浏览器再玩一遍
  const isDead = !played.opened && (played.unclear || !played.shots.length);
  const isCutShort = played.problem && stalled > longStall;
  if ((isDead || isCutShort) && clock.left() > 0) {
    tell('  换个新的浏览器，从头再玩一遍');
    played = await playOnce();
    stalled = Math.max(stalled, played.stalled);
  }
  const { done, problem, printed, earlier, returned, state, shots, external, layoutIssues = [], fps = null, perf = null, perfSnapshots = [], noTextInfo = null } = played;
  const problems = [...tidy(problem ? [problem] : []), ...playProblems(files, played)];
  const lines = [...earlier ? [`前面还有 ${earlier} 行，没有列出来`] : [], ...tidy(printed, 300, mostLines)];
  return {
    name,
    screen,
    ...(safari && { safari }),
    steps: steps.length,
    done,
    ok: !problems.length,
    problems,
    ...problem && stalled > longStall && { stalled: Math.round(stalled) },
    layout: tidy(layoutIssues, 300, mostLines),
    ...(fps && { fps }),
    ...(perf && { perf }),
    ...(perfSnapshots.length && { perfSnapshots }),
    ...(noTextInfo && { noText: noTextInfo }),
    external,
    returned,
    console: lines,
    state,
    shots
  };
}

// 步骤写在文件里。没有另外指定，就是游戏目录里的 tests/playtest.json；也没有这个文件，就在电脑和手机上各打开看一眼
function readPlan(files, planFile = defaultPlan) {
  const file = planFile === defaultPlan ? files.get(planFile) : path.resolve(planFile);
  if (!file) return ['computer', 'phone'].map(screen => ({ name: '打开看看', screen, steps: [] }));
  let plan;
  try {
    if (fs.statSync(file).size > 100_000) throw Error('不能超过 100 KB');
    plan = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw Error(`${planFile} 读不出来：${error.message}`);
  }
  const problems = playtestProblems(plan);
  if (problems.length) throw Error([`${planFile} 有写错的地方：`, ...problems].join('\n- '));
  return plan.runs;
}

// 写了 steps 就照着玩，没写就照步骤文件 planFile 玩，默认是游戏目录里的 tests/playtest.json。
// 截图存到 out，不写就放进新的临时目录。seconds 是一共最多玩多久，signal 用来中途停下。
// safari 是改用 Safari 的内核玩，只在 Mac 上能用，要另外装。长的要玩好几分钟，tell 会一路收到玩到哪里了
export async function playtest(directory, { screen, steps, planFile, out, seconds = 600, checkLayout = false, checkFps = false, collectPerf = false, contactSheet = false, noText = false, safari = false, signal, tell = () => {} } = {}) {
  const { dir, ...game } = findGame(directory);
  const runs = steps ? [{ name: '试玩', screen, steps }] : readPlan(game.files, planFile);
  const shotsDir = out ? path.resolve(out) : fs.mkdtempSync(path.join(os.tmpdir(), 'wishplay-playtest-'));
  fs.mkdirSync(shotsDir, { recursive: true });

  const end = performance.now() + seconds * 1_000;
  const clock = {
    left: () => signal?.aborted ? 0 : end - performance.now(),
    stopped: new Promise(stop => signal?.addEventListener('abort', () => stop(null))),
    over: `一次最多玩 ${seconds} 秒，时间用完了`
  };
  let count = 0;
  // 图的大小和屏幕一样，图上的位置可以直接用来点。没有显卡的电脑画一帧 3D 可能要好几秒，所以 5 秒没截到时，页面还有反应就接着等
  async function shoot(page, answers) {
    const taking = page.screenshot({ type: 'jpeg', quality: 80, scale: 'css', timeout: 30_000 }).catch(() => null);
    if (!await atMost(5_000, taking) && !await atMost(5_000, answers().catch(() => false))) return null;
    const picture = await taking;
    if (!picture) return null;
    count += 1;
    const file = path.join(shotsDir, `${String(count).padStart(2, '0')}.jpg`);
    fs.writeFileSync(file, picture);
    return file;
  }

  const results = [];
  for (const [i, run] of runs.entries()) {
    tell(`正在玩第 ${i + 1} 段，一共 ${runs.length} 段：${run.name}（${screens[run.screen ?? 'computer'].label}）`);
    results.push(clock.left() > 0 ? await playRun(game, run, clock, shoot, { checkLayout, checkFps, collectPerf, noText: Boolean(noText), safari: Boolean(safari), tell })
      : { name: run.name, screen: run.screen ?? 'computer', steps: run.steps.length, done: 0, ok: false, problems: [`没有玩到：${clock.over}`], layout: [], external: [], returned: [], console: [], state: null, shots: [] });
  }
  const allShots = results.flatMap(({ shots }) => shots);
  const hasBurst = runs.some(({ steps }) => steps.some(({ burst }) => Boolean(burst)));
  let sheet = null;
  if ((contactSheet || hasBurst) && allShots.length >= 2) {
    sheet = await atMost(20_000, makeContactSheet(allShots, path.join(shotsDir, 'sheet.jpg')).catch(() => null));
  }
  return { dir, ok: results.every(({ ok }) => ok), shotsDir, ...(sheet && { sheet }), runs: results };
}

// 很长的列表只写开头几个，后面的状态才看得到
const shorten = (key, value) => Array.isArray(value) && value.length > 5 ? [...value.slice(0, 3), `还有 ${value.length - 3} 个`] : value;

function formatPerf(perf) {
  const parts = [`平均 ${perf.avgFps} FPS（采样 ${perf.frames} 帧，P95 ${perf.p95FrameMs} ms，最长 ${perf.maxFrameMs} ms，卡顿帧 ${perf.longFrames}）`];
  if (perf.webgl) parts.push(`WebGL 当前/峰值 ${perf.drawCalls}/${perf.peakDrawCalls} DrawCall，${perf.triangles}/${perf.peakTriangles} 三角面`);
  if (perf.jsHeapMB !== undefined) parts.push(`JS 堆 ${perf.jsHeapMB} MB`);
  return parts.join('；');
}

export function describePlaytest({ ok, shotsDir, sheet, runs }) {
  const shots = runs.flatMap(({ shots }) => shots);
  return [
    ...runs.flatMap(({ name, screen, safari, steps, done, ok, problems, stalled, layout = [], fps, perf, perfSnapshots = [], noText, external, returned, console, state }) => [
      `${ok ? '✓' : '✗'} ${name}（${screens[screen].label}${safari ? '，Safari 内核' : ''}）：${!steps ? '没有写步骤，只打开看了一眼' : done === steps ? `${steps} 步都做完了` : `做完 ${done} 步，一共 ${steps} 步`}`,
      ...problems.map(problem => `    ${problem}`),
      ...stalled ? [`    这台电脑中途停住了 ${stalled} 秒，可能不是游戏的问题`] : [],
      ...layout.map(issue => `    布局提醒 ${issue}`),
      ...fps ? [`    帧率：${fps.fps} FPS（共 ${fps.frames} 帧，中位 ${fps.p50Ms} ms，P95 ${fps.p95Ms} ms，最长 ${fps.maxMs} ms，卡顿帧(>50ms) ${fps.slowFrames}）`] : [],
      ...perf ? [`    性能 ${formatPerf(perf)}`] : [],
      ...perfSnapshots.map(s => `    性能采样[${s.label}] ${formatPerf(s)}`),
      ...noText ? [`    无字截图：共 ${noText.shots} 张（${noText.mode === 'run' ? '整段隐去 DOM 文字并拦截 Canvas 文本绘制' : '按步临时隐去 DOM 文字与实时重绘 Canvas 文字'}${noText.canvasTextHidden ? `，共拦截 ${noText.canvasTextHidden} 次 Canvas 文本绘制` : ''}；位图字与图片内嵌文字不受影响）`] : [],
      ...external.map(host => `    想访问 ${host}，试玩时不联网，已经拦下`),
      ...tidy(returned.map(({ step, value }) => `第 ${step} 步带回来的值：${JSON.stringify(value)}`), 2_000, mostLines).map(line => `    ${line}`),
      ...console.map(line => `    控制台 ${line}`),
      ...state === null ? [] : [`    最后的状态：${tidy([JSON.stringify(state, shorten)], 2_000)}`]
    ]),
    ...shots.length ? [`截图在 ${shotsDir}`, ...shots.map(({ name, file }) => `    ${path.basename(file)} ${name}`)] : [],
    ...sheet ? [`拼图在 ${sheet}`] : [],
    ok ? '玩完了，没有发现问题。' : '有问题，看上面标出来的地方。'
  ].map(line => line.replace(/\p{C}+/gu, ' ')).join('\n'); // 名字也可能是陌生人写的
}
