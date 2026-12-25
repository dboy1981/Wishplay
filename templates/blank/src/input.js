// 键盘、鼠标和手指合成同一份输入，玩法代码不用管玩家用的是哪种。
//   按一下键：key(键名)，例如 ArrowLeft、KeyA、Space
//   点一下画面：tap({ x, y })，从画面左上角数的像素
//   一直按着的：看 held（按着的键）和 finger（按在画面上的手指或鼠标）
// 用不到的就删掉，不够用的就加。
const mine = /^(Arrow(Up|Down|Left|Right)|Key[A-Z]|Digit\d|Space|Enter)$/; // 归游戏管的键
const reserved = new Set(['KeyP', 'KeyM']); // 暂停和静音，归 shell.js 管

export function createInput({ zone, key, tap }) {
  const held = new Set();
  let finger = null; // { x, y, startX, startY }，没有按着就是 null
  let id = null; // 是哪一根手指。只认第一根
  let enabled = false;

  // 玩家换了操作方式，说明跟着换。样式表看的是 data-input
  const { dataset } = document.documentElement;
  const use = kind => { if (dataset.input !== kind) dataset.input = kind; };
  use(matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys');

  const place = event => {
    const { left, top } = zone.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };

  addEventListener('keydown', event => {
    use('keys');
    if (!enabled || !mine.test(event.code) || reserved.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest?.('button, input, textarea, select')) return; // 正在按网页上的按钮，或者在打字
    event.preventDefault(); // 不让页面跟着滚动
    if (event.repeat) return;
    held.add(event.code);
    key(event.code);
  });
  addEventListener('keyup', event => held.delete(event.code));
  addEventListener('blur', () => held.clear()); // 切到别的窗口以后，收不到松开按键的消息

  addEventListener('pointerdown', event => { if (event.pointerType !== 'mouse') use('touch'); }, true);
  zone.addEventListener('pointerdown', event => {
    if (!enabled || finger) return;
    const { x, y } = place(event);
    id = event.pointerId;
    finger = { x, y, startX: x, startY: y };
  });
  addEventListener('pointermove', event => {
    if (finger && event.pointerId === id) Object.assign(finger, place(event));
  });
  for (const type of ['pointerup', 'pointercancel']) {
    addEventListener(type, event => {
      if (!finger || event.pointerId !== id) return;
      const { x, y, startX, startY } = finger;
      finger = null;
      if (type === 'pointerup' && enabled && Math.hypot(x - startX, y - startY) < 12) tap({ x, y }); // 挪远了就是在拖，不算点
    });
  }

  return {
    held,
    get finger() { return finger; },
    enable(on) {
      enabled = on;
      held.clear();
      finger = null;
    }
  };
}
