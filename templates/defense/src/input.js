// 键盘、鼠标和手指。都翻译成同一套动作，交给 act()：
//   pick 选石台、build 摆塔、upgrade 升级、sell 拆掉、bell 敲钟、call 提前叫下一波、speed 倍速
import { towers } from './balance.js';
import { bellTower, pads } from './map.js';
import { view } from './view.js';

const arrows = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0]
};
const keys = { KeyU: 'upgrade', Enter: 'upgrade', NumpadEnter: 'upgrade', KeyX: 'sell', Delete: 'sell', Backspace: 'sell', Space: 'bell', KeyN: 'call', KeyF: 'speed' };
const kinds = Object.keys(towers);

// 往一个方向跳，跳到哪座石台：越正对着、越近越好。spots 每项要有画面上的 x、y
export function nearest(spots, from, [dx, dy]) {
  let best = null;
  let least = Infinity;
  for (const spot of spots) {
    if (spot === from) continue;
    const ahead = (spot.x - from.x) * dx + (spot.y - from.y) * dy;
    const aside = Math.abs((spot.x - from.x) * dy) + Math.abs((spot.y - from.y) * dx);
    if (ahead > 4 && ahead + aside * 2 < least) [best, least] = [spot, ahead + aside * 2];
  }
  return best;
}

// village 是玩法画面，playing() 说现在是不是在玩
export function createInput({ stage, village, playing }) {
  // 玩家换了操作方式，提示里的说法跟着换
  const use = kind => { document.documentElement.dataset.input = kind; };
  use(matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys');

  // 光标跳到那个方向上最近的石台。刚关掉菜单时，先回到原来那一座
  function jump(way) {
    const { chosen, cursor, siege } = village;
    if (!chosen && cursor) return village.act('pick', siege.spots[cursor.id]);
    const spots = siege.spots.map(spot => ({ spot, ...view.place(spot.x, spot.y) }));
    const next = nearest(spots, chosen ? spots[chosen.id] : { x: view.width / 2, y: view.height / 2 }, way);
    if (next) village.act('pick', next.spot);
  }

  // 要赶在 shell.js 前面：菜单开着的时候，Esc 先关菜单，不暂停
  addEventListener('keydown', event => {
    use('keys');
    if (!playing() || event.ctrlKey || event.metaKey || event.altKey) return;
    const { code } = event;
    const number = /^(?:Digit|Numpad)([1-4])$/.exec(code)?.[1];
    if (code === 'Escape' && village.chosen) {
      village.act('pick', null);
      event.stopImmediatePropagation();
    } else if (code in arrows) jump(arrows[code]);
    else if (event.target.closest?.('button') && ['Enter', 'Space'].includes(code)) return; // 正停在按钮上，让按钮自己响应
    else if (number) { if (!event.repeat) village.act('build', kinds[number - 1]); }
    else if (code in keys) { if (!event.repeat) village.act(keys[code]); }
    else return;
    event.preventDefault(); // 不让页面跟着滚动
  }, true);

  addEventListener('pointerdown', event => { use(event.pointerType === 'mouse' ? 'keys' : 'touch'); }, true);

  // 点石台、点塔、点钟亭。点在空地上就关掉菜单
  stage.addEventListener('pointerdown', event => {
    if (!playing() || event.button > 0) return;
    const box = stage.getBoundingClientRect();
    const [x, y] = [(event.clientX - box.left) / view.zoom, (event.clientY - box.top) / view.zoom];
    const reach = Math.max(22, 26 / view.zoom); // 手指粗，点偏一点也算
    let best = null;
    let least = reach;
    for (const spot of village.siege.spots) {
      const at = view.place(...pads[spot.id]);
      // 塔比石台高，点在塔身上也算
      const far = Math.min(Math.hypot(at.x - x, at.y - y), spot.kind ? Math.hypot(at.x - x, at.y - 16 - y) + 4 : Infinity);
      if (far < least) [best, least] = [spot, far];
    }
    const tower = view.place(...bellTower);
    if (!best && Math.abs(tower.x - x) < 18 && y < tower.y && y > tower.y - 42) village.act('bell');
    else village.act('pick', best === village.chosen ? null : best);
  });
}
