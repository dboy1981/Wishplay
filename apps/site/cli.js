// 展示站的命令，在仓库根目录运行。产物都放在 dist/ 里，不进 git
import { once } from 'node:events';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAdaptorServer } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createGitHub, localToken } from '../../packages/registry/github.js';
import { buildSite } from './build.js';
import { readEntries, readGames, takeCovers } from './library.js';

const usage = `用法：npm run site -- <命令> <登记库目录>

preview   生成展示站，在这台电脑上打开看
covers    只给还没有封面的游戏截图，放进 dist/covers。会下载游戏，在断网的浏览器里玩几秒
pages     只生成网页，放进 dist/site。不下载也不运行游戏
    [--url 网址]   网站公开以后的地址，写了才能在分享链接里带上封面`;

const covers = fileURLToPath(new URL('../../dist/covers/', import.meta.url));
const out = fileURLToPath(new URL('../../dist/site/', import.meta.url));

async function makePages(entries, github, url) {
  const games = await readGames(entries, github);
  fs.rmSync(out, { recursive: true, force: true });
  buildSite(games, { covers, out, url });
  const closed = games.filter(({ offline }) => offline);
  console.log(`生成了 ${games.length} 个游戏的页面：${out}`);
  if (games.length < entries.length) console.log(`有 ${entries.length - games.length} 个没有放进去：仓库找不到了，或者改名后已经重新登记。`);
  for (const { id, offline } of closed) console.log(`${id} 不能在网页上直接玩：${offline}`);
}

async function serve() {
  const app = new Hono();
  app.get('*', serveStatic({ root: out }));
  app.notFound(c => c.html(fs.readFileSync(`${out}404.html`, 'utf8'), 404));
  const server = createAdaptorServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  console.log(`在这台电脑的浏览器里打开：http://127.0.0.1:${server.address().port}/\n按 Ctrl+C 停止。`);
}

const commands = {
  covers: (entries, github) => takeCovers(entries, covers, github, console.log),
  pages: makePages,
  async preview(entries, github, url) {
    await takeCovers(entries, covers, github, console.log);
    await makePages(entries, github, url);
    await serve();
  }
};

try {
  const { values: { url }, positionals: [name, registry] } = parseArgs({ allowPositionals: true, options: { url: { type: 'string' } } });
  if (!Object.hasOwn(commands, name) || !registry) throw Error(usage);
  await commands[name](readEntries(registry), createGitHub({ token: localToken() }), url && new URL(url.replace(/\/?$/, '/')).href);
} catch (error) {
  console.error(error.code?.startsWith('ERR_PARSE_ARGS') ? usage : error.message);
  process.exitCode = 1;
}
