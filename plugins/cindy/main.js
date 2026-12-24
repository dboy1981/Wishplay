// 把智能体的调用交给如意的后台（node/worker.cjs），再把结果带回来。这里读不到文件，也不能联网。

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
