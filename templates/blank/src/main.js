// 入口：把操作、面板和玩法接在一起。玩法在 game.js。
import { createGame } from './game.js';
import { createInput } from './input.js';
import { createShell } from './shell.js';

const stage = document.getElementById('game');
const input = createInput({
  zone: stage,
  // 结束面板打开以后，按键不再算这一局的
  key(code) { if (shell.phase === 'playing') game.key(code); },
  tap(at) { if (shell.phase === 'playing') game.tap(at); }
});

const shell = createShell({
  start() {
    input.enable(true);
    game.start();
  },
  pause() {
    input.enable(false);
    game.pause();
  },
  resume() {
    input.enable(true);
    game.resume();
  },
  mute(muted) { game.mute(muted); }
});

const game = createGame({ stage, input, shell });

// 告诉智能体和检查程序游戏进行到哪一步，不用看截图猜
window.__GAME__ = {
  api: 1,
  state: () => ({ phase: shell.phase, ...game.state })
};

shell.ready(); // 有图片和声音要载入时，等载入完再调用
