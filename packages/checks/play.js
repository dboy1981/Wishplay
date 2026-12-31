// 在断网的浏览器里打开游戏，玩几秒，记下画面、报错和请求。
// 游戏是陌生人的代码：浏览器开着沙箱，用一次性的空白环境。所有请求都要经过这里的本机代理，只放行游戏自己的文件。
import { randomBytes } from 'node:crypto';
import { subscribe } from 'node:diagnostics_channel';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { pipeline } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { getMimeType } from 'hono/utils/mime';
import { inspectPage } from './inspect.js';
import { inspectWebkit, launchWebkit, webkitHeaders } from './webkit.js';

// 没能检查，既不是通过，也不是游戏有问题
export class NotChecked extends Error {}

const frameLimit = 10_000; // 出画面的时限，毫秒
const softFrameLimit = 240_000; // 没有显卡时，3D 游戏最多等这么久。复杂的场景编译着色器就要一两分钟，页面一直没有反应

// 既是游戏的网站，也是浏览器的代理。游戏放在两层随机目录下面，用绝对路径或跑到目录外面的地址都会露馅。
// headers 是每个文件都带上的响应头
async function serveGame(files, headers = {}) {
  const root = `/${randomBytes(8).toString('hex')}/`;
  const home = `${root}game/`;
  const used = new Set();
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
    used.add(name.normalize('NFC'));
    response.writeHead(200, { 'content-type': getMimeType(name) ?? 'application/octet-stream', ...headers });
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
    refused: host => external.add(host),
    seen: () => Object.fromEntries(Object.entries({ used, missing, outside, external }).map(([key, set]) => [key, [...set].sort()])),
    close() {
      server.close();
      server.closeAllConnections();
    }
  };
}

// 陌生代码可能让页面卡死，所以每一步都有时限，到时间返回 null
export const atMost = (ms, work) => Promise.race([work, sleep(ms, null, { ref: false })]);

// 电脑忙不过来的时候，这个程序会停住一阵子，游戏却可能照常在走。醒来时该按的还没按，时限已经到了，那不是游戏的问题。
// longest() 是到现在为止最久的一次停了几秒
function watchStalls() {
  let last = performance.now();
  let most = 0;
  const check = () => {
    const now = performance.now();
    most = Math.max(most, now - last);
    last = now;
  };
  const timer = setInterval(check, 200);
  return {
    longest() {
      check();
      return most / 1_000;
    },
    stop: () => clearInterval(timer)
  };
}
export const longStall = 2; // 停住这么多秒，就可能误了事

// page 用来打开游戏，只能通过代理联网。judge 是另一个空白页面，用来看截图
async function openPages(browser, { origin, refused }, screen, safari) {
  const judge = await browser.newPage();
  const context = await browser.newContext({ ...screen, proxy: { server: origin }, acceptDownloads: false });
  const page = await context.newPage();
  return { browser, judge, context, page, ...await (safari ? inspectWebkit(context, page, refused) : inspectPage(context, page)) };
}

export const offline = '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'; // 浏览器自己也不联网

// 浏览器退出以后，它留下的子进程可能还占着输出管道，Playwright 会一直等下去，命令也就结束不了。过 2 秒还占着，就不管它们了
subscribe('child_process', ({ process: child }) => child.once('exit', () => {
  if (child.spawnargs.includes(offline)) setTimeout(() => child.stdio.forEach(pipe => pipe?.destroy()), 2_000).unref();
}));

// 打开电脑上已装的 Chrome 或 Edge。open 用它打开需要的页面，结果原样返回。more 是另外要加的启动参数
export async function openBrowser(open, more = []) {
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
          offline,
          '--webrtc-ip-handling-policy=disable_non_proxied_udp', // WebRTC 会绕过代理，单独关掉
          '--autofill-server-url=about:blank', // 页面有输入框时，浏览器会自己去问自动填充服务，别算到游戏头上
          '--autoplay-policy=no-user-gesture-required', // 否则没点画面就放声音会报错，那不是游戏的问题
          ...more
        ]
      });
      const opened = await atMost(15_000, open(browser));
      if (opened) return opened;
      throw Error('浏览器启动后没有反应');
    } catch (error) {
      failure ??= error;
      browser?.close().catch(() => {}); // 不用等，关不掉的 30 秒后会被强制结束
    }
  }
  throw new NotChecked(`打不开浏览器，请确认装了 Chrome 或 Edge，再试一次（${failure.message.split('\n')[0]}）`);
}

