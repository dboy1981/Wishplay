import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const fixtures = path.join(root, 'test', 'fixtures');
export const goodGame = path.join(fixtures, 'game-ok');
export const readJson = name => JSON.parse(fs.readFileSync(path.join(fixtures, name), 'utf8'));

// 改一份副本，不动原样本
export function change(value, edit) {
  const copy = structuredClone(value);
  edit(copy);
  return copy;
}

export function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wishplay-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// 复制一份好样本，按需要改 game.json
export function copyGame(t, edit) {
  const dir = path.join(tempDir(t), 'game');
  fs.cpSync(goodGame, dir, { recursive: true });
  if (edit) fs.writeFileSync(path.join(dir, 'game.json'), JSON.stringify(change(readJson('game-ok/game.json'), edit)));
  return dir;
}
