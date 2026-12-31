// 登记库：生成条目、核对 PR、自动合并。GitHub 用 fake-github.js 代替，全程不联网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { entryPath, entryProblems } from '../packages/formats/index.js';
import { buildEntry, formatEntry, playsOnPhone, whyNotOnline } from '../packages/registry/entry.js';
import { createGitHub } from '../packages/registry/github.js';
import { describeRefresh, refreshRegistry } from '../packages/registry/refresh.js';
import { checkPull, mergePull } from '../packages/registry/review.js';
import { describeScan, scanCandidates } from '../packages/registry/scan.js';
import { unpack } from '../packages/registry/unpack.js';
import { fakeGitHub, finished, pack, sha256 } from './fake-github.js';
import { change, goodGame, readJson, runNode, tempDir } from './helpers.js';

const goodFiles = Object.fromEntries(fs.readdirSync(goodGame).map(name => [name, fs.readFileSync(path.join(goodGame, name))]));
const inFolder = (folder, files) => Object.fromEntries(Object.entries(files).map(([name, data]) => [`${folder}/${name}`, data]));
const sizeOf = files => Object.values(files).reduce((sum, data) => sum + data.length, 0);

// lamp 做的点灯游戏，名片里只允许 Lamp 自己登记
const lampFiles = { ...goodFiles, 'game.json': Buffer.from(JSON.stringify(change(readJson('game-ok/game.json'), game => { game.publishers = ['Lamp']; game.devices = ['phone', 'computer']; }))) };

// 一个已经发布 v1.0 的游戏，和一个空的登记库
function setup(t, { files = lampFiles, zip = pack(inFolder('lamp-game', files)) } = {}) {
  const hub = fakeGitHub(t);
  const game = hub.repo('Lamp/lamp-game', files);
  game.release('v1.0', { 'lamp-game.zip': zip });
  const registry = hub.repo('wishplay/registry', { 'README.md': '登记库', '.github/workflows/check.yml': 'name: check' });
  const fork = hub.repo('lamp/registry', null, { fork: 'wishplay/registry' });
  return { hub, github: createGitHub({ token: 'secret-token', fetch: hub.fetch }), game, registry, fork, zip };
}

const today = new Date().toISOString().slice(0, 10);

// v1.0 应该得到的条目
const lampEntry = ({ game, zip }, edit = () => {}) => change({
  schema: 1,
  id: 'Lamp/lamp-game',
  status: 'listed',
  repo: { url: 'https://github.com/Lamp/lamp-game', repositoryId: game.id, license: 'MIT', forkOf: null },
  release: {
    tag: 'v1.0', commit: game.sha('v1.0'), immutable: true,
    asset: 'lamp-game.zip', bytes: zip.length, sha256: sha256(zip), entry: 'lamp-game/index.html'
  },
  measured: {
    checkedAt: today, engine: null, render: 'canvas', input: ['mouse', 'touch'], audio: false, saves: false,
    unpackedBytes: sizeOf(lampFiles), firstFrameMs: 100, externalRequests: [], errors: 0
  },
  authored: {
    title: { zh: '点灯', en: 'Light the Lamp' }, summary: { zh: '点一下画面，把灯点亮' }, tags: ['示例'], devices: ['phone', 'computer'],
    assetsLicense: 'CC0-1.0', confirmedByAuthor: true
  }
}, edit);

const lampFile = entryPath('Lamp/lamp-game');

// 提一个 PR，默认只新增一个条目
function submit({ hub, registry, fork }, files, { branch = 'add', author = 'lamp', ...options } = {}) {
  fork.git('checkout', '-q', '-B', branch, 'origin/main');
  fork.commit(files, branch);
  return hub.pull(registry, fork, branch, author, options);
}

