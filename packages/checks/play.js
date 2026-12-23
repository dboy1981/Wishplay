// 在断网的浏览器里打开游戏，玩几秒，记下画面、报错和请求。
// 游戏是陌生人的代码：浏览器开着沙箱，用一次性的空白环境。所有请求都要经过这里的本机代理，只放行游戏自己的文件。
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { pipeline } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { getMimeType } from 'hono/utils/mime';

export class BrowserUnavailable extends Error {}

const frameLimit = 10_000; // 出画面的时限，毫秒

// 既是游戏的网站，也是浏览器的代理。游戏放在两层随机目录下面，用绝对路径或跑到目录外面的地址都会露馅。
async function serveGame(files) {
  const root = `/${randomBytes(8).toString('hex')}/`;
  const home = `${root}game/`;
  const missing = new Set();
  const outside = new Set();
  const external = new Set();
  let origin;

  const server = http.createServer((request, response) => {
    const refuse = status => response.writeHead(status).end();
    const url = URL.parse(request.url, origin);
    if (!url) return refuse(400);
    if (url.origin !== origin) {
      external.add(url.host);
      return refuse(403);
    }
    let name;
    try {
      name = decodeURIComponent(url.pathname);
    } catch {
      name = url.pathname;
    }
    if (!name.startsWith(home)) {
      // 浏览器会自己来要网站图标，不算游戏的请求
      if (name !== '/favicon.ico') outside.add(name.startsWith(root) ? `../${name.slice(root.length)}` : name);
      return refuse(404);
    }
    name = name.slice(home.length).replace(/(^|\/)$/, '$1index.html');
    const file = files.get(name.normalize('NFC'));
    if (!file) {
      missing.add(name);
      return refuse(404);
    }
    response.writeHead(200, { 'content-type': getMimeType(name) ?? 'application/octet-stream' });
    pipeline(fs.createReadStream(file), response, () => {}); // 任何一边中断，两边都会关掉
  });
  // https 和 WebSocket 会先请代理接通对方，一律拒绝
  server.on('connect', (request, socket) => {
    external.add(request.url.replace(/:(443|80)$/, ''));
    socket.on('error', () => {}).end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    home: origin + home,
    seen: () => ({ missing: [...missing], outside: [...outside], external: [...external] }),
    close() {
      server.close();
      server.closeAllConnections();
    }
  };
}

// 陌生代码可能让页面卡死，所以每一步都有时限，到时间返回 null
const atMost = (ms, work) => Promise.race([work, sleep(ms, null, { ref: false })]);

// page 用来打开游戏，只能通过代理联网。judge 是另一个空白页面，用来看截图
async function openPages(browser, proxy) {
  const judge = await browser.newPage();
  const context = await browser.newContext({ proxy: { server: proxy }, acceptDownloads: false });
  return { browser, judge, context, page: await context.newPage() };
}

async function openBrowser(proxy) {
  const { chromium } = await import('playwright-core');
  const { WISHPLAY_BROWSER: custom } = process.env;
  const targets = custom ? [{ executablePath: custom }] : [{ channel: 'chrome' }, { channel: 'msedge' }];
  let failure;
  // 试两轮：同时打开很多个时，macOS 上的 Chrome 偶尔启动后没有反应，换一个新的就好
  for (const target of [...targets, ...targets]) {
    let browser;
    try {
      browser = await chromium.launch({
        ...target,
        chromiumSandbox: true,
        timeout: 30_000, // 刚开机的电脑第一次打开浏览器，可能要十几秒
        args: [
          '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', // 浏览器自己也不联网
          '--webrtc-ip-handling-policy=disable_non_proxied_udp', // WebRTC 会绕过代理，单独关掉
          '--autofill-server-url=about:blank', // 页面有输入框时，浏览器会自己去问自动填充服务，别算到游戏头上
          '--autoplay-policy=no-user-gesture-required' // 否则没点画面就放声音会报错，那不是游戏的问题
        ]
      });
      const opened = await atMost(15_000, openPages(browser, proxy));
      if (opened) return opened;
      throw Error('浏览器启动后没有反应');
    } catch (error) {
      failure ??= error;
      browser?.close().catch(() => {}); // 不用等，关不掉的 30 秒后会被强制结束
    }
  }
  throw new BrowserUnavailable(`打不开浏览器，请确认装了 Chrome 或 Edge，再试一次（${failure.message.split('\n')[0]}）`);
}

// 在游戏页面里运行：找出游戏画面的位置，取最大的画布，太小的只是装饰，不算。没有画布的游戏取整个窗口，
// 但要等页面加载完 2 秒，免得把画布出现之前的标题、链接当成游戏画面。还不能判断时返回 null。
function findStage() {
  const { innerWidth, innerHeight } = window;
  const [canvas] = [...document.querySelectorAll('canvas')].map(canvas => {
    const { left, top, right, bottom } = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.ceil(left + canvas.clientLeft));
    const y = Math.max(0, Math.ceil(top + canvas.clientTop));
    return {
      x, y,
      width: Math.min(innerWidth, Math.floor(right - canvas.clientLeft)) - x,
      height: Math.min(innerHeight, Math.floor(bottom - canvas.clientTop)) - y
    };
  }).filter(({ width, height }) => width >= 160 && height >= 120)
    .sort((a, b) => b.width * b.height - a.width * a.height);
  if (canvas) return canvas;
  const { loadEventEnd } = performance.getEntriesByType('navigation')[0];
  return loadEventEnd && performance.now() - loadEventEnd > 2_000 ? { x: 0, y: 0, width: innerWidth, height: innerHeight } : null;
}

