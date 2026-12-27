// 照步骤自动试玩。需要 Chrome 或 Edge，全程不联网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { playtestProblems } from '../packages/formats/index.js';
import { describePlaytest, playtest } from '../packages/projects/playtest.js';
import { change, copyGame, goodGame, stall, tempDir } from './helpers.js';

// 把收到的按键和触摸都记下来的游戏，从 __GAME__.state() 里读得到
function recorder(t, script = '') {
  const dir = copyGame(t);
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>html { touch-action: none } body { margin: 0 } canvas { display: block } button { position: absolute; left: 300px; top: 400px; width: 40px; height: 20px }</style>
    <canvas width="300" height="200"></canvas><button id="go">Go</button><script>
    document.querySelector('canvas').getContext('2d').fillRect(0, 0, 50, 50);
    const log = [];
    let repeats = 0;
    for (const type of ['keydown', 'keyup']) addEventListener(type, event => { if (event.repeat) repeats += 1; else log.push(type + ' ' + event.code); });
    for (const type of ['pointerdown', 'pointerup']) addEventListener(type, event => log.push([type, event.pointerType, Math.round(event.clientX), Math.round(event.clientY), event.target.id].join(' ').trim()));
    let last = '';
    addEventListener('pointermove', event => { last = [event.clientX, event.clientY].map(Math.round).join(); });
    window.__GAME__ = { api: 1, state: () => ({ log, repeats, last, size: [innerWidth, innerHeight, devicePixelRatio], phone: /Mobile/.test(navigator.userAgent) }) };
    ${script}</script>`);
  return dir;
}

// 从 JPEG 文件头里读出图有多大
function jpegSize(file) {
  const data = fs.readFileSync(file);
  assert.equal(data.readUInt16BE(0), 0xffd8);
  for (let at = 2; at < data.length; at += 2 + data.readUInt16BE(at + 2)) {
    if ([0xffc0, 0xffc2].includes(data.readUInt16BE(at))) return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
  }
  return null;
}

async function play(t, dir, screen, ...steps) {
  const report = await playtest(dir, { screen, steps, out: tempDir(t) });
  return { ...report.runs[0], ok: report.ok, text: describePlaytest(report) };
}

test('试玩步骤的格式：写错时说得出是哪一步', () => {
  const plan = {
    schema: 1,
    runs: [{
      name: '键盘',
      screen: 'phone',
      steps: [
        { hold: 'ArrowRight', until: 'state.x > 3', seconds: 5, shot: '到了' },
        { drag: ['1,2', '#go'], tap: '#go', burst: { count: 4, every: 0.08 } },
        { burst: {} },
        { noText: true }
      ]
    }]
  };
  assert.deepEqual(playtestProblems(plan), []);
  for (const [edit, expected] of [
    [p => { p.runs = []; }, /^runs：要玩几段/],
    [p => { p.runs[0].screen = 'tv'; }, /^runs\.0\.screen：在哪种屏幕上玩/],
    [p => { p.runs[0].steps[1] = {}; }, /^runs\.0\.steps\.1：每一步至少写一样/],
    [p => { p.runs[0].steps[1].jump = 1; }, /^runs\.0\.steps\.1\.jump：不认识的字段/],
    [p => { p.runs[0].steps[0].seconds = 601; }, /^runs\.0\.steps\.0\.seconds：.*0 到 600/],
    [p => { p.runs[0].steps[1].drag = ['1,2']; }, /^runs\.0\.steps\.1\.drag：按住拖动/],
    [p => { p.runs[0].steps[1].burst = { count: 1 }; }, /^runs\.0\.steps\.1\.burst\.count：连拍几张/],
    [p => { p.runs[0].steps[1].burst = { every: 0.01 }; }, /^runs\.0\.steps\.1\.burst\.every：每张隔几秒/],
    [p => { p.runs[0].steps[1].burst = { extra: 1 }; }, /^runs\.0\.steps\.1\.burst\.extra：不认识的字段/],
    [p => { p.runs[0].steps[1].burst = 6; }, /^runs\.0\.steps\.1\.burst：做完这一步后按固定间隔连续截几张图/],
    [p => { p.runs[0].steps[3].noText = 'yes'; }, /^runs\.0\.steps\.3\.noText：写 true 就在这一步截图或连拍时临时隐去/]
  ]) assert.match(playtestProblems(change(plan, edit)).join('\n'), expected);
});

test('这个程序停住过，没做到的不怪游戏：换个新的浏览器再玩一遍，还不行就说明白', async t => {
  // 按下去以后门只开 2.5 秒，停住 3 秒就错过了
  const dir = recorder(t, `const { state } = window.__GAME__;
    let shut = 0;
    addEventListener('keydown', () => { shut = performance.now() + 2500; });
    window.__GAME__.state = () => ({ ...state(), open: performance.now() < shut });`);
  for (const [times, expected] of [
    [1, /^✓ 试玩（电脑）：2 步都做完了\n(?![^]*停住)/],
    [2, /^✗ 试玩（电脑）：做完 1 步，一共 2 步\n {4}第 2 步没有做到：等了 0\.5 秒，没有等到 state\.open\n {4}这台电脑中途停住了 3 秒，可能不是游戏的问题\n/]
  ]) {
    let left = times;
    const tell = line => { if (line.includes('做完第 1 步') && left-- > 0) stall(3); };
    const report = await playtest(dir, { steps: [{ press: 'Space', seconds: 0 }, { until: 'state.open', seconds: 0.5 }], out: tempDir(t), tell });
    assert.match(describePlaytest(report), expected);
  }
});

// 同时跑 3 条，慢的排在前面
describe('自动试玩', { concurrency: 3 }, () => {
  for (const [title, freeze, step, expected] of [
    ['按键时卡死', "addEventListener('keydown', () => { for (;;); });", {}, [0, ['第 1 步没有做到：页面卡住了，没有反应'], []]],
    // 松开以后才卡死。按下就开始数，画得慢的电脑还没松开就卡住了，这一步做不完
    ['做完以后卡死', "addEventListener('keyup', () => setTimeout(() => { for (;;); }, 200));", {}, [1, ['页面卡住了，没有反应'], []]],
    ['要截图时卡死', "addEventListener('keyup', () => setTimeout(() => { for (;;); }, 200));", { shot: '卡住以后' }, [1, ['页面卡住了，没有反应'], []]]
  ]) {
    test(`${title}，不算玩完`, async t => {
      const { done, problems, shots } = await play(t, recorder(t, freeze), 'computer', { press: 'Space', seconds: 1, ...step });
      assert.deepEqual([done, problems, shots], expected);
    });
  }

  test('画得慢但没有卡死的，等它截完图', async t => {
    // 每画一帧停 1.5 秒，截一张图要等好几帧
    const slow = "addEventListener('keydown', () => requestAnimationFrame(function draw() { const end = performance.now() + 1500; while (performance.now() < end); requestAnimationFrame(draw); }));";
    const { done, problems, shots } = await play(t, recorder(t, slow), 'computer', { press: 'Space', seconds: 0.5, shot: '很慢' });
    assert.deepEqual([done, problems, shots.length], [1, [], 1]);
  });

  test('没有出画面不算玩完', async t => {
    const dir = copyGame(t);
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><canvas></canvas>');
    const { done, problems, shots } = await play(t, dir, 'computer', { press: 'Space' });
    assert.deepEqual([done, problems, shots.length], [0, ['10 秒内没有出画面，或者画面一直只有一种颜色'], 1]);
  });

  test('键盘和鼠标：下一步还写着的键不松开，按久了会重复', async t => {
    const { ok, state, shots, text } = await play(t, recorder(t), 'computer',
      { hold: 'KeyW', press: 'Space' },
      { hold: 'KeyW ArrowUp', seconds: 1 },
      { hold: 'ArrowUp', press: 'ShiftLeft KeyX' },
      { tap: '#go' },
      { drag: ['10,20', '110,60'], shot: '拖着' },
      { drag: ['10,20', '#go'], until: "state.last === '320,410'" },
      { move: '50,60', until: "state.last === '50,60'" });
    assert.equal(ok, true, text);
    assert.deepEqual(state.log, [
      'keydown KeyW', 'keydown Space', 'keyup Space', 'keydown ArrowUp', 'keyup KeyW',
      'keydown ShiftLeft', 'keydown KeyX', 'keyup ShiftLeft', 'keyup KeyX', 'keyup ArrowUp',
      'pointerdown mouse 320 410 go', 'pointerup mouse 320 410 go', 'pointerdown mouse 10 20', 'pointerup mouse 320 410 go'
    ]);
    assert.ok(state.repeats >= 2, `重复了 ${state.repeats} 次`);
    assert.deepEqual([state.size, state.phone], [[1280, 720, 1], false]);
    assert.deepEqual(shots.map(({ name }) => name), ['试玩：拖着', '试玩：最后的画面']);
    for (const { file } of shots) assert.equal(fs.readFileSync(file).subarray(0, 3).toString('hex'), 'ffd8ff'); // JPEG
    assert.match(text, /^✓ 试玩（电脑）：7 步都做完了\n {4}最后的状态：\{"log":.*\n截图在 .*\n {4}01\.jpg 试玩：拖着\n {4}02\.jpg 试玩：最后的画面\n玩完了，没有发现问题。$/);
  });

  test('手机：一根手指拖着，另一根可以点别的地方', async t => {
    const { ok, state, text } = await play(t, recorder(t), 'phone',
      { drag: ['100,500', '160,500'] },
      { drag: ['100,500', '100,560'], tap: '#go' },
      { tap: '50, 60.5' });
    assert.equal(ok, true, text);
    assert.deepEqual(state.log, [
      'pointerdown touch 100 500', 'pointerdown touch 320 410 go', 'pointerup touch 320 410 go', 'pointerup touch 100 560', 'pointerdown touch 50 61', 'pointerup touch 50 61'
    ]);
    assert.deepEqual([state.size, state.phone], [[393, 659, 2], true]);
  });

  test('在页面里运行一段代码：能写 await，带回最后一行的值', async t => {
    const dir = recorder(t, 'const engine = {}; engine.self = engine;');
    fs.mkdirSync(path.join(dir, 'tests'));
    fs.writeFileSync(path.join(dir, 'tests', 'bot.js'), "export const play = async code => { dispatchEvent(new KeyboardEvent('keydown', { code })); return { code }; };");
    const { ok, state, returned, text } = await play(t, dir, 'computer',
      { run: "const bot = await import('./tests/bot.js'); bot.play('KeyB')", until: 'state.log.length === 1' },
      { press: 'KeyC', run: 'const bot = [innerWidth, innerHeight]; bot' },
      { run: 'window.changed = true; undefined' },
      { run: 'engine' });
    assert.equal(ok, true, text);
    assert.deepEqual(state.log, ['keydown KeyB', 'keydown KeyC', 'keyup KeyC']);
    assert.deepEqual(returned, [{ step: 1, value: { code: 'KeyB' } }, { step: 2, value: [1280, 720] }, { step: 4, value: '[object Object]' }]);
    assert.match(text, /\n {4}第 1 步带回来的值：\{"code":"KeyB"\}\n {4}第 2 步带回来的值：\[1280,720\]\n/);
    const many = await play(t, dir, 'computer', ...Array.from({ length: 22 }, (_, i) => ({ run: `${i}` })));
    assert.equal(many.returned.length, 22);
    assert.match(many.text, /\n {4}第 20 步带回来的值：19\n {4}另外还有 2 个\n/);
  });

  test('手机：玩到一半可以转屏幕，转的时候手指会松开', async t => {
    const { ok, state, text } = await play(t, recorder(t), 'phone',
      { drag: ['100,500', '160,500'] },
      { turn: true, tap: '700,300' },
      { turn: true, tap: '300,600' },
      { turn: true });
    assert.equal(ok, true, text);
    assert.deepEqual(state.log, ['pointerdown touch 100 500', 'pointerup touch 160 500', 'pointerdown touch 700 300', 'pointerup touch 700 300', 'pointerdown touch 300 600', 'pointerup touch 300 600']);
    assert.deepEqual(state.size, [734, 343, 2]);
    const landscape = await play(t, recorder(t), 'phone-landscape');
    assert.deepEqual(landscape.state.size, [734, 343, 2]);
    assert.match(landscape.text, /^✓ 试玩（手机横着拿）：没有写步骤，只打开看了一眼\n/);
    const small = await play(t, recorder(t), 'phone-small', { run: 'const { clientWidth, clientHeight } = document.documentElement; [clientWidth, clientHeight]' }, { turn: true });
    assert.deepEqual([small.returned[0].value, small.state.size], [[320, 568], [568, 320, 2]]);
    // 转完等游戏照新的大小排好，再做这一步别的事
    const watch = "new ResizeObserver(() => { document.body.dataset.wide = innerWidth; }).observe(document.documentElement); null";
    const laidOut = await play(t, recorder(t), 'phone', { run: watch }, { turn: true, run: 'document.body.dataset.wide' });
    assert.equal(laidOut.returned.at(-1).value, '734');
  });

  test('有一步没做到就停下，说清楚是哪一步、为什么，并截下当时的画面', async t => {
    const dir = recorder(t);
    for (const [screen, step, expected] of [
      ['computer', { until: 'state.level > 1', seconds: 0.5 }, '等了 0.5 秒，没有等到 state.level > 1'],
      ['computer', { until: 'state.boss.hp < 1', seconds: 0.5 }, "等了 0.5 秒，没有等到 state.boss.hp < 1（TypeError: Cannot read properties of undefined (reading 'hp')）"],
      ['computer', { until: 'state. >' }, "until 写得不对：SyntaxError: Unexpected token '>'"],
      ['computer', { run: 'nope()' }, 'ReferenceError: nope is not defined'],
      ['computer', { run: "await Promise.reject(Error('没有这一关'))" }, 'Error: 没有这一关'],
      ['computer', { run: 'new Promise(() => {})', seconds: 0.5 }, '等了 0.5 秒，run 里的代码还没有做完'],
      ['computer', { press: 'Jump' }, '不认识的键 Jump，写法例如 Space、ArrowUp、KeyW'],
      ['computer', { tap: '1281,10' }, '1281,10 在屏幕外面，屏幕是 1280×720'],
      ['computer', { tap: '#go', move: '1,1' }, '电脑上只有一个鼠标，drag、move 和 tap 要分成几步写'],
      ['computer', { turn: true }, '电脑不能转，screen 写成 phone 才能用 turn'],
      ['phone', { move: '1,1' }, '手机上没有鼠标，把 move 换成 tap 或 drag'],
      ['phone', { turn: true, tap: '300,600' }, '300,600 在屏幕外面，屏幕是 734×343']
    ]) {
      const { ok, done, problems, shots, text } = await play(t, dir, screen, { seconds: 0 }, step, { press: 'Space' });
      assert.equal(ok, false);
      assert.deepEqual([done, problems, shots.map(({ name }) => name)], [1, [`第 2 步没有做到：${expected}`], ['试玩：停下时的画面']]);
      assert.match(text, /^✗ 试玩（.*）：做完 1 步，一共 3 步\n {4}第 2 步没有做到：[^]*\n有问题，看上面标出来的地方。$/);
    }
    const { problems } = await play(t, dir, 'computer', { tap: '#nope' });
    assert.deepEqual(problems, ['第 1 步没有做到：等了 5 秒，页面上没有看到 #nope']);
  });

  test('按钮还灰着，就等它能按了再点；一直灰着就说出来', async t => {
    const grey = "const go = document.getElementById('go'); go.disabled = true; go.onclick = () => log.push('按到了');";
    const soon = await play(t, recorder(t, `${grey} setTimeout(() => { go.disabled = false; }, 1500);`), 'computer', { tap: '#go', until: "state.log.at(-1) === '按到了'" });
    assert.equal(soon.ok, true, soon.text);
    const never = await play(t, recorder(t, grey), 'phone', { tap: '#go' });
    assert.deepEqual(never.problems, ['第 1 步没有做到：等了 5 秒，#go 还是灰的，按不了']);
  });

  test('报错、缺失的文件和外部请求都列出来，引擎的启动横幅不列', async t => {
    const { ok, problems, external, console, text } = await play(t, recorder(t, `
      console.log('%cEngine v1.0 run: npx something', 'color: red');
      console.warn('low\\nmemory');
      for (const url of ['nope.png', '/root.png', 'https://cdn.example/x.png']) new Image().src = url;
      setTimeout(() => { throw Error('boom'); });
    `), 'computer', { seconds: 0.5 });
    assert.equal(ok, false);
    assert.match(problems.shift(), /^报错：boom（index\.html 第 \d+ 行）$/);
    assert.deepEqual(problems, ['找不到文件 nope.png', '用到了 /root.png，换一个目录就找不到，请改成游戏目录里的相对路径']);
    assert.deepEqual([external, console], [['cdn.example'], ['[warning] low memory']]);
    assert.match(text, /想访问 cdn\.example，试玩时不联网，已经拦下\n {4}控制台 \[warning\] low memory\n/);
  });

  test('控制台只列最后 20 行，说明前面还有多少', async t => {
    const { console } = await play(t, recorder(t, 'for (let i = 1; i <= 25; i += 1) console.log(`第 ${i} 行`);'), 'computer');
    assert.deepEqual([console.length, console[0], console[1], console.at(-1)], [21, '前面还有 5 行，没有列出来', '[log] 第 6 行', '[log] 第 25 行']);
  });

  test('照 tests/playtest.json 玩几段；时间用完就停下', async t => {
    const dir = recorder(t);
    const write = plan => {
      fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'tests', 'playtest.json'), typeof plan === 'string' ? plan : JSON.stringify(plan));
    };
    write({ schema: 1, runs: [{ name: '键盘', steps: [{ press: 'KeyA', shot: '按过 A' }] }, { name: '触屏', screen: 'phone', steps: [{ tap: '#go' }] }] });
    const out = path.join(tempDir(t), '截图');
    const { ok, shotsDir, runs } = await playtest(dir, { out });
    assert.equal(ok, true);
    assert.deepEqual(runs.map(({ name, screen, done, state }) => [name, screen, done, state.log.length]), [['键盘', 'computer', 1, 2], ['触屏', 'phone', 1, 2]]); // 每一段都是新打开的
    assert.deepEqual([shotsDir, fs.readdirSync(out)], [out, ['01.jpg', '02.jpg']]);

    const late = await playtest(dir, { seconds: 0.1, out });
    assert.deepEqual(late.runs.map(({ problems }) => problems), [['第 1 步没有做到：一次最多玩 0.1 秒，时间用完了'], ['没有玩到：一次最多玩 0.1 秒，时间用完了']]);
    // 正好在截图的时候用完，也不能说成页面卡住了
    const steps = Array(100).fill({ seconds: 0.02, shot: '一张' });
    const { runs: [busy] } = await playtest(dir, { steps, seconds: 3, out });
    assert.match(busy.problems.join(), /^第 \d+ 步没有做到：一次最多玩 3 秒，时间用完了$/);
    // 对方不等了，这一步没做完也马上停下
    const { runs: [stopped] } = await playtest(dir, { steps: [{ seconds: 60 }], signal: AbortSignal.timeout(3_000), out });
    assert.equal(stopped.done, 0);

    write({ schema: 1, runs: [{ name: '键盘', steps: [{ jump: true }] }] });
    await assert.rejects(playtest(dir), /tests\/playtest\.json 有写错的地方：\n- runs\.0\.steps\.0\.jump：不认识的字段$/);
    write('{');
    await assert.rejects(playtest(dir), /tests\/playtest\.json 读不出来：/);

    // 也可以照放在别处的步骤文件玩，游戏目录里的那一份就不看了
    const elsewhere = path.join(tempDir(t), '从头玩到尾.json');
    await assert.rejects(playtest(dir, { planFile: elsewhere }), /从头玩到尾\.json 读不出来：/);
    fs.writeFileSync(elsewhere, JSON.stringify({ schema: 1, runs: [{ name: '另一份', steps: [{ press: 'Space' }] }] }));
    const other = await playtest(dir, { planFile: elsewhere, out });
    assert.deepEqual([other.ok, other.runs.map(({ name, done }) => [name, done])], [true, [['另一份', 1]]]);
  });

  test('没写步骤也没有步骤文件，就在电脑和手机上各打开看一眼', async t => {
    const { ok, runs } = await playtest(goodGame, { out: tempDir(t) });
    assert.equal(ok, true);
    assert.deepEqual(runs.map(({ name, screen, shots, state }) => [name, screen, shots.length, state]), [['打开看看', 'computer', 1, { lit: false, done: false }], ['打开看看', 'phone', 1, { lit: false, done: false }]]);
    await assert.rejects(playtest(`${goodGame}-nope`), /找不到游戏目录/);
  });

  test('布局自检能找出出界与重叠的元素，拼图能把多张截图合成一张', async t => {
    const dir = recorder(t, `
      const a = document.createElement('button'); a.id = 'a'; a.textContent = '按钮甲';
      a.style.cssText = 'position:fixed;left:10px;top:10px;width:120px;height:40px;';
      const b = document.createElement('button'); b.id = 'b'; b.textContent = '按钮乙';
      b.style.cssText = 'position:fixed;left:40px;top:20px;width:120px;height:40px;';
      const c = document.createElement('button'); c.id = 'c'; c.textContent = '出界按钮';
      c.style.cssText = 'position:fixed;left:300px;top:10px;width:120px;height:40px;';
      const [d, e, f] = ['推动铜镜照到昙花上。', '推动铜镜，照到<b style="font-size: 24px">3</b>，好。', '<span>绕到镜子后面</span>，推。'].map(text => Object.assign(document.createElement('p'), { innerHTML: text }));
      d.style.cssText = e.style.cssText = f.style.cssText = 'position:fixed;top:100px;margin:0;white-space:nowrap;font:16px/1.5 sans-serif;word-break:keep-all;overflow-wrap:anywhere;';
      e.style.top = '200px';
      f.style.top = '300px';
      document.body.append(a, b, c, d, e, f);
      // 比一行窄一点，末尾就要换行。宽度现量，没装中文字体的电脑上字宽不一样，也照样换
      for (const { style, offsetWidth } of [d, e]) Object.assign(style, { width: offsetWidth - 2 + 'px', whiteSpace: 'normal' });
      Object.assign(f.style, { width: f.firstChild.offsetWidth + 1 + 'px', whiteSpace: 'normal' }); // 半句话刚好占满一行，逗号放不下
    `);
    const out = tempDir(t);
    const report = await playtest(dir, {
      screen: 'phone-small',
      steps: [{ shot: '第一张', layout: true }, { turn: true, seconds: 0.1, shot: '第二张' }, { turn: true, shot: '第三张，名字很长很长很长很长很长很长很长很长很长' }],
      checkLayout: true,
      contactSheet: true,
      out
    });
    assert.equal(report.ok, true);
    const issues = report.runs[0].layout.join('\n');
    assert.match(issues, /出界 #c\(出界按钮\)/);
    assert.match(issues, /重叠 #a\(按钮甲\) × #b\(按钮乙\)/);
    assert.match(issues, /有一行只剩标点 p\(推动铜镜照到昙花上。\)/);
    assert.match(issues, /标点跑到了行首 p\(绕到镜子后面，推。\)/);
    assert.doesNotMatch(issues, /标点.* p\(推动铜镜，/);
    assert.ok(report.sheet && fs.existsSync(report.sheet));
    const { width, height } = jpegSize(report.sheet);
    // 横的 568×320 夹在两张竖的 320×568 中间，正好排成一行，每张上面有一条 26 高的标题，四周隔开 10。截图的宽有时会差一两个像素
    assert.ok(Math.abs(width - (320 + 568 + 320 + 4 * 10)) < 4 && Math.abs(height - (568 + 26 + 2 * 10)) < 4, `${width}×${height}`);
    assert.match(describePlaytest(report), /布局提醒[^]*拼图在/);
  });

  test('电脑滚轮 wheel、手机双指 pinch 与性能采样 perf 正常工作，错用设备时明确报错', async t => {
    const dir = recorder(t, `
      let zoom = 1;
      let wheelEvents = 0;
      let pinchRatio = 1;
      let startDist = 0;
      const dist = ts => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
      window.addEventListener('wheel', e => { wheelEvents += 1; zoom += e.deltaY < 0 ? 0.25 : -0.25; }, { passive: true });
      window.addEventListener('touchstart', e => { if (e.touches.length === 2) startDist = dist(e.touches); }, { passive: true });
      window.addEventListener('touchmove', e => { if (e.touches.length === 2 && startDist > 0) pinchRatio = Number((dist(e.touches) / startDist).toFixed(2)); }, { passive: true });
      const glCanvas = document.createElement('canvas');
      glCanvas.width = 64; glCanvas.height = 64;
      document.body.append(glCanvas);
      const gl = glCanvas.getContext('webgl2') || glCanvas.getContext('webgl');
      if (gl) {
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0.5, -0.5, -0.5, 0.5, -0.5]), gl.STATIC_DRAW);
        const loop = () => { gl.drawArrays(gl.TRIANGLES, 0, 3); requestAnimationFrame(loop); };
        requestAnimationFrame(loop);
      }
      window.__GAME__ = { state: () => ({ zoom, wheelEvents, pinchRatio }) };
    `);

    const desk = await playtest(dir, {
      screen: 'computer',
      collectPerf: true,
      steps: [{ wheel: { deltaY: -240, steps: 4 }, seconds: 0.2, perf: true }],
      out: tempDir(t)
    });
    assert.equal(desk.ok, true, describePlaytest(desk));
    assert.ok(desk.runs[0].state.wheelEvents >= 4, JSON.stringify(desk.runs[0].state));
    assert.ok(desk.runs[0].state.zoom > 1.5, JSON.stringify(desk.runs[0].state));
    assert.ok(desk.runs[0].perf && desk.runs[0].perf.frames > 0 && desk.runs[0].perf.avgFps > 0, JSON.stringify(desk.runs[0].perf));
    assert.ok(desk.runs[0].perf.webgl && desk.runs[0].perf.peakDrawCalls >= 1 && desk.runs[0].perf.peakTriangles >= 1, JSON.stringify(desk.runs[0].perf));
    assert.equal(desk.runs[0].perfSnapshots.length, 1);
    assert.match(describePlaytest(desk), /性能 平均 .* FPS[^]*WebGL/);

    const phone = await playtest(dir, {
      screen: 'phone',
      steps: [{ pinch: { scale: 1.8, distance: 100, steps: 6 }, seconds: 0.2 }],
      out: tempDir(t)
    });
    assert.equal(phone.ok, true, describePlaytest(phone));
    assert.ok(phone.runs[0].state.pinchRatio > 1.5, JSON.stringify(phone.runs[0].state));

    // 错用设备应明确拒绝
    const wrongDesk = await playtest(dir, { screen: 'computer', steps: [{ pinch: { scale: 1.5 } }], out: tempDir(t) });
    assert.equal(wrongDesk.ok, false);
    assert.match(wrongDesk.runs[0].problems.join('\n'), /电脑不支持双指缩放/);
    const wrongPhone = await playtest(dir, { screen: 'phone', steps: [{ wheel: { deltaY: -100 } }], out: tempDir(t) });
    assert.equal(wrongPhone.ok, false);
    assert.match(wrongPhone.runs[0].problems.join('\n'), /手机上没有鼠标滚轮/);
  });

  test('连拍 burst 按间隔连续截帧并自动合成拼图', async t => {
    const dir = recorder(t, `
      const ctx = document.querySelector('canvas').getContext('2d');
      let frame = 0;
      (function loop() {
        frame += 1;
        ctx.fillStyle = '#111';
        ctx.fillRect(0, 0, 300, 200);
        ctx.fillStyle = '#f5a623';
        ctx.fillRect((frame * 6) % 260, 40, 36, 36);
        requestAnimationFrame(loop);
      })();
    `);
    const out = tempDir(t);
    const report = await playtest(dir, {
      screen: 'phone',
      steps: [{ press: 'Space', shot: '斩击', burst: { count: 4, every: 0.08 } }],
      out
    });
    assert.equal(report.ok, true);
    const { shots } = report.runs[0];
    assert.equal(shots.length, 4);
    assert.match(shots[0].name, /^试玩：斩击 1\/4 \(\+\d+ms\)$/);
    assert.match(shots[3].name, /^试玩：斩击 4\/4 \(\+\d+ms\)$/);
    assert.ok(report.sheet && fs.existsSync(report.sheet));
    assert.ok(jpegSize(report.sheet)?.width > 0);
    assert.match(describePlaytest(report), /01\.jpg 试玩：斩击 1\/4[^]*04\.jpg 试玩：斩击 4\/4[^]*拼图在/);
  });

  test('帧率统计 checkFps 能测出正常帧率与卡顿帧，但不判试玩失败', async t => {
    // 故意在按键后连续 3 帧各卡住 80ms，同时改写全局 Map 以确认隔离环境不受干扰
    const dir = recorder(t, `
      window.Map = class {};
      const ctx = document.querySelector('canvas').getContext('2d');
      let tick = 0;
      let jank = false;
      let jankTicks = 0;
      addEventListener('keydown', () => { jank = true; });
      (function loop() {
        tick += 1;
        if (jank && jankTicks < 3) {
          jankTicks += 1;
          const until = performance.now() + 80;
          while (performance.now() < until);
        }
        ctx.fillStyle = '#111';
        ctx.fillRect(0, 0, 300, 200);
        ctx.fillStyle = tick % 2 ? '#59a' : '#f5a623';
        ctx.fillRect(20, 20, 100, 100);
        requestAnimationFrame(loop);
      })();
    `);
    const report = await playtest(dir, {
      screen: 'computer',
      steps: [{ press: 'Space', seconds: 0.7 }],
      checkFps: true,
      out: tempDir(t)
    });
    assert.equal(report.ok, true);
    const { fps } = report.runs[0];
    assert.ok(fps && fps.frames >= 5, JSON.stringify(fps));
    assert.ok(fps.fps > 0 && fps.p50Ms > 0 && fps.p95Ms >= fps.p50Ms && fps.maxMs >= fps.p95Ms, JSON.stringify(fps));
    assert.ok(fps.slowFrames >= 1 && fps.maxMs >= 60, JSON.stringify(fps));
    assert.match(describePlaytest(report), /帧率：\d+(\.\d+)? FPS（共 \d+ 帧，中位 [\d.]+ ms，P95 [\d.]+ ms，最长 [\d.]+ ms，卡顿帧\(>50ms\) \d+）/);

    // 没有步骤（只打开看一眼）时传 checkFps 也能采到帧率；不传 checkFps 时不带 fps 字段
    const quick = await playtest(goodGame, { checkFps: true, out: tempDir(t) });
    assert.equal(quick.ok, true);
    assert.ok(quick.runs[0].fps?.frames >= 5, JSON.stringify(quick.runs[0].fps));
    const plain = await playtest(dir, { screen: 'computer', steps: [{ seconds: 0.1 }], out: tempDir(t) });
    assert.equal(plain.runs[0].fps, undefined);
  });

  test('无字截图 noText 同时隐去 DOM 与 Canvas 2D 文字，步骤级截完即恢复，运行级全程生效', async t => {
    // 故意改写全局 Map 以确认隔离环境注入样式不受干扰；同时验证 measureText 仍返回有效宽度
    const liveDir = recorder(t, `
      window.Map = class {};
      const hud = document.createElement('div');
      hud.id = 'hud';
      hud.style.cssText = 'position:fixed;left:10px;top:210px;padding:8px 16px;background:#111;color:#ff2222;font:700 36px sans-serif';
      hud.textContent = 'HUGE TEXT BANNER';
      document.body.append(hud);
      const ctx = document.querySelector('canvas').getContext('2d');
      ctx.font = 'bold 42px sans-serif';
      const measured = ctx.measureText('SCORE 9999').width;
      (function loop() {
        ctx.fillStyle = '#0d1117';
        ctx.fillRect(0, 0, 300, 200);
        ctx.fillStyle = '#3b82f6';
        ctx.fillRect(10, 10, 40, 40);
        ctx.fillStyle = '#22ff66';
        ctx.fillText('SCORE 9999', 20, 120);
        requestAnimationFrame(loop);
      })();
      window.__GAME__ = { state: () => ({ measured }) };
    `);

    // 1. 步骤级 noText：前后正常截图有字，中间无字截图隐去 DOM 与 Canvas 文字，且不影响 checkLayout
    const stepReport = await playtest(liveDir, {
      screen: 'computer',
      checkLayout: true,
      steps: [
        { seconds: 0.15, shot: '正常前' },
        { seconds: 0.05, shot: '无字中', noText: true },
        { seconds: 0.15, shot: '恢复后' }
      ],
      out: tempDir(t)
    });
    assert.equal(stepReport.ok, true, describePlaytest(stepReport));
    const stepRun = stepReport.runs[0];
    assert.deepEqual(stepRun.shots.map(({ name }) => name), ['试玩：正常前', '试玩：无字中（无字）', '试玩：恢复后']);
    assert.equal(stepRun.noText?.mode, 'step');
    assert.equal(stepRun.noText?.shots, 1);
    assert.ok(stepRun.noText.canvasTextHidden >= 1, JSON.stringify(stepRun.noText));
    assert.ok(stepRun.state.measured > 0);
    const [beforeBuf, maskedBuf, afterBuf] = stepRun.shots.map(({ file }) => fs.readFileSync(file));
    assert.ok(!beforeBuf.equals(maskedBuf), '无字截图应与正常截图有明显像素差异');
    assert.ok(!afterBuf.equals(maskedBuf), '截完后应恢复文字显示');
    assert.ok(maskedBuf.length < beforeBuf.length, '隐去高对比度大字后 JPEG 体积应更小');
    assert.match(describePlaytest(stepReport), /无字截图：共 1 张（按步临时隐去 DOM 文字与实时重绘 Canvas 文字，共拦截 \d+ 次 Canvas 文本绘制；位图字与图片内嵌文字不受影响）/);

    // 2. 运行级 noText：连初始化时只画一次的 Canvas 文字也能拦下，且游戏脚本无法自行关闭
    const onceDir = recorder(t, `
      const ctx = document.querySelector('canvas').getContext('2d');
      ctx.font = 'bold 42px sans-serif';
      const measured = ctx.measureText('ONCE ONLY').width;
      window.__WISHPLAY_NOTEXT__?.set?.(false); // 尝试绕过，运行级下应无效
      ctx.fillStyle = '#0d1117';
      ctx.fillRect(0, 0, 300, 200);
      ctx.fillStyle = '#3b82f6';
      ctx.fillRect(10, 10, 40, 40);
      ctx.fillStyle = '#22ff66';
      ctx.fillText('ONCE ONLY', 20, 120);
      window.__GAME__ = { state: () => ({ measured }) };
    `);
    const normalOnce = await playtest(onceDir, { screen: 'computer', steps: [{ shot: '开局' }], out: tempDir(t) });
    assert.equal(normalOnce.runs[0].noText, undefined);
    const maskedOnce = await playtest(onceDir, { screen: 'computer', noText: true, steps: [{ shot: '开局' }], out: tempDir(t) });
    assert.equal(maskedOnce.ok, true, describePlaytest(maskedOnce));
    assert.equal(maskedOnce.runs[0].shots[0].name, '试玩：开局（无字）');
    assert.equal(maskedOnce.runs[0].noText?.mode, 'run');
    assert.equal(maskedOnce.runs[0].noText?.shots, 1);
    assert.ok(maskedOnce.runs[0].noText.canvasTextHidden >= 1);
    assert.ok(maskedOnce.runs[0].state.measured > 0);
    assert.ok(!fs.readFileSync(normalOnce.runs[0].shots[0].file).equals(fs.readFileSync(maskedOnce.runs[0].shots[0].file)));
  });
});
