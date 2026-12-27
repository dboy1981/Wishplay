// 控制台共享业务控制器：供本机 HTTP 服务（apps/service/server.js）与 Cindy 插件后台（worker.cjs）共用。
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pkg from '../../package.json' with { type: 'json' };
import { checkGame } from '../checks/index.js';
import { createGame, findGame, previewGame, templates, tidyIdea } from '../projects/index.js';
import { describePlaytest, playtest } from '../projects/playtest.js';
import { preparePublish } from '../projects/publish.js';
import { createGitHub, localToken } from '../registry/github.js';
import { defaultIndexUrl, prepareFork, searchLibrary } from '../registry/library.js';
import { readUpstreams, versionLabel } from '../upstreams/index.js';
import { getCachedCover, getCachedLibrary } from './cache.js';
import { inspectProjectDir, scanGameDirectories } from './inspect.js';
import { reconcileAll } from './reconcile.js';
import {
  bindProjectRepo,
  defaultProjectsRoot,
  dirKey,
  pruneMissingProjects,
  readStore,
  removeProject,
  resolveNewProjectDir,
  updateSettings,
  upsertProject
} from './store.js';

function safeUpstreams() {
  try {
    return readUpstreams().map(({ id, name, use, repo, license, ...rest }) => ({
      id, name, use, repo, license, version: versionLabel(rest)
    }));
  } catch {
    return [];
  }
}

// 用户在控制台写下创意，交给智能体从头做。创意是用户自己写的，原样带上；其他几样没有填就让智能体决定
function newGamePrompt({ idea, template, title, author, dir }) {
  const wish = tidyIdea(idea);
  if (!wish) throw Error('请先写下你想做什么游戏');
  if (template && !Object.hasOwn(templates, template)) throw Error(`没有这个模板：${template}`);
  if (dir && !path.isAbsolute(dir)) throw Error('请填写新游戏目录的完整路径');
  const oneLine = text => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  let start = '先照创意定玩法，再决定从哪里开始：有玩法和操作都接近的模板就用它，没有就用空白起点 blank。不要为了套模板改掉创意。';
  if (template === 'blank') start = '从空白起点开始，template 传 blank，玩法和画面照创意从零做。';
  else if (template) start = `从模板 ${template} 改起，这是我选的。样本游戏的玩法、地图和画面都照创意换掉。`;
  return [
    '请用如意 Wishplay 把下面的创意做成一个网页小游戏。',
    '',
    `- ${start}`,
    '- 用 project_create 新建，把创意原话一字不改地传给 idea。',
    `- 游戏名：${oneLine(title) || '你来起一个'}。`,
    `- 保存位置：${dir || '不传 dir，存到我的默认作品目录'}。`,
    ...oneLine(author) ? [`- 作者的 GitHub 用户名：${oneLine(author)}。`] : [],
    '- 建好后先读里面的 AGENTS.md 和 design.md。每改好一处就用 playtest 看效果，能玩完一局时用 preview 打开给我玩。',
    '- 不要发布或推送，要公开时先问我。',
    '',
    '创意原话：',
    '',
    wish
  ].join('\n');
}

// 构造给 Agent 的安全提示词：绝不拼入陌生人填写的标题、简介或标签，只用核对过的路径、仓库名和提交号
export function buildAgentPrompt({ dir, intent = 'edit', forkId, forkCommit, forkLicense, ...wanted }) {
  if (intent === 'create') return newGamePrompt({ dir, ...wanted });
  if (intent === 'fork' && forkId) {
    if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(forkId)) {
      throw Error('仓库名格式不对');
    }
    const commitNote = forkCommit && /^[0-9a-f]{40}$/i.test(forkCommit) ? `（锁定提交 ${forkCommit.slice(0, 7)}）` : '';
    const licenseNote = forkLicense ? `，代码许可证 ${forkLicense}` : '';
    const targetNote = dir ? ` 到本地目录 ${dir}` : '';
    return `请用如意 Wishplay 的 library_search 为我准备开源游戏 ${forkId}${commitNote}${licenseNote} 的克隆改版计划${targetNote}，列出命令和许可证提醒，等我确认后再执行。`;
  }
  if (!dir || !path.isAbsolute(dir)) throw Error('请提供游戏目录的完整路径');
  if (intent === 'fix-check') {
    return `请打开本地游戏目录 ${dir}，先运行 publish_check 看有哪些问题，帮我逐项修复后再用 playtest 复测。`;
  }
  if (intent === 'release') {
    return `请打开本地游戏目录 ${dir}，先确认 publish_check 通过，再用 publish_prepare 生成发布/发新版预览清单和封面给我确认，确认前不要公开或推送。`;
  }
  return `请打开本地游戏目录 ${dir}，先读里面的 AGENTS.md，有 design.md 也读，里面有“用户的创意”就以它为准，帮我继续完善这个游戏，改完用 playtest 验证。`;
}

