// Cindy mainView 桥接器：先幂等唤醒插件逻辑页，再通过 BroadcastChannel 转发给 main.js 与 Node Worker。

const CHANNEL_NAME = 'wishplay-console';
const WAKE_URL = 'cindy-ghost://wishplay/wake';

const channel = new BroadcastChannel(CHANNEL_NAME);
const pending = new Map();
let seq = 0;

channel.addEventListener('message', event => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  const entry = pending.get(msg.reqId);
  if (!entry) return;
  if (msg.type === 'console-ack') {
    if (entry.retryTimer) {
      clearInterval(entry.retryTimer);
      entry.retryTimer = null;
    }
    return;
  }
  if (msg.type === 'console-res') {
    pending.delete(msg.reqId);
    if (entry.retryTimer) clearInterval(entry.retryTimer);
    if (entry.timeoutTimer) clearTimeout(entry.timeoutTimer);
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(Error(msg.error || '插件操作失败'));
  }
});

async function wake() {
  await fetch(WAKE_URL).catch(() => {});
}

async function call(action, params = {}, { timeoutMs = 180_000 } = {}) {
  await wake();
  const reqId = `c_${Date.now()}_${++seq}`;
  return new Promise((resolve, reject) => {
    const payload = { type: 'console-req', reqId, action, params };
    let attempts = 0;
    const entry = { resolve, reject, retryTimer: null, timeoutTimer: null };
    pending.set(reqId, entry);

    const post = () => {
      attempts += 1;
      channel.postMessage(payload);
      if (attempts >= 8 && entry.retryTimer) {
        clearInterval(entry.retryTimer);
        entry.retryTimer = null;
      }
    };

    entry.retryTimer = setInterval(post, 300);
    entry.timeoutTimer = setTimeout(() => {
      if (!pending.has(reqId)) return;
      pending.delete(reqId);
      if (entry.retryTimer) clearInterval(entry.retryTimer);
      reject(Error('如意的后台没有响应，请稍后重试，或在插件列表里重新启用如意。'));
    }, timeoutMs);

    post();
  });
}

function base64ToBlobUrl(data) {
  if (!data?.base64 || !data?.type) return null;
  const binary = atob(data.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: data.type }));
}

export const cindyBridge = {
  host: 'cindy',
  capabilities: {
    pickDirectory: true,
    openInAgent: true,
    openExternalUrl: true
  },

  getBootstrap: ({ refresh = false } = {}) => call('bootstrap', { refresh }),
  updateSettings: payload => call('settings/update', payload),
  listProjects: () => call('projects/list'),
  addProject: payload => call('projects/add', payload),
  removeProject: id => call('projects/remove', { id }),
  pruneMissing: () => call('projects/prune-missing'),
  createProject: payload => call('projects/create', payload),
  bindProjectRepo: (id, repo) => call('projects/bind-repo', { id, repo }),
  listLibrary: (payload = {}) => call('library/list', payload),
  prepareFork: (id, dir) => call('library/fork-plan', { id, dir }),
  runCheck: (dir, cover = false) => call('check', { dir, cover }, { timeoutMs: 300_000 }),
  runPlaytest: payload => call('playtest', payload, { timeoutMs: 300_000 }),
  runPublishPreview: payload => call('publish-preview', payload, { timeoutMs: 300_000 }),
  startPreview: dir => call('projects/preview', { dir }),
  previewElsewhereLabel: '放到右侧栏',
  openPreviewElsewhere: ({ dir }) => call('projects/preview-sidebar', { dir }),

  getMediaBlobUrl: async mediaId => base64ToBlobUrl(await call('media/read', { mediaId }).catch(() => null)),
  getCoverBlobUrl: async commit => base64ToBlobUrl(await call('cover/read', { commit }).catch(() => null)),

  pickDirectory: title => call('pickDirectory', { title }),

  async openProjectInAgent(payload) {
    const res = await call('openProjectInAgent', payload);
    if (res?.mode === 'copy' && res.prompt) {
      await navigator.clipboard?.writeText(res.prompt).catch(() => {});
    }
    return res;
  }
};

window.__WISHPLAY_BRIDGE__ = cindyBridge;