describe('生成登记条目', { concurrency: 3 }, () => {
  test('作者登记：介绍来自包里的 game.json，其余都重新查和实测', async t => {
    const context = setup(t);
    context.game.pages = lampFiles;
    const { entry, report } = await buildEntry({ id: 'lamp/LAMP-game', status: 'listed' }, context.github);
    assert.equal(report.dir, 'Lamp/lamp-game v1.0');
    const { firstFrameMs } = entry.measured;
    assert.ok(firstFrameMs > 0 && firstFrameMs <= 10_000);
    assert.deepEqual(entry, lampEntry(context, expected => {
      expected.web = { url: 'https://lamp.github.io/lamp-game/', entrySha256: sha256(lampFiles['index.html']), sameAsRelease: true };
      expected.measured.firstFrameMs = firstFrameMs;
    }));
    assert.deepEqual(entryProblems(entry, lampFile), []);
    assert.equal(whyNotOnline(entry), undefined);
    // 令牌只能发给接口地址
    assert.ok(context.hub.calls.every(({ url, authorization }) => Boolean(authorization) === url.startsWith('https://api.github.com/')));
  });

  test('平台收录：没有发布、没有 game.json 时，用默认分支的文件；网页版不一样要写明', async t => {
    const hub = fakeGitHub(t);
    const { 'index.html': page, 'game.js': script, LICENSE } = goodFiles;
    const parent = hub.repo('origin/lamp', { LICENSE });
    const game = hub.repo('someone/lamp', { LICENSE, 'docs/index.html': page, 'docs/game.js': `${script}\nfetch('https://ads.example/').catch(() => {});` }, { fork: parent.name });
    game.pages = { 'index.html': page, 'game.js': script };
    const draft = { id: 'someone/lamp', status: 'indexed', release: { entry: 'docs/index.html' }, authored: { title: { zh: '点灯' }, summary: { zh: '点亮一盏灯' }, confirmedByAuthor: true } };
    const { entry } = await buildEntry(draft, createGitHub(hub));
    assert.deepEqual(entry.release, { tag: null, commit: game.sha('main'), immutable: false, asset: null, bytes: null, sha256: null, entry: 'docs/index.html' });
    assert.equal(entry.repo.forkOf, 'origin/lamp');
    assert.equal(entry.web.sameAsRelease, false);
    assert.deepEqual(entry.measured.externalRequests, ['ads.example']);
    assert.deepEqual(entry.authored, { title: { zh: '点灯' }, summary: { zh: '点亮一盏灯' }, tags: [], confirmedByAuthor: false });
    assert.match(whyNotOnline(entry), /不一样/);
    assert.match(whyNotOnline(change(entry, ({ web }) => { web.sameAsRelease = true; })), /ads\.example/);
    // 没写适合在哪玩的，看实测；写了就按写的
    assert.equal(playsOnPhone(entry), true);
    assert.equal(playsOnPhone(change(entry, ({ authored }) => { authored.devices = ['computer']; })), false);
  });

  test('平台收录：自动识别 docs 子目录与独立发布分支（如 js13k），网页版放在子路径或独立分支都能匹配', async t => {
    const hub = fakeGitHub(t);
    const { 'index.html': page, 'game.js': script, LICENSE } = goodFiles;

    // 情况一：默认分支的 docs/index.html，Pages 以仓库根目录发布（网址落在 /docs/）
    const docsGame = hub.repo('someone/docs-game', { LICENSE, 'docs/index.html': page, 'docs/game.js': script });
    docsGame.pages = { 'docs/index.html': page, 'docs/game.js': script };
    docsGame.pagesFrom = { build_type: 'legacy', source: { branch: 'main', path: '/' }, cname: null };
    const { entry: docsEntry } = await buildEntry({ id: 'someone/docs-game', status: 'indexed', authored: { title: { zh: '文档目录' }, summary: { zh: '子目录入口' } } }, createGitHub(hub));
    assert.equal(docsEntry.release.entry, 'docs/index.html');
    assert.equal(docsEntry.release.branch, undefined);
    assert.equal(docsEntry.web.url, 'https://someone.github.io/docs-game/docs/');
    assert.equal(docsEntry.web.sameAsRelease, true);
    assert.equal(whyNotOnline(docsEntry), undefined);

    // 情况二：网页版在独立分支 js13k（没有 LICENSE，许可证在 main 分支）
    const branchGame = hub.repo('someone/branch-game', { LICENSE, 'README.md': '源码在 main' });
    branchGame.commit({ 'index.html': page, 'game.js': script }, 'js13k');
    branchGame.pages = { 'index.html': page, 'game.js': script };
    branchGame.pagesFrom = { build_type: 'legacy', source: { branch: 'js13k', path: '/' }, cname: null };
    const { entry: branchEntry } = await buildEntry({ id: 'someone/branch-game', status: 'indexed', authored: { title: { zh: '独立分支' }, summary: { zh: '从 js13k 发布' } } }, createGitHub(hub));
    assert.equal(branchEntry.release.branch, 'js13k');
    assert.equal(branchEntry.release.commit, branchGame.sha('js13k'));
    assert.equal(branchEntry.repo.license, 'MIT');
    assert.equal(branchEntry.web.sameAsRelease, true);
    assert.equal(whyNotOnline(branchEntry), undefined);
    assert.deepEqual(entryProblems(branchEntry, entryPath('someone/branch-game')), []);

    // 情况三：Pages 以 /docs 为根且入口在嵌套目录 docs/play/index.html（网址落在 /play/）
    const nestedDocs = hub.repo('someone/nested-docs', { LICENSE, 'docs/index.html': '<h1>介绍页</h1>', 'docs/play/index.html': page, 'docs/play/game.js': script });
    nestedDocs.pages = { 'index.html': '<h1>介绍页</h1>', 'play/index.html': page, 'play/game.js': script };
    nestedDocs.pagesFrom = { build_type: 'legacy', source: { branch: 'main', path: '/docs' }, cname: null };
    const { entry: nestedEntry } = await buildEntry({ id: 'someone/nested-docs', status: 'indexed', release: { entry: 'docs/play/index.html' }, authored: { title: { zh: '嵌套入口' }, summary: { zh: '文档子目录里的游戏页' } } }, createGitHub(hub));
    assert.equal(nestedEntry.release.entry, 'docs/play/index.html');
    assert.equal(nestedEntry.web.url, 'https://someone.github.io/nested-docs/play/');
    assert.equal(nestedEntry.web.sameAsRelease, true);
    assert.equal(whyNotOnline(nestedEntry), undefined);
  });

  test('不能登记时说明原因', async t => {
    const { github, game, hub } = setup(t);
    const refused = async (draft, expected) => assert.rejects(buildEntry({ id: 'Lamp/lamp-game', status: 'listed', ...draft }, github), expected);
    await refused({ id: 'lamp/nope' }, /找不到公开的仓库 lamp\/nope/);
    await refused({ status: 'blocked' }, /不能重新生成/);
    await refused({ release: { tag: 'v9' } }, /找不到标签 v9/);
    await refused({ release: { tag: '../../../../../evil/repo/commits/x' } }, /不能用的 GitHub 地址/);
    await refused({ release: { tag: 'v1.0', asset: 'other.zip' } }, /没有压缩包 other\.zip/);
    game.release('two', { 'a.zip': 'a', 'b.zip': 'b', 'c.txt': 'c' });
    await refused({ release: { tag: 'two' } }, /请选一个：a\.zip、b\.zip/);
    game.releases[0].assets[0].digest = `sha256:${'0'.repeat(64)}`;
    await refused({ release: { tag: 'two', asset: 'a.zip' } }, /校验值不一致/);
    await refused({ release: { tag: 'two', asset: 'b.zip' } }, /解压失败/);

    // fork 里的提交，用原仓库的地址也能读到，但不是原作者放上去的
    const fork = hub.repo('evil/lamp-game', null, { fork: 'Lamp/lamp-game' });
    const planted = fork.commit({ 'game.js': 'alert(1)' });
    hub.pull(game, fork, 'main', 'evil');
    assert.ok(await github.get(`/repos/Lamp/lamp-game/commits/${planted}`));
    await refused({ release: { tag: null, commit: planted } }, /不在这个仓库的默认分支上/);
  });

  test('检查和许可证的问题一起说', async t => {
    const files = { ...lampFiles, LICENSE: 'GNU GENERAL PUBLIC LICENSE', 'game.json': JSON.stringify(change(JSON.parse(lampFiles['game.json']), game => { game.entry = 'play.html'; })) };
    const { entry, problems } = await buildEntry({ id: 'Lamp/lamp-game', status: 'listed' }, setup(t, { files }).github);
    assert.equal(entry, null);
    assert.deepEqual(problems, ['入口页面存在：找不到入口页面 play.html', 'game.json 写的许可证是 MIT，GitHub 在这个版本里认出的是 GPL-3.0']);
  });
});

