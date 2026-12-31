// 无头素材工具（音效、精灵图绘制、图块编号索引）与资源库搜索/Fork 准备测试，全程离线。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { describeModelInspect, describeModelOptimize, inspectModel, optimizeModel } from '../packages/assets/model.js';
import { makeSound, presetNames } from '../packages/assets/sound.js';
import { cleanSprite, describeSpriteClean, describeSpriteInspect, inspectSprite, makeSprite } from '../packages/assets/sprite.js';
import { entryPath } from '../packages/formats/index.js';
import { describeFork, describeSearch, loadLibrary, prepareFork, searchLibrary } from '../packages/registry/library.js';
import { change, readJson, root, runNode, tempDir } from './helpers.js';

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

  // credits.json 使用与模板一致的 files 数组格式；重复写入或覆盖模板多文件条目时无重复且保留同组其他文件
  fs.writeFileSync(path.join(dir, 'credits.json'), JSON.stringify([
    { files: ['assets/sounds/a.wav', 'assets/sounds/keep.wav'], name: '旧组', license: 'CC0-1.0' },
    { files: ['assets/sounds/solo.wav'], name: '旧单条', license: 'CC0-1.0' }
  ], null, 2));
  makeSound({ dir, file: 'assets/sounds/a.wav', preset: 'jump', seed: 9, credit: '第二次调音' });
  makeSound({ dir, file: 'assets/sounds/solo.wav', preset: 'hit', seed: 3, credit: '替换单条' });
  const credits = JSON.parse(fs.readFileSync(path.join(dir, 'credits.json'), 'utf8'));
  const aCredits = credits.filter(item => item.files?.includes('assets/sounds/a.wav'));
  const keepCredits = credits.filter(item => item.files?.includes('assets/sounds/keep.wav'));
  const soloCredits = credits.filter(item => item.files?.includes('assets/sounds/solo.wav'));
  assert.equal(aCredits.length, 1);
  assert.equal(keepCredits.length, 1);
  assert.deepEqual(keepCredits[0].files, ['assets/sounds/keep.wav']);
  assert.equal(soloCredits.length, 1);
  assert.match(aCredits[0].changes, /第二次调音/);
  assert.match(soloCredits[0].changes, /替换单条/);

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

test('新做的素材署游戏作者的名，没写作者才署 Wishplay', t => {
  const dir = tempDir(t);
  const make = () => {
    fs.writeFileSync(path.join(dir, 'credits.json'), '[]\n');
    makeSound({ dir, file: 'assets/a.wav', preset: 'jump', seed: 1 });
    makeSprite({ dir, file: 'assets/a.png', palette: { R: '#e63946' }, frames: ['R'] });
    return JSON.parse(fs.readFileSync(path.join(dir, 'credits.json'), 'utf8')).map(item => item.author);
  };
  assert.deepEqual(make(), ['Wishplay', 'Wishplay']); // 没有 game.json
  fs.writeFileSync(path.join(dir, 'game.json'), JSON.stringify({ publishers: [] }));
  assert.deepEqual(make(), ['Wishplay', 'Wishplay']);
  fs.writeFileSync(path.join(dir, 'game.json'), JSON.stringify({ publishers: ['someone', 'other'] }));
  assert.deepEqual(make(), ['someone', 'someone']);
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

  // 命令行 sprite make --spec 也能离线绘制并自动登记 credits.json
  const specFile = path.join(tempDir(t), 'dot.json');
  fs.writeFileSync(specFile, JSON.stringify({ palette: { '.': 'transparent', G: '#2a9d8f' }, frames: [['.G', 'G.']], scale: 2 }));
  const cliMade = await runNode(['bin/wishplay.js', 'sprite', 'make', dir, 'assets/dot.png', '--spec', specFile]);
  assert.equal(cliMade.status, 0, cliMade.stderr);
  assert.match(cliMade.stdout, /已绘制 assets\/dot\.png（4×4，1 帧/);
  assert.ok(fs.existsSync(path.join(dir, 'assets/dot.png')));

  // 非法输入全部拒绝
  assert.throws(() => makeSprite({ dir, file: '../bad.png', palette: { X: '#fff' }, frames: ['X'] }));
  assert.throws(() => makeSprite({ dir, file: 'a.png', palette: {}, frames: ['Z'] }), /调色板里没有定义/);
  assert.throws(() => makeSprite({ dir, file: 'a.png', palette: { X: '#fff' }, frames: [['XX', 'X']] }), /宽度不对/);
  await assert.rejects(inspectSprite({ dir, file: '../hero.png' }), /路径必须是游戏目录里的相对路径/);
});

