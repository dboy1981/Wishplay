// 无头素材工具（音效、精灵图绘制、图块编号索引）与资源库搜索/Fork 准备测试，全程离线。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { makeSound, presetNames } from '../packages/assets/sound.js';
import { inspectSprite, makeSprite } from '../packages/assets/sprite.js';
import { entryPath } from '../packages/formats/index.js';
import { describeFork, describeSearch, loadLibrary, prepareFork, searchLibrary } from '../packages/registry/library.js';
import { change, readJson, tempDir } from './helpers.js';

test('sound_make：9 种预设都能离线产出可复现 16-bit WAV，防越界并自动登记 credits.json', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'credits.json'), '[]\n');

  for (const preset of presetNames) {
    const res = makeSound({ dir, file: `assets/sounds/${preset}.wav`, preset, seed: 42 });
    const wav = fs.readFileSync(res.file);
    assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF', preset);
    assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE', preset);
    assert.equal(wav.readUInt16LE(20), 1, preset); // PCM
    assert.equal(wav.readUInt16LE(34), 16, preset); // 16-bit
    assert.ok(res.durationMs > 10 && res.bytes > 44, preset);
    assert.equal(res.creditUpdated, true, preset);
  }

  // 相同预设和种子，两次生成的字节完全一致；不同种子则不同
  const a = makeSound({ dir, file: 'assets/sounds/a.wav', preset: 'jump', seed: 7 });
  const b = makeSound({ dir, file: 'assets/sounds/b.wav', preset: 'jump', seed: 7 });
  const c = makeSound({ dir, file: 'assets/sounds/c.wav', preset: 'jump', seed: 8 });
  assert.deepEqual(fs.readFileSync(a.file), fs.readFileSync(b.file));
  assert.notDeepEqual(fs.readFileSync(a.file), fs.readFileSync(c.file));

  // credits.json 重复写入同文件是幂等更新，不产生重复条目
  makeSound({ dir, file: 'assets/sounds/a.wav', preset: 'jump', seed: 9, credit: '第二次调音' });
  const credits = JSON.parse(fs.readFileSync(path.join(dir, 'credits.json'), 'utf8'));
  const aCredits = credits.filter(item => item.file === 'assets/sounds/a.wav');
  assert.equal(aCredits.length, 1);
  assert.match(aCredits[0].changes, /第二次调音/);

  // 越界路径、非法扩展名、未知预设、符号链接全部拒绝
  const link = path.join(dir, 'escape');
  fs.symlinkSync(tempDir(t), link);
  for (const bad of [
    { file: '../out.wav' },
    { file: '/tmp/out.wav' },
    { file: '.hidden.wav' },
    { file: 'escape/a.wav' },
    { file: 'assets/a.mp3' },
    { file: 'assets/a.wav', preset: 'nope' }
  ]) {
    assert.throws(() => makeSound({ dir, ...bad }));
  }
});

test('sprite_make 与 sprite_inspect：离线生成多帧 PNG 精灵表，并生成放大标号索引图', { timeout: 60_000 }, async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'credits.json'), '[]\n');

  // 2 帧 4x4，每格 2x2 放大成 8x8，横向拼成 16x8；包含全透明区域
  const made = makeSprite({
    dir,
    file: 'assets/hero.png',
    palette: { '.': 'transparent', R: '#e63946', W: '#fff' },
    frames: [
      ['.RR.', 'RWW.', '.RR.', '....'],
      ['....', '....', '....', '....']
    ],
    scale: 2
  });
  assert.deepEqual([made.width, made.height, made.frameWidth, made.frameHeight, made.frames], [16, 8, 8, 8, 2]);
  const png = fs.readFileSync(made.file);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 16);
  assert.equal(png.readUInt32BE(20), 8);
  assert.equal(made.creditUpdated, true);

  // 用 sprite_inspect 按 8x8 切格，第 0 格有画面，第 1 格全透明
  const out = path.join(tempDir(t), 'tiles-index.png');
  const inspected = await inspectSprite({ dir, file: 'assets/hero.png', tileWidth: 8, tileHeight: 8, start: 10, scale: 3, out });
  assert.deepEqual([inspected.cols, inspected.rows, inspected.total, inspected.nonEmpty], [2, 1, 2, [10]]);
  assert.equal(fs.readFileSync(out).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

  // 非法输入全部拒绝
  assert.throws(() => makeSprite({ dir, file: '../bad.png', palette: { X: '#fff' }, frames: ['X'] }));
  assert.throws(() => makeSprite({ dir, file: 'a.png', palette: {}, frames: ['Z'] }), /调色板里没有定义/);
  assert.throws(() => makeSprite({ dir, file: 'a.png', palette: { X: '#fff' }, frames: [['XX', 'X']] }), /宽度不对/);
  await assert.rejects(inspectSprite({ dir, file: '../hero.png' }), /路径必须是游戏目录里的相对路径/);
});

test('library_search 与 prepareFork：按关键词与设备检索，安全生成锁定提交的 Fork 命令，拦截已下架', async t => {
  const regDir = tempDir(t);
  const add = (id, edit) => {
    const entry = change(readJson('entry.json'), e => {
      e.id = id;
      e.repo.url = `https://github.com/${id}`;
      e.authored.title = { zh: '星空跳跃', en: 'Star Jump' };
      e.authored.summary = { zh: '太空像素跳跃游戏' };
      e.authored.tags = ['像素', '跳跃'];
      edit?.(e);
    });
    const file = path.join(regDir, entryPath(id));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(entry));
    return entry;
  };
  const star = add('alice/star-jump', e => {
    e.repo.repositoryId = 101;
    e.authored.devices = ['phone', 'computer'];
    e.web.sameAsRelease = true;
  });
  add('bob/desktop-only', e => {
    e.repo.repositoryId = 102;
    e.authored.title = { zh: '桌面战略; rm -rf /' };
    e.authored.devices = ['computer'];
    e.measured.input = ['keyboard'];
    delete e.web;
  });
  add('evil/banned', e => {
    e.repo.repositoryId = 999;
    e.status = 'blocked';
  });

  const { games, blockedIds } = await loadLibrary({ source: regDir });
  assert.equal(games.length, 2);
  assert.ok(blockedIds.has(999));

  const phoneHits = searchLibrary(games, { query: '像素', device: 'phone', onlineOnly: true });
  assert.deepEqual(phoneHits.items.map(i => i.id), ['alice/star-jump']);
  assert.match(describeSearch(phoneHits), /alice\/star-jump.*网页可玩/);

  // 恶意标题不会混进 Fork 命令里
  const targetDir = path.join(tempDir(t), 'remix');
  const forkPlan = prepareFork(games, { id: 'bob/desktop-only', dir: targetDir, blockedIds });
  assert.equal(forkPlan.commands.join('\n').includes('rm -rf'), false);
  assert.match(describeFork(forkPlan), new RegExp(`checkout ${star.release.commit}`));

  // 非空目录与下架仓库拒绝
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'keep.txt'), '1');
  assert.throws(() => prepareFork(games, { id: 'alice/star-jump', dir: targetDir, blockedIds }), /目录里已经有东西了/);
  assert.throws(() => prepareFork(games, { id: 'evil/banned', dir: path.join(tempDir(t), 'x'), blockedIds }), /没有找到/);
});
