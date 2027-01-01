import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { startService } from '../apps/service/server.js';
import pkg from '../package.json' with { type: 'json' };
import { openBrowser } from '../packages/checks/play.js';
import { createGitHub } from '../packages/registry/github.js';
import { readyToPublish } from './fake-github.js';
import { goodGame, raw, tempDir } from './helpers.js';

const FAKE_WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from('VP8 ')]);
const COMMIT_A = 'a'.repeat(40);

function makeLibraryFixture(t) {
  const dir = tempDir(t);
  const games = [{
    schema: 1,
    id: 'lamp/demo-online',
    status: 'listed',
    repo: { url: 'https://github.com/lamp/demo-online', repositoryId: 501, license: 'MIT' },
    release: { commit: COMMIT_A, tag: 'v1.0.0', entry: 'index.html' },
    web: { url: 'https://lamp.github.io/demo-online/', sameAsRelease: true, entrySha256: 'c'.repeat(64) },
    authored: {
      title: { zh: '线上星灯', en: 'Star Lamp' },
      summary: { zh: '用于控制台离线测试的资源库条目' },
      tags: ['2d', 'arcade'],
      devices: ['phone', 'computer'],
      assetsLicense: 'CC0-1.0'
    },
    measured: { checkedAt: '2026-12-20T00:00:00.000Z', externalRequests: [], input: ['touch', 'keyboard'], engine: { name: 'phaser', version: '4.3.0' } },
    stars: 12
  }];
  const indexFile = path.join(dir, 'games.json');
  fs.writeFileSync(indexFile, JSON.stringify(games));
  fs.mkdirSync(path.join(dir, 'games', 'lamp', 'demo-online'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'games', 'lamp', 'demo-online', 'cover.webp'), FAKE_WEBP);
  return indexFile;
}

async function start(t, extra = {}) {
  const home = extra.home ?? tempDir(t);
  const librarySource = extra.librarySource ?? makeLibraryFixture(t);
  const service = await startService({ ...extra, home, librarySource });
  t.after(() => service.close());
  const headers = { authorization: `Bearer ${service.token}`, 'content-type': 'application/json' };
  return {
    ...service,
    home,
    headers,
    check: body => fetch(`${service.url}/api/check`, { method: 'POST', headers, body })
  };
}

test('页面可以打开，并且只允许加载自己的文件', async t => {
  const { url, link, token } = await start(t);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(link, `${url}/#token=${token}`);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>如意 Wishplay<\/title>/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*connect-src 'self'/);
  for (const file of ['app.js', 'console-ui.js', 'bridge-http.js', 'theme.css', 'style.css', 'favicon.svg']) {
    assert.equal((await fetch(`${url}/${file}`)).status, 200, file);
  }
});

test('接口必须带本次启动的口令', async t => {
  const { url, headers } = await start(t);
  const other = await start(t);
  const status = `${url}/api/status`;
  assert.equal((await fetch(status)).status, 401);
  const old = await fetch(status, { headers: other.headers });
  assert.equal(old.status, 401);
  assert.match((await old.json()).error, /链接已失效/);
  const response = await fetch(status, { headers });
  assert.equal(response.status, 200);
  const { version, upstreams } = await response.json();
  assert.equal(version, pkg.version);
  assert.deepEqual(upstreams[0], { id: 'phaser', name: 'Phaser', use: '2D 引擎', repo: 'phaserjs/phaser', license: 'MIT', version: 'v4.3.0' });
});

test('拒绝其他网站和伪造域名的请求，也读不到页面目录以外的文件', async t => {
  const { url, headers } = await start(t);
  const { host } = new URL(url);
  assert.equal(await raw(url, { path: '/api/status', headers: { ...headers, host } }), 200);
  assert.equal(await raw(url, { path: '/api/status', headers: { ...headers, host: 'evil.example' } }), 403);
  assert.equal(await raw(url, { path: '/', headers: { host: 'evil.example' } }), 403);
  assert.equal(await raw(url, { path: '/api/status', headers: { ...headers, host, origin: 'https://evil.example' } }), 403);
  for (const p of ['/../service/server.js', '/%2e%2e/service/server.js', '/..%2fservice/server.js']) {
    const status = await raw(url, { path: p, headers: { host } });
    assert.ok(status === 400 || status === 404, `${p} 返回了 ${status}`);
  }
});

