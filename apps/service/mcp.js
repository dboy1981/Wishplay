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
    description: '检查一个本地 HTML 游戏目录能不能发布。只读取文件，不运行游戏。目录里要有 game.json、入口页面和许可证文件。结果里标为 todo 的项目还没有实现，不能当成通过。',
    inputSchema: z.object({
      dir: z.string().refine(path.isAbsolute, '请传完整路径').describe('游戏目录的完整路径')
    }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, ({ dir }) => {
    const report = checkGame(dir);
    return { content: [{ type: 'text', text: describeReport(report) }], structuredContent: report };
  });

  return server;
}

export const startMcp = () => serveStdio(createServer);
