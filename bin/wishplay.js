#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const usage = `如意 Wishplay

wishplay [--port 端口]               启动本机工作台，打印打开链接
wishplay new <新目录>                用模板新建一个能直接玩的游戏，不用安装和构建
    [--template 2d|3d]               2d 用 Phaser，3d 用 Three.js，默认 2d
    [--title 标题]                   默认用目录的名字
    [--author GitHub用户名]          写进许可证和游戏名片，不写就先空着
wishplay preview <游戏目录>          在这台电脑的浏览器里试玩，改了代码页面会自己刷新
    [--port 端口]
wishplay playtest <游戏目录> [--json] 照 tests/playtest.json 里的步骤自动玩一遍，没有就只打开看看
    [--out 截图目录]                 默认放在临时目录
wishplay check <游戏目录> [--json]   发布前检查，目录里要有 game.json
wishplay prepare <游戏目录>          准备发布：列出会公开的内容和要运行的命令，不会自己公开
    --repo 作者/仓库 --tag v1.0.0    发布到哪个 GitHub 仓库，和版本号。发布完再来一次，就准备登记
    [--no-web]                       不开网页版，别人只能下载到本机玩
wishplay entry <作者/仓库>           从 GitHub 上已经公开的版本生成登记条目
    [--tag 标签] [--asset 压缩包]    默认用最新发布里的压缩包，没有就用仓库里的文件
    [--out 登记库目录]               写进登记库，不加就直接显示
wishplay entry <条目.json>           按已有的条目重新生成
wishplay upstreams                   列出已登记的开源工具和锁定的版本
wishplay mcp                         供智能体接入的 MCP 入口（stdio）
wishplay --version                   查看版本`;

// 不写端口就是 0，由系统分配一个空闲的
function portNumber(port = 0) {
  const number = Number(port);
  if (!Number.isInteger(number) || number < 0 || number > 65535) throw Error('端口要写 0 到 65535 之间的整数');
  return number;
}

const commands = {
  async serve({ port }) {
    const { startService } = await import('../apps/service/server.js');
    const { link } = await startService({ port: portNumber(port) });
    console.log(`如意 Wishplay 已启动。在这台电脑的浏览器里打开：\n${link}\n按 Ctrl+C 停止，停止后链接失效。`);
  },
  async new({ template, title, author }, dir) {
    if (!dir) throw Error(usage);
    const { createGame } = await import('../packages/projects/index.js');
    title ??= path.basename(path.resolve(dir));
    const self = process.env.npm_lifecycle_event === 'start' ? 'npm start --' : 'wishplay'; // 从源码运行时没有 wishplay 这个命令
    console.log(`《${title}》建好了：${createGame(dir, { template, title, author })}\n打开试玩：${self} preview "${dir}"\n怎么改，看目录里的 AGENTS.md。`);
  },
  async preview({ port }, dir) {
    if (!dir) throw Error(usage);
    const { previewGame } = await import('../packages/projects/index.js');
    const { url } = await previewGame(dir, { port: portNumber(port) });
    console.log(`在这台电脑的浏览器里打开：\n${url}\n改了代码，页面会自己刷新。按 Ctrl+C 停止。`);
  },
  async playtest({ out, json }, dir) {
    if (!dir) throw Error(usage);
    const { describePlaytest, playtest } = await import('../packages/projects/playtest.js');
    const report = await playtest(dir, { out });
    console.log(json ? JSON.stringify(report, null, 2) : describePlaytest(report));
    if (!report.ok) process.exitCode = 1;
  },
  async check({ json }, dir) {
    if (!dir) throw Error(usage);
    const { checkGame, describeReport } = await import('../packages/checks/index.js');
    const report = await checkGame(dir);
    console.log(json ? JSON.stringify(report, null, 2) : describeReport(report));
    if (!report.ok) process.exitCode = 1;
  },
  async prepare({ repo, tag, 'no-web': offline }, dir) {
    if (!dir || !repo || !tag) throw Error(usage);
    const { describePublish, preparePublish } = await import('../packages/projects/publish.js');
    const { createGitHub, localToken } = await import('../packages/registry/github.js');
    console.log(describePublish(await preparePublish(dir, { repo, tag, web: !offline }, createGitHub({ token: localToken() }))));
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
      repo: { type: 'string' },
      'no-web': { type: 'boolean' },
      tag: { type: 'string' },
      asset: { type: 'string' },
      out: { type: 'string' },
      template: { type: 'string' },
      title: { type: 'string' },
      author: { type: 'string' },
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
