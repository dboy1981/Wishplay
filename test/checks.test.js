import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checkGame, describeReport } from '../packages/checks/index.js';
import { copyGame, goodGame, tempDir } from './helpers.js';

const statusOf = report => Object.fromEntries(report.results.map(({ id, status }) => [id, status]));
const problemsOf = (report, id) => report.results.find(r => r.id === id).problems;

test('好样本通过已实现的检查，但不会说成可以发布', async () => {
  const report = await checkGame(goodGame);
  assert.deepEqual(statusOf(report), {
    manifest: 'passed', entry: 'passed', license: 'passed',
    portable: 'passed', 'first-frame': 'passed', runtime: 'passed', network: 'passed', secrets: 'todo'
  });
  assert.equal(report.ok, true);
  assert.equal(report.complete, false);
  assert.deepEqual(report.title, { zh: '点灯', en: 'Light the Lamp' });
  assert.match(describeReport(report), /还有 1 项没有实现，目前不能只凭这个结果发布/);
});

test('没有名片或名片读不出来时，后面的检查标为没检查', async t => {
  const dir = tempDir(t);
  const missing = await checkGame(dir);
  assert.deepEqual(problemsOf(missing, 'manifest'), ['目录里没有 game.json']);
  assert.deepEqual(statusOf(missing), {
    manifest: 'failed', entry: 'skipped', license: 'skipped',
    portable: 'skipped', 'first-frame': 'skipped', runtime: 'skipped', network: 'skipped', secrets: 'todo'
  });
  assert.deepEqual(problemsOf(missing, 'entry'), ['先解决“游戏名片格式正确”这一项']);
  assert.equal(missing.ok, false);
  assert.match(describeReport(missing), /没有通过/);

  fs.writeFileSync(path.join(dir, 'game.json'), '{ 坏的');
  assert.match(problemsOf(await checkGame(dir), 'manifest')[0], /^game\.json 读不出来：/);

  fs.writeFileSync(path.join(dir, 'game.json'), ' '.repeat(100_001));
  assert.deepEqual(problemsOf(await checkGame(dir), 'manifest'), ['game.json 必须是普通文件，不能超过 100 KB']);
});

test('入口页面缺失、大小写不对或者是符号链接，都不通过', async t => {
  const missing = await checkGame(copyGame(t, game => { game.entry = 'dist/index.html'; }));
  assert.deepEqual(problemsOf(missing, 'entry'), ['找不到入口页面 dist/index.html']);
  assert.equal(statusOf(missing).portable, 'skipped');
  const wrongCase = await checkGame(copyGame(t, game => { game.entry = 'Index.html'; }));
  assert.deepEqual(problemsOf(wrongCase, 'entry'), ['找不到入口页面 Index.html，只有大小写不同的 index.html，放到网上会打不开']);

  const dir = copyGame(t);
  const outside = path.join(path.dirname(dir), 'outside.html');
  fs.writeFileSync(outside, 'secret');
  fs.rmSync(path.join(dir, 'index.html'));
  try {
    fs.symlinkSync(outside, path.join(dir, 'index.html'));
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('这台电脑不允许创建符号链接');
    throw error;
  }
  assert.deepEqual(problemsOf(await checkGame(dir), 'entry'), ['入口页面 index.html 是符号链接，请换成普通文件']);
});

test('许可证不合格时逐条说明', async t => {
  const dir = copyGame(t, game => { game.license = { code: 'UNLICENSED', assets: 'CC-BY-ND-4.0' }; });
  fs.writeFileSync(path.join(dir, 'LICENSE'), '  \n');
  const report = await checkGame(dir);
  assert.equal(report.ok, false);
  assert.deepEqual(problemsOf(report, 'license'), [
    '代码许可证 UNLICENSED 不是 OSI 认可的开源许可证',
    '素材许可证 CC-BY-ND-4.0 不允许别人修改后再发布，或不在 SPDX 清单里',
    '缺少许可证全文，请放一个 LICENSE 文件'
  ]);
});

test('名片或许可证是目录时，说明原因而不是中断', async t => {
  const dir = copyGame(t);
  fs.rmSync(path.join(dir, 'LICENSE'));
  fs.mkdirSync(path.join(dir, 'LICENSE'));
  assert.deepEqual(problemsOf(await checkGame(dir), 'license'), ['缺少许可证全文，请放一个 LICENSE 文件']);
  fs.rmSync(path.join(dir, 'game.json'));
  fs.mkdirSync(path.join(dir, 'game.json'));
  assert.deepEqual(problemsOf(await checkGame(dir), 'manifest'), ['game.json 必须是普通文件，不能超过 100 KB']);
});

test('目录不存在时直接报错', async () => {
  await assert.rejects(checkGame(path.join(goodGame, 'nope')), /找不到游戏目录/);
});
