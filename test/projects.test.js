// 用模板新建游戏，在本机打开游戏目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { publicFiles } from '../packages/checks/index.js';
import { openBrowser } from '../packages/checks/play.js';
import { createGame, previewGame, templates } from '../packages/projects/index.js';
import { copyGame, raw, root, tempDir } from './helpers.js';

test('新建的游戏换上了标题和作者，其他文件和模板一样', t => {
  for (const [template, oldName] of [['blank', /未命名|Untitled/], ['2d', /拾灯|Lamp Keeper/], ['3d', /踏云|Cloud Hopper/], ['puzzle', /引月|Moonlight Mirrors/], ['defense', /年来了|Nian Is Coming/], ['rhythm', /听雨|Rain on Lotus/]]) {
    const dir = path.join(tempDir(t), '新游戏');
    assert.equal(createGame(dir, { template, title: ' 云 & <"雾"> ', author: 'octocat' }), dir);
    const read = name => fs.readFileSync(path.join(dir, name), 'utf8');

    const game = JSON.parse(read('game.json'));
    assert.deepEqual(game.title, { zh: '云 & <"雾">' });
    assert.deepEqual(game.publishers, ['octocat']);
    assert.match(read('LICENSE'), new RegExp(`Copyright \\(c\\) ${new Date().getFullYear()} octocat`));
    // 标题里的符号不能变成网页代码
    assert.match(read('index.html'), /<title>云 &#38; &#60;&#34;雾&#34;&#62;<\/title>[^]*<h1>云 &#38; &#60;&#34;雾&#34;&#62;<\/h1>/);
    assert.match(read('README.md'), /^# 云 & <"雾">\n/);
    assert.match(read('AGENTS.md'), /《云 & <"雾">》/);

    const files = publicFiles(dir);
    const source = publicFiles(path.join(root, 'templates', template));
    assert.deepEqual([...files.keys()].sort(), [...source.keys()].sort());
    const changed = [...files].filter(([name, file]) => !fs.readFileSync(file).equals(fs.readFileSync(source.get(name)))).map(([name]) => name);
    assert.deepEqual(changed.sort(), ['AGENTS.md', 'LICENSE', 'README.md', 'game.json', 'index.html']);
    for (const name of [...files.keys()].filter(name => /\.(md|html|json)$/.test(name))) assert.doesNotMatch(read(name), oldName, name);
  }
});

test('标题没有汉字时写成英文名，没写作者就先空着', t => {
  const dir = path.join(tempDir(t), 'a', 'b');
  createGame(dir, { title: 'Night Walk' });
  const { title, publishers, engine } = JSON.parse(fs.readFileSync(path.join(dir, 'game.json'), 'utf8'));
  assert.deepEqual([title, publishers, engine], [{ en: 'Night Walk' }, ['your-github-name'], 'phaser@4.3.0']);
});

test('不动已经有东西的目录，参数不对时什么都不建', t => {
  const home = tempDir(t);
  const taken = path.join(home, 'taken');
  const fresh = path.join(home, 'fresh');
  fs.mkdirSync(taken);
  createGame(taken, { title: '空目录可以用' });
  const before = [...publicFiles(taken).keys()];
  for (const [dir, options, expected] of [
    [taken, {}, /^目录里已经有东西了，请换一个新目录：/],
    [path.join(taken, 'game.json'), {}, /^这里已经有一个同名的文件：/],
    [fresh, { template: '4d' }, /^没有这个模板：4d。可以选 blank、2d、3d、puzzle、defense、rhythm$/],
    [fresh, { template: 'constructor' }, /^没有这个模板：constructor/],
    [fresh, { title: '  ' }, /^title/],
    [fresh, { idea: '长'.repeat(5001) }, /^游戏创意最多 5000 字，现在有 5001 字$/],
    [fresh, { idea: ['不是文字'] }, /^游戏创意要写成文字$/],
    [fresh, { author: 'bad name' }, /^publishers\.0：要写 GitHub 用户名$/]
  ]) assert.throws(() => createGame(dir, { title: '新游戏', ...options }), error => expected.test(error.message), String(expected));
  assert.deepEqual([...publicFiles(taken).keys()], before);
  assert.equal(fs.existsSync(fresh), false);
  assert.deepEqual(Object.keys(templates), ['blank', '2d', '3d', 'puzzle', 'defense', 'rhythm']);
});

test('创意的原话写在 design.md 最前面，其他文件不受影响', t => {
  const idea = '  深夜便利店，客人都是妖怪。\r\n\r\n# 猜错三次就 $& 关门 <b>\n';
  for (const template of Object.keys(templates)) {
    const make = options => createGame(path.join(tempDir(t), '新游戏'), { template, title: '便利店', author: 'octocat', ...options });
    const [plain, wished] = [make(), make({ idea })].map(publicFiles);
    const changed = [...wished].filter(([name, file]) => !fs.readFileSync(file).equals(fs.readFileSync(plain.get(name)))).map(([name]) => name);
    assert.deepEqual(changed, ['design.md'], template);
    const design = fs.readFileSync(wished.get('design.md'), 'utf8');
    assert.ok(design.startsWith('# 设计\n\n## 用户的创意\n\n> 深夜便利店，客人都是妖怪。\n>\n> # 猜错三次就 $& 关门 <b>\n\n'), design);
    assert.equal(design.includes('下面写的还是样本游戏的设计'), template !== 'blank');
    assert.ok(design.endsWith(fs.readFileSync(plain.get('design.md'), 'utf8').replace('# 设计\n', '')));
  }
});

test('预览只提供会发布的文件，只认自己的地址', async t => {
  const dir = copyGame(t);
  const outside = path.join(path.dirname(dir), 'outside.txt');
  fs.writeFileSync(outside, '目录外面的文件');
  for (const name of ['.env', 'node_modules/x.js', '素材/灯 #1.txt', 'sub/index.html']) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), name);
  }
  if (process.platform !== 'win32') { // Windows 上建符号链接要管理员权限
    fs.symlinkSync(outside, path.join(dir, 'link.txt'));
    fs.mkdirSync(path.join(dir, 'linked'));
    fs.symlinkSync(outside, path.join(dir, 'linked', 'index.html'));
    fs.symlinkSync(path.dirname(dir), path.join(dir, 'up'));
  }
  const site = await previewGame(dir);
  t.after(() => site.close());
  assert.match(site.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);

  const page = await fetch(site.url);
  assert.equal(await page.text(), fs.readFileSync(path.join(dir, 'index.html'), 'utf8')); // 原样提供，没有加东西
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(await (await fetch(`${site.url}${encodeURIComponent('素材')}/${encodeURIComponent('灯 #1.txt')}`)).text(), '素材/灯 #1.txt');
  assert.equal(await (await fetch(`${site.url}sub/`)).text(), 'sub/index.html');

  const { host } = new URL(site.url);
  for (const address of ['/.env', '/%2eenv', '/node_modules/x.js', '/INDEX.html', '/link.txt', '/linked/', '/up/outside.txt', '/../outside.txt', '/%2e%2e%2foutside.txt', '/..%5coutside.txt', '/%E0%A4%A', '/nope']) {
    assert.equal(await raw(site.url, { path: address, headers: { host } }), 404, address);
  }
  assert.equal(await raw(site.url, { path: '/', headers: { host: 'evil.example' } }), 403);

  // 改了文件，刷新就是新的
  fs.writeFileSync(path.join(dir, 'index.html'), '改过了');
  assert.equal(await (await fetch(site.url)).text(), '改过了');
});

