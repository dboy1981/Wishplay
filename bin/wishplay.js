#!/usr/bin/env node
import { parseArgs } from 'node:util';

const usage = `如意 Wishplay

wishplay [--port 端口]               启动本机工作台，打印打开链接
wishplay check <游戏目录> [--json]   发布前检查，目录里要有 game.json
wishplay upstreams                   列出已登记的开源工具和锁定的版本
wishplay mcp                         供智能体接入的 MCP 入口（stdio）
wishplay --version                   查看版本`;

const commands = {
  async serve({ port }) {
    const number = Number(port ?? 0);
    if (!Number.isInteger(number) || number < 0 || number > 65535) throw Error('端口要写 0 到 65535 之间的整数');
    const { startService } = await import('../apps/service/server.js');
    const { link } = await startService({ port: number });
    console.log(`如意 Wishplay 已启动。在这台电脑的浏览器里打开：\n${link}\n按 Ctrl+C 停止，停止后链接失效。`);
  },
  async check({ json }, dir) {
    if (!dir) throw Error(usage);
    const { checkGame, describeReport } = await import('../packages/checks/index.js');
    const report = await checkGame(dir);
    console.log(json ? JSON.stringify(report, null, 2) : describeReport(report));
    if (!report.ok) process.exitCode = 1;
  },
  async upstreams() {
    const { readUpstreams, versionLabel } = await import('../packages/upstreams/index.js');
    for (const upstream of readUpstreams()) {
      console.log(`${upstream.name}（${upstream.use}）${versionLabel(upstream)}，${upstream.license}，https://github.com/${upstream.repo}`);
    }
  },
  async mcp() {
    const { startMcp } = await import('../apps/service/mcp.js');
    startMcp();
  }
};

try {
  const { values, positionals: [name = 'serve', ...rest] } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' }
    }
  });
  if (values.help) console.log(usage);
  else if (values.version) console.log((await import('../package.json', { with: { type: 'json' } })).default.version);
  else if (Object.hasOwn(commands, name)) await commands[name](values, ...rest);
  else throw Error(`没有这个命令：${name}\n\n${usage}`);
} catch (error) {
  console.error(error.code?.startsWith('ERR_PARSE_ARGS') ? `参数不对。\n\n${usage}` : error.message);
  process.exitCode = 1;
}
