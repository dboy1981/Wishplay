// 如意的后台。Cindy 只能从 CommonJS 启动它，所以由这个文件去载入真正的程序，再把 Cindy 的消息换成标准的 MCP 写法：
// 多出来的 cindy 字段要去掉，不然 MCP 的库会丢掉整条消息；用户按了停止，Cindy 只给一个信号，要补一条取消通知。
const { createInterface } = require('node:readline');
const { PassThrough } = require('node:stream');

const input = new PassThrough();
const pass = message => input.write(`${JSON.stringify(message)}\n`);

createInterface({ input: process.stdin }).on('line', line => {
  const { cindy, ...message } = JSON.parse(line);
  const stop = cindy?.cancelWithCall && globalThis.__CINDY_NODE__?.bindHostServices?.()?.signal;
  stop?.addEventListener('abort', () => pass({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: message.id } }));
  pass(message);
}).on('close', () => input.end());

// Cindy 一次最多给模型看两张图
import('../wishplay/apps/service/mcp.mjs').then(({ startMcp }) => startMcp({ input, pictures: 2 }));
