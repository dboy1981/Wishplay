// 浏览器通用壳桥接器：通过 127.0.0.1 本机服务 + 一次性 Bearer 口令访问控制台核心能力。

// 口令只留在这个标签页里，并从地址栏去掉，避免随网址一起被复制出去
if (location.hash.startsWith('#token=')) {
  sessionStorage.setItem('token', location.hash.slice('#token='.length));
  history.replaceState(null, '', location.pathname);
}

const authHeaders = () => ({ authorization: `Bearer ${sessionStorage.getItem('token') ?? ''}` });

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { ...authHeaders(), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body)
  }).catch(() => { throw Error('连不上本机服务，请确认终端里的如意还在运行。'); });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '请求失败');
  return data;
}

async function fetchBlobUrl(url) {
  const response = await fetch(url, { headers: authHeaders() }).catch(() => null);
  if (!response?.ok) return null;
  return URL.createObjectURL(await response.blob());
}

export const httpBridge = {
  host: 'browser',
  capabilities: {
    pickDirectory: false,
    openInAgent: false,
    openExternalUrl: true
  },

  getBootstrap: ({ refresh = false } = {}) => api(`/api/console/bootstrap${refresh ? '?refresh=1' : ''}`),
  updateSettings: payload => api('/api/console/settings', payload),
  listProjects: () => api('/api/projects'),
  addProject: payload => api('/api/projects/add', payload),
  removeProject: id => api('/api/projects/remove', { id }),
  pruneMissing: () => api('/api/projects/prune-missing', {}),
  createProject: payload => api('/api/projects/create', payload),
  bindProjectRepo: (id, repo) => api('/api/projects/bind-repo', { id, repo }),
  listLibrary: ({ refresh = false, query = '', device = '', onlineOnly = false, limit = 50 } = {}) => {
    const qs = new URLSearchParams();
    if (refresh) qs.set('refresh', '1');
    if (query) qs.set('query', query);
    if (device) qs.set('device', device);
    if (onlineOnly) qs.set('onlineOnly', '1');
    if (limit) qs.set('limit', String(limit));
    return api(`/api/library?${qs.toString()}`);
  },
  prepareFork: (id, dir) => api('/api/library/fork-plan', { id, dir }),
  runCheck: (dir, cover = false) => api('/api/check', { dir, cover }),
  runPlaytest: payload => api('/api/playtest', payload),
  runPublishPreview: payload => api('/api/publish-preview', payload),
  startPreview: dir => api('/api/projects/preview', { dir }),
  previewElsewhereLabel: '新标签页打开',
  // 链接已经有了，点按钮时马上打开，浏览器才不会当成弹窗广告拦掉
  openPreviewElsewhere: async ({ url }) => {
    window.open(url, '_blank', 'noopener,noreferrer');
    return { ok: true, message: '已在新标签页打开试玩。' };
  },
  getMediaBlobUrl: mediaId => fetchBlobUrl(`/api/media/${encodeURIComponent(mediaId)}`),
  getCoverBlobUrl: commit => fetchBlobUrl(`/api/covers/${encodeURIComponent(commit)}`),

  async openProjectInAgent(payload) {
    const { prompt } = await api('/api/agent-prompt', payload);
    let copied = false;
    try {
      await navigator.clipboard?.writeText(prompt);
      copied = true;
    } catch {
      copied = false;
    }
    return {
      ok: true,
      mode: 'copy',
      prompt,
      message: copied ? '已复制给 Agent 的安全指令，直接粘贴到你的智能体对话即可。' : '请复制下方指令粘贴到你的智能体对话。'
    };
  }
};

window.__WISHPLAY_BRIDGE__ = httpBridge;
