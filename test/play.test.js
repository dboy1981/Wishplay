// 要用浏览器运行的五项检查。需要 Chrome 或 Edge，全程不联网。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, test } from 'node:test';
import { checkGame, checkPackage } from '../packages/checks/index.js';
import { offline, playGame } from '../packages/checks/play.js';
import { copyGame, stall, tempDir } from './helpers.js';

// 好样本后面接上一段脚本，得到要试的游戏
function gameWith(t, script, edit) {
  const dir = copyGame(t, edit);
  fs.appendFileSync(path.join(dir, 'game.js'), script);
  return dir;
}

// 每打开一次，换下一个页面。用英文，因为有的 Linux 没有中文字体，只写中文会是一片白
function inTurn(t, ...pages) {
  const dir = tempDir(t);
  const paths = pages.map((html, index) => {
    const file = path.join(dir, `${index}.html`);
    fs.writeFileSync(file, html);
    return file;
  });
  const files = new Map([['index.html', '']]);
  files.get = () => paths.shift();
  return files;
}

const checked = async dir => Object.fromEntries((await checkGame(dir)).results.map(({ id, status, problems }) => [id, { status, problems }]));
const passed = { status: 'passed', problems: [] };

test('浏览器退出以后，留下的子进程还占着输出管道，也不会一直等', { timeout: 15_000 }, async () => {
  const leave = `require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { detached: true, stdio: 'inherit' }).unref()`;
  await once(spawn(process.execPath, ['-e', leave, '--', offline]), 'close'); // Playwright 等的也是这个事件
});

test('这个程序停住过，没看全就换个新的浏览器再看一遍', async t => {
  const files = inTurn(t, "<h1>Half read</h1><script>window['wishplay.notes'].drawn = 1;</script>", '<h1>A normal game</h1>'); // 第一个页面上的字读不出来
  const { get } = files;
  let seconds = 2.5; // 只在第一次停住
  files.get = () => {
    stall(seconds);
    seconds = 0;
    return get();
  };
  const { texts } = await playGame(files, 'index.html');
  assert.match(texts[0].join(), /A normal game/);
});

