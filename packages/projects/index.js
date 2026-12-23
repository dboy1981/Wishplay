// 做游戏用的两件事：用模板新建一个游戏，在本机打开试玩。
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdaptorServer } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { tryDecode } from 'hono/utils/url';
import { publicFiles } from '../checks/index.js';
import { gameProblems, placeholderAuthor } from '../formats/index.js';

const shelf = fileURLToPath(new URL('../../templates/', import.meta.url));

// 每个模板都是一个完整的小游戏，放在 templates/ 里同名的目录
export const templates = {
  '2d': '用 Phaser 做的俯视角小游戏，走路、冲刺、收集、躲敌人',
  '3d': '用 Three.js 做的平台跳跃小游戏，跑、跳、捡金币、到终点'
};

const escapeHtml = text => text.replace(/[&<>"]/g, char => `&#${char.charCodeAt()};`);

// 复制模板，换上新的标题和作者，返回新目录的完整路径。目录里已经有东西就不动它
export function createGame(directory, { template = '2d', title, author = placeholderAuthor }) {
  if (!Object.hasOwn(templates, template)) throw Error(`没有这个模板：${template}。可以选 ${Object.keys(templates).join(' 或 ')}`);
  const files = publicFiles(path.join(shelf, template));
  const game = JSON.parse(fs.readFileSync(files.get('game.json'), 'utf8'));
  const oldTitle = game.title.zh;
  const newTitle = title.trim();
  game.title = { [/\p{Script=Han}/u.test(newTitle) ? 'zh' : 'en']: newTitle };
  game.publishers = [author];
  const problems = gameProblems(game);
  if (problems.length) throw Error(problems.join('\n'));

  const dir = path.resolve(directory);
  const info = fs.statSync(dir, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) throw Error(`这里已经有一个同名的文件：${dir}`);
  if (info && fs.readdirSync(dir).length) throw Error(`目录里已经有东西了，请换一个新目录：${dir}`);

  const rename = text => text.replaceAll(oldTitle, () => newTitle);
  const edits = {
    'game.json': () => `${JSON.stringify(game, null, 2)}\n`,
    LICENSE: text => text.replace(/\d{4} .+/, () => `${new Date().getFullYear()} ${author}`),
    'index.html': text => text.replaceAll(oldTitle, () => escapeHtml(newTitle)),
    'README.md': rename,
    'AGENTS.md': rename
  };
  // 一个一个写，不用 fs.cpSync：有的 Node.js 版本在 Windows 上遇到中文目录名，文件复制不过去（nodejs/node#61878）
  for (const [name, file] of files) {
    const target = path.join(dir, name);
    const content = fs.readFileSync(file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, edits[name]?.(content.toString()) ?? content);
  }
  return dir;
}

// 入口页面写在 game.json 里。没有名片，或者名片写坏了，就当是 index.html
function entryPage(files) {
  try {
    return JSON.parse(fs.readFileSync(files.get('game.json'), 'utf8')).entry.normalize('NFC');
  } catch {
    return 'index.html';
  }
}

// 在本机打开游戏目录，改了代码刷新就能看到。只监听 127.0.0.1，原样提供文件，不往游戏里加东西。
// 能读到的和发布出去的一样多，大小写写错、放在 node_modules 里的，在这里就会打不开
export async function previewGame(directory, { port = 0 } = {}) {
  const dir = path.resolve(directory);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw Error(`找不到游戏目录：${dir}`);
  const files = publicFiles(dir);
  const entry = entryPage(files);
  if (!files.has(entry)) throw Error(`找不到入口页面：${path.join(dir, entry)}`);

  const app = new Hono();
  let host;
  app.get('*', async (c, next) => {
    if (c.req.header('host') !== host) return c.text('请用终端里打印的链接打开', 403); // 防止别的网站借浏览器来读
    const name = tryDecode(new URL(c.req.url).pathname.slice(1), decodeURIComponent).replace(/(^|\/)$/, '$1index.html');
    const file = publicFiles(dir).get(name.normalize('NFC'));
    c.header('cache-control', 'no-store');
    return file ? serveStatic({ path: file })(c, next) : c.notFound();
  });

  const server = createAdaptorServer(app);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  host = `127.0.0.1:${server.address().port}`;
  return {
    url: `http://${host}/${entry === 'index.html' ? '' : entry.split('/').map(encodeURIComponent).join('/')}`,
    async close() {
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    }
  };
}