test('检查接口返回检查结果，参数不对时说明原因', async t => {
  const { check } = await start(t);
  const good = await check(JSON.stringify({ dir: goodGame }));
  assert.equal(good.status, 200);
  assert.equal((await good.json()).ok, true);
  for (const [body, expected] of [
    [JSON.stringify({ dir: 'relative/game' }), /完整路径/],
    ['{', /完整路径/],
    ['null', /完整路径/],
    [JSON.stringify({ dir: `${goodGame}-nope` }), /找不到游戏目录/]
  ]) {
    const bad = await check(body);
    assert.equal(bad.status, 400, body);
    assert.match((await bad.json()).error, expected);
  }
});

test('控制台接口：作品新建/添加/绑定、资源库关联、封面代理与预览服务', async t => {
  const { url, headers } = await start(t);
  const bootRes = await fetch(`${url}/api/console/bootstrap`, { headers });
  assert.equal(bootRes.status, 200);
  const boot = await bootRes.json();
  assert.equal(boot.projects.length, 0);
  assert.equal(boot.library.items.length, 1);
  assert.equal(boot.templates.length, 6);

  // 封面代理校验口令、提交号格式并返回本地缓存 WebP
  assert.equal((await fetch(`${url}/api/covers/${COMMIT_A}`)).status, 401);
  assert.equal((await fetch(`${url}/api/covers/not-a-sha`, { headers })).status, 400);
  const coverRes = await fetch(`${url}/api/covers/${COMMIT_A}`, { headers });
  assert.equal(coverRes.status, 200);
  assert.equal(coverRes.headers.get('content-type'), 'image/webp');

  // 新建模板游戏并绑定到资源库条目，验证双向关联
  const newDir = path.join(tempDir(t), 'my-console-game');
  const created = await (await fetch(`${url}/api/projects/create`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ dir: newDir, template: '2d', title: '控制台测试游戏', author: 'lamp' })
  })).json();
  assert.equal(created.project.title, '控制台测试游戏');

  const bound = await (await fetch(`${url}/api/projects/bind-repo`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: created.project.id, repo: 'lamp/demo-online' })
  })).json();
  assert.equal(bound.project.online.id, 'lamp/demo-online');

  const lib = await (await fetch(`${url}/api/library?onlineOnly=1`, { headers })).json();
  assert.deepEqual(lib.items[0].myProjectIds, [created.project.id]);

  // 预览接口返回本机热刷新链接
  const prev = await (await fetch(`${url}/api/projects/preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ dir: newDir })
  })).json();
  assert.match(prev.url, /^http:\/\/127\.0\.0\.1:\d+\//);

  // Fork 准备接口返回锁定提交命令与安全提示词
  const forkPlan = await (await fetch(`${url}/api/library/fork-plan`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: 'lamp/demo-online', dir: path.join(tempDir(t), 'fork-target') })
  })).json();
  assert.equal(forkPlan.commit, COMMIT_A);
  assert.match(forkPlan.commands[1], new RegExp(COMMIT_A));

  // 移除仅移出清单，不删磁盘文件
  await fetch(`${url}/api/projects/remove`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: created.project.id })
  });
  assert.equal(fs.existsSync(newDir), true);
  assert.equal((await (await fetch(`${url}/api/projects`, { headers })).json()).projects.length, 0);
});

test('审阅接口：试玩截图与发布预览只读返回并通过受口令保护的白名单媒体读取', { timeout: 60_000 }, async t => {
  const { hub, dir } = readyToPublish(t);
  const { url, headers } = await start(t, { github: createGitHub({ token: 'secret', fetch: hub.fetch }) });

  const ptRes = await fetch(`${url}/api/playtest`, { method: 'POST', headers, body: JSON.stringify({ dir: goodGame, checkLayout: true, noText: true }) });
  assert.equal(ptRes.status, 200);
  const ptData = await ptRes.json();
  assert.equal(ptData.ok, true);
  assert.ok(ptData.shots.length >= 2);
  assert.ok(ptData.runs.every(r => r.noText?.mode === 'run' && r.noText.shots >= 1));
  assert.ok(ptData.shots.every(s => s.name.endsWith('（无字）')));
  // 媒体接口必须带口令，且未知编号返回 404
  const mediaUrl = `${url}/api/media/${ptData.shots[0].mediaId}`;
  assert.equal((await fetch(mediaUrl)).status, 401);
  assert.equal((await fetch(`${url}/api/media/nope`, { headers })).status, 404);
  const img = await fetch(mediaUrl, { headers });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');

  const pubRes = await fetch(`${url}/api/publish-preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ dir, repo: 'lamp/lamp-web', tag: 'v1.0.0', web: true }) // 仓库名和别的测试文件不同：同一个仓库只留最近备好的一份，同时跑会互相删
  });
  assert.equal(pubRes.status, 200);
  const pubData = await pubRes.json();
  assert.match(pubData.heading, /备好了，还没有公开任何东西/);
  assert.ok(pubData.commands.length >= 1);
  assert.ok(pubData.coverMediaId);
  assert.equal((await fetch(`${url}/api/media/${pubData.coverMediaId}`, { headers })).status, 200);
  assert.ok(hub.calls.every(({ method }) => method === 'GET'));
});

