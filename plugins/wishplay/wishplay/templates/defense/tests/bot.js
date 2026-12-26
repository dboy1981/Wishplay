// 自动玩家：看着 __GAME__.state()，发真的按键或者手指动作，把一局玩完。不改游戏里的任何数。
// 在 playtest 里用：
//   { "run": "const bot = await import('./tests/bot.js'); bot.play('keys')", "until": "state.done", "seconds": 400 }
// 第一个参数 keys 用键盘，touch 用手指。第二个参数是打法：
//   careful 照着下面的单子摆，careless 想到哪里点哪里，idle 什么都不做
import { towers } from '../src/balance.js';
import { nearest } from '../src/input.js';

const [A, B, C, D, E, F, G, H, I, J, K] = Array.from({ length: 11 }, (_, i) => i);
const kinds = Object.keys(towers);

// 一样一样来，钱够了才做下一样。[哪座石台, 摆什么]，只写石台就是升级。tests/simulate.mjs 也用这张单子
export const plan = [
  [E, 'cracker'], [H, 'cracker'],
  [I, 'gong'], [H], [B, 'rocket'], [D], [E], [J, 'lantern'],
  [B], [K, 'cracker'], [I], [H], [G, 'rocket'], [J], [E], [G], [F, 'gong'], [D], [B], [K], [G], [I], [K], [C], [A, 'rocket']
];

const look = () => window.__GAME__.state();

// 键盘：方向键走到那座石台，再按数字或 U
const arrows = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
function press(code) {
  const key = { Space: ' ', Enter: 'Enter', Escape: 'Escape' }[code] ?? (code.startsWith('Digit') ? code[5] : code.startsWith('Key') ? code[3].toLowerCase() : code);
  for (const type of ['keydown', 'keyup']) document.body.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true }));
}
// 从选中的石台走到目标，下一步该按哪个方向
function toward(state, goal) {
  const zoom = document.querySelector('canvas').getBoundingClientRect().width / document.querySelector('canvas').width;
  const spots = state.spots.map(({ id, at }) => ({ id, x: at[0] / zoom, y: at[1] / zoom }));
  if (state.chosen === null) return 'ArrowRight';
  const queue = [[spots[state.chosen], null]];
  const seen = new Set([state.chosen]);
  for (const [spot, first] of queue) {
    if (spot.id === goal) return first;
    for (const [code, way] of Object.entries(arrows)) {
      const next = nearest(spots, spot, way);
      if (!next || seen.has(next.id)) continue;
      seen.add(next.id);
      queue.push([next, first ?? code]);
    }
  }
  throw Error(`键盘走不到第 ${goal} 座石台`);
}

// 手指：点在页面的某一处。碰到的是什么就给什么，被别的东西挡住就点不到
function touch(x, y) {
  const target = document.elementFromPoint(x, y);
  if (!target) return;
  const more = { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true };
  target.dispatchEvent(new PointerEvent('pointerdown', { ...more, buttons: 1 }));
  target.dispatchEvent(new PointerEvent('pointerup', more));
  target.dispatchEvent(new MouseEvent('click', more));
}
function tap(selector) {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  if (box?.width) touch(box.left + box.width / 2, box.top + box.height / 2);
}

const hands = {
  keys: {
    pick(state, id) { press(toward(state, id)); },
    build: kind => press(`Digit${kinds.indexOf(kind) + 1}`),
    upgrade: () => press('KeyU'), bell: () => press('Space'), speed: () => press('KeyF'), close: () => press('Escape'), call: () => press('KeyN')
  },
  touch: {
    pick(state, id) { touch(...state.spots[id].at); },
    build: kind => tap(`.card:nth-child(${kinds.indexOf(kind) + 1})`),
    upgrade: () => tap('#manage .upgrade'), bell: () => tap('#bell'), speed: () => tap('#speed'), close() {}, call: () => tap('#call')
  }
};

export function play(way = 'keys', style = 'careful', fast = true) {
  const hand = hands[way];
  const list = [...plan];
  let goal = null;
  const timer = setInterval(() => {
    const state = look();
    if (state.phase === 'over') return clearInterval(timer);
    if (state.phase !== 'playing' || !state.spots) return;
    if (fast && state.speed === 1) hand.speed();
    if (style === 'idle') return;

    const near = state.beasts.filter(beast => beast.walked > state.road - 6);
    if (state.bell === 0 && (near.length >= 2 || near.some(beast => beast.kind === 'boss'))) return hand.bell();

    if (style === 'careless') {
      if (!goal && Math.random() < 0.06) goal = [Math.floor(Math.random() * 11), kinds[Math.floor(Math.random() * 4)]];
    } else goal = list[0];
    if (!goal) return;
    const [id, kind] = goal;
    const spot = state.spots[id];
    const price = towers[spot.kind ?? kind]?.levels[spot.level]?.cost;
    if (!price || state.coins < price) {
      if (style === 'careless') goal = null;
      return;
    }
    if (state.chosen !== id) return hand.pick(state, id);
    if (spot.kind) hand.upgrade();
    else hand.build(kind);
    if (style === 'careless') goal = null;
    else list.shift();
  }, 90);
  return 'playing';
}
