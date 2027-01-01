// 游戏模板：来源写清楚，关卡走得完，用它们新建的游戏能通过检查，键盘和触屏都能玩。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkGame, checkPackage, describeReport, publicFiles } from '../packages/checks/index.js';
import { createGame, templates } from '../packages/projects/index.js';
import { describePlaytest, playtest } from '../packages/projects/playtest.js';
import { readUpstreams } from '../packages/upstreams/index.js';
import { buildMap } from '../templates/2d/src/tiles.js';
import { flag } from '../templates/3d/src/level.js';
import { isOver, rules } from '../templates/3d/src/player.js';
import { Run } from '../templates/3d/src/run.js';
import { Garden } from '../templates/puzzle/src/garden.js';
import { chapters, levels } from '../templates/puzzle/src/levels.js';
import { solve } from '../templates/puzzle/src/solver.js';
import { buildChart, checkChart } from '../templates/rhythm/src/chart.js';
import { songs } from '../templates/rhythm/src/songs.js';
import { towers as defenseTowers } from '../templates/defense/src/balance.js';
import { run as simulate, ways } from '../templates/defense/tests/simulate.mjs';
import { root, tempDir } from './helpers.js';

const { speed } = rules; // 3D 模板里人跑多快
const ids = Object.keys(templates);
const files = Object.fromEntries(ids.map(id => [id, publicFiles(path.join(root, 'templates', id))]));
const read = (id, name) => fs.readFileSync(files[id].get(name), 'utf8');

// 官方文件的 SHA-256。升级引擎时，换上新文件，再改这里
const nipplejs = '6539da3ea8457a15e1b251ddd8b418847f8eadaa62bd3a37f141877ff23c4700';
const phaserFile = '5d4b22d425d03eca0dddca625c1eaf064e0fc531b988f915f8f2ffe485bc98b3';
const official = {
  blank: {},
  '2d': {
    'vendor/nipplejs.js': nipplejs,
    'vendor/phaser.esm.min.js': phaserFile
  },
  '3d': {
    'vendor/nipplejs.js': nipplejs,
    'vendor/three/addons/controls/OrbitControls.js': '8801a6fbfe0775849c8f2abb0708c102517168520a777ee91c7770d8fa03de01',
    'vendor/three/addons/libs/meshopt_decoder.module.js': '09052bd8176290a56cc8fadae456c8a42b62d4d686f3d470aa78b368cf986e47',
    'vendor/three/addons/loaders/GLTFLoader.js': '717f702725ebd3b22b5af22f89695b6389b4e0d9c8b5c30ac2a1031f1ed4a671',
    'vendor/three/addons/utils/BufferGeometryUtils.js': 'fd5a27dce7880979e264b79395d35f123a86835a9ef5b90dc5b4db697abc40c6',
    'vendor/three/addons/utils/SkeletonUtils.js': 'b1632a703206c3d830de9fcbe515696770d04b71a15ee6b50afa6d2c3298c86f',
    'vendor/three/three.core.js': 'd1b39908842386771ba74ea324af1e0e9778f9c3667a95fb2e4bef07038519a7',
    'vendor/three/three.module.js': '39285d39d35cc2200d6f702a4ecdd72289ee905fdc47efee823b3b254221e25d'
  },
  puzzle: {},
  defense: { 'vendor/phaser.esm.min.js': phaserFile },
  rhythm: {}
};

test('引擎是官方原文件，版本和登记的一样', () => {
  assert.deepEqual(Object.keys(official), ids);
  for (const [id, expected] of Object.entries(official)) {
    const scripts = [...files[id]].filter(([name]) => /^vendor\/.*\.js$/.test(name));
    assert.deepEqual(Object.fromEntries(scripts.map(([name, file]) => [name, createHash('sha256').update(fs.readFileSync(file)).digest('hex')])), expected);
  }
  const { phaser, three } = Object.fromEntries(readUpstreams().map(({ id, version }) => [id, version.replace(/^\D+/, '')]));
  const engines = { blank: undefined, '2d': `phaser@${phaser}`, '3d': `three@0.${three}.0`, puzzle: undefined, defense: `phaser@${phaser}`, rhythm: undefined };
  for (const id of ids) assert.equal(JSON.parse(read(id, 'game.json')).engine, engines[id], id);
  assert.ok(read('2d', 'vendor/phaser.esm.min.js').includes(`VERSION:"${phaser}"`));
  assert.ok(read('3d', 'vendor/three/three.core.js').includes(`REVISION = '${three}'`));
});

