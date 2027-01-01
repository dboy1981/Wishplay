// 打包插件：Cindy 用的 .cindy，DeepSeek Harness 用的 .tgz，Claude Code 和 Codex 共用的 .zip，放在 dist/plugins/，旁边留着没有压缩的目录。
// 几边装的是同一份如意，依赖都带上了，装好就能用，不会再下载东西。
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { publicFiles } from '../packages/checks/index.js';
import pkg from '../package.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.resolve(process.argv[2] ?? path.join(root, 'dist/plugins'));
const copy = (from, to, options) => fs.cpSync(path.join(root, from), to, { recursive: true, ...options });

// 用到的开源库，每个都附上许可证全文
function notices(inputs) {
  const names = new Set(inputs.map(input => input.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean));
  return [...names].sort().map(name => {
    const dir = path.join(root, 'node_modules', name);
    const { version, license } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const file = fs.readdirSync(dir).find(file => /^licen[cs]e/i.test(file));
    if (!file) throw Error(`${name} 没有带许可证全文，先确认能不能放进插件`);
    return `${name} ${version} (${license})\n\n${fs.readFileSync(path.join(dir, file), 'utf8').trim()}\n`;
  }).join(`\n${'-'.repeat(80)}\n\n`);
}

// 如意本身：打成一个文件的程序、控制浏览器的库和游戏模板。
// 程序放得和源码里一样深，里面找模板的相对路径才对得上
async function buildWishplay(dir) {
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ['apps/service/mcp.js'],
    outfile: path.join(dir, 'apps/service/mcp.mjs'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22.13',
    charset: 'utf8',
    legalComments: 'none',
    metafile: true,
    banner: { js: "import { createRequire as makeRequire } from 'node:module';\nconst require = makeRequire(import.meta.url);" }, // 有的库还在用 require
    plugins: [{
      name: 'playwright-core',
      // 它要读自己目录里的文件，不能打进来，原样放在旁边
      setup: ({ onResolve }) => onResolve({ filter: /^playwright-core$/ }, () => ({ path: '../../playwright-core/index.mjs', external: true }))
    }, {
      name: 'stub-sharp',
      // @gltf-transform/functions 的可选贴图管线引用了平台原生 sharp；如意用断网浏览器 Canvas 缩放贴图，不打入原生二进制
      setup: ({ onResolve, onLoad }) => {
        onResolve({ filter: /^sharp$/ }, () => ({ path: 'sharp', namespace: 'stub-sharp' }));
        onLoad({ filter: /.*/, namespace: 'stub-sharp' }, () => ({ contents: 'export default function() { throw new Error("sharp is not bundled in Wishplay"); }', loader: 'js' }));
      }
    }]
  });
  // 网页版的调试界面、命令行和类型说明用不到
  const unused = /playwright-core[\\/](bin|types|cli\.js|index\.d\.ts|README\.md|lib[\\/](entry|tools|vite))$/;
  copy('node_modules/playwright-core', path.join(dir, 'playwright-core'), { filter: file => !unused.test(file) });
  for (const [name, file] of publicFiles(path.join(root, 'templates'))) {
    const target = path.join(dir, 'templates', name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(file, target);
  }
  copy('LICENSE', path.join(dir, 'LICENSE'));
  copy('upstreams.yaml', path.join(dir, 'upstreams.yaml'));
  fs.writeFileSync(path.join(dir, 'THIRD-PARTY-NOTICES.txt'), notices(Object.keys(metafile.inputs)));
}

