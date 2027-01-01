// 准备发布：给出的 git 命令真的运行，推送到本机的仓库；GitHub 和 gh 用 fake-github.js 代替，全程不联网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { entryPath } from '../packages/formats/index.js';
import { describePublish, preparePublish } from '../packages/projects/publish.js';
import { buildEntry, formatEntry } from '../packages/registry/entry.js';
import { createGitHub } from '../packages/registry/github.js';
import { loadLibrary, prepareFork, searchLibrary } from '../packages/registry/library.js';
import { readyToPublish } from './fake-github.js';
import { goodGame, runNode, tempDir } from './helpers.js';

test('更新已有的仓库：接在线上的内容后面，中途断了只给剩下的命令', { timeout: 120_000 }, async t => {
  const { hub, dir, prepare, run, leftovers } = readyToPublish(t, { edit: game => { game.entry = 'play/index.html'; } });
  fs.mkdirSync(path.join(dir, 'play'));
  for (const name of ['index.html', 'game.js']) fs.renameSync(path.join(dir, name), path.join(dir, 'play', name));
  fs.writeFileSync(path.join(dir, 'lines.txt'), '一\r\n二\n');
  const repo = hub.repo('lamp/lamp-game', { '.github/workflows/ci.yml': 'name: ci', '.gitattributes': '* text eol=lf\n', '.gitignore': '*.js\n', 'game.json': '{}', 'old.css': '' });
  repo.commit({ 'index.html': '旧的网页版' }, 'gh-pages');
  repo.pages = {};
  const tips = [repo.sha('main'), repo.sha('gh-pages')];

  const plan = await prepare({ tag: 'v1.1.0' });
  assert.deepEqual(plan.commands, [
    'git push origin main',
    'git push origin gh-pages v1.1.0',
    'gh api --method PUT repos/lamp/lamp-game/immutable-releases',
    'gh release create v1.1.0 ../lamp-game-v1.1.0.zip ../cover.webp --repo lamp/lamp-game --verify-tag --title v1.1.0 --notes-file ../notes.md'
  ]);
  assert.match(describePublish(plan), /- 仓库：更新 https:[^]*会换掉那里现在的内容\n[^]*- 仓库里会改动 7 个文件：\n {2}新增 LICENSE\n {2}修改 game\.json\n {2}新增 lines\.txt\n {2}删掉 old\.css\n {2}新增 play\/\.nojekyll\n {2}新增 play\/game\.js\n {2}新增 play\/index\.html\n/);

  hub.run(plan.commands[0], plan.cwd);
  const rest = await prepare({ tag: 'v1.1.0' });
  assert.deepEqual(rest.commands, plan.commands.slice(1));
  assert.match(describePublish(rest), /仓库里的文件和线上一样，没有改动/);
  assert.deepEqual(leftovers(), [path.basename(path.dirname(rest.cwd))]); // 只留最近备好的一份
  run(rest);
  const files = repo.files('main');
  assert.deepEqual(Object.keys(files), ['.gitattributes', '.github/workflows/ci.yml', '.gitignore', 'LICENSE', 'game.json', 'lines.txt', 'play/.nojekyll', 'play/game.js', 'play/index.html']);
  assert.equal(files['lines.txt'].toString(), '一\r\n二\n');
  // 入口页面在子目录里，网页版只放那个目录
  assert.deepEqual(Object.keys(repo.files('gh-pages')), ['.nojekyll', 'game.js', 'index.html']);
  assert.deepEqual([repo.sha('main^'), repo.sha('gh-pages^')], tips);

  // 标签推上去了，还没有发布，又改了游戏
  repo.releases = [];
  fs.writeFileSync(path.join(dir, 'lines.txt'), '三');
  await assert.rejects(prepare({ tag: 'v1.1.0' }), /标签 v1\.1\.0 在 lamp\/lamp-game 里已经用在别的内容上了，换一个版本号/);
  assert.equal(leftovers().length, 1); // 没备好，上一份还留着
});