test('控制台资源库：类型可用方向键切换，星标倒序兼容缺失值，刷新后清除已消失的类型', async t => {
  const librarySource = makeLibraryFixture(t);
  const [first] = JSON.parse(fs.readFileSync(librarySource));
  const game = (title, tags, stars) => ({
    ...first, id: 'lamp/' + title, stars,
    authored: { ...first.authored, title: { en: title }, tags }
  });
  const games = [
    game('unknown', [], null), game('zero', ['3D'], 0),
    game('slow', ['射击'], 9), game('fast', ['Shooter', '街机'], 100)
  ];
  fs.writeFileSync(librarySource, JSON.stringify(games));
  const { link } = await start(t, { librarySource });
  const page = await openBrowser(browser => browser.newPage({ viewport: { width: 320, height: 640 }, colorScheme: 'dark' }));
  t.after(() => page.context().browser().close());
  await page.goto(link);
  await page.click('#tab-library');
  await page.waitForSelector('#library-container .game-card');
  const titles = () => page.locator('#library-container h3').allTextContents();
  assert.deepEqual(await titles(), ['fast', 'slow', 'zero', 'unknown']);
  await page.getByRole('radio', { name: /全部类型/ }).press('ArrowRight');
  assert.ok(await page.getByRole('radio', { name: /射击/ }).isChecked());
  assert.deepEqual(await titles(), ['fast', 'slow']);
  await page.selectOption('#library-sort', 'index');
  assert.deepEqual(await titles(), ['slow', 'fast']);
  await page.fill('#library-search', 'fast');
  assert.deepEqual(await titles(), ['fast']);
  await page.fill('#library-search', '');
  await page.getByRole('radio', { name: /其他/ }).click();
  assert.deepEqual(await titles(), ['unknown', 'zero']);
  fs.writeFileSync(librarySource, JSON.stringify(games.slice(2)));
  await page.click('#btn-refresh-library');
  await page.getByRole('radio', { name: /其他/ }).waitFor({ state: 'detached' });
  assert.deepEqual(await titles(), ['slow', 'fast']);
  assert.ok(await page.getByRole('radio', { name: /全部类型/ }).isChecked());
});

