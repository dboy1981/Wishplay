// 登记库收到 PR 以后做两件事：先重新生成条目来核对，再由另一个有合并权限的流程决定能不能自动合并。
// 后者只相信“核对通过了”这一件事，改动范围、格式和提交人都自己重新查，不下载游戏，也不运行 PR 里的代码。
import { describeReport } from '../checks/index.js';
import { entryProblems } from '../formats/index.js';
import { buildEntry, findCommit, formatEntry } from './entry.js';
import { encodePath } from './github.js';

const checkWorkflow = '.github/workflows/check.yml';

// 符号链接和目录不算文件，返回 null
async function readFile(github, repo, name, ref) {
  const file = await github.get(`/repos/${repo}/contents/${encodePath(name)}?ref=${ref}`);
  return file?.type === 'file' ? { sha: file.sha, text: Buffer.from(file.content, 'base64').toString() } : null;
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// 按提交号比较，不看 PR 当时的状态，免得检查和合并之间内容被换掉
async function readChanges(github, registry, base, head) {
  const compared = await github.get(`/repos/${registry}/compare/refs/heads/${encodePath(base)}...${head}`);
  if (!compared) throw Error('读不到这次提交的改动，请重新运行');
  return compared;
}

// 能登记的人写在锁定版本的 game.json 里。只有能改这个仓库的人，才改得了它
async function mayPublish(github, { id, release }, login) {
  const game = parse((await readFile(github, id, 'game.json', release.commit))?.text);
  return Array.isArray(game?.publishers) && game.publishers.some(name => String(name).toLowerCase() === login.toLowerCase());
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function differences(claimed, actual, at) {
  if (isObject(claimed) && isObject(actual)) {
    return [...new Set([...Object.keys(claimed), ...Object.keys(actual)])]
      .flatMap(key => differences(claimed[key], actual[key], at ? `${at}.${key}` : key));
  }
  const [mine, theirs] = [claimed, actual].map(value => JSON.stringify(value) ?? '没有这一项');
  return mine === theirs ? [] : [`${at}：写的是 ${mine}，查到的是 ${theirs}`];
}

async function checkEntry(github, { filename, text }, login, log) {
  const claimed = parse(text);
  const problems = claimed ? entryProblems(claimed, filename) : ['不是正确的 JSON'];
  if (problems.length) return problems;
  if (claimed.status !== 'listed' && claimed.status !== 'indexed') {
    log(`状态写的是 ${claimed.status}，由维护者决定。`);
    return [];
  }

  const { entry, report, problems: found } = await buildEntry(claimed, github);
  log(describeReport(report));
  if (!entry) return found;
  // 这两项每次都不一样，只看合不合理
  const { checkedAt, firstFrameMs } = claimed.measured;
  const days = (Date.now() - Date.parse(checkedAt)) / 86_400_000;
  if (!(days >= 0 && days <= 31)) problems.push('measured.checkedAt：要在最近 30 天以内');
  Object.assign(entry.measured, { checkedAt, firstFrameMs });

  problems.push(...differences(claimed, entry, ''));
  if (!problems.length && formatEntry(entry) !== text) problems.push('内容没错，但排版和字段顺序要和生成的一样');
  if (problems.length) log(`按这次查到的，应该是：\n${formatEntry(entry)}`);
  if (claimed.status === 'listed' && !await mayPublish(github, entry, login)) {
    problems.push(`提交人 ${login} 不在这个版本的 game.json 的 publishers 里，不能登记`);
  }
  return problems;
}

// 核对 PR 里的每个条目，全部通过才返回 true
export async function checkPull({ pull_request: pull, repository }, github, log) {
  const registry = repository.full_name;
  const { files } = await readChanges(github, registry, pull.base.ref, pull.head.sha);
  if (files.length >= 300) {
    log('改动的文件太多，GitHub 只给出前 300 个，核对不全。请拆成几个 PR。');
    return false;
  }
  const entries = files.filter(({ filename }) => filename.startsWith('games/'));
  if (!entries.length) log('这个 PR 没有改登记条目，不用核对。');
  let passed = true;
  for (const { filename, status } of entries) {
    log(`\n== ${filename}`);
    if (status === 'removed') {
      log('删除条目，由维护者决定。');
      continue;
    }
    const file = await readFile(github, registry, filename, pull.head.sha);
    const problems = file ? await checkEntry(github, { filename, text: file.text }, pull.user.login, log).catch(error => [error.message]) : ['不是普通文件'];
    if (problems.length) passed = false;
    log(problems.length ? ['没有通过：', ...problems.map(problem => `- ${problem}`)].join('\n') : '核对通过。');
  }
  return passed;
}

// 能自动合并时返回 { entry }，不能时返回 { reason }
async function judge(github, registry, base, head, login) {
  const { files, merge_base_commit: start } = await readChanges(github, registry, base, head);
  const [changed] = files;
  if (files.length !== 1 || !['added', 'modified'].includes(changed.status)) return { reason: '改动不只是新增或更新一个条目' };
  const file = await readFile(github, registry, changed.filename, head);
  const entry = parse(file?.text);
  if (file?.sha !== changed.sha || !entry || entryProblems(entry, changed.filename).length || formatEntry(entry) !== file.text) return { reason: '条目格式不对' };
  if (entry.status !== 'listed') return { reason: '不是作者自己登记的' };

  const [now, then] = await Promise.all([`refs/heads/${base}`, start.sha].map(ref => readFile(github, registry, changed.filename, ref)));
  if (now?.sha !== then?.sha) return { reason: '提交以后，主分支上的这个条目又改过' };
  const old = now && parse(now.text);
  if (old?.status === 'blocked') return { reason: '这个游戏已经下架' };
  if (old && old.repo.repositoryId !== entry.repo.repositoryId) return { reason: '同一个地址换成了另一个仓库' };

  const repo = await github.get(`/repos/${entry.id}`);
  if (repo?.id !== entry.repo.repositoryId || await findCommit(github, repo, entry.release) !== entry.release.commit) return { reason: '核对以后，游戏仓库又有变化' };
  if (!await mayPublish(github, entry, login)) return { reason: `提交人 ${login} 不在 game.json 的 publishers 里` };
  return { entry };
}

// 核对流程跑完以后调用，返回一句结果
export async function mergePull({ workflow_run: run, repository }, github) {
  if (run.event !== 'pull_request' || run.path !== checkWorkflow || run.conclusion !== 'success') return '核对没有通过，不合并。';
  const registry = repository.full_name;
  const base = repository.default_branch;
  // 从 fork 提交的 PR，事件里不带编号，要按分支找。提交号对不上，说明核对以后又有新提交
  const branch = encodeURIComponent(`${run.head_repository?.owner.login}:${run.head_branch}`);
  const pulls = await github.get(`/repos/${registry}/pulls?state=open&base=${encodeURIComponent(base)}&head=${branch}`);
  const pull = pulls?.find(({ head, draft }) => head.sha === run.head_sha && !draft);
  if (!pull) return '没有对应的 PR，或者核对以后又有新提交，不合并。';

  const { entry, reason } = await judge(github, registry, base, run.head_sha, pull.user.login);
  if (reason) return `PR #${pull.number} 留给维护者处理：${reason}。`;
  await github.put(`/repos/${registry}/pulls/${pull.number}/merge`, {
    sha: run.head_sha,
    merge_method: 'squash',
    commit_title: `登记 ${entry.id} ${entry.release.tag ?? entry.release.commit.slice(0, 7)} (#${pull.number})`,
    commit_message: ''
  });
  return `PR #${pull.number} 已合并。`;
}
