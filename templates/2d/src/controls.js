// 键盘和触屏合成同一份输入，玩法代码不用管玩家用的是哪种。
//   键盘：方向键或 WASD 移动，空格是动作键。
//   触屏：按住画面拖动，手指下面会出现摇杆；右下角的按钮是动作键。
// 两个模板用的是同一份。
import nipplejs from '../vendor/nipplejs.js';

const directions = {
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0]
};

export function createControls({ zone, button }) {
  const held = new Set();
  let stick = [0, 0];
  let pressed = false; // 动作键按了一下，还没有被取走
  let enabled = false;

  // 玩家换了操作方式，说明和按钮跟着换。样式表看的是 data-input
  const use = kind => { document.documentElement.dataset.input = kind; };
  use(matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys');

  addEventListener('keydown', event => {
    use('keys');
    if (!enabled || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code in directions) held.add(event.code);
    else if (event.code === 'Space') pressed ||= !event.repeat;
    else return;
    event.preventDefault(); // 不让页面跟着滚动
  });
  addEventListener('keyup', event => held.delete(event.code));
  addEventListener('blur', () => held.clear()); // 切到别的窗口以后，收不到松开按键的消息

  addEventListener('pointerdown', event => { if (event.pointerType !== 'mouse') use('touch'); }, true);
  button.addEventListener('pointerdown', event => {
    event.preventDefault();
    pressed = enabled;
    button.classList.add('down');
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    button.addEventListener(type, () => button.classList.remove('down'));
  }

  nipplejs.setLogLevel('error'); // 第二根手指按上来时，它会在控制台里提醒，不用管
  const joystick = nipplejs.create({
    zone, size: 120, fadeTime: 120,
    follow: true, // 手指拖得远了，底盘跟过来，往回一拉马上就能转向
    color: { back: 'rgb(255 255 255 / .15)', front: 'white' }
  });
  joystick.on('move', ({ data }) => { stick = [data.vector.x, -data.vector.y]; });
  joystick.on('end', () => { stick = [0, 0]; });

  return {
    // 往哪边走。x 向右、y 向下，合起来的长度从 0 到 1
    get move() {
      const [x, y] = held.size
        ? [...held].reduce((sum, code) => [sum[0] + directions[code][0], sum[1] + directions[code][1]], [0, 0])
        : stick;
      const length = Math.hypot(x, y);
      if (length < 0.2) return { x: 0, y: 0 };
      const speed = Math.min(1, length * 1.4); // 摇杆推到七成就是全速
      return { x: x / length * speed, y: y / length * speed };
    },

    // 动作键按过没有。问一次就清掉，按一下只算一次
    take() {
      const was = pressed;
      pressed = false;
      return was;
    },

    enable(on) {
      enabled = on;
      held.clear();
      stick = [0, 0];
      pressed = false;
    }
  };
}
