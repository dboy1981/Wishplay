// 复查登记库里的游戏：检查有没有新版本或失效仓库，通过检查后生成更新条目，不自动合并。
import fs from 'node:fs';
import path from 'node:path';
import { buildEntry, findCommit, formatEntry, isHtmlAsset, whyNotOnline } from './entry.js';

function listEntries(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) listEntries(full, results);
    else if (item.isFile() && item.name.endsWith('.json')) results.push(full);
  }
  return results;
}

// 读取登记库里所有已登记的条目（忽略读不出来的）
export function readRegistryEntries(registryDir) {
  const gamesDir = path.join(path.resolve(registryDir), 'games');
  return listEntries(gamesDir).sort().map(file => {
    try {
      return { file, entry: JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch {
      return null;
    }
  }).filter(Boolean);
}

// 读取登记库中已下架的仓库编号集合（合并 blocked.json 与 status === 'blocked' 的条目）
export function readBlockedIds(registryDir) {
  const ids = new Set();
  const root = path.resolve(registryDir);
  const listFile = path.join(root, 'blocked.json');
  if (fs.existsSync(listFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(listFile, 'utf8'));
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.blocked) ? parsed.blocked : [];
      for (const item of list) {
        const id = typeof item === 'number' ? item : item?.repositoryId;
        if (Number.isInteger(id)) ids.add(id);
      }
    } catch {}
  }
  for (const { entry } of readRegistryEntries(root)) {
    if (entry.status === 'blocked' && Number.isInteger(entry.repo?.repositoryId)) ids.add(entry.repo.repositoryId);
  }
  return ids;
}

async function latestVersion(github, repo, release) {
  if (release.tag) {
    const published = await github.get(`/repos/${repo.full_name}/releases/latest`);
    const tag = published?.tag_name ?? release.tag;
    const commit = await findCommit(github, repo, { tag });
    if (isHtmlAsset(release.asset) && tag === release.tag) {
      const asset = published?.assets.find(item => item.name === release.asset);
      if (!asset || commit !== release.commit || asset.digest !== `sha256:${release.sha256}`) {
        throw Error('原标签或 HTML 附件已变化，或缺少可核对的校验值，请重新核对');
      }
    }
    return { tag, commit };
  }
  return { tag: null, commit: await findCommit(github, repo, { branch: release.branch }) };
}

async function checkOne(github, { file, entry }, { write }) {
  const repo = await github.get(`/repos/${entry.id}`);
  if (!repo || repo.private) {
    const updated = { ...entry, status: 'unavailable' };
    if (write) fs.writeFileSync(file, formatEntry(updated));
    return { id: entry.id, file, action: 'unavailable', reason: '仓库已删除或转为私有' };
  }

  let latest;
  try {
    latest = await latestVersion(github, repo, entry.release);
  } catch (error) {
    return { id: entry.id, file, action: 'failed', problems: [error.message] };
  }
  if (latest.commit === entry.release.commit && latest.tag === entry.release.tag) {
    return { id: entry.id, file, action: 'unchanged', from: entry.release.tag ?? entry.release.commit.slice(0, 7) };
  }

  // 清空旧版本锁定，保留条目身份、介绍和发布来源约定，重新查、下载、试玩
  const nextDraft = {
    id: entry.id,
    status: entry.status,
    release: {
      ...(entry.release.branch && { branch: entry.release.branch }),
      ...(entry.status === 'indexed' && { entry: entry.release.entry })
    },
    authored: entry.authored
  };
  let built;
  try {
    built = await buildEntry(nextDraft, github);
  } catch (error) {
    return { id: entry.id, file, action: 'failed', problems: [error.message] };
  }
  if (!built.entry) {
    return { id: entry.id, file, action: 'failed', problems: built.problems };
  }
  // 防止自动复查静默接受新增外链、许可证变化或网页版退化
  const regressions = [];
  const prevHosts = new Set(entry.measured?.externalRequests ?? []);
  const addedHosts = (built.entry.measured?.externalRequests ?? []).filter(host => !prevHosts.has(host));
  if (addedHosts.length) regressions.push(`新版本新增了外部请求：${addedHosts.join('、')}`);
  if (entry.repo?.license && built.entry.repo?.license !== entry.repo.license) {
    regressions.push(`许可证从 ${entry.repo.license} 变更为 ${built.entry.repo?.license ?? '未识别'}，需要人工复核`);
  }
  if (entry.web?.sameAsRelease && !built.entry.web?.sameAsRelease) {
    regressions.push(`新版本无法继续在线试玩（${whyNotOnline(built.entry) ?? '原因未知'}），需要人工复核`);
  }
  if (regressions.length) {
    return { id: entry.id, file, action: 'failed', problems: regressions };
  }
  if (write) fs.writeFileSync(file, formatEntry(built.entry));
  return {
    id: entry.id,
    file,
    action: 'updated',
    from: entry.release.tag ?? entry.release.commit.slice(0, 7),
    to: built.entry.release.tag ?? built.entry.release.commit.slice(0, 7),
    online: !whyNotOnline(built.entry),
    entry: built.entry
  };
}

export async function refreshRegistry(registryDir, github, { only, write = false, concurrency = 2 } = {}) {
  const dir = path.resolve(registryDir);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw Error(`找不到登记库目录：${dir}`);
  const filter = only?.toLowerCase();
  const targets = readRegistryEntries(dir).filter(({ entry }) =>
    (entry.status === 'listed' || entry.status === 'indexed') && (!filter || entry.id.toLowerCase() === filter)
  );
  const queue = [...targets];
  const results = [];
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, async () => {
    while (queue.length) results.push(await checkOne(github, queue.shift(), { write }));
  }));
  results.sort((a, b) => a.id.localeCompare(b.id));
  const count = action => results.filter(r => r.action === action).length;
  return {
    dir,
    write,
    checked: results.length,
    updated: count('updated'),
    unchanged: count('unchanged'),
    unavailable: count('unavailable'),
    failed: count('failed'),
    results
  };
}

export function describeRefresh({ dir, write, checked, updated, unchanged, unavailable, failed, results }) {
  const lines = [`复查登记库：${dir}（共 ${checked} 个：${updated} 个可更新，${unchanged} 个无变化，${unavailable} 个已失效，${failed} 个复查未通过）`];
  for (const item of results) {
    if (item.action === 'updated') lines.push(`↑ ${item.id}：${item.from} → ${item.to}（${item.online ? '网页可玩' : '仅下载'}）${write ? '，已写入' : ''}`);
    else if (item.action === 'unavailable') lines.push(`! ${item.id}：${item.reason}${write ? '，已标为 unavailable' : ''}`);
    else if (item.action === 'failed') lines.push(`✗ ${item.id}：${item.problems.join('；')}`);
    else lines.push(`= ${item.id}：${item.from} 无变化`);
  }
  if (!write && (updated || unavailable)) lines.push('以上为只读复查，加上 --write 才会改写本地条目文件。');
  return lines.join('\n');
}
