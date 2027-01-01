// 准备发布：打好发布包，备好要推送的 git 仓库，列出会公开的内容和要运行的命令。
// 只查 GitHub，不往上面写东西。命令要等作者明确同意，才由作者或智能体运行。
// 每次都先看 GitHub 上做到了哪一步，只给出剩下的，中途断了可以重来。发布完再来一次，备好的就是登记条目。
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { zipSync } from 'fflate';
import { checkPackage, listNotes, listProblems, publicFiles } from '../checks/index.js';
import { entryPath, isRepoId } from '../formats/index.js';
import { buildEntry, formatEntry, gameFolder, registry, siteUrl, whyNotOnline } from '../registry/entry.js';
import { limits, unpack } from '../registry/unpack.js';
import { findGame } from './index.js';

const largestFile = 100_000_000; // 再大的文件，推送时 GitHub 不收
const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'; // 空目录在 git 里的固定编号
const mostLines = 60;

const execute = promisify(execFile);
const megabytes = bytes => `${(bytes / 1e6).toFixed(bytes < 1e5 ? 3 : 1)} MB`;
const oneLine = text => text.replace(/\p{C}+/gu, ' '); // 标题、简介和文件名可能是陌生人写的，不让它们换行冒充别的内容
const everyLanguage = text => oneLine(Object.values(text).join(' / '));
const sameName = (one, other) => one?.toLowerCase() === other?.toLowerCase(); // GitHub 的名称不分大小写
const isPlain = branch => /^\w[\w./-]*$/.test(branch); // 分支名要写进命令里

// GitHub 上现在是什么样。没法发布到这个仓库的，在这里就说清楚。site 是网页版用的分支，不要网页版时是 null
async function lookUp(github, wanted, tag, web) {
  const me = await github.me();
  if (!me) throw Error('还没有登录 GitHub，或者找不到 gh 命令。请作者装好 GitHub CLI（https://cli.github.com），在终端里运行 gh auth login，登录以后再来一次');
  const repo = await github.get(`/repos/${wanted}`);
  let site = web ? 'gh-pages' : null;
  if (!repo) {
    const [owner, name] = wanted.split('/');
    const account = sameName(owner, me.login) ? me : await github.get(`/users/${owner}`);
    if (account !== me && account?.type !== 'Organization') throw Error(`登录的账号是 ${me.login}，不能在 ${owner} 下面建仓库。可以发布到 ${me.login}/${name}`);
    return { me, id: `${account.login}/${name}`, branch: 'main', site };
  }

  const { full_name: id, default_branch: branch } = repo;
  if (repo.private) throw Error(`${id} 是私有仓库。改成公开时，以前的提交记录也会公开，要由作者自己到 GitHub 上决定。也可以换一个新的仓库名`);
  if (!repo.permissions?.push) throw Error(`登录的账号 ${me.login} 不能往 ${id} 推送`);
  if (site && repo.has_pages) {
    const { build_type: way, source, cname } = await github.get(`/repos/${id}/pages`) ?? {};
    if (way === 'workflow' || source?.path !== '/' || cname) {
      throw Error(`${id} 的网页版用了自己的域名，或者不是从分支的根目录发布的，这里更新不了。请作者到仓库的 Settings → Pages 改成 gh-pages 分支的根目录；或者写明不要网页版，再来一次`);
    }
    site = source.branch;
  }
  if (!isPlain(branch) || site && !isPlain(site)) throw Error(`${id} 的分支名里有特殊符号，请先改名`);
  return { me, repo, id, branch, site, released: Boolean(await github.get(`/repos/${id}/releases/tags/${tag}`)) };
}

