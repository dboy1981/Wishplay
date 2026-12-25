// 核对 git 跟踪的文件和安装包内容，避免把内部文档、凭据或本机数据发布出去。在仓库根目录运行。
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const tracked = execSync('git ls-files -z', { encoding: 'utf8' }).split('\0').filter(Boolean);
const packed = JSON.parse(execSync('npm pack --dry-run --json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))[0].files.map(file => file.path);

const privateDirs = new Set(['..', 'doc', 'docs', '交付', 'dist', 'node_modules', '.wishplay', '.agents', '.claude', '.codex']);
const credential = /^\.env(\..+)?$|^\.npmrc$|\.(token|pem|key|p12|pfx)$/;
const problems = [];

for (const [where, files] of [['git', tracked], ['安装包', packed]]) {
  for (const file of files) {
    const parts = file.toLowerCase().split('/');
    if (parts.some(part => privateDirs.has(part))) problems.push(`${where}里有不该公开的目录：${file}`);
    if (credential.test(parts.at(-1)) && parts.at(-1) !== '.env.example') problems.push(`${where}里有凭据文件：${file}`);
  }
}

for (const file of packed) if (!tracked.includes(file)) problems.push(`安装包里有还没提交的文件：${file}`);
for (const file of ['LICENSE', 'README.md', 'bin/wishplay.js', 'apps/workbench/index.html', 'packages/formats/game.schema.json', ...['blank', '2d', '3d', 'puzzle', 'defense', 'rhythm'].map(id => `templates/${id}/index.html`), 'upstreams.yaml']) {
  if (!packed.includes(file)) problems.push(`安装包里缺少：${file}`);
}

if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) problems.push(`版本号格式不对：${version}`);
const { GITHUB_REF_TYPE, GITHUB_REF_NAME } = process.env;
if (GITHUB_REF_TYPE === 'tag' && GITHUB_REF_NAME !== `v${version}`) problems.push(`标签 ${GITHUB_REF_NAME} 和 package.json 的版本 ${version} 不一致`);

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`检查通过：git 跟踪 ${tracked.length} 个文件，安装包 ${packed.length} 个文件，版本 ${version}`);