function buildDeepSeek(dir) {
  copy('plugins/deepseek', dir);
  copy('plugins/icon.png', path.join(dir, 'icon.png'));
  copy('LICENSE', path.join(dir, 'LICENSE'));
  fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({
    name: 'dsh-plugin-wishplay',
    version: pkg.version,
    description: 'Make, play and publish small web games with Wishplay in DeepSeek Harness.',
    license: pkg.license,
    repository: pkg.repository,
    type: 'module',
    main: './index.js',
    exports: { '.': './index.js', './package.json': './package.json', './locale/*.json': './locale/*.json', './icon': './icon.png' },
    icon: './icon.png',
    files: ['cordis.patch.yml', 'icon.png', 'index.js', 'locale/', 'server.js', 'wishplay/'],
    engines: { ...pkg.engines, dsh: '>=0.2.0-rc.2' },
    dsh: { bundle: { patch: './cordis.patch.yml' } }
  }, null, 2)}\n`);
  execSync(`npm pack --pack-destination "${out}"`, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
}

// 启动打好的后台，问它有哪些工具。启动不了的包，在这里就会失败
async function askTools(dir) {
  const client = new Client({ name: 'wishplay-build', version: pkg.version });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(dir, 'server.js')] }));
  try {
    return { tools: (await client.listTools()).tools, instructions: client.getInstructions() };
  } finally {
    await client.close();
  }
}

// ghost.json 里只写了和别处不一样的，版本和工具在这里补上，保证和后台的一致
function buildCindy(dir, { tools, instructions }) {
  copy('plugins/cindy', dir);
  copy('plugins/icon.png', path.join(dir, 'icon.png'));
  for (const file of ['theme.css', 'style.css', 'favicon.svg', 'console-ui.js', 'library-filters.js', 'app.js']) {
    copy(`apps/workbench/${file}`, path.join(dir, 'workbench', file));
  }
  const ghost = JSON.parse(fs.readFileSync(path.join(dir, 'ghost.json'), 'utf8'));
  ghost.version = pkg.version;
  ghost.tools = tools.map(({ name, description, inputSchema: { $schema, ...parameters } }) => {
    if (parameters.properties?.dir) parameters.properties.dir.description += '。也可以写相对路径，从任务的工作目录算起';
    return { name, description, parameters, ...ghost.tools.find(tool => tool.name === name) };
  });
  fs.writeFileSync(path.join(dir, 'ghost.json'), `${JSON.stringify(ghost, null, 2)}\n`);
  const manual = path.join(dir, 'manual/making-games/MANUAL.md');
  fs.writeFileSync(manual, fs.readFileSync(manual, 'utf8').replace('{{instructions}}', () => instructions));
  copy('skills/make-wishplay-game/references', path.join(dir, 'manual/making-games/references'));
  const files = Object.fromEntries([...publicFiles(dir)].map(([name, file]) => [name, fs.readFileSync(file)]));
  fs.writeFileSync(path.join(out, `wishplay-${pkg.version}.cindy`), zipSync(files));
}

// Claude Code 和 Codex 共用一个目录：外层是插件市场，里面是插件。两家的清单各写各的，技能和如意是同一份。
// 发版时这个目录整个放到 plugins 分支，用户从那里安装
function buildCodingAgents(dir) {
  const plugin = path.join(dir, 'plugins/wishplay');
  const writeJson = (name, value) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  };
  copy('skills', path.join(plugin, 'skills'));
  copy('plugins/deepseek/server.js', path.join(plugin, 'server.mjs'));
  copy('plugins/icon.png', path.join(plugin, 'icon.png'));
  for (const target of [dir, plugin]) {
    copy('plugins/coding-agents/README.md', path.join(target, 'README.md'));
    copy('LICENSE', path.join(target, 'LICENSE'));
  }

  const description = 'Make, play and publish small web games: templates, offline playtests, sound and sprite tools, and release checks.';
  const about = {
    name: 'wishplay',
    version: pkg.version,
    description,
    author: { name: 'Wishplay', url: 'https://github.com/dboy1981/Wishplay' },
    homepage: pkg.homepage,
    repository: 'https://github.com/dboy1981/Wishplay',
    license: pkg.license,
    keywords: ['game', 'html5', 'phaser', 'threejs', 'playtest']
  };
  const category = 'Creativity';

  // Claude Code 会把 ${CLAUDE_PLUGIN_ROOT} 换成插件装在哪里，skills/ 不用写也会读
  writeJson('.claude-plugin/marketplace.json', {
    name: 'wishplay',
    description,
    owner: { name: 'Wishplay' },
    plugins: [{ name: 'wishplay', source: './plugins/wishplay', description, category }]
  });
  writeJson('plugins/wishplay/.claude-plugin/plugin.json', {
    ...about,
    displayName: 'Wishplay',
    mcpServers: { wishplay: { command: 'node', args: ['--no-warnings', '${CLAUDE_PLUGIN_ROOT}/server.mjs'] } }
  });

  // Codex 从插件目录启动后台，只传写明的环境变量。自动试玩最多 600 秒，它默认等不了这么久
  writeJson('.agents/plugins/marketplace.json', {
    name: 'wishplay',
    interface: { displayName: 'Wishplay' },
    plugins: [{
      name: 'wishplay',
      source: { source: 'local', path: './plugins/wishplay' },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
      category
    }]
  });
  writeJson('plugins/wishplay/.codex-plugin/plugin.json', {
    ...about,
    skills: './skills/',
    mcpServers: './codex.mcp.json',
    interface: {
      displayName: 'Wishplay',
      shortDescription: 'Make and play small web games',
      longDescription: description,
      developerName: 'Wishplay',
      category,
      capabilities: ['Read', 'Write'],
      websiteURL: about.repository,
      defaultPrompt: ['Make a small web game that works on phones', 'Playtest my web game and fix what you find'],
      composerIcon: './icon.png',
      logo: './icon.png'
    }
  });
  writeJson('plugins/wishplay/codex.mcp.json', {
    mcpServers: {
      wishplay: {
        command: 'node',
        args: ['--no-warnings', './server.mjs'],
        cwd: '.',
        env_vars: ['WISHPLAY_BROWSER', 'GITHUB_TOKEN', 'GH_TOKEN', 'HTTPS_PROXY'],
        startup_timeout_sec: 30,
        tool_timeout_sec: 660
      }
    }
  });

  fs.writeFileSync(path.join(dir, '.gitattributes'), '* -text\n'); // 从 git 装到 Windows 上时，不改换行

  // publicFiles 不收点开头的目录，清单正好在里面，所以自己列
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
  fs.writeFileSync(path.join(out, `wishplay-coding-agents-${pkg.version}.zip`), zipSync(Object.fromEntries(files.map(file => [path.relative(dir, file).split(path.sep).join('/'), fs.readFileSync(file)]))));
}

fs.rmSync(out, { recursive: true, force: true });
const [cindy, deepseek, codingAgents] = ['cindy', 'deepseek', 'coding-agents'].map(name => path.join(out, name));
await buildWishplay(path.join(deepseek, 'wishplay'));
for (const dir of [cindy, path.join(codingAgents, 'plugins/wishplay')]) fs.cpSync(path.join(deepseek, 'wishplay'), path.join(dir, 'wishplay'), { recursive: true });
buildDeepSeek(deepseek);
buildCindy(cindy, await askTools(deepseek));
buildCodingAgents(codingAgents);
for (const file of fs.readdirSync(out).filter(name => /\.(cindy|tgz|zip)$/.test(name))) {
  console.log(`${path.join(out, file)} ${(fs.statSync(path.join(out, file)).size / 1e6).toFixed(1)} MB`);
}