// 建一个只有 git 数据、没有工作文件的仓库，返回运行 git 命令的函数。推送时借用 GitHub CLI 的登录。
// 提交记录只写 GitHub 的登录名和隐私邮箱，不用这台电脑上设的名字和邮箱
async function createRepo(dir, id, branch, me) {
  const email = `${me.id}+${me.login}@users.noreply.github.com`;
  const now = `${Math.floor(Date.now() / 1000)} +0000`;
  const env = {
    ...process.env, GIT_TERMINAL_PROMPT: '0',
    GIT_DIR: dir, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, // 不碰外面正在用的仓库
    GIT_AUTHOR_NAME: me.login, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: now,
    GIT_COMMITTER_NAME: me.login, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: now
  };
  async function git(...args) {
    try {
      return (await execute('git', args, { cwd: dir, env, maxBuffer: 1e9 })).stdout.replace(/\n$/, '');
    } catch (error) {
      throw Error(error.code === 'ENOENT' ? '电脑上没有 git，请先安装' : `git 没有成功：${(error.stderr || error.message).trim()}`);
    }
  }
  fs.mkdirSync(path.join(dir, 'info'), { recursive: true });
  // 文件原样放进去，不转换换行，也不经过过滤器
  fs.writeFileSync(path.join(dir, 'info/attributes'), '* -text -filter -ident -working-tree-encoding\n');
  await git('init', '-q', '--bare', '--template=', '--object-format=sha1', '-b', branch);
  fs.appendFileSync(path.join(dir, 'config'), `[remote "origin"]
\turl = https://github.com/${id}.git
[credential "https://github.com"]
\thelper =
\thelper = !gh auth git-credential
`);
  return git;
}

const treeOf = (git, commit) => git('rev-parse', `${commit}^{tree}`);

// 内容没变就沿用线上的提交，变了就接在它后面
const commit = async (git, tree, parent, message) => parent && await treeOf(git, parent) === tree ? parent
  : git('commit-tree', tree, ...parent ? ['-p', parent] : [], '-m', message);

// 去掉 .gitignore 排除的文件，返回去掉了哪些
async function dropIgnored(git, dir, files) {
  const listed = await git('--work-tree', dir, 'ls-files', '-z', '--others', '--ignored', '--directory', '--exclude-per-directory=.gitignore');
  const dropped = [];
  for (const ignored of listed.normalize('NFC').split('\0').filter(Boolean)) {
    const names = [...files.keys()].filter(name => name === ignored || ignored.endsWith('/') && name.startsWith(ignored));
    for (const name of names) files.delete(name);
    if (names.length) dropped.push(oneLine(ignored));
  }
  return dropped;
}

// 打成发布包，返回解开后的大小。修改时间写死，同样的内容每次打出来都一样
function pack(files, archive) {
  const sizes = [...files].map(([name, file]) => [name, fs.statSync(file).size]);
  const large = sizes.filter(([, size]) => size > largestFile);
  if (large.length) throw Error(`GitHub 不收超过 ${megabytes(largestFile)} 的文件：${large.map(([name]) => oneLine(name)).join('、')}`);
  const bytes = sizes.reduce((sum, [, size]) => sum + size, 0);
  if (bytes > limits.unpacked) throw Error(`游戏一共 ${megabytes(bytes)}，最多 ${megabytes(limits.unpacked)}`);
  const data = zipSync(Object.fromEntries([...files].map(([name, file]) => [name, fs.readFileSync(file)])), { mtime: new Date(1980, 0, 1) });
  if (data.length > limits.packed) throw Error(`打包后有 ${megabytes(data.length)}，最多 ${megabytes(limits.packed)}`);
  fs.writeFileSync(archive, data);
  return bytes;
}

// 检查的就是要发布的这一份，和登记库的做法一样。通过了才返回游戏名片和封面
async function checkContent(content, me, ignored) {
  const { report, game, cover } = await checkPackage(content, undefined, { cover: true });
  const problems = listProblems(report.results);
  if (game && !game.publishers.some(name => sameName(name, me.login))) problems.push(`登录的账号 ${me.login} 不在 game.json 的 publishers 里，发布以后没法登记`);
  if (problems.length && ignored.length) problems.push(`.gitignore 排除的没有放进发布包：${ignored.join('、')}`);
  if (problems.length) throw Error(['还不能发布：', ...problems].join('\n- '));
  return { game, cover, notes: listNotes(report.results) };
}

