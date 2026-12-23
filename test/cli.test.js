import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import pkg from '../package.json' with { type: 'json' };
import { copyGame, goodGame, root, tempDir } from './helpers.js';

const bin = path.join(root, 'bin', 'wishplay.js');
const run = (args, options) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', ...options });

test('命令行：说明、版本、上游列表和错误提示', t => {
  const cwd = tempDir(t);
  assert.match(run(['--help'], { cwd }).stdout, /wishplay check <游戏目录>/);
  assert.equal(run(['--version'], { cwd }).stdout.trim(), pkg.version);
  assert.match(run(['upstreams'], { cwd }).stdout, /Piskel（像素画）master @ 514a02fa4d，Apache-2\.0/);
  for (const [args, expected] of [[['nope'], /没有这个命令：nope/], [['--nope'], /参数不对/], [['check'], /wishplay check/], [['--port', '99999'], /端口要写/]]) {
    const result = run(args, { cwd });
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, expected);
    assert.equal(result.stdout, '');
  }
});

test('命令行：检查结果决定退出码', t => {
  const good = run(['check', 'game-ok', '--json'], { cwd: path.dirname(goodGame) });
  assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(good.stdout).ok, true);
  const bad = run(['check', copyGame(t, game => { delete game.title; })]);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /✗ 游戏名片格式正确\n {4}title：缺少这一项/);
});

test('命令行：打不开浏览器时，要试玩的几项标为没检查，不算通过', t => {
  const { status, stdout } = run(['check', goodGame], { env: { ...process.env, WISHPLAY_BROWSER: path.join(tempDir(t), 'nope') } });
  assert.equal(status, 1);
  assert.match(stdout, /✓ 许可证.*\n- 换一个网址目录也能运行（没有检查）\n {4}打不开浏览器，请确认装了 Chrome 或 Edge/);
  assert.match(stdout, /有 4 项没有检查，还不能算通过。$/m);
});

test('命令行：启动工作台后，打印的链接能用', { timeout: 20_000 }, async t => {
  const child = spawn(process.execPath, [bin], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  let output = '';
  for await (const chunk of child.stdout.setEncoding('utf8')) if ((output += chunk).includes('Ctrl+C')) break;
  const [, origin, token] = output.match(/(http:\/\/127\.0\.0\.1:\d+)\/#token=(\S+)/);
  const response = await fetch(`${origin}/api/status`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal((await response.json()).version, pkg.version);
});

test('智能体通过 MCP 能找到并使用发布前检查', { timeout: 60_000 }, async t => {
  const client = new Client({ name: 'wishplay-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, 'mcp'] }));
  t.after(() => client.close());

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ['publish_check']);
  assert.equal(tools[0].annotations.readOnlyHint, true);

  const call = dir => client.callTool({ name: 'publish_check', arguments: { dir } });
  const good = await call(goodGame);
  assert.equal(good.structuredContent.ok, true);
  assert.match(good.content[0].text, /8 项检查全部通过。$/);
  for (const [dir, expected] of [['relative', /请传完整路径/], [`${goodGame}-nope`, /找不到游戏目录/]]) {
    const bad = await call(dir);
    assert.equal(bad.isError, true, dir);
    assert.match(bad.content[0].text, expected);
  }
});
