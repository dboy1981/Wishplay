import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { upstreamsProblems } from '../packages/formats/index.js';
import { buildUpstream } from '../packages/upstreams/build.js';
import { readUpstreams } from '../packages/upstreams/index.js';
import { change, tempDir } from './helpers.js';

test('登记文件有效，五个上游都锁定到提交号', () => {
  const upstreams = readUpstreams();
  assert.deepEqual(upstreams.map(({ id }) => id), ['phaser', 'three', 'piskel', 'blockbench', 'jsfxr']);
  // 安装依赖时不运行第三方的安装脚本
  for (const { build } of upstreams) if (build.install) assert.match(build.install, /--ignore-scripts/);
});

test('登记写错时拒绝', () => {
  const data = { upstreams: readUpstreams() };
  for (const [edit, expected] of [
    [d => { d.upstreams[1].id = 'phaser'; }, /^phaser：编号重复$/],
    [d => { d.upstreams[0].license = 'BUSL-1.1'; }, /^phaser：BUSL-1\.1 不是 OSI 认可的开源许可证$/],
    [d => { d.upstreams[0].commit = '8ae5a21'; }, /^upstreams\.0\.commit：完整的 40 位提交号$/],
    [d => { d.upstreams[0].build.output = ['../..']; }, /^upstreams\.0\.build\.output\.0：写源码目录里的相对路径$/],
    [d => { d.upstreams = []; }, /^upstreams：至少登记一个上游$/]
  ]) {
    const problems = upstreamsProblems(change(data, edit));
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0], expected);
  }
});

// 用本地 git 仓库冒充上游，不联网
function fakeUpstream(t) {
  const dir = tempDir(t);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(dir, 'LICENSE'), 'MIT');
  fs.writeFileSync(path.join(dir, 'source.txt'), '不该带走的源码');
  fs.writeFileSync(path.join(dir, 'build.mjs'), `
    import fs from 'node:fs';
    fs.mkdirSync('out');
    fs.writeFileSync('out/tool.txt', JSON.stringify({ built: true, secret: process.env.WISHPLAY_TEST_TOKEN ?? null }));`);
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '-m', 'first');
  return {
    remote: pathToFileURL(dir).href,
    upstream: { id: 'fake', version: 'v1', commit: git('rev-parse', 'HEAD'), license: 'MIT', build: { run: 'node build.mjs', output: ['out'] } }
  };
}

test('从源码编译：只留产物和许可证，不把本机密钥传给第三方代码', t => {
  const { upstream, remote } = fakeUpstream(t);
  const outDir = path.join(tempDir(t), 'fake');
  fs.mkdirSync(outDir);
  fs.writeFileSync(path.join(outDir, 'old.txt'), '上一次的产物');

  // 环境变量在模块加载时读取，所以另开一个进程来验证
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    const { buildUpstream } = await import(${JSON.stringify(new URL('../packages/upstreams/build.js', import.meta.url).href)});
    buildUpstream(${JSON.stringify(upstream)}, ${JSON.stringify({ outDir, remote })});`
  ], { env: { ...process.env, WISHPLAY_TEST_TOKEN: 'should-not-leak' } });

  assert.deepEqual(fs.readdirSync(outDir).sort(), ['LICENSE', 'out', 'wishplay-build.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outDir, 'out', 'tool.txt'), 'utf8')), { built: true, secret: null });
  assert.equal(JSON.parse(fs.readFileSync(path.join(outDir, 'wishplay-build.json'), 'utf8')).commit, upstream.commit);
});

test('编译失败、产物缺失或提交号不对时报错，并保留上一次的产物', t => {
  const { upstream, remote } = fakeUpstream(t);
  const outDir = path.join(tempDir(t), 'fake');
  fs.mkdirSync(outDir);
  fs.writeFileSync(path.join(outDir, 'old.txt'), '上一次的产物');
  const build = edit => () => buildUpstream(change(upstream, edit), { outDir, remote, stdio: 'ignore' });

  assert.throws(build(u => { u.build.run = 'node nope.mjs'; }), /Command failed/);
  assert.throws(build(u => { u.build.output = ['missing']; }), /编译后没有找到 missing/);
  assert.throws(build(u => { u.commit = '0'.repeat(40); }));
  assert.deepEqual(fs.readdirSync(outDir), ['old.txt']);
});
