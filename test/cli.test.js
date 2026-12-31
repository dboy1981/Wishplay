import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import pkg from '../package.json' with { type: 'json' };
import { fakeGitHub } from './fake-github.js';
import { copyGame, goodGame, root, tempDir } from './helpers.js';

const bin = path.join(root, 'bin', 'wishplay.js');
const run = (args, options) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', ...options });

// 启动一个要一直开着的命令，返回它打印的内容。测试结束时关掉
async function start(t, ...args) {
  const child = spawn(process.execPath, [bin, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  let output = '';
  for await (const chunk of child.stdout.setEncoding('utf8')) if ((output += chunk).includes('Ctrl+C')) break;
  return output;
}

test('命令行：说明、版本、上游列表和错误提示', t => {
  const cwd = tempDir(t);
  assert.match(run(['--help'], { cwd }).stdout, /wishplay check <游戏目录>/);
  assert.equal(run(['--version'], { cwd }).stdout.trim(), pkg.version);
  assert.match(run(['upstreams'], { cwd }).stdout, /jsfxr（音效）master @ b7b6aa27d6，Unlicense/);
  for (const [args, expected] of [[['nope'], /没有这个命令：nope/], [['--nope'], /参数不对/], [['check'], /wishplay check/], [['playtest'], /wishplay playtest/], [['new'], /wishplay new/], [['preview'], /wishplay preview/], [['prepare', '.'], /wishplay prepare/],
    [['--port', '99999'], /端口要写/], [['preview', '.', '--port', 'x'], /端口要写/]]) {
    const result = run(args, { cwd });
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, expected);
    assert.equal(result.stdout, '');
  }
});

test('命令行：检查结果决定退出码，还能先看看封面', t => {
  const cover = path.join(tempDir(t), '封面.webp');
  const good = run(['check', 'game-ok', '--json', '--cover', cover], { cwd: path.dirname(goodGame) });
  assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(good.stdout).ok, true);
  assert.equal(fs.readFileSync(cover).toString('latin1', 8, 12), 'WEBP');
  assert.match(good.stderr, /封面存到了 .*封面\.webp/);
  const bad = run(['check', copyGame(t, game => { delete game.title; })]);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /✗ 游戏名片格式正确\n {4}title：缺少这一项/);
});

test('命令行：自动试玩的结果决定退出码，截图放进指定的目录', t => {
  const out = path.join(tempDir(t), 'shots');
  const good = run(['playtest', goodGame, '--out', out, '--json']);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stderr, /^正在玩第 1 段，一共 2 段：打开看看（电脑）\n正在玩第 2 段，一共 2 段：打开看看（手机竖着拿）\n$/); // 进度不混进结果里
  assert.deepEqual(JSON.parse(good.stdout).runs.map(({ ok, screen, shots }) => [ok, screen, shots[0].file]), [[true, 'computer', path.join(out, '01.jpg')], [true, 'phone', path.join(out, '02.jpg')]]);
  const withFps = run(['playtest', goodGame, '--out', out, '--fps', '--json']);
  assert.equal(withFps.status, 0, withFps.stderr);
  assert.ok(JSON.parse(withFps.stdout).runs.every(({ fps }) => fps?.frames >= 5 && fps?.fps > 0));
  const withNoText = run(['playtest', goodGame, '--out', out, '--no-text', '--json']);
  assert.equal(withNoText.status, 0, withNoText.stderr);
  assert.ok(JSON.parse(withNoText.stdout).runs.every(({ noText, shots }) => noText?.mode === 'run' && noText.shots === 1 && shots[0].name.endsWith('（无字）')));
  const dir = copyGame(t);
  fs.appendFileSync(path.join(dir, 'game.js'), "new Image().src = 'nope.png';");
  const bad = run(['playtest', dir, '--out', out]);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^✗ 打开看看（电脑）：没有写步骤，只打开看了一眼\n {4}找不到文件 nope\.png\n/);
});

test('命令行：打不开浏览器时，要试玩的几项标为没检查，不算通过', t => {
  const { status, stdout } = run(['check', goodGame], { env: { ...process.env, WISHPLAY_BROWSER: path.join(tempDir(t), 'nope') } });
  assert.equal(status, 1);
  assert.match(stdout, /✓ 许可证.*\n- 换一个网址目录也能运行（没有检查）\n {4}打不开浏览器，请确认装了 Chrome 或 Edge/);
  assert.match(stdout, /有 5 项没有检查，还不能算通过。$/m);
});

