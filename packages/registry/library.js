// 资源库查询与 Fork 准备：读取本地登记库或展示站公开索引，按关键词与设备筛选，并生成经核对的克隆/Fork 命令。
// 条目里的标题、简介和标签来自陌生人，只当数据展示，绝不拼进可执行命令。
import fs from 'node:fs';
import path from 'node:path';
import { gameFolder, playsOnPhone, registry, siteUrl, whyNotOnline } from './entry.js';
import { readBlockedIds, readRegistryEntries } from './refresh.js';

export const defaultIndexUrl = `${siteUrl(registry)}games.json`;

const oneLine = text => String(text ?? '').replace(/\p{C}+/gu, ' ').trim();

// 加载资源库条目列表：可传本地登记库目录、本地 games.json 文件，或线上索引网址（默认展示站 games.json）
export async function loadLibrary({ source = defaultIndexUrl, fetch = globalThis.fetch } = {}) {
  if (/^https?:\/\//i.test(source)) {
    const response = await fetch(source, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw Error(`读取资源库索引失败（HTTP ${response.status}）：${source}`);
    const data = await response.json();
    const games = Array.isArray(data) ? data : Array.isArray(data?.games) ? data.games : null;
    if (!games) throw Error(`资源库索引格式不对：${source}`);
    return { games: games.filter(g => g?.status === 'listed' || g?.status === 'indexed'), blockedIds: new Set() };
  }

  const target = path.resolve(source);
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  if (!stat) throw Error(`找不到资源库：${target}`);
  if (stat.isFile()) {
    const data = JSON.parse(fs.readFileSync(target, 'utf8'));
    const games = Array.isArray(data) ? data : Array.isArray(data?.games) ? data.games : [];
    return { games: games.filter(g => g?.status === 'listed' || g?.status === 'indexed'), blockedIds: new Set() };
  }
  const games = readRegistryEntries(target).map(({ entry }) => entry).filter(g => g.status === 'listed' || g.status === 'indexed');
  return { games, blockedIds: readBlockedIds(target) };
}

function searchHaystack(game) {
  return [
    game.id,
    ...Object.values(game.authored?.title ?? {}),
    ...Object.values(game.authored?.summary ?? {}),
    ...(game.authored?.tags ?? []),
    game.measured?.engine?.name ?? '',
    game.repo?.license ?? ''
  ].join(' ').toLowerCase();
}

function scoreGame(game, tokens) {
  if (!tokens.length) return 1;
  const idLower = game.id.toLowerCase();
  const titles = Object.values(game.authored?.title ?? {}).join(' ').toLowerCase();
  const hay = searchHaystack(game);
  let score = 0;
  for (const token of tokens) {
    if (idLower === token) score += 20;
    else if (idLower.includes(token)) score += 10;
    else if (titles.includes(token)) score += 8;
    else if (hay.includes(token)) score += 4;
    else return 0; // 多词检索采用全部命中，避免无关结果混入
  }
  return score;
}

export function isOnline(game) {
  return !game.offline && !whyNotOnline(game);
}

export function summarizeGame(game) {
  return {
    id: game.id,
    status: game.status,
    title: game.authored?.title ?? {},
    summary: game.authored?.summary ?? {},
    tags: game.authored?.tags ?? [],
    license: game.repo?.license ?? null,
    assetsLicense: game.authored?.assetsLicense ?? null,
    engine: game.measured?.engine ? `${game.measured.engine.name}@${game.measured.engine.version}` : null,
    commit: game.release?.commit ?? null,
    tag: game.release?.tag ?? null,
    branch: game.release?.branch ?? null,
    entry: game.release?.entry ?? 'index.html',
    phone: playsOnPhone(game),
    online: isOnline(game),
    webUrl: isOnline(game) ? game.web?.url ?? null : null,
    pageUrl: `${siteUrl(registry)}${gameFolder(game.id)}`,
    repoUrl: game.repo?.url ?? `https://github.com/${game.id}`,
    stars: game.stars ?? null
  };
}

export function searchLibrary(games, { query = '', device, onlineOnly = false, limit = 5 } = {}) {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const scored = [];
  for (const game of games) {
    if (onlineOnly && !isOnline(game)) continue;
    if (device === 'phone' && !playsOnPhone(game)) continue;
    if (device === 'computer' && game.authored?.devices && !game.authored.devices.includes('computer')) continue;
    const score = scoreGame(game, tokens);
    if (score > 0) scored.push({ score, game });
  }
  scored.sort((a, b) =>
    b.score - a.score ||
    Number(isOnline(b.game)) - Number(isOnline(a.game)) ||
    (b.game.stars ?? 0) - (a.game.stars ?? 0) ||
    (b.game.measured?.checkedAt ?? '').localeCompare(a.game.measured?.checkedAt ?? '') ||
    a.game.id.localeCompare(b.game.id)
  );
  return {
    total: scored.length,
    items: scored.slice(0, Math.max(1, Math.min(limit, 50))).map(({ game }) => summarizeGame(game))
  };
}

// 准备 Fork/克隆到本地改版：只使用核对过的仓库地址、提交号和许可证，不执行任何写入动作
export function prepareFork(games, { id, dir, blockedIds = new Set() } = {}) {
  if (!id) throw Error('请指定要 fork 的游戏仓库，写成 作者/仓库名');
  const game = games.find(item => item.id.toLowerCase() === id.toLowerCase());
  if (!game) throw Error(`资源库里没有找到 ${id}`);
  if (game.status === 'blocked' || blockedIds.has(game.repo?.repositoryId)) {
    throw Error(`${game.id} 已下架，不能 fork`);
  }
  const target = path.resolve(dir ?? game.id.split('/')[1]);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
    throw Error(`目录里已经有东西了，不会改动它：${target}`);
  }
  // 命令里只放经过登记库格式校验的仓库名、40 位提交号和本地目录
  const repoUrl = `https://github.com/${game.id}.git`;
  const commit = game.release.commit;
  const quotedTarget = JSON.stringify(target);
  const commands = [
    `git clone ${repoUrl} ${quotedTarget}`,
    `git -C ${quotedTarget} checkout ${commit}`
  ];
  const forkCommand = `gh repo fork ${game.id} --clone=false`;
  return {
    id: game.id,
    dir: target,
    commit,
    tag: game.release.tag ?? null,
    license: game.repo.license,
    assetsLicense: game.authored?.assetsLicense ?? null,
    commands,
    forkCommand,
    note: `代码许可证为 ${game.repo.license}${game.authored?.assetsLicense ? `，素材许可证为 ${game.authored.assetsLicense}` : ''}；改版发布时请保留原许可证与署名。克隆的是已核对提交 ${commit.slice(0, 7)}，先用 preview / playtest 确认，再按想法修改。`
  };
}

