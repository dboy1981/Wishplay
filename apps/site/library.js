// 展示站要用的数据：登记库里的条目，加上 GitHub 上现在的情况，再加封面。
// 条目锁定以后，作者随时能改仓库和网页版，所以每次生成网站都重新查一遍，变了的先不开放。
import fs from 'node:fs';
import path from 'node:path';
import { entryProblems } from '../../packages/formats/index.js';
import { buildEntry, whyNotOnline } from '../../packages/registry/entry.js';

// 只取能上架的。格式不对说明登记库出了问题，直接报错，网站保持原样
export function readEntries(registry) {
  const names = fs.readdirSync(path.join(registry, 'games'), { recursive: true }).filter(name => name.endsWith('.json'));
  return names.map(name => {
    const file = `games/${name.split(path.sep).join('/')}`;
    const entry = JSON.parse(fs.readFileSync(path.join(registry, file), 'utf8'));
    const problems = entryProblems(entry, file);
    if (problems.length) throw Error(`登记库里的 ${file} 格式不对：${problems.join('；')}`);
    return entry;
  }).filter(({ status }) => status === 'listed' || status === 'indexed');
}

// 不能在网页上直接玩的原因，能玩就没有
async function whyOffline(entry, repo, github) {
  const reason = whyNotOnline(entry);
  if (reason) return reason;
  if (repo.full_name.toLowerCase() !== entry.id.toLowerCase()) return `作者把仓库改名成了 ${repo.full_name}，要重新登记`;
  try {
    const page = await github.download(entry.web.url, { limit: 10_000_000, redirect: 'manual' });
    if (!page) return '作者的网页版打不开了';
    if (page.sha256 !== entry.web.entrySha256) return '作者改过网页版，和检查过的不一样了，要重新检查';
  } catch {
    // 一时连不上的不下结论，玩家点开之前还会再核对一次
  }
}

// 按仓库编号查，改过名也找得到。仓库删除、转为私有、被 GitHub 封掉，或者改名后已经重新登记的，返回 null
async function look(entry, github, registered) {
  const repo = await github.get(`/repositories/${entry.repo.repositoryId}`);
  if (!repo || repo.private) return null;
  const name = repo.full_name.toLowerCase();
  if (name !== entry.id.toLowerCase() && registered.has(name)) return null;
  return { ...entry, stars: repo.stargazers_count, offline: await whyOffline(entry, repo, github) };
}

// 新检查过的排前面，同一天的按星标排
export async function readGames(entries, github) {
  const games = [];
  const queue = [...entries];
  const registered = new Set(entries.map(({ id }) => id.toLowerCase()));
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (queue.length) games.push(await look(queue.shift(), github, registered));
  }));
  return games.filter(Boolean).sort((a, b) =>
    b.measured.checkedAt.localeCompare(a.measured.checkedAt) || b.stars - a.stars || a.id.localeCompare(b.id));
}

// 封面跟着锁定的提交走，同一个版本只截一次
export const coverFile = (dir, { release }) => path.join(dir, `${release.commit}.webp`);

// 给还没有封面的游戏截图。会下载游戏，在断网的浏览器里玩几秒。截不到也不影响别的游戏，页面上用图标代替
export async function takeCovers(entries, dir, github, log) {
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of entries) {
    if (fs.existsSync(coverFile(dir, entry))) continue;
    const { cover, problems } = await buildEntry(entry, github, { cover: true, allowLateFrame: true }).catch(error => ({ problems: [error.message] }));
    if (cover) fs.writeFileSync(coverFile(dir, entry), cover);
    log(cover ? `${entry.id}：截好封面了` : `${entry.id}：没有截到封面。${problems.join('；')}`);
  }
}
