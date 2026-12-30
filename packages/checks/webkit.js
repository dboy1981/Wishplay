// Safari 的内核（WebKit）：打开它，断它的网，在里面看页面、用手指。只给自动试玩用，发布前检查仍用 Chrome。
// 它没有 Chrome 的调试接口，断网的参数也不管用，这里各补一套。改了断网的办法，要重跑 test/webkit.test.js 里的诱饵测试
import fs from 'node:fs';
import pkg from '../../package.json' with { type: 'json' };
import { NotChecked } from './play.js';

// http 照旧经过代理，在那里记下来再拦住。WebSocket 会绕过代理直接连出去，所以不许页面、内嵌页面和后台线程用
export const webkitHeaders = {
  'content-security-policy': 'connect-src http: https: blob: data:',
  'x-dns-prefetch-control': 'off'
};

// 在游戏之前运行，每个内嵌页面里也会先运行
function prepare() {
  // WebRTC 走 UDP，不经过代理，也没有别的开关。后台线程里本来就没有它
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) delete window[name];
  // 派发出来的手指浏览器不认识，游戏要锁定它就会报错。真手指按下以后本来就一直归按下的那个元素
  for (const name of ['setPointerCapture', 'releasePointerCapture']) {
    const original = Element.prototype[name];
    Element.prototype[name] = function (id) {
      if (id < 9_000) original.call(this, id);
    };
  }
}

export async function launchWebkit() {
  // 在 Linux 和 Windows 上，它的网页进程没有沙箱，不能拿来运行陌生的代码
  if (process.platform !== 'darwin') throw new NotChecked('Safari 内核的试玩只能在 Mac 上用，别的系统上它没有沙箱');
  const { webkit } = await import('playwright-core');
  if (!fs.existsSync(webkit.executablePath())) {
    throw new NotChecked(`还没有装 Safari 内核。运行 npx playwright-core@${pkg.dependencies['playwright-core']} install webkit，下载约 80 MB，装好再试`);
  }
  return webkit.launch({ timeout: 30_000 });
}

// 在页面里运行一段代码，和在控制台里一样：能写 await，带回最后一行的值。
// 最后一行从哪里开始，从后往前一处一处试，第一处前后都说得通的就是
async function runInPage(code) {
  const AsyncFunction = (async () => {}).constructor;
  code = code.trim().replace(/;$/, '');
  let work;
  try {
    work = new AsyncFunction(`return (${code}\n)`);
  } catch {
    for (let at = code.length - 1; at >= 0 && !work; at -= 1) {
      if (!';\n}'.includes(code[at])) continue;
      const last = code.slice(at + 1);
      const start = last.replace(/\/\/.*|\/\*[^]*?\*\//g, '').trim();
      // 换行以后接着写的，还是同一句
      if (!start || (code[at] === '\n' && /^[-+*/%.,?:=<>&|^([`]/.test(start))) continue;
      try {
        work = new AsyncFunction(`${code.slice(0, at + 1)}\nreturn (${last}\n)`);
      } catch {}
    }
    work ??= new AsyncFunction(code); // 最后一行没有值，例如一个循环
  }
  const value = await work();
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return `${value}`; // 引擎的对象互相指来指去，只说是哪一种
  }
}

// 在页面里派发手指的事件。points 是现在按在屏幕上的全部手指，changed 是这次有变化的几根
function touchInPage({ type, points, changed }) {
  const held = window[Symbol.for('wishplay.fingers')] ??= new Map();
  const [pointerType, touchType] = { start: ['pointerdown', 'touchstart'], move: ['pointermove', 'touchmove'], end: ['pointerup', 'touchend'] }[type];
  if (type === 'start') {
    for (const { id, x, y } of changed) {
      const target = document.elementFromPoint(x, y) ?? document.documentElement;
      held.set(id, { target, x, y, isPrimary: !held.size, moved: false, cancelled: false });
    }
  }
  // 这个内核不能 new Touch()，只有老写法能用
  const touchOf = ({ id, x, y }) => document.createTouch(window, held.get(id).target, id, x + scrollX, y + scrollY, x, y);
  const listOf = touches => document.createTouchList(...touches);
  const touches = points.filter(({ id }) => held.has(id)).map(touchOf); // 页面刷新过，之前按下的就不算了
  for (const point of changed) {
    const { id, x, y } = point;
    const finger = held.get(id);
    if (!finger) continue;
    finger.moved ||= Math.hypot(x - finger.x, y - finger.y) > 10;
    const place = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y };
    const pointer = { ...place, pointerId: 9_000 + id, pointerType: 'touch', isPrimary: finger.isPrimary, width: 20, height: 20, pressure: type === 'end' ? 0 : 0.5, button: type === 'move' ? -1 : 0, buttons: type === 'end' ? 0 : 1 };
    const { target } = finger;
    if (type === 'start') {
      target.dispatchEvent(new PointerEvent('pointerover', { ...pointer, button: -1, buttons: 0 }));
      target.dispatchEvent(new PointerEvent('pointerenter', { ...pointer, button: -1, buttons: 0, bubbles: false }));
    }
    target.dispatchEvent(new PointerEvent(pointerType, pointer));
    const isAllowed = target.dispatchEvent(new TouchEvent(touchType, {
      bubbles: true, cancelable: true, composed: true, view: window,
      touches: listOf(touches), targetTouches: listOf(touches.filter(touch => touch.target === target)), changedTouches: listOf([touchOf(point)])
    }));
    if (type !== 'move') finger.cancelled ||= !isAllowed;
    if (type === 'end') {
      target.dispatchEvent(new PointerEvent('pointerout', { ...pointer, button: -1 }));
      target.dispatchEvent(new PointerEvent('pointerleave', { ...pointer, button: -1, bubbles: false }));
      held.delete(id);
      // 没有挪开、游戏也没有拦住，才算点了一下。灰着的按钮不会收到
      if (!finger.moved && !finger.cancelled && !target.closest(':disabled')) {
        target.closest('button, a, input, select, textarea, [tabindex]')?.focus({ preventScroll: true });
        target.dispatchEvent(new MouseEvent('click', { ...place, detail: 1 }));
      }
    }
  }
}

// 要在打开游戏之前调用。refused 会收到页面自己拦下的网站
export async function inspectWebkit(context, page, refused) {
  await context.addInitScript(prepare);
  page.on('console', message => {
    const [, address] = message.text().match(/^Refused to connect to (\S+) because/) ?? [];
    const host = address && URL.parse(address)?.host;
    if (host) refused(host);
  });
  let points = [];
  return {
    // 没有单独的环境，都在游戏自己的环境里算。游戏把浏览器自带的 Map 之类盖掉时会失灵
    evaluate: expression => page.evaluate(expression),
    look: (script, ...args) => page.evaluate(`(${script})(...${JSON.stringify(args)})`),
    run: code => page.evaluate(runInPage, code),
    // 写法和 Chrome 的 Input.dispatchTouchEvent 一样：松开时写要松开的那几根，不写就全部松开
    async touch(type, now) {
      const changed = type === 'touchEnd' && !now.length ? points : now;
      points = points.filter(({ id }) => !changed.some(point => point.id === id));
      if (type !== 'touchEnd') points.push(...changed);
      await page.evaluate(touchInPage, { type: { touchStart: 'start', touchMove: 'move', touchEnd: 'end' }[type], points, changed });
    }
  };
}
