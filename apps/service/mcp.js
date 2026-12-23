// 给智能体用的工具接口（MCP，stdio）。标准输出是协议通道，日志只能写标准错误。
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import pkg from '../../package.json' with { type: 'json' };
import { checkGame, describeReport } from '../../packages/checks/index.js';

function createServer() {
  const server = new McpServer({ name: 'wishplay', title: '如意 Wishplay', version: pkg.version });

  server.registerTool('publish_check', {
    title: '发布前检查',
    description: '检查一个本地 HTML 游戏目录能不能发布。目录里要有 game.json、入口页面和许可证文件。会在断网的浏览器里打开游戏，点一下画面、按几个键，看有没有画面、报错、缺失的文件和外部请求，有没有让人复制命令去运行。还会找有没有夹带密钥，一般要几秒。电脑上要装 Chrome 或 Edge。结果里标为 skipped 的没有检查，不能当成通过。',
    inputSchema: z.object({
      dir: z.string().refine(path.isAbsolute, '请传完整路径').describe('游戏目录的完整路径')
    }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ dir }) => {
    const report = await checkGame(dir);
    return { content: [{ type: 'text', text: describeReport(report) }], structuredContent: report };
  });

  return server;
}

export const startMcp = () => serveStdio(createServer);
