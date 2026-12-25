// 共享控制台前端逻辑：纯 DOM 渲染（禁拼 HTML）、零外部请求，完全通过 bridge 驱动，浏览器壳与 Cindy mainView 共用。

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

const CHECK_LABELS = { passed: '通过', failed: '没通过', skipped: '没检查' };

export function mountConsole(bridge) {
  if (bridge.host === 'cindy') document.body.classList.add('host-cindy');

  const state = {
    tab: 'projects', // 'projects' | 'library'
    projectFilter: 'all',
    projectQuery: '',
    libraryFilter: 'all',
    libraryQuery: '',
    projects: [],
    library: [],
    libraryMeta: null,
    templates: [],
    upstreams: [],
    selected: null, // { kind: 'project', id } | { kind: 'library', id }
    drawerTab: 'overview', // 'overview' | 'check' | 'playtest' | 'publish'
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

  async function attachCover(box, commit, fallbackChar) {
    box.replaceChildren(fallbackChar || '游');
    if (!commit) return;
    if (coverCache.has(commit)) {
      const cached = coverCache.get(commit);
      if (cached) box.replaceChildren(el('img', { src: cached, alt: '', loading: 'lazy' }));
      return;
    }
    const url = await bridge.getCoverBlobUrl(commit).catch(() => null);
    coverCache.set(commit, url);
    if (url && box.isConnected) box.replaceChildren(el('img', { src: url, alt: '', loading: 'lazy' }));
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
    if (message) {
      toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000);
    }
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

  function filteredLibrary() {
    const q = state.libraryQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    return state.library.filter(item => {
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
  }

  function updateTabCounts() {
    $('tab-projects').textContent = `我的作品 (${state.projects.length})`;
    $('tab-library').textContent = `资源库 (${state.library.length})`;
  }

  function renderProjects() {
    const container = $('projects-container');
    const items = filteredProjects();
    if (!state.projects.length) {
      const btnNew = el('button', { type: 'button' }, '用模板新建游戏');
      btnNew.addEventListener('click', () => openNewDialog());
      const btnAdd = el('button', { type: 'button', className: 'secondary' }, '添加已有目录');
      btnAdd.addEventListener('click', () => openAddDialog());
      const btnLib = el('button', { type: 'button', className: 'secondary' }, '去资源库挑一款改版');
      btnLib.addEventListener('click', () => switchTab('library'));
      container.replaceChildren(el('div', { className: 'empty-box' },
        el('h2', {}, '还没有登记的本地作品'),
        el('p', {}, '用模板新建、添加已有目录，或者通过智能体试玩/检查过游戏后，作品会自动出现在这里，并与资源库建立双向关联。'),
        el('div', { className: 'empty-actions' }, btnNew, btnAdd, btnLib)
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
      const thumb = el('div', { className: 'thumb', ariaHidden: 'true' });
      attachCover(thumb, item.online?.commit, [...item.title][0] ?? '游');

      const badges = el('div', { className: 'badges' },
        el('span', { className: `badge ${item.statusTone}` }, item.statusLabel),
        item.engine && el('span', { className: 'badge' }, item.engine),
        item.license?.code && el('span', { className: 'badge' }, item.license.code),
        item.origin?.kind === 'library' && el('span', { className: 'badge accent' }, `改自 ${item.origin.repo}`),
        item.templateDrift?.length > 0 && el('span', { className: 'badge warn' }, `共用文件可同步 (${item.templateDrift.length})`)
      );

      const btnPlay = el('button', { type: 'button', className: 'small', disabled: !item.exists }, '试玩');
      btnPlay.addEventListener('click', async () => {
        btnPlay.disabled = true;
        notify();
        try {
          const res = await bridge.startPreview(item.dir);
          toast(res.message || `试玩已打开：${res.url}`);
        } catch (error) {
          notify(error.message);
        } finally {
          btnPlay.disabled = !item.exists;
        }
      });

      const btnCheck = el('button', { type: 'button', className: 'small secondary', disabled: !item.exists }, '检查');
      btnCheck.addEventListener('click', () => {
        selectProject(item.id, 'check');
        triggerCheck(item);
      });

      const btnDetail = el('button', { type: 'button', className: 'small secondary' }, isSelected ? '查看中' : '详情');
      btnDetail.addEventListener('click', () => selectProject(item.id, 'overview'));

      list.append(el('li', { className: `game-card${isSelected ? ' selected' : ''}` },
        thumb,
        el('div', { className: 'card-head' },
          el('h3', { className: 'card-title' }, item.title)
        ),
        el('p', { className: 'card-sub' }, item.boundRepo ? `${item.boundRepo} · ${item.name}` : item.dir),
        badges,
        el('div', { className: 'card-actions' }, btnPlay, btnCheck, btnDetail)
      ));
    }
    container.replaceChildren(list);
  }

  function renderLibrary() {
    const metaBox = $('library-meta');
    const meta = state.libraryMeta;
    const statusParts = [];
    if (meta?.fetchedAt) statusParts.push(`索引更新：${formatTime(meta.fetchedAt)}${meta.cached ? '（缓存）' : ''}`);
    if (meta?.offline) statusParts.push('离线模式');
    if (meta?.error) statusParts.push(meta.error);
    metaBox.replaceChildren(
      el('span', {}, statusParts.join(' · ') || '资源库索引来自公开展示站'),
      el('span', {}, '提示：标题与简介由原作者填写，仅作只读展示')
    );

    const container = $('library-container');
    const items = filteredLibrary();
    if (!items.length) {
      container.replaceChildren(el('div', { className: 'empty-box' },
        el('h2', {}, state.library.length ? '没有匹配的游戏' : '暂时没有加载到资源库条目'),
        el('p', {}, state.library.length ? '换个关键词或筛选条件试试。' : '联网后点击「刷新资源库」拉取最新开源游戏目录。')
      ));
      return;
    }

    const list = el('ul', { className: 'grid' });
    for (const item of items) {
      const isSelected = state.selected?.kind === 'library' && state.selected.id === item.id;
      const title = pickTitle(item.title, item.id);
      const summary = pickTitle(item.summary, '');
      const thumb = el('div', { className: 'thumb', ariaHidden: 'true' });
      attachCover(thumb, item.commit, [...title][0] ?? '游');

      const badges = el('div', { className: 'badges' },
        item.myProjectIds?.length > 0 && el('span', { className: 'badge good' }, '我的作品'),
        item.forkedProjectIds?.length > 0 && el('span', { className: 'badge accent' }, `已改版 ${item.forkedProjectIds.length} 款`),
        el('span', { className: `badge ${item.online ? 'good' : ''}` }, item.online ? '网页直玩' : '仅下载'),
        item.phone && el('span', { className: 'badge' }, '支持手机'),
        item.engine && el('span', { className: 'badge' }, item.engine),
        item.license && el('span', { className: 'badge' }, item.license)
      );

      const btnDetail = el('button', { type: 'button', className: 'small' }, isSelected ? '查看中' : '查看 / 改版');
      btnDetail.addEventListener('click', () => selectLibrary(item.id));

      const actions = el('div', { className: 'card-actions' }, btnDetail);
      if (item.online && item.webUrl) {
        actions.append(el('a', {
          href: item.webUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          className: 'badge accent link-pill'
        }, '直玩'));
      }
      if (item.myProjectIds?.length) {
        const jump = el('button', { type: 'button', className: 'small secondary' }, '打开本地版');
        jump.addEventListener('click', () => selectProject(item.myProjectIds[0], 'overview'));
        actions.append(jump);
      }

      list.append(el('li', { className: `game-card${isSelected ? ' selected' : ''}` },
        thumb,
        el('div', { className: 'card-head' }, el('h3', { className: 'card-title' }, title)),
        summary && el('p', { className: 'card-sub' }, summary),
        badges,
        actions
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

  async function triggerPlaytest(project, { checkLayout, contactSheet }) {
    notify();
    state.lastPlaytestByDir.set(project.dir, { loading: true });
    renderDrawer();
    try {
      const data = await bridge.runPlaytest({ dir: project.dir, checkLayout, contactSheet });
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
    const closeBtn = el('button', { type: 'button', className: 'small ghost' }, '关闭');
    closeBtn.addEventListener('click', closeDrawer);

    const btnPlay = el('button', { type: 'button', className: 'small', disabled: !project.exists }, '本机试玩');
    btnPlay.addEventListener('click', async () => {
      btnPlay.disabled = true;
      notify();
      try {
        const res = await bridge.startPreview(project.dir);
        toast(res.message || `已打开试玩：${res.url}`);
      } catch (error) {
        notify(error.message);
      } finally {
        btnPlay.disabled = !project.exists;
      }
    });

    const btnAgent = el('button', { type: 'button', className: 'small secondary', disabled: !project.exists },
      bridge.capabilities.openInAgent ? '交给 Agent 继续改' : '复制 Agent 指令');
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

    const btnRemove = el('button', { type: 'button', className: 'small danger' }, '移出列表');
    btnRemove.addEventListener('click', async () => {
      try {
        const res = await bridge.removeProject(project.id);
        state.projects = res.projects;
        closeDrawer();
        toast('已从控制台列表移除（磁盘文件保留未动）。');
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
      const relBlock = el('div', { className: 'block' },
        el('h3', {}, '线上资源库关联'),
        el('p', {}, `当前状态：${project.statusLabel} · 下一步建议：${project.nextHint}`)
      );
      if (project.online) {
        const jumpLib = el('button', { type: 'button', className: 'small secondary' }, '在资源库中查看');
        jumpLib.addEventListener('click', () => selectLibrary(project.online.id));
        const linkRow = el('div', { className: 'row my-sm' },
          jumpLib,
          project.online.webUrl && el('a', { href: project.online.webUrl, target: '_blank', rel: 'noopener noreferrer' }, '打开线上网页版'),
          el('a', { href: project.online.pageUrl, target: '_blank', rel: 'noopener noreferrer' }, '展示站详情')
        );
        relBlock.append(
          el('p', {}, `已关联条目：${project.online.id}${project.online.tag ? ` (${project.online.tag})` : ''} · 复查于 ${formatTime(project.online.checkedAt)}`),
          project.online.offlineReason && el('p', { className: 'failed' }, `线上异常原因：${project.online.offlineReason}`),
          linkRow
        );
      } else if (project.suggestedRepo) {
        const acceptBtn = el('button', { type: 'button', className: 'small' }, `关联到 ${project.suggestedRepo}`);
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
          originBlock.append(el('p', {}, `改版自开源游戏 ${project.upstream.id}（锁定提交 ${(project.upstream.commit ?? '').slice(0, 7) || '未知'} · 代码许可证 ${project.upstream.license ?? '未知'}）`));
          if (project.upstream.hasUpdate) {
            originBlock.append(el('p', { className: 'badge warn' }, `上游仓库已更新到 ${project.upstream.latestCommit.slice(0, 7)}`));
          }
          if (project.upstream.inLibrary) {
            const goUp = el('button', { type: 'button', className: 'small secondary' }, '查看上游条目');
            goUp.addEventListener('click', () => selectLibrary(project.upstream.id));
            originBlock.append(goUp);
          }
        } else if (project.origin?.kind === 'template') {
          originBlock.append(el('p', {}, `基于内置模板「${project.origin.template}」创建（Wishplay v${project.origin.wishplayVersion ?? '?'}）`));
        }
        body.append(originBlock);
      }

      if (project.templateDrift?.length) {
        body.append(el('div', { className: 'block' },
          el('h3', {}, `模板共用文件提示（${project.templateDrift.length} 项与当前模板不同）`),
          el('p', {}, '仅作只读对比提醒，不会自动改动你的代码。发新版前可核对是否需要同步最新模板修复：'),
          el('pre', { className: 'log' }, project.templateDrift.join('\n'))
        ));
      }

      body.append(el('div', { className: 'block' },
        el('h3', {}, '作品摘要'),
        el('p', {}, `公开文件 ${project.fileCount} 个 · 试玩剧本：${project.hasPlaytest ? '已有 tests/playtest.json' : '尚未编写'} · 素材署名：${project.hasCredits ? '已有 credits.json' : '无'}`),
        project.lastCheck && el('p', {}, `上次检查（${formatTime(project.lastCheck.at)}）：${project.lastCheck.summary}`),
        project.lastPlaytest && el('p', {}, `上次试玩（${formatTime(project.lastPlaytest.at)}）：${project.lastPlaytest.summary}`),
        project.gameError && el('p', { className: 'failed' }, `名片异常：${project.gameError}`)
      ));
    }

    if (state.drawerTab === 'check') {
      const runBtn = el('button', { type: 'button', disabled: !project.exists }, '运行发布前检查');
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
          el('ul', { className: 'report-list' }, ...results.map(({ title, status, problems }) => el('li', {},
            el('span', { className: `status ${status}` }, CHECK_LABELS[status] ?? status),
            el('div', {}, title, ...problems.map(p => el('small', {}, p)))
          )))
        );
      } else if (project.lastCheck) {
        reportBox.append(el('p', { className: 'summary' }, `上次检查结果：${project.lastCheck.summary}`));
      }
      body.append(el('div', { className: 'block' },
        el('h3', {}, '9 项断网发布前检查'),
        el('p', {}, '在断网沙箱浏览器里验证画面、报错、外链、密钥、许可证与路径安全。'),
        runBtn,
        reportBox
      ));
    }

    if (state.drawerTab === 'playtest') {
      const layoutCb = el('input', { id: 'pt-layout', type: 'checkbox', checked: true });
      const sheetCb = el('input', { id: 'pt-sheet', type: 'checkbox' });
      const runBtn = el('button', { type: 'submit', disabled: !project.exists }, '运行试玩审阅');
      const cached = state.lastPlaytestByDir.get(project.dir);
      if (cached?.loading) runBtn.disabled = true;

      const form = el('form', { id: 'playtest' },
        el('div', { className: 'checks' },
          el('label', { className: 'inline' }, layoutCb, '检查文字和按钮出界/重叠'),
          el('label', { className: 'inline' }, sheetCb, '合成一张拼图')
        ),
        runBtn
      );
      form.addEventListener('submit', e => {
        e.preventDefault();
        triggerPlaytest(project, { checkLayout: layoutCb.checked, contactSheet: sheetCb.checked });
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
        el('p', {}, '照 tests/playtest.json（没有则用电脑和手机各看一眼）自动试玩并看截图。'),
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
      const runBtn = el('button', { type: 'submit', disabled: !project.exists }, '生成发布确认预览');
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
        el('p', {}, '只核对 GitHub 与本地文件，不会公开任何内容。确认无误后再执行列出的命令。'),
        form,
        out
      ));
    }

    drawer.replaceChildren(
      el('div', { className: 'drawer-head' },
        el('div', {},
          el('h2', {}, project.title),
          el('div', { className: 'badges mt-sm' },
            el('span', { className: `badge ${project.statusTone}` }, project.statusLabel),
            project.engine && el('span', { className: 'badge' }, project.engine)
          )
        ),
        closeBtn
      ),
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
    const closeBtn = el('button', { type: 'button', className: 'small ghost' }, '关闭');
    closeBtn.addEventListener('click', closeDrawer);

    const thumb = el('div', { className: 'thumb mb-sm' });
    attachCover(thumb, item.commit, [...title][0] ?? '游');

    const links = el('div', { className: 'drawer-actions' },
      item.online && item.webUrl && el('a', { href: item.webUrl, target: '_blank', rel: 'noopener noreferrer', className: 'badge accent link-pill-lg' }, '打开网页直玩'),
      el('a', { href: item.pageUrl, target: '_blank', rel: 'noopener noreferrer', className: 'badge link-pill-lg' }, '展示站详情'),
      el('a', { href: item.repoUrl, target: '_blank', rel: 'noopener noreferrer', className: 'badge link-pill-lg' }, 'GitHub 仓库')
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

    const forkInput = el('input', {
      id: 'fork-dir-input',
      required: true,
      placeholder: `/Users/you/games/${item.id.split('/')[1] ?? 'game'}`,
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
      const agentForkBtn = el('button', { type: 'button', className: 'small' },
        bridge.capabilities.openInAgent ? '交给 Agent 确认并改版' : '复制给 Agent 的改版指令');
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
        el('div', { className: 'drawer-actions' }, copyButton(allCmds, '复制克隆命令'), agentForkBtn),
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

    drawer.replaceChildren(
      el('div', { className: 'drawer-head' },
        el('div', {},
          el('h2', {}, title),
          el('p', { className: 'drawer-path' }, item.id)
        ),
        closeBtn
      ),
      el('div', { className: 'data-banner' }, '以下标题、简介与标签来自原作者仓库，仅作阅读展示，不会拼入执行命令。'),
      thumb,
      summary && el('p', {}, summary),
      el('div', { className: 'badges mb-sm' },
        el('span', { className: `badge ${item.online ? 'good' : ''}` }, item.online ? '网页直玩' : '仅下载'),
        item.phone && el('span', { className: 'badge' }, '支持手机'),
        item.engine && el('span', { className: 'badge' }, item.engine),
        item.license && el('span', { className: 'badge' }, `代码 ${item.license}`),
        item.assetsLicense && el('span', { className: 'badge' }, `素材 ${item.assetsLicense}`),
        item.commit && el('span', { className: 'badge' }, `提交 ${item.commit.slice(0, 7)}`)
      ),
      links,
      relatedBlock,
      el('div', { className: 'block' },
        el('h3', {}, '以此游戏为底子改版（Fork）'),
        el('p', {}, '按登记库核对过的锁定提交生成克隆命令，经你确认后再运行。'),
        forkForm,
        forkOut
      )
    );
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
        el('a', { href: `https://github.com/${repo}`, target: '_blank', rel: 'noopener noreferrer' }, name),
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
      // 静默刷新失败不覆盖已有提示
    }
  }

  async function refreshAll(forceLibrary = false) {
    notify();
    try {
      const data = await bridge.getBootstrap({ refresh: forceLibrary });
      $('version').textContent = `v${data.version}`;
      state.upstreams = data.upstreams ?? [];
      state.templates = data.templates ?? [];
      state.projects = data.projects ?? [];
      state.library = data.library?.items ?? [];
      state.libraryMeta = data.library?.meta ?? null;

      $('new-template').replaceChildren(...state.templates.map(({ id, description }) =>
        el('option', { value: id }, `${id} — ${description}`)
      ));
      renderUpstreams();
      renderAll();
    } catch (error) {
      notify(error.message);
    }
  }

  function openNewDialog() {
    $('btn-pick-new-dir').hidden = !bridge.capabilities.pickDirectory;
    $('dialog-new').showModal();
  }

  function openAddDialog() {
    $('btn-pick-add-dir').hidden = !bridge.capabilities.pickDirectory;
    $('dialog-add').showModal();
  }

  // 事件绑定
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
    const picked = await bridge.pickDirectory('选择要添加的游戏目录或父目录');
    if (picked?.ok && picked.path) $('add-dir').value = picked.path;
  });

  $('form-new-game').addEventListener('submit', async e => {
    e.preventDefault();
    const submitBtn = e.submitter;
    submitBtn.disabled = true;
    notify();
    try {
      const res = await bridge.createProject({
        dir: $('new-dir').value.trim(),
        template: $('new-template').value,
        title: $('new-title').value.trim(),
        author: $('new-author').value.trim() || undefined
      });
      state.projects = res.projects;
      $('dialog-new').close();
      e.target.reset();
      if (res.project) selectProject(res.project.id, 'overview');
      toast('游戏已创建并加入我的作品。');
    } catch (error) {
      notify(error.message);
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
        scan: $('add-scan').checked
      });
      state.projects = res.projects;
      $('dialog-add').close();
      e.target.reset();
      if (res.added.length) {
        const first = state.projects.find(p => p.dir === res.added[0]);
        if (first) selectProject(first.id, 'overview');
        toast(`已添加 ${res.added.length} 个作品。`);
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