test('sprite_inspect 动作帧检查：对齐组无提示、错开 2 像素准确指明、跳跃有提示但不算失败、原图逐字节不变', { timeout: 60_000 }, async t => {
  const dir = tempDir(t);
  // 8 帧 8x8 精灵表：
  // 0,1,2：脚底对齐（bottom=8，高度=4，居中，无半透明）
  // 3：故意上浮 2 像素（bottom=6，高度=4）
  // 4：跳跃高点（bottom=4，高度=4）
  // 5：含半透明像素（2 个半透明像素，bottom=8，高度=4）
  // 6：空白帧
  const frameAt = (top, ch = 'A') => Array.from({ length: 8 }, (_, y) => (y >= top && y < top + 4 ? `..${ch}${ch}${ch}${ch}..` : '........'));
  const semiFrame = Array.from({ length: 8 }, (_, y) => (y === 4 ? '..SAAA..' : y === 5 ? '..AAAS..' : y >= 4 ? '..AAAA..' : '........'));
  const blankFrame = Array(8).fill('........');

  const made = makeSprite({
    dir,
    file: 'assets/char.png',
    palette: { '.': 'transparent', A: '#3366ff', S: '#3366ff80' },
    frames: [frameAt(4), frameAt(4), frameAt(4), frameAt(2), frameAt(0), semiFrame, blankFrame],
    scale: 1
  });
  const beforeBytes = fs.readFileSync(made.file);

  const out = path.join(tempDir(t), 'char-index.png');
  const res = await inspectSprite({
    dir,
    file: 'assets/char.png',
    tileWidth: 8,
    tileHeight: 8,
    scale: 3,
    out,
    animations: [
      { name: 'walk_ok', frames: [0, 1, 2] },
      { name: 'walk_bad', frames: [0, 1, 3, 2] },
      { name: 'jump', frames: [0, 3, 4, 0] },
      { name: 'fx_and_blank', frames: [0, 5, 6] }
    ]
  });

  // 原图逐字节完全一致
  assert.deepEqual(fs.readFileSync(made.file), beforeBytes);
  // 生成了连续帧预览图，且窄双帧预览图也会为标题留足画布宽度不裁字
  assert.ok(res.previewFile && fs.existsSync(res.previewFile));
  const previewBuf = fs.readFileSync(res.previewFile);
  assert.equal(previewBuf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const narrow = await inspectSprite({
    dir,
    file: 'assets/char.png',
    tileWidth: 8,
    tileHeight: 8,
    scale: 2,
    out: path.join(tempDir(t), 'narrow.png'),
    animations: [{ name: 'long_action_name', frames: [0, 1] }]
  });
  const narrowW = fs.readFileSync(narrow.previewFile).readUInt32BE(16);
  assert.ok(narrowW > 120, `窄预览图宽度应容纳标题文字，实际 ${narrowW}`);

  const byName = Object.fromEntries(res.animations.map(a => [a.name, a]));
  // 1) 脚底对齐组：没有任何提示
  assert.deepEqual(byName.walk_ok.hints, []);
  // 2) 错开 2 像素组：准确指出第 3 帧（#3）脚底偏高 2 像素
  assert.equal(byName.walk_bad.hints.length, 1);
  assert.match(byName.walk_bad.hints[0], /第 3 帧（#3）脚底偏高 2 像素/);
  // 3) 跳跃动作：有脚底变化提示，但正常返回不算失败
  assert.ok(byName.jump.hints.some(h => /第 2 帧（#3）脚底偏高 2 像素/.test(h)));
  assert.ok(byName.jump.hints.some(h => /第 3 帧（#4）脚底偏高 4 像素/.test(h)));
  // 4) 半透明像素与空白帧分别标明
  assert.ok(byName.fx_and_blank.hints.some(h => /第 2 帧（#5）有 2 个半透明像素/.test(h)));
  assert.ok(byName.fx_and_blank.hints.some(h => /第 3 帧（#6）是空白帧/.test(h)));

  const summary = describeSpriteInspect(res);
  assert.match(summary, /动作连续帧预览在 .*仅作提示不算失败/);
  assert.match(summary, /动作 walk_ok[\s\S]*没有发现对齐或半透明异常/);
  assert.match(summary, /以上仅为像素边界数值测量/);
  assert.deepEqual(res.spills, []);

  // 跨格边界溢出检测：相邻两格交界处都有不透明像素紧贴时，精确报出接触像素数
  makeSprite({
    dir,
    file: 'assets/spill.png',
    palette: { '.': 'transparent', R: '#e63946' },
    frames: [
      ['....', '..RR', '..RR', '....'],
      ['....', 'RR..', 'RR..', '....']
    ],
    scale: 1
  });
  const spillRes = await inspectSprite({ dir, file: 'assets/spill.png', tileWidth: 4, tileHeight: 4, out: path.join(tempDir(t), 'spill.png') });
  assert.deepEqual(spillRes.spills, [{ between: [0, 1], edge: 'right-left', pixels: 2 }]);
  assert.match(describeSpriteInspect(spillRes), /跨格边界接触提示：#0↔#1（左右相邻边接触 2 像素）/);

  // 帧编号越界时报错
  await assert.rejects(
    inspectSprite({ dir, file: 'assets/char.png', tileWidth: 8, animations: [{ name: 'bad', frames: [99] }] }),
    /动作 bad 里的帧 99 超出范围/
  );
});

test('sprite_clean：离线纯色抠图去溢色、封闭镂空清理、1× 像素格还原、网格/连通域切帧与脚底统一打包', { timeout: 90_000 }, async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'credits.json'), '[]\n');

  // 1. 绿幕底 + 人物内部封闭绿洞 + 边缘绿色溢色 + 右下角远离主体的 1px 孤立噪点
  const greenRaw = makeSprite({
    dir,
    file: 'assets/raw-green.png',
    palette: {
      G: '#00ff00',
      E: '#4ca64c',
      R: '#d9483b',
      B: '#222831'
    },
    frames: [[
      'GGGGGGGGGGGGGG',
      'GGBBBBBBBBGGGG',
      'GGBRRRRRREGGGG',
      'GGBRGGRRREGGGG',
      'GGBRGGRRREGGGG',
      'GGBRRRRRREGGGG',
      'GGBBBBBBBBGGGG',
      'GGGGGGGGGGGGGG',
      'GGGGGGGGGGGGGG',
      'GGGGGGGGGGGGGG',
      'GGGGGGGGGGGGRG',
      'GGGGGGGGGGGGGG'
    ]],
    scale: 1
  });
  const rawBytes = fs.readFileSync(greenRaw.file);

  const cleaned = await cleanSprite({
    dir,
    file: 'assets/raw-green.png',
    out: 'assets/hero-clean.png',
    keyColor: 'auto',
    hardAlpha: true,
    padding: 1
  });
  // 原图逐字节不变
  assert.deepEqual(fs.readFileSync(greenRaw.file), rawBytes);
  assert.equal(cleaned.keyed.applied, true);
  assert.equal(cleaned.keyed.keyColor, '#00ff00');
  assert.ok(cleaned.keyed.removedPixels > 50);
  assert.equal(cleaned.keyed.holePixels, 4, '应清透人物内部 2×2 封闭绿洞');
  assert.ok(cleaned.keyed.despilledPixels >= 4, '应修复边缘绿色溢色');
  assert.equal(cleaned.keyed.speckPixels, 1, '应清除远离主体的 1px 孤立噪点');
  assert.equal(cleaned.width, 10, '8px 主体 + 左右各 1px 留白');
  assert.equal(cleaned.height, 8, '6px 主体 + 上下各 1px 留白');
  assert.equal(cleaned.creditUpdated, true);
  const credits = JSON.parse(fs.readFileSync(path.join(dir, 'credits.json'), 'utf8'));
  assert.ok(credits.some(c => c.files?.includes('assets/hero-clean.png')));
  assert.match(describeSpriteClean(cleaned), /已抠除背景 #00ff00.*封闭镂空 4 像素/);

  // 2. 4× 放大伪像素画自动识别周期并还原为真实 1×，同时按 3 列网格切帧并统一脚底对齐
  const frameLow = [
    'GGGGGGGG',
    'GGGGGGGG',
    'GGBBBBGG',
    'GBRRRRBG',
    'GBRRRRBG',
    'GGBBBBGG',
    'GGGGGGGG',
    'GGGGGGGG'
  ];
  const frameHigh = [
    'GGBBBBGG',
    'GBRRRRBG',
    'GBRRRRBG',
    'GGBBBBGG',
    'GGGGGGGG',
    'GGGGGGGG',
    'GGGGGGGG',
    'GGGGGGGG'
  ];
  const frameTall = [
    'GGGGGGGG',
    'GGBBBBGG',
    'GBRRRRBG',
    'GBRRRRBG',
    'GBRRRRBG',
    'GGBBBBGG',
    'GGGGGGGG',
    'GGGGGGGG'
  ];
  makeSprite({
    dir,
    file: 'assets/pixel-upscaled.png',
    palette: { G: '#ff00ff', B: '#1d1e2c', R: '#f4a261' },
    frames: [frameLow, frameHigh, frameTall],
    scale: 4
  });
  const snapped = await cleanSprite({
    dir,
    file: 'assets/pixel-upscaled.png',
    out: 'assets/pixel-1x.png',
    pixelGrid: true,
    cols: 3,
    rows: 1,
    align: 'bottom-center',
    padding: 1
  });
  assert.equal(snapped.pixelGrid.applied, true);
  assert.equal(snapped.pixelGrid.periodX, 4);
  assert.equal(snapped.pixelGrid.periodY, 4);
  assert.equal(snapped.frames.length, 3);
  assert.equal(snapped.frameWidth, 8, '最大主体宽 6 + 左右 1px 留白');
  assert.equal(snapped.frameHeight, 7, '最大主体高 5 + 上下 1px 留白');

  // 立即用 sprite_inspect 复检打包成品：所有帧脚底对齐且无跨格溢出
  const verified = await inspectSprite({
    dir,
    file: 'assets/pixel-1x.png',
    tileWidth: snapped.frameWidth,
    tileHeight: snapped.frameHeight,
    out: path.join(tempDir(t), 'verified.png'),
    animations: [{ name: 'walk', frames: [0, 1, 2] }]
  });
  assert.deepEqual(verified.spills, []);
  const bottoms = verified.animations[0].frames.map(f => f.bottom);
  assert.deepEqual(bottoms, [6, 6, 6], '三帧脚底应完全落在同一基线');

  // 3. 连通域自动切帧（非等距排布）+ CLI sprite clean 验收
  makeSprite({
    dir,
    file: 'assets/scattered.png',
    palette: { '.': 'transparent', A: '#2a9d8f', B: '#e9c46a' },
    frames: [[
      '....................',
      '.AA......BBB........',
      '.AA......BBB...AA...',
      '.........BBB...AA...',
      '....................'
    ]],
    scale: 1
  });
  const cliClean = await runNode([
    'bin/wishplay.js', 'sprite', 'clean', dir, 'assets/scattered.png',
    '--out', 'assets/scattered-sheet.png',
    '--slice', 'components',
    '--align', 'bottom-center',
    '--padding', '1',
    '--json'
  ]);
  assert.equal(cliClean.status, 0, cliClean.stderr);
  const cliRes = JSON.parse(cliClean.stdout);
  assert.equal(cliRes.frames.length, 3);
  assert.equal(cliRes.keyed.applied, false);
  assert.equal(cliRes.keyed.reason, 'already-transparent');
  assert.equal(cliRes.frameWidth, 5);
  assert.equal(cliRes.frameHeight, 5);
  assert.deepEqual(cliRes.frames.map(f => f.bottom), [4, 4, 4]);

  // 4. 越界路径与非法参数全部拒绝
  await assert.rejects(cleanSprite({ dir, file: '../bad.png' }), /路径必须是游戏目录里的相对路径/);
  await assert.rejects(cleanSprite({ dir, file: 'assets/scattered.png', out: '../escape.png' }), /路径必须是游戏目录里的相对路径/);
  await assert.rejects(cleanSprite({ dir, file: 'assets/scattered.png', out: 'assets/a.jpg' }), /必须以 \.png 结尾/);
  await assert.rejects(cleanSprite({ dir, file: 'assets/scattered.png', keyColor: 'rainbow' }), /不支持的 keyColor/);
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

test('model_inspect 与 model_optimize：离线体检多角度拼图、透明卡面定妆照、门禁报警、Meshopt 压缩与多档 LOD', { timeout: 120_000 }, async t => {
  const dir = tempDir(t);
  fs.cpSync(path.join(root, 'templates/3d'), dir, { recursive: true });

  // 1. 体检原模型并导出透明背景 2D 卡面定妆照
  const sheetOut = path.join(tempDir(t), 'hero-sheet.png');
  const inspected = await inspectModel({
    dir,
    file: 'assets/models/character.glb',
    out: sheetOut,
    size: 192,
    angles: ['front', 'iso', 'closeup'],
    expectedAnimations: ['idle', 'walk', 'jump'],
    expectedNodes: ['torso', 'arm-left', 'arm-right'],
    card: { file: 'assets/cards/hero.png', width: 256, height: 320, focus: 'upper' }
  });
  assert.equal(inspected.ok, true, describeModelInspect(inspected));
  assert.equal(inspected.triangles, 550);
  assert.equal(inspected.render.renderedCalls, 6);
  assert.equal(inspected.render.renderedTriangles, 550);
  assert.ok(fs.existsSync(sheetOut) && fs.readFileSync(sheetOut).subarray(0, 8).toString('hex') === '89504e470d0a1a0a');
  assert.ok(inspected.card && fs.existsSync(inspected.card.file) && inspected.card.creditUpdated);
  assert.equal(fs.readFileSync(inspected.card.file).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.match(describeModelInspect(inspected), /2D 卡面定妆照：assets\/cards\/hero\.png/);

  // 2. 缺失预期关键节点/动作与面数超标应触发 ok=false
  const gated = await inspectModel({
    dir,
    file: 'assets/models/character.glb',
    render: false,
    expectedAnimations: ['idle', 'attack'],
    expectedNodes: ['Eye_L', 'Eye_R'],
    maxTriangles: 200
  });
  assert.equal(gated.ok, false);
  const issueText = gated.issues.join('\n');
  assert.match(issueText, /缺少预期动作：attack/);
  assert.match(issueText, /缺少关键节点：Eye_L/);
  assert.match(issueText, /缺少关键节点：Eye_R/);
  assert.match(issueText, /三角面数超标/);

  // 3. 越界路径拒绝
  await assert.rejects(inspectModel({ dir, file: '../escape.glb', render: false }), /路径必须是游戏目录里的相对路径/);
  await assert.rejects(optimizeModel({ dir, file: 'assets/models/character.glb', out: '../escape.glb' }), /路径必须是游戏目录里的相对路径/);

  // 4. 优化压缩 + 生成 2 档 LOD，并用 inspectModel 校验压缩后模型能正常解码与计算归一化包围盒
  const opt = await optimizeModel({
    dir,
    file: 'assets/models/character.glb',
    out: 'assets/models/character.opt.glb',
    compress: true,
    lods: [0.5, 0.25]
  });
  assert.ok(opt.output.bytes < opt.source.bytes, `expected compressed smaller: ${opt.output.bytes} vs ${opt.source.bytes}`);
  assert.equal(opt.output.meshopt, true);
  assert.equal(opt.output.creditUpdated, true);
  assert.equal(opt.lods.length, 2);
  assert.ok(opt.lods[0].triangles < opt.source.triangles && opt.lods[1].triangles <= opt.lods[0].triangles);
  assert.match(describeModelOptimize(opt), /EXT_meshopt_compression/);

  const rechecked = await inspectModel({
    dir,
    file: 'assets/models/character.opt.glb',
    angles: ['front', 'iso'],
    animations: ['idle'],
    size: 160
  });
  assert.equal(rechecked.ok, true, describeModelInspect(rechecked));
  assert.ok(rechecked.extensionsUsed.includes('EXT_meshopt_compression'));
  assert.ok(Math.abs(rechecked.bounds.originOffsetY) < 0.05, JSON.stringify(rechecked.bounds));
  assert.ok(rechecked.bounds.size[1] > 0.5 && rechecked.bounds.size[1] < 2.0, JSON.stringify(rechecked.bounds));
  fs.rmSync(path.dirname(rechecked.render.sheet), { recursive: true, force: true });

  // 5. 静态多网格模型合并（验证 8 个独立静态网格可被合并成 1 个绘制图元并压缩）
  const { Document, NodeIO } = await import('@gltf-transform/core');
  const doc = new Document();
  const buf = doc.createBuffer();
  const scene = doc.createScene();
  const mat = doc.createMaterial('shared');
  for (let i = 0; i < 8; i += 1) {
    const pos = doc.createAccessor().setType('VEC3').setBuffer(buf).setArray(new Float32Array([
      i, 0, 0, i + 0.5, 0, 0, i + 0.25, 0.8, 0,
      i, 0, 0.4, i + 0.5, 0, 0.4, i + 0.25, 0.8, 0.4
    ]));
    const prim = doc.createPrimitive().setAttribute('POSITION', pos).setMaterial(mat);
    const mesh = doc.createMesh(`part_${i}`).addPrimitive(prim);
    scene.addChild(doc.createNode(`node_${i}`).setMesh(mesh));
  }
  fs.writeFileSync(path.join(dir, 'assets/models/parts.glb'), await new NodeIO().writeBinary(doc));
  const staticOpt = await optimizeModel({
    dir,
    file: 'assets/models/parts.glb',
    out: 'assets/models/parts.opt.glb',
    merge: true,
    compress: true
  });
  assert.equal(staticOpt.source.primitives, 8);
  assert.equal(staticOpt.output.primitives, 1);
  assert.equal(staticOpt.output.triangles, staticOpt.source.triangles);
});