test('命令行：启动工作台后，打印的链接能用', { timeout: 20_000 }, async t => {
  const [, origin, token] = (await start(t)).match(/(http:\/\/127\.0\.0\.1:\d+)\/#token=(\S+)/);
  const response = await fetch(`${origin}/api/status`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal((await response.json()).version, pkg.version);
});

test('命令行：用模板新建游戏，再打开试玩', { timeout: 20_000 }, async t => {
  const cwd = tempDir(t);
  const dir = path.join(cwd, '守夜人');
  const { status, stdout, stderr } = run(['new', '守夜人', '--template', '3d', '--author', 'octocat'], { cwd });
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^《守夜人》建好了：.*守夜人\n打开试玩：wishplay preview "守夜人"\n怎么改，看目录里的 AGENTS\.md。\n$/);
  const { title, engine, publishers } = JSON.parse(fs.readFileSync(path.join(dir, 'game.json'), 'utf8'));
  assert.deepEqual([title, engine, publishers], [{ zh: '守夜人' }, 'three@0.188.0', ['octocat']]);

  const again = run(['new', dir, '--title', '别的']);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /^目录里已经有东西了/);

  const [url] = (await start(t, 'preview', dir)).match(/http:\/\/127\.0\.0\.1:\d+\//);
  assert.match(await (await fetch(url)).text(), /<title>守夜人<\/title>/);
});

test('智能体断开以后，预览跟着关掉，进程自己退出', { timeout: 20_000 }, async t => {
  const child = spawn(process.execPath, [bin, 'mcp'], { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const answers = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = message => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  async function ask(method, params) {
    send({ id: method, method, params });
    return JSON.parse((await answers.next()).value).result;
  }
  await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'wishplay-test', version: '1.0.0' } });
  send({ method: 'notifications/initialized' });
  const { content: [{ text: url }] } = await ask('tools/call', { name: 'preview', arguments: { dir: goodGame } });
  assert.equal((await fetch(url)).status, 200);
  child.stdin.end();
  assert.deepEqual(await once(child, 'exit'), [0, null]);
  await assert.rejects(fetch(url));
});

