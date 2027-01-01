// 发布前检查。游戏目录当成陌生人的东西：只读取里面的文件，要运行的网页交给断网的浏览器，不在本机执行里面的代码。
import fs from 'node:fs';
import path from 'node:path';
import { gameProblems, placeholderAuthor, placeholderSummary } from '../formats/index.js';
import { allowsRemix, isOpenSource } from '../formats/licenses.js';
import { findCommands } from './commands.js';
import { reviewLibraries } from './libraries.js';
import { NotChecked, playGame } from './play.js';
import { findSecrets } from './secrets.js';

// 相对路径（用 / 分隔）对应本机路径。不跟随符号链接，它可能指到游戏目录外面
function listFiles(dir, skip, prefix = '', files = new Map()) {
  for (const item of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    if (skip(item.name)) continue;
    const name = prefix + item.name;
    if (item.isDirectory()) listFiles(dir, skip, `${name}/`, files);
    else if (item.isFile()) files.set(name.normalize('NFC'), path.join(dir, name));
  }
  return files;
}

// 会发布的文件：node_modules 和点开头的不算
export const publicFiles = dir => listFiles(dir, name => name.startsWith('.') || name === 'node_modules');

function whyMissing(files, name) {
  const twin = [...files.keys()].find(other => other.toLowerCase() === name.toLowerCase());
  if (twin) return `，只有大小写不同的 ${twin}，放到网上会打不开`;
  return /(^|\/)(node_modules\/|\.)/.test(name) ? '，node_modules 和点开头的文件不会发布，请换个位置' : '';
}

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
  if (!problems.length && Object.values(game.summary).includes(placeholderSummary)) problems.push('summary：还是空白起点里的那句话，请换成这个游戏自己的简介');
  if (!problems.length) context.game = game;
  return problems;
}

function entry({ dir, game, files }) {
  if (files.has(game.entry.normalize('NFC'))) return [];
  const link = fs.lstatSync(path.join(dir, game.entry), { throwIfNoEntry: false })?.isSymbolicLink();
  return [link ? `入口页面 ${game.entry} 是符号链接，请换成普通文件` : `找不到入口页面 ${game.entry}${whyMissing(files, game.entry)}`];
}

function license({ dir, game }) {
  const problems = [];
  const { code, assets } = game.license;
  if (!isOpenSource(code)) problems.push(`代码许可证 ${code} 不是 OSI 认可的开源许可证`);
  if (!allowsRemix(assets)) problems.push(`素材许可证 ${assets} 不允许别人修改后再发布，或不在 SPDX 清单里`);
  const file = fs.readdirSync(dir, { withFileTypes: true })
    .find(item => item.isFile() && /^((un)?licen[cs]e|copying)(\.(md|txt))?$/i.test(item.name));
  const text = file && fs.readFileSync(path.join(dir, file.name), 'utf8').trim();
  if (!text) problems.push('缺少许可证全文，请放一个 LICENSE 文件');
  const unsigned = [];
  if (game.publishers.includes(placeholderAuthor)) unsigned.push('game.json 的 publishers');
  if (text?.includes(placeholderAuthor)) unsigned.push(file.name);
  if (unsigned.length) problems.push(`还没有写作者：把 ${unsigned.join(' 和 ')} 里的 ${placeholderAuthor} 换成作者的 GitHub 用户名`);
  return problems;
}

const wrongPaths = ({ outside }) => outside.map(address => `用到了 ${address}，换一个目录就找不到，请改成游戏目录里的相对路径`);
const failures = (files, { errors, missing }) => [...errors.map(message => `报错：${message}`), ...missing.map(name => `找不到文件 ${name}${whyMissing(files, name)}`)];

// 下面五项共用一次试玩
const play = context => context.play ??= playGame(context.files, context.game.entry, context.options);

const portable = async context => wrongPaths(await play(context));

async function firstFrame(context) {
  const { picture, lateFrameMs } = await play(context);
  if (lateFrameMs) throw new NotChecked(`这台电脑没有显卡，等了 ${Math.round(lateFrameMs / 1_000)} 秒才出画面，看不出有显卡时能不能在 10 秒内出来`);
  return picture ? [] : ['10 秒内没有出画面，或者画面一直只有一种颜色'];
}

const runtime = async context => failures(context.files, await play(context));

async function network(context) {
  const { external } = await play(context);
  const declared = new Set(context.game.network?.map(address => new URL(address).host));
  return external.filter(host => !declared.has(host)).map(host => `访问了没有声明的 ${host}，请去掉，或写进 game.json 的 network`);
}

async function commands(context) {
  const { texts } = await play(context);
  const problems = findCommands(texts.filter(Boolean).flat());
  if (!problems.length && texts.includes(null)) throw new NotChecked('页面没有反应，没能读完上面的字');
  return problems;
}