test('预览开着的时候改了文件，页面自己刷新', { timeout: 60_000 }, async t => {
  const dir = copyGame(t);
  // 页面只准运行自己网站上的脚本，刷新用的那一行也不能被拦下
  const write = title => fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'self'"><title>${title}</title><iframe src="inner.html"></iframe>`);
  write('first');
  for (const name of ['inner.html', 'favicon.ico']) fs.writeFileSync(path.join(dir, name), name);
  const site = await previewGame(dir);
  t.after(() => site.close());
  const { browser, page } = await openBrowser(async browser => ({ browser, page: await browser.newPage() }));
  t.after(() => browser.close());
  const problems = [];
  page.on('console', message => problems.push(message.text()));
  let loads = 0;
  page.on('load', () => { loads += 1; });

  await page.goto(site.url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1_500);
  assert.deepEqual([await page.title(), loads], ['first', 1]); // 没改就不刷新
  write('second');
  await page.waitForFunction(() => document.title === 'second');
  fs.mkdirSync(path.join(dir, 'assets', 'new'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'new', 'lamp.txt'), 'lamp'); // 别的文件也算
  while (loads < 3) await page.waitForEvent('load');
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET'); // 不会发布的不算
  await page.waitForTimeout(1_500);
  assert.equal(loads, 3);
  assert.deepEqual(problems, []);
  assert.doesNotMatch(await (await fetch(site.url)).text(), /reload/); // 不是浏览器打开的页面，拿到的还是原文件
});

test('入口页面写在别处时，预览打开的就是那一页', async t => {
  const dir = copyGame(t, game => { game.entry = '网页/play.html'; });
  await assert.rejects(previewGame(dir), /^Error: 找不到入口页面：.*play\.html$/);
  await assert.rejects(previewGame(path.join(dir, 'nope')), /^Error: 找不到游戏目录：/);
  fs.mkdirSync(path.join(dir, '网页'));
  fs.writeFileSync(path.join(dir, '网页', 'play.html'), '开始玩');
  const site = await previewGame(dir);
  t.after(() => site.close());
  assert.equal(await (await fetch(site.url)).text(), '开始玩');

  fs.writeFileSync(path.join(dir, 'game.json'), '写坏了');
  const other = await previewGame(dir);
  t.after(() => other.close());
  assert.match(other.url, /:\d+\/$/); // 名片读不出来，就打开 index.html
});
