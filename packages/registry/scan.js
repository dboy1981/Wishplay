// 从 GitHub 搜索候选开源 HTML 游戏，过滤明显不合规仓库后批量跑登记检查，供人工或智能体复选。
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { entryPath } from '../formats/index.js';
import { buildEntry, formatEntry, whyNotOnline } from './entry.js';
import { readBlockedIds, readRegistryEntries } from './refresh.js';

export const defaultTopics = ['html5-game', 'browser-game', 'javascript-game', 'web-game', 'puzzle-game', 'canvas-game', 'threejs-game', 'js13k', 'arcade-game', 'roguelike'];
export const defaultLicenses = ['mit', 'apache-2.0', 'gpl-3.0'];
export const defaultAvoid = /pokemon|pokémon|dragon ?ball|mario|tetris|pac-?man|zelda|gta|minecraft|doom|sonic|star ?wars|engine|template|boilerplate|library|framework|flappy|2048|naruto|osu|casino|mod\b|emulator|wordle/i;

function defaultSince() {
  const date = new Date(Date.now() - 90 * 86_400_000);
  return date.toISOString().slice(0, 10);
}

// 粗判仓库里有没有可能直接打开的网页入口，避免对纯源码仓库白下载大包
async function hasWebEntry(github, repo) {
  if (repo.has_pages) return true;
  const root = await github.get(`/repos/${repo.full_name}/contents`).catch(() => null);
  if (Array.isArray(root) && root.some(item => item.type === 'file' && item.name === 'index.html')) return true;
  if (Array.isArray(root) && root.some(item => item.type === 'dir' && item.name === 'docs')) {
    const docs = await github.get(`/repos/${repo.full_name}/contents/docs`).catch(() => null);
    if (Array.isArray(docs) && docs.some(item => item.type === 'file' && item.name === 'index.html')) return true;
  }
  return false;
}

export async function scanCandidates(github, {
  topics = defaultTopics,
  licenses = defaultLicenses,
  since = defaultSince(),
  minStars = 5,
  limit = 30,
  maxSizeKb = 40_000,
  pagesOnly = true,
  registryDir,
  out,
  concurrency = 2,
  delayMs = 2_200,
  avoid = defaultAvoid
} = {}) {
  const existingIds = new Set();
  const blockedIds = registryDir ? readBlockedIds(registryDir) : new Set();
  if (registryDir) {
    for (const { entry } of readRegistryEntries(registryDir)) {
      if (entry.id) existingIds.add(entry.id.toLowerCase());
      if (Number.isInteger(entry.repo?.repositoryId)) existingIds.add(entry.repo.repositoryId);
    }
  }

  const queries = topics.flatMap(topic => licenses.map(license => `topic:${topic} license:${license} pushed:>${since} stars:>=${minStars}`));
  const pool = new Map();
  const searchErrors = [];
  for (let i = 0; i < queries.length; i++) {
    if (i > 0 && delayMs > 0) await sleep(delayMs);
    const q = queries[i];
    try {
      const data = await github.get(`/search/repositories?q=${encodeURIComponent(q)}&sort=stars&per_page=60`);
      for (const repo of data?.items ?? []) pool.set(repo.full_name.toLowerCase(), repo);
    } catch (error) {
      searchErrors.push(`${q}：${error.message}`);
    }
  }

  const filtered = [...pool.values()]
    .filter(repo =>
      !repo.private &&
      !repo.fork &&
      (!pagesOnly || repo.has_pages) &&
      (repo.size ?? 0) < maxSizeKb &&
      !blockedIds.has(repo.id) &&
      !existingIds.has(repo.id) &&
      !existingIds.has(repo.full_name.toLowerCase()) &&
      !avoid.test(`${repo.full_name} ${repo.description ?? ''}`)
    )
    .sort((a, b) => (b.stargazers_count ?? 0) - (a.stargazers_count ?? 0));

  const queue = [];
  for (const repo of filtered) {
    if (queue.length >= limit) break;
    if (await hasWebEntry(github, repo)) queue.push(repo);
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
      if (resultFile) fs.appendFileSync(resultFile, `${JSON.stringify(record)}\n`);
    }
  }));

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