test('不能发布时说明原因，不留下东西', { timeout: 60_000 }, async t => {
  const { hub, dir, prepare, leftovers } = readyToPublish(t, { accounts: [{ login: 'oak', type: 'User' }, { login: 'studio', type: 'Organization' }] });
  await assert.rejects(preparePublish(dir, { repo: 'lamp/lamp-game', tag: 'v1.0.0' }, createGitHub({ fetch: hub.fetch })), /还没有登录 GitHub，或者找不到 gh 命令/);
  hub.repo('lamp/diary', { 'a.txt': '' }).private = true;
  hub.repo('oak/tree', { 'a.txt': '' });
  const other = hub.repo('lamp/other', { LICENSE: '别的项目', 'main.py': '' });
  other.pages = {};
  other.pagesFrom = { build_type: 'workflow', source: { branch: 'main', path: '/' } };
  for (const [options, expected] of [
    [{ repo: 'lamp' }, /仓库要写成 作者\/仓库名/],
    [{ repo: 'lamp/x;rm' }, /仓库要写成 作者\/仓库名/],
    [{ tag: '1.0' }, /版本号要写成 v1\.0\.0 这样/],
    [{ tag: 'v1.0.0 --help' }, /版本号要写成 v1\.0\.0 这样/],
    [{ repo: 'oak/lamp-game' }, /登录的账号是 lamp，不能在 oak 下面建仓库。可以发布到 lamp\/lamp-game/],
    [{ repo: 'nobody/lamp-game' }, /不能在 nobody 下面建仓库/],
    [{ repo: 'lamp/diary' }, /lamp\/diary 是私有仓库/],
    [{ repo: 'oak/tree' }, /登录的账号 lamp 不能往 oak\/tree 推送/],
    [{ repo: 'lamp/other' }, /lamp\/other 的网页版用了自己的域名，或者不是从分支的根目录发布的/],
    [{ repo: 'lamp/other', web: false }, /lamp\/other 里已经有别的内容，发布会删掉其中 1 个文件，例如 main\.py。先看看仓库名有没有写错/]
  ]) await assert.rejects(prepare(options), expected);

  // 命令行用同样的说法报错
  const env = await hub.env(t);
  const { status, stdout, stderr } = await runNode(['bin/wishplay.js', 'prepare', dir, '--repo', 'lamp/diary', '--tag', 'v1.0.0'], env);
  assert.deepEqual([status, stdout], [1, '']);
  assert.match(stderr, /^lamp\/diary 是私有仓库/);

  // 检查的是真正会发布的内容，本机能打开的文件也可能没放进去
  fs.writeFileSync(path.join(dir, '.gitignore'), '*.html\n');
  await assert.rejects(prepare({ repo: 'studio/lamp-game' }), /入口页面 index\.html 被 \.gitignore 排除了/);
  fs.writeFileSync(path.join(dir, '.gitignore'), '*.js\n');
  fs.writeFileSync(path.join(dir, 'game.json'), fs.readFileSync(path.join(dir, 'game.json'), 'utf8').replace('Lamp"]', 'oak"]'));
  await assert.rejects(prepare({ repo: 'studio/lamp-game' }), /^Error: 还不能发布：\n[^]*找不到文件 game\.js\n- 登录的账号 lamp 不在 game\.json 的 publishers 里，发布以后没法登记\n- \.gitignore 排除的没有放进发布包：game\.js$/);
  assert.deepEqual(leftovers(), []);
  assert.ok(hub.calls.every(({ method }) => method === 'GET'));
});

test('带构建步骤的项目（--dist）：主分支留源码，发布包和网页版放产物，两步可走完登记', { timeout: 120_000 }, async t => {
  const { hub, dir, prepare, run } = readyToPublish(t);
  // 模拟一个 Vite 项目：源码放在 src/，构建产物在 dist/（不含 game.json 与 LICENSE，发布准备自动从根目录补齐）
  const distDir = path.join(dir, 'dist');
  fs.mkdirSync(distDir);
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'main.ts'), 'export const hello = 1;\n');
  for (const name of ['index.html', 'game.js']) fs.renameSync(path.join(dir, name), path.join(distDir, name));
  fs.writeFileSync(path.join(dir, '.gitignore'), 'dist/\n');

  const plan = await prepare({ tag: 'v1.0.0', dist: 'dist' });
  assert.match(describePublish(plan), /构建产物：.*dist（发布包和网页版来自这里，主分支保留源码）/);
  run(plan);

  const repo = hub.find('lamp/lamp-game');
  assert.ok(repo.files('main')['src/main.ts']);
  assert.equal(repo.files('main')['dist/index.html'], undefined);
  assert.deepEqual(Object.keys(repo.files('gh-pages')).sort(), ['.nojekyll', 'LICENSE', 'game.js', 'game.json', 'index.html']);
  repo.pages = Object.fromEntries(Object.entries(repo.files('gh-pages')));

  // 二次调用，验证构建产物发布的版本也能顺利准备登记条目
  const regPlan = await prepare({ tag: 'v1.0.0', dist: 'dist' });
  assert.match(describePublish(regPlan), /登记条目也备好了/);
});