const checks = [
  { id: 'manifest', title: '游戏名片格式正确', run: manifest },
  { id: 'entry', title: '入口页面存在', needs: 'manifest', run: entry },
  { id: 'license', title: '许可证允许别人修改和再发布', needs: 'manifest', run: license, remind: ({ files }) => reviewLibraries(files) },
  { id: 'portable', title: '换一个网址目录也能运行', needs: 'entry', run: portable },
  { id: 'first-frame', title: '10 秒内出画面', needs: 'entry', run: firstFrame },
  { id: 'runtime', title: '试玩时没有报错和缺失的文件', needs: 'entry', run: runtime },
  { id: 'network', title: '没有未声明的外部请求', needs: 'entry', run: network },
  { id: 'commands', title: '没有让人复制命令去运行', needs: 'entry', run: commands },
  { id: 'secrets', title: '没有夹带密钥', run: ({ files }) => findSecrets(files) }
];

// 报错和网址来自陌生代码，去掉控制字符，太长太多时只留前面的
export function tidy(problems, length = 300, most = 10) {
  const lines = problems.map(problem => problem.replace(/\p{C}+/gu, ' ').slice(0, length));
  return lines.length > most ? [...lines.slice(0, most), `另外还有 ${lines.length - most} 个`] : lines;
}

// 玩一遍出的问题，给自动试玩用
export const playProblems = (files, played) => tidy([...failures(files, played), ...wrongPaths(played)]);

// remind 是要作者留意、但不影响通不通过的，写在 notes 里，没有就不写
async function runCheck({ needs, run, remind }, context, results) {
  const blocker = results.find(({ id, status }) => id === needs && status !== 'passed');
  if (blocker) return { status: 'skipped', problems: [`先解决“${blocker.title}”这一项`] };
  try {
    const problems = tidy(await run(context));
    const notes = tidy(remind?.(context) ?? []);
    return { status: problems.length ? 'failed' : 'passed', problems, ...notes.length && { notes } };
  } catch (error) {
    if (!(error instanceof NotChecked)) throw error;
    return { status: 'skipped', problems: tidy([error.message]) };
  }
}

// 要作者留意的，不算没通过
export const listNotes = results => results.flatMap(({ notes = [] }) => notes);

function summarize(results) {
  const count = status => results.filter(r => r.status === status).length;
  if (count('failed')) return '没有通过，请先处理标出来的问题。';
  if (count('skipped')) return `有 ${count('skipped')} 项没有检查，还不能算通过。`;
  const notes = listNotes(results).length;
  return `${results.length} 项检查全部通过${notes ? `，另有 ${notes} 条提醒` : ''}。`;
}

async function runChecks(context, skip = []) {
  const results = [];
  for (const check of checks) {
    if (!skip.includes(check.id)) results.push({ id: check.id, title: check.title, ...await runCheck(check, context, results) });
  }
  return {
    dir: context.dir,
    title: context.game?.title ?? null,
    ok: results.every(({ status }) => status === 'passed'),
    complete: results.every(({ status }) => status !== 'skipped'),
    summary: summarize(results),
    results
  };
}

// 没通过的原因。没检查的项目多半是被没通过的挡住了，先只说没通过的
export function listProblems(results) {
  const failed = results.filter(({ status }) => status === 'failed');
  return (failed.length ? failed : results).flatMap(({ title, problems }) => problems.map(problem => `${title}：${problem}`));
}

// 检查本机的游戏目录，只看会发布的文件。cover 为 true 时多玩几秒，顺便带回发布时会用的封面，没截到就是 null
export async function checkGame(directory, { cover = false } = {}) {
  const dir = path.resolve(directory);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw Error(`找不到游戏目录：${dir}`);
  const context = { dir, files: publicFiles(dir), options: { cover } };
  const report = await runChecks(context);
  return cover ? { ...report, cover: (await context.play)?.cover ?? null } : report;
}

// 检查已经发布的包，里面的文件全部算进来。平台收录的游戏没有 game.json，入口页面写在 game 里，名片和许可证另外查。
// 除了检查结果，还带回游戏名片、实测结果和试玩时用到的文件（相对路径对应本机路径）。options 交给试玩程序
export async function checkPackage(dir, game, options) {
  const context = { dir, files: listFiles(dir, () => false), game, options };
  const report = await runChecks(context, game && ['manifest', 'license']);
  const { traits, used, errors, missing, external, cover } = await context.play ?? {};
  if (!traits) return { report, game: context.game };
  const { firstFrameMs, ...rest } = traits;
  const unpackedBytes = [...context.files.values()].reduce((sum, file) => sum + fs.statSync(file).size, 0);
  return {
    report,
    game: context.game,
    cover,
    used: new Map(used.map(name => [name, context.files.get(name)])),
    measured: { ...rest, unpackedBytes, firstFrameMs, externalRequests: external, errors: errors.length + missing.length }
  };
}

const marks = { passed: '✓', failed: '✗', skipped: '-' };

export const describeReport = ({ dir, summary, results }) => [
  `检查目录：${dir}`,
  ...results.flatMap(({ status, title, problems, notes = [] }) => [`${marks[status]} ${title}${status === 'skipped' ? '（没有检查）' : ''}`, ...problems.map(p => `    ${p}`), ...notes.map(note => `    提醒：${note}`)]),
  summary
].join('\n');
