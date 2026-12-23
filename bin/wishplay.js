#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const usage = `如意 Wishplay

wishplay [--port 端口]               启动本机工作台，打印打开链接
wishplay check <游戏目录> [--json]   发布前检查，目录里要有 game.json
wishplay entry <作者/仓库>           从 GitHub 上已经公开的版本生成登记条目
    [--tag 标签] [--asset 压缩包]    默认用最新发布里的压缩包，没有就用仓库里的文件
    [--out 登记库目录]               写进登记库，不加就直接显示
wishplay entry <条目.json>           按已有的条目重新生成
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
  async entry({ tag, asset, out }, target) {
    if (!target) throw Error(usage);
    const { describeReport } = await import('../packages/checks/index.js');
    const { entryPath } = await import('../packages/formats/index.js');
    const { buildEntry, formatEntry, whyNotOnline } = await import('../packages/registry/entry.js');
    const { createGitHub, localToken } = await import('../packages/registry/github.js');
    const fromFile = target.endsWith('.json');
    if (fromFile && (tag || asset)) throw Error('用条目文件时，版本以文件里写的为准，不能再加 --tag 和 --asset');
    if (!fromFile && !/^[^/\s]+\/[^/\s]+$/.test(target)) throw Error('仓库要写成 作者/仓库名');
    const draft = fromFile ? JSON.parse(fs.readFileSync(target, 'utf8')) : { id: target, status: 'listed', release: { tag, asset } };
    const { entry, report, problems } = await buildEntry(draft, createGitHub({ token: localToken() }));
    // 标准输出只放条目，方便存成文件
    console.error(describeReport(report));
    if (!entry) throw Error(['不能登记：', ...problems].join('\n- '));
    const reason = whyNotOnline(entry);
    console.error(reason ? `别人只能下载到本机玩：${reason}。` : '别人打开网页就能玩。');
    if (!out) return process.stdout.write(formatEntry(entry));
    const file = path.join(out, entryPath(entry.id));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, formatEntry(entry));
    console.log(`已写入 ${file}`);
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
      tag: { type: 'string' },
      asset: { type: 'string' },
      out: { type: 'string' },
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
