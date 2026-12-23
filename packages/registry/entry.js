// 生成登记条目。草稿只说登记哪个仓库的哪个版本，其余都到 GitHub 上重新查、下载、试玩。
// 已有的条目也能当草稿，所以更新和复核用的是同一段程序。
import { hash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkPackage } from '../checks/index.js';
import { entryProblems } from '../formats/index.js';
import { encodePath } from './github.js';
import { unpack } from './unpack.js';

const maxDownload = 200_000_000;

export const formatEntry = entry => `${JSON.stringify(entry, null, 2)}\n`;

// 提交号只能从本仓库的标签或默认分支得出。拿提交号直接去查不可靠：fork 里的提交，用原仓库的地址也读得到
export async function findCommit(github, repo, { tag, commit }) {
  const at = `/repos/${repo.full_name}`;
  const branch = `refs/heads/${encodePath(repo.default_branch)}`;
  if (tag || !commit) {
    const found = await github.get(`${at}/commits/${tag ? `refs/tags/${encodePath(tag)}` : branch}`);
    if (!found) throw Error(tag ? `找不到标签 ${tag}` : '仓库里还没有提交');
    return found.sha;
  }
  const { status } = await github.get(`${at}/compare/${branch}...${commit}?per_page=1`) ?? {};
  if (status !== 'identical' && status !== 'behind') throw Error(`提交 ${commit} 不在这个仓库的默认分支上`);
  return commit;
}

function pickAsset(published, name) {
  const zips = published?.assets.filter(asset => /\.zip$/i.test(asset.name)) ?? [];
  if (name === undefined) {
    if (zips.length > 1) throw Error(`${published.tag_name} 里有多个压缩包，请选一个：${zips.map(asset => asset.name).join('、')}`);
    return zips[0];
  }
  const asset = zips.find(asset => asset.name === name);
  if (name !== null && !asset) throw Error(`发布里没有压缩包 ${name}`);
  return asset;
}

// 发布里有压缩包就用它，没有就用仓库里的文件
async function download(github, repo, wanted, file) {
  const version = wanted.tag ? `tags/${encodePath(wanted.tag)}` : !wanted.commit && 'latest';
  const published = version ? await github.get(`/repos/${repo.full_name}/releases/${version}`) : null;
  const tag = wanted.tag ?? published?.tag_name ?? null;
  const commit = await findCommit(github, repo, { tag, commit: wanted.commit });
  const asset = pickAsset(published, wanted.asset);
  const url = asset?.browser_download_url ?? `https://github.com/${repo.full_name}/archive/${commit}.zip`;
  const saved = await github.download(url, { file, limit: maxDownload });
  if (!saved) throw Error(`下载不了 ${url}`);
  if (asset?.digest && asset.digest !== `sha256:${saved.sha256}`) throw Error(`${asset.name} 和 GitHub 记录的校验值不一致，请重试`);
  // 仓库文件的压缩方式可能会变，锁定提交号就够了，不记校验值
  return { tag, commit, immutable: published?.immutable ?? false, asset: asset?.name ?? null, ...asset ? saved : { bytes: null, sha256: null } };
}

// 很多压缩包把内容套在一层目录里。只有一个目录时返回它的名字，macOS 压缩时自动加的东西不算
function onlyFolder(dir) {
  const items = fs.readdirSync(dir, { withFileTypes: true }).filter(({ name }) => name !== '__MACOSX' && name !== '.DS_Store');
  return items.length === 1 && items[0].isDirectory() ? items[0].name : '';
}

// 作者的网页版，只认 GitHub Pages。试玩时用到的每个文件都和线上的比一遍
async function findWeb(github, repo, entry, used) {
  if (!repo.has_pages) return;
  const [owner, name] = repo.full_name.split('/');
  const host = `${owner.toLowerCase()}.github.io`;
  const site = `https://${host}/${name.toLowerCase() === host ? '' : `${name}/`}`;
  const folder = entry.slice(0, entry.lastIndexOf('/') + 1);
  const address = file => site + encodePath(file.slice(folder.length)).replace(/^index\.html$/, '');
  const read = (file, limit) => github.download(address(file), { limit, redirect: 'manual' }).catch(() => null);

  const opened = await read(entry, maxDownload);
  if (!opened) return;
  const isSame = async (name, file) => {
    if (!name.startsWith(folder)) return false;
    const local = fs.readFileSync(file);
    return (await read(name, local.length))?.sha256 === hash('sha256', local);
  };
  const queue = [...used];
  let sameAsRelease = true;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (sameAsRelease && queue.length) if (!await isSame(...queue.shift())) sameAsRelease = false;
  }));
  return { url: address(entry), entrySha256: opened.sha256, sameAsRelease };
}

