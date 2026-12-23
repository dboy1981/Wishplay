// 发布前检查。只读取游戏目录里的文件，不执行里面的任何代码。
import fs from 'node:fs';
import path from 'node:path';
import { gameProblems } from '../formats/index.js';
import { allowsRemix, isOpenSource } from '../formats/licenses.js';

function manifest(context) {
  const file = path.join(context.dir, 'game.json');
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return ['目录里没有 game.json'];
  if (!info.isFile() || info.size > 100_000) return ['game.json 必须是普通文件，不能超过 100 KB'];
  let game;
  try {
    game = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return [`game.json 读不出来：${error.message}`];
  }
  const problems = gameProblems(game);
  if (!problems.length) context.game = game;
  return problems;
}

function entry({ dir, game }) {
  const file = path.join(dir, game.entry);
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return [`找不到入口页面 ${game.entry}`];
  // 符号链接可能指到游戏目录外面
  const inside = path.relative(fs.realpathSync(dir), fs.realpathSync(file));
  return inside.startsWith('..') || path.isAbsolute(inside) ? [`入口页面 ${game.entry} 实际在游戏目录外面`] : [];
}

function license({ dir, game }) {
  const problems = [];
  const { code, assets } = game.license;
  if (!isOpenSource(code)) problems.push(`代码许可证 ${code} 不是 OSI 认可的开源许可证`);
  if (!allowsRemix(assets)) problems.push(`素材许可证 ${assets} 不允许别人修改后再发布，或不在 SPDX 清单里`);
  const file = fs.readdirSync(dir, { withFileTypes: true })
    .find(item => item.isFile() && /^((un)?licen[cs]e|copying)(\.(md|txt))?$/i.test(item.name));
  if (!file || !fs.readFileSync(path.join(dir, file.name), 'utf8').trim()) problems.push('缺少许可证全文，请放一个 LICENSE 文件');
  return problems;
}

// 没有 run 的项目还没有实现。照样列进结果，避免把“没检查”当成“通过”。
const checks = [
  { id: 'manifest', title: '游戏名片格式正确', run: manifest },
  { id: 'entry', title: '入口页面存在', run: entry },
  { id: 'license', title: '许可证允许别人修改和再发布', run: license },
  { id: 'portable', title: '换一个网址目录也能运行' },
  { id: 'first-frame', title: '10 秒内出画面' },
  { id: 'runtime', title: '试玩时没有报错和缺失的文件' },
  { id: 'network', title: '没有未声明的外部请求' },
  { id: 'secrets', title: '没有夹带密钥' }
];

export function checkGame(directory) {
  const dir = path.resolve(directory);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw Error(`找不到游戏目录：${dir}`);
  const context = { dir };
  const results = checks.map(({ id, title, run }) => {
    if (!run) return { id, title, status: 'todo', problems: [] };
    if (id !== 'manifest' && !context.game) return { id, title, status: 'skipped', problems: [] };
    const problems = run(context);
    return { id, title, status: problems.length ? 'failed' : 'passed', problems };
  });
  return {
    dir,
    title: context.game?.title ?? null,
    ok: results.every(({ status }) => status === 'passed' || status === 'todo'),
    complete: results.every(({ status }) => status === 'passed' || status === 'failed'),
    results
  };
}

const marks = { passed: '✓', failed: '✗', skipped: '-', todo: '·' };
const notes = { skipped: '（先修好 game.json 才能检查）', todo: '（还没有实现）' };

export function describeReport({ dir, ok, complete, results }) {
  const count = status => results.filter(r => r.status === status).length;
  return [
    `检查目录：${dir}`,
    ...results.flatMap(({ status, title, problems }) => [`${marks[status]} ${title}${notes[status] ?? ''}`, ...problems.map(p => `    ${p}`)]),
    ok ? `已实现的 ${count('passed')} 项检查全部通过。` : '没有通过，请先处理上面标 ✗ 的项目。',
    ...(ok && !complete ? [`还有 ${count('todo')} 项没有实现，目前不能只凭这个结果发布。`] : [])
  ].join('\n');
}