test('智能体通过 MCP 新建游戏、打开预览、自动试玩、检查、准备发布', { timeout: 120_000 }, async t => {
  const hub = fakeGitHub(t);
  const client = new Client({ name: 'wishplay-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, 'mcp'], env: await hub.env(t) }));
  t.after(() => client.close());

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name, annotations }) => [name, annotations.readOnlyHint]), [
    ['project_create', false],
    ['preview', true],
    ['playtest', true],
    ['sound_make', false],
    ['sprite_inspect', true],
    ['sprite_make', false],
    ['sprite_clean', false],
    ['model_inspect', false],
    ['model_optimize', false],
    ['publish_check', true],
    ['publish_prepare', true],
    ['library_search', true]
  ]);

  const dir = path.join(tempDir(t), 'game');
  const create = options => client.callTool({ name: 'project_create', arguments: { dir, template: '2d', title: '新游戏', ...options } });
  const made = await create();
  assert.match(made.content[0].text, /^建好了：.*game\n先读里面的 AGENTS\.md，再开始改。\n还没有写作者/);
  assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /《新游戏》/);
  for (const [options, expected] of [[{}, /目录里已经有东西了/], [{ dir: 'relative' }, /请传完整路径/], [{ dir: `${dir}2`, template: '4d' }, /template/], [{ dir: `${dir}2`, author: 'a b' }, /要写 GitHub 用户名/]]) {
    const bad = await create(options);
    assert.equal(bad.isError, true, String(expected));
    assert.match(bad.content[0].text, expected);
  }

  // 不选模板就是空白起点，创意的原话跟着游戏走
  const free = await client.callTool({ name: 'project_create', arguments: { dir: `${dir}3`, title: '便利店', idea: '客人都是妖怪' } });
  assert.match(free.content[0].text, /^建好了/);
  assert.match(fs.readFileSync(path.join(`${dir}3`, 'AGENTS.md'), 'utf8'), /《便利店》还没有玩法/);
  assert.match(fs.readFileSync(path.join(`${dir}3`, 'design.md'), 'utf8'), /> 客人都是妖怪\n/);

  // 没有的目录打不开，建好以后就可以；同一个目录一直是同一个链接
  const preview = async dir => (await client.callTool({ name: 'preview', arguments: { dir } })).content[0].text;
  assert.match(await preview(`${dir}2`), /找不到游戏目录/);
  await create({ dir: `${dir}2`, title: '第二个' });
  const url = await preview(`${dir}2`);
  assert.match(await (await fetch(url)).text(), /<title>第二个<\/title>/);
  assert.equal(await preview(path.join(dir, '..', 'game2')), url);
  assert.notEqual(await preview(dir), url);

  // 截图直接带回来，步骤写错时说得出是哪一步
  const play = (steps, options) => client.callTool({ name: 'playtest', arguments: { dir: goodGame, screen: 'phone', steps, ...options } });
  const { content: [{ text }, ...pictures] } = await play([{ shot: '开始' }, { tap: 'canvas', until: 'state.lit', shot: '点亮了' }]);
  assert.match(text, /^✓ 试玩（手机竖着拿）：2 步都做完了\n[^]*01\.jpg 试玩：开始\n[^]*02\.jpg 试玩：点亮了\n玩完了/);
  assert.deepEqual(pictures.map(({ type, mimeType, data }) => [type, mimeType, Buffer.from(data, 'base64').subarray(0, 2).toString('hex')]), Array(2).fill(['image', 'image/jpeg', 'ffd8']));
  fs.rmSync(text.match(/截图在 (.*)/)[1], { recursive: true });
  const burstRes = await play([{ tap: 'canvas', shot: '点亮连拍', burst: { count: 3, every: 0.06 } }], { checkFps: true });
  assert.equal(burstRes.isError ?? false, false);
  assert.match(burstRes.content[0].text, /帧率：[\d.]+ FPS[^]*01\.jpg 试玩：点亮连拍 1\/3[^]*03\.jpg 试玩：点亮连拍 3\/3[^]*拼图在/);
  assert.equal(burstRes.content.filter(({ type }) => type === 'image').length, 1); // 连拍自动合成一张拼图返回
  fs.rmSync(burstRes.content[0].text.match(/截图在 (.*)/)[1], { recursive: true });
  const noTextRes = await play([{ tap: 'canvas', shot: '无字验收' }], { noText: true });
  assert.equal(noTextRes.isError ?? false, false);
  assert.match(noTextRes.content[0].text, /无字截图：共 1 张[^]*01\.jpg 试玩：无字验收（无字）/);
  assert.equal(noTextRes.content.filter(({ type }) => type === 'image').length, 1);
  fs.rmSync(noTextRes.content[0].text.match(/截图在 (.*)/)[1], { recursive: true });
  for (const [steps, options, expected] of [[[{ jump: true }], {}, /steps\.0: 出现未知的键.*"jump"/], [[], { seconds: 601 }, /seconds: 数值过大/]]) {
    const wrong = await play(steps, options);
    assert.equal(wrong.isError, true);
    assert.match(wrong.content[0].text, expected);
  }
  const hurried = await play([{ seconds: 5 }], { seconds: 3 });
  assert.match(hurried.content[0].text, /一次最多玩 3 秒，时间用完了/);
  fs.rmSync(hurried.content[0].text.match(/截图在 (.*)/)[1], { recursive: true });

  const call = dir => client.callTool({ name: 'publish_check', arguments: { dir } });
  const good = await call(goodGame);
  assert.equal(good.structuredContent.ok, true);
  assert.match(good.content[0].text, /9 项检查全部通过。$/);
  for (const [dir, expected] of [['relative', /请传完整路径/], [`${goodGame}-nope`, /找不到游戏目录/]]) {
    const bad = await call(dir);
    assert.equal(bad.isError, true, dir);
    assert.match(bad.content[0].text, expected);
  }

  // 封面直接带回来，GitHub 上还什么都没有
  const prepare = options => client.callTool({ name: 'publish_prepare', arguments: { dir: copyGame(t, game => { game.publishers = ['lamp']; }), repo: 'lamp/lamp-game', tag: 'v1.0.0', ...options } });
  const { content: [{ text: plan }, cover] } = await prepare({ web: false });
  assert.match(plan, /^lamp\/lamp-game v1\.0\.0 备好了，还没有公开任何东西。\n[^]*- 网页版：不开/);
  assert.deepEqual([cover.type, cover.mimeType], ['image', 'image/webp']);
  assert.equal(hub.find('lamp/lamp-game'), undefined);
  fs.rmSync(path.dirname(plan.match(/同意以后，到 (.*) 里/)[1]), { recursive: true });
  const refused = await prepare({ tag: '1.0' });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /版本号要写成 v1\.0\.0 这样/);

  // 3D 模型工具通过 MCP 协议正常工作
  const dir3d = path.join(tempDir(t), 'game3d');
  const made3d = await client.callTool({ name: 'project_create', arguments: { dir: dir3d, template: '3d', title: '三维测试' } });
  assert.match(made3d.content[0].text, /^建好了/);
  const inspected3d = await client.callTool({ name: 'model_inspect', arguments: { dir: dir3d, file: 'assets/models/character.glb', render: false } });
  assert.equal(inspected3d.isError, undefined);
  assert.match(inspected3d.content[0].text, /550 三角面/);
  const optimized3d = await client.callTool({ name: 'model_optimize', arguments: { dir: dir3d, file: 'assets/models/character.glb', lods: [0.5] } });
  assert.equal(optimized3d.isError, undefined);
  assert.match(optimized3d.content[0].text, /LOD1（目标 50%）/);

  // 2D 精灵清理工具通过 MCP 协议正常工作并返回成品 PNG
  await client.callTool({
    name: 'sprite_make',
    arguments: {
      dir,
      file: 'assets/raw-slime.png',
      palette: { G: '#00ff00', B: '#1f2937', A: '#38bdf8' },
      frames: [['GGGGGG', 'GBBBBG', 'GBAAAB', 'GBBBBG', 'GGGGGG']]
    }
  });
  const cleaned2d = await client.callTool({
    name: 'sprite_clean',
    arguments: { dir, file: 'assets/raw-slime.png', out: 'assets/slime.png', padding: 1 }
  });
  assert.equal(cleaned2d.isError, undefined);
  assert.match(cleaned2d.content[0].text, /已清理精灵图：assets\/raw-slime\.png.*→ assets\/slime\.png/);
  assert.equal(cleaned2d.content[1].type, 'image');
  assert.equal(cleaned2d.content[1].mimeType, 'image/png');
});