// 在另一个空白页面里运行：截图是不是只有一种颜色
async function isBlank(png) {
  const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
  const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
  pen.drawImage(bitmap, 0, 0);
  const pixels = new Uint32Array(pen.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer);
  return pixels.every(pixel => pixel === pixels[0]);
}

// 出画面以后返回画面的位置
async function waitForPicture(page, judge) {
  const started = performance.now();
  while (performance.now() - started < frameLimit) {
    try {
      const stage = await page.evaluate(findStage);
      const png = stage && await page.screenshot({ clip: stage, timeout: 5_000 });
      if (png && !await judge.evaluate(isBlank, png.toString('base64'))) return stage;
    } catch {
      // 页面正在跳转或暂时没有响应，下一轮再看
    }
    await sleep(200);
  }
  return null;
}

async function tryControls(page, { x, y, width, height }) {
  const center = [x + width / 2, y + height / 2];
  // 点到链接会离开游戏，那种情况只按键
  const onLink = await page.evaluate(point => Boolean(document.elementFromPoint(...point)?.closest('a[href]')), center);
  if (!onLink) await page.mouse.click(...center);
  for (const key of ['Enter', 'Space', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    await page.keyboard.press(key, { delay: 80 });
    await sleep(150);
  }
  await sleep(1_000);
}

async function tryGame({ judge, context, page }, address) {
  const errors = new Set();
  context.on('weberror', error => errors.add(String(error.error()?.message ?? error.error())));
  page.on('crash', () => errors.add('页面崩溃了'));

  await page.goto(address, { waitUntil: 'commit', timeout: frameLimit }).catch(() => {});
  const stage = await atMost(frameLimit, waitForPicture(page, judge));
  if (stage) {
    const finished = await atMost(15_000, tryControls(page, stage).then(() => true, () => true));
    if (!finished) errors.add('页面卡住了，点击和按键都没有反应');
  }
  return { picture: Boolean(stage), errors: [...errors] };
}

export async function playGame(files, entry) {
  const site = await serveGame(files);
  try {
    const { browser, ...pages } = await openBrowser(site.origin);
    try {
      return { ...await tryGame(pages, site.home + entry.split('/').map(encodeURIComponent).join('/')), ...site.seen() };
    } finally {
      await browser.close();
    }
  } finally {
    site.close();
  }
}
