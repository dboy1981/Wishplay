// 解压游戏包。压缩包来自陌生人：越界路径、加密和谎报大小由 yauzl 拦下，这里再拦符号链接、重名和过大的包。
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

const maxFiles = 10_000;
const maxBytes = 500_000_000;

const isLink = ({ externalFileAttributes }) => (externalFileAttributes >>> 16 & 0o170000) === 0o120000;

export async function unpack(file, dir) {
  const zip = await yauzl.openPromise(file, { strictFileNames: true });
  const names = new Set();
  let bytes = 0;
  // 检查都放在循环里，中途报错时 yauzl 会把文件关掉。不关的话，Windows 上删不掉临时目录
  for await (const entry of zip.eachEntry()) {
    if (zip.entryCount > maxFiles) throw Error(`压缩包里有 ${zip.entryCount} 个文件，最多 ${maxFiles} 个`);
    const name = entry.fileName;
    if (name.endsWith('/')) continue;
    if (isLink(entry)) throw Error(`压缩包里有符号链接 ${name}，请换成普通文件`);
    // Windows 和 macOS 不区分大小写，解压时会互相覆盖
    const plain = name.normalize('NFC').toLowerCase();
    if (names.has(plain)) throw Error(`压缩包里有重名的文件 ${name}`);
    names.add(plain);
    bytes += entry.uncompressedSize;
    if (bytes > maxBytes) throw Error(`压缩包解开后超过 ${maxBytes / 1e6} MB`);
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    await pipeline(await zip.openReadStreamPromise(entry), fs.createWriteStream(target, { flags: 'wx' }));
  }
}
