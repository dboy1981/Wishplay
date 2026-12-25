// 资源库索引与封面本地缓存：支持断网回退，保证控制台页面零外链请求。
import fs from 'node:fs';
import path from 'node:path';
import { gameFolder, registry, siteUrl } from '../registry/entry.js';
import { defaultIndexUrl, loadLibrary } from '../registry/library.js';
import { wishplayHome } from './store.js';

const LIBRARY_TTL_MS = 15 * 60 * 1000;
const MAX_COVER_FILES = 200;
const MAX_COVER_BYTES = 50 * 1024 * 1024;
const MAX_SINGLE_COVER_BYTES = 2 * 1024 * 1024;
const COMMIT_RE = /^[0-9a-f]{40}$/;

export const cacheDir = home => path.join(wishplayHome(home), 'cache');
export const libraryCachePath = home => path.join(cacheDir(home), 'library.json');
export const coversCacheDir = home => path.join(cacheDir(home), 'covers');

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(temp, content);
  fs.renameSync(temp, file);
}

export function readLibraryCache(home) {
  try {
    const data = JSON.parse(fs.readFileSync(libraryCachePath(home), 'utf8'));
    if (!data || !Array.isArray(data.games)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function getCachedLibrary({ home, source = defaultIndexUrl, refresh = false, fetch = globalThis.fetch } = {}) {
  const effectiveSource = source || defaultIndexUrl;
  const isRemote = /^https?:\/\//i.test(effectiveSource);

  if (!isRemote) {
    try {
      const { games, blockedIds } = await loadLibrary({ source: effectiveSource, fetch });
      return {
        games,
        blockedIds,
        meta: { source: effectiveSource, cached: false, offline: false, fetchedAt: new Date().toISOString(), error: null }
      };
    } catch (error) {
      return {
        games: [],
        blockedIds: new Set(),
        meta: { source: effectiveSource, cached: false, offline: true, fetchedAt: null, error: error.message }
      };
    }
  }

  const cached = readLibraryCache(home);
  const cacheMatches = cached && cached.source === effectiveSource;
  const ageMs = cacheMatches && cached.fetchedAt ? Date.now() - Date.parse(cached.fetchedAt) : Infinity;

  if (!refresh && cacheMatches && ageMs >= 0 && ageMs < LIBRARY_TTL_MS) {
    return {
      games: cached.games,
      blockedIds: new Set(),
      meta: { source: effectiveSource, cached: true, offline: false, fetchedAt: cached.fetchedAt, error: null }
    };
  }

  try {
    const { games, blockedIds } = await loadLibrary({ source: effectiveSource, fetch });
    const fetchedAt = new Date().toISOString();
    try {
      writeAtomic(libraryCachePath(home), `${JSON.stringify({ source: effectiveSource, fetchedAt, games })}\n`);
    } catch {
      // 缓存写盘失败不影响当次展示
    }
    return {
      games,
      blockedIds,
      meta: { source: effectiveSource, cached: false, offline: false, fetchedAt, error: null }
    };
  } catch (error) {
    if (cacheMatches) {
      return {
        games: cached.games,
        blockedIds: new Set(),
        meta: {
          source: effectiveSource,
          cached: true,
          offline: true,
          fetchedAt: cached.fetchedAt,
          error: `暂时连不上资源库，当前显示上次缓存（${error.message}）`
        }
      };
    }
    return {
      games: [],
      blockedIds: new Set(),
      meta: { source: effectiveSource, cached: false, offline: true, fetchedAt: null, error: error.message }
    };
  }
}

function sniffImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  return null;
}

export function trimCoverCache(home, { maxFiles = MAX_COVER_FILES, maxBytes = MAX_COVER_BYTES } = {}) {
  const dir = coversCacheDir(home);
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir)
    .filter(name => /^[0-9a-f]{40}\.webp$/.test(name))
    .map(name => {
      const file = path.join(dir, name);
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      return stat?.isFile() ? { file, size: stat.size, mtimeMs: stat.mtimeMs } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  let totalBytes = entries.reduce((sum, item) => sum + item.size, 0);
  while (entries.length > maxFiles || totalBytes > maxBytes) {
    const oldest = entries.pop();
    if (!oldest) break;
    totalBytes -= oldest.size;
    fs.rmSync(oldest.file, { force: true });
  }
}

function deriveBaseUrl(source) {
  if (typeof source === 'string' && /^https?:\/\//i.test(source)) {
    return source.replace(/\/[^/]*$/, '/');
  }
  return siteUrl(registry);
}

export async function getCachedCover({ home, commit, games = [], source = defaultIndexUrl, fetch = globalThis.fetch } = {}) {
  if (typeof commit !== 'string' || !COMMIT_RE.test(commit)) return null;
  const file = path.join(coversCacheDir(home), `${commit}.webp`);
  if (fs.existsSync(file)) {
    try {
      const now = new Date();
      fs.utimesSync(file, now, now);
      const buffer = fs.readFileSync(file);
      const type = sniffImageType(buffer);
      if (type) return { buffer, type };
    } catch {
      // 损坏缓存忽略并重试拉取
    }
  }

  const game = games.find(item => item.release?.commit === commit);
  if (!game) return null;

  // 若 source 是本地目录，优先读取本地封面文件，不发网络请求
  if (typeof source === 'string' && !/^https?:\/\//i.test(source)) {
    const base = fs.statSync(source, { throwIfNoEntry: false })?.isFile() ? path.dirname(source) : source;
    for (const candidate of [
      path.join(base, gameFolder(game.id), 'cover.webp'),
      path.join(base, 'covers', `${commit}.webp`)
    ]) {
      if (fs.existsSync(candidate)) {
        const buffer = fs.readFileSync(candidate);
        const type = sniffImageType(buffer);
        if (type) return { buffer, type };
      }
    }
    return null;
  }

  const url = `${deriveBaseUrl(source)}${gameFolder(game.id)}cover.webp`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_SINGLE_COVER_BYTES) return null;
    const type = sniffImageType(buffer);
    if (!type) return null;
    try {
      writeAtomic(file, buffer);
      trimCoverCache(home);
    } catch {
      // 缓存写盘失败不影响本次返回
    }
    return { buffer, type };
  } catch {
    return null;
  }
}
