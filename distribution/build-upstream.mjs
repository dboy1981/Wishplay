// npm run build:upstream -- <编号…>   从源码编译指定的上游，产物放在 dist/upstreams/<编号>/
// npm run build:upstream -- --all     编译全部上游
import { fileURLToPath } from 'node:url';
import { buildUpstream } from '../packages/upstreams/build.js';
import { readUpstreams } from '../packages/upstreams/index.js';

const upstreams = readUpstreams();
const names = process.argv.slice(2);
const chosen = names.includes('--all') ? upstreams : upstreams.filter(({ id }) => names.includes(id));
const unknown = names.filter(name => name !== '--all' && !upstreams.some(({ id }) => id === name));

if (!chosen.length || unknown.length) {
  if (unknown.length) console.error(`没有登记：${unknown.join('、')}`);
  console.error(`用法：npm run build:upstream -- <编号…> 或 --all\n可选编号：${upstreams.map(({ id }) => id).join('、')}`);
  process.exit(1);
}

for (const upstream of chosen) {
  console.log(`正在编译 ${upstream.name}…`);
  const outDir = buildUpstream(upstream, { outDir: fileURLToPath(new URL(`../dist/upstreams/${upstream.id}/`, import.meta.url)) });
  console.log(`${upstream.name} 编译完成：${outDir}`);
}
