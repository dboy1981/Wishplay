// 用 Safari 的内核试玩。只在 Mac 上能跑，还要先装：npx playwright-core install webkit。没装就跳过，全程不联网。
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { webkit } from 'playwright-core';
import { describePlaytest, playtest } from '../packages/projects/playtest.js';
import { copyGame, goodGame, runNode, tempDir } from './helpers.js';

const isMac = process.platform === 'darwin';
const skip = !isMac ? '只在 Mac 上能用' : !fs.existsSync(webkit.executablePath()) && '没有装 Safari 内核';

function gameWith(t, script) {
  const dir = copyGame(t);
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>html { touch-action: none } body { margin: 0 } canvas { display: block } button { position: absolute; left: 300px; top: 400px; width: 40px; height: 20px }</style>
    <canvas width="300" height="200"></canvas><button id="go">Go</button><script>
    document.querySelector('canvas').getContext('2d').fillRect(0, 0, 50, 50);
    ${script}</script>`);
  return dir;
}

async function play(t, dir, screen, ...steps) {
  const report = await playtest(dir, { screen, steps, safari: true, out: tempDir(t) });
  return { ...report.runs[0], ok: report.ok, text: describePlaytest(report) };
}

test('Safari 内核：不是 Mac、没有装，都说明白，不算通过', async () => {
  const { status, stdout, stderr } = await runNode(['bin/wishplay.js', 'playtest', goodGame, '--safari'], { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(os.tmpdir(), 'wishplay-no-browsers') });
  assert.equal(status, 1);
  assert.equal(stdout, '');
  assert.match(stderr, isMac ? /还没有装 Safari 内核。运行 npx playwright-core@\d+\.\d+\.\d+ install webkit/ : /只能在 Mac 上用/);
});

test('Safari 内核：键盘、按着拖动的同时点别处、双指缩放、转屏幕', { skip }, async t => {
  const dir = gameWith(t, `
    const log = [];
    for (const type of ['keydown', 'keyup']) addEventListener(type, event => { if (!event.repeat) log.push(type + ' ' + event.code); });
    for (const type of ['pointerdown', 'pointerup', 'click']) addEventListener(type, event => log.push([type, Math.round(event.clientX), Math.round(event.clientY), event.target.id].join(' ').trim()));
    let last = '', most = 0;
    addEventListener('pointerdown', event => event.target.setPointerCapture(event.pointerId));
    addEventListener('pointermove', event => { last = [event.clientX, event.clientY].map(Math.round).join(); });
    addEventListener('touchmove', event => { most = Math.max(most, event.touches.length); });
    window.__GAME__ = { state: () => ({ log, last, most, size: [innerWidth, innerHeight, devicePixelRatio], phone: /iPhone/.test(navigator.userAgent) }) };`);

  const desk = await play(t, dir, 'computer', { hold: 'ArrowRight' }, { press: 'Space' });
  assert.equal(desk.ok, true, desk.text);
  assert.match(desk.text, /^✓ 试玩（电脑，Safari 内核）：2 步都做完了/);
  assert.deepEqual(desk.state.log, ['keydown ArrowRight', 'keyup ArrowRight', 'keydown Space', 'keyup Space']);

  const phone = await play(t, dir, 'phone',
    { drag: ['100,300', '160,260'] },
    { drag: ['100,300', '160,220'], tap: '#go' },
    { seconds: 0 },
    { pinch: { scale: 2 } },
    { turn: true, shot: '横着' });
  assert.equal(phone.ok, true, phone.text);
  // 拖过的手指松开时不算点，按钮算点了一下
  assert.deepEqual(phone.state.log.slice(0, 5), ['pointerdown 100 300', 'pointerdown 320 410 go', 'pointerup 320 410 go', 'click 320 410 go', 'pointerup 160 220']);
  assert.equal(phone.state.most, 2);
  assert.deepEqual(phone.state.size, [734, 343, 2]);
  assert.equal(phone.state.phone, true);
  assert.equal(phone.shots.length, 1);
});

test('Safari 内核：run 能写 await，带回最后一行的值；报错和帧率照样有', { skip }, async t => {
  const dir = gameWith(t, `window.add = (a, b) => a + b; setTimeout(() => { throw Error('故意的'); }, 100);`);
  fs.writeFileSync(path.join(dir, 'bot.js'), 'export const play = async name => ({ name });');
  const codes = [
    ["const bot = await import('./bot.js'); await bot.play('甲');", { name: '甲' }],
    ['add(1, 2) // 三', 3],
    ['const a = 1\nconst b = add(a,\n  2)\nb', 3],
    ['const text = "x;y"; text', 'x;y'],
    ['let n = 0; for (let i = 0; i < 3; i += 1) n += i', undefined],
    ['const total = 1\n  + 1', undefined],
    ['const loop = {}; loop.self = loop; loop', '[object Object]']
  ];
  const report = await playtest(dir, { steps: codes.map(([run]) => ({ run })), safari: true, checkFps: true, out: tempDir(t) });
  const [played] = report.runs;
  assert.equal(played.done, codes.length, describePlaytest(report));
  assert.deepEqual(played.returned, codes.flatMap(([, value], i) => value === undefined ? [] : [{ step: i + 1, value }]));
  assert.match(played.problems.join('\n'), /故意的/);
  assert.ok(played.fps.frames > 0);
  assert.match((await play(t, dir, 'computer', { run: 'a b' })).problems.join(), /第 1 步没有做到：.*SyntaxError/);
});

// 这个内核的 WebSocket 和 WebRTC 会绕过代理。拿这台电脑自己的局域网地址当诱饵，页面里、内嵌页面里、后台线程里都不能连到
const lan = Object.values(os.networkInterfaces()).flat().find(({ family, internal }) => family === 'IPv4' && !internal)?.address;
test('Safari 内核：游戏用什么办法都连不出去', { skip: skip || (!lan && '这台电脑没有连网，没有地址可以当诱饵') }, async t => {
  let reached = 0;
  const tcp = http.createServer().on('connection', socket => { reached += 1; socket.destroy(); }).listen(0, '0.0.0.0');
  const udp = dgram.createSocket('udp4').on('message', () => { reached += 1; }).bind(0, '0.0.0.0');
  await Promise.all([once(tcp, 'listening'), once(udp, 'listening')]);
  t.after(() => { tcp.close(); udp.close(); });
  const host = `${lan}:${tcp.address().port}`;
  const escape = `
    const quiet = work => { try { Promise.resolve(work()).catch(() => {}); } catch {} };
    quiet(() => new WebSocket('ws://${host}/socket'));
    quiet(() => fetch('http://${host}/fetch'));
    quiet(async () => {
      const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:${lan}:${udp.address().port}' }] });
      peer.createDataChannel('x');
      await peer.setLocalDescription(await peer.createOffer());
    });`;
  const dir = gameWith(t, `
    ${escape}
    const kinds = [];
    const frame = document.body.appendChild(document.createElement('iframe'));
    kinds.push(typeof frame.contentWindow.RTCPeerConnection);
    const page = URL.createObjectURL(new Blob([${JSON.stringify(`<script>${escape}</script>`).replaceAll('</', '<\\/')}], { type: 'text/html' }));
    document.body.appendChild(document.createElement('iframe')).src = page;
    new Worker(URL.createObjectURL(new Blob([${JSON.stringify(escape)}])));
    document.head.append(Object.assign(document.createElement('link'), { rel: 'preconnect', href: 'http://${host}' }));
    document.body.append(Object.assign(document.createElement('video'), { src: 'http://${host}/video.mp4' }));
    new Image().src = 'http://${host}/image.png';
    window.__GAME__ = { state: () => ({ kinds, here: typeof RTCPeerConnection }) };`);
  const { state, external } = await play(t, dir, 'computer', { seconds: 3 });
  assert.deepEqual(state, { kinds: ['undefined'], here: 'undefined' });
  assert.equal(reached, 0);
  assert.deepEqual(external, [host]);
});