test('解压时拦下越界路径、符号链接、重名和谎报大小的包', async t => {
  const dir = tempDir(t);
  const open = async (data, name = 'out') => {
    fs.writeFileSync(path.join(dir, 'a.zip'), data);
    await unpack(path.join(dir, 'a.zip'), path.join(dir, name));
  };
  await assert.rejects(open(pack({ '../escaped.txt': 'x' })), /invalid relative path/);
  await assert.rejects(open(pack({ '/escaped.txt': 'x' })), /absolute path/);
  await assert.rejects(open(pack({ '..\\escaped.txt': 'x' })), /invalid characters/);
  await assert.rejects(open(pack({ 'A.txt': 'x', 'a.txt': 'y' }), 'twins'), /重名的文件 a\.txt/);
  await assert.rejects(open(pack(Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`${i}`, ''])))), /最多 10000 个/);

  const patch = (data, offset, value) => { data.writeUInt32LE(value, data.indexOf('PK\x01\x02', 0, 'latin1') + offset); return data; };
  await assert.rejects(open(patch(pack({ link: '/etc/passwd' }), 38, 0o120777 * 65536)), /符号链接 link/);
  await assert.rejects(open(patch(pack({ 'bomb.txt': 'x'.repeat(1_000_000) }), 24, 10), 'bomb'), /too many bytes/);
  await assert.rejects(open(patch(pack({ 'big.txt': 'x' }), 24, 500_000_001), 'big'), /超过 500 MB/);
  assert.equal(fs.existsSync(path.join(dir, 'escaped.txt')), false);

  await open(pack({ '目录/文件.txt': '内容' }), 'good');
  assert.equal(fs.readFileSync(path.join(dir, 'good', '目录', '文件.txt'), 'utf8'), '内容');
});