test('几个模板共用的文件一模一样', () => {
  for (const name of ['LICENSE', 'src/boot.js', 'src/shell.js', 'src/style.css']) {
    for (const id of ids) assert.equal(read(id, name), read('2d', name), `${id} ${name}`);
  }
  for (const name of ['src/controls.js', 'vendor/nipplejs.LICENSE']) assert.equal(read('2d', name), read('3d', name), name); // 只有这两个用摇杆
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

test('3D 碰撞：照手感手册的办法用最高速度撞砖块 10 次，一次都不穿；快得离谱时数得出来', async () => {
  const manual = fs.readFileSync(path.join(root, 'skills/make-wishplay-game/references/feel-and-camera.md'), 'utf8');
  const [, code] = manual.match(/```js\n([^]*?)```/);
  const player = pathToFileURL(path.join(root, 'templates/3d/src/player.js')).href;
  const { countThrough } = await import(`data:text/javascript,${encodeURIComponent(code.replace('../src/player.js', player))}`);
  for (const frame of [1 / 60, 1 / 30, 0.1]) assert.equal(countThrough(speed, frame), 0, `一帧 ${frame} 秒`);
  assert.equal(countThrough(400), 10);
  assert.equal(rules.speed, speed);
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

test('塔防难度：搭配着摆守得住，只用一种塔、什么都不摆都守不住；关掉灯笼减速会明显崩盘', () => {
  const seeds = [1, 2, 3, 4, 5];
  for (const seed of seeds) {
    const { over, fu } = simulate(ways['搭配，位置挑好'], seed);
    assert.equal(over, 'won', `第 ${seed} 局`);
    assert.ok(fu >= 6, `第 ${seed} 局剩 ${fu} 个福`);
    for (const way of ['只摆爆竹', '只摆灯笼', '只摆铜锣', '只摆烟花', '什么都不摆']) assert.equal(simulate(ways[way], seed).over, 'lost', `${way}，第 ${seed} 局`);
  }
  const savedSlow = defenseTowers.lantern.levels.map(level => level.slow);
  try {
    for (const level of defenseTowers.lantern.levels) level.slow = 0;
    const ablatedWins = seeds.filter(seed => simulate(ways['搭配，位置挑好'], seed).over === 'won').length;
    assert.ok(ablatedWins < seeds.length, `关掉灯笼减速后仍赢了 ${ablatedWins}/${seeds.length} 局`);
  } finally {
    defenseTowers.lantern.levels.forEach((level, i) => { level.slow = savedSlow[i]; });
  }
});

test('节奏曲谱：写错了会说出在哪一首第几句第几小节，手指来不及也会说', () => {
  const song = (line, more) => ({ ...songs[0], title: '试', intro: '1', lines: [{ chords: '1', notes: '1 2 3 4', lanes: '1234', words: '一二三四', ...line }], ...more });
  assert.deepEqual(buildChart(song()).drops.map(({ lane, letter }) => [lane, letter.word]), [[0, '一'], [1, '二'], [2, '三'], [3, '四']]);
  for (const [line, expected] of [
    [{ notes: '1 2 3' }, /^《试》第 1 句第 1 小节：一共 3 拍，要凑满 4 拍$/],
    [{ notes: '1 2 9 4' }, /第 1 小节：看不懂 9$/],
    [{ notes: '1 2 3 4 | 1 2 3', chords: '1 | 1' }, /第 2 小节：一共 3 拍/],
    [{ lanes: '123' }, /有 4 滴雨，lanes 写了 3 个$/],
    [{ lanes: '1235' }, /lanes 只能写 1 到 4$/],
    [{ words: '一二三' }, /要点 4 次，words 写了 3 个字$/],
    [{ chords: '1 | 1' }, /chords 有 2 小节，notes 有 1 小节$/]
  ]) assert.throws(() => buildChart(song(line)), { message: expected });
  const [tight] = checkChart(buildChart(song({ notes: '1= 2= 3= 4= 1 2 3', lanes: '1111234', words: undefined })));
  assert.match(tight, /第 1 片荷叶：离上一滴只有 \d+ 毫秒$/);
});

test('节奏：曲谱、判定、音准和毛笔字，自带的核对都过；换了名字，会说缺哪几个毛笔字', t => {
  const check = dir => spawnSync(process.execPath, [path.join(dir, 'tests', 'check.mjs')], { encoding: 'utf8' });
  const good = check(path.join(root, 'templates', 'rhythm'));
  assert.equal(good.status, 0, good.stdout + good.stderr);
  const bad = check(createGame(path.join(tempDir(t), '新曲'), { template: 'rhythm', title: '星星' }));
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /✗ 毛笔字体里的字够用[^]*缺 星。/);
});

// 在游戏页面里运行：数字都换成最长的，提示换成最长的一句，最后打开的面板写着新纪录
function fill() {
  const long = {
    time: '12:34', result: '123.4', best: '一个都没丢，年兽明年怕是不敢来了。',
    name: '月满西楼', title: '花开得正好', rate: '最少 28 步。走得越省，月亮越圆。', next: '回到第一关', full: '已经有 24 轮满月，一共 24 关',
    coins: '1234', wave: '第 12/12 波', praise: '红红火火！', advice: '放跑的多半是铁壳。爆竹打不动它，用烟花炸，旁边点上灯笼。',
    combo: '201', longest: '201', accuracy: '100%', nudge: '+280 毫秒', flowers: '开了五朵荷花', drift: '你平均点晚了 280 毫秒，多半是蓝牙耳机慢了。外放更跟手。'
  };
  for (const item of document.querySelectorAll('[data-show]')) item.textContent = long[item.dataset.show] ?? '12';
  document.getElementById('say').textContent = '影子追来了！躲到灯旁边，或者冲刺穿过去';
}

// 在游戏页面里运行：看得见的文字和按钮有没有伸到屏幕外面、互相压住，按钮够不够大
function findMess() {
  const visible = (root, selector) => [...root?.querySelectorAll(selector) ?? []].filter(item => item.checkVisibility());
  const panel = [...document.querySelectorAll('dialog[open]')].at(-1);
  return [visible(document, '#hud > *, #say, #action, #tools button, #bar button, #side button'), visible(panel, 'h1, h2, h3, p, button')].flatMap(items => {
    const boxes = items.map(item => ({ name: item.ariaLabel || item.textContent.trim(), button: item.matches('button'), ...item.getBoundingClientRect().toJSON() }));
    return boxes.flatMap(({ name, button, left, top, right, bottom, width, height }, i) => [
      ...left < 0 || top < 0 || right > innerWidth || bottom > innerHeight ? [`${name} 伸到屏幕外面`] : [],
      ...button && Math.min(width, height) < 43.9 ? [`${name} 太小`] : [],
      ...boxes.slice(i + 1).filter(other => left < other.right && other.left < right && top < other.bottom && other.top < bottom).map(other => `${name} 压住 ${other.name}`)
    ]);
  });
}

// 在页面里数一秒能画几帧
const countFrames = `await new Promise(done => {
  let frames = 0;
  const start = performance.now();
  requestAnimationFrame(function count(now) {
    if (now - start > 1000) return done(frames);
    frames += 1;
    requestAnimationFrame(count);
  });
})`;

// 一条一条跑：没有显卡的电脑同时画两个游戏，整台机器都会停住
describe('新建的游戏', () => {
  // 没有显卡的电脑一秒只有几帧，所以步骤里都写等到什么结果，不数时间
  for (const template of ids) {
    test(`${template.toUpperCase()}：照自带的步骤，键盘和触屏都能玩`, { timeout: 180_000 }, async t => {
      const game = createGame(path.join(tempDir(t), '试玩'), { template, title: '试玩', author: 'octocat' });
      const start = performance.now();
      const report = await playtest(game, { out: tempDir(t) });
      const used = Math.round((performance.now() - start) / 1_000);
      assert.equal(report.ok, true, describePlaytest(report));
      assert.deepEqual(report.runs.map(({ screen }) => screen), ['computer', 'phone']);
      // 智能体不写 seconds 时，playtest 工具一共只给 45 秒，自带的步骤要玩得完。画得慢的电脑不算
      if (used <= 45) return;
      const frames = await playtest(game, { screen: 'computer', out: tempDir(t), steps: [{ run: countFrames }] });
      const [{ value }] = frames.runs[0].returned;
      assert.ok(value < 50, `自带的步骤用了 ${used} 秒，这台电脑一秒能画 ${value} 帧，不是画得慢`);
      t.diagnostic(`用了 ${used} 秒，超过 45 秒：这台电脑一秒只能画 ${value} 帧`);
    });
  }

  for (const template of ids) {
    test(`${template.toUpperCase()}：小屏手机横着竖着都摆得下；滑完画面马上点得到暂停，暂停时收起动作按钮`, async t => {
      const game = createGame(path.join(tempDir(t), '试玩'), { template, title: '试玩', author: 'octocat' });
      const page = read(template, 'index.html');
      const measure = `(${fill})(); (${findMess})()`; // 填完马上量，不等游戏把字换掉
      const look = [{ run: measure }, { turn: true, run: measure }, { turn: true }];
      const open = panel => ({ run: `document.getElementById('${panel}').showModal()` });
      const panels = [...page.matchAll(/<dialog id="(won|lost|over)"/g)].map(([, id]) => id);
      const action = page.includes('id="action"') ? "document.querySelector('#action').checkVisibility()" : null; // 只有 2D 和 3D 的有动作按钮
      const picker = page.includes('id="levels"') ? [{ tap: '#paused [data-do=levels]' }, ...look, { tap: '#levels [data-do=back]' }] : [];
      const unsplit = "[...document.querySelectorAll('dialog p')].filter(p => /[，。！？；：、]./.test(p.textContent) && !p.querySelector('wbr')).map(p => p.textContent)"; // 标点后面没有放可以换行的记号，iPhone 上会从词中间断开
      const report = await playtest(game, { screen: 'phone-small', out: tempDir(t), steps: [
        { until: "state.phase === 'ready'", run: unsplit }, ...look,
        { tap: '#start button', until: `state.phase === 'playing' && ${action ?? true}` }, ...look,
        // 画面上的手指要归游戏管，不然手指滑完一松开，Chrome 以为页面还在滑，点按钮没有反应。Mac 上的 Chrome 不这样，所以先问一声
        { run: "document.getElementById('game').dispatchEvent(new Event('touchstart', { cancelable: true })) ? ['滑完画面马上点按钮，没有反应'] : []" },
        { drag: ['160,200', '220,200'], seconds: 0 },
        { tap: '[data-do=pause]', until: `state.phase === 'paused' && !${action ?? false}` }, ...look, ...picker,
        ...panels.flatMap(panel => [open(panel), ...look])
      ] });
      assert.equal(report.ok, true, describePlaytest(report));
      const { returned } = report.runs[0];
      assert.equal(returned.length, 2 + 2 * (3 + panels.length + (picker.length ? 1 : 0)));
      assert.deepEqual(returned.flatMap(({ value }) => value), []);
    });
  }

  test('塔防：小屏手机横着竖着，摆塔和升级的菜单都摆得下', async t => {
    const game = createGame(path.join(tempDir(t), '试玩'), { template: 'defense', title: '试玩', author: 'octocat' });
    const look = [{ run: `(${findMess})()` }, { turn: true, run: `(${findMess})()` }, { turn: true }];
    const act = (name, detail, until) => ({ run: `const { village } = await import('./src/main.js'); village.siege.coins = 1234; village.act('${name}', ${detail}); null`, until });
    const report = await playtest(game, { screen: 'phone-small', out: tempDir(t), steps: [
      { until: "state.phase === 'ready'" },
      { tap: '#start button', until: "state.phase === 'playing' && state.chosen === null" }, // 按了开始，下一帧才摆好新的一局，这之前选石台不算数
      act('pick', 'village.siege.spots[4]', "[...document.querySelectorAll('.card')].every(card => card.checkVisibility() && !card.getAnimations().length)"), ...look, // 等卡片升上来停稳
      act('build', "'cracker'", "document.querySelector('#manage').checkVisibility() && state.spots[4].level === 1"), ...look,
      act('upgrade', null, 'state.spots[4].level === 2'), act('upgrade', null, 'state.spots[4].level === 3'), ...look
    ] });
    assert.equal(report.ok, true, describePlaytest(report));
    assert.deepEqual(report.runs[0].returned.flatMap(({ value }) => value ?? []), []);
  });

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

  test('空白：没有换掉简介就不通过，换掉以后全部通过', async t => {
    const dir = createGame(path.join(tempDir(t), '新游戏'), { template: 'blank', title: '新游戏', author: 'octocat' });
    const { results } = await checkGame(dir);
    assert.deepEqual(results.find(({ id }) => id === 'manifest').problems, ['summary：还是空白起点里的那句话，请换成这个游戏自己的简介']);
    const file = path.join(dir, 'game.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), summary: { zh: '猜妖怪想买什么' } }));
    const report = await checkGame(dir);
    assert.equal(report.summary, '9 项检查全部通过。', describeReport(report));
  });

  test('空白：计时不会倒着走，这一局结束以后按键不再算数', async t => {
    const dir = createGame(path.join(tempDir(t), '新游戏'), { template: 'blank', title: '新游戏' });
    const main = path.join(dir, 'src', 'main.js');
    fs.appendFileSync(main, "\nwindow.finish = () => { game.pause(); shell.over('over', { result: '1:05' }); };\n");
    const game = path.join(dir, 'src', 'game.js');
    fs.writeFileSync(game, fs.readFileSync(game, 'utf8').replace('last = performance.now();', 'last = performance.now() + 1000;')); // 第一帧的时刻比开始还早
    const report = await playtest(dir, { screen: 'computer', out: tempDir(t), steps: [
      { until: "state.phase === 'ready'" },
      { press: 'Enter', until: "state.phase === 'playing'" },
      { until: 'state.time > 0', run: "document.querySelector('#hud [data-show=time]').textContent" },
      { press: 'ArrowUp', until: 'state.inputs === 1' },
      { run: 'finish()', until: "state.phase === 'over'" },
      { press: 'ArrowUp', until: 'state.inputs === 1' },
      { tap: '#over button', until: "state.phase === 'playing' && state.inputs === 0" }
    ] });
    assert.equal(report.ok, true, describePlaytest(report));
    assert.equal(report.runs[0].returned[0].value, '0:00');
  });

  test('空白：按着和拖动都读得到，拖动不算点，打字和暂停键不算操作', async t => {
    const dir = createGame(path.join(tempDir(t), '新游戏'), { template: 'blank', title: '新游戏' });
    const game = path.join(dir, 'src', 'game.js');
    fs.writeFileSync(game, fs.readFileSync(game, 'utf8').replace('return { ...state }', 'return { ...state, held: [...input.held], finger: input.finger }'));
    const report = await playtest(dir, { screen: 'phone', out: tempDir(t), steps: [
      { until: "state.phase === 'ready'" },
      { tap: '#start button', until: "state.phase === 'playing'" },
      { hold: 'ArrowLeft', until: "state.held[0] === 'ArrowLeft' && state.inputs === 1" },
      { drag: ['100,300', '200,300'], until: 'state.held.length === 0 && state.finger?.x === 200 && state.finger.startX === 100' },
      { until: 'state.finger === null && state.inputs === 1' },
      { tap: '100,300', until: 'state.inputs === 2' },
      { run: "document.body.insertAdjacentHTML('beforeend', '<input id=\"name\" style=\"position:absolute;top:200px\">'); document.querySelector('#name').focus()" },
      { press: 'KeyA', until: "document.querySelector('#name').value === 'a' && state.inputs === 2" },
      { run: "document.querySelector('#name').remove()" },
      { press: 'KeyP', until: "state.phase === 'paused' && state.inputs === 2" }
    ] });
    assert.equal(report.ok, true, describePlaytest(report));
  });

  for (const template of ids.filter(id => id !== '3d' && id !== 'blank')) {
    test(`${template.toUpperCase()}：写了作者就能通过全部检查，用了引擎的认得出来`, async t => {
      const { report, measured } = await checkPackage(createGame(path.join(tempDir(t), '新游戏'), { template, title: '新游戏', author: 'octocat' }));
      assert.equal(report.summary, '9 项检查全部通过。', describeReport(report));
      const { engine } = measured;
      assert.equal(engine ? `${engine.name}@${engine.version}` : undefined, JSON.parse(read(template, 'game.json')).engine);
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
