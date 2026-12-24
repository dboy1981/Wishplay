// 游戏模板：来源写清楚，关卡走得完，用它们新建的游戏能通过检查，键盘和触屏都能玩。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { checkGame, describeReport, publicFiles } from '../packages/checks/index.js';
import { createGame, templates } from '../packages/projects/index.js';
import { describePlaytest, playtest } from '../packages/projects/playtest.js';
import { readUpstreams } from '../packages/upstreams/index.js';
import { buildMap } from '../templates/2d/src/tiles.js';
import { flag } from '../templates/3d/src/level.js';
import { isOver } from '../templates/3d/src/player.js';
import { Run } from '../templates/3d/src/run.js';
import { Garden } from '../templates/puzzle/src/garden.js';
import { chapters, levels } from '../templates/puzzle/src/levels.js';
import { solve } from '../templates/puzzle/src/solver.js';
import { root, tempDir } from './helpers.js';

const ids = Object.keys(templates);
const files = Object.fromEntries(ids.map(id => [id, publicFiles(path.join(root, 'templates', id))]));
const read = (id, name) => fs.readFileSync(files[id].get(name), 'utf8');

// 官方文件的 SHA-256。升级引擎时，换上新文件，再改这里
const nipplejs = '6539da3ea8457a15e1b251ddd8b418847f8eadaa62bd3a37f141877ff23c4700';
const official = {
  '2d': {
    'vendor/nipplejs.js': nipplejs,
    'vendor/phaser.esm.min.js': '5d4b22d425d03eca0dddca625c1eaf064e0fc531b988f915f8f2ffe485bc98b3'
  },
  '3d': {
    'vendor/nipplejs.js': nipplejs,
    'vendor/three/addons/loaders/GLTFLoader.js': '717f702725ebd3b22b5af22f89695b6389b4e0d9c8b5c30ac2a1031f1ed4a671',
    'vendor/three/addons/utils/BufferGeometryUtils.js': 'fd5a27dce7880979e264b79395d35f123a86835a9ef5b90dc5b4db697abc40c6',
    'vendor/three/addons/utils/SkeletonUtils.js': 'b1632a703206c3d830de9fcbe515696770d04b71a15ee6b50afa6d2c3298c86f',
    'vendor/three/three.core.js': 'd1b39908842386771ba74ea324af1e0e9778f9c3667a95fb2e4bef07038519a7',
    'vendor/three/three.module.js': '39285d39d35cc2200d6f702a4ecdd72289ee905fdc47efee823b3b254221e25d'
  },
  puzzle: {}
};

test('引擎是官方原文件，版本和登记的一样', () => {
  assert.deepEqual(Object.keys(official), ids);
  for (const [id, expected] of Object.entries(official)) {
    const scripts = [...files[id]].filter(([name]) => /^vendor\/.*\.js$/.test(name));
    assert.deepEqual(Object.fromEntries(scripts.map(([name, file]) => [name, createHash('sha256').update(fs.readFileSync(file)).digest('hex')])), expected);
  }
  const { phaser, three } = Object.fromEntries(readUpstreams().map(({ id, version }) => [id, version.replace(/^\D+/, '')]));
  assert.equal(JSON.parse(read('2d', 'game.json')).engine, `phaser@${phaser}`);
  assert.equal(JSON.parse(read('3d', 'game.json')).engine, `three@0.${three}.0`);
  assert.equal(JSON.parse(read('puzzle', 'game.json')).engine, undefined);
  assert.ok(read('2d', 'vendor/phaser.esm.min.js').includes(`VERSION:"${phaser}"`));
  assert.ok(read('3d', 'vendor/three/three.core.js').includes(`REVISION = '${three}'`));
});

test('几个模板共用的文件一模一样', () => {
  for (const name of ['LICENSE', 'src/boot.js', 'src/shell.js', 'src/style.css']) {
    for (const id of ids) assert.equal(read(id, name), read('2d', name), `${id} ${name}`);
  }
  for (const name of ['src/controls.js', 'vendor/nipplejs.LICENSE']) assert.equal(read('2d', name), read('3d', name), name); // 解谜的不用摇杆
});

