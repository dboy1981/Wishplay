import assert from 'node:assert/strict';
import test from 'node:test';
import { startService } from '../apps/service/server.js';
import pkg from '../package.json' with { type: 'json' };
import { createGitHub } from '../packages/registry/github.js';
import { readyToPublish } from './fake-github.js';
import { goodGame, raw } from './helpers.js';

async function start(t) {
  const service = await startService();
  t.after(() => service.close());
  const headers = { authorization: `Bearer ${service.token}`, 'content-type': 'application/json' };
  return {
    ...service,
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
  for (const file of ['app.js', 'theme.css', 'style.css', 'favicon.svg']) assert.equal((await fetch(`${url}/${file}`)).status, 200, file);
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
  for (const path of ['/../service/server.js', '/%2e%2e/service/server.js', '/..%2fservice/server.js']) {
    const status = await raw(url, { path, headers: { host } });
    assert.ok(status === 400 || status === 404, `${path} 返回了 ${status}`);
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

test('审阅接口：试玩截图与发布预览只读返回并通过受口令保护的白名单媒体读取', { timeout: 60_000 }, async t => {
  const { hub, dir } = readyToPublish(t);
  const service = await startService({ github: createGitHub({ token: 'secret', fetch: hub.fetch }) });
  t.after(() => service.close());
  const headers = { authorization: `Bearer ${service.token}`, 'content-type': 'application/json' };

  const ptRes = await fetch(`${service.url}/api/playtest`, { method: 'POST', headers, body: JSON.stringify({ dir: goodGame, checkLayout: true }) });
  assert.equal(ptRes.status, 200);
  const ptData = await ptRes.json();
  assert.equal(ptData.ok, true);
  assert.ok(ptData.shots.length >= 2);
  // 媒体接口必须带口令，且未知编号返回 404
  const mediaUrl = `${service.url}/api/media/${ptData.shots[0].mediaId}`;
  assert.equal((await fetch(mediaUrl)).status, 401);
  assert.equal((await fetch(`${service.url}/api/media/nope`, { headers })).status, 404);
  const img = await fetch(mediaUrl, { headers });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');

  const pubRes = await fetch(`${service.url}/api/publish-preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ dir, repo: 'lamp/lamp-game', tag: 'v1.0.0', web: true })
  });
  assert.equal(pubRes.status, 200);
  const pubData = await pubRes.json();
  assert.match(pubData.heading, /备好了，还没有公开任何东西/);
  assert.ok(pubData.commands.length >= 1);
  assert.ok(pubData.coverMediaId);
  assert.equal((await fetch(`${service.url}/api/media/${pubData.coverMediaId}`, { headers })).status, 200);
  assert.ok(hub.calls.every(({ method }) => method === 'GET'));
});