describe('核对登记库的 PR', { concurrency: 3 }, () => {
  const check = async (event, github, options) => {
    const lines = [];
    const passed = await checkPull(event, github, line => lines.push(line), options);
    return { passed, text: lines.join('\n') };
  };

  test('正确的条目通过；偷换游戏包、冒名登记不通过，并给出正确的内容', async t => {
    const context = setup(t);
    const { github, game } = context;
    const text = formatEntry(lampEntry(context));
    const good = await check(submit(context, { [lampFile]: text }), github);
    assert.equal(good.passed, true, good.text);

    game.releases[0].assets[0] = { name: 'lamp-game.zip', data: pack({ ...lampFiles, 'game.js': `${lampFiles['game.js']}\n// 换了内容` }), digest: null };
    const bad = await check(submit(context, { [lampFile]: text }, { author: 'mallory', branch: 'bad' }), github);
    assert.equal(bad.passed, false);
    assert.match(bad.text, /- release\.sha256：写的是 "[0-9a-f]{64}"，查到的是 "[0-9a-f]{64}"/);
    assert.match(bad.text, /- measured\.unpackedBytes：写的是 \d+，查到的是 \d+/);
    assert.match(bad.text, /- 提交人 mallory 不在这个版本的 game\.json 的 publishers 里/);
    assert.match(bad.text, /按这次查到的，应该是：\n\{\n {2}"schema": 1/);
  });

  test('没有显卡、10 秒后才出画面：平台收录的能通过，但写明没有检查；作者登记的会自动合并，不通过', async t => {
    const files = { ...lampFiles, 'index.html': Buffer.from(`<!doctype html><canvas width="640" height="360"></canvas><script>
      const pen = document.querySelector('canvas').getContext('webgl');
      setTimeout(() => {
        pen.enable(pen.SCISSOR_TEST);
        pen.scissor(0, 0, 320, 360);
        pen.clearColor(1, 0.8, 0.3, 1);
        pen.clear(pen.COLOR_BUFFER_BIT);
      }, 12_000);
    </script>`) };
    const context = setup(t, { files });
    const claim = status => formatEntry(lampEntry(context, entry => {
      entry.status = status;
      Object.assign(entry.measured, { render: 'webgl', input: [], unpackedBytes: sizeOf(files), firstFrameMs: 9_000 });
      if (status === 'indexed') entry.authored = { title: { zh: '点灯' }, summary: { zh: '点一下画面' }, tags: [], confirmedByAuthor: false };
    }));
    const indexed = await check(submit(context, { [lampFile]: claim('indexed') }, { branch: 'indexed' }), context.github, { noGpu: true });
    assert.equal(indexed.passed, true, indexed.text);
    assert.match(indexed.text, /- 10 秒内出画面（没有检查）/);
    assert.match(indexed.text, /“10 秒内出画面”没有检查。提交的人在自己电脑上测到 9 秒，请维护者合并前确认/);
    const listed = await check(submit(context, { [lampFile]: claim('listed') }, { branch: 'listed' }), context.github, { noGpu: true });
    assert.equal(listed.passed, false);
    assert.match(listed.text, /没有通过：\n- 10 秒内出画面：这台电脑没有显卡/);
  });

  test('排版、日期、位置不对，或者不是普通文件，都不通过', async t => {
    const context = setup(t);
    const { github, fork } = context;
    const compact = await check(submit(context, { [lampFile]: JSON.stringify(lampEntry(context)) }, { branch: 'compact' }), github);
    assert.match(compact.text, /没有通过：\n- 内容没错，但排版和字段顺序要和生成的一样$/);
    const old = await check(submit(context, { [lampFile]: formatEntry(lampEntry(context, ({ measured }) => { measured.checkedAt = '2020-01-01'; })) }, { branch: 'old' }), github);
    assert.match(old.text, /没有通过：\n- measured\.checkedAt：要在最近 30 天以内$/);
    const wrongPlace = await check(submit(context, { 'games/x.json': formatEntry(lampEntry(context)), 'games/y.json': '{ 坏的' }, { branch: 'place' }), github);
    assert.equal(wrongPlace.passed, false);
    assert.match(wrongPlace.text, /文件位置：应该是 games\/la\/lamp\/lamp-game\.json/);
    assert.match(wrongPlace.text, /不是正确的 JSON/);

    fork.git('checkout', '-q', '-B', 'link', 'origin/main');
    const target = fork.commit({ target: '/etc/passwd' }, 'link') && fork.read('link', 'target').sha;
    fork.git('update-index', '--add', '--cacheinfo', `120000,${target},${lampFile}`);
    fork.git('commit', '-q', '-m', 'link');
    const link = await check(context.hub.pull(context.registry, fork, 'link', 'lamp'), github);
    assert.equal(link.passed, false);
    assert.match(link.text, /不是普通文件/);
  });

  test('没有改条目，或者只是删除、下架，留给维护者', async t => {
    const context = setup(t);
    context.registry.commit({ [lampFile]: formatEntry(lampEntry(context)) });
    context.fork.git('fetch', '-q', 'origin');
    for (const [branch, files, expected] of [
      ['readme', { 'README.md': '改说明' }, /没有改登记条目/],
      ['remove', { [lampFile]: null }, /删除条目，由维护者决定/],
      ['block', { [lampFile]: formatEntry(lampEntry(context, entry => { entry.status = 'blocked'; })) }, /状态写的是 blocked，由维护者决定/]
    ]) {
      const { passed, text } = await check(submit(context, files, { branch }), context.github);
      assert.equal(passed, true);
      assert.match(text, expected);
    }

    const crowd = await check(submit(context, Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`games/${i}.json`, '{}'])), { branch: 'crowd' }), context.github);
    assert.equal(crowd.passed, false);
    assert.match(crowd.text, /请拆成几个 PR/);

    // 改名仓库在核对阶段也会被下架仓库编号拦住
    const renamedEntry = lampEntry(context, entry => {
      entry.id = 'evil/new-name';
      entry.repo.url = 'https://github.com/evil/new-name';
    });
    context.registry.commit({ 'blocked.json': JSON.stringify([context.game.id]) });
    context.fork.git('fetch', '-q', 'origin');
    const renamed = await check(submit(context, { [entryPath('evil/new-name')]: formatEntry(renamedEntry) }, { branch: 'renamed' }), context.github);
    assert.equal(renamed.passed, false);
    assert.match(renamed.text, /已在下架名单 blocked\.json 中/);
  });
});