// 线上的分支和标签现在指向哪个提交，只拉取最新的内容。没有的不列
async function fetchOnline(git, wanted) {
  const refs = (await git('ls-remote', 'origin', ...wanted)).split('\n').filter(Boolean).map(line => line.split('\t')[1]);
  if (refs.length) await git('fetch', '-q', '--depth=1', '--no-tags', 'origin', ...refs.map(ref => `+${ref}:refs/online/${ref}`));
  return Object.fromEntries(await Promise.all(refs.map(async ref => [ref, await git('rev-parse', `refs/online/${ref}^{commit}`)])));
}

// 备好要推送的分支和标签。带构建步骤的项目，主分支保留源码，网页版分支放构建产物。
async function commitContent(git, mainContent, webContent, folder, { repo, id, branch, site }, tag) {
  const [mainRef, siteRef, tagRef] = [`refs/heads/${branch}`, site && `refs/heads/${site}`, `refs/tags/${tag}`];
  const online = repo ? await fetchOnline(git, [mainRef, siteRef, tagRef].filter(Boolean)) : {};
  const base = online[mainRef];
  if (base) {
    // 线上已有的点开头的文件留着，例如 .github
    await git('read-tree', base);
    await git('rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ':(exclude).*');
  }
  await git('--work-tree', mainContent, 'add', '-f', '--no-all', '.');
  const tree = await git('write-tree');
  if (online[tagRef] && await treeOf(git, online[tagRef]) !== tree) throw Error(`标签 ${tag} 在 ${id} 里已经用在别的内容上了，换一个版本号`);

  const listed = await git('diff-tree', '-r', '-z', '--no-renames', '--name-status', base ?? emptyTree, tree);
  const changes = Array.from(listed.matchAll(/([^\0]+)\0([^\0]+)\0/g), ([, kind, name]) => ({ kind: { A: '新增', D: '删掉' }[kind] ?? '修改', name: oneLine(name) }));
  const removed = changes.filter(({ kind }) => kind === '删掉');
  if (removed.length && !await git('ls-tree', '--name-only', base, '--', 'game.json')) {
    throw Error(`${id} 里已经有别的内容，发布会删掉其中 ${removed.length} 个文件，例如 ${removed[0].name}。先看看仓库名有没有写错；要留着的，拷进游戏目录再来一次`);
  }

  const main = await commit(git, tree, base, tag);
  await git('update-ref', mainRef, main);
  await git('update-ref', tagRef, main);
  const later = online[tagRef] ? [] : [tag];
  if (site && site !== branch) {
    let webTree;
    if (webContent !== mainContent) {
      await git('read-tree', '--empty');
      await git('--work-tree', webContent, 'add', '-f', '--no-all', '.');
      webTree = await git('write-tree');
      if (folder) webTree = await git('rev-parse', `${webTree}:${folder}`);
    } else {
      // 入口页面在子目录里时，网页版只放那个子目录
      webTree = folder ? await git('rev-parse', `${tree}:${folder}`) : tree;
    }
    const web = await commit(git, webTree, online[siteRef] ?? base, tag);
    await git('update-ref', siteRef, web);
    if (web !== online[siteRef]) later.unshift(site);
  }
  // 新仓库的默认分支是最先推送的那个，所以主分支单独先推
  return { isUpdate: Boolean(base), changes, replacesSite: Boolean(online[siteRef]), pushes: [main !== base && branch, later.join(' ')].filter(Boolean) };
}

const openSite = ({ id, site }) => `gh api --method POST repos/${id}/pages -f build_type=legacy -f "source[branch]=${site}"`;

function copyFilesTo(files, dest) {
  for (const [name, file] of files) {
    const target = path.join(dest, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(file, target);
  }
}

// 准备构建产物目录：若产物里少了 game.json 或许可证文件，从源码根目录补进来，让发布包独立合规
function collectDistFiles(dir, dist) {
  const distDir = path.resolve(dir, dist);
  if (!fs.statSync(distDir, { throwIfNoEntry: false })?.isDirectory()) throw Error(`找不到构建产物目录：${distDir}`);
  const files = publicFiles(distDir);
  const srcFiles = publicFiles(dir);
  if (!files.has('game.json') && srcFiles.has('game.json')) files.set('game.json', srcFiles.get('game.json'));
  const hasLicense = [...files.keys()].some(name => !name.includes('/') && /^((un)?licen[cs]e|copying)(\.(md|txt))?$/i.test(name));
  if (!hasLicense) {
    const srcLicense = [...srcFiles.keys()].find(name => !name.includes('/') && /^((un)?licen[cs]e|copying)(\.(md|txt))?$/i.test(name));
    if (srcLicense) files.set(srcLicense, srcFiles.get(srcLicense));
  }
  let entry;
  try {
    entry = JSON.parse(fs.readFileSync(files.get('game.json'), 'utf8')).entry;
  } catch {}
  if (!entry || !files.has(entry.normalize('NFC'))) {
    throw Error(`构建产物目录里找不到入口页面 ${entry ?? 'index.html'}：${distDir}`);
  }
  return { distDir, files, entry };
}

// 第一步：把游戏放上 GitHub
async function prepareRelease(hub, { dir, files, entry }, tag, out, dist) {
  const { me, repo, id, branch, site } = hub;
  const cwd = path.join(out, 'repo.git');
  const git = await createRepo(cwd, id, branch, me);
  const ignored = await dropIgnored(git, dir, files);

  let packageFiles = files;
  let packageEntry = entry;
  let distDir = null;
  if (dist) {
    if (site === branch) throw Error(`${id} 的网页版设在默认分支 ${branch}，带构建产物时请改用 gh-pages 分支发布网页版，或关闭网页版`);
    const built = collectDistFiles(dir, dist);
    distDir = built.distDir;
    packageFiles = built.files;
    packageEntry = built.entry;
  } else if (!files.has(entry)) {
    throw Error(`入口页面 ${entry} 被 .gitignore 排除了，放不进发布包`);
  }

  const archive = `${id.split('/')[1]}-${tag}.zip`;
  const bytes = pack(packageFiles, path.join(out, archive));
  const content = path.join(out, 'package');
  await unpack(path.join(out, archive), content);
  const { dir: folder, base: page } = path.posix.parse(packageEntry);
  fs.writeFileSync(path.join(content, folder, '.nojekyll'), ''); // 让 GitHub Pages 原样放上去

  let mainContent = content;
  if (distDir) {
    mainContent = path.join(out, 'source');
    fs.mkdirSync(mainContent, { recursive: true });
    copyFilesTo(files, mainContent);
  }
  // 仓库名和版本号对不对很快就知道，先看这个，再打开浏览器检查
  const { isUpdate, changes, replacesSite, pushes } = await commitContent(git, mainContent, content, folder, hub, tag);
  const { game, cover, notes: reminders } = await checkContent(content, me, ignored);

  const url = site && siteUrl(id) + (page === 'index.html' ? '' : encodeURIComponent(page));
  const coverFile = path.join(out, 'cover.webp');
  if (cover) fs.writeFileSync(coverFile, cover);
  const notes = [`**${everyLanguage(game.title)}**`, ...Object.values(game.summary), url, cover && `![](https://github.com/${id}/releases/download/${tag}/cover.webp)`];
  fs.writeFileSync(path.join(out, 'notes.md'), `${notes.filter(Boolean).join('\n\n')}\n`);

  const lines = changes.map(({ kind, name }) => `  ${isUpdate ? `${kind} ` : ''}${name}`);
  return {
    heading: `${id} ${tag} 备好了，还没有公开任何东西。`,
    cover,
    confirm: [
      `仓库：${repo ? '更新' : '新建公开仓库'} https://github.com/${id}`,
      `账号：${me.login}。提交记录里只写这个名字和 GitHub 的隐私邮箱`,
      `游戏：${everyLanguage(game.title)}。${everyLanguage(game.summary)}`,
      cover ? `封面：${coverFile} ，是打开游戏、点一下、按几个键以后自动截的。想换，就改开局那一屏` : '封面：没有截到，不附',
      `许可证：代码 ${game.license.code}，素材 ${game.license.assets}。公开以后，别人可以照它使用、修改和再发布，收不回来`,
      ...reminders.map(note => `提醒：${note}`),
      `版本：${tag}。发布以后标签和附件都不能改，就算删掉，这个版本号也不能再用`,
      url ? `网页版：${url} ，谁都能打开玩${replacesSite ? '，会换掉那里现在的内容' : ''}` : `网页版：${repo?.has_pages ? '不管它，仓库现在的设置不变' : '不开，别人只能下载到本机玩'}`,
      ...distDir ? [`构建产物：${distDir}（发布包和网页版来自这里，主分支保留源码）`] : [],
      `发布包：${packageFiles.size} 个文件，共 ${megabytes(bytes)}，可以先到 ${content} 里看`,
      ...ignored.length ? [`没有放进去：.gitignore 排除的 ${ignored.join('、')}`] : [],
      lines.length ? `仓库里${isUpdate ? '会改动' : '会放进'} ${lines.length} 个文件：` : '仓库里的文件和线上一样，没有改动',
      ...lines.slice(0, mostLines),
      ...lines.length > mostLines ? [`  另外还有 ${lines.length - mostLines} 个`] : []
    ],
    cwd,
    commands: [
      !repo && `gh repo create ${id} --public${url ? ` --homepage ${url}` : ''}`,
      ...pushes.map(names => `git push origin ${names}`),
      `gh api --method PUT repos/${id}/immutable-releases`,
      `gh release create ${tag} ../${archive}${cover ? ' ../cover.webp' : ''} --repo ${id} --verify-tag --title ${tag} --notes-file ../notes.md`,
      site && !repo?.has_pages && openSite(hub)
    ].filter(Boolean),
    next: `${site ? '网页版要过几分钟才能打开。最后一条命令如果说已经有了（409），就当成功。' : ''}都运行完以后，用同样的参数再来一次，核对 GitHub 上的内容，准备登记到资源库。不登记也能玩，只是资源库里搜不到。`
  };
}

// 第二步：把已经发布的版本登记到资源库。条目照 GitHub 上的内容生成，不看本机的目录
async function prepareEntry(hub, github, tag, out) {
  const { me, repo, id, site } = hub;
  const { entry, problems } = await buildEntry({ id, status: 'listed', release: { tag } }, github);
  if (!entry) throw Error([`${id} ${tag} 已经发布了，但还不能登记：`, ...problems].join('\n- '));
  if (site && !entry.web?.sameAsRelease) {
    const advice = repo.has_pages ? `刚发布的话，过几分钟再来一次。等了十分钟还不行，就运行 gh api --method POST repos/${id}/pages/builds ，让 GitHub 重新生成。`
      : `作者同意开的话，先运行 ${openSite(hub)} ，过几分钟再来一次；要是说没有 ${site} 分支，就换一个版本号重新发布。`;
    throw Error(`${id} ${tag} 已经发布了，网页版还不能用：${whyNotOnline(entry)}。${advice}不要网页版，就写明不要，再来一次`);
  }

  const [owner, name] = registry.split('/');
  const isOwner = sameName(owner, me.login);
  const fork = isOwner ? null : await github.get(`/repos/${me.login}/${name}`);
  if (fork && !sameName(fork.parent?.full_name, registry)) throw Error(`${me.login} 下面已经有一个不相干的 ${name}，先给它改名，才能 fork 登记库`);
  const branch = `game-${entry.repo.repositoryId}`;
  const cwd = path.join(out, 'registry.git');
  const git = await createRepo(cwd, `${me.login}/${name}`, branch, me);
  await git('fetch', '-q', '--no-tags', `https://github.com/${registry}.git`, '+refs/heads/main:refs/online/main');

  const file = entryPath(id);
  const old = await git('ls-tree', '--name-only', 'refs/online/main', '--', file) ? JSON.parse(await git('cat-file', 'blob', `refs/online/main:${file}`)) : null;
  if (old?.status === 'blocked') throw Error(`登记库已经下架了 ${id}，要先和维护者联系`);
  const lasting = ({ measured, ...rest }) => JSON.stringify(rest); // 实测结果每次都有点不同
  if (old && lasting(old) === lasting(entry)) return { heading: `${id} ${tag} 已经登记好了：${siteUrl(registry)}${gameFolder(id)}`, confirm: [], commands: [] };

  const entryFile = path.join(out, 'entry.json');
  fs.writeFileSync(entryFile, formatEntry(entry));
  await git('read-tree', 'refs/online/main');
  await git('update-index', '--add', '--cacheinfo', `100644,${await git('hash-object', '-w', '--no-filters', entryFile)},${file}`);
  await git('update-ref', `refs/heads/${branch}`, await commit(git, await git('write-tree'), 'refs/online/main', `Register ${id} ${tag}`));

  const [pull] = await github.get(`/repos/${registry}/pulls?state=open&base=main&head=${me.login}:${branch}`) ?? [];
  const reason = whyNotOnline(entry);
  return {
    heading: `${id} ${tag} 已经发布了，登记条目也备好了，还没有提交。登记的是 GitHub 上的这一版；本机又改过的话，要换一个版本号重新发布。`,
    confirm: [
      `登记到：https://github.com/${registry} ，${pull ? `更新已有的 PR：${pull.html_url}` : `用账号 ${me.login} 公开提交一个 PR`}`,
      `游戏：${everyLanguage(entry.authored.title)}。${everyLanguage(entry.authored.summary)}`,
      `许可证：${entry.repo.license}`,
      reason ? `怎么玩：别人只能下载到本机玩，${reason}` : `怎么玩：打开就能玩，${entry.web.url}`,
      `条目：${entryFile} ，只有地址、版本和介绍，游戏文件还在作者自己的仓库里`
    ],
    cwd,
    commands: [
      !fork && !isOwner && `gh repo fork ${registry} --clone=false`,
      `git push --force origin ${branch}`,
      !pull && `gh pr create --repo ${registry} --base main --head ${me.login}:${branch} --title "Register ${id}" --body "Generated by Wishplay."`
    ].filter(Boolean),
    next: '登记库会重新下载、试玩和核对，都对得上就自动合并，展示站跟着更新。第一次提交要等维护者批准，核对才会开始。刚 fork 完就推送可能会失败，过一分钟再试。'
  };
}

function remove(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {} // Windows 上，命令行正停在里面的目录删不掉
}

// github 是 createGitHub() 的结果，要登录过。web 是要不要用 GitHub Pages 开网页版；dist 是带构建步骤项目的产物目录
export async function preparePublish(directory, { repo, tag, web = true, dist }, github) {
  if (!isRepoId(repo)) throw Error('仓库要写成 作者/仓库名，例如 lamp/lamp-keeper');
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw Error('版本号要写成 v1.0.0 这样');
  const game = dist ? { dir: path.resolve(directory), files: publicFiles(path.resolve(directory)), entry: 'index.html' } : findGame(directory);
  if (dist && !fs.statSync(game.dir, { throwIfNoEntry: false })?.isDirectory()) throw Error(`找不到游戏目录：${game.dir}`);
  const hub = await lookUp(github, repo, tag, web);
  const temp = os.tmpdir();
  const prefix = `wishplay-publish-${createHash('sha256').update(hub.id.toLowerCase()).digest('hex').slice(0, 12)}-`;
  const out = fs.mkdtempSync(path.join(temp, prefix));
  let plan;
  try {
    plan = hub.released ? await prepareEntry(hub, github, tag, out) : await prepareRelease(hub, game, tag, out, dist);
  } finally {
    if (!plan?.commands.length) remove(out);
  }
  // 每个仓库只留最近备好的一份，免得有人照旧的清单发布
  for (const name of fs.readdirSync(temp)) if (name.startsWith(prefix) && path.join(temp, name) !== out) remove(path.join(temp, name));
  return plan;
}

export const describePublish = ({ heading, confirm, cwd, commands, next }) => [
  heading,
  ...commands.length ? [
    '作者看过下面这些、明确同意以后，才能运行后面的命令：',
    ...confirm.map(line => line.startsWith(' ') ? line : `- ${line}`),
    `同意以后，到 ${cwd} 里一条一条运行，哪条出错就停下来：`,
    ...commands.map(command => `    ${command}`),
    next
  ] : []
].join('\n');
