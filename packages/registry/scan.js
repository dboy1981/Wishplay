// 从 GitHub 搜索候选开源 HTML 游戏，过滤明显不合规仓库后批量跑登记检查，供人工或智能体复选。
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { entryPath } from '../formats/index.js';
import { isOpenSource } from '../formats/licenses.js';
import { buildEntry, formatEntry, isGameAsset, whyNotOnline } from './entry.js';
import { readBlockedIds, readRegistryEntries } from './refresh.js';

export const defaultTopics = ['html5-game', 'browser-game', 'javascript-game', 'web-game', 'puzzle-game', 'canvas-game', 'threejs-game', 'js13k', 'arcade-game', 'roguelike',
  'js13kgames', 'game-off', 'ludum-dare', 'game-jam', 'webgl-game', 'phaser-game', 'html5-games', 'browser-games'];
export const defaultKeywords = ['"browser game"', '"HTML5 game"', '"play in your browser"', '"Three.js" "game"', '网页小游戏'];
// 不向 GitHub 逐条枚举许可证。按搜索结果初筛，锁定版本后仍要复核。
export const defaultLicenses = [];
export const defaultAvoid = /pokemon|pokémon|dragon ?ball|mario|tetris|pac-?man|zelda|gta|minecraft|doom|sonic|star ?wars|engine|template|boilerplate|library|framework|flappy|2048|naruto|osu|casino|mod\b|emulator|wordle/i;

function defaultSince() {
  const date = new Date(Date.now() - 90 * 86_400_000);
  return date.toISOString().slice(0, 10);
}

// 粗判仓库里有没有可能直接打开的网页入口，避免对纯源码仓库白下载大包
async function hasWebEntry(github, repo) {
  if (repo.has_pages) return true;
  const latest = await github.get(`/repos/${repo.full_name}/releases/latest`);
  if (latest?.assets?.some(asset => isGameAsset(asset.name))) return true;
  const root = await github.get(`/repos/${repo.full_name}/contents`);
  if (Array.isArray(root) && root.some(item => item.type === 'file' && item.name === 'index.html')) return true;
  if (Array.isArray(root) && root.some(item => item.type === 'dir' && item.name === 'docs')) {
    const docs = await github.get(`/repos/${repo.full_name}/contents/docs`);
    if (Array.isArray(docs) && docs.some(item => item.type === 'file' && item.name === 'index.html')) return true;
  }
  return false;
}