describe('自动合并', () => {
  test('作者登记的条目核对通过后合并，之后还能更新', async t => {
    const context = setup(t);
    const { registry, fork, game, github } = context;
    const text = formatEntry(lampEntry(context));
    assert.equal(await mergePull(finished(submit(context, { [lampFile]: text })), github), 'PR #1 已合并。');
    assert.equal(registry.read('main', lampFile).data.toString(), text);
    assert.equal(registry.git('log', '-1', '--format=%s').toString().trim(), '登记 Lamp/lamp-game v1.0 (#1)');

    game.commit({ 'game.js': `${lampFiles['game.js']}\n` });
    game.release('v1.1', { 'lamp-game.zip': context.zip });
    fork.git('fetch', '-q', 'origin');
    const next = formatEntry(lampEntry(context, ({ release }) => { release.tag = 'v1.1'; release.commit = game.sha('v1.1'); }));
    assert.equal(await mergePull(finished(submit(context, { [lampFile]: next }, { branch: 'next' })), github), 'PR #2 已合并。');
    assert.equal(registry.read('main', lampFile).data.toString(), next);
  });

  // 每一条都只差一点就能合并。准备函数返回 PR，或者直接返回事件
  const good = context => ({ [lampFile]: formatEntry(lampEntry(context)) });
  const edited = edit => context => submit(context, { [lampFile]: formatEntry(lampEntry(context, edit)) });
  const refusals = {
    '核对没有通过': [context => finished(submit(context, good(context)), ({ workflow_run: run }) => { run.conclusion = 'failure'; }), /核对没有通过/],
    '通过的是另一个同名流程': [context => finished(submit(context, good(context)), ({ workflow_run: run }) => { run.path = '.github/workflows/fake.yml'; }), /核对没有通过/],
    '核对以后又有新提交': [context => {
      const event = submit(context, good(context));
      context.fork.commit({ 'README.md': '换了' }, 'add');
      return event;
    }, /又有新提交/],
    '还是草稿': [context => submit(context, good(context), { draft: true }), /没有对应的 PR/],
    '夹带修改核对程序': [context => submit(context, { ...good(context), '.github/workflows/check.yml': 'name: check\n' }), /改动不只是/],
    '夹带第二个条目': [context => submit(context, { ...good(context), 'games/ab/abc/other.json': '{}' }), /改动不只是/],
    '删除条目': [context => {
      context.registry.commit(good(context));
      context.fork.git('fetch', '-q', 'origin');
      return submit(context, { [lampFile]: null });
    }, /改动不只是/],
    '改成平台收录来绕过提交人核对': [edited(entry => { entry.status = 'indexed'; }), /不是作者自己登记的/],
    '放在别人的位置': [context => submit(context, { 'games/ot/other/game.json': formatEntry(lampEntry(context)) }), /条目格式不对/],
    '同一个字段写两遍': [context => submit(context, { [lampFile]: formatEntry(lampEntry(context)).replace('"status"', '"status": "indexed",\n  "status"') }), /条目格式不对/],
    '提交人没有权限': [context => submit(context, good(context), { author: 'mallory' }), /提交人 mallory 不在/],
    '标签指到了别的提交': [context => {
      const event = submit(context, good(context));
      context.game.commit({ 'game.js': '// 换了' });
      context.game.git('tag', '-f', 'v1.0');
      return event;
    }, /游戏仓库又有变化/],
    '仓库编号对不上': [edited(entry => { entry.repo.repositoryId = 1; }), /游戏仓库又有变化/],
    '已经下架': [context => {
      context.registry.commit({ [lampFile]: formatEntry(lampEntry(context, entry => { entry.status = 'blocked'; })) });
      context.fork.git('fetch', '-q', 'origin');
      return submit(context, good(context));
    }, /已经下架/],
    '已下架仓库改名重登（靠已有条目编号拦截）': [context => {
      const oldEntry = lampEntry(context, entry => {
        entry.id = 'evil/old-name';
        entry.repo.url = 'https://github.com/evil/old-name';
        entry.status = 'blocked';
      });
      context.registry.commit({ [entryPath('evil/old-name')]: formatEntry(oldEntry) });
      context.fork.git('fetch', '-q', 'origin');
      return submit(context, good(context));
    }, /改名也不能重新登记/],
    '已下架仓库改名重登（靠 blocked.json 拦截）': [context => {
      context.registry.commit({ 'blocked.json': JSON.stringify([{ repositoryId: context.game.id, id: 'evil/old-name', reason: '诱导执行命令' }]) });
      context.fork.git('fetch', '-q', 'origin');
      return submit(context, good(context));
    }, /已在下架名单 blocked\.json 中/],
    '同一个地址换成了另一个仓库': [context => {
      context.registry.commit({ [lampFile]: formatEntry(lampEntry(context, entry => { entry.repo.repositoryId = 1; })) });
      context.fork.git('fetch', '-q', 'origin');
      return submit(context, good(context));
    }, /换成了另一个仓库/],
    '提交以后维护者改过这个条目': [context => {
      context.registry.commit({ [lampFile]: formatEntry(lampEntry(context, entry => { entry.measured.firstFrameMs = 1; })) });
      context.fork.git('fetch', '-q', 'origin');
      const event = submit(context, good(context));
      context.registry.commit({ [lampFile]: formatEntry(lampEntry(context, entry => { entry.measured.firstFrameMs = 2; })) });
      return event;
    }, /主分支上的这个条目又改过/]
  };
  for (const [name, [prepare, expected]] of Object.entries(refusals)) {
    test(`不合并：${name}`, async t => {
      const context = setup(t);
      const event = prepare(context);
      const before = context.registry.sha('main');
      assert.match(await mergePull(event.workflow_run ? event : finished(event), context.github), expected);
      assert.equal(context.registry.sha('main'), before);
      assert.ok(context.hub.calls.every(({ method }) => method === 'GET'));
    });
  }

  test('不合并：提交号来自别人的 fork', async t => {
    const context = setup(t);
    const { hub, game, github } = context;
    const evil = hub.repo('mallory/lamp-game', null, { fork: 'Lamp/lamp-game' });
    const planted = evil.commit({ 'game.json': JSON.stringify(change(JSON.parse(lampFiles['game.json']), card => { card.publishers = ['mallory']; })) });
    hub.pull(game, evil, 'main', 'mallory');
    const entry = lampEntry(context, ({ release }) => Object.assign(release, { tag: null, commit: planted, asset: null, bytes: null, sha256: null }));
    const event = submit(context, { [lampFile]: formatEntry(entry) }, { author: 'mallory' });
    await assert.rejects(mergePull(finished(event), github), /不在这个仓库的默认分支上/);
    assert.ok(hub.calls.every(({ method }) => method === 'GET'));
  });
});

