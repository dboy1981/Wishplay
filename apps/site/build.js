// 生成网站：把页面、封面和页面要用的文件写进一个新目录，里面的文件原样放到网上就能用
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameFolder } from '../../packages/registry/entry.js';
import { coverFile } from './library.js';
import { gamePage, homePage, lostPage } from './pages.js';

const local = address => fileURLToPath(import.meta.resolve(address));
const shared = {
  'favicon.svg': local('../workbench/favicon.svg'),
  'theme.css': local('../workbench/theme.css'),
  'library-filters.js': local('../workbench/library-filters.js'),
  'fuse.js': local('fuse.js/min')
};

// url 是网站公开以后的地址，以 / 结尾。不写也能用，只是分享出去的链接不带封面
export function buildSite(games, { covers, out, url }) {
  fs.cpSync(local('./static/'), out, { recursive: true });
  for (const [name, file] of Object.entries(shared)) fs.copyFileSync(file, path.join(out, name));

  const shown = games.map(game => ({ ...game, hasCover: fs.existsSync(coverFile(covers, game)) }));
  for (const game of shown) {
    const folder = path.join(out, gameFolder(game.id));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'index.html'), String(gamePage(game, shown, url)));
    if (game.hasCover) fs.copyFileSync(coverFile(covers, game), path.join(folder, 'cover.webp'));
  }
  fs.writeFileSync(path.join(out, 'index.html'), String(homePage(shown, url)));
  fs.writeFileSync(path.join(out, '404.html'), String(lostPage(url)));
  // 供智能体和命令行离线/在线搜索使用的公开静态索引
  fs.writeFileSync(path.join(out, 'games.json'), `${JSON.stringify({ schema: 1, games: shown }, null, 2)}\n`);
}
