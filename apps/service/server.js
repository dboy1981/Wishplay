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
import { createConsoleController } from '../../packages/console/index.js';
import { readUpstreams, versionLabel } from '../../packages/upstreams/index.js';

const workbench = fileURLToPath(new URL('../workbench/', import.meta.url));
const denied = { message: { error: '链接已失效。请回到终端重新启动，用新打印的链接打开。' } };

// port 为 0 时由系统分配空闲端口，避免和其他软件冲突
export async function startService({ port = 0, github, home, librarySource, fetch: customFetch } = {}) {
  const token = randomBytes(32).toString('base64url');
  const upstreams = readUpstreams();
  const controller = createConsoleController({ home, librarySource, github, fetch: customFetch });
  const app = new Hono();
  let origin;

  app.use(secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'none'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'blob:'], connectSrc: ["'self'"],
      frameSrc: ['http://127.0.0.1:*'], // 试玩弹窗里的游戏，每个游戏一个端口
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

  const handle = fn => async c => {
    try {
      return c.json(await fn(c));
    } catch (error) {
      return c.json({ error: error.message }, 400);
    }
  };
  const body = async c => (await c.req.json().catch(() => null)) ?? {};

  app.get('/api/status', c => c.json({
    version: pkg.version,
    upstreams: upstreams.map(({ id, name, use, repo, license, ...rest }) => ({ id, name, use, repo, license, version: versionLabel(rest) }))
  }));

  app.get('/api/console/bootstrap', handle(c => controller.bootstrap({ refresh: c.req.query('refresh') === '1' })));
  app.post('/api/console/settings', handle(async c => controller.updateSettings(await body(c))));
  app.get('/api/projects', handle(() => controller.listProjects()));
  app.post('/api/projects/add', handle(async c => controller.addProject(await body(c))));
  app.post('/api/projects/remove', handle(async c => controller.removeProject(await body(c))));
  app.post('/api/projects/prune-missing', handle(() => controller.pruneMissing()));
  app.post('/api/projects/create', handle(async c => controller.createProject(await body(c))));
  app.post('/api/projects/bind-repo', handle(async c => controller.bindProjectRepo(await body(c))));
  app.post('/api/projects/preview', handle(async c => controller.startPreview(await body(c))));

  app.get('/api/library', handle(c => controller.listLibrary({
    refresh: c.req.query('refresh') === '1',
    query: c.req.query('query') ?? '',
    device: c.req.query('device') || undefined,
    onlineOnly: c.req.query('onlineOnly') === '1',
    limit: c.req.query('limit') ? Number(c.req.query('limit')) : 50
  })));
  app.post('/api/library/fork-plan', handle(async c => controller.prepareFork(await body(c))));

  app.post('/api/agent-prompt', handle(async c => ({ prompt: controller.buildAgentPrompt(await body(c)) })));

  app.post('/api/check', handle(async c => {
    const { dir, cover } = await body(c);
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('请填写游戏目录的完整路径');
    return controller.runCheck({ dir, cover });
  }));

  app.post('/api/playtest', handle(async c => {
    const { dir, checkLayout = true, contactSheet = false, checkFps = false, noText = false } = await body(c);
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('请填写游戏目录的完整路径');
    return controller.runPlaytest({ dir, checkLayout, contactSheet, checkFps, noText });
  }));

  app.post('/api/publish-preview', handle(async c => {
    const { dir, repo, tag, web = true, dist } = await body(c);
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('请填写游戏目录的完整路径');
    return controller.runPublishPreview({ dir, repo, tag, web, dist });
  }));

  app.get('/api/media/:id', c => {
    const item = controller.readMedia(c.req.param('id'));
    if (!item) return c.json({ error: '找不到这张图片' }, 404);
    return new Response(item.buffer, { headers: { 'content-type': item.type, 'cache-control': 'no-store' } });
  });

  app.get('/api/covers/:commit', async c => {
    const commit = c.req.param('commit');
    if (!/^[0-9a-f]{40}$/.test(commit)) return c.json({ error: '提交号格式不对' }, 400);
    const item = await controller.readCover(commit);
    if (!item) return c.json({ error: '找不到这张封面' }, 404);
    return new Response(item.buffer, { headers: { 'content-type': item.type, 'cache-control': 'private, max-age=3600' } });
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
      await controller.close();
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    }
  };
}
