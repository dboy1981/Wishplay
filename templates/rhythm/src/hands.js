// 键盘、手指和鼠标，都换成“第几片荷叶按下了、松开了”，带着那一刻的页面时间。

const keys = {
  KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3,
  ArrowLeft: 0, ArrowDown: 1, ArrowUp: 2, ArrowRight: 3,
  Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Numpad1: 0, Numpad2: 1, Numpad3: 2, Numpad4: 3
};

// surface 是接手指的那块画面，laneAt(x) 说出点在第几片，playing() 说现在是不是在弹
export function createHands({ surface, laneAt, playing, press, release }) {
  const page = document.documentElement;
  const held = new Map(); // 哪个键、哪根手指，按着第几片
  const use = way => { if (page.dataset.input !== way) page.dataset.input = way; }; // 页面上的说明跟着玩家正在用的方式走
  use(matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys');

  // 消息送到这里可能已经晚了几毫秒，用它自己带着的时间更准
  function when({ timeStamp }) {
    const now = performance.now();
    return timeStamp > now - 250 && timeStamp <= now ? timeStamp : now;
  }

  function down(id, lane, event) {
    if (held.has(id)) return;
    held.set(id, lane);
    press(lane, when(event));
  }
  function up(id, event) {
    const lane = held.get(id);
    if (!held.delete(id)) return;
    if (![...held.values()].includes(lane)) release(lane, when(event)); // 两根手指按着同一片，全松开才算松
  }

  addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code in keys || event.code === 'Space') use('keys');
    if (!playing()) return;
    if (event.code in keys || event.code === 'Space') event.preventDefault();
    if (event.code in keys && !event.repeat) down(event.code, keys[event.code], event);
  });
  addEventListener('keyup', event => up(event.code, event));

  surface.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') use('touch');
    if (!playing() || event.button !== 0) return;
    down(event.pointerId, laneAt(event.clientX), event);
  });
  for (const name of ['pointerup', 'pointercancel']) addEventListener(name, event => up(event.pointerId, event));
  addEventListener('blur', event => { for (const id of [...held.keys()]) up(id, event); });
}
