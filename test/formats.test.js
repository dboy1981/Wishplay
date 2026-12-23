import assert from 'node:assert/strict';
import test from 'node:test';
import { entryPath, entryProblems, gameProblems } from '../packages/formats/index.js';
import { allowsRemix, isOpenSource } from '../packages/formats/licenses.js';
import { change, readJson } from './helpers.js';

const game = readJson('game-ok/game.json');
const entry = readJson('entry.json');

function assertOneProblem(problems, expected) {
  assert.equal(problems.length, 1, `应该只报一个问题：${JSON.stringify(problems)}`);
  assert.match(problems[0], expected);
}

test('游戏名片：好样本通过，写错时说得出是哪一项', () => {
  assert.deepEqual(gameProblems(game), []);
  assert.deepEqual(gameProblems(change(game, g => { delete g.network; delete g.tags; })), []);
  for (const [edit, expected] of [
    [g => { delete g.license; }, /^license：缺少这一项$/],
    [g => { delete g.license.assets; }, /^license\.assets：缺少这一项$/],
    [g => { g.author = 'x'; }, /^author：不认识的字段$/],
    [g => { g.schema = 2; }, /^schema：格式版本/],
    [g => { g.title = {}; }, /^title：按语言填写/],
    [g => { g.title = { 中文: '灯' }; }, /^title：语言代码/],
    [g => { g.summary.zh = ' '; }, /^summary\.zh：不能为空/],
    [g => { g.engine = 'phaser@^4.3.0'; }, /^engine：引擎和写死的版本号/],
    [g => { g.network = ['http://example.com']; }, /^network\.0：外部网址/],
    [g => { g.publishers = []; }, /^publishers：.*至少写一个/],
    [g => { g.publishers = ['作者的 GitHub 用户名']; }, /^publishers\.0：要写 GitHub 用户名/]
  ]) assertOneProblem(gameProblems(change(game, edit)), expected);
  assertOneProblem(gameProblems([]), /^整体：游戏名片必须是一个 JSON 对象/);
});

test('入口页面只能是游戏目录里的相对路径', () => {
  const problems = entry => gameProblems({ ...game, entry });
  for (const good of ['index.html', 'dist/index.html', '游戏/开始.htm', 'a..b.html']) assert.deepEqual(problems(good), [], good);
  for (const bad of ['', '/index.html', '../index.html', 'a/../../b.html', './index.html', 'a//b.html', 'C:\\x.html',
    'https://example.com/a.html', 'index.html?x=1', 'a%2e.html', 'index.js']) assertOneProblem(problems(bad), /^entry：入口页面写相对路径/);
});

test('登记条目：好样本通过，内容互相矛盾时拒绝', () => {
  const file = 'games/ga/ganlvtech/phaser-catch-the-cat.json';
  assert.deepEqual(entryProblems(entry, file), []);
  assert.deepEqual(entryProblems(change(entry, e => { delete e.web; e.measured.engine = null; e.repo.forkOf = 'a/b'; })), []);
  for (const [edit, expected] of [
    [e => { e.id = 'someone/else'; }, /^repo\.url：必须和 id 是同一个仓库$/],
    [e => { e.repo.license = 'NOASSERTION'; }, /^repo\.license：NOASSERTION 不是 OSI 认可的开源许可证$/],
    [e => { e.repo.forkOf = 'https://github.com/a/b'; }, /^repo\.forkOf：fork 来源/],
    [e => { e.release.commit = '3aa0212'; }, /^release\.commit：完整的 40 位提交号$/],
    [e => { e.status = 'ok'; }, /^status：只能是 listed/],
    [e => { e.stars = 1; }, /^stars：不认识的字段$/]
  ]) assertOneProblem(entryProblems(change(entry, edit)), expected);
  assertOneProblem(entryProblems(entry, 'games/xx/other.json'), /^文件位置：应该是 games\/ga\//);
});

test('条目位置按作者名前两位分目录，不区分大小写，也不会跑出目录', () => {
  assert.equal(entryPath('JannisX11/BlockBench'), 'games/ja/jannisx11/blockbench.json');
  assert.equal(entryPath('a/b'), 'games/a/a/b.json');
  for (const id of ['../x', 'a/..', 'a/b/c', 'a', '/a/b', 'a/b?']) {
    assert.match(entryProblems({ ...entry, id }).join(), /^id：GitHub 仓库/, id);
  }
});

test('许可证判断', () => {
  for (const id of ['MIT', 'Apache-2.0', 'GPL-3.0-or-later', 'Unlicense']) assert.ok(isOpenSource(id), id);
  for (const id of ['CC-BY-4.0', 'WTFPL', 'UNLICENSED', '', 'constructor']) assert.ok(!isOpenSource(id), id);
  for (const id of ['MIT', 'CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-NC-SA-4.0', 'OFL-1.1']) assert.ok(allowsRemix(id), id);
  for (const id of ['CC-BY-ND-4.0', 'CC-BY-NC-ND-4.0', 'CC-BY-9.9', '自己画的']) assert.ok(!allowsRemix(id), id);
});
