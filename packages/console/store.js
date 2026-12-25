// 本机控制台清单读写（~/.wishplay/console.json）。零数据库、原子落盘，支持 WISHPLAY_HOME 隔离测试。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const STORE_SCHEMA = 1;
const REPO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

export function wishplayHome(override) {
  if (override) return path.resolve(override);
  if (process.env.WISHPLAY_HOME) return path.resolve(process.env.WISHPLAY_HOME);
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, 'wishplay');
  }
  return path.join(os.homedir(), '.wishplay');
}

export const storePath = home => path.join(wishplayHome(home), 'console.json');

export const normalizeDir = dir => path.resolve(dir);

export function dirKey(dir) {
  const resolved = normalizeDir(dir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function projectIdForDir(dir) {
  const hash = createHash('sha256').update(dirKey(dir)).digest('hex').slice(0, 10);
  return `p_${hash}`;
}

export function validRepoName(repo) {
  return typeof repo === 'string' && REPO_PATTERN.test(repo.trim());
}

function emptyStore() {
  return {
    schema: STORE_SCHEMA,
    settings: {
      librarySource: null,
      defaultRoot: null
    },
    dismissedDirs: [],
    projects: []
  };
}

export function fallbackProjectsRoot(home) {
  if (home || process.env.WISHPLAY_HOME) return path.join(wishplayHome(home), 'games');
  return path.join(os.homedir(), 'Wishplay');
}

export function defaultProjectsRoot(home) {
  const configured = readStore(home).settings?.defaultRoot;
  if (configured && path.isAbsolute(configured)) return normalizeDir(configured);
  return fallbackProjectsRoot(home);
}

export function slugifyDirName(title, fallback = 'my-game') {
  const cleaned = String(title ?? '')
    .trim()
    .replace(/[\\/:*?"<>|\p{C}]+/gu, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

export function resolveNewProjectDir({ dir, title, home } = {}) {
  if (typeof dir === 'string' && dir.trim()) {
    if (!path.isAbsolute(dir)) throw Error('请填写新游戏目录的完整路径');
    return normalizeDir(dir);
  }
  const root = defaultProjectsRoot(home);
  const base = slugifyDirName(title);
  let candidate = path.join(root, base);
  for (let n = 2; n <= 99; n += 1) {
    const stat = fs.statSync(candidate, { throwIfNoEntry: false });
    if (!stat || (stat.isDirectory() && fs.readdirSync(candidate).length === 0)) return candidate;
    candidate = path.join(root, `${base}-${n}`);
  }
  return path.join(root, `${base}-${Date.now()}`);
}

export function updateSettings(patch = {}, home) {
  const store = readStore(home);
  if (Object.hasOwn(patch, 'defaultRoot')) {
    const val = patch.defaultRoot;
    if (val === null || val === '') {
      store.settings.defaultRoot = null;
    } else if (typeof val === 'string' && path.isAbsolute(val.trim())) {
      store.settings.defaultRoot = normalizeDir(val.trim());
    } else {
      throw Error('默认作品目录必须填写完整路径');
    }
  }
  if (Object.hasOwn(patch, 'librarySource')) {
    const val = patch.librarySource;
    store.settings.librarySource = typeof val === 'string' && val.trim() ? val.trim() : null;
  }
  writeStore(store, home);
  return {
    settings: store.settings,
    defaultRoot: defaultProjectsRoot(home),
    store
  };
}

function sanitizeProject(item) {
  if (!item || typeof item !== 'object' || typeof item.dir !== 'string' || !path.isAbsolute(item.dir)) return null;
  const dir = normalizeDir(item.dir);
  return {
    id: typeof item.id === 'string' && item.id ? item.id : projectIdForDir(dir),
    dir,
    addedAt: typeof item.addedAt === 'string' ? item.addedAt : new Date().toISOString(),
    addedBy: ['manual', 'create', 'fork', 'publish', 'scan', 'tool'].includes(item.addedBy) ? item.addedBy : 'manual',
    lastOpenedAt: typeof item.lastOpenedAt === 'string' ? item.lastOpenedAt : null,
    repoHint: validRepoName(item.repoHint) ? item.repoHint.trim() : null,
    origin: item.origin && typeof item.origin === 'object' ? item.origin : null,
    lastCheck: item.lastCheck && typeof item.lastCheck === 'object' ? item.lastCheck : null,
    lastPlaytest: item.lastPlaytest && typeof item.lastPlaytest === 'object' ? item.lastPlaytest : null,
    lastPublish: item.lastPublish && typeof item.lastPublish === 'object' ? item.lastPublish : null
  };
}

export function readStore(home) {
  const file = storePath(home);
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return emptyStore();
    const seen = new Set();
    const projects = [];
    for (const item of Array.isArray(raw.projects) ? raw.projects : []) {
      const clean = sanitizeProject(item);
      if (!clean) continue;
      const key = dirKey(clean.dir);
      if (seen.has(key)) continue;
      seen.add(key);
      projects.push(clean);
    }
    const dismissedDirs = Array.isArray(raw.dismissedDirs)
      ? [...new Set(raw.dismissedDirs.filter(d => typeof d === 'string' && path.isAbsolute(d)).map(normalizeDir))]
      : [];
    return {
      schema: STORE_SCHEMA,
      settings: {
        librarySource: typeof raw.settings?.librarySource === 'string' ? raw.settings.librarySource : null,
        defaultRoot: typeof raw.settings?.defaultRoot === 'string' && path.isAbsolute(raw.settings.defaultRoot) ? normalizeDir(raw.settings.defaultRoot) : null
      },
      dismissedDirs,
      projects
    };
  } catch {
    return emptyStore();
  }
}

export function writeStore(store, home) {
  const file = storePath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({ ...store, schema: STORE_SCHEMA }, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
  return store;
}

export function upsertProject(patch, home) {
  if (!patch || typeof patch.dir !== 'string' || !path.isAbsolute(patch.dir)) {
    throw Error('请填写游戏目录的完整路径');
  }
  const dir = normalizeDir(patch.dir);
  const key = dirKey(dir);
  const now = new Date().toISOString();
  const store = readStore(home);
  const index = store.projects.findIndex(item => dirKey(item.dir) === key);
  const existing = index >= 0 ? store.projects[index] : null;
  const next = {
    id: existing?.id ?? projectIdForDir(dir),
    dir,
    addedAt: existing?.addedAt ?? now,
    addedBy: existing?.addedBy ?? (patch.addedBy ?? 'manual'),
    lastOpenedAt: patch.lastOpenedAt ?? existing?.lastOpenedAt ?? now,
    repoHint: patch.repoHint !== undefined
      ? (validRepoName(patch.repoHint) ? patch.repoHint.trim() : null)
      : (existing?.repoHint ?? null),
    origin: patch.origin !== undefined ? patch.origin : (existing?.origin ?? null),
    lastCheck: patch.lastCheck !== undefined ? patch.lastCheck : (existing?.lastCheck ?? null),
    lastPlaytest: patch.lastPlaytest !== undefined ? patch.lastPlaytest : (existing?.lastPlaytest ?? null),
    lastPublish: patch.lastPublish !== undefined ? patch.lastPublish : (existing?.lastPublish ?? null)
  };
  if (index >= 0) store.projects[index] = next;
  else store.projects.unshift(next);
  store.dismissedDirs = (store.dismissedDirs ?? []).filter(d => dirKey(d) !== key);
  writeStore(store, home);
  return { project: next, created: !existing, store };
}

export function removeProject(id, home) {
  const store = readStore(home);
  const target = store.projects.find(item => item.id === id);
  const before = store.projects.length;
  store.projects = store.projects.filter(item => item.id !== id);
  if (target) {
    const key = dirKey(target.dir);
    const exists = (store.dismissedDirs ?? []).some(d => dirKey(d) === key);
    if (!exists) store.dismissedDirs = [...(store.dismissedDirs ?? []), target.dir];
  }
  if (store.projects.length !== before) writeStore(store, home);
  return { removed: before - store.projects.length, store };
}

export function bindProjectRepo(id, repo, home) {
  if (repo !== null && repo !== '' && !validRepoName(repo)) {
    throw Error('仓库名要写成 作者/仓库名，例如 lamp/my-game');
  }
  const store = readStore(home);
  const project = store.projects.find(item => item.id === id);
  if (!project) throw Error('找不到这个本地作品记录');
  project.repoHint = repo ? repo.trim() : null;
  writeStore(store, home);
  return { project, store };
}

function isInsideDir(base, target) {
  if (!base) return false;
  const rel = path.relative(path.resolve(base), target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function isTestOrTempPath(dir) {
  const target = path.resolve(dir);
  const posix = target.split(path.sep).join('/');
  const tmpRoots = [os.tmpdir()];
  try {
    tmpRoots.push(fs.realpathSync(os.tmpdir()));
  } catch {
    // ignore
  }
  if (tmpRoots.some(root => isInsideDir(root, target))) return true;
  if (/^\/(?:private\/)?(?:tmp|var\/folders)\//i.test(posix)) return true;
  if (/\/AppData\/Local\/Temp\//i.test(posix)) return true;
  if (/\/wishplay-test-[^/]+(?:\/|$)/i.test(posix)) return true;
  if (/\/test\/fixtures\//i.test(posix)) return true;
  return false;
}

export function pruneMissingProjects(home) {
  const store = readStore(home);
  const before = store.projects.length;
  store.projects = store.projects.filter(item => fs.lstatSync(item.dir, { throwIfNoEntry: false })?.isDirectory());
  const removed = before - store.projects.length;
  if (removed > 0) writeStore(store, home);
  return { removed, store };
}

// 供 MCP 工具调用后静默更新清单，本机目录只读或异常时绝不干扰原工具结果；未显式指定 WISHPLAY_HOME 时跳过临时/测试目录，避免测试污染本机清单
export function safeTouchProject(patch, home) {
  try {
    if (process.env.WISHPLAY_NO_TOUCH === '1') return null;
    if (!home && !process.env.WISHPLAY_HOME && patch?.dir && isTestOrTempPath(patch.dir)) return null;
    return upsertProject(patch, home);
  } catch {
    return null;
  }
}
