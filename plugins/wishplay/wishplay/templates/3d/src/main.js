// 入口：把操作、面板、规则、画面和声音接在一起。
// 关卡在 level.js，跑跳的手感在 player.js，一局里的规则在 run.js，画面在 view.js。
import { createControls } from './controls.js';
import { Run } from './run.js';
import { clock, createShell, saved } from './shell.js';
import { sound } from './sound.js';
import { View } from './view.js';

const stage = document.getElementById('game');
const controls = createControls({ zone: stage, button: document.getElementById('action') });
const view = new View(stage);
let run = new Run();
let told; // 这一局说过的提示

const shell = createShell({
  start() {
    run = new Run();
    told = new Set();
    sound.open();
    controls.enable(true);
    hint('从一块浮台跳到下一块，摸到旗子就过关');
  },
  pause() {
    controls.enable(false);
    sound.walk(false);
  },
  resume() {
    sound.open();
    controls.enable(true);
  },
  mute: on => sound.mute(on)
});

// 每种提示一局只说一次
function hint(text) {
  if (!text || told.has(text)) return;
  told.add(text);
  shell.say(text);
}

// 发生这些事的时候，出声、做动作
const reactions = {
  jump() {
    sound.play('jump', { volume: 0.5 });
    view.squash(0.8, 1.25);
  },
  airJump() {
    sound.play('jump', { volume: 0.5, pitch: 5 });
    view.squash(0.75, 1.3);
  },
  land() {
    sound.play('land', { volume: 2 });
    view.squash(1.2, 0.75);
  },
  coin() {
    sound.play('coin', { volume: 0.8, pitch: run.collected - 1 }); // 捡得越多，音越高
  },
  shake() {
    sound.play('fall', { volume: 0.4 });
  },
  fell() {
    sound.play('fall', { volume: 0.5, pitch: -12 });
    hint('掉下去不要紧，接着跳');
  },
  won() {
    [0, 4, 7, 12].forEach((pitch, i) => sound.play('coin', { volume: 0.8, pitch, after: i * 0.13 }));
    controls.enable(false);
  }
};

function advance(seconds) {
  const parts = Math.ceil(seconds * 120); // 一帧分成几小步来算，帧数高低手感都一样
  for (let i = 0; i < parts; i += 1) {
    for (const event of run.step(seconds / parts, { ...controls.move, jump: controls.take() })) reactions[event]();
  }
  const { player } = run;
  hint(player.ground?.say);
  sound.walk(player.ground && Math.hypot(player.vx, player.vz) > 0.5);
  shell.show({ coins: run.collected, total: run.coins.length, time: clock(run.wonAt || run.time) });
}

// 彩纸落一会儿，再打开写着成绩的面板
function finish() {
  const { collected: coins, total, seconds } = run.state;
  const best = saved.get('best');
  const better = !best || coins > best.coins || (coins === best.coins && seconds < best.seconds); // 先比金币，再比快慢
  if (better) saved.set('best', { coins, seconds });
  shell.over('won', {
    result: seconds.toFixed(1),
    best: !best ? (coins < total ? '下次试试把金币收齐。' : '金币收齐了，下次试试更快。')
      : better ? '新纪录！' : `最好的一次：${best.coins} 枚金币，${best.seconds.toFixed(1)} 秒。`
  });
}

let last = 0;
function frame(now) {
  const seconds = Math.min(0.1, (now - last) / 1000);
  last = now;
  const playing = shell.phase === 'playing';
  if (playing || shell.phase === 'over') advance(seconds);
  if (playing && run.wonAt && run.time > run.wonAt + 1.6) finish();
  view.draw(run, seconds);
}

await Promise.all([view.load(), sound.load(['coin', 'jump', 'land', 'fall', 'walking'])]);
view.renderer.setAnimationLoop(frame);
shell.ready();

// 告诉智能体和检查程序游戏进行到哪一步，不用看截图猜
window.__GAME__ = { api: 1, state: () => ({ phase: shell.phase, ...run.state }) };