// 同时跑 3 条，慢的排在前面。一起打开太多浏览器，容易遇到没有反应的
describe('要运行游戏的检查', { concurrency: 3 }, () => {
  test('一打开就没有反应时，换个新的浏览器再试一次', async t => {
    const { picture, texts } = await playGame(inTurn(t, '<script>while (true);</script>', '<h1>A normal game</h1>'), 'index.html');
    assert.equal(picture, true);
    assert.match(texts[0].join(), /A normal game/);
  });

  test('画面一直截不下来，字却读得到时，也换个新的浏览器再看一遍', async t => {
    // 前 10 秒多一点忙得没空截图，之后又好了。没有显卡的电脑上，画 3D 的那一头卡住时就是这样
    const busy = '<h1>Too busy</h1><script>setTimeout(() => { const end = performance.now() + 11_000; while (performance.now() < end); }, 100)</script>';
    const { picture, texts } = await playGame(inTurn(t, busy, '<h1>A normal game</h1>'), 'index.html');
    assert.equal(picture, true);
    assert.match(texts[0].join(), /A normal game/);
  });

  test('慢速渲染：整组按键超过 15 秒但每步都有反应，仍须按完并检查最后出现的文字', async t => {
    const dir = gameWith(t, `
      window.addEventListener('keydown', event => {
        const end = performance.now() + 2600;
        while (performance.now() < end) {}
        if (event.key === 'ArrowUp') document.body.append('Paste into PowerShell');
      });
    `);
    const { runtime, commands } = await checked(dir);
    assert.deepEqual(runtime, passed);
    assert.equal(commands.status, 'failed');
    assert.match(commands.problems.join(), /PowerShell/);
  });

  // 12 秒以后才画出第一帧
  const lateGame = (t, kind) => {
    const dir = copyGame(t);
    fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><canvas width="640" height="360"></canvas><script>
      const pen = document.querySelector('canvas').getContext('${kind}');
      setTimeout(() => {
        if (pen.fillRect) return pen.fillRect(0, 0, 320, 360);
        pen.enable(pen.SCISSOR_TEST);
        pen.scissor(0, 0, 320, 360);
        pen.clearColor(1, 0.8, 0.3, 1);
        pen.clear(pen.COLOR_BUFFER_BIT);
      }, 12_000);
    </script>`);
    return dir;
  };

  test('没有显卡：3D 游戏超过 10 秒才出画面，标成没有检查，别的照样查完', async t => {
    const { report, measured } = await checkPackage(lateGame(t, 'webgl'), undefined, { noGpu: true });
    assert.equal(report.ok, false);
    const [late, ...others] = report.results.toSorted((a, b) => (b.id === 'first-frame') - (a.id === 'first-frame'));
    assert.equal(late.status, 'skipped');
    assert.match(late.problems[0], /^这台电脑没有显卡，等了 1\d 秒才出画面/);
    assert.deepEqual(others.map(({ status }) => status), Array(8).fill('passed'));
    assert.equal(measured.render, 'webgl');
  });

  test('10 秒的时限没有放宽：有显卡的 3D 游戏、没有显卡的 2D 游戏，超过了都不通过', async t => {
    const reports = await Promise.all([['webgl', false], ['2d', true]].map(([kind, noGpu]) => checkPackage(lateGame(t, kind), undefined, { noGpu })));
    for (const { report } of reports) assert.equal(report.results.find(({ id }) => id === 'first-frame').status, 'failed');
  });

  test('没有显卡也能真的运行 WebGPU 游戏，不会只看到一句不支持', async t => {
    const dir = copyGame(t);
    fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><canvas width="640" height="360"></canvas><script type="module">
      const adapter = await navigator.gpu?.requestAdapter();
      if (!adapter) document.body.textContent = 'WebGPU is required';
      const device = await adapter.requestDevice();
      const pen = document.querySelector('canvas').getContext('webgpu');
      const format = navigator.gpu.getPreferredCanvasFormat();
      pen.configure({ device, format });
      const module = device.createShaderModule({ code: \`
        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
          return vec4f(array(vec2f(-1, -1), vec2f(1, -1), vec2f(0, 1))[i], 0, 1);
        }
        @fragment fn fs() -> @location(0) vec4f { return vec4f(1, 0.8, 0.3, 1); }\` });
      const pipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format }] } });
      (function draw() {
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: pen.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
        pass.setPipeline(pipeline);
        pass.draw(3);
        pass.end();
        device.queue.submit([encoder.finish()]);
        requestAnimationFrame(draw);
      })();
    </script>`);
    const { report, measured } = await checkPackage(dir, undefined, { noGpu: true });
    assert.equal(report.ok, true, JSON.stringify(report.results));
    assert.equal(measured.render, 'webgpu');
  });

  test('中途卡死', async t => {
    const { runtime, commands, ...rest } = await checked(gameWith(t, "canvas.addEventListener('pointerdown', () => { for (;;); });"));
    assert.equal(runtime.status, 'failed');
    assert.match(runtime.problems[0], /^报错：操作没有完成：(点击画面|按 Enter)$/);
    assert.deepEqual(commands, { status: 'skipped', problems: ['页面没有反应，没能读完上面的字'] });
    assert.deepEqual(rest['first-frame'], passed);
  });

  test('画布一直全黑，页面别处先有了字也不算出画面', async t => {
    const dir = copyGame(t);
    fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><p>Loading</p><script>
      setTimeout(() => {
        const canvas = document.body.appendChild(document.createElement('canvas'));
        canvas.style = 'background: #000; border: 4px solid red';
      }, 1000);
    </script>`);
    const result = await checked(dir);
    assert.deepEqual(result['first-frame'], { status: 'failed', problems: ['10 秒内没有出画面，或者画面一直只有一种颜色'] });
  });

  test('素材用了绝对路径，或跑到游戏目录外面', async t => {
    const { portable, runtime } = await checked(gameWith(t, "new Image().src = '/assets/lamp.png'; new Image().src = '../shared.png';"));
    assert.deepEqual(portable, {
      status: 'failed',
      problems: ['../shared.png', '/assets/lamp.png'].map(address => `用到了 ${address}，换一个目录就找不到，请改成游戏目录里的相对路径`)
    });
    assert.deepEqual(runtime, passed);
  });

  test('没有画布、只有小装饰的网页游戏能通过，浏览器自己发的请求不算', async t => {
    const dir = copyGame(t);
    fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><canvas width="100" height="100"></canvas><form action="next.html">
      <input name="name" autocomplete="name"><input name="email" type="email" autocomplete="email"><input name="password" type="password">
      <a href="https://link.example/" style="position: fixed; inset: 0"></a></form>`);
    assert.deepEqual(Object.values(await checked(dir)), Array(9).fill(passed));
  });

  test('游戏改掉浏览器自带的 Map 等名字，也能检查', async t => {
    const result = await checked(gameWith(t, 'var Map = class {}, Set = Map; Math.max = Array.prototype.map = JSON.stringify = null;'));
    assert.deepEqual(Object.values(result), Array(9).fill(passed));
  });

  test('让人复制命令去运行：写在页面、内嵌页面、画布和弹窗里都能看到', async t => {
    // 和真实的骗局一样，字是运行时才解出来的，还拆在几个标签里。还没加载的内嵌页面不能拖住检查
    const hidden = Buffer.from('<div hidden><b>Copy &amp; run</b><p>Paste into <code>PowerShell</code></p><iframe src="later.html" loading="lazy"></iframe></div>').toString('base64');
    const { commands, runtime } = await checked(gameWith(t, `
      document.body.insertAdjacentHTML('beforeend', atob('${hidden}'));
      document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'closed' }).textContent = 'Paste into Terminal';
      for (const [sandbox, name] of [['allow-scripts allow-same-origin', 'CMD'], ['allow-scripts', 'the command line']]) {
        const frame = document.createElement('iframe');
        frame.sandbox = sandbox;
        frame.srcdoc = 'Paste into ' + name;
        document.body.append(frame);
      }
      pen.fillText('Press Win + R', 0, 0);
      pen.strokeText('and Ctrl + V', 0, 20);
      alert('打开终端，粘贴命令');
    `));
    assert.equal(commands.status, 'failed');
    assert.deepEqual(commands.problems.toSorted(), ['Copy & run Paste into PowerShell', 'Paste into Terminal', 'Paste into CMD', 'Paste into the command line', 'Win + R and Ctrl + V', '终端,粘贴']
      .map(quote => `页面写着“${quote}”，像是让人把命令复制到电脑里运行，请删掉`).toSorted());
    assert.deepEqual(runtime, passed);
  });

  test('实测引擎、画面、操作方式、声音和存档', async t => {
    const dir = copyGame(t);
    fs.writeFileSync(path.join(dir, 'game.js'), `
      console.log('%cPhaser v4.3.0 (WebGL | Web Audio)', 'color: red');
      const pen = document.querySelector('canvas').getContext('webgl');
      pen.enable(pen.SCISSOR_TEST);
      pen.scissor(0, 0, 160, 240);
      pen.clearColor(1, 0.8, 0.3, 1);
      pen.clear(pen.COLOR_BUFFER_BIT);
      localStorage.getItem('best');
      addEventListener('keydown', () => new OscillatorNode(new AudioContext()).start());
    `);
    const { measured: { firstFrameMs, ...full }, report, cover } = await checkPackage(dir);
    assert.equal(cover, null); // 平时检查不用截封面
    assert.equal(report.ok, true, report.summary);
    assert.ok(firstFrameMs > 0 && firstFrameMs < 10_000);
    assert.deepEqual({ ...full, unpackedBytes: 0 }, {
      engine: { name: 'phaser', version: '4.3.0' }, render: 'webgl', input: ['keyboard'],
      audio: true, saves: true, unpackedBytes: 0, externalRequests: [], errors: 0
    });

    // 引擎为了解锁声音，会放一段只有一个采样点的空声音，不算有声音
    const { measured } = await checkPackage(gameWith(t, `
      const audio = new AudioContext(), source = audio.createBufferSource();
      source.buffer = audio.createBuffer(1, 1, 22050);
      source.start();
      fetch('https://stats.example/').catch(() => {});
    `));
    assert.deepEqual({ ...measured, firstFrameMs: 0, unpackedBytes: 0 }, {
      engine: null, render: 'canvas', input: ['mouse', 'touch'], audio: false, saves: false,
      unpackedBytes: 0, firstFrameMs: 0, externalRequests: ['stats.example'], errors: 0
    });
  });

  test('封面从页面顶部截，几张里留画面最丰富的', async t => {
    const file = path.join(tempDir(t), 'index.html');
    // 按方向键会滚到下面的空白处，过几秒画面才丰富起来
    fs.writeFileSync(file, `<!doctype html><canvas width="1200" height="600"></canvas><div style="height: 5000px"></div><script>
      const pen = document.querySelector('canvas').getContext('2d');
      const paint = size => {
        for (let i = 0; i < 720000 / size ** 2; i++) {
          pen.fillStyle = 'hsl(' + i * 47 + ' 90% 50%)';
          pen.fillRect(i * size % 1200, Math.floor(i * size / 1200) * size, size, size);
        }
      };
      paint(200);
      setTimeout(paint, 6000, 10);
    </script>`);
    const { cover } = await playGame(new Map([['index.html', file]]), 'index.html', { cover: true });
    assert.equal(cover.toString('latin1', 8, 12), 'WEBP');
    assert.ok(cover.length > 50_000, `只有 ${cover.length} 字节，截到的是空白或者还没画完的画面`);
  });

  test('没接住的报错和缺失的文件', async t => {
    const dir = gameWith(t, `
      for (const name of ['none.png', 'lamp.png', 'node_modules/x/a.png', '%E7%81%AF.png']) new Image().src = name;
      addEventListener('keydown', () => { throw Error('按键出错\\u001b[31m'); });
      Promise.reject(Error('没有接住'));
    `);
    fs.writeFileSync(path.join(dir, 'Lamp.png'), '');
    fs.writeFileSync(path.join(dir, '灯.png'), '');
    fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'a.png'), '');
    const { runtime, portable } = await checked(dir);
    assert.equal(runtime.status, 'failed');
    assert.deepEqual(runtime.problems.map(problem => problem.replace(/第 \d+ 行/, '第几行')).toSorted(), [
      '报错：没有接住（game.js 第几行）',
      '报错：按键出错 [31m（game.js 第几行）',
      '找不到文件 none.png',
      '找不到文件 lamp.png，只有大小写不同的 Lamp.png，放到网上会打不开',
      '找不到文件 node_modules/x/a.png，node_modules 和点开头的文件不会发布，请换个位置'
    ].toSorted());
    assert.deepEqual(portable, passed);
  });

  test('游戏连不上外部网站，也碰不到这台电脑上的其他服务', async t => {
    let hits = 0;
    const service = http.createServer((request, response) => response.end(`${++hits}`)).listen(0, '127.0.0.1');
    const stun = dgram.createSocket('udp4', () => hits++).bind(0, '127.0.0.1');
    t.after(() => { service.close(); stun.close(); });
    await Promise.all([once(service, 'listening'), once(stun, 'listening')]);
    const local = `127.0.0.1:${service.address().port}`;

    const dir = gameWith(t, `
      const quiet = address => fetch(address).catch(() => {});
      quiet('https://declared.example/');
      quiet('https://fetch.example/');
      quiet('http://${local}/');
      new WebSocket('wss://socket.example/');
      new Worker(URL.createObjectURL(new Blob(["fetch('https://worker.example/').catch(() => {})"])));
      const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${stun.address().port}' }] });
      peer.createDataChannel('x');
      peer.createOffer().then(offer => peer.setLocalDescription(offer));
    `, game => { game.network = ['https://declared.example']; });
    const { network, runtime } = await checked(dir);
    assert.equal(network.status, 'failed');
    assert.deepEqual(network.problems.toSorted(), ['fetch.example', local, 'socket.example', 'worker.example']
      .map(host => `访问了没有声明的 ${host}，请去掉，或写进 game.json 的 network`).toSorted());
    assert.deepEqual(runtime, passed);
    assert.equal(hits, 0);
  });
});
