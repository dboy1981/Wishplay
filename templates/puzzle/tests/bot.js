// 自动玩家：看 window.__GAME__.state() 里的 rows 算出怎么走，再像人一样按键或滑手指，从第几关一路玩到第几关。
// 只发按键和触摸，不碰游戏里的数，所以操作坏了它就玩不下去。用法见 AGENTS.md。
import { Garden } from '../src/garden.js';
import { solve } from '../src/solver.js';

const keys = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];
const [dx, dy] = [[0, 1, 0, -1], [-1, 0, 1, 0]];
const state = () => window.__GAME__.state();
const wait = ms => new Promise(done => setTimeout(done, ms));
async function until(ready, what) {
  for (let i = 0; i < 160; i += 1) {
    if (ready()) return;
    await wait(50);
  }
  throw Error(`等不到${what}：${JSON.stringify(state())}`);
}

async function press(code) {
  for (const type of ['keydown', 'keyup']) {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true }));
    await wait(20);
  }
}

const finger = (type, x, y) => document.querySelector('#game canvas').dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y }));

// 点一下兔子旁边的那一格
async function touch(to) {
  const { rabbit } = new Garden(state().rows);
  const { x, y } = window.__GAME__.where(rabbit.x + dx[to], rabbit.y + dy[to]);
  finger('pointerdown', x, y);
  await wait(30);
  finger('pointerup', x, y);
}

// 从画面中间往 to 滑一下
async function swipe(to) {
  const [x, y] = [innerWidth / 2, innerHeight / 2];
  finger('pointerdown', x, y);
  for (const far of [8, 18, 30]) {
    await wait(12);
    finger('pointermove', x + dx[to] * far, y + dy[to] * far);
  }
  finger('pointerup', x + dx[to] * 30, y + dy[to] * 30);
}

// by 是怎么操作：keys 按键、swipe 滑手指、tap 点格子。返回每一关走了几步
export async function play({ by = 'keys', to = state().levels } = {}) {
  const report = [];
  while (true) {
    await until(() => state().phase === 'playing', '开始');
    const { level, name, least } = state();
    for (const way of solve(new Garden(state().rows)).path) {
      const before = state().steps;
      await { keys: () => press(keys[way]), swipe: () => swipe(way), tap: () => touch(way) }[by]();
      await until(() => state().steps === before + 1, `第 ${level} 关走出第 ${before + 1} 步`);
      await wait(90);
    }
    await until(() => state().phase === 'over', `第 ${level} 关过关`);
    report.push(`${level} ${name} ${state().steps}/${least}`);
    if (level >= to) break;
    const next = document.querySelector('#won [data-do="start"]');
    await until(() => !next.disabled, '下一关的按钮');
    next.click();
    await until(() => state().level === level + 1, '下一关');
  }
  return report;
}
