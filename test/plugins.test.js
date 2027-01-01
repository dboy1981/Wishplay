import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test, { after, before } from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { unzipSync } from 'fflate';
import pkg from '../package.json' with { type: 'json' };
import { publicFiles } from '../packages/checks/index.js';
import { fakeGitHub } from './fake-github.js';
import { copyGame, goodGame, root, tempDir } from './helpers.js';

const toolNames = [
  'project_create',
  'preview',
  'playtest',
  'sound_make',
  'sprite_inspect',
  'sprite_make',
  'sprite_clean',
  'model_inspect',
  'model_optimize',
  'publish_check',
  'publish_prepare',
  'library_search'
];

// 打包到仓库外面，里面少带了什么，用的时候就会出错
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wishplay-test-')), 'plugins');
const cindyDir = path.join(out, 'cindy');
before(() => execFileSync(process.execPath, [path.join(root, 'distribution', 'build-plugins.mjs'), out], { stdio: ['ignore', 'ignore', 'inherit'] }));
after(() => fs.promises.rm(path.dirname(out), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

async function connect(t, transport) {
  const client = new Client({ name: 'wishplay-test', version: '1.0.0' });
  await client.connect(transport);
  t.after(() => client.close());
  return client;
}

const run = file => ['-e', `require(${JSON.stringify(file)})`];

// 照 Cindy 的做法运行插件：main.js 在沙箱里，只能通过 cindy 办事；worker.cjs 在另一个进程里。返回调用工具的函数
async function runCindy(t, env, preview) {
  const transport = new StdioClientTransport({ command: process.execPath, args: run(path.join(cindyDir, 'node', 'worker.cjs')), env });
  const send = transport.send.bind(transport);
  transport.send = message => send(message.method === 'tools/call' ? { ...message, cindy: { cancelWithCall: true } } : message);
  const worker = await connect(t, transport);
  let receive;
  const waiting = new Map();
  const cindy = {
    preview,
    onHostMessage: listener => { receive = listener; },
    send: ({ type, callId, ...message }) => type === 'tool-result' && waiting.get(callId)(message),
    node: {
      async request({ method, params, timeoutMs, maxTotalMs }) {
        assert.equal(method, 'tools/call');
        assert.ok(timeoutMs <= 120_000 && maxTotalMs <= 900_000);
        return { ok: true, result: await worker.callTool(params) };
      }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(cindyDir, 'main.js'), 'utf8'), { cindy, setInterval, clearInterval });
  return (tool, args, task) => new Promise(resolve => {
    const callId = `call-${waiting.size + 1}`;
    waiting.set(callId, resolve);
    receive({ type: 'tool-call', tool, callId, args: { ...args, session_context: { session_id: 'task', workdir_is_local: true, workdir_is_read_only: false, ...task } } });
  });
}

test('Cindy 插件：五个工具都能用，文字和画面都交回去', { timeout: 180_000 }, async t => {
  const hub = fakeGitHub(t);
  const opened = [];
  const call = await runCindy(t, { ...(await hub.env(t)), WISHPLAY_HOME: tempDir(t) }, async request => {
    opened.push(request);
    return { ok: opened.length === 1, message: '太快了' };
  });
  const workdir = tempDir(t);

  // 相对路径从任务的工作目录算起
  const made = await call('project_create', { dir: 'game', template: '3d', title: '云上灯塔', author: 'lamp' }, { workdir });
  assert.equal(made.ok, true, made.message);
  const game = path.join(workdir, 'game');
  assert.match(fs.readFileSync(path.join(game, 'AGENTS.md'), 'utf8'), /《云上灯塔》/);

  // 不传 dir 时自动保存到默认作品目录（由 WISHPLAY_HOME 隔离到测试临时目录）
  const autoMade = await call('project_create', { template: '2d', title: '默认目录测试' }, { workdir });
  assert.equal(autoMade.ok, true, autoMade.message);
  assert.match(autoMade.result.text, /默认目录测试/);

  const { result: { url, text } } = await call('preview', { dir: game }, { workdir });
  assert.match(await (await fetch(url)).text(), /<title>云上灯塔<\/title>/);
  assert.deepEqual({ ...opened[0] }, { url, sessionId: 'task', reuseExisting: true });
  assert.match(text, /^已经在电脑的右侧栏里打开/);
  assert.match((await call('preview', { dir: game }, { workdir })).result.text, /^右侧栏没有打开：太快了。/);

  const played = await call('playtest', { dir: goodGame, screen: 'phone', steps: [{ shot: '一' }, { shot: '二' }, { shot: '三' }] });
  assert.equal(played.ok, true, played.message);
  assert.match(played.result.text, /^✓ 试玩（手机竖着拿）：3 步都做完了\n[^]*图片太多，下面只附最后 2 张，其他的看文件。$/);
  assert.deepEqual(Array.from(played.images, ({ data }) => Buffer.from(data, 'base64').subarray(0, 2).toString('hex')), ['ffd8', 'ffd8']);
  fs.rmSync(played.result.text.match(/截图在 (.*)/)[1], { recursive: true, force: true, maxRetries: 3 });

  const checked = await call('publish_check', { dir: goodGame, cover: true });
  assert.equal(checked.ok, true, checked.message);
  assert.match(checked.result.text, /9 项检查全部通过。$/);
  assert.equal(checked.images.length, 1);
  const prepared = await call('publish_prepare', { dir: copyGame(t, game => { game.publishers = ['lamp']; }), repo: 'lamp/lamp-cindy', tag: 'v1.0.0' }); // 仓库名和别的测试文件不同：同一个仓库只留最近备好的一份，同时跑会互相删
  assert.equal(prepared.ok, true, prepared.message);
  assert.match(prepared.result.text, /^lamp\/lamp-cindy v1\.0\.0 备好了，还没有公开任何东西。/);
  assert.equal(prepared.images.length, 1);
  fs.rmSync(path.dirname(prepared.result.text.match(/同意以后，到 (.*) 里/)[1]), { recursive: true, force: true, maxRetries: 3 });

  const sounded = await call('sound_make', { dir: 'game', file: 'assets/sounds/coin.wav', preset: 'pickup', seed: 3 }, { workdir });
  assert.equal(sounded.ok, true, sounded.message);
  assert.match(sounded.result.text, /已生成音效：assets\/sounds\/coin\.wav/);

  const painted = await call('sprite_make', { dir: 'game', file: 'assets/dot.png', palette: { X: '#ff0' }, frames: ['XX', 'XX'] }, { workdir });
  assert.equal(painted.ok, true, painted.message);
  assert.equal(painted.images.length, 1);

  const cleanedSprite = await call('sprite_clean', { dir: 'game', file: 'assets/dot.png', out: 'assets/dot.clean.png', keyColor: 'none', padding: 1 }, { workdir });
  assert.equal(cleanedSprite.ok, true, cleanedSprite.message);
  assert.match(cleanedSprite.result.text, /已清理精灵图：assets\/dot\.png/);
  assert.equal(cleanedSprite.images.length, 1);

  fs.mkdirSync(path.join(workdir, 'game', 'assets', 'models'), { recursive: true });
  fs.copyFileSync(path.join(root, 'templates/3d/assets/models/character.glb'), path.join(workdir, 'game/assets/models/character.glb'));
  const optModel = await call('model_optimize', { dir: 'game', file: 'assets/models/character.glb', out: 'assets/models/character.opt.glb', compress: true }, { workdir });
  assert.equal(optModel.ok, true, optModel.message);
  assert.match(optModel.result.text, /已优化模型：assets\/models\/character\.glb/);
  const checkedModel = await call('model_inspect', { dir: 'game', file: 'assets/models/character.opt.glb', render: false }, { workdir });
  assert.equal(checkedModel.ok, true, checkedModel.message);
  assert.match(checkedModel.result.text, /550 三角面/);

  // 用不了的时候说清楚。文件不在这台电脑上，或者不能改，就不去碰
  for (const [tool, args, task, expected] of [
    ['publish_check', { dir: 'game' }, {}, /请传完整路径$/],
    ['publish_check', { dir: `${goodGame}-nope` }, {}, /^找不到游戏目录/],
    ['publish_check', { dir: 'game' }, { workdir, workdir_is_local: false }, /文件在另一台电脑上/],
    ['project_create', { dir: 'game2', template: '2d', title: '新' }, { workdir, workdir_is_read_only: true }, /不能改文件/],
    ['sound_make', { dir: 'game', file: 'assets/sounds/ro.wav' }, { workdir, workdir_is_read_only: true }, /不能改文件/],
    ['sprite_clean', { dir: 'game', file: 'assets/dot.png' }, { workdir, workdir_is_read_only: true }, /不能改文件/],
    ['model_optimize', { dir: 'game', file: 'assets/models/character.glb' }, { workdir, workdir_is_read_only: true }, /不能改文件/],
    ['model_inspect', { dir: 'game', file: 'assets/models/character.glb', card: 'assets/cards/ro.png' }, { workdir, workdir_is_read_only: true }, /不能改文件/]
  ]) {
    const { ok, message } = await call(tool, args, task);
    assert.equal(ok, false);
    assert.match(message, expected);
  }
  assert.deepEqual(fs.readdirSync(workdir), ['game']);
});

test('Cindy 插件的后台把消息换成标准的 MCP 写法，停止时补一条取消通知', { timeout: 20_000 }, async t => {
  const dir = tempDir(t);
  fs.cpSync(path.join(cindyDir, 'node'), path.join(dir, 'node'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'wishplay/apps/service'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'wishplay/apps/service/mcp.mjs'), 'export const startMcp = ({ input }) => input.pipe(process.stdout);');
  const [flag, code] = run(path.join(dir, 'node', 'worker.cjs'));
  const child = spawn(process.execPath, [flag, `globalThis.__CINDY_NODE__ = { bindHostServices: () => ({ signal: AbortSignal.timeout(500) }) }; ${code}`], { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value);
  const message = { jsonrpc: '2.0', id: '7', method: 'tools/call', params: { name: 'playtest', arguments: { dir: '/游戏' } } };
  child.stdin.write(`${JSON.stringify({ ...message, cindy: { cancelWithCall: true } })}\n`);
  assert.deepEqual([await next(), await next()], [message, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: '7' } }]);
});

test('Cindy 插件的清单和后台一致，没有超出 Cindy 的限制', () => {
  const read = name => fs.readFileSync(path.join(cindyDir, name), 'utf8');
  const ghost = JSON.parse(read('ghost.json'));
  const en = JSON.parse(read('locales/en.json'));
  assert.equal(ghost.version, pkg.version);
  assert.equal(ghost.mainView.html, 'main-view.html');
  assert.equal(ghost.mainView.navIcon, 'assets/nav.svg');
  assert.equal(ghost.mainView.open, 'page');
  assert.equal(en.mainView.title, 'Wishplay Console');
  assert.equal(ghost.pick, true);
  assert.equal(ghost.workspace, undefined); // 不再弹窗让用户选文件夹
  assert.deepEqual(ghost.agent, { tasks: true, targets: true });
  assert.deepEqual(ghost.tools.map(({ name }) => name), toolNames);
  assert.deepEqual(Object.keys(en.tools), toolNames);
  for (const { name, description, parameters } of ghost.tools) {
    for (const text of [description, en.tools[name].description]) assert.ok(text.length <= 1024, name);
    assert.ok(Buffer.byteLength(JSON.stringify(parameters)) <= 16_384, name);
    if (parameters.properties?.dir) assert.match(parameters.properties.dir.description, /从任务的工作目录算起$/);
  }
  for (const { description, whenToUse } of [ghost, en]) assert.ok(description.length <= 300 && whenToUse.length <= 300);
  const manualText = read('manual/making-games/MANUAL.md');
  assert.match(manualText, /\n1\. [^\n]*project_create [^]*\n## 在 Cindy 里要注意\n/);
  const cindyRefs = [...manualText.matchAll(/references\/([a-z0-9-]+\.md)/g)].map(([, file]) => file).sort();
  assert.deepEqual(cindyRefs, ['art-consistency.md', 'feel-and-camera.md', 'level-and-balance.md', 'libraries.md', 'ui-and-controls.md']);

  const files = [...publicFiles(cindyDir).keys()].sort();
  for (const file of [
    ghost.entry,
    ghost.icon,
    ghost.node.entry,
    ghost.mainView.html,
    ghost.mainView.navIcon,
    'bridge-cindy.js',
    'workbench/app.js',
    'workbench/console-ui.js',
    'workbench/library-filters.js',
    'workbench/theme.css',
    'workbench/style.css',
    'workbench/favicon.svg',
    ...cindyRefs.map(file => `manual/making-games/references/${file}`),
    ...Object.values(ghost.readme),
    ...Object.values(ghost.locales)
  ]) assert.ok(files.includes(file), file);
  assert.deepEqual(Object.keys(unzipSync(fs.readFileSync(path.join(out, `wishplay-${pkg.version}.cindy`)))).sort(), files);
});

test('Cindy 控制台通道：同一 Worker 复用处理 wishplay/console/* 且 main.js 正确桥接宿主能力与降级', { timeout: 30_000 }, async t => {
  const home = tempDir(t);
  const child = spawn(process.execPath, run(path.join(cindyDir, 'node', 'worker.cjs')), {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, WISHPLAY_HOME: home }
  });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const rpcCall = async (id, method, params) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    while (true) {
      const msg = JSON.parse((await lines.next()).value);
      if (msg.id === id) return msg;
    }
  };

  // 同一个进程既能响应标准 MCP initialize/tools/list，也能响应 wishplay/console/* 私有 RPC
  const added = await rpcCall('c1', 'wishplay/console/projects/add', { dir: goodGame });
  assert.equal(added.error, undefined);
  assert.equal(added.result.projects.length, 1);
  const listed = await rpcCall('c2', 'wishplay/console/projects/list', {});
  assert.equal(listed.result.projects[0].dir, goodGame);

  // 验证 main.js 的 BroadcastChannel 桥接：pick、preview、targets 命中投递与拒权优雅降级
  const bus = new EventTarget();
  class FakeBroadcastChannel {
    constructor(name) { this.name = name; }
    addEventListener(type, fn) { bus.addEventListener(`${this.name}:${type}`, fn); }
    postMessage(data) { queueMicrotask(() => bus.dispatchEvent(new MessageEvent(`${this.name}:message`, { data }))); }
  }
  const sentTargets = [];
  let allowTargets = true;
  let allowSidebar = true;
  const cindy = {
    onHostMessage: () => {},
    send: () => {},
    pick: async ({ title }) => ({ ok: true, name: 'picked', path: goodGame, title }),
    preview: async ({ url }) => (allowSidebar ? { ok: true, url } : { ok: false, message: '当前没有活跃会话可承载预览标签' }),
    targets: {
      list: async () => {
        if (!allowTargets) throw Error('PERMISSION_DENIED');
        return { targets: [{ kind: 'project', id: 'proj-1', label: '示例项目', detail: path.dirname(goodGame) }] };
      },
      send: async req => { sentTargets.push(req); return { ok: true }; }
    },
    node: {
      async request({ method, params }) {
        if (method === 'wishplay/console/projects/preview') return { ok: true, result: { url: 'http://127.0.0.1:43210/' } };
        if (method === 'wishplay/console/agent-prompt') return { ok: true, result: { prompt: `请打开 ${params.dir}` } };
        return { ok: true, result: { echo: method } };
      }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(cindyDir, 'main.js'), 'utf8'), {
    cindy, BroadcastChannel: FakeBroadcastChannel, setInterval, clearInterval
  });

  const panel = new FakeBroadcastChannel('wishplay-console');
  const ask = (reqId, action, params) => new Promise(resolve => {
    const onMsg = ev => {
      if (ev.data?.type === 'console-res' && ev.data.reqId === reqId) {
        bus.removeEventListener('wishplay-console:message', onMsg);
        resolve(ev.data);
      }
    };
    panel.addEventListener('message', onMsg);
    panel.postMessage({ type: 'console-req', reqId, action, params });
  });

  const picked = await ask('r1', 'pickDirectory', { title: '选目录' });
  assert.equal(picked.ok, true);
  assert.equal(picked.result.path, goodGame);

  const previewed = await ask('r2', 'projects/preview', { dir: goodGame });
  assert.equal(previewed.ok, true);
  assert.equal(previewed.result.url, 'http://127.0.0.1:43210/'); // 只给链接，由控制台的弹窗打开

  // 放到右侧栏：没有对话时说清楚原因，不算打开
  assert.equal((await ask('r2b', 'projects/preview-sidebar', { dir: goodGame })).result.ok, true);
  allowSidebar = false;
  const noSidebar = await ask('r2c', 'projects/preview-sidebar', { dir: goodGame });
  assert.equal(noSidebar.result.ok, false);
  assert.match(noSidebar.result.message, /没有活跃会话.*先打开一个对话/);

  const dispatched = await ask('r3', 'openProjectInAgent', { dir: goodGame, intent: 'edit' });
  assert.equal(dispatched.ok, true);
  assert.equal(dispatched.result.mode, 'session');
  assert.equal(sentTargets.length, 1);

  // 新游戏还没有目录，按默认作品目录找项目；找到就发过去
  const making = await ask('r5', 'openProjectInAgent', { intent: 'create', idea: '妖怪便利店', title: '便利店', root: goodGame });
  assert.equal(making.result.mode, 'session');
  assert.equal(sentTargets[1].title, '做新游戏《便利店》');

  // 没有合适的项目就新建任务并打开，不弹窗让用户选文件夹
  const calls = [];
  let failing = {};
  const step = (name, answer) => async request => {
    calls.push([name, request]);
    if (failing[name]) throw Object.assign(Error(failing[name]), { code: failing[name] });
    return answer;
  };
  cindy.workspace = step('workspace', { ok: true });
  cindy.tasks = { create: step('create', { taskId: 'task-1', revision: 3 }), send: step('send', { runId: 'run-1' }), open: step('open', { opened: true }) };
  const elsewhere = { intent: 'create', idea: '妖怪便利店', title: '便利店', root: path.join(path.dirname(goodGame), '..', 'elsewhere') };
  const createIn = async (reqId, params, broken = {}) => {
    calls.length = 0;
    failing = broken;
    const { result } = await ask(reqId, 'openProjectInAgent', params);
    return { ...result, steps: calls.map(([name]) => name).join(' ') };
  };
  const fresh = await createIn('t1', elsewhere);
  assert.deepEqual([fresh.mode, fresh.steps], ['session', 'create send open']);
  assert.equal(calls[0][1].title, '做新游戏《便利店》');
  assert.deepEqual([calls[1][1].taskId, calls[1][1].expectedRevision, calls[1][1].text], ['task-1', 3, '请打开 undefined']);
  assert.equal(sentTargets.length, 2);

  // 做不到就把指令交给用户，并说明原因；任务已经建好的，打开它，不再建第二个
  const refused = await createIn('t2', elsewhere, { create: 'PERMISSION_DENIED' });
  assert.deepEqual([refused.mode, refused.steps], ['copy', 'create']);
  assert.match(refused.message, /没能新建任务：PERMISSION_DENIED/);
  const unsent = await createIn('t3', elsewhere, { send: 'ROUTE_UNAVAILABLE' });
  assert.deepEqual([unsent.mode, unsent.steps], ['copy', 'create send open']);
  assert.match(unsent.message, /建好了，但指令可能没有发出去：ROUTE_UNAVAILABLE/);
  assert.match((await createIn('t4', elsewhere, { open: 'NO_WINDOW' })).message, /可以在任务列表里打开/);

  // 发到项目时失败，改为新建任务；说不准有没有送到，就不再发第二遍
  const { send } = cindy.targets;
  for (const [code, mode, steps] of [['TARGET_UNAVAILABLE', 'session', 'create send open'], ['DELIVERY_UNCERTAIN', 'copy', '']]) {
    cindy.targets.send = async () => { throw Object.assign(Error(code), { code }); };
    const result = await createIn(code, { ...elsewhere, root: goodGame });
    assert.deepEqual([result.mode, result.steps], [mode, steps], code);
  }
  cindy.targets.send = send;
  delete cindy.tasks;

  // 查不了项目，也不能新建任务，就只给指令
  allowTargets = false;
  const fallback = await ask('r4', 'openProjectInAgent', { dir: goodGame, intent: 'edit' });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.result.mode, 'copy');
  assert.match(fallback.result.prompt, new RegExp(goodGame.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('DeepSeek Harness 插件：解开安装包就能启动，和 Cindy 里的是同一份', { timeout: 60_000 }, async t => {
  const installed = path.join(out, 'dsh-installed');
  fs.mkdirSync(installed, { recursive: true });
  // 用相对路径调用 tar，避免 Windows 上的 GNU tar 把 C:\ 当成远程主机名
  execFileSync('tar', ['-xzf', `dsh-plugin-wishplay-${pkg.version}.tgz`, '-C', 'dsh-installed'], { cwd: out });
  const dir = path.join(installed, 'package');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  assert.equal(manifest.version, pkg.version);
  for (const file of [manifest.main, manifest.icon, manifest.dsh.bundle.patch, 'locale/zh.json', 'locale/en.json', 'README.md', 'LICENSE']) assert.ok(fs.existsSync(path.join(dir, file)), file);
  assert.match(fs.readFileSync(path.join(dir, 'cordis.patch.yml'), 'utf8'), new RegExp(`name: ${manifest.name}$`, 'm'));

  const plugin = await import(pathToFileURL(path.join(dir, manifest.main)));
  assert.deepEqual(plugin.inject, ['mcpManager']);
  const servers = [];
  plugin.apply({ mcpManager: { register: (...server) => servers.push(server) } });
  const [[name, { transport, command, args, env, toolCallTimeoutMs }]] = servers;
  assert.deepEqual([servers.length, name, transport, toolCallTimeoutMs > 600_000], [1, 'wishplay', 'stdio', true]);
  const client = await connect(t, new StdioClientTransport({ command, args, env }));
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name), toolNames);
  assert.match(client.getInstructions(), /^用户想做 HTML 小游戏/);
  const made = await client.callTool({ name: 'project_create', arguments: { dir: path.join(tempDir(t), 'game'), template: '2d', title: '新游戏' } });
  assert.match(made.content[0].text, /^建好了：/);

  const list = dir => [...publicFiles(dir)].map(([name, file]) => [name, fs.statSync(file).size]).sort();
  assert.deepEqual(list(path.join(dir, 'wishplay')), list(path.join(cindyDir, 'wishplay')));
  assert.match(fs.readFileSync(path.join(dir, 'wishplay/THIRD-PARTY-NOTICES.txt'), 'utf8'), /^hono [\d.]+ \(MIT\)\n\nMIT License$/m);
});

test('Claude Code 和 Codex 插件：照两家的清单都能启动，技能和安装包齐全', { timeout: 60_000 }, async t => {
  const market = path.join(out, 'coding-agents');
  const read = (...names) => JSON.parse(fs.readFileSync(path.join(market, ...names), 'utf8'));
  const claudeMarket = read('.claude-plugin/marketplace.json');
  const codexMarket = read('.agents/plugins/marketplace.json');
  const source = claudeMarket.plugins[0].source;
  assert.equal(codexMarket.plugins[0].source.path, source);
  const dir = path.join(market, source);
  const claude = read(source, '.claude-plugin/plugin.json');
  const codex = read(source, '.codex-plugin/plugin.json');
  for (const { name, version } of [claude, codex]) assert.deepEqual([name, version], ['wishplay', pkg.version]);
  for (const { name, plugins } of [claudeMarket, codexMarket]) assert.deepEqual([name, plugins.map(({ name }) => name)], ['wishplay', ['wishplay']]);
  for (const file of [codex.skills, codex.mcpServers, codex.interface.logo, codex.interface.composerIcon, 'README.md', 'LICENSE']) assert.ok(fs.existsSync(path.join(dir, file)), file);

  // Claude Code 把插件目录填进参数，从用户的项目里启动；Codex 不填，从插件目录启动
  const { command, args } = claude.mcpServers.wishplay;
  const { cwd, tool_timeout_sec: seconds, ...codexServer } = read(source, codex.mcpServers).mcpServers.wishplay;
  assert.ok(seconds > 600);
  const project = fs.mkdtempSync(path.join(path.dirname(out), 'project-')); // 程序都关了以后，和插件一起删
  for (const server of [
    { command, args: args.map(arg => arg.replace('${CLAUDE_PLUGIN_ROOT}', dir)), cwd: project },
    { command: codexServer.command, args: codexServer.args, cwd: path.join(dir, cwd) }
  ]) {
    const client = await connect(t, new StdioClientTransport(server));
    assert.deepEqual((await client.listTools()).tools.map(({ name }) => name), toolNames);
    const made = await client.callTool({ name: 'project_create', arguments: { dir: path.join(tempDir(t), 'game'), template: '2d', title: '新游戏' } });
    assert.match(made.content[0].text, /^建好了：/);
  }

  // 技能的名字和目录一样，写到的工具都真的有
  const skills = path.join(dir, codex.skills);
  assert.deepEqual(fs.readdirSync(skills).sort(), ['make-wishplay-game', 'publish-to-wishplay']);
  for (const name of fs.readdirSync(skills)) {
    const text = fs.readFileSync(path.join(skills, name, 'SKILL.md'), 'utf8');
    const [, title, description] = text.match(/^---\nname: (.+)\ndescription: (.+)\n---\n/);
    assert.equal(title, name);
    assert.ok(description.length <= 1024, name);
    for (const [, tool] of text.matchAll(/`([a-z]+_[a-z]+)`/g)) assert.ok(toolNames.includes(tool), `${name} 写了没有的工具 ${tool}`);
    const refLinks = [...text.matchAll(/\(references\/([a-z0-9-]+\.md)\)/g)].map(([, file]) => file).sort();
    if (name === 'make-wishplay-game') {
      assert.deepEqual(refLinks, ['art-consistency.md', 'feel-and-camera.md', 'level-and-balance.md', 'libraries.md', 'ui-and-controls.md']);
      const refDir = path.join(skills, name, 'references');
      assert.deepEqual(fs.readdirSync(refDir).sort(), refLinks);
      for (const file of refLinks) {
        const refText = fs.readFileSync(path.join(refDir, file), 'utf8');
        assert.equal(refText, fs.readFileSync(path.join(cindyDir, 'manual/making-games/references', file), 'utf8'), file);
        for (const [, tool] of refText.matchAll(/`([a-z]+_[a-z]+)`/g)) assert.ok(toolNames.includes(tool), `${file} 写了没有的工具 ${tool}`);
      }
    }
  }

  const list = dir => [...publicFiles(dir)].map(([name, file]) => [name, fs.statSync(file).size]).sort();
  assert.deepEqual(list(path.join(dir, 'wishplay')), list(path.join(cindyDir, 'wishplay')));
  const files = fs.readdirSync(market, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.relative(market, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
  assert.deepEqual(Object.keys(unzipSync(fs.readFileSync(path.join(out, `wishplay-coding-agents-${pkg.version}.zip`)))).sort(), files.sort());
});