test('每个素材和引擎文件都写了来源，没有多写也没有漏写', () => {
  for (const id of ids) {
    const names = [...files[id].keys()].filter(name => /^(assets|vendor)\//.test(name));
    const credits = JSON.parse(read(id, 'credits.json'));
    const covers = (listed, name) => listed.endsWith('/') ? name.startsWith(listed) : name === listed;
    for (const name of names) assert.equal(credits.filter(credit => credit.files.some(listed => covers(listed, name))).length, 1, `${id} ${name}`);
    const { license } = JSON.parse(read(id, 'game.json'));
    for (const credit of credits) {
      for (const listed of credit.files) assert.ok(names.some(name => covers(listed, name)), `${id} ${listed}`);
      assert.ok(credit.name && credit.author && credit.changes && URL.canParse(credit.source), JSON.stringify(credit));
      assert.equal(credit.license, credit.files[0].startsWith('assets/') ? license.assets : 'MIT');
    }
  }
});

test('说明里提到的文件都在', () => {
  for (const id of ids) {
    for (const doc of ['AGENTS.md', 'README.md']) {
      const mentioned = [...read(id, doc).matchAll(/`([\w./-]+(?:\/|\.(?:js|json|css|html|md|png)))`/g)].map(([, name]) => name);
      assert.ok(mentioned.length, `${id} ${doc}`);
      for (const name of mentioned) {
        assert.ok(['', 'src/', 'assets/'].some(folder => [...files[id].keys()].some(file => name.endsWith('/') ? file.startsWith(folder + name) : file === folder + name)), `${id}/${doc} 提到了 ${name}`);
      }
    }
  }
});

test('2D 地图：有八盏灯；写错了会说出在哪一格', () => {
  assert.equal(buildMap().lamps.length, 8);
  const map = row => buildMap(['######', row, '######']);
  assert.equal(map('#@hL.#').lamps.length, 1);
  for (const [row, expected] of [
    ['#@hL#', '地图第 2 行有 5 格，第 1 行有 6 格，要一样长'],
    ['#@h?L#', '地图第 2 行第 4 格的 ? 没有写是什么'],
    ['#@hLH#', '地图第 2 行第 5 格的 H 伸到了地图外面，它宽 4 格、高 3 格'],
    ['#.hL.#', '地图里没有 @'],
    ['#@hL..', '地图第 2 行第 6 格在最外面一圈，要写成走不过去的 #'],
    ['#@h#L#', '地图第 2 行第 5 格的灯走不到']
  ]) assert.throws(() => map(row), { message: expected });
});

// 从一块浮台出发，等 wait 秒，往目标走。走到边上，或者走了 lead 秒就跳，往下落时可以再跳一次。做到了返回 true
function tryOnce(from, target, done, { wait, lead, twice }) {
  const run = new Run();
  const { player, solids } = run;
  player.place(solids[from]);
  player.ground = solids[from];
  let jumped = false;
  while (run.time < wait + 4 && !run.falls) {
    const { x, z } = target(run);
    const far = Math.hypot(x - player.x, z - player.z);
    const going = run.time >= wait && far > 0.05;
    const want = { x: going ? (x - player.x) / far : 0, y: going ? (z - player.z) / far : 0, jump: false };
    if (!player.ground) want.jump = twice && player.vy < 0 && player.airJumps > 0;
    else if (going) want.jump = (!jumped && run.time >= wait + lead) || !isOver(player.ground, { x: player.x + want.x * 0.2, z: player.z + want.y * 0.2 });
    jumped ||= want.jump;
    run.step(1 / 60, want);
    if (done(run)) return true;
  }
  return false;
}

test('3D 关卡：从起点一路跳得到终点，12 枚金币都捡得到', () => {
  const { solids, coins } = new Run();
  const reached = new Set([0]);
  const waits = Array.from({ length: 15 }, (_, i) => i / 2); // 会动的浮台走一个来回要 7 秒，早点走晚点走都试试

  // 从 from 能不能做到。不同的走法和跳法都试一遍，有一种行就算
  function can(from, target, done) {
    const goal = target({ solids, coins });
    if (Math.hypot(solids[from].x - goal.x, solids[from].z - goal.z) > 16) return false; // 太远的不用试
    return (solids[from].to || goal.to ? waits : [0]).some(wait => [Infinity, 0, 0.2, 0.4, 0.6].some(lead => [false, true].some(twice => tryOnce(from, target, done, { wait, lead, twice }))));
  }
  for (const from of reached) { // 新到的浮台会接着往下试
    solids.forEach((_, to) => {
      if (!reached.has(to) && can(from, run => run.solids[to], run => run.player.ground === run.solids[to])) reached.add(to);
    });
  }
  const last = solids.length - 1;
  assert.ok(reached.has(last), '到不了最后一块浮台');
  assert.ok(can(last, () => ({ x: flag[0], z: flag[2] }), run => run.state.won), '摸不到旗子');
  assert.deepEqual(coins.map((_, i) => [...reached].some(from => can(from, run => run.coins[i], run => run.coins[i].takenAt !== null))), Array(12).fill(true));
});

test('解谜关卡：每一关都解得开，最少步数写对了，照着解法走真的过关', () => {
  assert.equal(new Set(levels.map(({ name }) => name)).size, levels.length); // 过关记录按名字存
  assert.deepEqual(chapters.flatMap(({ from, to }) => levels.slice(from, to)), levels);
  for (const { name, rows, least } of levels) {
    const garden = new Garden(rows);
    assert.equal(garden.won, false, name);
    const { path: way } = solve(garden);
    assert.equal(way?.length, least, name);
    const seen = [];
    for (const to of way) {
      seen.push(garden.rows.join());
      assert.ok(garden.step(to), name);
    }
    assert.equal(garden.won, true, name); // 求解和规则是两份代码，这里对上了才算
    for (const before of seen.reverse()) { // 一步一步撤销，每一步都和原来一样
      garden.undo();
      assert.equal(garden.rows.join(), before, name);
    }
    assert.deepEqual([garden.undo(), garden.steps, garden.rows], [false, 0, rows]);
  }
});

test('解谜规则：推镜子、转镜、水晶；关卡写错了会说出在哪一格', () => {
  const look = (rows, ...ways) => {
    const garden = new Garden(rows);
    const events = ways.map(to => garden.step(to));
    return [events, garden.lit.size, garden.rows.slice(1, -1).join(' ')];
  };
  const [up, right, down, left] = [0, 1, 2, 3];
  assert.deepEqual(look(['##v###', '#@/.*#', '#....#', '######'], right), [['push'], 0, '#.@/*# #....#']);
  assert.deepEqual(look(['##v###', '#@/.*#', '#*...#', '######'], right, right), [['push', ''], 0, '#.@/*# #*...#']); // 花挡着，推不动
  assert.deepEqual(look(['######', '>.z.*#', '#.@..#', '#.*..#', '######'], up), [['turn'], 1, '>.n.*# #.@..# #.*..#']); // 碰一下转一面，兔子不动
  assert.deepEqual(look(['######', '>.N.*#', '#....#', '#@*..#', '######']), [[], 2, '>.N.*# #....# #@*..#']); // 一半拐弯，一半穿过去
  assert.deepEqual(look(['######', '>.~.*#', '#.@..#', '######'], up, down, left), [['', '', 'walk'], 1, '>.~.*# #@...#']); // 光过得了水，兔子过不了
  assert.equal(solve(new Garden(['######', '>...@#', '#\\..*#', '######'])).path, null); // 镜子推不出墙角
  const map = (...rows) => new Garden(['#v###', ...rows, '#####']);
  for (const [rows, expected] of [
    [['#@.*'], '第 2 行有 4 格，第 1 行有 5 格，要一样长'],
    [['#@?*#'], '第 2 行第 3 格的 ? 没有写是什么'],
    [['#@.*.'], '第 2 行第 5 格的 . 在最外面一圈，要写成 # 或者月亮'],
    [['#@v*#'], '第 2 行第 3 格的 v 是月亮，要写在最外面一圈'],
    [['#..*#'], '没有兔子 @'],
    [['#@..#'], '没有昙花 *']
  ]) assert.throws(() => map(...rows), { message: expected });
  assert.throws(() => new Garden(['####', '#@*#', '####']), /^Error: 没有月亮/);
});

// 在游戏页面里运行：数字都换成两位数，提示换成最长的一句，最后打开的面板写着新纪录
function fill() {
  const long = {
    time: '12:34', result: '123.4', best: '比上次最快的 145.6 秒还快！',
    name: '月满西楼', title: '花开得正好', rate: '最少 28 步。走得越省，月亮越圆。', next: '回到第一关', full: '已经有 24 轮满月，一共 24 关'
  };
  for (const item of document.querySelectorAll('[data-show]')) item.textContent = long[item.dataset.show] ?? '12';
  document.getElementById('say').textContent = '影子追来了！躲到灯旁边，或者冲刺穿过去';
}

// 在游戏页面里运行：看得见的文字和按钮有没有伸到屏幕外面、互相压住，按钮够不够大
function findMess() {
  const visible = (root, selector) => [...root?.querySelectorAll(selector) ?? []].filter(item => item.checkVisibility());
  const panel = [...document.querySelectorAll('dialog[open]')].at(-1);
  return [visible(document, '#hud > *, #say, #action, #tools button'), visible(panel, 'h1, h2, h3, p, button')].flatMap(items => {
    const boxes = items.map(item => ({ name: item.ariaLabel || item.textContent.trim(), button: item.matches('button'), ...item.getBoundingClientRect().toJSON() }));
    return boxes.flatMap(({ name, button, left, top, right, bottom, width, height }, i) => [
      ...left < 0 || top < 0 || right > innerWidth || bottom > innerHeight ? [`${name} 伸到屏幕外面`] : [],
      ...button && Math.min(width, height) < 43.9 ? [`${name} 太小`] : [],
      ...boxes.slice(i + 1).filter(other => left < other.right && other.left < right && top < other.bottom && other.top < bottom).map(other => `${name} 压住 ${other.name}`)
    ]);
  });
}

// 一条一条跑：没有显卡的电脑同时画两个游戏，整台机器都会停住
describe('新建的游戏', () => {
  // 没有显卡的电脑一秒只有几帧，所以步骤里都写等到什么结果，不数时间
  for (const template of ids) {
    test(`${template.toUpperCase()}：照自带的步骤，键盘和触屏都能玩`, { timeout: 180_000 }, async t => {
      const report = await playtest(createGame(path.join(tempDir(t), '试玩'), { template, title: '试玩', author: 'octocat' }), { out: tempDir(t) });
      assert.equal(report.ok, true, describePlaytest(report));
      assert.deepEqual(report.runs.map(({ screen }) => screen), ['computer', 'phone']);
    });
  }

  for (const template of ids) {
    test(`${template.toUpperCase()}：小屏手机横着竖着都摆得下，暂停时收起动作按钮`, async t => {
      const game = createGame(path.join(tempDir(t), '试玩'), { template, title: '试玩', author: 'octocat' });
      const page = read(template, 'index.html');
      const look = [{ run: `(${fill})()` }, { run: `(${findMess})()` }, { turn: true, run: `(${findMess})()` }, { turn: true }];
      const open = panel => ({ run: `document.getElementById('${panel}').showModal()` });
      const panels = [...page.matchAll(/<dialog id="(won|lost)"/g)].map(([, id]) => id);
      const action = page.includes('id="action"') ? "document.querySelector('#action').checkVisibility()" : null; // 解谜的没有动作按钮
      const picker = page.includes('id="levels"') ? [{ tap: '#paused [data-do=levels]' }, ...look, { tap: '#levels [data-do=back]' }] : [];
      const report = await playtest(game, { screen: 'phone-small', out: tempDir(t), steps: [
        { until: "state.phase === 'ready'" }, ...look,
        { tap: '#start button', until: `state.phase === 'playing' && ${action ?? true}` }, ...look,
        { tap: '[data-do=pause]', until: `state.phase === 'paused' && !${action ?? false}` }, ...look, ...picker,
        ...panels.flatMap(panel => [open(panel), ...look])
      ] });
      assert.equal(report.ok, true, describePlaytest(report));
      const { returned } = report.runs[0];
      assert.equal(returned.length, 2 * (3 + panels.length + (picker.length ? 1 : 0)));
      assert.deepEqual(returned.flatMap(({ value }) => value), []);
    });
  }

  test('2D：画布跟着窗口变大变小，不露出地图外面；看得到整张地图；上一局的提示不留到下一局', async t => {
    const game = createGame(path.join(tempDir(t), '试玩'), { template: '2d', title: '试玩', author: 'octocat' });
    // 又窄又长的，和放大倍数正好是 1 的
    const windows = [[300, 900], [340, 300], [330, 340]].map(([width, height]) => ({
      run: `Object.assign(document.getElementById('game').style, { inset: '0 auto auto 0', width: '${width}px', height: '${height}px' }); undefined`,
      until: `(canvas => canvas.clientWidth === ${width} && canvas.clientHeight === ${height} && canvas.width <= 40 * 16 && canvas.height <= 36 * 16)(document.querySelector('#game canvas'))`
    }));
    const report = await playtest(game, { screen: 'computer', out: tempDir(t), steps: [
      { until: "state.phase === 'ready'" }, ...windows,
      { press: 'Enter', until: "document.querySelector('#say').classList.contains('on')" },
      { press: 'Escape', until: "state.phase === 'paused'" },
      { tap: '#paused [data-do=start]', until: "state.phase === 'playing' && !document.querySelector('#say').classList.contains('on')", seconds: 1 },
      { run: 'window.__GAME__.overview()', until: 'document.body.children.length === 1' }
    ] });
    assert.equal(report.ok, true, describePlaytest(report));
  });

  test('解谜：选关、撤销、重来、提示都能用，点了按钮再按空格不会又按一次', async t => {
    const game = createGame(path.join(tempDir(t), '试玩'), { template: 'puzzle', title: '试玩', author: 'octocat' });
    const report = await playtest(game, { screen: 'computer', out: tempDir(t), steps: [
      { until: "state.phase === 'ready'" },
      { tap: '#start [data-do=levels]', until: "document.querySelectorAll('#levels .list button:not(:disabled)').length === 3" }, // 没过关时先开三关
      { press: 'ArrowRight' },
      { press: 'Enter', until: "state.phase === 'playing' && state.level === 2" }, // 方向键选第二关
      { press: 'ArrowLeft', until: 'state.steps === 1' },
      { press: 'ArrowDown', until: 'state.steps === 2' },
      { tap: '#tools [data-do=undo]', until: 'state.steps === 1' },
      { press: 'Space', seconds: 0.3, run: 'window.__GAME__.state().steps' },
      { press: 'KeyR', until: 'state.steps === 0' },
      { tap: '#tools [data-do=hint]', until: 'state.hint === 2' }, // 箭头指着下边
      { press: 'ArrowDown', until: 'state.steps === 1 && state.hint === null' },
      { press: 'Escape', until: "state.phase === 'paused'" },
      { tap: '#paused [data-do=levels]', until: "document.querySelector('#levels').open" },
      { press: 'KeyP' }, // 开着选关时不会偷偷继续
      { press: 'Escape', until: "!document.querySelector('#levels').open && state.phase === 'paused'" },
      { press: 'Escape', until: "state.phase === 'playing'" },
      { run: `const { play } = await import('./tests/bot.js'); await play({ by: 'tap', to: 2 })`, seconds: 60 },
      { until: "state.phase === 'over' && state.solved === 1" }
    ] });
    assert.equal(report.ok, true, describePlaytest(report));
    assert.deepEqual(report.runs[0].returned.map(({ value }) => value), [1, ['2 绕廊 5/5']]);
  });

  for (const template of ['2d', 'puzzle']) {
    test(`${template.toUpperCase()}：写了作者就能通过全部检查`, async t => {
      const report = await checkGame(createGame(path.join(tempDir(t), '新游戏'), { template, title: '新游戏', author: 'octocat' }));
      assert.equal(report.summary, '9 项检查全部通过。', describeReport(report));
    });
  }

  test('3D：没写作者时，只差这一项', async t => {
    const report = await checkGame(createGame(path.join(tempDir(t), 'New Game'), { template: '3d', title: 'New Game' }));
    const { results } = report;
    assert.deepEqual(results.filter(({ status }) => status !== 'passed').map(({ id, problems }) => [id, problems]), [
      ['license', ['还没有写作者：把 game.json 的 publishers 和 LICENSE 里的 your-github-name 换成作者的 GitHub 用户名']]
    ], describeReport(report));
  });
});