test('命令行：生成条目并写进登记库', async t => {
  const context = setup(t);
  const env = await context.hub.env(t);
  const dir = tempDir(t);
  const { status, stdout, stderr } = await runNode(['bin/wishplay.js', 'entry', 'Lamp/lamp-game', '--out', dir], env);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^已写入 .*lamp-game\.json\n$/);
  assert.match(stderr, /9 项检查全部通过。\n别人只能下载到本机玩：没有找到 GitHub Pages 上的网页版。/);
  const file = path.join(dir, lampFile);
  const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual({ ...entry, measured: { ...entry.measured, firstFrameMs: 100 } }, lampEntry(context));

  for (const [args, expected] of [
    [['Lamp/lamp-game', '--tag', 'v9'], /找不到标签 v9/],
    [['lamp-game'], /仓库要写成 作者\/仓库名/],
    [[file, '--tag', 'v1.0'], /以文件里写的为准/]
  ]) {
    const refused = await runNode(['bin/wishplay.js', 'entry', ...args], env);
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, '');
    assert.match(refused.stderr, expected);
  }
});

test('登记库的自动流程：从事件文件读取 PR，用退出码表示通不通过', async t => {
  const context = setup(t);
  const env = { ...await context.hub.env(t), GITHUB_EVENT_PATH: path.join(tempDir(t), 'event.json') };
  const flow = (step, event) => {
    fs.writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(event));
    return runNode(['packages/registry/workflow.js', step], env);
  };
  const bad = await flow('check', submit(context, { [lampFile]: '{}' }, { branch: 'bad' }));
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stdout, /没有通过：\n- schema：缺少这一项/);

  const pull = submit(context, { [lampFile]: formatEntry(lampEntry(context)) });
  const good = await flow('check', pull);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /核对通过。\n$/);
  assert.equal((await flow('merge', finished(pull))).stdout, 'PR #2 已合并。\n');
  assert.equal(context.registry.read('main', lampFile).data.toString(), formatEntry(lampEntry(context)));
});

