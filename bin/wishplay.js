#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const usage = `如意 Wishplay

wishplay [console] [--port 端口]     启动本机控制台（我的作品 + 资源库），打印打开链接
wishplay new <新目录>                新建一个游戏，不用安装和构建
    [--template 2d]                  从哪个小游戏改起：2d 走动收集、3d 跳台、puzzle 解谜、defense 塔防、rhythm 音乐节奏。
                                     写 blank 就从空白开始，默认是 2d
    [--idea 创意]                    想做什么游戏，原话写进 design.md，给智能体看
    [--title 标题]                   默认用目录的名字
    [--author GitHub用户名]          写进许可证和游戏名片，不写就先空着
wishplay preview <游戏目录>          在这台电脑的浏览器里试玩，改了代码页面会自己刷新
    [--port 端口]
wishplay playtest <游戏目录> [--json] 照 tests/playtest.json 里的步骤自动玩一遍，没有就只打开看看
    [--out 截图目录]                 默认放在临时目录
    [--steps 步骤.json]              照另一个步骤文件玩，例如从头玩到尾的，写法一样
    [--layout] [--sheet] [--fps] [--perf] [--no-text] 顺带检查布局越界重叠 / 拼图 / 帧率统计 / WebGL 性能 / 无字可读性截图
    [--safari]                       改用 Safari 的内核玩，看 iPhone 上才有的问题。只在 Mac 上能用，没装会说怎么装
wishplay sound <游戏目录> <相对路径.wav> 生成可复现的 16-bit WAV 音效，有 credits.json 自动登记
    [--preset pickup|laser|explosion|powerup|hit|jump|blip|click|synth] [--seed 1]
wishplay sprite make <游戏目录> <相对路径.png> 按 JSON 规格绘制像素精灵图，有 credits.json 自动登记
    [--spec 规格.json] [--scale 1]   不写 --spec 时从标准输入读取 JSON（含 palette、frames）
wishplay sprite inspect <游戏目录> <图块相对路径> 给图块表放大标号，检查跨格溢出；加 --anim 顺带做动作帧检查
    [--tile 16 或 16x32] [--scale 4] [--start 0] [--anim walk:0,1,2,3;jump:4,5] [--out 输出.png] [--json]