test('控制台页面：320px 宽、深色模式、键盘操作与双视图关联可用，无横向溢出与外链请求', { timeout: 90_000 }, async t => {
  const { url, link } = await start(t);
  const { browser, page } = await openBrowser(async b => {
    const context = await b.newContext({ viewport: { width: 320, height: 640 }, colorScheme: 'dark' });
    return { browser: b, page: await context.newPage() };
  });
  t.after(() => browser.close().catch(() => {}));

  const external = [];
  const errors = [];
  page.on('request', req => {
    const u = req.url();
    if (!u.startsWith(url) && !u.startsWith('blob:') && !u.startsWith('data:')) external.push(u);
  });
  page.on('pageerror', err => errors.push(err.message));

  await page.goto(link, { waitUntil: 'networkidle' });
  await page.waitForSelector('#tools li', { state: 'attached' });

  // 口令已从地址栏清除、输入框都有 label 或 aria-label、深色背景生效且 320px 下无横向溢出
  const initial = await page.evaluate(() => ({
    hash: location.hash,
    tools: document.querySelectorAll('#tools li').length,
    unlabeled: [...document.querySelectorAll('input')].filter(el => !el.labels?.length && !el.getAttribute('aria-label')).map(el => el.id),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    darkBg: getComputedStyle(document.body).backgroundColor
  }));
  assert.equal(initial.hash, '');
  assert.equal(initial.tools, 3);
  assert.deepEqual(initial.unlabeled, []);
  assert.ok(initial.overflow <= 0, `320px 下横向溢出 ${initial.overflow}px`);
  assert.notEqual(initial.darkBg, 'rgb(255, 255, 255)');

  // 展开底部快速路径检查并用键盘提交，自动加入我的作品并打开检查抽屉
  await page.click('#tools-section summary');
  await page.focus('#dir');
  await page.keyboard.type(goodGame);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#report ul li', { timeout: 30_000 });
  assert.match(await page.textContent('#report .summary'), /全部通过/);

  // 切换到抽屉内的「试玩截图」并勾选拼图与无字截图运行
  await page.click('#drawer [role="tab"]:has-text("试玩截图")');
  await page.check('#pt-sheet');
  await page.check('#pt-notext');
  await page.click('#playtest button[type="submit"]');
  await page.waitForSelector('#playtest-out img.shot', { timeout: 60_000 });
  assert.match(await page.textContent('#playtest-out .log'), /无字截图：共/);

  // 切换到「资源库」页签，验证零外链加载（封面通过 blob: 代理）且 320px 无横向溢出
  await page.click('#tab-library');
  await page.waitForSelector('#library-container .game-card');
  await page.waitForSelector('#library-container .thumb img');
  const libState = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    coverSrc: document.querySelector('#library-container .thumb img')?.src ?? ''
  }));
  assert.ok(libState.overflow <= 0, `320px 资源库下横向溢出 ${libState.overflow}px`);
  assert.match(libState.coverSrc, /^blob:/);

  // 点开资源库详情，确保陌生人数据隔离提示条显示，且按 Escape 可关闭抽屉
  await page.click('#library-container .game-card button:has-text("查看 / 改版")');
  await page.waitForSelector('#drawer .data-banner');
  assert.doesNotMatch(await page.textContent('#drawer'), /null|undefined/);
  // 面板滚到哪里，关闭按钮都在眼前，不被封面上的角标盖住
  const closeInView = await page.evaluate(() => {
    const drawer = document.getElementById('drawer');
    drawer.style.maxHeight = '300px';
    drawer.scrollIntoView();
    scrollBy(0, -200); // 让开顶栏
    const box = drawer.querySelector('button.close').getBoundingClientRect();
    const seen = new Set();
    for (let top = 0; top <= drawer.scrollHeight; top += 10) {
      drawer.scrollTop = top;
      seen.add(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.className);
    }
    drawer.style.maxHeight = '';
    return [...seen];
  });
  assert.deepEqual(closeInView, ['small close']);
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('#drawer'), true);

  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
});

