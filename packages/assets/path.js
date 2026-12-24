// 素材工具共用的路径安全校验和 credits.json 登记辅助。
import fs from 'node:fs';
import path from 'node:path';

// 校验并解析游戏目录里的相对路径，禁止绝对路径、.. 越界和经过符号链接跳出游戏目录。
export function resolveInside(gameDir, relPath, { mustExist = false } = {}) {
  const root = path.resolve(gameDir);
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw Error(`找不到游戏目录：${root}`);
  if (typeof relPath !== 'string' || !relPath.trim()) throw Error('请填写游戏目录里的相对路径');
  if (path.isAbsolute(relPath) || relPath.includes('\\') || relPath.startsWith('.')) {
    throw Error(`路径必须是游戏目录里的相对路径，不能用绝对路径或点开头：${relPath}`);
  }
  const normalized = path.posix.normalize(relPath);
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw Error(`路径不能跑到游戏目录外面：${relPath}`);
  }
  const realRoot = fs.realpathSync(root);
  const full = path.resolve(realRoot, normalized);
  if (full !== realRoot && !full.startsWith(`${realRoot}${path.sep}`)) {
    throw Error(`路径不能跑到游戏目录外面：${relPath}`);
  }

  // 逐级检查已有路径，防止通过符号链接写到游戏目录外面
  let current = realRoot;
  for (const segment of normalized.split('/')) {
    current = path.join(current, segment);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) break;
    if (stat.isSymbolicLink()) throw Error(`不允许通过符号链接读写：${relPath}`);
  }
  if (mustExist && !fs.statSync(full, { throwIfNoEntry: false })?.isFile()) {
    throw Error(`找不到文件：${relPath}`);
  }
  return { root: realRoot, rel: normalized, full };
}

// 新做的素材署游戏作者的名，也就是 game.json 里的第一个 publishers。没写作者才署 Wishplay
export function assetAuthor(gameDir) {
  try {
    const [first] = JSON.parse(fs.readFileSync(path.join(path.resolve(gameDir), 'game.json'), 'utf8')).publishers;
    if (typeof first === 'string' && first.trim()) return first.trim();
  } catch {}
  return 'Wishplay';
}

// 如果游戏目录里有 credits.json 数组，按模板相同的 files 数组格式登记或更新素材来源，不留下重复条目
export function upsertCredit(gameDir, relFile, entry) {
  const creditsFile = path.join(path.resolve(gameDir), 'credits.json');
  if (!fs.statSync(creditsFile, { throwIfNoEntry: false })?.isFile()) return false;
  let list;
  try {
    list = JSON.parse(fs.readFileSync(creditsFile, 'utf8'));
  } catch {
    return false;
  }
  if (!Array.isArray(list)) return false;
  const record = { files: [relFile], ...entry };
  let replaced = false;
  const next = [];
  for (const item of list) {
    if (item && Array.isArray(item.files) && item.files.includes(relFile)) {
      const rest = item.files.filter(f => f !== relFile);
      if (rest.length) {
        next.push({ ...item, files: rest });
      } else if (!replaced) {
        next.push(record);
        replaced = true;
      }
    } else if (item?.file === relFile) {
      if (!replaced) {
        next.push(record);
        replaced = true;
      }
    } else {
      next.push(item);
    }
  }
  if (!replaced) next.push(record);
  fs.writeFileSync(creditsFile, `${JSON.stringify(next, null, 2)}\n`);
  return true;
}
