// 只读静态检查单个游戏目录：解析 game.json、纯文本读取 .git/config 与 .git/HEAD（不执行 git 或游戏代码）、比对模板共用文件。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicFiles } from '../checks/index.js';
import { templates } from '../projects/index.js';

const templatesRoot = fileURLToPath(new URL('../../templates/', import.meta.url));
const SHARED_FILES = ['src/boot.js', 'src/shell.js', 'src/style.css', 'src/theme.css'];
const GITHUB_URL_RE = /^(?:https?:\/\/|ssh:\/\/git@|git@)github\.com[:/]([A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i;
const SHA_RE = /^[0-9a-f]{40}$/i;

function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// 仅在普通 .git 目录下纯文本读取 origin 仓库名与 HEAD 提交号，绝不调用 git 命令或跨越符号链接
export function readStaticGitInfo(dir) {
  const gitDir = path.join(dir, '.git');
  const stat = fs.lstatSync(gitDir, { throwIfNoEntry: false });
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) return { remoteRepo: null, headCommit: null };

  let remoteRepo = null;
  try {
    const configPath = path.join(gitDir, 'config');
    if (fs.lstatSync(configPath, { throwIfNoEntry: false })?.isFile()) {
      const text = fs.readFileSync(configPath, 'utf8');
      let inOrigin = false;
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (line.startsWith('[')) {
          inOrigin = /^\[remote\s+"origin"\]$/i.test(line);
          continue;
        }
        if (!inOrigin) continue;
        const match = line.match(/^url\s*=\s*(.+)$/);
        if (!match) continue;
        const parsed = match[1].trim().match(GITHUB_URL_RE);
        if (parsed) {
          remoteRepo = parsed[1];
          break;
        }
      }
    }
  } catch {
    // 读取失败忽略
  }

  let headCommit = null;
  try {
    const headPath = path.join(gitDir, 'HEAD');
    if (fs.lstatSync(headPath, { throwIfNoEntry: false })?.isFile()) {
      const head = fs.readFileSync(headPath, 'utf8').trim();
      if (SHA_RE.test(head)) {
        headCommit = head.toLowerCase();
      } else if (head.startsWith('ref:')) {
        const ref = head.slice(4).trim();
        if (/^refs\/[A-Za-z0-9._/-]+$/.test(ref) && !ref.includes('..')) {
          const refFile = path.join(gitDir, ...ref.split('/'));
          if (fs.lstatSync(refFile, { throwIfNoEntry: false })?.isFile()) {
            const val = fs.readFileSync(refFile, 'utf8').trim();
            if (SHA_RE.test(val)) headCommit = val.toLowerCase();
          } else {
            const packed = path.join(gitDir, 'packed-refs');
            if (fs.lstatSync(packed, { throwIfNoEntry: false })?.isFile()) {
              for (const line of fs.readFileSync(packed, 'utf8').split(/\r?\n/)) {
                const parts = line.trim().split(/\s+/);
                if (parts.length === 2 && parts[1] === ref && SHA_RE.test(parts[0])) {
                  headCommit = parts[0].toLowerCase();
                  break;
                }
              }
            }
          }
        }
      }
    }
  } catch {
    // 读取失败忽略
  }

  return { remoteRepo, headCommit };
}

// 对比项目与内置模板的共用文件（src/boot.js、src/shell.js、src/style.css、src/theme.css 与 vendor/*）
export function checkTemplateDrift(dir, templateName) {
  const key = templateName && Object.hasOwn(templates, templateName) ? templateName : '2d';
  const tplDir = path.join(templatesRoot, key);
  if (!fs.existsSync(tplDir)) return [];

  const candidates = [...SHARED_FILES];
  const vendorDir = path.join(tplDir, 'vendor');
  if (fs.existsSync(vendorDir)) {
    for (const [rel] of publicFiles(vendorDir)) candidates.push(`vendor/${rel}`);
  }

  const drifted = [];
  for (const rel of candidates) {
    const projectFile = path.join(dir, ...rel.split('/'));
    const templateFile = path.join(tplDir, ...rel.split('/'));
    const pStat = fs.lstatSync(projectFile, { throwIfNoEntry: false });
    const tStat = fs.lstatSync(templateFile, { throwIfNoEntry: false });
    if (!pStat?.isFile() || pStat.isSymbolicLink() || !tStat?.isFile()) continue;
    try {
      if (sha256File(projectFile) !== sha256File(templateFile)) drifted.push(rel);
    } catch {
      // 忽略单个文件读取异常
    }
  }
  return drifted;
}

// 仅向下扫描 1~2 层寻找包含 game.json 的游戏目录，跳过隐藏目录与 node_modules
export function scanGameDirectories(rootDir, { maxDepth = 2, maxResults = 50 } = {}) {
  const resolved = path.resolve(rootDir);
  const stat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw Error(`找不到目录：${resolved}`);

  const found = [];
  const skip = new Set(['node_modules', 'dist', 'build', 'coverage']);

  function walk(current, depth) {
    if (found.length >= maxResults) return;
    if (fs.lstatSync(path.join(current, 'game.json'), { throwIfNoEntry: false })?.isFile()) {
      found.push(current);
      return; // 游戏目录内部不再继续向下找嵌套模板
    }
    if (depth >= maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= maxResults) break;
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (entry.name.startsWith('.') || skip.has(entry.name)) continue;
      walk(path.join(current, entry.name), depth + 1);
    }
  }

  walk(resolved, 0);
  return found.sort();
}

export function inspectProjectDir(dir, { templateName } = {}) {
  const resolved = path.resolve(dir);
  const stat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.isSymbolicLink()) {
    return {
      exists: false,
      dir: resolved,
      name: path.basename(resolved),
      game: null,
      gameError: null,
      fileCount: 0,
      latestMtimeMs: null,
      hasPlaytest: false,
      hasCredits: false,
      gitRemoteRepo: null,
      gitHead: null,
      templateDrift: []
    };
  }

  let game = null;
  let gameError = null;
  const gameFile = path.join(resolved, 'game.json');
  if (fs.lstatSync(gameFile, { throwIfNoEntry: false })?.isFile()) {
    try {
      game = JSON.parse(fs.readFileSync(gameFile, 'utf8'));
    } catch {
      gameError = 'game.json 不是有效的 JSON';
    }
  }

  let fileCount = 0;
  let latestMtimeMs = null;
  let hasPlaytest = false;
  let hasCredits = false;
  try {
    const files = publicFiles(resolved);
    fileCount = files.size;
    hasPlaytest = files.has('tests/playtest.json');
    hasCredits = files.has('credits.json');
    for (const file of files.values()) {
      const mtimeMs = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
      if (!latestMtimeMs || mtimeMs > latestMtimeMs) latestMtimeMs = mtimeMs;
    }
  } catch {
    // 目录不可完全遍历时退化为空统计
  }

  const { remoteRepo, headCommit } = readStaticGitInfo(resolved);
  const templateDrift = checkTemplateDrift(resolved, templateName);

  return {
    exists: true,
    dir: resolved,
    name: path.basename(resolved),
    game,
    gameError,
    fileCount,
    latestMtimeMs,
    hasPlaytest,
    hasCredits,
    gitRemoteRepo: remoteRepo,
    gitHead: headCommit,
    templateDrift
  };
}