// 没有显卡时，浏览器自己会用处理器画 WebGL，WebGPU 却默认关着，游戏只会显示一句“不支持”。
// 只在需要软件 WebGPU 时才加这些参数，平时不改浏览器默认渲染器（Windows 用系统自带的软件 D3D11 比 SwiftShader 稳且快）。
// Linux 无头 Chrome 下 Dawn WebGPU 需要经 Vulkan SwiftShader 共享给合成器，否则画面会一直空白。
const softGraphics = process.platform === 'linux'
  ? ['--ignore-gpu-blocklist', '--enable-features=Vulkan', '--use-gl=angle', '--use-angle=vulkan', '--use-vulkan=swiftshader', '--disable-vulkan-surface', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-webgpu', '--enable-unsafe-swiftshader']
  : ['--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-webgpu', '--enable-unsafe-swiftshader'];

// 在空白页面里运行：是不是在用处理器画图
function drawsInSoftware() {
  const pen = document.createElement('canvas').getContext('webgl');
  const info = pen?.getExtension('WEBGL_debug_renderer_info');
  return !pen || Boolean(info) && /swiftshader|llvmpipe|softpipe|basic render/i.test(pen.getParameter(info.UNMASKED_RENDERER_WEBGL));
}

// 云端的机器没有显卡。查一次就记住，不再反复关掉重开浏览器。noGpu 写明了就不查，测试时用
let isSoft = null;
async function openForCheck(open, noGpu, webgpu = false) {
  const opened = await openBrowser(open, webgpu || noGpu === true ? softGraphics : []);
  let soft = noGpu ?? isSoft;
  if (soft === null) {
    soft = await atMost(5_000, opened.judge.evaluate(drawsInSoftware).catch(() => null)) ?? false;
    isSoft = soft;
  }
  return { ...opened, soft };
}

// 在游戏页面里运行：找出游戏画面的位置，取最大的画布，太小的只是装饰，不算。没有画布的游戏取整个窗口，
// 但要等页面加载完 2 秒，免得把画布出现之前的标题、链接当成游戏画面。还不能判断时返回 null。
function findStage() {
  // 第一帧还没画出来就截图，Chrome 可能会卡住。一直没画的，过 1 秒也去看看
  if (!performance.getEntriesByType('paint').length && performance.now() < 1_000) return null;
  const { innerWidth, innerHeight } = window;
  const [canvas] = [...document.querySelectorAll('canvas')].map((canvas, index) => {
    const { left, top, right, bottom } = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.ceil(left + canvas.clientLeft));
    const y = Math.max(0, Math.ceil(top + canvas.clientTop));
    return {
      canvas: index, x, y,
      width: Math.min(innerWidth, Math.floor(right - canvas.clientLeft)) - x,
      height: Math.min(innerHeight, Math.floor(bottom - canvas.clientTop)) - y
    };
  }).filter(({ width, height }) => width >= 160 && height >= 120)
    .sort((a, b) => b.width * b.height - a.width * a.height);
  if (canvas) return canvas;
  const { loadEventEnd } = performance.getEntriesByType('navigation')[0];
  return loadEventEnd && performance.now() - loadEventEnd > 2_000 ? { canvas: -1, x: 0, y: 0, width: innerWidth, height: innerHeight } : null;
}

// 在另一个空白页面里运行：截图是不是只有一种颜色
async function isBlank(png) {
  const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
  const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
  pen.drawImage(bitmap, 0, 0);
  const pixels = new Uint32Array(pen.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer);
  return pixels.every(pixel => pixel === pixels[0]);
}

// 出画面以后返回画面的位置。seen.last 是最近一次看清的时间，截图卡住、页面没有回答都不算看清
async function waitForPicture({ page, judge, look }, seen, limit, shotLimit = 5_000) {
  const started = performance.now();
  while (performance.now() - started < limit) {
    try {
      const stage = await look(findStage);
      const png = stage && await page.screenshot({ clip: stage, timeout: shotLimit });
      if (png && !await judge.evaluate(isBlank, png.toString('base64'))) return stage;
      seen.last = performance.now();
    } catch {
      // 页面正在跳转或暂时没有响应，下一轮再看
    }
    await sleep(200);
  }
  return null;
}