test('控制台里点「试玩」就在当前页面玩：键盘直接能用，关掉就停，游戏碰不到控制台', { timeout: 60_000 }, async t => {
  const dir = path.join(tempDir(t), 'play-here');
  fs.cpSync(goodGame, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><title>here</title><button onclick="window.started = true">开始</button><script type="module">
    window.keys = [];
    document.querySelector('button').focus();
    addEventListener('keydown', event => keys.push(event.code));
    localStorage.setItem('save', '1');
    try { window.stolen = parent.sessionStorage.getItem('token'); } catch { window.stolen = 'blocked'; }
    try { top.location.href = 'about:blank'; } catch {}
  </script>`);
  const { url, link, headers } = await start(t);
  await fetch(`${url}/api/projects/add`, { method: 'POST', headers, body: JSON.stringify({ dir, scan: false }) });
  const { browser, page } = await openBrowser(async b => ({ browser: b, page: await b.newPage({ viewport: { width: 320, height: 640 } }) }));
  t.after(() => browser.close().catch(() => {}));
  await page.goto(link, { waitUntil: 'networkidle' });

  const game = async () => {
    const frame = await (await page.waitForSelector('#play-stage iframe')).contentFrame();
    await frame.waitForFunction(() => window.stolen);
    await page.waitForFunction(() => document.activeElement?.tagName === 'IFRAME');
    return frame;
  };
  await page.click('#projects-container button:has-text("试玩")');
  const first = await game();
  await page.keyboard.press('Enter');
  assert.deepEqual(await first.evaluate(() => [window.keys, window.started, window.stolen, localStorage.getItem('save')]), [['Enter'], true, 'blocked', '1']);
  assert.ok(page.url().startsWith(url));
  const box = await page.locator('#play-stage iframe').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 320 && box.height > 400, JSON.stringify(box));

  await page.click('#btn-play-restart');
  await page.waitForFunction(() => document.querySelector('#play-status').hidden);
  assert.deepEqual(await (await game()).evaluate(() => window.keys), []);

  await page.click('#dialog-play [data-close-dialog]');
  await page.waitForSelector('#play-stage iframe', { state: 'detached' });
  assert.equal(await page.isHidden('#dialog-play'), true);

  // 目录没了：弹窗里说明原因，按 Escape 能关
  fs.rmSync(dir, { recursive: true });
  await page.click('#projects-container button:has-text("试玩")');
  await page.waitForSelector('#play-status:has-text("找不到游戏目录")');
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('#dialog-play'), true);
});

test('新建游戏：先写创意，不用选模板；交给智能体的指令看得见；不写创意也能直接建', { timeout: 60_000 }, async t => {
  const { url, link, headers, home } = await start(t);
  const { browser, page } = await openBrowser(async b => {
    const context = await b.newContext({ viewport: { width: 320, height: 640 }, colorScheme: 'dark' });
    return { browser: b, page: await context.newPage() };
  });
  t.after(() => browser.close().catch(() => {}));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(link, { waitUntil: 'networkidle' });
  const projects = async () => (await (await fetch(`${url}/api/projects`, { headers })).json()).projects;
  const submit = page.locator('#btn-submit-new');
  const fits = () => page.evaluate(() => {
    const dialog = document.querySelector('#dialog-new');
    return dialog.scrollWidth <= dialog.clientWidth && document.documentElement.scrollWidth <= innerWidth;
  });

  // 打开就在写创意的地方，默认不选模板；什么都没写交不出去
  await page.click('#btn-new-game');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'new-idea');
  assert.equal(await page.inputValue('#new-template'), '');
  assert.equal(await submit.textContent(), '复制给智能体');
  assert.ok(await fits());
  await submit.click();
  assert.equal(await page.isVisible('#new-handoff'), false);
  await page.fill('#new-idea', '   ');
  await submit.click();
  await page.waitForSelector('#new-error:not([hidden])');
  assert.match(await page.textContent('#new-error'), /请先写下你想做什么游戏/);

  // 只写创意就够了。指令留在弹窗里，返回还能改；这时还没有建任何东西
  const idea = '深夜便利店，客人都是妖怪 <b>猜错三次</b> 就关门';
  await page.fill('#new-idea', idea);
  await submit.click();
  await page.waitForSelector('#new-handoff pre');
  assert.ok((await page.textContent('#new-handoff pre')).endsWith(idea));
  assert.ok(await fits());
  await page.click('#new-handoff button:has-text("返回修改")');
  assert.equal(await page.inputValue('#new-idea'), idea);
  await submit.click();
  await page.click('#new-handoff button:has-text("完成")');
  assert.deepEqual(await projects(), []);

  // 下次打开是空的。不写创意、选了空白，就要起名字，直接建好
  await page.click('#btn-new-game');
  assert.equal(await page.inputValue('#new-idea'), '');
  await page.selectOption('#new-template', 'blank');
  assert.equal(await submit.textContent(), '创建空白游戏');
  await submit.click();
  assert.equal(await page.isVisible('#dialog-new'), true);
  await page.fill('#new-title', '便利店');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#drawer:not([hidden])');
  assert.match(await page.textContent('#drawer'), /从空白起点创建/);
  const [made] = await projects();
  assert.equal(made.dir, path.join(home, 'games', '便利店'));
  assert.deepEqual(errors, []);
});

test('外链行为：浏览器壳保留 _blank，Cindy 主视图改用同帧链接触发宿主外链确认', { timeout: 60_000 }, async t => {
  const { url, link, headers } = await start(t);
  const added = await (await fetch(`${url}/api/projects/add`, { method: 'POST', headers, body: JSON.stringify({ dir: goodGame, scan: false }) })).json();
  await fetch(`${url}/api/projects/bind-repo`, { method: 'POST', headers, body: JSON.stringify({ id: added.projects[0].id, repo: 'lamp/demo-online' }) });
  const bootstrap = await (await fetch(`${url}/api/console/bootstrap`, { headers })).json();

  const { browser, context } = await openBrowser(async b => ({ browser: b, context: await b.newContext() }));
  t.after(() => browser.close().catch(() => {}));

  const collectLinks = async page => {
    await page.click('#projects-container .game-card button:has-text("详情")');
    await page.waitForSelector('#drawer a.link-pill');
    const projectTargets = await page.$$eval('#drawer a[href^="https://"]', nodes => nodes.map(a => [a.textContent.trim(), a.getAttribute('target')]));
    await page.click('#tab-library');
    await page.waitForSelector('#library-container a.link-pill');
    const cardTargets = await page.$$eval('#library-container a[href^="https://"]', nodes => nodes.map(a => [a.textContent.trim(), a.getAttribute('target')]));
    await page.click('#library-container .game-card button:has-text("查看 / 改版")');
    await page.waitForSelector('#drawer a.link-pill');
    const libraryTargets = await page.$$eval('#drawer a[href^="https://"]', nodes => nodes.map(a => [a.textContent.trim(), a.getAttribute('target')]));
    const upstreamTargets = await page.$$eval('#tools a[href^="https://"]', nodes => nodes.map(a => a.getAttribute('target')));
    return { projectTargets, cardTargets, libraryTargets, upstreamTargets };
  };

  // 浏览器壳：所有外链保持 target="_blank"
  const browserPage = await context.newPage();
  await browserPage.goto(link, { waitUntil: 'networkidle' });
  const browserLinks = await collectLinks(browserPage);
  assert.deepEqual(browserLinks.cardTargets, [['直玩', '_blank']]);
  assert.deepEqual(browserLinks.projectTargets, [['线上网页版', '_blank'], ['展示站', '_blank']]);
  assert.deepEqual(browserLinks.libraryTargets, [['打开网页直玩', '_blank'], ['展示站详情', '_blank'], ['GitHub 仓库', '_blank']]);
  assert.ok(browserLinks.upstreamTargets.length > 0 && browserLinks.upstreamTargets.every(target => target === '_blank'));

  // Cindy 主视图：所有外链不设 target，点「直玩」走同帧导航（由 Cindy 的 will-navigate 拦截并交给系统浏览器）
  const cindyPage = await context.newPage();
  const navigated = [];
  let openedPopup = false;
  cindyPage.on('popup', () => { openedPopup = true; });
  await cindyPage.route('**/*', route => {
    const reqUrl = route.request().url();
    if (reqUrl === `${url}/bridge-http.js`) return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    if (reqUrl.startsWith(url)) return route.continue();
    navigated.push([route.request().isNavigationRequest(), reqUrl]);
    return route.abort();
  });
  await cindyPage.addInitScript(data => {
    window.__WISHPLAY_BRIDGE__ = {
      host: 'cindy',
      capabilities: { pickDirectory: true, openInAgent: true, openExternalUrl: true },
      previewElsewhereLabel: '放到右侧栏',
      getBootstrap: async () => data,
      listProjects: async () => ({ projects: data.projects }),
      getMediaBlobUrl: async () => null,
      getCoverBlobUrl: async () => null
    };
  }, bootstrap);
  await cindyPage.goto(url, { waitUntil: 'networkidle' });
  const cindyLinks = await collectLinks(cindyPage);
  assert.deepEqual(cindyLinks.cardTargets, [['直玩', null]]);
  assert.deepEqual(cindyLinks.projectTargets, [['线上网页版', null], ['展示站', null]]);
  assert.deepEqual(cindyLinks.libraryTargets, [['打开网页直玩', null], ['展示站详情', null], ['GitHub 仓库', null]]);
  assert.ok(cindyLinks.upstreamTargets.length > 0 && cindyLinks.upstreamTargets.every(target => target === null));

  await cindyPage.click('#library-container a.link-pill:has-text("直玩")').catch(() => {});
  assert.equal(openedPopup, false);
  assert.ok(navigated.length >= 1 && navigated.every(([isNav, targetUrl]) => isNav && targetUrl === 'https://lamp.github.io/demo-online/'), JSON.stringify(navigated));
});
