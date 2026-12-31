// 生成登记条目。草稿只说登记哪个仓库的哪个版本，其余都到 GitHub 上重新查、下载、试玩。
// 已有的条目也能当草稿，所以更新和复核用的是同一段程序。
import { hash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkPackage, listProblems } from '../checks/index.js';
import { entryProblems } from '../formats/index.js';
import { encodePath } from './github.js';
import { limits, unpack } from './unpack.js';

// 登记库在 GitHub 上的位置，和每个游戏在展示站上的目录
export const registry = 'dboy1981/wishplay-registry';
export const gameFolder = id => `games/${id.toLowerCase()}/`;

export const formatEntry = entry => `${JSON.stringify(entry, null, 2)}\n`;

// 提交号只能从本仓库的标签、默认分支或指定的分支得出。拿提交号直接去查不可靠：fork 里的提交，用原仓库的地址也读得到
export async function findCommit(github, repo, { tag, branch, commit }) {
  const at = `/repos/${repo.full_name}`;
  const target = branch ?? repo.default_branch;
  const ref = `refs/heads/${encodePath(target)}`;
  if (tag || !commit) {
    const found = await github.get(`${at}/commits/${tag ? `refs/tags/${encodePath(tag)}` : ref}`);
    if (!found) throw Error(tag ? `找不到标签 ${tag}` : branch ? `找不到分支 ${branch}` : '仓库里还没有提交');
    return found.sha;
  }
  const { status } = await github.get(`${at}/compare/${ref}...${commit}?per_page=1`) ?? {};
  if (status !== 'identical' && status !== 'behind') {
    throw Error(branch ? `提交 ${commit} 不在分支 ${branch} 上` : `提交 ${commit} 不在这个仓库的默认分支上`);
  }
  return commit;
}

export const isHtmlAsset = name => /\.html?$/i.test(name);
const isZip = name => /\.zip$/i.test(name);
export const isGameAsset = name => isZip(name) || isHtmlAsset(name);

function pickAsset(published, name, indexed) {
  if (name === null) return;
  const assets = published?.assets ?? [];
  const zips = assets.filter(asset => isZip(asset.name));
  // 作者登记仍从含 game.json 的包里读名片。平台收录才允许独立 HTML，原有 ZIP 优先级不变。
  const html = indexed ? assets.filter(asset => isHtmlAsset(asset.name)) : [];
  if (name === undefined) {
    const choices = zips.length ? zips : html;
    if (choices.length > 1) throw Error(`${published.tag_name} 里有多个发布文件，请选一个：${choices.map(asset => asset.name).join('、')}`);
    return choices[0];
  }
  const asset = [...zips, ...html].find(asset => asset.name === name);
  if (!asset) throw Error(isHtmlAsset(name) ? '没有这个 HTML 附件，单文件只适用于平台收录（indexed）' : `发布里没有压缩包 ${name}`);
  return asset;
}

async function download(github, repo, wanted, file, indexed) {
  const version = wanted.tag ? `tags/${encodePath(wanted.tag)}` : !wanted.commit && !wanted.branch && 'latest';
  const published = version ? await github.get(`/repos/${repo.full_name}/releases/${version}`) : null;
  const tag = wanted.tag ?? published?.tag_name ?? null;
  const branch = !tag && wanted.branch && wanted.branch !== repo.default_branch ? wanted.branch : undefined;
  const commit = await findCommit(github, repo, { tag, branch, commit: wanted.commit });
  const asset = pickAsset(published, wanted.asset, indexed);
  const url = asset?.browser_download_url ?? `https://github.com/${repo.full_name}/archive/${commit}.zip`;
  const saved = await github.download(url, { file, limit: limits.packed });
  if (!saved) throw Error(`下载不了 ${url}`);
  if (asset?.digest && asset.digest !== `sha256:${saved.sha256}`) throw Error(`${asset.name} 和 GitHub 记录的校验值不一致，请重试`);
  if (isHtmlAsset(asset?.name) && wanted.sha256 && wanted.sha256 !== saved.sha256) throw Error('发布附件与锁定的校验值不一致，请重新核对版本');
  // 仓库文件的压缩方式可能会变，锁定提交号就够了，不记校验值
  return {
    tag,
    ...branch && { branch },
    commit,
    immutable: published?.immutable ?? false,
    asset: asset?.name ?? null,
    ...asset ? saved : { bytes: null, sha256: null }
  };
}

