// 计算本机作品与资源库条目的双向关联、生命周期状态机与血缘关系。
import { isOnline, summarizeGame } from '../registry/library.js';

export const STATUS_META = {
  missing: { label: '目录不存在', tone: 'bad', action: '移除或重新添加目录' },
  'local-only': { label: '仅本地草稿', tone: 'muted', action: '运行发布前检查或试玩' },
  checked: { label: '已通过检查', tone: 'good', action: '准备发布到 GitHub' },
  'published-unlisted': { label: '已准备/待登记', tone: 'accent', action: '核对线上版本并准备登记' },
  'listed-synced': { label: '资源库已上线', tone: 'good', action: '打开线上版或继续迭代' },
  'listed-local-ahead': { label: '本地有更新待发版', tone: 'warn', action: '检查并准备发新版' },
  'listed-offline': { label: '线上校验异常', tone: 'bad', action: '查看原因并修复后重新登记' }
};

function pickTitle(titleMap, fallback) {
  if (titleMap && typeof titleMap === 'object') {
    const zh = Object.keys(titleMap).find(lang => /^zh\b/i.test(lang));
    if (zh && titleMap[zh]) return String(titleMap[zh]);
    if (titleMap.en) return String(titleMap.en);
    const first = Object.values(titleMap).find(Boolean);
    if (first) return String(first);
  }
  return fallback;
}

function resolveLifecycle({ stored, inspection, boundRepo, onlineEntry }) {
  if (!inspection.exists) return 'missing';
  if (onlineEntry) {
    if (!isOnline(onlineEntry)) return 'listed-offline';
    const checkedMs = onlineEntry.measured?.checkedAt ? Date.parse(onlineEntry.measured.checkedAt) : null;
    const headDiffers = Boolean(
      inspection.gitHead &&
      onlineEntry.release?.commit &&
      inspection.gitHead.toLowerCase() !== onlineEntry.release.commit.toLowerCase()
    );
    const mtimeAhead = Boolean(
      !inspection.gitHead &&
      inspection.latestMtimeMs &&
      checkedMs &&
      inspection.latestMtimeMs > checkedMs + 60_000
    );
    return headDiffers || mtimeAhead ? 'listed-local-ahead' : 'listed-synced';
  }
  if (stored.lastPublish?.repo || boundRepo) return 'published-unlisted';
  const checkAtMs = stored.lastCheck?.at ? Date.parse(stored.lastCheck.at) : null;
  if (stored.lastCheck?.ok && (!inspection.latestMtimeMs || !checkAtMs || checkAtMs >= inspection.latestMtimeMs - 1000)) {
    return 'checked';
  }
  return 'local-only';
}

export function reconcileAll({ storedProjects = [], inspections = new Map(), libraryGames = [] } = {}) {
  const byRepo = new Map();
  for (const entry of libraryGames) {
    if (entry?.id) byRepo.set(entry.id.toLowerCase(), entry);
  }

  const myByRepo = new Map();
  const forksByRepo = new Map();

  const projects = storedProjects.map(stored => {
    const inspection = inspections.get(stored.id) ?? {
      exists: false,
      dir: stored.dir,
      name: stored.dir.split(/[\\/]/).filter(Boolean).at(-1) ?? stored.dir,
      game: null,
      gameError: null,
      fileCount: 0,
      latestMtimeMs: null,
      hasPlaytest: false,
      hasCredits: false,
      gitRemoteRepo: null,
      gitHead: null,
      templateDrift: []
    };

    const boundRepo = stored.repoHint || stored.lastPublish?.repo || inspection.gitRemoteRepo || null;
    const onlineEntry = boundRepo ? (byRepo.get(boundRepo.toLowerCase()) ?? null) : null;

    // 弱候选：仅作提示，不自动绑定
    let suggestedRepo = null;
    if (!boundRepo && inspection.game?.publishers?.length) {
      for (const publisher of inspection.game.publishers) {
        const candidate = `${publisher}/${inspection.name}`.toLowerCase();
        const match = byRepo.get(candidate);
        if (match) {
          suggestedRepo = match.id;
          break;
        }
      }
    }

    const status = resolveLifecycle({ stored, inspection, boundRepo, onlineEntry });
    const statusMeta = STATUS_META[status];

    if (boundRepo) {
      const key = boundRepo.toLowerCase();
      if (!myByRepo.has(key)) myByRepo.set(key, []);
      myByRepo.get(key).push(stored.id);
    }

    let upstream = null;
    if (stored.origin?.kind === 'library' && stored.origin.repo) {
      const key = stored.origin.repo.toLowerCase();
      if (!forksByRepo.has(key)) forksByRepo.set(key, []);
      forksByRepo.get(key).push(stored.id);
      const entry = byRepo.get(key) ?? null;
      upstream = {
        id: entry?.id ?? stored.origin.repo,
        commit: stored.origin.commit ?? null,
        license: stored.origin.license ?? entry?.repo?.license ?? null,
        assetsLicense: stored.origin.assetsLicense ?? entry?.authored?.assetsLicense ?? null,
        latestCommit: entry?.release?.commit ?? null,
        hasUpdate: Boolean(entry?.release?.commit && stored.origin.commit && entry.release.commit !== stored.origin.commit),
        inLibrary: Boolean(entry)
      };
    }

    const game = inspection.game;
    const title = pickTitle(game?.title, inspection.name);
    const summary = pickTitle(game?.summary, '');

    return {
      id: stored.id,
      dir: stored.dir,
      name: inspection.name,
      exists: inspection.exists,
      title,
      summary,
      tags: Array.isArray(game?.tags) ? game.tags : [],
      devices: Array.isArray(game?.devices) ? game.devices : [],
      engine: typeof game?.engine === 'string' ? game.engine : null,
      license: game?.license ?? null,
      publishers: Array.isArray(game?.publishers) ? game.publishers : [],
      gameError: inspection.gameError,
      fileCount: inspection.fileCount,
      latestMtimeMs: inspection.latestMtimeMs,
      hasPlaytest: inspection.hasPlaytest,
      hasCredits: inspection.hasCredits,
      addedAt: stored.addedAt,
      addedBy: stored.addedBy,
      lastOpenedAt: stored.lastOpenedAt,
      status,
      statusLabel: statusMeta.label,
      statusTone: statusMeta.tone,
      nextHint: statusMeta.action,
      boundRepo,
      repoHint: stored.repoHint,
      gitRemoteRepo: inspection.gitRemoteRepo,
      gitHead: inspection.gitHead,
      suggestedRepo,
      origin: stored.origin,
      upstream,
      templateDrift: inspection.templateDrift,
      lastCheck: stored.lastCheck,
      lastPlaytest: stored.lastPlaytest,
      lastPublish: stored.lastPublish,
      online: onlineEntry ? {
        ...summarizeGame(onlineEntry),
        checkedAt: onlineEntry.measured?.checkedAt ?? null,
        offlineReason: onlineEntry.offline ?? null
      } : null
    };
  });

  const library = libraryGames.map(entry => {
    const summary = summarizeGame(entry);
    const key = entry.id.toLowerCase();
    return {
      ...summary,
      checkedAt: entry.measured?.checkedAt ?? null,
      offlineReason: entry.offline ?? null,
      myProjectIds: myByRepo.get(key) ?? [],
      forkedProjectIds: forksByRepo.get(key) ?? []
    };
  });

  return { projects, library };
}