export function createConsoleController({ home, librarySource, fetch = globalThis.fetch, github } = {}) {
  const media = new Map();
  const previews = new Map();
  let lastLibraryGames = [];

  function registerMedia(dataOrFile, type) {
    const id = randomBytes(16).toString('base64url');
    media.set(id, { dataOrFile, type });
    if (media.size > 80) media.delete(media.keys().next().value);
    return id;
  }

  function effectiveLibrarySource() {
    if (librarySource) return librarySource;
    const saved = readStore(home).settings?.librarySource;
    return saved || defaultIndexUrl;
  }

  function syncDefaultRootProjects(store) {
    const root = defaultProjectsRoot(home);
    if (!fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return store;
    const known = new Set(store.projects.map(p => dirKey(p.dir)));
    const dismissed = new Set((store.dismissedDirs ?? []).map(dirKey));
    let current = store;
    try {
      for (const foundDir of scanGameDirectories(root, { maxDepth: 2, maxResults: 50 })) {
        const key = dirKey(foundDir);
        if (known.has(key) || dismissed.has(key)) continue;
        known.add(key);
        current = upsertProject({ dir: foundDir, addedBy: 'scan' }, home).store;
      }
    } catch {
      // 忽略默认目录不可读的情况
    }
    return current;
  }

  async function loadSnapshot({ refresh = false } = {}) {
    const store = syncDefaultRootProjects(readStore(home));
    const lib = await getCachedLibrary({ home, source: effectiveLibrarySource(), refresh, fetch });
    lastLibraryGames = lib.games;
    const inspections = new Map();
    for (const item of store.projects) {
      inspections.set(item.id, inspectProjectDir(item.dir, {
        templateName: item.origin?.kind === 'template' ? item.origin.template : undefined
      }));
    }
    const { projects, library } = reconcileAll({
      storedProjects: store.projects,
      inspections,
      libraryGames: lib.games
    });
    return {
      store,
      defaultRoot: defaultProjectsRoot(home),
      projects,
      library,
      libraryMeta: lib.meta,
      blockedIds: lib.blockedIds,
      rawGames: lib.games
    };
  }

  return {
    registerMedia,

    readMedia(id) {
      const item = media.get(id);
      if (!item) return null;
      try {
        const buffer = Buffer.isBuffer(item.dataOrFile) ? item.dataOrFile : fs.readFileSync(item.dataOrFile);
        return { buffer, type: item.type };
      } catch {
        return null;
      }
    },

    async readCover(commit) {
      if (!lastLibraryGames.length) {
        const lib = await getCachedLibrary({ home, source: effectiveLibrarySource(), refresh: false, fetch });
        lastLibraryGames = lib.games;
      }
      return getCachedCover({
        home,
        commit,
        games: lastLibraryGames,
        source: effectiveLibrarySource(),
        fetch
      });
    },

    async bootstrap({ refresh = false } = {}) {
      const snap = await loadSnapshot({ refresh });
      return {
        version: pkg.version,
        upstreams: safeUpstreams(),
        templates: Object.entries(templates).map(([id, description]) => ({ id, description })),
        settings: snap.store.settings,
        defaultRoot: snap.defaultRoot,
        projects: snap.projects,
        library: {
          items: snap.library,
          total: snap.library.length,
          meta: snap.libraryMeta
        }
      };
    },

    async updateSettings(patch = {}) {
      const { settings, defaultRoot } = updateSettings(patch, home);
      const snap = await loadSnapshot({ refresh: false });
      return { settings, defaultRoot, projects: snap.projects };
    },

    async listProjects() {
      const snap = await loadSnapshot({ refresh: false });
      return { projects: snap.projects };
    },

    async addProject({ dir, scan = 'auto' } = {}) {
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('请填写游戏目录的完整路径');
      const resolved = path.resolve(dir);
      if (!fs.statSync(resolved, { throwIfNoEntry: false })?.isDirectory()) {
        throw Error(`找不到目录：${resolved}`);
      }

      let targets;
      let usedScan = false;
      if (scan === true) {
        targets = scanGameDirectories(resolved);
        usedScan = true;
        if (!targets.length) throw Error(`在这个目录下没有找到包含 game.json 的游戏目录：${resolved}`);
      } else if (scan === 'auto') {
        const hasGameJson = fs.lstatSync(path.join(resolved, 'game.json'), { throwIfNoEntry: false })?.isFile();
        if (hasGameJson) {
          targets = [resolved];
        } else {
          const found = scanGameDirectories(resolved);
          if (found.length) {
            targets = found;
            usedScan = true;
          } else {
            targets = [resolved];
          }
        }
      } else {
        targets = [resolved];
      }

      const added = [];
      const existing = [];
      for (const target of targets) {
        const { project, created } = upsertProject({ dir: target, addedBy: usedScan ? 'scan' : 'manual' }, home);
        if (created) added.push(project.dir);
        else existing.push(project.dir);
      }
      const snap = await loadSnapshot({ refresh: false });
      return { added, existing, projects: snap.projects };
    },

    async removeProject({ id } = {}) {
      if (typeof id !== 'string' || !id) throw Error('缺少作品编号');
      removeProject(id, home);
      const snap = await loadSnapshot({ refresh: false });
      return { projects: snap.projects };
    },

    async pruneMissing() {
      const { removed } = pruneMissingProjects(home);
      const snap = await loadSnapshot({ refresh: false });
      return { removed, projects: snap.projects };
    },

    async bindProjectRepo({ id, repo = null } = {}) {
      if (typeof id !== 'string' || !id) throw Error('缺少作品编号');
      bindProjectRepo(id, repo, home);
      const snap = await loadSnapshot({ refresh: false });
      return {
        project: snap.projects.find(item => item.id === id) ?? null,
        projects: snap.projects
      };
    },

    async createProject({ dir, template = '2d', title, author, idea } = {}) {
      if (typeof title !== 'string' || !title.trim()) throw Error('请填写游戏标题');
      const targetDir = resolveNewProjectDir({ dir, title: title.trim(), home });
      const createdDir = createGame(targetDir, {
        template,
        title: title.trim(),
        idea,
        ...(author?.trim() ? { author: author.trim() } : {})
      });
      const { project } = upsertProject({
        dir: createdDir,
        addedBy: 'create',
        origin: { kind: 'template', template, wishplayVersion: pkg.version }
      }, home);
      const snap = await loadSnapshot({ refresh: false });
      return {
        project: snap.projects.find(item => item.id === project.id) ?? null,
        projects: snap.projects
      };
    },

    async listLibrary({ refresh = false, query = '', device, onlineOnly = false, limit = 50 } = {}) {
      const snap = await loadSnapshot({ refresh: Boolean(refresh) });
      const byId = new Map(snap.library.map(item => [item.id.toLowerCase(), item]));
      const found = searchLibrary(snap.rawGames, {
        query,
        ...(device ? { device } : {}),
        onlineOnly: Boolean(onlineOnly),
        limit: Math.max(1, Math.min(Number(limit) || 50, 50))
      });
      return {
        total: found.total,
        items: found.items.map(item => byId.get(item.id.toLowerCase()) ?? { ...item, myProjectIds: [], forkedProjectIds: [] }),
        meta: snap.libraryMeta
      };
    },

    async prepareFork({ id, dir } = {}) {
      if (typeof id !== 'string' || !id.trim()) throw Error('请指定要改版的游戏仓库，写成 作者/仓库名');
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('请填写克隆目标目录的完整路径');
      const snap = await loadSnapshot({ refresh: false });
      const plan = prepareFork(snap.rawGames, { id: id.trim(), dir, blockedIds: snap.blockedIds });
      return {
        ...plan,
        prompt: buildAgentPrompt({ dir: plan.dir, intent: 'fork', forkId: plan.id, forkCommit: plan.commit, forkLicense: plan.license })
      };
    },

    async runCheck({ dir, cover = false } = {}) {
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('请填写游戏目录的完整路径');
      const { cover: coverBuf, ...report } = await checkGame(dir, { cover: Boolean(cover) });
      const passed = report.results.filter(r => r.status === 'passed').length;
      const failed = report.results.filter(r => r.status === 'failed').length;
      const skipped = report.results.filter(r => r.status === 'skipped').length;
      upsertProject({
        dir,
        addedBy: 'tool',
        lastCheck: {
          at: new Date().toISOString(),
          ok: report.ok,
          passed,
          failed,
          skipped,
          summary: report.summary
        }
      }, home);
      const coverMediaId = coverBuf ? registerMedia(coverBuf, 'image/webp') : null;
      return { ...report, ...(coverMediaId && { coverMediaId }) };
    },

    async runPlaytest({ dir, checkLayout = true, contactSheet = false, checkFps = false, noText = false } = {}) {
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('请填写游戏目录的完整路径');
      const report = await playtest(dir, { checkLayout: Boolean(checkLayout), contactSheet: Boolean(contactSheet), checkFps: Boolean(checkFps), noText: Boolean(noText), seconds: 120 });
      const shots = report.runs.flatMap(({ shots }) => shots).map(({ name, file }) => ({
        name,
        mediaId: registerMedia(file, 'image/jpeg')
      }));
      const sheetMediaId = report.sheet ? registerMedia(report.sheet, 'image/jpeg') : null;
      const text = describePlaytest(report);
      upsertProject({
        dir,
        addedBy: 'tool',
        lastPlaytest: {
          at: new Date().toISOString(),
          ok: report.ok,
          summary: text.split('\n')[0] ?? (report.ok ? '试玩通过' : '试玩发现问题')
        }
      }, home);
      return {
        ok: report.ok,
        text,
        runs: report.runs.map(({ name, screen, ok, problems, layout, fps, noText: noTextInfo, console: logs }) => ({ name, screen, ok, problems, layout, ...(fps && { fps }), ...(noTextInfo && { noText: noTextInfo }), console: logs })),
        shots,
        sheetMediaId
      };
    },

    async runPublishPreview({ dir, repo, tag, web = true, dist } = {}) {
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('请填写游戏目录的完整路径');
      const client = github ?? createGitHub({ token: localToken() });
      const plan = await preparePublish(dir, { repo, tag, web: Boolean(web), ...(dist && { dist }) }, client);
      const coverMediaId = plan.cover ? registerMedia(plan.cover, 'image/webp') : null;
      upsertProject({
        dir,
        addedBy: 'publish',
        repoHint: repo,
        lastPublish: {
          at: new Date().toISOString(),
          repo,
          tag,
          dist: dist || null
        }
      }, home);
      return {
        heading: plan.heading,
        confirm: plan.confirm,
        cwd: plan.cwd ?? null,
        commands: plan.commands,
        next: plan.next ?? '',
        coverMediaId
      };
    },

    async startPreview({ dir } = {}) {
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('请填写游戏目录的完整路径');
      const key = path.resolve(dir);
      findGame(key); // 开着的预览会一直用同一个链接，目录后来没了要在这里说清楚
      let site = previews.get(key);
      if (!site) {
        site = previewGame(key);
        previews.set(key, site);
        site.catch(() => previews.delete(key));
      }
      const { url } = await site;
      upsertProject({ dir: key, addedBy: 'tool', lastOpenedAt: new Date().toISOString() }, home);
      return { url };
    },

    buildAgentPrompt,

    async close() {
      for (const site of await Promise.allSettled(previews.values())) site.value?.close();
      previews.clear();
    }
  };
}
