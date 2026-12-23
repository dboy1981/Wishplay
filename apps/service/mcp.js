// 给智能体用的工具接口（MCP，stdio）。标准输出是协议通道，日志只能写标准错误。
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import pkg from '../../package.json' with { type: 'json' };
import { checkGame, describeReport } from '../../packages/checks/index.js';
import { createGame, templates } from '../../packages/projects/index.js';

function createServer() {
  const server = new McpServer({ name: 'wishplay', title: '如意 Wishplay', version: pkg.version });
  const fullPath = z.string().refine(path.isAbsolute, '请传完整路径');

  server.registerTool('project_create', {
    title: '用模板新建游戏',
    description: '新建一个能直接玩的小游戏，再照着用户的想法改。不用安装和构建，引擎、图片、声音都在目录里，键盘和触屏都能玩，手机横着竖着拿都行。只往指定的新目录里写，目录里已经有东西就不动它。建好以后先读目录里的 AGENTS.md，里面写了每个文件管什么、怎么改；改完用 publish_check 检查。',
    inputSchema: z.object({
      dir: fullPath.describe('新游戏放在哪里，写完整路径。没有这个目录会自动建'),
      template: z.enum(Object.keys(templates)).describe(`从哪个小游戏改起。${Object.entries(templates).map(([id, about]) => `${id}：${about}`).join('；')}`),
      title: z.string().describe('游戏的名字'),
      author: z.string().optional().describe('作者的 GitHub 用户名，写进许可证和游戏名片。不知道就不写，发布前再补，不要猜')
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }, ({ dir, ...options }) => ({
    content: [{ type: 'text', text: `建好了：${createGame(dir, options)}\n先读里面的 AGENTS.md，再开始改。${options.author ? '' : '\n还没有写作者，发布前要补上他们的 GitHub 用户名。'}` }]
  }));

  server.registerTool('publish_check', {
    title: '发布前检查',
    description: '检查一个本地 HTML 游戏目录能不能发布。目录里要有 game.json、入口页面和许可证文件。会在断网的浏览器里打开游戏，点一下画面、按几个键，看有没有画面、报错、缺失的文件和外部请求，有没有让人复制命令去运行。还会找有没有夹带密钥，一般要几秒。电脑上要装 Chrome 或 Edge。结果里标为 skipped 的没有检查，不能当成通过。',
    inputSchema: z.object({
      dir: fullPath.describe('游戏目录的完整路径')
    }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ dir }) => {
    const report = await checkGame(dir);
    return { content: [{ type: 'text', text: describeReport(report) }], structuredContent: report };
  });

  return server;
}

export const startMcp = () => serveStdio(createServer);