async function tryControls({ page, look }, { x, y, width, height }, stepLimit) {
  const center = [x + width / 2, y + height / 2];
  // 点到链接会离开游戏，那种情况只按键
  // 软件渲染时每个按键都可能要等几帧。每步独立限时，上一项没有响应就不再发送下一项。
  const onLink = await atMost(stepLimit, look((x, y) => Boolean(document.elementFromPoint(x, y)?.closest('a[href]')), ...center));
  if (onLink === null) return '定位点击位置';
  const responded = action => atMost(stepLimit, action.then(() => true));
  if (!onLink && !await responded(page.mouse.click(...center))) return '点击画面';
  for (const key of ['Enter', 'Space', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    if (!await responded(page.keyboard.press(key, { delay: 80 }))) return `按 ${key}`;
    await sleep(150);
  }
  await sleep(1_000);
  return null;
}

async function readTraits({ look, measure }, stage, waited) {
  // 开始玩以后可能换一块更大的画布。如果画布藏起来了，还按原来那块算
  const { canvas } = await look(findStage) ?? stage;
  const traits = await measure(canvas < 0 ? stage.canvas : canvas);
  // 没有画布的游戏要等一会儿才判断，出画面的时间改用浏览器自己记的
  const painted = stage.canvas < 0 && await look(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime);
  return { ...traits, firstFrameMs: Math.min(Math.round(painted || waited), frameLimit) };
}

// 封面：隔几秒截一张，留内容最丰富的，也就是压缩后最大的。按方向键可能让页面滚下去了，先滚回顶部
async function takeCover({ page, look }, slow) {
  let best = null;
  for (const wait of slow ? [0] : [0, 3_000, 3_000]) {
    await sleep(wait);
    await look(() => scrollTo({ top: 0, behavior: 'instant' }));
    const shot = await page.screenshot({ type: 'webp', quality: 80, timeout: slow ? 90_000 : 5_000 }).catch(() => null);
    if (shot && shot.length > (best?.length ?? 0)) best = shot;
  }
  return best;
}

// 报错出在游戏的哪个文件第几行。home 是游戏所在的网址，出错的地方不在游戏文件里就是空的
function whereIn(stack, home) {
  const [, file, line] = stack?.split(home)[1]?.match(/^([^\s?#)]+?)(?:[?#][^\s)]*?)?:(\d+):\d+/) ?? [];
  if (!file) return '';
  try {
    return `（${decodeURIComponent(file)} 第 ${line} 行）`;
  } catch {
    return `（${file} 第 ${line} 行）`;
  }
}

// 用 Safari 内核打开。它偶尔也会启动后没有反应，换个新的再试一次
async function openSafari(open) {
  for (let left = 1; ; left -= 1) {
    const browser = await launchWebkit();
    const opened = await atMost(15_000, open(browser)).catch(() => null);
    if (opened) return opened;
    browser.close().catch(() => {});
    if (!left) throw new NotChecked('Safari 内核启动后没有反应，再试一次');
  }
}

// 准备好断网的浏览器，交给 play 去玩，玩完全部关掉。play 里先用 open 打开游戏，拿到画面的位置和等了多久，10 秒没出画面时位置是 null。
// 除了 play 的结果，还带回报错、请求、这个程序最久停住了几秒，和到了时限是不是还没看清有没有画面（unclear）。screen 是 Playwright 的屏幕设置。
// safari 为 true 时改用 Safari 的内核，play 里只有 evaluate、look、run 和 touch 能用。
// patient 为 true 时，没有显卡的电脑上，3D 游戏 10 秒没出画面还会接着等，最多 4 分钟
export async function withGame(files, entry, screen, play, { safari = false, patient = false, noGpu, webgpu = false } = {}) {
  const site = await serveGame(files, safari ? webkitHeaders : {});
  const stalls = watchStalls();
  try {
    const openAll = browser => openPages(browser, site, screen, safari);
    const { browser, soft, ...pages } = await (safari ? openSafari(openAll) : patient ? openForCheck(openAll, noGpu, webgpu) : openBrowser(openAll));
    try {
      const { context, page } = pages;
      const errors = new Set();
      let unclear = false;
      context.on('weberror', event => {
        const error = event.error();
        errors.add(`${error?.message ?? error}${whereIn(error?.stack, site.home)}`);
      });
      page.on('crash', () => errors.add('页面崩溃了'));
      async function open() {
        const started = performance.now();
        await page.goto(site.home + entry.split('/').map(encodeURIComponent).join('/'), { waitUntil: 'commit', timeout: frameLimit }).catch(() => {});
        const seen = { last: started };
        let stage = await atMost(frameLimit, waitForPicture(pages, seen, frameLimit));
        if (!stage && soft && pages.uses3d()) {
          const left = softFrameLimit - (performance.now() - started);
          stage = await atMost(left, waitForPicture(pages, seen, left, 30_000));
        }
        unclear = !stage && performance.now() - seen.last > 2_000;
        return { stage, waited: performance.now() - started };
      }
      const played = await play({ ...pages, open, errors });
      return { ...played, soft: Boolean(soft), missedWebGpu: Boolean(pages.missedWebGpu?.()), unclear, errors: [...errors], stalled: stalls.longest(), ...site.seen() };
    } finally {
      await browser.close();
    }
  } finally {
    stalls.stop();
    site.close();
  }
}

async function tryGame(game, { cover: wantCover, slowGraphics }) {
  const { stage, waited } = await game.open();
  const lateFrameMs = stage && waited > frameLimit ? Math.round(waited) : null; // 没有显卡，过了 10 秒才出画面
  // 有画面之后仍可能在编译着色器。只有已经看见首帧才给软件渲染更多时间。
  const slow = stage && (slowGraphics || lateFrameMs !== null);
  const read = () => atMost(slow ? 90_000 : 15_000, game.read().catch(() => null));
  // 打开时和玩过以后各读一次页面上的字，没读到就是 null
  const texts = [await read()];
  let traits = null;
  let cover = null;
  if (stage) {
    const stop = await tryControls(game, stage, slow ? 45_000 : 15_000).catch(() => '浏览器操作出错');
    if (stop) {
      game.errors.add(`操作没有完成：${stop}`);
      texts.push(null);
    } else {
      const [measured, after] = await Promise.all([
        atMost(slow ? 300_000 : 45_000, readTraits(game, stage, waited).catch(() => null)),
        read()
      ]);
      traits = measured;
      texts.push(after);
      if (wantCover) cover = await atMost(slow ? 180_000 : 30_000, takeCover(game, slow).catch(() => null));
    }
  }
  return { picture: Boolean(stage), lateFrameMs, traits, texts, cover };
}

async function playOnce(files, entry, options, webgpu = false) {
  // 有的游戏看到触屏才支持触摸，所以固定按有触屏来，结果也不会因为电脑不同而变
  const screen = { hasTouch: true, deviceScaleFactor: options.slowGraphics ? 0.5 : 1 };
  const played = await withGame(files, entry, screen, game => tryGame(game, options), { patient: true, noGpu: options.noGpu, webgpu });
  // 没有显卡时，浏览器默认不给 WebGPU 适配器。游戏真的要用了且没正常回退到 WebGL，才带软件 WebGPU 参数重跑一次
  const needsSoftWebGpu = !webgpu && options.noGpu !== true && played.soft && played.missedWebGpu
    && (!played.picture || played.errors.length > 0 || (played.traits?.render !== 'webgpu' && played.traits?.render !== 'webgl'));
  if (needsSoftWebGpu) return playOnce(files, entry, options, true);
  // 声音可能还没放出来，读过声音文件也算有
  if (played.traits && played.used.some(name => getMimeType(name)?.startsWith('audio/'))) played.traits.audio = true;
  return played;
}

// cover 为 true 时多玩几秒，截一张封面
export async function playGame(files, entry, options = {}) {
  const played = await playOnce(files, entry, options);
  // 页面从头到尾没有反应，或者一直截不下画面，可能是游戏卡死，也可能是浏览器自己卡住了；这个程序停住过，没看全也不能怪游戏。
  // 换个新的再试一次，还这样就是游戏的问题
  const isDead = !played.picture && played.texts[0] === null;
  const isCutShort = played.stalled > longStall && (!played.traits || played.texts.includes(null));
  return isDead || played.unclear || isCutShort ? playOnce(files, entry, options) : played;
}