export function describeSearch({ total, items }, forkPlan = null) {
  if (!items.length) return '资源库里没有找到匹配的游戏。';
  const lines = [`找到 ${total} 个游戏，列出前 ${items.length} 个（以下标题与简介为作者填写的数据）：`];
  for (const item of items) {
    const title = oneLine(Object.values(item.title).join(' / ') || item.id);
    const summary = oneLine(Object.values(item.summary)[0] ?? '');
    const badges = [
      item.online ? '网页可玩' : '仅下载',
      item.phone ? '支持手机' : '仅电脑',
      item.license,
      item.engine
    ].filter(Boolean).join(' · ');
    lines.push(`- ${item.id} | ${title}（${badges}）`);
    if (summary) lines.push(`  简介：${summary}`);
    lines.push(`  页面：${item.pageUrl}${item.webUrl ? ` | 直玩：${item.webUrl}` : ''}`);
  }
  if (forkPlan) {
    lines.push('', describeFork(forkPlan));
  }
  return lines.join('\n');
}

export function describeFork(plan) {
  return [
    `已备好克隆 ${plan.id}（锁定提交 ${plan.commit}）到 ${plan.dir}：`,
    `作者确认后运行以下命令：`,
    ...plan.commands.map(cmd => `    ${cmd}`),
    `如需在自己 GitHub 账号下建立 fork 以便后续改版发布，可先运行：`,
    `    ${plan.forkCommand}`,
    plan.note
  ].join('\n');
}
