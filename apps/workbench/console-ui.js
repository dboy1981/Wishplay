// 共享控制台前端逻辑：纯 DOM 渲染（禁拼 HTML）、零外部请求，完全通过 bridge 驱动，浏览器壳与 Cindy mainView 共用。

import { genreTabs } from './library-filters.js';

const $ = id => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

function pickTitle(titleMap, fallback = '') {
  if (titleMap && typeof titleMap === 'object') {
    const zh = Object.keys(titleMap).find(lang => /^zh\b/i.test(lang));
    if (zh && titleMap[zh]) return String(titleMap[zh]);
    if (titleMap.en) return String(titleMap.en);
    const first = Object.values(titleMap).find(Boolean);
    if (first) return String(first);
  }
  return fallback;
}

function formatTime(iso) {
  if (!iso) return '未知';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffMin = Math.round((Date.now() - ts) / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.round(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}

// 缩短本地长路径，仅展示最后两段（完整路径保留在 title 浮层提示中）
function compactPath(fullPath) {
  if (!fullPath) return '';
  const parts = fullPath.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return fullPath;
  return `…/${parts.slice(-2).join('/')}`;
}

// 确定性挑选 6 套渐变封面色板之一，避免空白灰框
function artClass(seed, missing = false) {
  if (missing) return 'art-missing';
  let h = 0;
  for (const ch of String(seed || 'wishplay')) h = ((h * 31) + ch.charCodeAt(0)) % 997;
  return `art-${h % 6}`;
}

function glassStatusPill(label, tone) {
  return el('span', { className: 'glass-pill' },
    el('span', { className: `status-dot ${tone || ''}` }),
    label
  );
}

// 新建游戏时，选项里只写是哪类游戏，详细的说明放在下面
const START_LABELS = { '2d': '俯视角收集躲避（2D）', '3d': '平台跳跃（3D）', puzzle: '格子解谜', defense: '塔防', rhythm: '音乐节奏' };
const CHECK_LABELS = { passed: '通过', failed: '没通过', skipped: '没检查' };

export function mountConsole(bridge) {
  if (bridge.host === 'cindy') document.body.classList.add('host-cindy');

  // Cindy 主视图的 WebView 沙箱直接拒绝 target="_blank"（setWindowOpenHandler 返回 deny），
  // 只有普通同帧导航（will-navigate）才会被宿主拦截、确认并用系统浏览器打开，且页面留在原地；
  // 普通浏览器壳保留 target="_blank" 在新标签页打开。
  function externalLink(href, label, className = '') {
    const props = { href, rel: 'noopener noreferrer' };
    if (bridge.host !== 'cindy') props.target = '_blank';
    if (className) props.className = className;
    return el('a', props, label);
  }

  const state = {
    tab: 'projects',
    projectFilter: 'all',
    projectQuery: '',
    libraryFilter: 'all',
    libraryQuery: '',
    projects: [],
    library: [],
    libraryMeta: null,
    templates: [],
    upstreams: [],
    defaultRoot: '',
    settings: {},
    selected: null,
    drawerTab: 'overview',
    lastReportByDir: new Map(),
    lastPlaytestByDir: new Map(),
    lastPublishByDir: new Map(),
    lastForkById: new Map(),
    agentPromptNote: null
  };

  const blobGroups = new Map();
  const coverCache = new Map();

  function releaseGroup(group) {
    for (const url of blobGroups.get(group) ?? []) URL.revokeObjectURL(url);
    blobGroups.set(group, []);
  }

  async function loadMediaImg(mediaId, alt, group) {
    const url = await bridge.getMediaBlobUrl(mediaId);
    if (!url) return null;
    if (!blobGroups.has(group)) blobGroups.set(group, []);
    blobGroups.get(group).push(url);
    return el('img', { src: url, alt, className: 'shot' });
  }

  function buildCoverFrame({ commit, seed, label, missing = false, topLeft = [], bottomRight = [], extraClass = '' }) {
    const box = el('div', { className: `thumb ${artClass(seed, missing)}${extraClass ? ` ${extraClass}` : ''}` },
      el('div', { className: 'thumb-pattern', ariaHidden: 'true' }),
      el('span', { className: 'thumb-mono', ariaHidden: 'true' }, [...(label || '游')][0]?.toUpperCase() || '游')
    );

    const tl = topLeft.filter(Boolean);
    if (tl.length) box.append(el('div', { className: 'thumb-overlay-tl' }, ...tl));
    const br = bottomRight.filter(Boolean);
    if (br.length) box.append(el('div', { className: 'thumb-overlay-br' }, ...br));

    const mountImage = url => {
      if (!url || !box.isConnected) return;
      box.querySelector('.thumb-mono')?.remove();
      box.querySelector('.thumb-pattern')?.remove();
      box.prepend(el('img', { src: url, alt: '', loading: 'lazy' }));
    };

    if (commit) {
      if (coverCache.has(commit)) {
        const cached = coverCache.get(commit);
        if (cached) queueMicrotask(() => mountImage(cached));
      } else {
        bridge.getCoverBlobUrl(commit).then(url => {
          coverCache.set(commit, url);
          mountImage(url);
        }).catch(() => {
          coverCache.set(commit, null);
        });
      }
    }
    return box;
  }

  function notify(message = '') {
    $('notice').textContent = message;
    $('notice').hidden = !message;
  }

  let toastTimer = null;
  function toast(message = '') {
    if (toastTimer) clearTimeout(toastTimer);
    $('toast').textContent = message;
    $('toast').hidden = !message;
    if (message) toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000);
  }

  function copyButton(text, label = '复制') {
    const btn = el('button', { type: 'button', className: 'small secondary' }, label);
    btn.addEventListener('click', async () => {
      await navigator.clipboard?.writeText(text).catch(() => {});
      btn.textContent = '已复制';
      setTimeout(() => { btn.textContent = label; }, 1500);
    });
    return btn;
  }

  function switchTab(tab) {
    if (state.tab !== tab) {
      state.selected = null;
      state.agentPromptNote = null;
    }
    state.tab = tab;
    $('tab-projects').setAttribute('aria-selected', String(tab === 'projects'));
    $('tab-library').setAttribute('aria-selected', String(tab === 'library'));
    $('view-projects').hidden = tab !== 'projects';
    $('view-library').hidden = tab !== 'library';
    renderAll();
  }

  function selectProject(id, drawerTab = 'overview') {
    state.tab = 'projects';
    state.selected = { kind: 'project', id };
    state.drawerTab = drawerTab;
    state.agentPromptNote = null;
    $('tab-projects').setAttribute('aria-selected', 'true');
    $('tab-library').setAttribute('aria-selected', 'false');
    $('view-projects').hidden = false;
    $('view-library').hidden = true;
    renderAll();
  }

  function selectLibrary(id) {
    state.tab = 'library';
    state.selected = { kind: 'library', id };
    state.agentPromptNote = null;
    $('tab-projects').setAttribute('aria-selected', 'false');
    $('tab-library').setAttribute('aria-selected', 'true');
    $('view-projects').hidden = true;
    $('view-library').hidden = false;
    renderAll();
  }

  function closeDrawer() {
    state.selected = null;
    state.agentPromptNote = null;
    renderAll();
  }

  function filteredProjects() {
    const q = state.projectQuery.trim().toLowerCase();
    return state.projects.filter(item => {
      if (state.projectFilter === 'listed' && !item.status.startsWith('listed')) return false;
      if (state.projectFilter === 'attention' && !['listed-local-ahead', 'listed-offline', 'missing'].includes(item.status)) return false;
      if (state.projectFilter === 'local' && !['local-only', 'checked', 'published-unlisted'].includes(item.status)) return false;
      if (!q) return true;
      return [item.title, item.name, item.dir, item.boundRepo, item.engine, ...(item.tags ?? [])]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }

  const genreBar = document.querySelector('.genre-tabs');
  let genres = genreTabs(genreBar, [], '', renderLibrary);

  function filteredLibrary() {
    const q = state.libraryQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const matches = state.library.filter(item => {
      if (state.libraryFilter === 'mine' && !item.myProjectIds?.length && !item.forkedProjectIds?.length) return false;
      if (state.libraryFilter === 'phone' && !item.phone) return false;
      if (state.libraryFilter === 'online' && !item.online) return false;
      if (!tokens.length) return true;
      const hay = [
        item.id,
        ...Object.values(item.title ?? {}),
        ...Object.values(item.summary ?? {}),
        ...(item.tags ?? []),
        item.engine,
        item.license
      ].filter(Boolean).join(' ').toLowerCase();
      return tokens.every(tok => hay.includes(tok));
    });
    return genres.filter(matches, $('library-sort').value);
  }

  function updateTabCounts() {
    $('tab-projects').textContent = `我的作品 ${state.projects.length}`;
    $('tab-library').textContent = `资源库 ${state.library.length}`;
  }

  function renderProjects() {
    const metaBar = $('projects-meta');
    if (metaBar && state.defaultRoot) {
      const changeBtn = el('button', { type: 'button', className: 'small ghost' }, '更改目录');
      changeBtn.addEventListener('click', () => openSettingsDialog());
      metaBar.replaceChildren(
        el('span', { title: state.defaultRoot }, `默认作品目录：${state.defaultRoot}`),
        changeBtn
      );
    }

    const banner = $('missing-banner');
    const missingCount = state.projects.filter(p => !p.exists).length;
    if (missingCount > 0) {
      const pruneBtn = el('button', { type: 'button', className: 'small danger' }, `一键清理 (${missingCount})`);
      pruneBtn.addEventListener('click', async () => {
        pruneBtn.disabled = true;
        try {
          const res = await bridge.pruneMissing();
          state.projects = res.projects;
          if (state.selected?.kind === 'project' && !state.projects.some(p => p.id === state.selected.id)) {
            state.selected = null;
          }
          renderAll();
          toast(`已清理 ${res.removed} 条失效目录记录。`);
        } catch (error) {
          notify(error.message);
        } finally {
          pruneBtn.disabled = false;
        }
      });
      banner.className = 'alert-strip';
      banner.hidden = false;
      banner.replaceChildren(
        el('span', {}, `有 ${missingCount} 个作品对应的本地目录已移动或删除。`),
        pruneBtn
      );
    } else {
      banner.hidden = true;
      banner.replaceChildren();
    }

    const container = $('projects-container');
    const items = filteredProjects();
    if (!state.projects.length) {
      const cardNew = el('button', { type: 'button', className: 'starter-card' },
        el('strong', {}, '新建游戏'),
        el('span', {}, '写下你的创意，交给智能体来做。也可以从能玩的样本或空白开始。')
      );
      cardNew.addEventListener('click', () => openNewDialog());

      const cardImport = el('button', { type: 'button', className: 'starter-card' },
        el('strong', {}, '导入本地作品目录'),
        el('span', {}, '选中单个游戏或工作区父目录，自动识别全部含 game.json 的作品。')
      );
      cardImport.addEventListener('click', () => openAddDialog());

      const cardLib = el('button', { type: 'button', className: 'starter-card' },
        el('strong', {}, '逛开源游戏资源库'),
        el('span', {}, `浏览已收录的 ${state.library.length} 款开源游戏，直玩或锁定提交改版。`)
      );
      cardLib.addEventListener('click', () => switchTab('library'));

      container.replaceChildren(el('div', { className: 'empty-box' },
        el('h2', {}, '开始管理你的网页游戏'),
        el('p', {}, '导入已有作品或新建项目后，控制台会自动与开源资源库对齐发布状态、版本差异和改版血缘。'),
        el('div', { className: 'starter-grid' }, cardNew, cardImport, cardLib)
      ));
      return;
    }

    if (!items.length) {
      container.replaceChildren(el('div', { className: 'empty-box' },
        el('h2', {}, '没有符合条件的作品'),
        el('p', {}, '试试清空搜索词或切换状态筛选。')
      ));
      return;
    }

    const list = el('ul', { className: 'grid' });
    for (const item of items) {
      const isSelected = state.selected?.kind === 'project' && state.selected.id === item.id;
      const thumb = buildCoverFrame({
        commit: item.online?.commit,
        seed: item.id,
        label: item.title,
        missing: !item.exists,
        topLeft: [glassStatusPill(item.statusLabel, item.statusTone)],
        bottomRight: [
          item.engine && el('span', { className: 'glass-pill' }, item.engine.split('@')[0]),
          item.origin?.kind === 'template' && !item.engine && el('span', { className: 'glass-pill' }, item.origin.template)
        ]
      });

      const subText = item.boundRepo ? item.boundRepo : compactPath(item.dir);
      const extraBadges = el('div', { className: 'badges' },
        item.license?.code && el('span', { className: 'badge' }, item.license.code),
        item.origin?.kind === 'library' && el('span', { className: 'badge accent' }, `改自 ${item.origin.repo.split('/')[1]}`),
        item.templateDrift?.length > 0 && el('span', { className: 'badge warn' }, `共用文件可同步 (${item.templateDrift.length})`)
      );

      const footer = el('div', { className: 'card-footer' });
      if (!item.exists) {
        const btnDel = el('button', { type: 'button', className: 'small danger' }, '移出列表');
        btnDel.addEventListener('click', async () => {
          try {
            const res = await bridge.removeProject(item.id);
            state.projects = res.projects;
            if (isSelected) state.selected = null;
            renderAll();
            toast('已移出失效目录记录。');
          } catch (error) {
            notify(error.message);
          }
        });
        const btnDetail = el('button', { type: 'button', className: 'small ghost' }, '详情');
        btnDetail.addEventListener('click', () => selectProject(item.id, 'overview'));
        footer.append(btnDel, el('span', { className: 'spacer' }), btnDetail);
      } else {
        const btnPlay = el('button', { type: 'button', className: 'small tonal' }, '试玩');
        btnPlay.addEventListener('click', () => openPlayDialog(item));

        const btnCheck = el('button', { type: 'button', className: 'small secondary' }, '检查');
        btnCheck.addEventListener('click', () => {
          selectProject(item.id, 'check');
          triggerCheck(item);
        });

        const btnDetail = el('button', { type: 'button', className: 'small ghost' }, isSelected ? '查看中' : '详情');
        btnDetail.addEventListener('click', () => selectProject(item.id, 'overview'));

        footer.append(btnPlay, btnCheck, el('span', { className: 'spacer' }), btnDetail);
      }

      list.append(el('li', { className: `game-card${isSelected ? ' selected' : ''}${!item.exists ? ' is-missing' : ''}` },
        thumb,
        el('div', { className: 'card-body' },
          el('h3', { className: 'card-title', title: item.title }, item.title),
          el('p', { className: 'card-sub', title: item.dir }, subText),
          extraBadges.childNodes.length > 0 && extraBadges
        ),
        footer
      ));
    }
    container.replaceChildren(list);
  }

  function renderLibrary() {
    const metaBox = $('library-meta');
    const meta = state.libraryMeta;
    const statusParts = [];
    if (meta?.fetchedAt) statusParts.push(`索引更新于 ${formatTime(meta.fetchedAt)}${meta.cached ? '（本地缓存）' : ''}`);
    if (meta?.offline) statusParts.push('离线模式');
    if (meta?.error) statusParts.push(meta.error);
    metaBox.replaceChildren(
      el('span', {}, statusParts.join(' · ') || '资源库索引来自公开展示站'),
      el('span', {}, '作者自填文案仅作只读展示')
    );

    const container = $('library-container');
    const items = filteredLibrary();
    if (!items.length) {
      container.replaceChildren(el('div', { className: 'empty-box' },
        el('h2', {}, state.library.length ? '没有匹配的游戏' : '暂时没有加载到资源库条目'),
        el('p', {}, state.library.length ? '换个关键词或筛选条件试试。' : '联网后点击「刷新索引」拉取最新开源游戏目录。')
      ));
      return;
    }

    const list = el('ul', { className: 'grid' });
    for (const item of items) {
      const isSelected = state.selected?.kind === 'library' && state.selected.id === item.id;
      const title = pickTitle(item.title, item.id);
      const summary = pickTitle(item.summary, '');

      const topLeft = [
        item.myProjectIds?.length > 0 && glassStatusPill('我的作品', 'good'),
        item.forkedProjectIds?.length > 0 && glassStatusPill(`已改版 ${item.forkedProjectIds.length}`, 'accent'),
        !item.myProjectIds?.length && !item.forkedProjectIds?.length && glassStatusPill(item.online ? '网页直玩' : '仅下载', item.online ? 'good' : '')
      ];
      const bottomRight = [
        item.phone && el('span', { className: 'glass-pill' }, '手机'),
        item.engine && el('span', { className: 'glass-pill' }, item.engine.split('@')[0])
      ];

      const thumb = buildCoverFrame({
        commit: item.commit,
        seed: item.id,
        label: title,
        topLeft,
        bottomRight
      });

      const badges = el('div', { className: 'badges' },
        item.license && el('span', { className: 'badge' }, item.license),
        item.stars !== null && item.stars !== undefined && el('span', { className: 'badge' }, `★ ${item.stars}`)
      );

      const footer = el('div', { className: 'card-footer' });
      const btnDetail = el('button', { type: 'button', className: 'small tonal' }, isSelected ? '查看中' : '查看 / 改版');
      btnDetail.addEventListener('click', () => selectLibrary(item.id));
      footer.append(btnDetail);

      if (item.online && item.webUrl) {
        footer.append(externalLink(item.webUrl, '直玩', 'link-pill'));
      }
      if (item.myProjectIds?.length) {
        const jump = el('button', { type: 'button', className: 'small ghost' }, '本地版');
        jump.addEventListener('click', () => selectProject(item.myProjectIds[0], 'overview'));
        footer.append(el('span', { className: 'spacer' }), jump);
      }

      list.append(el('li', { className: `game-card${isSelected ? ' selected' : ''}` },
        thumb,
        el('div', { className: 'card-body' },
          el('h3', { className: 'card-title', title }, title),
          summary ? el('p', { className: 'card-desc' }, summary) : el('p', { className: 'card-sub' }, item.id),
          badges.childNodes.length > 0 && badges
        ),
        footer
      ));
    }
    container.replaceChildren(list);
  }

  async function triggerCheck(project) {
    notify();
    state.lastReportByDir.set(project.dir, { loading: true });
    renderDrawer();
    try {
      const report = await bridge.runCheck(project.dir);
      state.lastReportByDir.set(project.dir, { loading: false, data: report });
      await reloadProjectsSilent();
      renderAll();
    } catch (error) {
      state.lastReportByDir.delete(project.dir);
      notify(error.message);
      renderDrawer();
    }
  }

  async function triggerPlaytest(project, { checkLayout, contactSheet, noText }) {
    notify();
    state.lastPlaytestByDir.set(project.dir, { loading: true });
    renderDrawer();
    try {
      const data = await bridge.runPlaytest({ dir: project.dir, checkLayout, contactSheet, noText });
      state.lastPlaytestByDir.set(project.dir, { loading: false, data });
      await reloadProjectsSilent();
      renderAll();
    } catch (error) {
      state.lastPlaytestByDir.delete(project.dir);
      notify(error.message);
      renderDrawer();
    }
  }

  async function triggerPublishPreview(project, { repo, tag, dist, web }) {
    notify();
    state.lastPublishByDir.set(project.dir, { loading: true });
    renderDrawer();
    try {
      const data = await bridge.runPublishPreview({ dir: project.dir, repo, tag, dist: dist || undefined, web });
      state.lastPublishByDir.set(project.dir, { loading: false, data });
      await reloadProjectsSilent();
      renderAll();
    } catch (error) {
      state.lastPublishByDir.delete(project.dir);
      notify(error.message);
      renderDrawer();
    }
  }

  function renderProjectDrawer(project) {
    const drawer = $('drawer');
    const closeBtn = el('button', { type: 'button', className: 'small close' }, '关闭');
    closeBtn.addEventListener('click', closeDrawer);

    const hero = buildCoverFrame({
      commit: project.online?.commit,
      seed: project.id,
      label: project.title,
      missing: !project.exists,
      extraClass: 'drawer-hero',
      topLeft: [glassStatusPill(project.statusLabel, project.statusTone)]
    });

    const btnPlay = el('button', { type: 'button', className: 'small', disabled: !project.exists }, '本机试玩');
    btnPlay.addEventListener('click', () => openPlayDialog(project));

    const btnAgent = el('button', { type: 'button', className: 'small tonal', disabled: !project.exists },
      bridge.capabilities.openInAgent ? '交给 Agent 改' : '复制 Agent 指令');
    btnAgent.addEventListener('click', async () => {
      notify();
      try {
        const res = await bridge.openProjectInAgent({ dir: project.dir, intent: 'edit' });
        toast(res.message);
        if (res.prompt) {
          state.agentPromptNote = res.prompt;
          renderDrawer();
        }
      } catch (error) {
        notify(error.message);
      }
    });

    const btnRemove = el('button', { type: 'button', className: 'small ghost' }, '移出列表');
    btnRemove.addEventListener('click', async () => {
      try {
        const res = await bridge.removeProject(project.id);
        state.projects = res.projects;
        closeDrawer();
        toast('已从控制台列表移出（磁盘文件保留未动）。');
      } catch (error) {
        notify(error.message);
      }
    });

    const subtabs = el('div', { className: 'subtabs', role: 'tablist', ariaLabel: '作品详情分区' });
    for (const [key, label] of [['overview', '概览与关联'], ['check', '发布前检查'], ['playtest', '试玩截图'], ['publish', '发布预览']]) {
      const btn = el('button', {
        type: 'button',
        className: 'pill',
        role: 'tab',
        ariaPressed: String(state.drawerTab === key)
      }, label);
      btn.addEventListener('click', () => {
        state.drawerTab = key;
        renderDrawer();
      });
      subtabs.append(btn);
    }

    const body = el('div');

    if (state.agentPromptNote) {
      body.append(el('div', { className: 'block' },
        el('h3', {}, '给智能体的安全指令'),
        el('pre', { className: 'log' }, state.agentPromptNote),
        copyButton(state.agentPromptNote, '再次复制')
      ));
    }

    if (state.drawerTab === 'overview') {
      body.append(el('div', { className: 'spec-grid' },
        el('div', { className: 'spec-item' }, el('small', {}, '引擎'), el('strong', {}, project.engine || '无引擎 / 原生')),
        el('div', { className: 'spec-item' }, el('small', {}, '许可证'), el('strong', {}, project.license ? `${project.license.code} / ${project.license.assets}` : '未填写')),
        el('div', { className: 'spec-item' }, el('small', {}, '公开文件'), el('strong', {}, `${project.fileCount} 个`)),
        el('div', { className: 'spec-item' }, el('small', {}, '自动试玩剧本'), el('strong', {}, project.hasPlaytest ? '已有 playtest.json' : '尚未编写'))
      ));

      const relBlock = el('div', { className: 'block' },
        el('h3', {}, '线上资源库关联'),
        el('p', {}, `建议下一步：${project.nextHint}`)
      );
      if (project.online) {
        const jumpLib = el('button', { type: 'button', className: 'small secondary' }, '在资源库中查看');
        jumpLib.addEventListener('click', () => selectLibrary(project.online.id));
        const linkRow = el('div', { className: 'row my-sm' },
          jumpLib,
          project.online.webUrl && externalLink(project.online.webUrl, '线上网页版', 'link-pill accent'),
          externalLink(project.online.pageUrl, '展示站', 'link-pill')
        );
        relBlock.append(
          el('p', {}, `条目 ${project.online.id}${project.online.tag ? ` (${project.online.tag})` : ''} · 复查于 ${formatTime(project.online.checkedAt)}`),
          project.online.offlineReason && el('p', { className: 'failed' }, `线上异常原因：${project.online.offlineReason}`),
          linkRow
        );
      } else if (project.suggestedRepo) {
        const acceptBtn = el('button', { type: 'button', className: 'small tonal' }, `关联到 ${project.suggestedRepo}`);
        acceptBtn.addEventListener('click', async () => {
          try {
            const res = await bridge.bindProjectRepo(project.id, project.suggestedRepo);
            state.projects = res.projects;
            toast(`已关联线上条目 ${project.suggestedRepo}`);
            renderAll();
          } catch (error) {
            notify(error.message);
          }
        });
        relBlock.append(el('p', {}, `发现疑似对应的资源库条目：${project.suggestedRepo}`), acceptBtn);
      }

      const repoInput = el('input', {
        id: 'bind-repo-input',
        value: project.boundRepo ?? '',
        placeholder: '作者/仓库名，留空解绑',
        autocomplete: 'off',
        spellcheck: false
      });
      const bindForm = el('form', { className: 'row mt-sm' },
        el('div', { className: 'field mb-0' },
          el('label', { htmlFor: 'bind-repo-input' }, '绑定的 GitHub 仓库'),
          repoInput
        ),
        el('button', { type: 'submit', className: 'small secondary' }, '保存关联')
      );
      bindForm.addEventListener('submit', async e => {
        e.preventDefault();
        notify();
        try {
          const val = repoInput.value.trim() || null;
          const res = await bridge.bindProjectRepo(project.id, val);
          state.projects = res.projects;
          toast(val ? `已绑定仓库 ${val}` : '已取消仓库绑定');
          renderAll();
        } catch (error) {
          notify(error.message);
        }
      });
      relBlock.append(bindForm);
      body.append(relBlock);

      if (project.upstream || project.origin) {
        const originBlock = el('div', { className: 'block' }, el('h3', {}, '血缘与来源'));
        if (project.upstream) {
          originBlock.append(el('p', {}, `改版自 ${project.upstream.id}（锁定提交 ${(project.upstream.commit ?? '').slice(0, 7) || '未知'} · ${project.upstream.license ?? '未知'}）`));
          if (project.upstream.hasUpdate) {
            originBlock.append(el('p', { className: 'badge warn' }, `上游已更新到 ${project.upstream.latestCommit.slice(0, 7)}`));
          }
          if (project.upstream.inLibrary) {
            const goUp = el('button', { type: 'button', className: 'small secondary' }, '查看上游条目');
            goUp.addEventListener('click', () => selectLibrary(project.upstream.id));
            originBlock.append(goUp);
          }
        } else if (project.origin?.kind === 'template') {
          const from = project.origin.template === 'blank' ? '从空白起点创建' : `基于内置模板「${project.origin.template}」创建`;
          originBlock.append(el('p', {}, `${from}（Wishplay v${project.origin.wishplayVersion ?? '?'}）`));
        }
        body.append(originBlock);
      }

      if (project.templateDrift?.length) {
        body.append(el('div', { className: 'block' },
          el('h3', {}, `模板共用文件提示（${project.templateDrift.length} 项）`),
          el('p', {}, '以下文件与当前内置模板不同，仅作只读参考：'),
          el('pre', { className: 'log' }, project.templateDrift.join('\n'))
        ));
      }

      if (project.lastCheck || project.lastPlaytest || project.gameError) {
        body.append(el('div', { className: 'block' },
          el('h3', {}, '最近记录'),
          project.lastCheck && el('p', {}, `检查（${formatTime(project.lastCheck.at)}）：${project.lastCheck.summary}`),
          project.lastPlaytest && el('p', {}, `试玩（${formatTime(project.lastPlaytest.at)}）：${project.lastPlaytest.summary}`),
          project.gameError && el('p', { className: 'failed' }, `名片异常：${project.gameError}`)
        ));
      }
    }

    if (state.drawerTab === 'check') {
      const runBtn = el('button', { type: 'button', className: 'small', disabled: !project.exists }, '运行发布前检查');
      const cached = state.lastReportByDir.get(project.dir);
      if (cached?.loading) runBtn.disabled = true;
      runBtn.addEventListener('click', () => triggerCheck(project));
      const reportBox = el('div', { id: 'report', ariaLive: 'polite' });
      if (cached?.loading) {
        reportBox.append(el('p', { className: 'summary' }, '正在断网检查并试玩几秒……'));
      } else if (cached?.data) {
        const { ok, summary, results } = cached.data;
        reportBox.append(
          el('p', { className: ok ? 'summary passed' : 'summary failed' }, summary),
          el('ul', { className: 'report-list' }, ...results.map(({ title, status, problems, notes = [] }) => el('li', {},
            el('span', { className: `status ${status}` }, CHECK_LABELS[status] ?? status),
            el('div', {}, title, ...problems.map(p => el('small', {}, p)), ...notes.map(note => el('small', {}, `提醒：${note}`)))
          )))
        );
      } else if (project.lastCheck) {
        reportBox.append(el('p', { className: 'summary' }, `上次检查：${project.lastCheck.summary}`));
      }
      body.append(el('div', { className: 'block' },
        el('h3', {}, '9 项断网发布前检查'),
        el('p', {}, '在断网沙箱浏览器里核对画面、报错、外链、密钥、许可证与路径安全。'),
        runBtn,
        reportBox
      ));
    }

    if (state.drawerTab === 'playtest') {
      const layoutCb = el('input', { id: 'pt-layout', type: 'checkbox', checked: true });
      const sheetCb = el('input', { id: 'pt-sheet', type: 'checkbox' });
      const noTextCb = el('input', { id: 'pt-notext', type: 'checkbox' });
      const runBtn = el('button', { type: 'submit', className: 'small', disabled: !project.exists }, '运行试玩审阅');
      const cached = state.lastPlaytestByDir.get(project.dir);
      if (cached?.loading) runBtn.disabled = true;

      const form = el('form', { id: 'playtest' },
        el('div', { className: 'checks' },
          el('label', { className: 'inline' }, layoutCb, '检查文字和按钮出界/重叠'),
          el('label', { className: 'inline' }, sheetCb, '合成一张拼图'),
          el('label', { className: 'inline' }, noTextCb, '无字截图（隐去文字查可读性）')
        ),
        runBtn
      );
      form.addEventListener('submit', e => {
        e.preventDefault();
        triggerPlaytest(project, { checkLayout: layoutCb.checked, contactSheet: sheetCb.checked, noText: noTextCb.checked });
      });

      const out = el('div', { id: 'playtest-out', ariaLive: 'polite' });
      if (cached?.loading) {
        out.append(el('p', { className: 'summary' }, '正在断网试玩并截图……'));
      } else if (cached?.data) {
        const data = cached.data;
        out.append(
          el('p', { className: data.ok ? 'summary passed' : 'summary failed' }, data.ok ? '试玩通过' : '试玩发现问题'),
          el('pre', { className: 'log' }, data.text)
        );
        const mediaWrap = el('div');
        out.append(mediaWrap);
        (async () => {
          releaseGroup('playtest');
          const buildGallery = async () => {
            const grid = el('div', { className: 'gallery' });
            for (const { name, mediaId } of data.shots) {
              const img = await loadMediaImg(mediaId, name, 'playtest');
              if (img) grid.append(el('figure', { className: 'card' }, img, el('figcaption', {}, name)));
            }
            return grid;
          };
          const nodes = [];
          if (data.sheetMediaId) {
            const img = await loadMediaImg(data.sheetMediaId, '试玩拼图', 'playtest');
            if (img) nodes.push(el('figure', { className: 'card' }, img, el('figcaption', {}, '试玩拼图')));
            if (data.shots.length) {
              nodes.push(el('details', { className: 'more' },
                el('summary', {}, `展开全部 ${data.shots.length} 张单张截图`),
                await buildGallery()
              ));
            }
          } else if (data.shots.length) {
            nodes.push(await buildGallery());
          }
          if (mediaWrap.isConnected) mediaWrap.replaceChildren(...nodes);
        })();
      }
      body.append(el('div', { className: 'block' },
        el('h3', {}, '试玩与截图审阅'),
        el('p', {}, '照 tests/playtest.json（没有则电脑和手机各看一眼）自动试玩并看截图。'),
        form,
        out
      ));
    }

    if (state.drawerTab === 'publish') {
      const repoInput = el('input', {
        id: 'pub-repo',
        required: true,
        value: project.boundRepo ?? project.lastPublish?.repo ?? '',
        placeholder: '作者/仓库名，例如 lamp/my-game',
        autocomplete: 'off',
        spellcheck: false
      });
      const tagInput = el('input', {
        id: 'pub-tag',
        required: true,
        value: project.lastPublish?.tag ?? 'v1.0.0',
        placeholder: '例如 v1.0.0',
        autocomplete: 'off',
        spellcheck: false
      });
      const distInput = el('input', {
        id: 'pub-dist',
        value: project.lastPublish?.dist ?? '',
        placeholder: '如 dist，免构建项目留空',
        autocomplete: 'off',
        spellcheck: false
      });
      const webCb = el('input', { id: 'pub-web', type: 'checkbox', checked: true });
      const runBtn = el('button', { type: 'submit', className: 'small', disabled: !project.exists }, '生成发布确认预览');
      const cached = state.lastPublishByDir.get(project.dir);
      if (cached?.loading) runBtn.disabled = true;

      const form = el('form', { id: 'publish' },
        el('div', { className: 'field' }, el('label', { htmlFor: 'pub-repo' }, 'GitHub 仓库'), repoInput),
        el('div', { className: 'field' }, el('label', { htmlFor: 'pub-tag' }, '版本号'), tagInput),
        el('div', { className: 'field' }, el('label', { htmlFor: 'pub-dist' }, '构建产物目录（可选）'), distInput),
        el('div', { className: 'checks' }, el('label', { className: 'inline' }, webCb, '用 GitHub Pages 开启网页版')),
        runBtn
      );
      form.addEventListener('submit', e => {
        e.preventDefault();
        triggerPublishPreview(project, {
          repo: repoInput.value.trim(),
          tag: tagInput.value.trim(),
          dist: distInput.value.trim(),
          web: webCb.checked
        });
      });

      const out = el('div', { id: 'publish-out', ariaLive: 'polite' });
      if (cached?.loading) {
        out.append(el('p', { className: 'summary' }, '正在只读核对本地与 GitHub 状态……'));
      } else if (cached?.data) {
        const data = cached.data;
        out.append(el('p', { className: 'summary' }, data.heading));
        const coverSlot = el('div');
        out.append(coverSlot);
        if (data.coverMediaId) {
          (async () => {
            releaseGroup('publish');
            const img = await loadMediaImg(data.coverMediaId, '游戏封面', 'publish');
            if (img && coverSlot.isConnected) {
              coverSlot.replaceChildren(el('figure', { className: 'card' }, img, el('figcaption', {}, '自动截取的封面')));
            }
          })();
        }
        if (data.confirm.length) {
          out.append(el('ul', { className: 'report-list' }, ...data.confirm.map(line => el('li', {}, el('div', {}, line)))));
        }
        if (data.commands.length) {
          const cmdText = [data.cwd ? `cd ${JSON.stringify(data.cwd)}` : '', ...data.commands].filter(Boolean).join('\n');
          out.append(el('pre', { className: 'log' }, cmdText), copyButton(cmdText, '复制待执行命令'));
        }
        if (data.next) out.append(el('p', {}, data.next));
      }

      body.append(el('div', { className: 'block' },
        el('h3', {}, '发布 / 发新版确认预览（只读）'),
        el('p', {}, '只核对 GitHub 与本地文件，不会公开任何内容。确认无误后再运行列出的命令。'),
        form,
        out
      ));
    }

    drawer.replaceChildren(
      el('div', { className: 'drawer-head' }, el('h2', {}, project.title), closeBtn),
      hero,
      el('p', { className: 'drawer-path' }, project.dir),
      el('div', { className: 'drawer-actions' }, btnPlay, btnAgent, btnRemove),
      subtabs,
      body
    );
  }

  function renderLibraryDrawer(item) {
    const drawer = $('drawer');
    const title = pickTitle(item.title, item.id);
    const summary = pickTitle(item.summary, '');
    const closeBtn = el('button', { type: 'button', className: 'small close' }, '关闭');
    closeBtn.addEventListener('click', closeDrawer);

    const hero = buildCoverFrame({
      commit: item.commit,
      seed: item.id,
      label: title,
      extraClass: 'drawer-hero',
      topLeft: [glassStatusPill(item.online ? '网页直玩' : '仅下载', item.online ? 'good' : '')],
      bottomRight: [item.phone && el('span', { className: 'glass-pill' }, '支持手机')]
    });

    const links = el('div', { className: 'drawer-actions' },
      item.online && item.webUrl && externalLink(item.webUrl, '打开网页直玩', 'link-pill accent'),
      externalLink(item.pageUrl, '展示站详情', 'link-pill'),
      externalLink(item.repoUrl, 'GitHub 仓库', 'link-pill')
    );

    const relatedIds = [...new Set([...(item.myProjectIds ?? []), ...(item.forkedProjectIds ?? [])])];
    const relatedBlock = relatedIds.length ? el('div', { className: 'block' },
      el('h3', {}, '已关联的本地作品'),
      ...relatedIds.map(pid => {
        const proj = state.projects.find(p => p.id === pid);
        if (!proj) return null;
        const btn = el('button', { type: 'button', className: 'small secondary chip-btn' },
          `${proj.title}（${proj.statusLabel}）`);
        btn.addEventListener('click', () => selectProject(proj.id, 'overview'));
        return btn;
      })
    ) : null;

    const repoName = item.id.split('/')[1] ?? 'game';
    const defaultForkPath = state.defaultRoot
      ? `${state.defaultRoot.replace(/[\\/]+$/, '')}${state.defaultRoot.includes('\\') ? '\\' : '/'}${repoName}`
      : '';
    const forkInput = el('input', {
      id: 'fork-dir-input',
      required: true,
      value: defaultForkPath,
      placeholder: defaultForkPath || `/Users/you/Wishplay/${repoName}`,
      autocomplete: 'off',
      spellcheck: false
    });
    const pickForkBtn = bridge.capabilities.pickDirectory ? el('button', { type: 'button', className: 'small secondary' }, '选父目录') : null;
    pickForkBtn?.addEventListener('click', async () => {
      const picked = await bridge.pickDirectory('选择存放改版游戏的父目录');
      if (picked?.ok && picked.path) {
        const sep = picked.path.includes('\\') ? '\\' : '/';
        forkInput.value = `${picked.path.replace(/[\\/]+$/, '')}${sep}${item.id.split('/')[1] ?? 'game'}`;
      }
    });

    const forkOut = el('div');
    const cachedFork = state.lastForkById.get(item.id);
    if (cachedFork) {
      const allCmds = [...cachedFork.commands, `# 如需在自己账号下建 fork：\n${cachedFork.forkCommand}`].join('\n');
      const agentForkBtn = el('button', { type: 'button', className: 'small tonal' },
        bridge.capabilities.openInAgent ? '交给 Agent 确认并改版' : '复制改版指令');
      agentForkBtn.addEventListener('click', async () => {
        try {
          const res = await bridge.openProjectInAgent({
            dir: cachedFork.dir,
            intent: 'fork',
            forkId: cachedFork.id,
            forkCommit: cachedFork.commit,
            forkLicense: cachedFork.license
          });
          toast(res.message);
        } catch (error) {
          notify(error.message);
        }
      });
      forkOut.append(
        el('p', { className: 'summary' }, `已备好锁定提交 ${cachedFork.commit.slice(0, 7)} 的克隆命令（尚未执行）`),
        el('pre', { className: 'log' }, allCmds),
        el('div', { className: 'drawer-actions' }, copyButton(allCmds, '复制命令'), agentForkBtn),
        el('p', {}, cachedFork.note)
      );
    }

    const forkForm = el('form', {},
      el('div', { className: 'field' },
        el('label', { htmlFor: 'fork-dir-input' }, '克隆到本地新目录的完整路径'),
        el('div', { className: 'row' }, forkInput, pickForkBtn)
      ),
      el('button', { type: 'submit', className: 'small' }, '生成改版准备清单')
    );
    forkForm.addEventListener('submit', async e => {
      e.preventDefault();
      notify();
      try {
        const plan = await bridge.prepareFork(item.id, forkInput.value.trim());
        state.lastForkById.set(item.id, plan);
        renderDrawer();
      } catch (error) {
        notify(error.message);
      }
    });

    drawer.replaceChildren(...[
      el('div', { className: 'drawer-head' }, el('h2', {}, title), closeBtn),
      hero,
      el('p', { className: 'drawer-path' }, item.id),
      el('div', { className: 'data-banner' }, '标题、简介与标签来自原作者仓库，仅作阅读展示，不会拼入执行命令。'),
      summary && el('p', { className: 'mb-sm' }, summary),
      el('div', { className: 'spec-grid' },
        el('div', { className: 'spec-item' }, el('small', {}, '引擎'), el('strong', {}, item.engine || '原生 / 未知')),
        el('div', { className: 'spec-item' }, el('small', {}, '许可证'), el('strong', {}, [item.license, item.assetsLicense].filter(Boolean).join(' / ') || '未知')),
        el('div', { className: 'spec-item' }, el('small', {}, '锁定提交'), el('strong', {}, item.commit ? item.commit.slice(0, 10) : '未知')),
        el('div', { className: 'spec-item' }, el('small', {}, '星标'), el('strong', {}, item.stars !== null && item.stars !== undefined ? `★ ${item.stars}` : '—'))
      ),
      links,
      relatedBlock,
      el('div', { className: 'block' },
        el('h3', {}, '以此游戏为底子改版（Fork）'),
        el('p', {}, '按登记库核对过的锁定提交生成克隆命令，经你确认后再运行。'),
        forkForm,
        forkOut
      )
    ].filter(Boolean)); // 没有的那几块不能传进去，会显示成 null
  }

  function renderDrawer() {
    const workspace = $('workspace');
    const drawer = $('drawer');
    if (!state.selected) {
      drawer.hidden = true;
      workspace.classList.remove('has-drawer');
      return;
    }
    if (state.selected.kind === 'project') {
      const project = state.projects.find(p => p.id === state.selected.id);
      if (!project) {
        drawer.hidden = true;
        workspace.classList.remove('has-drawer');
        return;
      }
      drawer.hidden = false;
      workspace.classList.add('has-drawer');
      renderProjectDrawer(project);
      return;
    }
    const item = state.library.find(g => g.id === state.selected.id);
    if (!item) {
      drawer.hidden = true;
      workspace.classList.remove('has-drawer');
      return;
    }
    drawer.hidden = false;
    workspace.classList.add('has-drawer');
    renderLibraryDrawer(item);
  }

  function renderUpstreams() {
    $('tools').replaceChildren(...state.upstreams.map(({ name, use, repo, license, version }) => el('li', {},
      el('div', {},
        externalLink(`https://github.com/${repo}`, name),
        el('small', {}, use)
      ),
      el('small', { className: 'text-right' }, version, el('br'), license)
    )));
  }

  function renderAll() {
    updateTabCounts();
    renderProjects();
    renderLibrary();
    renderDrawer();
  }

  async function reloadProjectsSilent() {
    try {
      const res = await bridge.listProjects();
      state.projects = res.projects;
    } catch {
      // ignore
    }
  }

  async function refreshAll(forceLibrary = false) {
    notify();
    try {
      const data = await bridge.getBootstrap({ refresh: forceLibrary });
      $('version').textContent = `v${data.version}`;
      state.upstreams = data.upstreams ?? [];
      state.templates = data.templates ?? [];
      state.defaultRoot = data.defaultRoot ?? '';
      state.settings = data.settings ?? {};
      state.projects = data.projects ?? [];
      state.library = data.library?.items ?? [];
      state.libraryMeta = data.library?.meta ?? null;
      genres = genreTabs(genreBar, state.library, genres.value, renderLibrary);

      renderStarts();
      renderUpstreams();
      renderAll();
    } catch (error) {
      notify(error.message);
    }
  }

  // 试玩就在当前页面的弹窗里。游戏在自己的端口上，和控制台不同源，读不到这里的口令和数据；
  // sandbox 再拦住它把整个控制台跳走、弹新窗口和下载
  let playing = null;

  function playStatus(message = '') {
    $('play-status').textContent = message;
    $('play-status').hidden = !message;
  }

  async function loadPlay() {
    const current = playing;
    $('play-stage').replaceChildren();
    $('btn-play-restart').disabled = true;
    $('btn-play-elsewhere').disabled = true;
    playStatus('正在打开…');
    try {
      // 每次都重新要链接：后台闲置太久会停，再要一次就会重新启动
      const { url } = await bridge.startPreview(current.dir);
      if (playing !== current) return; // 等的时候已经关掉，或者换了别的游戏
      current.url = url;
      // focus-without-user-activation：让游戏能自己选中「开始」按钮，和单独打开时一样按回车就开局
      const frame = el('iframe', { title: `试玩：${current.title}`, allow: 'autoplay; gamepad; fullscreen; focus-without-user-activation' });
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock');
      $('play-stage').replaceChildren(frame);
      // 先把键盘交给游戏框，再载入游戏，不用先点一下就能玩。载入以后不能再聚焦，会把游戏自己选中的按钮清掉
      frame.focus();
      frame.addEventListener('load', () => {
        if (playing === current) playStatus();
      });
      frame.src = url;
      $('btn-play-elsewhere').disabled = false;
    } catch (error) {
      if (playing === current) playStatus(error.message);
    } finally {
      if (playing === current) $('btn-play-restart').disabled = false;
    }
  }

  function openPlayDialog({ dir, title }) {
    notify();
    playing = { dir, title };
    $('dialog-play-title').textContent = title;
    $('dialog-play').showModal();
    loadPlay();
  }

  $('btn-play-elsewhere').textContent = bridge.previewElsewhereLabel;
  $('btn-play-restart').addEventListener('click', loadPlay);
  $('btn-play-elsewhere').addEventListener('click', async () => {
    const current = playing;
    try {
      const { ok, message } = await bridge.openPreviewElsewhere(current);
      if (playing !== current) return;
      if (!ok) {
        playStatus(message);
        return;
      }
      $('dialog-play').close();
      toast(message);
    } catch (error) {
      if (playing === current) playStatus(error.message);
    }
  });
  // 关掉就拆掉游戏页面，声音跟着停
  $('dialog-play').addEventListener('close', () => {
    playing = null;
    $('play-stage').replaceChildren();
    playStatus();
  });

  // 新建游戏从哪里开始。默认不选，让智能体照创意决定
  function renderStarts() {
    const select = $('new-template');
    const chosen = select.value;
    const option = ({ id, description }) => el('option', { value: id }, START_LABELS[id] ?? description);
    select.replaceChildren(
      el('option', { value: '' }, '让智能体照创意决定（推荐）'),
      ...state.templates.filter(({ id }) => id === 'blank').map(({ id }) => el('option', { value: id }, '空白开始')),
      el('optgroup', { label: '从一个能玩的样本改起' }, ...state.templates.filter(({ id }) => id !== 'blank').map(option))
    );
    select.value = chosen;
    updateNewForm();
  }

  // 写了创意就交给智能体；没写创意但选了从哪里开始，就直接建好
  const wantsAgent = () => Boolean($('new-idea').value.trim()) || !$('new-template').value;

  function updateNewForm() {
    const start = $('new-template').value;
    const agent = wantsAgent();
    $('new-template-hint').textContent = {
      '': '智能体先定玩法，再看有没有合适的样本，没有就从空白做。',
      blank: '只有操作、面板和手机适配，玩法和画面从零做。'
    }[start] ?? `${state.templates.find(({ id }) => id === start)?.description ?? ''}。${agent ? '智能体会照你的创意，换掉里面的玩法和画面。' : '没写创意，会直接建好这个样本，马上能玩。'}`;
    $('new-idea').required = !start;
    $('new-title').required = !agent;
    $('new-title-label').textContent = agent ? '游戏名称（可选，不填就由智能体起）' : '游戏名称';
    $('btn-submit-new').textContent = !agent
      ? (start === 'blank' ? '创建空白游戏' : '创建样本游戏')
      : (bridge.capabilities.openInAgent ? '交给智能体制作' : '复制给智能体');
  }

  function newGameError(message = '') {
    $('new-error').textContent = message;
    $('new-error').hidden = !message;
  }

  // 指令已经复制，或者要用户自己复制：留在弹窗里，看得见也能再复制
  function showHandoff({ message, prompt }) {
    const back = el('button', { type: 'button', className: 'small secondary' }, '返回修改');
    back.addEventListener('click', hideHandoff);
    const done = el('button', { type: 'button', className: 'small' }, '完成');
    done.addEventListener('click', () => $('dialog-new').close());
    $('new-handoff').replaceChildren(
      el('p', { role: 'status' }, message),
      el('pre', { className: 'log', tabIndex: 0 }, prompt),
      el('p', { className: 'dialog-hint' }, '智能体建好以后，在「我的作品」里点「刷新」就能看到。'),
      el('div', { className: 'row' }, done, copyButton(prompt, '再次复制'), back)
    );
    $('form-new-game').hidden = true;
    $('new-handoff').hidden = false;
    done.focus();
  }

  function hideHandoff() {
    $('new-handoff').hidden = true;
    $('new-handoff').replaceChildren();
    $('form-new-game').hidden = false;
  }

  function resetNewForm() {
    $('form-new-game').reset();
    newGameError();
    updateNewForm();
  }

  function openNewDialog() {
    $('btn-pick-new-dir').hidden = !bridge.capabilities.pickDirectory;
    $('new-dir').placeholder = state.defaultRoot ? `留空保存到 ${state.defaultRoot}/<游戏名>` : '留空保存到默认作品目录';
    newGameError();
    updateNewForm();
    $('dialog-new').showModal();
    $('new-idea').focus(); // 不然停在「关闭」上
  }

  function openAddDialog() {
    $('pick-add-wrap').hidden = !bridge.capabilities.pickDirectory;
    $('dialog-add').showModal();
  }

  function openSettingsDialog() {
    $('pick-root-wrap').hidden = !bridge.capabilities.pickDirectory;
    $('settings-root').value = state.settings?.defaultRoot ?? state.defaultRoot ?? '';
    $('dialog-settings').showModal();
  }

  $('tab-projects').addEventListener('click', () => switchTab('projects'));
  $('tab-library').addEventListener('click', () => switchTab('library'));
  $('btn-new-game').addEventListener('click', openNewDialog);
  $('btn-add-dir').addEventListener('click', openAddDialog);

  for (const btn of document.querySelectorAll('[data-close-dialog]')) {
    btn.addEventListener('click', () => btn.closest('dialog')?.close());
  }

  $('project-search').addEventListener('input', e => {
    state.projectQuery = e.target.value;
    renderProjects();
  });
  for (const btn of document.querySelectorAll('[data-project-filter]')) {
    btn.addEventListener('click', () => {
      state.projectFilter = btn.dataset.projectFilter;
      for (const other of document.querySelectorAll('[data-project-filter]')) {
        other.setAttribute('aria-pressed', String(other === btn));
      }
      renderProjects();
    });
  }
  $('btn-refresh-projects').addEventListener('click', () => refreshAll(false));

  $('library-sort').addEventListener('change', renderLibrary);
  $('library-search').addEventListener('input', e => {
    state.libraryQuery = e.target.value;
    renderLibrary();
  });
  for (const btn of document.querySelectorAll('[data-library-filter]')) {
    btn.addEventListener('click', () => {
      state.libraryFilter = btn.dataset.libraryFilter;
      for (const other of document.querySelectorAll('[data-library-filter]')) {
        other.setAttribute('aria-pressed', String(other === btn));
      }
      renderLibrary();
    });
  }
  $('btn-refresh-library').addEventListener('click', async () => {
    const btn = $('btn-refresh-library');
    btn.disabled = true;
    try {
      await refreshAll(true);
      toast('资源库索引已刷新。');
    } finally {
      btn.disabled = false;
    }
  });

  $('btn-pick-new-dir').addEventListener('click', async () => {
    const picked = await bridge.pickDirectory('选择新游戏存放的父目录');
    if (picked?.ok && picked.path) {
      const sep = picked.path.includes('\\') ? '\\' : '/';
      const slug = ($('new-title').value.trim() || 'my-game').replace(/[\\/:*?"<>|\s]+/g, '-');
      $('new-dir').value = `${picked.path.replace(/[\\/]+$/, '')}${sep}${slug}`;
    }
  });

  $('btn-pick-add-dir').addEventListener('click', async () => {
    const picked = await bridge.pickDirectory('选择游戏目录或存放多个游戏的父目录');
    if (picked?.ok && picked.path) $('add-dir').value = picked.path;
  });

  $('btn-pick-root').addEventListener('click', async () => {
    const picked = await bridge.pickDirectory('选择默认作品目录');
    if (picked?.ok && picked.path) $('settings-root').value = picked.path;
  });

  $('btn-reset-root').addEventListener('click', async () => {
    notify();
    try {
      const res = await bridge.updateSettings({ defaultRoot: null });
      state.settings = res.settings;
      state.defaultRoot = res.defaultRoot;
      state.projects = res.projects;
      $('dialog-settings').close();
      renderAll();
      toast(`已恢复默认作品目录：${res.defaultRoot}`);
    } catch (error) {
      notify(error.message);
    }
  });

  $('form-settings').addEventListener('submit', async e => {
    e.preventDefault();
    const submitBtn = e.submitter;
    submitBtn.disabled = true;
    notify();
    try {
      const raw = $('settings-root').value.trim();
      const res = await bridge.updateSettings({ defaultRoot: raw || null });
      state.settings = res.settings;
      state.defaultRoot = res.defaultRoot;
      state.projects = res.projects;
      $('dialog-settings').close();
      renderAll();
      toast(`默认作品目录已设为：${res.defaultRoot}`);
    } catch (error) {
      notify(error.message);
    } finally {
      submitBtn.disabled = false;
    }
  });

  $('new-idea').addEventListener('input', updateNewForm);
  $('new-template').addEventListener('change', updateNewForm);
  // 交给智能体以后关掉，下次从空的开始。中途关掉的，写了一半的创意还在
  $('dialog-new').addEventListener('close', () => {
    if ($('new-handoff').hidden) return;
    hideHandoff();
    resetNewForm();
  });

  $('form-new-game').addEventListener('submit', async e => {
    e.preventDefault();
    const submitBtn = $('btn-submit-new');
    newGameError();
    notify();
    const agent = wantsAgent();
    const wanted = {
      dir: $('new-dir').value.trim() || undefined,
      template: $('new-template').value || undefined,
      title: $('new-title').value.trim() || undefined,
      author: $('new-author').value.trim() || undefined
    };
    submitBtn.disabled = true;
    try {
      if (agent) {
        const res = await bridge.openProjectInAgent({ ...wanted, intent: 'create', idea: $('new-idea').value, root: state.defaultRoot || undefined });
        if (res.mode === 'copy') return showHandoff(res);
        $('dialog-new').close();
        resetNewForm();
        toast(res.message);
        return;
      }
      const res = await bridge.createProject(wanted);
      state.projects = res.projects;
      $('dialog-new').close();
      resetNewForm();
      if (res.project) selectProject(res.project.id, 'overview');
      toast('游戏已创建并加入我的作品。');
    } catch (error) {
      newGameError(error.message);
    } finally {
      submitBtn.disabled = false;
    }
  });

  $('form-add-dir').addEventListener('submit', async e => {
    e.preventDefault();
    const submitBtn = e.submitter;
    submitBtn.disabled = true;
    notify();
    try {
      const res = await bridge.addProject({
        dir: $('add-dir').value.trim(),
        scan: $('add-scan').checked ? 'auto' : false
      });
      state.projects = res.projects;
      $('dialog-add').close();
      e.target.reset();
      $('add-scan').checked = true;
      if (res.added.length) {
        const first = state.projects.find(p => p.dir === res.added[0]);
        if (first) selectProject(first.id, 'overview');
        toast(`已导入 ${res.added.length} 个作品。`);
      } else {
        renderAll();
        toast('所选目录已在我的作品清单中。');
      }
    } catch (error) {
      notify(error.message);
    } finally {
      submitBtn.disabled = false;
    }
  });

  $('quick-check-form').addEventListener('submit', async e => {
    e.preventDefault();
    const dir = $('dir').value.trim();
    if (!dir) {
      notify('请先填写游戏目录的完整路径');
      return;
    }
    notify();
    try {
      const res = await bridge.addProject({ dir, scan: false });
      state.projects = res.projects;
      const target = state.projects.find(p => p.dir === dir) ?? state.projects[0];
      if (target) {
        selectProject(target.id, 'check');
        await triggerCheck(target);
      }
    } catch (error) {
      notify(error.message);
    }
  });

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]') && state.selected) {
      closeDrawer();
    }
  });

  window.addEventListener('unload', () => {
    for (const group of blobGroups.keys()) releaseGroup(group);
    for (const url of coverCache.values()) if (url) URL.revokeObjectURL(url);
  });

  refreshAll(false);
}