// 能不能在网页上直接玩。不能时返回原因
export function whyNotOnline({ web, measured }) {
  if (!web) return '没有找到 GitHub Pages 上的网页版';
  if (!web.sameAsRelease) return '网页版和登记的版本内容不一样';
  if (measured.externalRequests.length) return `会访问 ${measured.externalRequests.join('、')}`;
}

// 能不能用手机玩。没写适合在哪玩的，看试玩时点一下有没有反应，不一定准
export const playsOnPhone = ({ authored, measured }) => authored.devices?.includes('phone') ?? measured.input.includes('touch');

// GitHub 不区分 GPL-3.0-only 和 GPL-3.0-or-later，都认成 GPL-3.0
const family = license => license?.replace(/-(only|or-later)$/, '');

const introduce = ({ title, summary, tags = [], devices, assetsLicense }, confirmedByAuthor) =>
  ({ title, summary, tags, ...devices && { devices }, ...assetsLicense && { assetsLicense }, confirmedByAuthor });

// 不能登记时 entry 是 null，原因在 problems 里。options 写 { cover: true }，会顺便截一张封面
export async function buildEntry(draft, github, options) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wishplay-'));
  try {
    return await build(draft, github, workDir, options);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function build(draft, github, workDir, options) {
  const { status } = draft;
  if (status !== 'listed' && status !== 'indexed') throw Error(`状态是 ${status} 的条目不能重新生成`);
  const repo = await github.get(`/repos/${draft.id}`);
  if (!repo || repo.private) throw Error(`GitHub 上找不到公开的仓库 ${draft.id}`);

  const archive = path.join(workDir, 'package.zip');
  const release = await download(github, repo, draft.release ?? {}, archive);
  const unpacked = path.join(workDir, 'package');
  await unpack(archive, unpacked).catch(error => { throw Error(`解压失败：${error.message}`); });
  // GitHub 打包的仓库文件外面固定套着一层目录，不算在路径里
  const root = release.asset ? unpacked : path.join(unpacked, onlyFolder(unpacked));

  const listed = status === 'listed';
  const folder = listed && !fs.existsSync(path.join(root, 'game.json')) ? onlyFolder(root) : '';
  const fixed = listed ? undefined : { entry: draft.release?.entry ?? 'index.html' };
  const { report, game, used, measured, cover } = await checkPackage(path.join(root, folder), fixed, options);

  // 有没声明的外部请求也能登记，只是不能在网页上直接玩。没检查的项目多半是被前面没通过的挡住了，先只说没通过的
  const blocking = report.results.filter(({ id, status }) => status !== 'passed' && id !== 'network');
  const failed = blocking.filter(({ status }) => status === 'failed');
  const problems = (failed.length ? failed : blocking).flatMap(({ title, problems }) => problems.map(problem => `${title}：${problem}`));
  const detected = (await github.get(`/repos/${repo.full_name}/license?ref=${release.commit}`))?.license?.spdx_id;
  const license = game?.license?.code ?? detected;
  if (!detected || detected === 'NOASSERTION') problems.push('GitHub 在这个版本里没有认出许可证，请在仓库根目录放一份标准的 LICENSE 全文');
  else if (family(license) !== family(detected)) problems.push(`game.json 写的许可证是 ${license}，GitHub 在这个版本里认出的是 ${detected}`);
  if (!problems.length && !measured) problems.push('试玩后没能读出实测结果，请再试一次');
  report.dir = `${repo.full_name} ${release.tag ?? release.commit.slice(0, 7)}`;
  if (problems.length) return { entry: null, report, problems };

  const web = await findWeb(github, repo, game.entry, used);
  const entry = {
    schema: 1,
    id: repo.full_name,
    status,
    repo: { url: `https://github.com/${repo.full_name}`, repositoryId: repo.id, license, forkOf: repo.parent?.full_name ?? null },
    release: { ...release, entry: path.posix.join(folder, game.entry) },
    ...web && { web },
    measured: { checkedAt: new Date().toISOString().slice(0, 10), ...measured },
    authored: introduce(listed ? { ...game, assetsLicense: game.license.assets } : draft.authored ?? {}, listed)
  };
  problems.push(...entryProblems(entry));
  return { entry: problems.length ? null : entry, report, problems, cover };
}
