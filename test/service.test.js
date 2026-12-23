import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { startService } from '../apps/service/server.js';
import pkg from '../package.json' with { type: 'json' };
import { goodGame } from './helpers.js';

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

// fetch 会改写 Host 和路径，这里直接发原始请求
const raw = (url, options) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(url);
  http.get({ hostname, port, ...options }, response => {
    response.resume();
    response.on('end', () => resolve(response.statusCode));
  }).on('error', reject);
});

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
