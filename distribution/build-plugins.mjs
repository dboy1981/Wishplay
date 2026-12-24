// 打包两个插件：Cindy 用的 .cindy，DeepSeek Harness 用的 .tgz，放在 dist/plugins/，旁边留着没有压缩的目录。
// 两边装的是同一份如意，依赖都带上了，装好就能用，不会再下载东西。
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

// 如意本身：打成一个文件的程序、控制浏览器的库和两个游戏模板。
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
  const ghost = JSON.parse(fs.readFileSync(path.join(dir, 'ghost.json'), 'utf8'));
  ghost.version = pkg.version;
  ghost.tools = tools.map(({ name, description, inputSchema: { $schema, ...parameters } }) => {
    if (parameters.properties?.dir) parameters.properties.dir.description += '。也可以写相对路径，从任务的工作目录算起';
    return { name, description, parameters, ...ghost.tools.find(tool => tool.name === name) };
  });
  fs.writeFileSync(path.join(dir, 'ghost.json'), `${JSON.stringify(ghost, null, 2)}\n`);
  const manual = path.join(dir, 'manual/making-games/MANUAL.md');
  fs.writeFileSync(manual, fs.readFileSync(manual, 'utf8').replace('{{instructions}}', () => instructions));
  const files = Object.fromEntries([...publicFiles(dir)].map(([name, file]) => [name, fs.readFileSync(file)]));
  fs.writeFileSync(path.join(out, `wishplay-${pkg.version}.cindy`), zipSync(files));
}

fs.rmSync(out, { recursive: true, force: true });
const [cindy, deepseek] = ['cindy', 'deepseek'].map(name => path.join(out, name));
await buildWishplay(path.join(deepseek, 'wishplay'));
fs.cpSync(path.join(deepseek, 'wishplay'), path.join(cindy, 'wishplay'), { recursive: true });
buildDeepSeek(deepseek);
buildCindy(cindy, await askTools(deepseek));
for (const file of fs.readdirSync(out).filter(name => /\.(cindy|tgz)$/.test(name))) {
  console.log(`${path.join(out, file)} ${(fs.statSync(path.join(out, file)).size / 1e6).toFixed(1)} MB`);
}
