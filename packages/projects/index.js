// 做游戏用的两件事：新建一个游戏，在本机打开试玩。
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createAdaptorServer } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { getMimeType } from 'hono/utils/mime';
import { tryDecode } from 'hono/utils/url';
import { publicFiles } from '../checks/index.js';
import { gameProblems, placeholderAuthor } from '../formats/index.js';

const shelf = fileURLToPath(new URL('../../templates/', import.meta.url));

// 新建游戏从哪里开始，放在 templates/ 里同名的目录。blank 是空白起点，其他的都是完整的小游戏
export const templates = {
  blank: '空白起点，只有操作、面板、手机适配和试玩接口，玩法和画面从零做，不带引擎',
  '2d': '用 Phaser 做的俯视角小游戏，走路、冲刺、收集、躲敌人',
  '3d': '用 Three.js 做的平台跳跃小游戏，跑、跳、捡金币、到终点',
  puzzle: '不用引擎的一格一格解谜小游戏，推镜子引光，有关卡、选关、撤销、提示和自动求解',
  defense: '用 Phaser 做的塔防小游戏，十二波敌人、四种能升级的塔，数值写在一处，不开浏览器就能批量试难度',
  rhythm: '不用引擎的音乐节奏小游戏，照曲谱落下雨滴，点中才响，乐器当场合成，能选曲、长按、对齐声音'
};

const escapeHtml = text => text.replace(/[&<>"]/g, char => `&#${char.charCodeAt()};`);

// 用户的创意最多写多少字
export const longestIdea = 5000;

// 去掉创意前后的空白。没有写就是空的
export function tidyIdea(idea) {
  if (idea === undefined || idea === null) return '';
  if (typeof idea !== 'string') throw Error('游戏创意要写成文字');
  const text = idea.replace(/\r\n?/g, '\n').trim();
  if (text.length > longestIdea) throw Error(`游戏创意最多 ${longestIdea} 字，现在有 ${text.length} 字`);
  return text;
}

// 把创意的原话放在设计的最前面，做的时候和以后接着改都看得到
const withIdea = (design, idea, blank) => design.replace(/^# .*\n/, heading => [
  heading,
  '## 用户的创意\n',
  `${idea.split('\n').map(line => `> ${line}`.trimEnd()).join('\n')}\n`,
  '这是用户的原话，做的时候以它为准。它会跟着游戏一起公开，不想公开就在发布前删掉这一段。\n',
  ...blank ? [] : ['下面写的还是样本游戏的设计，照上面的创意改掉，再删掉这一句。\n']
].join('\n'));

// 复制模板，换上新的标题和作者，返回新目录的完整路径。目录里已经有东西就不动它
export function createGame(directory, { template = '2d', title, author = placeholderAuthor, idea }) {
  if (!Object.hasOwn(templates, template)) throw Error(`没有这个模板：${template}。可以选 ${Object.keys(templates).join('、')}`);
  const wish = tidyIdea(idea);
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
    'AGENTS.md': rename,
    ...wish && { 'design.md': text => withIdea(text, wish, template === 'blank') }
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

// 找到游戏目录、会发布的文件和入口页面
export function findGame(directory) {
  const dir = path.resolve(directory);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw Error(`找不到游戏目录：${dir}`);
  const files = publicFiles(dir);
  const entry = entryPage(files);
  if (!files.has(entry)) throw Error(`找不到入口页面：${path.join(dir, entry)}`);
  return { dir, files, entry };
}

// 会发布的文件现在是什么样，改过就会变。正好有文件在增减、没读成时返回 null
function fingerprint(dir) {
  try {
    const hash = createHash('sha256');
    for (const [name, file] of publicFiles(dir)) {
      const { size, mtimeMs } = fs.statSync(file);
      hash.update(`${name}\n${size} ${mtimeMs}\n`);
    }
    return hash.digest('hex');
  } catch {
    return null;
  }
}

// 在页面里运行：每秒问一次文件改了没有，改了就刷新。
// 不用一直连着的推送：浏览器对一个网站最多同时连 6 个，自动化工具也常要等网络安静下来才算打开完
const reloader = `const { search } = new URL(import.meta.url);
const timer = setInterval(async () => {
  const answer = await fetch('/.wishplay/changed' + search).catch(() => null);
  if (!await answer?.json()) return;
  clearInterval(timer);
  location.reload();
}, 1000);
`;

// 在本机打开游戏目录，改了代码页面会自己刷新。只监听 127.0.0.1，不改游戏的文件。
// 能读到的和发布出去的一样多，大小写写错、放在 node_modules 里的，在这里就会打不开
export async function previewGame(directory, { port = 0 } = {}) {
  const { dir, entry } = findGame(directory);
  const app = new Hono();
  let host;
  app.use(async (c, next) => {
    if (c.req.header('host') !== host) return c.text(`请用 http://${host} 打开`, 403); // 防止别的网站借浏览器来读
    c.header('cache-control', 'no-store');
    await next();
  });
  // 点开头的文件不会发布，所以这两个地址不会和游戏的文件重名
  app.get('/.wishplay/reload.js', c => c.body(reloader, 200, { 'content-type': 'text/javascript' }));
  app.get('/.wishplay/changed', async c => {
    const now = fingerprint(dir);
    if (!now || now === c.req.query('since')) return c.json(false);
    await sleep(200);
    return c.json(now === fingerprint(dir)); // 还在变就是没写完，下次再问
  });
  app.get('*', async (c, next) => {
    const name = tryDecode(new URL(c.req.url).pathname.slice(1), decodeURIComponent).replace(/(^|\/)$/, '$1index.html');
    const file = publicFiles(dir).get(name.normalize('NFC'));
    if (!file) return c.notFound();
    const type = getMimeType(file);
    // 只有浏览器打开的页面才在末尾带上刷新用的那一行，其他情况原样提供
    if (!type?.startsWith('text/html') || !/^(document|iframe)$/.test(c.req.header('sec-fetch-dest'))) return serveStatic({ path: file })(c, next);
    const since = fingerprint(dir);
    return c.body(Buffer.concat([fs.readFileSync(file), Buffer.from(`\n<script type="module" async src="/.wishplay/reload.js?since=${since}"></script>\n`)]), 200, { 'content-type': type });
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