test('搜库 → Fork → 改版 → 重新准备发布闭环', { timeout: 120_000 }, async t => {
  const { hub, github, run } = readyToPublish(t);
  const goodFiles = Object.fromEntries(['index.html', 'game.js', 'game.json', 'LICENSE'].map(f => [f, fs.readFileSync(path.join(goodGame, f), 'utf8')]));
  // 1. 准备一个已收录在本地登记库里的开源游戏
  const originGame = JSON.parse(goodFiles['game.json']);
  originGame.title = { zh: '星灯原版', en: 'Star Lamp' };
  originGame.publishers = ['origin'];
  const originRepo = hub.repo('origin/star-lamp', { ...goodFiles, 'game.json': JSON.stringify(originGame, null, 2) });
  originRepo.pages = { 'index.html': goodFiles['index.html'], 'game.js': goodFiles['game.js'] };
  const built = await buildEntry({ id: 'origin/star-lamp', status: 'listed', release: {} }, github);
  assert.equal(built.entry?.web?.sameAsRelease, true);

  const registryDir = tempDir(t);
  const entryFile = path.join(registryDir, entryPath('origin/star-lamp'));
  fs.mkdirSync(path.dirname(entryFile), { recursive: true });
  fs.writeFileSync(entryFile, formatEntry(built.entry));

  // 2. 搜库并准备 Fork 命令
  const { games, blockedIds } = await loadLibrary({ source: registryDir });
  const found = searchLibrary(games, { query: '星灯', onlineOnly: true });
  assert.equal(found.items.length, 1);
  assert.equal(found.items[0].id, 'origin/star-lamp');

  const workDir = path.join(tempDir(t), 'star-lamp-remix');
  const forkPlan = prepareFork(games, { id: found.items[0].id, dir: workDir, blockedIds });
  assert.equal(forkPlan.commit, built.entry.release.commit);
  assert.match(forkPlan.note, /MIT/);

  // 3. 按 prepareFork 给出的命令克隆到锁定提交，并改版（保留原 LICENSE）
  for (const cmd of forkPlan.commands) hub.run(cmd, path.dirname(workDir));
  const remixMeta = JSON.parse(fs.readFileSync(path.join(workDir, 'game.json'), 'utf8'));
  remixMeta.title = { zh: '星灯改版', en: 'Star Lamp Remix' };
  remixMeta.publishers = ['lamp'];
  fs.writeFileSync(path.join(workDir, 'game.json'), `${JSON.stringify(remixMeta, null, 2)}\n`);
  fs.writeFileSync(path.join(workDir, 'game.js'), `${goodFiles['game.js']}\n// remix by lamp\n`);

  // 4. 用改版后的目录走发布准备、推送发布，再二次准备登记条目
  const pubPlan = await preparePublish(workDir, { repo: 'lamp/star-lamp-remix', tag: 'v1.0.0', web: true }, github);
  assert.match(describePublish(pubPlan), /星灯改版/);
  run(pubPlan);
  const remixRepo = hub.find('lamp/star-lamp-remix');
  remixRepo.pages = Object.fromEntries(Object.entries(remixRepo.files('gh-pages')));

  const regPlan = await preparePublish(workDir, { repo: 'lamp/star-lamp-remix', tag: 'v1.0.0', web: true }, github);
  assert.match(describePublish(regPlan), /登记条目也备好了/);
});

test('第三方库的许可证有疑问时，备发布时提醒作者，但不拦着', { timeout: 60_000 }, async t => {
  const { dir, prepare } = readyToPublish(t);
  fs.mkdirSync(path.join(dir, 'vendor'));
  fs.writeFileSync(path.join(dir, 'vendor/water.glsl'), '// Prosperity Public License 3.0.0\n');
  fs.writeFileSync(path.join(dir, 'credits.json'), JSON.stringify([{ files: ['vendor/water.glsl'], name: '水面', license: 'Prosperity-3.0.0' }]));
  assert.match(describePublish(await prepare()), /\n- 提醒：vendor\/water\.glsl 提到了 Prosperity，商业使用只能试用 30 天。[^\n]*\n- 提醒：credits\.json 里的 水面 写的许可证是 Prosperity-3\.0\.0，不是 OSI 认可的开源许可证/);
});
