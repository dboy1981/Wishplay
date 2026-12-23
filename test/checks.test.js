import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checkGame, describeReport } from '../packages/checks/index.js';
import { copyGame, goodGame, tempDir } from './helpers.js';

const statusOf = report => Object.fromEntries(report.results.map(({ id, status }) => [id, status]));
const problemsOf = (report, id) => report.results.find(r => r.id === id).problems;

test('好样本通过已实现的检查，但不会说成可以发布', () => {
  const report = checkGame(goodGame);
  assert.deepEqual(statusOf(report), {
    manifest: 'passed', entry: 'passed', license: 'passed',
    portable: 'todo', 'first-frame': 'todo', runtime: 'todo', network: 'todo', secrets: 'todo'
  });
  assert.equal(report.ok, true);
  assert.equal(report.complete, false);
  assert.deepEqual(report.title, { zh: '点灯', en: 'Light the Lamp' });
  assert.match(describeReport(report), /还有 5 项没有实现，目前不能只凭这个结果发布/);
});

test('没有名片或名片读不出来时，后面的检查标为没检查', t => {
  const dir = tempDir(t);
  const missing = checkGame(dir);
  assert.deepEqual(problemsOf(missing, 'manifest'), ['目录里没有 game.json']);
  assert.equal(statusOf(missing).entry, 'skipped');
  assert.equal(statusOf(missing).license, 'skipped');
  assert.equal(missing.ok, false);
  assert.match(describeReport(missing), /没有通过/);

  fs.writeFileSync(path.join(dir, 'game.json'), '{ 坏的');
  assert.match(problemsOf(checkGame(dir), 'manifest')[0], /^game\.json 读不出来：/);

  fs.writeFileSync(path.join(dir, 'game.json'), ' '.repeat(100_001));
  assert.deepEqual(problemsOf(checkGame(dir), 'manifest'), ['game.json 必须是普通文件，不能超过 100 KB']);
});

test('入口页面缺失，或借符号链接指到目录外面，都不通过', t => {
  const missing = checkGame(copyGame(t, game => { game.entry = 'dist/index.html'; }));
  assert.deepEqual(problemsOf(missing, 'entry'), ['找不到入口页面 dist/index.html']);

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
  assert.deepEqual(problemsOf(checkGame(dir), 'entry'), ['入口页面 index.html 实际在游戏目录外面']);
});

test('许可证不合格时逐条说明', t => {
  const dir = copyGame(t, game => { game.license = { code: 'UNLICENSED', assets: 'CC-BY-ND-4.0' }; });
  fs.writeFileSync(path.join(dir, 'LICENSE'), '  \n');
  const report = checkGame(dir);
  assert.equal(report.ok, false);
  assert.deepEqual(problemsOf(report, 'license'), [
    '代码许可证 UNLICENSED 不是 OSI 认可的开源许可证',
    '素材许可证 CC-BY-ND-4.0 不允许别人修改后再发布，或不在 SPDX 清单里',
    '缺少许可证全文，请放一个 LICENSE 文件'
  ]);
});

test('名片或许可证是目录时，说明原因而不是中断', t => {
  const dir = copyGame(t);
  fs.rmSync(path.join(dir, 'LICENSE'));
  fs.mkdirSync(path.join(dir, 'LICENSE'));
  assert.deepEqual(problemsOf(checkGame(dir), 'license'), ['缺少许可证全文，请放一个 LICENSE 文件']);
  fs.rmSync(path.join(dir, 'game.json'));
  fs.mkdirSync(path.join(dir, 'game.json'));
  assert.deepEqual(problemsOf(checkGame(dir), 'manifest'), ['game.json 必须是普通文件，不能超过 100 KB']);
});

test('目录不存在时直接报错', () => {
  assert.throws(() => checkGame(path.join(goodGame, 'nope')), /找不到游戏目录/);
});