wishplay sprite clean <游戏目录> <图片相对路径> 离线清理 AI/外部 2D 精灵图：抠纯色底去溢色、1× 像素格对齐、切帧与脚底对齐打包
    [--out 输出.png] [--key auto|none|green|magenta|#RRGGBB] [--tolerance 42] [--pixel-grid] [--pixel-size 4]
    [--slice single|grid|components] [--cols 4] [--rows 1] [--tile 32 或 32x48] [--align bottom-center|center|none] [--padding 2] [--json]
wishplay model inspect <游戏目录> <模型相对路径> 体检 3D GLB/GLTF：查面数/原点/动作并生成多角度拼图
    [--size 320] [--angles front,back,iso,closeup] [--card assets/cards/hero.png] [--no-render] [--out 拼图.png] [--json]
wishplay model optimize <游戏目录> <模型相对路径> 优化 3D 模型：合并网格、减面、Meshopt 压缩并生成多档 LOD
    [--out 输出.glb] [--simplify 0.5] [--lods 0.45,0.18] [--max-texture 1024] [--no-merge] [--no-compress] [--json]
wishplay check <游戏目录> [--json]   发布前检查，目录里要有 game.json
    [--cover 封面.webp]              顺便把发布时会用的封面存下来看，多花几秒
wishplay prepare <游戏目录>          准备发布：列出会公开的内容和要运行的命令，不会自己公开
    --repo 作者/仓库 --tag v1.0.0    发布到哪个 GitHub 仓库，和版本号。发布完再来一次，就准备登记
    [--dist 产物目录]                带构建步骤（如 Vite）的项目传产物目录，主分支留源码
    [--no-web]                       不开网页版，别人只能下载到本机玩
wishplay library search [关键词]     搜索如意资源库，可用 --source 指定本机登记库目录或索引
    [--device phone|computer] [--online] [--limit 5] [--json]
wishplay library fork <作者/仓库> [目标目录] 准备克隆已核对版本的命令和许可证提醒
    [--source 登记库或索引]
wishplay entry <作者/仓库>           从 GitHub 上已经公开的版本生成登记条目
    [--tag 标签] [--branch 分支]     作者登记用 ZIP 或仓库源码，平台收录还支持单文件 HTML
    [--asset 压缩包] [--entry 入口页]
    [--out 登记库目录]               写进登记库，不加就直接显示
wishplay entry <条目.json>           按已有的条目重新生成
wishplay refresh <登记库目录>        复查登记库里已收录游戏的新版本或失效状态
    [--only 作者/仓库] [--write] [--out 报告.json] [--json]
wishplay scan                        从 GitHub 搜索候选开源游戏并批量跑检查
    [--registry 登记库目录] [--out 输出目录] [--limit 1-300] [--topics 列表] [--since 日期] [--json]
    [--era recent|classic|both] [--keywords 关键词列表] [--repos 作者/仓库列表] [--history 轮换记录.json]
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
    console.log(`如意 Wishplay 控制台已启动。在这台电脑的浏览器里打开：\n${link}\n按 Ctrl+C 停止，停止后链接失效。`);
  },
  async console(options) {
    return commands.serve(options);
  },
  async new({ template, title, author, idea }, dir) {
    if (!dir) throw Error(usage);
    const { createGame } = await import('../packages/projects/index.js');
    title ??= path.basename(path.resolve(dir));
    const self = process.env.npm_lifecycle_event === 'start' ? 'npm start --' : 'wishplay'; // 从源码运行时没有 wishplay 这个命令
    console.log(`《${title}》建好了：${createGame(dir, { template, title, author, idea })}\n打开试玩：${self} preview "${dir}"\n怎么改，看目录里的 AGENTS.md。`);
  },
  async preview({ port }, dir) {
    if (!dir) throw Error(usage);
    const { previewGame } = await import('../packages/projects/index.js');
    const { url } = await previewGame(dir, { port: portNumber(port) });
    console.log(`在这台电脑的浏览器里打开：\n${url}\n改了代码，页面会自己刷新。按 Ctrl+C 停止。`);
  },
  async playtest({ out, json, steps, layout, sheet, fps, perf, safari, 'no-text': noText }, dir) {
    if (!dir) throw Error(usage);
    const { describePlaytest, playtest } = await import('../packages/projects/playtest.js');
    // 进度写到标准错误，标准输出里还是只有结果
    const tell = line => console.error(line.replace(/\p{C}+/gu, ' '));
    const report = await playtest(dir, { out, planFile: steps, checkLayout: Boolean(layout), checkFps: Boolean(fps), collectPerf: Boolean(perf), contactSheet: Boolean(sheet), noText: Boolean(noText), safari: Boolean(safari), tell });
    console.log(json ? JSON.stringify(report, null, 2) : describePlaytest(report));
    if (!report.ok) process.exitCode = 1;
  },
  async sound({ preset, seed }, dir, file) {
    if (!dir || !file) throw Error(usage);
    const { makeSound } = await import('../packages/assets/sound.js');
    const res = makeSound({ dir, file, ...(preset && { preset }), ...(seed !== undefined && { seed: Number(seed) }) });
    console.log(`已生成 ${res.file}（${res.preset}，seed=${res.seed}，${res.durationMs} ms，${res.bytes} 字节）${res.creditUpdated ? '，已登记到 credits.json' : ''}`);
  },
  async sprite(opts, action, dir, file) {
    const { tile, scale, start, anim, spec, out, json } = opts;
    if (!dir || !file) throw Error(usage);
    if (action === 'make') {
      const { makeSprite } = await import('../packages/assets/sprite.js');
      const raw = spec && spec !== '-' ? fs.readFileSync(spec, 'utf8') : fs.readFileSync(0, 'utf8');
      const parsed = JSON.parse(raw);
      const res = makeSprite({
        dir,
        file,
        ...parsed,
        ...(scale !== undefined && { scale: Number(scale) })
      });
      console.log(json ? JSON.stringify(res, null, 2) : `已绘制 ${res.rel}（${res.width}×${res.height}，${res.frames} 帧，${res.bytes} 字节）${res.creditUpdated ? '，已登记到 credits.json' : ''}`);
      return;
    }
    if (action === 'clean') {
      const { cleanSprite, describeSpriteClean } = await import('../packages/assets/sprite.js');
      const [fw, fh] = tile ? tile.split('x').map(Number) : [];
      const pixelGrid = opts['pixel-size'] !== undefined
        ? Number(opts['pixel-size'])
        : Boolean(opts['pixel-grid']);
      const hardAlpha = opts['hard-alpha'] ? true : opts['soft-alpha'] ? false : undefined;
      const res = await cleanSprite({
        dir,
        file,
        ...(out && { out }),
        ...(opts.key !== undefined && { keyColor: opts.key }),
        ...(opts.tolerance !== undefined && { tolerance: Number(opts.tolerance) }),
        ...(opts['no-holes'] && { clearHoles: false }),
        ...(opts['no-despill'] && { despill: false }),
        ...(hardAlpha !== undefined && { hardAlpha }),
        pixelGrid,
        ...(opts.slice && { slice: opts.slice }),
        ...(opts.cols !== undefined && { cols: Number(opts.cols) }),
        ...(opts.rows !== undefined && { rows: Number(opts.rows) }),
        ...(opts.columns !== undefined && { columns: Number(opts.columns) }),
        ...(opts['drop-empty'] && { dropEmpty: true }),
        ...(fw !== undefined && { frameWidth: fw, frameHeight: fh || fw }),
        ...(opts.align && { align: opts.align }),
        ...(opts.padding !== undefined && { padding: Number(opts.padding) })
      });
      console.log(json ? JSON.stringify(res, null, 2) : describeSpriteClean(res));
      return;
    }
    if (action !== 'inspect') throw Error(usage);
    const { describeSpriteInspect, inspectSprite } = await import('../packages/assets/sprite.js');
    const [w, h] = (tile ?? '16').split('x').map(Number);
    const animations = anim ? anim.split(';').map(part => part.trim()).filter(Boolean).map(spec => {
      const [name, list] = spec.split(':');
      const frames = (list ?? '').split(',').map(s => s.trim()).filter(Boolean).map(Number);
      return { name: name?.trim(), frames };
    }) : undefined;
    const res = await inspectSprite({
      dir,
      file,
      tileWidth: w,
      tileHeight: h || w,
      ...(scale !== undefined && { scale: Number(scale) }),
      ...(start !== undefined && { start: Number(start) }),
      ...(animations?.length && { animations }),
      ...(out && { out })
    });
    console.log(json ? JSON.stringify(res, null, 2) : describeSpriteInspect(res));
  },
  async model(opts, action, dir, file) {
    if (!dir || !file) throw Error(usage);
    const { describeModelInspect, describeModelOptimize, inspectModel, optimizeModel } = await import('../packages/assets/model.js');
    if (action === 'inspect') {
      const res = await inspectModel({
        dir,
        file,
        render: !opts['no-render'],
        ...(opts.size !== undefined && { size: Number(opts.size) }),
        ...(opts.angles && { angles: opts.angles.split(',').map(s => s.trim()).filter(Boolean) }),
        ...(opts.card && { card: opts.card }),
        ...(opts.out && { out: opts.out }),
        ...(opts.anim && { animations: opts.anim.split(',').map(s => s.trim()).filter(Boolean) })
      });
      console.log(opts.json ? JSON.stringify(res, null, 2) : describeModelInspect(res));
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (action === 'optimize') {
      const res = await optimizeModel({
        dir,
        file,
        ...(opts.out && { out: opts.out }),
        merge: !opts['no-merge'],
        compress: !opts['no-compress'],
        ...(opts.simplify !== undefined && { simplify: Number(opts.simplify) }),
        ...(opts['max-texture'] !== undefined && { maxTextureSize: Number(opts['max-texture']) }),
        ...(opts.lods && { lods: opts.lods.split(',').map(s => Number(s.trim())) })
      });
      console.log(opts.json ? JSON.stringify(res, null, 2) : describeModelOptimize(res));
      return;
    }
    throw Error(usage);
  },
  async check({ json, cover: file }, dir) {
    if (!dir) throw Error(usage);
    const { checkGame, describeReport } = await import('../packages/checks/index.js');
    const { cover, ...report } = await checkGame(dir, { cover: Boolean(file) });
    console.log(json ? JSON.stringify(report, null, 2) : describeReport(report));
    if (cover) fs.writeFileSync(file, cover);
    if (file) console.error(cover ? `封面存到了 ${path.resolve(file)}` : '没有截到封面');
    if (!report.ok) process.exitCode = 1;
  },
  async prepare({ repo, tag, dist, 'no-web': offline }, dir) {
    if (!dir || !repo || !tag) throw Error(usage);
    const { describePublish, preparePublish } = await import('../packages/projects/publish.js');
    const { createGitHub, localToken } = await import('../packages/registry/github.js');
    console.log(describePublish(await preparePublish(dir, { repo, tag, dist, web: !offline }, createGitHub({ token: localToken() }))));
  },
  async library({ source, device, online, limit, json }, action, ...args) {
    const { describeFork, describeSearch, loadLibrary, prepareFork, searchLibrary } = await import('../packages/registry/library.js');
    const { games, blockedIds } = await loadLibrary({ ...(source && { source }) });
    if (action === 'search') {
      const result = searchLibrary(games, { query: args.join(' '), device, onlineOnly: Boolean(online), ...(limit && { limit: Number(limit) }) });
      console.log(json ? JSON.stringify(result, null, 2) : describeSearch(result));
      return;
    }
    if (action === 'fork') {
      const [id, dir] = args;
      const plan = prepareFork(games, { id, dir, blockedIds });
      console.log(json ? JSON.stringify(plan, null, 2) : describeFork(plan));
      return;
    }
    throw Error(usage);
  },
  async entry({ tag, branch, asset, entry: page, out }, target) {
    if (!target) throw Error(usage);
    const { describeReport } = await import('../packages/checks/index.js');
    const { entryPath } = await import('../packages/formats/index.js');
    const { buildEntry, formatEntry, whyNotOnline } = await import('../packages/registry/entry.js');
    const { createGitHub, localToken } = await import('../packages/registry/github.js');
    const fromFile = target.endsWith('.json');
    if (fromFile && (tag || branch || asset || page)) throw Error('用条目文件时，版本以文件里写的为准，不能再加 --tag、--branch、--asset 和 --entry');
    if (!fromFile && !/^[^/\s]+\/[^/\s]+$/.test(target)) throw Error('仓库要写成 作者/仓库名');
    const draft = fromFile ? JSON.parse(fs.readFileSync(target, 'utf8')) : { id: target, status: 'listed', release: { tag, branch, asset, entry: page } };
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
  async refresh({ only, write, out, json }, dir) {
    if (!dir) throw Error(usage);
    const { describeRefresh, refreshRegistry } = await import('../packages/registry/refresh.js');
    const { createGitHub, localToken } = await import('../packages/registry/github.js');
    const report = await refreshRegistry(dir, createGitHub({ token: localToken() }), { only, write });
    if (out) {
      const dest = path.resolve(out);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, `${JSON.stringify(report, null, 2)}\n`);
    }
    console.log(json ? JSON.stringify(report, null, 2) : describeRefresh(report));
    if (report.failed) process.exitCode = 1;
  },
  async scan({ registry, out, limit, topics, since, era, keywords, repos, history, json }) {
    const { describeScan, scanCandidates } = await import('../packages/registry/scan.js');
    const { createGitHub, localToken } = await import('../packages/registry/github.js');
    const options = {
      ...(registry && { registryDir: registry }),
      ...(out && { out }),
      ...(limit && { limit: Number(limit) }),
      ...Object.fromEntries(Object.entries({ topics: topics ?? (keywords ? '' : undefined), keywords, repos })
        .filter(([, value]) => value !== undefined).map(([key, value]) => [key, value.split(',').map(s => s.trim()).filter(Boolean)])),
      era, history,
      ...(since && { since })
    };
    const report = await scanCandidates(createGitHub({ token: localToken() }), options);
    console.log(json ? JSON.stringify(report, null, 2) : describeScan(report));
    if (report.searchErrors.length) process.exitCode = 1;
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
      branch: { type: 'string' },
      asset: { type: 'string' },
      entry: { type: 'string' },
      dist: { type: 'string' },
      out: { type: 'string' },
      only: { type: 'string' },
      write: { type: 'boolean' },
      registry: { type: 'string' },
      limit: { type: 'string' },
      topics: { type: 'string' },
      era: { type: 'string' },
      keywords: { type: 'string' },
      repos: { type: 'string' },
      history: { type: 'string' },
      since: { type: 'string' },
      steps: { type: 'string' },
      layout: { type: 'boolean' },
      safari: { type: 'boolean' },
      sheet: { type: 'boolean' },
      fps: { type: 'boolean' },
      perf: { type: 'boolean' },
      'no-text': { type: 'boolean' },
      cover: { type: 'string' },
      preset: { type: 'string' },
      seed: { type: 'string' },
      tile: { type: 'string' },
      scale: { type: 'string' },
      start: { type: 'string' },
      anim: { type: 'string' },
      spec: { type: 'string' },
      key: { type: 'string' },
      tolerance: { type: 'string' },
      'pixel-grid': { type: 'boolean' },
      'pixel-size': { type: 'string' },
      slice: { type: 'string' },
      cols: { type: 'string' },
      rows: { type: 'string' },
      columns: { type: 'string' },
      'drop-empty': { type: 'boolean' },
      align: { type: 'string' },
      padding: { type: 'string' },
      'hard-alpha': { type: 'boolean' },
      'soft-alpha': { type: 'boolean' },
      'no-despill': { type: 'boolean' },
      'no-holes': { type: 'boolean' },
      size: { type: 'string' },
      angles: { type: 'string' },
      card: { type: 'string' },
      'no-render': { type: 'boolean' },
      simplify: { type: 'string' },
      lods: { type: 'string' },
      'max-texture': { type: 'string' },
      'no-merge': { type: 'boolean' },
      'no-compress': { type: 'boolean' },
      source: { type: 'string' },
      device: { type: 'string' },
      online: { type: 'boolean' },
      template: { type: 'string' },
      title: { type: 'string' },
      author: { type: 'string' },
      idea: { type: 'string' },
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
