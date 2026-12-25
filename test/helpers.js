import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const fixtures = path.join(root, 'test', 'fixtures');
export const goodGame = path.join(fixtures, 'game-ok');
export const readJson = name => JSON.parse(fs.readFileSync(path.join(fixtures, name), 'utf8'));

// fetch 会改写 Host 和路径，要试坏地址就直接发原始请求，返回状态码
export const raw = (url, options) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(url);
  http.get({ hostname, port, ...options }, response => {
    response.resume();
    response.on('end', () => resolve(response.statusCode));
  }).on('error', reject);
});

// 在另一个进程里运行，不挡住这边的假 GitHub 回答
export async function runNode(args, env) {
  const child = spawn(process.execPath, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const [stdout, stderr, [status]] = await Promise.all([...[child.stdout, child.stderr].map(async stream => Buffer.concat(await Array.fromAsync(stream)).toString()), once(child, 'close')]);
  return { status, stdout, stderr };
}

// 改一份副本，不动原样本
export function change(value, edit) {
  const copy = structuredClone(value);
  edit(copy);
  return copy;
}

export function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wishplay-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

// MCP 关掉以后，Windows 上后台进程还可能占着目录。等到它真的退了，再删临时目录
export async function waitGone(pid) {
  if (pid == null) return;
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    if (i === 0 || i === 20) try {
      process.kill(pid);
    } catch {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

// 复制一份好样本，按需要改 game.json
export function copyGame(t, edit) {
  const dir = path.join(tempDir(t), 'game');
  fs.cpSync(goodGame, dir, { recursive: true });
  if (edit) fs.writeFileSync(path.join(dir, 'game.json'), JSON.stringify(change(readJson('game-ok/game.json'), edit)));
  return dir;
}
