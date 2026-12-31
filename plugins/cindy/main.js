// 把智能体的调用和控制台主视图的请求交给如意的后台（node/worker.cjs），再把结果带回来。这里读不到文件，也不能联网。

const isFullPath = dir => /^([\\/]|[a-z]:[\\/])/i.test(dir);
const writeTools = new Set(['project_create', 'sound_make', 'sprite_make', 'sprite_clean', 'model_optimize']);

async function handle({ tool, args, callId }) {
  const { session_context: task, ...input } = args;
  if (task?.workdir && !task.workdir_is_local) throw Error('这个任务的文件在另一台电脑上，如意只能处理装着 Cindy 的这台电脑上的游戏。换一个用本机文件夹的任务再试。');
  if (task?.workdir_is_read_only && (writeTools.has(tool) || (tool === 'model_inspect' && input.card))) throw Error('这个任务现在只能看、不能改文件，请用户换一种权限模式，再写入游戏文件。');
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

const agentTaskTitle = ({ intent, forkId, title }) => (
  intent === 'fork' ? `改版 ${forkId || '游戏'}`
    : intent === 'create' ? `做新游戏${title ? `《${title}》` : ''}`
      : '继续修改如意游戏'
).slice(0, 80);

const newRequestKey = () => `wishplay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// 找包含这个位置的 Cindy 项目。没有授权、版本不支持都当作没有
async function findProject(place) {
  if (!place || typeof cindy.targets?.list !== 'function' || typeof cindy.targets?.send !== 'function') return;
  const { targets = [] } = await cindy.targets.list({ targetKind: 'project' }).catch(() => ({}));
  return targets.find(({ detail }) => sameOrChild(detail, place));
}

// 有合适的项目就发到项目里，没有就新建一个任务。都不行才让用户自己粘贴，并说明原因
async function openProjectInAgent(params = {}) {
  const { prompt } = await callConsoleNode('agent-prompt', params);
  const title = agentTaskTitle(params);
  const copy = message => ({ ok: true, mode: 'copy', prompt, message });

  // 新游戏还没有目录，就按它会存到哪里来找
  const project = await findProject(params.dir || params.root);
  if (project) {
    try {
      await cindy.targets.send({ target: { kind: 'project', id: project.id }, requestKey: newRequestKey(), title, text: prompt });
      return { ok: true, mode: 'session', message: `已将任务发往项目「${project.label}」，请切换到对应对话查看。` };
    } catch (error) {
      // 可能已经送到了，再新建任务会做两遍
      if (error.code === 'DELIVERY_UNCERTAIN') return copy(`不确定任务有没有发到项目「${project.label}」，先去那里看看。没有的话，再把指令粘贴过去。`);
    }
  }

  if (typeof cindy.tasks?.create !== 'function') return copy('这个版本的 Cindy 不能自动新建任务。把指令粘贴到任意对话里发送就行。');
  let task;
  try {
    task = await cindy.tasks.create({ requestKey: newRequestKey(), title });
  } catch (error) {
    return copy(`没能新建任务：${error.message}。把指令粘贴到任意对话里发送就行。`);
  }
  let problem;
  try {
    await cindy.tasks.send({ taskId: task.taskId, expectedRevision: task.revision, requestKey: newRequestKey(), text: prompt });
  } catch (error) {
    problem = error.message;
  }
  const opened = await cindy.tasks.open({ taskId: task.taskId }).then(() => true, () => false);
  if (problem) return copy(`任务「${title}」建好了，但指令可能没有发出去：${problem}。先看看那个任务，没有开始就把指令粘贴进去。`);
  return { ok: true, mode: 'session', message: opened ? `已新建任务「${title}」并打开，智能体开始做了。` : `已新建任务「${title}」，智能体开始做了，可以在任务列表里打开。` };
}

async function handleConsoleRequest(action, params) {
  if (action === 'pickDirectory') {
    if (typeof cindy.pick !== 'function') return { ok: false, message: '当前客户端不支持目录选择器' };
    return cindy.pick({ mode: 'directory', title: String(params?.title || '选择游戏目录').slice(0, 80) });
  }
  // 试玩默认就在控制台的弹窗里；用户想边聊边玩，再放到对话旁边的右侧栏
  if (action === 'projects/preview-sidebar') {
    const { url } = await callConsoleNode('projects/preview', params);
    const opened = await cindy.preview({ url, reuseExisting: true }).catch(error => ({ ok: false, message: error.message }));
    return opened.ok
      ? { ok: true, message: '已经放到对话的右侧栏，改了代码页面会自己刷新。' }
      : { ok: false, message: `右侧栏没有打开：${opened.message}。右侧栏跟着对话走，先打开一个对话再试；也可以就在这里玩。` };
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
