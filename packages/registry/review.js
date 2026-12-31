// 登记库收到 PR 以后做两件事：先重新生成条目来核对，再由另一个有合并权限的流程决定能不能自动合并。
// 后者只相信“核对通过了”这一件事，改动范围、格式和提交人都自己重新查，不下载游戏，也不运行 PR 里的代码。
import { describeReport } from '../checks/index.js';
import { entryProblems } from '../formats/index.js';
import { buildEntry, findCommit, formatEntry, missedFrame } from './entry.js';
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

// 按仓库数字编号拦截已下架游戏，防止改名或换账号后重新登记。
// 先查根目录的 blocked.json；没有命中且条目不多时，再扫一遍主分支上已有的下架条目。
async function findBlocked(github, registry, base, repoId) {
  const ref = `refs/heads/${base}`;
  const listFile = await readFile(github, registry, 'blocked.json', ref);
  if (listFile) {
    const items = parse(listFile.text);
    const list = Array.isArray(items) ? items : Array.isArray(items?.blocked) ? items.blocked : [];
    const hit = list.find(item => (typeof item === 'number' ? item : item?.repositoryId) === repoId);
    if (hit !== undefined) return `仓库编号 ${repoId} 已在下架名单 blocked.json 中，不能重新登记`;
  }
  const tree = await github.get(`/repos/${registry}/git/trees/${encodePath(base)}?recursive=1`).catch(() => null);
  const paths = tree?.tree?.filter(({ type, path }) => type === 'blob' && path.startsWith('games/') && path.endsWith('.json')).map(({ path }) => path) ?? [];
  if (!paths.length || paths.length > 200) return null;
  let matched = null;
  const queue = [...paths];
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, async () => {
    while (!matched && queue.length) {
      const file = queue.shift();
      const entry = parse((await readFile(github, registry, file, ref))?.text);
      if (entry?.status === 'blocked' && entry.repo?.repositoryId === repoId) {
        matched = `仓库编号 ${repoId} 已在 ${file} 中下架，改名也不能重新登记`;
      }
    }
  }));
  return matched;
}

async function checkEntry(github, registry, base, { filename, text }, login, log, options) {
  const claimed = parse(text);
  const problems = claimed ? entryProblems(claimed, filename) : ['不是正确的 JSON'];
  if (problems.length) return problems;
  if (claimed.status !== 'listed' && claimed.status !== 'indexed') {
    log(`状态写的是 ${claimed.status}，由维护者决定。`);
    return [];
  }

  const blocked = await findBlocked(github, registry, base, claimed.repo.repositoryId);
  if (blocked) return [blocked];

  // 作者登记的条目核对通过就会自动合并，所以每一项都要查到。平台收录的由维护者合并，可以留一项给维护者看
  const { entry, report, problems: found } = await buildEntry(claimed, github, { ...options, allowLateFrame: claimed.status === 'indexed' });
  log(describeReport(report));
  if (!entry) return found;
  if (missedFrame(report)) log(`“10 秒内出画面”没有检查。提交的人在自己电脑上测到 ${claimed.measured.firstFrameMs / 1_000} 秒，请维护者合并前确认。`);
  // 防止提交的 repositoryId 伪造，用从 GitHub 重新查到的编号再核一次
  const realBlocked = entry.repo.repositoryId !== claimed.repo.repositoryId
    ? await findBlocked(github, registry, base, entry.repo.repositoryId) : null;
  if (realBlocked) return [realBlocked];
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

// 核对 PR 里的每个条目，全部通过才返回 true。options 交给试玩程序
export async function checkPull({ pull_request: pull, repository }, github, log, options) {
  const registry = repository.full_name;
  const { files } = await readChanges(github, registry, pull.base.ref, pull.head.sha);
  if (files.length >= 300) {
    log('改动的文件太多，GitHub 只给出前 300 个，核对不全。请拆成几个 PR。');
    return false;
  }
  if (files.some(({ filename }) => filename === 'blocked.json')) log('改动了下架名单 blocked.json，由维护者决定。');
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
    const problems = file ? await checkEntry(github, registry, pull.base.ref, { filename, text: file.text }, pull.user.login, log, options).catch(error => [error.message]) : ['不是普通文件'];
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

  const blocked = await findBlocked(github, registry, base, entry.repo.repositoryId);
  if (blocked) return { reason: blocked };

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
