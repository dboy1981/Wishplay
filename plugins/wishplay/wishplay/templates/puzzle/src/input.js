// 键盘和触屏合成同一种输入：往哪边走一步。玩法代码不用管玩家用的是哪种。
//   键盘：方向键或 WASD，按住会一直走
//   触屏：滑一下走一步，滑完不松手会接着走；点一下是另一回事，交给 tap
//   鼠标：和手指一样
const directions = {
  ArrowUp: 0, KeyW: 0,
  ArrowRight: 1, KeyD: 1,
  ArrowDown: 2, KeyS: 2,
  ArrowLeft: 3, KeyA: 3
};
const swipe = 22; // 手指滑过多少像素算一步
const wait = { first: 0.26, next: 0.13 }; // 按住以后，隔多少秒走第二步，后面每隔多少秒走一步

export function createInput({ zone, step, tap }) {
  let enabled = false;
  const held = []; // 按着的方向键，最后按的排在最后
  let finger = null; // 按在画面上的手指
  let left = 0; // 还有多少秒走下一步

  // 玩家换了操作方式，说明和按钮跟着换。样式表看的是 data-input。没有换就不写，不然每按一下，背景都要重画一遍
  const { dataset } = document.documentElement;
  const use = kind => { if (dataset.input !== kind) dataset.input = kind; };
  use(matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys');

  function go(to) {
    step(to);
    left = wait.first;
  }

  addEventListener('keydown', event => {
    use('keys');
    if (!enabled || !(event.code in directions) || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault(); // 不让页面跟着滚动
    if (event.repeat || held.includes(event.code)) return;
    held.push(event.code);
    go(directions[event.code]);
  });
  addEventListener('keyup', event => {
    const at = held.indexOf(event.code);
    if (at >= 0) held.splice(at, 1);
  });
  addEventListener('blur', () => { held.length = 0; }); // 切到别的窗口以后，收不到松开按键的消息

  addEventListener('pointerdown', event => { if (event.pointerType !== 'mouse') use('touch'); }, true);
  zone.addEventListener('pointerdown', event => {
    if (!enabled || finger) return;
    finger = { id: event.pointerId, x: event.clientX, y: event.clientY, since: event.timeStamp, to: null };
  });
  addEventListener('pointermove', event => {
    if (event.pointerId !== finger?.id) return;
    const [x, y] = [event.clientX - finger.x, event.clientY - finger.y];
    if (Math.max(Math.abs(x), Math.abs(y)) < swipe) return;
    const to = Math.abs(x) > Math.abs(y) ? (x > 0 ? 1 : 3) : (y > 0 ? 2 : 0);
    Object.assign(finger, { x: event.clientX, y: event.clientY });
    if (to === finger.to) return; // 还是那个方向，等按住的时间到了再走
    finger.to = to;
    if (enabled) go(to);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    addEventListener(type, event => {
      if (event.pointerId !== finger?.id) return;
      const { to, since } = finger;
      finger = null;
      if (type === 'pointerup' && enabled && to === null && event.timeStamp - since < 600) tap(event.clientX, event.clientY);
    });
  }

  return {
    // 每一帧问一次：按着不放的，时间到了就再走一步
    tick(seconds) {
      const to = held.length ? directions[held.at(-1)] : finger?.to ?? null;
      if (!enabled || to === null) return;
      left -= seconds;
      if (left > 0) return;
      step(to);
      left = wait.next;
    },

    enable(on) {
      enabled = on;
      held.length = 0;
      finger = null;
    }
  };
}
