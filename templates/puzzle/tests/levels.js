// 逐关求解，核对每一关解得开、最少步数写对了。改完关卡运行：node tests/levels.js
import { Garden } from '../src/garden.js';
import { chapters, levels } from '../src/levels.js';
import { solve } from '../src/solver.js';

let wrong = 0;
const say = (at, text) => {
  wrong += 1;
  console.log(`第 ${at + 1} 关「${levels[at].name}」${text}`);
};
levels.forEach(({ name, least, rows }, at) => {
  let garden;
  try {
    garden = new Garden(rows);
  } catch (error) {
    say(at, error.message);
    return;
  }
  if (garden.won) say(at, '一开始花就全开了');
  const started = performance.now();
  const { path, states } = solve(garden);
  const time = performance.now() - started;
  if (!path) say(at, '解不开');
  else if (path.length !== least) say(at, `least 写的是 ${least}，实际最少 ${path.length} 步`);
  else console.log(`${String(at + 1).padStart(2)}  ${String(least).padStart(2)} 步  ${String(garden.width).padStart(2)}×${garden.height}  试了 ${states} 个样子，${time.toFixed(0)} 毫秒  ${name}`);
  if (time > 1500) say(at, '求解太慢，玩的时候按提示会卡住。少放一面镜子，或者把园子改小一点');
  if (levels.findIndex(level => level.name === name) !== at) say(at, '和前面的关重名了。过关记录是按名字存的，要换一个');
});
if (chapters.some(({ from }, i) => from !== (chapters[i - 1]?.to ?? 0)) || chapters.at(-1).to !== levels.length) {
  wrong += 1;
  console.log('chapters 没有刚好分完所有的关');
}
console.log(wrong ? `有 ${wrong} 处要改` : `${levels.length} 关都没问题`);
process.exitCode = wrong ? 1 : 0;
