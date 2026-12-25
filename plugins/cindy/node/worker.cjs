// 如意的后台。Cindy 只能从 CommonJS 启动它，所以由这个文件去载入真正的程序，再把 Cindy 的消息换成标准的 MCP 写法：
// 多出来的 cindy 字段要去掉，不然 MCP 的库会丢掉整条消息；用户按了停止，Cindy 只给一个信号，要补一条取消通知。
// 同时拦截 wishplay/console/* 私有 JSON-RPC，让 Cindy 主视图复用同一个按需后台，不增加 AI 可见的 MCP 工具数量。
const { createInterface } = require('node:readline');
const { PassThrough } = require('node:stream');

const input = new PassThrough();
const pass = message => input.write(`${JSON.stringify(message)}\n`);
const reply = message => process.stdout.write(`${JSON.stringify(message)}\n`);

const ready = import('../wishplay/apps/service/mcp.mjs').then(mod => {
  mod.startMcp({ input, pictures: 2 });
  return mod.createConsoleRpc ? mod.createConsoleRpc() : null;
});

async function handleConsole(message) {
  const rpc = await ready;
  if (!rpc || !rpc.canHandle(message.method)) {
    reply({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } });
    return;
  }
  const heartbeat = setInterval(() => {
    reply({ jsonrpc: '2.0', method: 'wishplay/console/progress', params: { requestId: message.id } });
  }, 10_000);
  try {
    const result = await rpc.handle(message.method, message.params);
    reply({ jsonrpc: '2.0', id: message.id, result });
  } catch (error) {
    reply({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: error?.message || String(error) } });
  } finally {
    clearInterval(heartbeat);
  }
}

createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return;
  const { cindy, ...message } = JSON.parse(line);
  if (typeof message.method === 'string' && message.method.startsWith('wishplay/console/')) {
    handleConsole(message);
    return;
  }
  const stop = cindy?.cancelWithCall && globalThis.__CINDY_NODE__?.bindHostServices?.()?.signal;
  stop?.addEventListener('abort', () => pass({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: message.id } }));
  pass(message);
}).on('close', async () => {
  input.end();
  const rpc = await ready.catch(() => null);
  await rpc?.close?.();
});
