// 把智能体的调用和控制台主视图的请求交给如意的后台（node/worker.cjs），再把结果带回来。这里读不到文件，也不能联网。

const isFullPath = dir => /^([\\/]|[a-z]:[\\/])/i.test(dir);
const writeTools = new Set(['project_create', 'sound_make', 'sprite_make']);

async function handle({ tool, args, callId }) {
  const { session_context: task, ...input } = args;
  if (task?.workdir && !task.workdir_is_local) throw Error('这个任务的文件在另一台电脑上，如意只能处理装着 Cindy 的这台电脑上的游戏。换一个用本机文件夹的任务再试。');
  if (task?.workdir_is_read_only && writeTools.has(tool)) throw Error('这个任务现在只能看、不能改文件，请用户换一种权限模式，再写入游戏文件。');
  if (task?.workdir && input.dir && !isFullPath(input.dir)) input.dir = `${task.workdir}/${input.dir}`;

  const answer = await cindy.node.request({
    method: 'tools/call',
    params: { name: tool, arguments: input, _meta: { progressToken: callId } },
    callId,
    cancelWithCall: true,
    timeoutMs: 60_000, // 后台每 10 秒报一次进度，1 分钟没有动静才算卡住
    maxTotalMs: 900_000
  });
  if (!answer.ok) throw Error(`如意的后台没有回答：${answer.message}。再试一次，还不行就在插件列表里停用再启用如意。`);

  const { content, isError } = answer.result;
  const text = content.filter(({ type }) => type === 'text').map(({ text }) => text).join('\n');
  if (isError) throw Error(text);
  if (tool === 'preview') return { result: await openPreview(text, task) };
  return { result: { text }, images: content.filter(({ type }) => type === 'image').map(({ data }) => ({ data })) };
}

// 在电脑的右侧栏里打开，已经开着的就切过去
async function openPreview(url, task) {
  const { ok, message } = await cindy.preview({ url, sessionId: task?.session_id, reuseExisting: true });
  return { url, text: ok ? '已经在电脑的右侧栏里打开，改了代码会自己刷新。用户在手机上看不到，要把 playtest 的截图发给他们。' : `右侧栏没有打开：${message}。过几秒再试，或者让用户在这台电脑的浏览器里打开这个链接。` };
}

cindy.onHostMessage(async message => {
  if (message.type !== 'tool-call') return;
  const { callId } = message;
  // Cindy 等 5 分半没有消息就算超时，试玩可以比这更久
  const timer = setInterval(() => cindy.send({ type: 'tool-progress', callId }), 30_000);
  try {
    cindy.send({ type: 'tool-result', callId, ok: true, ...await handle(message) });
  } catch (error) {
    cindy.send({ type: 'tool-result', callId, ok: false, message: error.message });
  } finally {
    clearInterval(timer);
  }
});

// 控制台主视图（mainView）通信：经 BroadcastChannel 接单，复用同一个按需 Node Worker 与宿主原生能力
async function callConsoleNode(action, params = {}) {
  const answer = await cindy.node.request({
    method: `wishplay/console/${action}`,
    params,
    timeoutMs: 60_000,
    maxTotalMs: 900_000
  });
  if (!answer.ok) throw Error(answer.message || '如意后台处理失败');
  return answer.result;
}

const sameOrChild = (parent, child) => {
  if (!parent || !child) return false;
  const norm = p => p.replace(/[\\/]+$/, '');
  const a = norm(parent);
  const b = norm(child);
  return b === a || b.startsWith(`${a}/`) || b.startsWith(`${a}\\`);
};