test('GitHub 偶尔出错时重试，查询次数用完时说明怎么办', async () => {
  let calls = 0;
  const github = replies => createGitHub({ fetch: async () => (calls++, replies.shift()) });
  assert.deepEqual(await github([new Response('', { status: 502 }), Response.json({ id: 1 })]).get('/repos/a/b'), { id: 1 });
  assert.equal(calls, 2);
  assert.equal(await github([Response.json({ message: 'Repository access blocked' }, { status: 451 })]).get('/repos/a/b'), null);
  await assert.rejects(github([Response.json({}, { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' } })]).get('/x'), /查询次数用完了.*gh auth login/);
  await assert.rejects(github([Response.json({ message: 'Not mergeable' }, { status: 405 })]).put('/x', {}), /GitHub 返回 405：Not mergeable/);
  await assert.rejects(github([Response.json({}, { status: 500 })]).put('/x', {}), /GitHub 返回 500/);
});

test('复查登记库：发现新版本与失效仓库，默认只读，加 write 才写回', async t => {
  const context = setup(t);
  const { hub, game, github } = context;
  const dir = tempDir(t);
  const keepFile = path.join(dir, lampFile);
  fs.mkdirSync(path.dirname(keepFile), { recursive: true });
  fs.writeFileSync(keepFile, formatEntry(lampEntry(context)));

  const gone = hub.repo('someone/gone-game', goodFiles);
  gone.private = true;
  const goneFile = path.join(dir, entryPath('someone/gone-game'));
  fs.mkdirSync(path.dirname(goneFile), { recursive: true });
  fs.writeFileSync(goneFile, formatEntry(lampEntry(context, e => {
    e.id = 'someone/gone-game';
    e.repo = { url: 'https://github.com/someone/gone-game', repositoryId: gone.id, license: 'MIT', forkOf: null };
  })));

  // 第一次：Lamp/lamp-game 无变化，someone/gone-game 已失效
  const first = await refreshRegistry(dir, github);
  assert.equal(first.unchanged, 1);
  assert.equal(first.unavailable, 1);
  assert.match(describeRefresh(first), /只读复查/);
  assert.equal(JSON.parse(fs.readFileSync(goneFile, 'utf8')).status, 'listed');

  // 发布 v1.1，加 --write 复查写回
  game.commit({ 'game.js': `${lampFiles['game.js']}\n// v1.1` });
  game.release('v1.1', { 'lamp-game.zip': context.zip });
  const second = await refreshRegistry(dir, github, { write: true });
  assert.equal(second.updated, 1);
  assert.equal(second.unavailable, 1);
  assert.equal(JSON.parse(fs.readFileSync(keepFile, 'utf8')).release.tag, 'v1.1');
  assert.equal(JSON.parse(fs.readFileSync(goneFile, 'utf8')).status, 'unavailable');

  // 命令行支持 --out 输出复查 JSON 报告
  const reportFile = path.join(tempDir(t), 'out', 'refresh.json');
  const cli = await runNode(['bin/wishplay.js', 'refresh', dir, '--out', reportFile], await hub.env(t));
  assert.equal(cli.status, 0, cli.stderr);
  const saved = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  assert.equal(saved.checked, 1);
  assert.equal(saved.unchanged, 1);
});

test('复查登记库守卫：拦截新增外部请求、许可证变更与网页版退化', { timeout: 60_000 }, async t => {
  const hub = fakeGitHub(t);
  const github = createGitHub(hub);
  const { 'index.html': page, 'game.js': script, LICENSE } = goodFiles;
  const dir = tempDir(t);

  // 1. 新增外部请求
  const netRepo = hub.repo('alice/net-game', { LICENSE, 'index.html': page, 'game.js': script });
  const netBuilt = await buildEntry({ id: 'alice/net-game', status: 'indexed', release: {}, authored: { title: { zh: '网游测试' }, summary: { zh: '说明' }, tags: ['动作'] } }, github);
  assert.ok(netBuilt.entry);
  const netFile = path.join(dir, entryPath('alice/net-game'));
  fs.mkdirSync(path.dirname(netFile), { recursive: true });
  fs.writeFileSync(netFile, formatEntry(netBuilt.entry));
  netRepo.commit({ 'game.js': `${script}\nfetch('https://cdn.example/track.js').catch(() => {});` });

  // 2. 许可证变更（MIT -> GPL-3.0）
  const licRepo = hub.repo('alice/lic-game', { LICENSE, 'index.html': page, 'game.js': script });
  const licBuilt = await buildEntry({ id: 'alice/lic-game', status: 'indexed', release: {}, authored: { title: { zh: '许可测试' }, summary: { zh: '说明' }, tags: ['动作'] } }, github);
  assert.ok(licBuilt.entry);
  const licFile = path.join(dir, entryPath('alice/lic-game'));
  fs.mkdirSync(path.dirname(licFile), { recursive: true });
  fs.writeFileSync(licFile, formatEntry(licBuilt.entry));
  licRepo.license = 'GPL-3.0';
  licRepo.commit({ LICENSE: 'GNU GENERAL PUBLIC LICENSE Version 3' });

  // 3. 网页版退化（原本 sameAsRelease: true，新版本网页未同步）
  const webRepo = hub.repo('alice/web-game', { LICENSE, 'index.html': page, 'game.js': script });
  webRepo.pages = { 'index.html': page, 'game.js': script };
  const webBuilt = await buildEntry({ id: 'alice/web-game', status: 'indexed', release: {}, authored: { title: { zh: '网页测试' }, summary: { zh: '说明' }, tags: ['动作'] } }, github);
  assert.equal(webBuilt.entry?.web?.sameAsRelease, true);
  const webFile = path.join(dir, entryPath('alice/web-game'));
  fs.mkdirSync(path.dirname(webFile), { recursive: true });
  fs.writeFileSync(webFile, formatEntry(webBuilt.entry));
  webRepo.commit({ 'game.js': `${script}\n// unpushed to pages` });

  const report = await refreshRegistry(dir, github, { write: true });
  assert.equal(report.failed, 3);
  assert.equal(report.updated, 0);
  const byId = Object.fromEntries(report.results.map(r => [r.id, r]));
  assert.match(byId['alice/net-game'].problems.join('；'), /新增了外部请求：cdn\.example/);
  assert.match(byId['alice/lic-game'].problems.join('；'), /许可证从 MIT 变更为 GPL-3\.0/);
  assert.match(byId['alice/web-game'].problems.join('；'), /无法继续在线试玩/);
  // 任何退化都不会改写原条目
  assert.equal(JSON.parse(fs.readFileSync(netFile, 'utf8')).release.commit, netBuilt.entry.release.commit);
  assert.equal(JSON.parse(fs.readFileSync(licFile, 'utf8')).release.commit, licBuilt.entry.release.commit);
  assert.equal(JSON.parse(fs.readFileSync(webFile, 'utf8')).release.commit, webBuilt.entry.release.commit);
});

test('候选筛选：跳过已收录、已下架与关键词排除的仓库，输出 result.jsonl 和候选条目', async t => {
  const hub = fakeGitHub(t);
  const { 'index.html': page, 'game.js': script, LICENSE } = goodFiles;

  const goodRepo = hub.repo('alice/star-jump', { LICENSE, 'docs/index.html': page, 'docs/game.js': script });
  goodRepo.stars = 50;
  goodRepo.pages = { 'index.html': page, 'game.js': script };
  goodRepo.pagesFrom = { build_type: 'legacy', source: { branch: 'main', path: '/docs' }, cname: null };

  const blockedRepo = hub.repo('evil/banned-game', { LICENSE, 'index.html': page, 'game.js': script });
  blockedRepo.stars = 99;
  blockedRepo.pages = { 'index.html': page, 'game.js': script };

  const cloneRepo = hub.repo('bob/flappy-clone', { LICENSE, 'index.html': page, 'game.js': script });
  cloneRepo.stars = 80;
  cloneRepo.pages = { 'index.html': page, 'game.js': script };

  const registryDir = tempDir(t);
  fs.writeFileSync(path.join(registryDir, 'blocked.json'), JSON.stringify([blockedRepo.id]));
  const out = tempDir(t);

  const report = await scanCandidates(createGitHub(hub), {
    topics: ['html5-game'],
    licenses: ['mit'],
    minStars: 5,
    delayMs: 0,
    registryDir,
    out
  });
  assert.equal(report.passed, 1);
  assert.equal(report.online, 1);
  assert.deepEqual(report.results.map(r => r.id), ['alice/star-jump']);
  assert.match(describeScan(report), /alice\/star-jump.*网页可玩/);
  assert.ok(fs.existsSync(path.join(out, 'result.jsonl')));
  assert.ok(fs.existsSync(path.join(out, 'registry', entryPath('alice/star-jump'))));
});

const singlePage = Buffer.from(goodFiles['index.html'].toString().replace('<script src="game.js"></script>', `<script>${goodFiles['game.js']}</script>`));
const indexed = id => ({ id, status: 'indexed', authored: { title: { zh: '点灯' }, summary: { zh: '点击灯泡' }, tags: ['解谜'] } });

test('单文件 HTML：核对锁定版本的声明和后来补齐的许可证，复查时拒绝同标签换包', async t => {
  const hub = fakeGitHub(t);
  const github = createGitHub(hub);
  const game = hub.repo('dev/drive', { 'package.json': '{"license":"ISC"}', 'index.html': '/*BUNDLE*/' });
  const html = Buffer.from(singlePage + '<script>if (devicePixelRatio !== 0.5 || innerWidth !== 1280) throw Error("unexpected screen")</script>');
  game.release('v1', { 'drive.html': html });
  const draft = indexed(game.name);
  assert.match((await buildEntry(draft, github)).problems.join(), /没有认出许可证/);
  game.commit({ LICENSE: goodFiles.LICENSE });
  assert.match((await buildEntry(draft, github)).problems.join(), /没有认出许可证/);
  game.commit({ LICENSE: 'ISC License' });
  const { entry, problems } = await buildEntry(draft, github);
  assert.deepEqual(problems, []);
  assert.equal(entry.repo.license, 'ISC');
  assert.equal(entry.release.commit, game.sha('v1'));
  assert.equal(entry.release.asset, 'drive.html');
  assert.equal(entry.release.entry, 'index.html');
  assert.equal(entry.release.sha256, sha256(html));
  assert.equal(entry.measured.unpackedBytes, html.length);
  assert.equal(entry.web, undefined);
  assert.ok((await buildEntry(entry, github)).entry);
  const dir = tempDir(t);
  const file = path.join(dir, entryPath(game.name));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, formatEntry(entry));
  assert.equal((await refreshRegistry(dir, github)).unchanged, 1);
  const asset = game.releases[0].assets[0];
  asset.data = Buffer.from('changed');
  asset.digest = `sha256:${sha256(asset.data)}`;
  await assert.rejects(buildEntry(entry, github), /锁定的校验值/);
  assert.equal((await refreshRegistry(dir, github, { write: true })).failed, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), formatEntry(entry));
});

test('单文件 HTML：同名选择、ZIP 优先、入口固定，不放宽作者登记或跳过运行检查', async t => {
  const hub = fakeGitHub(t);
  const github = createGitHub(hub);
  const game = hub.repo('dev/play', { LICENSE: goodFiles.LICENSE });
  game.release('v1', { 'one.htm': singlePage, 'two.html': '<script>throw Error("broken")</script><h1>坏游戏</h1>' });
  const draft = indexed(game.name);
  await assert.rejects(buildEntry(draft, github), /请选一个/);
  const pick = (asset, entry) => buildEntry({ ...draft, release: { asset, entry } }, github);
  await assert.rejects(pick('one.htm', '../x.html'), /入口固定/);
  assert.match((await pick('two.html')).problems.join(), /broken/);
  await assert.rejects(buildEntry({ ...draft, status: 'listed', release: { asset: 'one.htm' } }, github), /只适用于平台收录/);
  game.release('v2', { 'game.zip': pack(goodFiles), 'one.htm': singlePage });
  assert.equal((await buildEntry(draft, github)).entry.release.asset, 'game.zip');
  assert.equal((await pick('one.htm')).entry.release.asset, 'one.htm');
});

test('搜索：新作与经典轮流入选，接受 ISC 和无 Pages 的 HTML 附件，按编号去重，轮换历史', async t => {
  const hub = fakeGitHub(t);
  const github = createGitHub(hub);
  const games = ['new', 'old', 'other'].map(name => {
    const repo = hub.repo(`dev/${name}`, { LICENSE: 'ISC License' });
    repo.release('v1', { 'game.html': singlePage });
    return { id: repo.id, full_name: repo.name, license: { spdx_id: 'ISC' }, size: 90000, stargazers_count: name === 'old' ? 900 : 10 };
  });
  const queries = [];
  const get = github.get;
  github.get = async url => {
    if (!url.startsWith('/search/')) return get(url);
    const q = new URL(url, 'https://api.github.com').searchParams.get('q');
    queries.push(q);
    return { items: q.includes('pushed:<') ? [games[1]] : [games[0], games[2], games[0]] };
  };
  const history = path.join(tempDir(t), 'seen.json');
  const options = { topics: ['game-jam'], keywords: ['"play in your browser"'], delayMs: 0, since: '2026-08-01', limit: 2, history };
  const report = await scanCandidates(github, options);
  assert.equal(report.passed, 2);
  assert.equal(report.searched, 3);
  assert.deepEqual(report.results.map(r => r.id), ['dev/old', 'dev/new']);
  assert.ok(queries.some(q => q.includes('pushed:<2026-08-01')));
  assert.ok(queries.some(q => q.includes('"play in your browser" pushed:>=2026-08-01')));
  assert.ok(queries.every(q => !q.includes('license:')));
  assert.equal((await scanCandidates(github, { ...options, limit: 1 })).results[0].id, 'dev/other');
  queries.length = 0;
  assert.equal((await scanCandidates(github, { repos: ['dev/old'] })).passed, 1);
  assert.deepEqual(queries, []);
  await assert.rejects(scanCandidates(github, { limit: 301 }), /1 到 300/);
  await assert.rejects(scanCandidates(github, { repos: ['../outside'] }), /作者/);
});
