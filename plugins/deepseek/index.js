// 把如意的工具登记给 DeepSeek Harness。它负责启动和关掉后台，停用插件时工具也跟着撤掉
import { fileURLToPath } from 'node:url';

export const name = 'wishplay';
export const inject = ['mcpManager'];

export function apply(ctx) {
  ctx.mcpManager.register('wishplay', {
    transport: 'stdio',
    command: process.execPath,
    args: ['--no-warnings', fileURLToPath(new URL('./server.js', import.meta.url))],
    env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}, // 桌面版没有单独的 Node.js，借用它自己的
    toolCallTimeoutMs: 660_000 // 自动试玩最多 600 秒
  });
}