async function openProjectInAgent(params = {}) {
  const { prompt } = await callConsoleNode('agent-prompt', params);
  // 优先尝试向已匹配目录的 Cindy 项目投递任务（需要用户授权 agent.tasks + agent.targets）
  // 新游戏还没有目录，就按它会存到哪里来找
  const place = params.dir || params.root;
  if (place && typeof cindy.targets?.list === 'function' && typeof cindy.targets?.send === 'function') {
    try {
      const listed = await cindy.targets.list({ targetKind: 'project' });
      const targets = listed?.targets ?? [];
      const match = targets.find(t => sameOrChild(t.detail, place));
      if (match) {
        const sent = await cindy.targets.send({
          target: { kind: 'project', id: match.id },
          requestKey: `wishplay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: params.intent === 'fork' ? `改版 ${params.forkId || '游戏'}` : params.intent === 'create' ? `做新游戏${params.title ? `《${params.title}》` : ''}` : '继续修改如意游戏',
          text: prompt
        });
        if (sent?.ok !== false) {
          return {
            ok: true,
            mode: 'session',
            message: `已将任务发往项目「${match.label}」，请切换到对应对话查看。`
          };
        }
      }
    } catch {
      // 用户拒绝或客户端版本不支持时平滑降级
    }
  }

  // 其次尝试用 workspace 在侧边栏打开/新建目录会话，并把安全指令交回供粘贴
  if (params.intent !== 'fork' && typeof cindy.workspace === 'function') {
    try {
      const ensured = await cindy.workspace({
        kind: 'ensure-session',
        mode: 'pick',
        title: params.intent === 'create' ? '选一个文件夹，在它的对话里做这个游戏' : '选择该游戏目录以打开工作区对话',
        focus: true
      });
      if (ensured?.ok) {
        return {
          ok: true,
          mode: 'copy',
          prompt,
          message: `已打开工作区「${ensured.name}」，同时已复制安全指令，直接粘贴发送即可。`
        };
      }
    } catch {
      // 取消或限频时退化为复制模式
    }
  }

  return {
    ok: true,
    mode: 'copy',
    prompt,
    message: '已生成给智能体的安全指令并复制，直接粘贴到对应游戏对话即可。'
  };
}

async function handleConsoleRequest(action, params) {
  if (action === 'pickDirectory') {
    if (typeof cindy.pick !== 'function') return { ok: false, message: '当前客户端不支持目录选择器' };
    return cindy.pick({ mode: 'directory', title: String(params?.title || '选择游戏目录').slice(0, 80) });
  }
  if (action === 'projects/preview') {
    const { url } = await callConsoleNode('projects/preview', params);
    if (typeof cindy.preview === 'function') {
      const res = await cindy.preview({ url, reuseExisting: true }).catch(err => ({ ok: false, message: err.message }));
      if (res?.ok) {
        return { url, openedInHost: true, message: '已经在 Cindy 右侧栏打开试玩，改了代码页面会自己刷新。' };
      }
      return { url, openedInHost: false, message: `本机预览已就绪：${url}（右侧栏暂未打开：${res?.message || '请直接在浏览器打开'}）` };
    }
    return { url, openedInHost: false, message: `本机预览已就绪：${url}` };
  }
  if (action === 'openProjectInAgent') {
    return openProjectInAgent(params);
  }
  return callConsoleNode(action, params);
}

if (typeof BroadcastChannel === 'function') {
  const channel = new BroadcastChannel('wishplay-console');
  const seen = new Set();
  channel.addEventListener('message', async event => {
    const msg = event.data;
    if (!msg || msg.type !== 'console-req' || !msg.reqId) return;
    channel.postMessage({ type: 'console-ack', reqId: msg.reqId });
    if (seen.has(msg.reqId)) return;
    seen.add(msg.reqId);
    if (seen.size > 200) seen.delete(seen.values().next().value);
    try {
      const result = await handleConsoleRequest(msg.action, msg.params);
      channel.postMessage({ type: 'console-res', reqId: msg.reqId, ok: true, result });
    } catch (error) {
      channel.postMessage({ type: 'console-res', reqId: msg.reqId, ok: false, error: error.message });
    }
  });
}
