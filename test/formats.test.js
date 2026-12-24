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
  assert.deepEqual(gameProblems(change(game, g => { delete g.network; delete g.tags; g.devices = ['phone', 'computer']; })), []);
  for (const [edit, expected] of [
    [g => { delete g.license; }, /^license：缺少这一项$/],
    [g => { delete g.license.assets; }, /^license\.assets：缺少这一项$/],
    [g => { g.author = 'x'; }, /^author：不认识的字段$/],
    [g => { g.schema = 2; }, /^schema：格式版本/],
    [g => { g.title = {}; }, /^title：按语言填写/],
    [g => { g.title = { 中文: '灯' }; }, /^title：语言代码/],
    [g => { g.summary.zh = ' '; }, /^summary\.zh：不能为空/],
    [g => { g.devices = []; }, /^devices：适合在哪里玩/],
    [g => { g.devices = ['tv']; }, /^devices\.0：只能是 phone/],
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
  assert.deepEqual(entryProblems(change(entry, e => { delete e.web; e.measured.engine = null; e.repo.forkOf = 'a/b'; e.authored.assetsLicense = 'CC-BY-4.0'; })), []);
  // 没有发布包时直接锁定提交
  const noPackage = { asset: null, bytes: null, sha256: null };
  for (const tag of [null, 'v1.0', 'release/1.0', '第一版']) assert.deepEqual(entryProblems(change(entry, e => { Object.assign(e.release, noPackage, { tag }); })), [], tag);
  assert.deepEqual(entryProblems(change(entry, e => { Object.assign(e.release, noPackage, { tag: null, branch: 'js13k' }); })), []);
  assertOneProblem(entryProblems(change(entry, e => { Object.assign(e.release, noPackage, { tag: 'v1.0', branch: 'js13k' }); })), /^release\.branch：写标签时不用再写分支$/);
  assertOneProblem(entryProblems(change(entry, e => { Object.assign(e.release, noPackage, { tag: null, branch: '../bad' }); })), /^release\.branch：发布所在的非默认分支名/);
  for (const [edit, expected] of [
    [e => { e.id = 'someone/else'; }, /^repo\.url：必须和 id 是同一个仓库$/],
    [e => { e.repo.license = 'NOASSERTION'; }, /^repo\.license：NOASSERTION 不是 OSI 认可的开源许可证$/],
    [e => { e.repo.forkOf = 'https://github.com/a/b'; }, /^repo\.forkOf：fork 来源/],
    [e => { e.release.commit = '3aa0212'; }, /^release\.commit：完整的 40 位提交号$/],
    [e => { e.release.asset = null; }, /^release：asset、bytes 和 sha256 要么都写，要么都是 null$/],
    [e => { e.release.tag = null; }, /^release\.tag：用发布包时必须写标签$/],
    [e => { e.measured.firstFrameMs = 10_001; }, /^measured\.firstFrameMs：出画面用的毫秒数/],
    [e => { e.authored.assetsLicense = 'CC-BY-ND-4.0'; }, /^authored\.assetsLicense：CC-BY-ND-4\.0 不允许/],
    [e => { e.status = 'ok'; }, /^status：只能是 listed/],
    [e => { e.stars = 1; }, /^stars：不认识的字段$/]
  ]) assertOneProblem(entryProblems(change(entry, edit)), expected);
  // 标签会写进网址和合并记录，git 不允许的写法一律不收
  for (const tag of ['', '../x', 'a..b', '/a', 'a//b', 'a/.b', 'v1 [skip ci]', 'a\nb', 'a@{1}']) {
    assertOneProblem(entryProblems(change(entry, e => { e.release.tag = tag; })), /^release\.tag：Git 标签/);
  }
  assertOneProblem(entryProblems(entry, 'games/xx/other.json'), /^文件位置：应该是 games\/ga\//);
});

test('条目位置按作者名前两位分目录，不区分大小写，也不会跑出目录', () => {
  assert.equal(entryPath('JannisX11/BlockBench'), 'games/ja/jannisx11/blockbench.json');
  assert.equal(entryPath('a/b'), 'games/a/a/b.json');
  for (const id of ['../x', 'a/..', 'a/b/c', 'a', '/a/b', 'a/b?']) {
    assert.match(entryProblems({ ...entry, id }).join(), /^id：GitHub 仓库/, id);
  }
  const named = id => entryProblems(change(entry, e => { e.id = id; e.repo.url = `https://github.com/${id}`; }));
  for (const id of ['aux/game', 'me/CON', 'me/aux.game', 'me/com1']) assertOneProblem(named(id), /^id：.*Windows 不能用的文件名/);
  for (const id of ['console/game', 'me/auxiliary', 'me/my-aux', 'me/game.con']) assert.deepEqual(named(id), [], id);
});

test('许可证判断', () => {
  for (const id of ['MIT', 'Apache-2.0', 'GPL-3.0-or-later', 'Unlicense']) assert.ok(isOpenSource(id), id);
  for (const id of ['CC-BY-4.0', 'WTFPL', 'UNLICENSED', '', 'constructor']) assert.ok(!isOpenSource(id), id);
  for (const id of ['MIT', 'CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-NC-SA-4.0', 'OFL-1.1']) assert.ok(allowsRemix(id), id);
  for (const id of ['CC-BY-ND-4.0', 'CC-BY-NC-ND-4.0', 'CC-BY-9.9', '自己画的']) assert.ok(!allowsRemix(id), id);
});
