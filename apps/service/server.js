// 本机服务：只监听 127.0.0.1。页面文件不含数据，直接提供；接口必须带本次启动生成的口令。
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdaptorServer } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import { secureHeaders } from 'hono/secure-headers';
import pkg from '../../package.json' with { type: 'json' };
import { checkGame } from '../../packages/checks/index.js';
import { readUpstreams, versionLabel } from '../../packages/upstreams/index.js';

const workbench = fileURLToPath(new URL('../workbench/', import.meta.url));
const denied = { message: { error: '链接已失效。请回到终端重新启动，用新打印的链接打开。' } };

// port 为 0 时由系统分配空闲端口，避免和其他软件冲突
export async function startService({ port = 0 } = {}) {
  const token = randomBytes(32).toString('base64url');
  const upstreams = readUpstreams();
  const app = new Hono();
  let origin;

  app.use(secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'none'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'"], connectSrc: ["'self'"],
      baseUri: ["'none'"], formAction: ["'none'"], frameAncestors: ["'none'"]
    },
    xFrameOptions: 'DENY'
  }));
  // 核对 Host 和 Origin，防止其他网站借浏览器访问本机服务
  app.use(async (c, next) => {
    if (`http://${c.req.header('host')}` !== origin || (c.req.header('origin') ?? origin) !== origin) {
      return c.json({ error: `请用终端里打印的链接打开：${origin}` }, 403);
    }
    await next();
  });
  // 不用 Cookie 验证身份：同一台电脑的不同端口会共享 Cookie
  app.use('/api/*', bearerAuth({ token, noAuthenticationHeader: denied, invalidAuthenticationHeader: denied, invalidToken: denied }));

  app.get('/api/status', c => c.json({
    version: pkg.version,
    upstreams: upstreams.map(({ id, name, use, repo, license, ...rest }) => ({ id, name, use, repo, license, version: versionLabel(rest) }))
  }));
  app.post('/api/check', async c => {
    const { dir } = await c.req.json().catch(() => null) ?? {};
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) return c.json({ error: '请填写游戏目录的完整路径' }, 400);
    try {
      return c.json(await checkGame(dir));
    } catch (error) {
      return c.json({ error: error.message }, 400);
    }
  });
  app.get('*', serveStatic({ root: workbench }));

  const server = createAdaptorServer(app);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    url: origin,
    // 口令放在 # 后面，浏览器不会把它发给服务器，也不会写进访问记录
    link: `${origin}/#token=${token}`,
    token,
    async close() {
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    }
  };
}
