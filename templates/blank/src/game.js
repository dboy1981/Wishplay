// 玩法写在这里。现在是空的：开始以后只计时，记下玩家动了几下，证明操作和面板都是通的。
//   stage  放画面的地方，铺满整页
//   input  一直按着的键和手指，见 input.js
//   shell  面板、数字、提示和存档，见 shell.js
import { clock } from './shell.js';

export function createGame({ stage, input, shell }) {
  const state = { time: 0, inputs: 0 };
  let frame = 0;
  let last = 0;

  // 每一帧先算再画。seconds 是离上一帧多少秒
  function update(seconds) {
    state.time += seconds;
    shell.show({ time: clock(state.time) });
  }

  function loop(now) {
    update(Math.min(0.1, Math.max(0, now - last) / 1000)); // 电脑卡了一下时，不要一步跳太远。第一帧的时刻可能比开始还早，不能倒着走
    last = now;
    frame = requestAnimationFrame(loop);
  }

  function run() {
    cancelAnimationFrame(frame);
    last = performance.now();
    frame = requestAnimationFrame(loop);
  }

  return {
    // 开始新的一局，把上一局的东西清掉
    start() {
      Object.assign(state, { time: 0, inputs: 0 });
      run();
    },
    pause() { cancelAnimationFrame(frame); },
    resume: run,
    mute(muted) {}, // 还没有声音。加了声音，静音要在这里管

    key(code) { state.inputs += 1; },
    tap({ x, y }) { state.inputs += 1; },

    // 告诉智能体和检查程序进行到哪一步。玩法的进度都写进来，例如分数、第几关、手里有什么牌
    get state() { return { ...state }; }
  };
}