export async function scanCandidates(github, {
  repos = [],
  topics = repos.length ? [] : defaultTopics,
  keywords = topics === defaultTopics ? defaultKeywords : [],
  era = 'both',
  licenses = defaultLicenses,
  since = defaultSince(),
  minStars = 5,
  limit = 100,
  maxSizeKb = Infinity,
  pagesOnly = false,
  history,
  registryDir,
  out,
  concurrency = 2,
  delayMs = 2_200,
  avoid = defaultAvoid
} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 300) throw Error('候选数量要写 1 到 300 之间的整数');
  if (!['recent', 'classic', 'both'].includes(era)) throw Error('--era 要写 recent、classic 或 both');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !Number.isFinite(Date.parse(since))) throw Error('--since 要写 YYYY-MM-DD');
  if (repos.some(id => !/^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i.test(id))) throw Error('--repos 要写逗号分隔的 作者/仓库名');
  const existingIds = new Set();
  const blockedIds = registryDir ? readBlockedIds(registryDir) : new Set();
  if (registryDir) {
    for (const { entry } of readRegistryEntries(registryDir)) {
      if (entry.id) existingIds.add(entry.id.toLowerCase());
      if (Number.isInteger(entry.repo?.repositoryId)) existingIds.add(entry.repo.repositoryId);
    }
  }

  // 比赛、精选合集和手工推荐的仓库也要经过同一套下架、去重、许可与试玩检查。
  const pool = new Map();
  const searchErrors = [];
  const add = (repo, group) => {
    if (!repo?.full_name || pool.has(repo.id)) return;
    pool.set(repo.id, { repo, group });
  };
  for (const id of repos) {
    try {
      const repo = await github.get(`/repos/${id}`);
      if (!repo) throw Error('没有找到公开仓库');
      add(repo, 'direct');
    } catch (error) {
      searchErrors.push(`${id}：${error.message}`);
    }
  }

  const terms = [...topics.map(topic => `topic:${topic}`), ...keywords];
  const periods = era === 'both' ? ['recent', 'classic'] : [era];
  const queries = terms.flatMap(term => periods.flatMap(group =>
    (licenses.length ? licenses : [null]).map(license => ({
      group,
      q: [term, license && `license:${license}`, `pushed:${group === 'recent' ? '>=' : '<'}${since}`, `stars:>=${minStars}`].filter(Boolean).join(' ')
    }))));
  for (const [i, { q, group }] of queries.entries()) {
    if (i > 0 && delayMs > 0) await sleep(delayMs);
    try {
      const data = await github.get(`/search/repositories?q=${encodeURIComponent(q)}&sort=stars&per_page=100`);
      if (!Array.isArray(data?.items)) throw Error('搜索没有返回仓库列表');
      for (const repo of data.items) add(repo, group);
      if (data.incomplete_results) searchErrors.push(`${q}：搜索结果不完整`);
    } catch (error) {
      searchErrors.push(`${q}：${error.message}`);
      if (error.message.includes('查询次数用完')) break;
    }
  }

  // 连续扫描时，近两周检查过且没有更新的项目排在新候选后面。
  const seen = new Map();
  if (history && fs.existsSync(history)) {
    const cutoff = Date.now() - 14 * 86_400_000;
    for (const item of JSON.parse(fs.readFileSync(history, 'utf8'))) {
      if (item.at >= cutoff) seen.set(item.id, item);
    }
  }
  const recent = [];
  const classic = [];
  const direct = [];
  const repeats = [];
  for (const { repo, group } of pool.values()) {
    const license = repo.license?.spdx_id;
    if (repo.private || repo.fork || (pagesOnly && !repo.has_pages) || (repo.size ?? 0) >= maxSizeKb
        || blockedIds.has(repo.id) || existingIds.has(repo.id) || existingIds.has(repo.full_name.toLowerCase())
        || (license && license !== 'NOASSERTION' && !isOpenSource(license))
        || avoid.test(`${repo.full_name} ${repo.description ?? ''}`)) continue;
    if (group === 'direct') direct.push(repo);
    else if (seen.has(repo.id) && seen.get(repo.id).pushed === repo.pushed_at) repeats.push(repo);
    else (group === 'classic' ? classic : recent).push(repo);
  }
  const byStars = (a, b) => (b.stargazers_count ?? 0) - (a.stargazers_count ?? 0);
  recent.sort(byStars);
  classic.sort(byStars);
  const filtered = [...direct];
  for (let i = 0; i < Math.max(recent.length, classic.length); i++) {
    if (recent[i]) filtered.push(recent[i]);
    if (classic[i]) filtered.push(classic[i]);
  }
  filtered.push(...repeats.sort((a, b) => seen.get(a.id).at - seen.get(b.id).at));

  const queue = [];
  for (const repo of filtered) {
    if (queue.length >= limit) break;
    try {
      if (await hasWebEntry(github, repo)) queue.push(repo);
    } catch (error) {
      searchErrors.push(`${repo.full_name}：${error.message}`);
      if (error.message.includes('查询次数用完')) break;
    }
  }

  const outDir = out && path.resolve(out);
  const resultFile = outDir && path.join(outDir, 'result.jsonl');
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(resultFile, '');
  }

  const results = [];
  const todo = [...queue];
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, todo.length)) }, async () => {
    while (todo.length) {
      const repo = todo.shift();
      const draft = {
        id: repo.full_name,
        status: 'indexed',
        authored: { title: { zh: '待定' }, summary: { zh: '待定' }, tags: ['待定'] }
      };
      let record;
      try {
        const { entry, problems } = await buildEntry(draft, github);
        if (entry) {
          const reason = whyNotOnline(entry);
          record = {
            id: entry.id,
            stars: repo.stargazers_count ?? 0,
            desc: repo.description ?? '',
            ok: true,
            online: !reason,
            why: reason ?? '',
            license: entry.repo.license,
            entry: entry.release.entry,
            asset: entry.release.asset,
            ...(entry.release.branch && { branch: entry.release.branch })
          };
          if (outDir) {
            const target = path.join(outDir, 'registry', entryPath(entry.id));
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, formatEntry(entry));
          }
        } else {
          record = { id: repo.full_name, stars: repo.stargazers_count ?? 0, desc: repo.description ?? '', ok: false, online: false, why: problems.join('；').slice(0, 300) };
        }
      } catch (error) {
        record = { id: repo.full_name, stars: repo.stargazers_count ?? 0, desc: repo.description ?? '', ok: false, online: false, why: error.message.slice(0, 300) };
      }
      results.push(record);
      seen.set(repo.id, { id: repo.id, pushed: repo.pushed_at, at: Date.now() });
      if (resultFile) fs.appendFileSync(resultFile, `${JSON.stringify(record)}\n`);
    }
  }));

  if (history) fs.writeFileSync(history, JSON.stringify([...seen.values()]));
  results.sort((a, b) => Number(b.online) - Number(a.online) || Number(b.ok) - Number(a.ok) || b.stars - a.stars);
  return {
    searched: pool.size,
    filtered: filtered.length,
    checked: results.length,
    passed: results.filter(r => r.ok).length,
    online: results.filter(r => r.online).length,
    ...(outDir && { out: outDir }),
    searchErrors,
    results
  };
}

export function describeScan({ searched, filtered, checked, passed, online, out, searchErrors, results }) {
  const lines = [`候选筛选完成：搜到 ${searched} 个仓库，过滤后 ${filtered} 个，实测 ${checked} 个，通过 ${passed} 个（其中 ${online} 个可网页直玩）。`];
  for (const r of results.filter(x => x.ok)) {
    lines.push(`✓ ${r.id}（★${r.stars}，${r.license}，${r.online ? '网页可玩' : `仅下载：${r.why}`}）`);
  }
  if (searchErrors.length) lines.push(`搜索出错 ${searchErrors.length} 条：${searchErrors.slice(0, 3).join('；')}`);
  if (out) lines.push(`完整结果：${path.join(out, 'result.jsonl')}`);
  return lines.join('\n');
}