// 很多压缩包把内容套在一层目录里。只有一个目录时返回它的名字，macOS 压缩时自动加的东西不算
function onlyFolder(dir) {
  const items = fs.readdirSync(dir, { withFileTypes: true }).filter(({ name }) => name !== '__MACOSX' && name !== '.DS_Store');
  return items.length === 1 && items[0].isDirectory() ? items[0].name : '';
}

// 仓库在 GitHub Pages 上的默认网址
export function siteUrl(id) {
  const [owner, name] = id.split('/');
  const host = `${owner.toLowerCase()}.github.io`;
  return `https://${host}/${name.toLowerCase() === host ? '' : `${name}/`}`;
}

// 作者的网页版，只认 GitHub Pages。试玩时用到的每个文件都和线上的比一遍。
// 入口在子目录（如 docs/index.html）时，Pages 可能直接以该子目录为根，也可能以仓库根目录为根。
async function matchWeb(github, site, prefix, entry, used) {
  const address = file => site + encodePath(file.slice(prefix.length)).replace(/(^|\/)index\.html$/, '$1');
  const read = (file, limit) => github.download(address(file), { limit, redirect: 'manual' }).catch(() => null);

  const opened = await read(entry, limits.packed);
  if (!opened) return null;
  const isSame = async (name, file) => {
    if (!name.startsWith(prefix)) return false;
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

async function findWeb(github, repo, entry, used) {
  if (!repo.has_pages) return;
  const site = siteUrl(repo.full_name);
  const folder = entry.slice(0, entry.lastIndexOf('/') + 1);
  // 入口在 docs/play/index.html 这类嵌套目录时，GitHub Pages 若以 /docs 为根，线上路径会是 site/play/
  const prefixes = [...new Set([folder, ...(entry.startsWith('docs/') ? ['docs/'] : []), ''])];
  let fallback;
  for (const prefix of prefixes) {
    const matched = await matchWeb(github, site, prefix, entry, used);
    if (matched?.sameAsRelease) return matched;
    fallback ??= matched ?? undefined;
  }
  return fallback;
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

// 没有显卡的电脑等了 10 秒以上才出画面，这一项就没法检查
export const missedFrame = report => report.results.some(({ id, status }) => id === 'first-frame' && status === 'skipped');

// 不能登记时 entry 是 null，原因在 problems 里。options 写 { cover: true }，会顺便截一张封面。
// 写 { allowLateFrame: true }，没有显卡、查不了“10 秒内出画面”时也接着往下做，由调用的地方说明这一项没有检查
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

  const listed = status === 'listed';
  const wanted = { ...draft.release };
  // 平台收录且草稿没指定版本和入口时，如果 GitHub Pages 来自独立分支或 /docs 目录，自动跟着它走
  if (!listed && !wanted.tag && !wanted.commit && !wanted.branch && !wanted.asset && !wanted.entry && repo.has_pages) {
    const pages = await github.get(`/repos/${repo.full_name}/pages`).catch(() => null);
    const sourceBranch = pages?.source?.branch;
    if (sourceBranch && sourceBranch !== repo.default_branch
      && await github.get(`/repos/${repo.full_name}/commits/refs/heads/${encodePath(sourceBranch)}`)) {
      wanted.branch = sourceBranch;
    }
    if (pages?.source?.path === '/docs') {
      wanted.entry = 'docs/index.html';
      // Pages 直接从默认分支 /docs 发布且最新 Release 没有可用发布附件时，锁定默认分支最新提交以匹配线上网页版
      if (sourceBranch === repo.default_branch) {
        const latest = await github.get(`/repos/${repo.full_name}/releases/latest`).catch(() => null);
        const hasAsset = latest?.assets?.some(asset => isGameAsset(asset.name));
        if (hasAsset && !latest.assets.some(asset => isZip(asset.name))) delete wanted.entry;
        if (!hasAsset) {
          const tip = await github.get(`/repos/${repo.full_name}/commits/refs/heads/${encodePath(repo.default_branch)}`).catch(() => null);
          if (tip?.sha) wanted.commit = tip.sha;
        }
      }
    }
  }

  const archive = path.join(workDir, 'download');
  const release = await download(github, repo, wanted, archive, !listed);
  const unpacked = path.join(workDir, 'package');
  if (isHtmlAsset(release.asset)) {
    // 保留 GitHub 上的附件名用于下载。只用固定的本地文件名，附件名不参与路径拼接。
    if (wanted.entry && wanted.entry !== 'index.html') throw Error('单文件 HTML 的入口固定为 index.html');
    fs.mkdirSync(unpacked);
    fs.renameSync(archive, path.join(unpacked, 'index.html'));
  } else {
    await unpack(archive, unpacked).catch(error => { throw Error(`解压失败：${error.message}`); });
  }
  // GitHub 打包的仓库文件外面固定套着一层目录，不算在路径里
  const root = release.asset ? unpacked : path.join(unpacked, onlyFolder(unpacked));

  const folder = listed && !fs.existsSync(path.join(root, 'game.json')) ? onlyFolder(root) : '';
  const detectedEntry = wanted.entry ?? (fs.existsSync(path.join(root, 'index.html')) ? 'index.html'
    : fs.existsSync(path.join(root, 'docs', 'index.html')) ? 'docs/index.html' : 'index.html');
  const fixed = listed ? undefined : { entry: detectedEntry };
  // 单文件在本机和 CI 使用同一像素密度。保留 1280×720 的页面布局，软件渲染只需绘制四分之一的像素。
  const screen = isHtmlAsset(release.asset) ? { ...options, slowGraphics: true } : options;
  const { report, game, used, measured, cover } = await checkPackage(path.join(root, folder), fixed, screen);

  // 有没声明的外部请求也能登记，只是不能在网页上直接玩
  const problems = listProblems(report.results.filter(({ id, status }) => id !== 'network'
    && !(options?.allowLateFrame && id === 'first-frame' && status === 'skipped')));
  const licenseFile = await github.get(`/repos/${repo.full_name}/license?ref=${release.commit}`);
  let detected = licenseFile?.license?.spdx_id;
  // 早期标签有时只在 package.json 声明许可证，后来才补全文。只接受同一仓库两处完全相同的 SPDX 编号。
  // 已有但 GitHub 不认识的许可文件不能用这个办法覆盖。只读 JSON，不安装或运行任何脚本。
  if (!licenseFile && !listed && isHtmlAsset(release.asset)) {
    const manifest = await github.get(`/repos/${repo.full_name}/contents/package.json?ref=${release.commit}`);
    if (manifest?.type === 'file' && manifest.encoding === 'base64' && manifest.content?.length <= 150_000) {
      let declared;
      try { declared = JSON.parse(Buffer.from(manifest.content, 'base64').toString('utf8')).license; } catch {}
      if (typeof declared === 'string') {
        const current = await github.get(`/repos/${repo.full_name}/license?ref=refs/heads/${encodePath(repo.default_branch)}`);
        if (declared === current?.license?.spdx_id) detected = declared;
      }
    }
  }
  // 独立发布分支（如 gh-pages、js13k）常常只放网页产物，许可证文件留在默认分支
  if ((!detected || detected === 'NOASSERTION') && !listed && release.branch) {
    detected = (await github.get(`/repos/${repo.full_name}/license?ref=refs/heads/${encodePath(repo.default_branch)}`))?.license?.spdx_id;
  }
  const license = game?.license?.code ?? detected;
  if (!detected || detected === 'NOASSERTION') problems.push('GitHub 在这个版本里没有认出许可证，请在仓库根目录放一份标准的 LICENSE 全文');
  else if (family(license) !== family(detected)) problems.push(`game.json 写的许可证是 ${license}，GitHub 在这个版本里认出的是 ${detected}`);
  if (!problems.length && !measured) problems.push('试玩后没能读出实测结果，请再试一次');
  report.dir = `${repo.full_name} ${release.tag ?? release.branch ?? release.commit.slice(0, 7)}`;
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
