// 入口：把引擎、画面、菜单、操作和面板接在一起。
import Phaser from 'phaser';
import { createInput } from './input.js';
import { createMenu } from './menu.js';
import { createMusic } from './music.js';
import { createShell } from './shell.js';
import { fit, view } from './view.js';
import { Village } from './village.js';

const stage = document.getElementById('game');
const music = createMusic(() => game.sound);
const menu = createMenu();

const shell = createShell({
  start() { village.scene.restart({ playing: true }); },
  pause() {
    village.scene.pause();
    game.sound.pauseAll();
    music.pause();
  },
  resume() {
    village.scene.resume();
    game.sound.resumeAll();
    music.resume();
  },
  mute(muted) { game.sound.mute = muted; }
});

// 导出来是为了调试：在页面里 import('./src/main.js') 就能拿到，直接改局面看效果
export const village = new Village({ shell, menu, music });
const game = new Phaser.Game({
  type: Phaser.WEBGL, // 灯光只有 WebGL 能画
  parent: stage,
  backgroundColor: '#1b2050',
  pixelArt: true,
  scale: { mode: Phaser.Scale.NONE },
  render: { maxLights: 32 },
  loader: { imageLoadType: 'HTMLImageElement' }, // 直接载入图片。默认的办法要用 blob: 地址，有的网页里不允许
  scene: village
});

menu.connect((name, detail) => village.act(name, detail));
createInput({ stage, village, playing: () => shell.phase === 'playing' });

// 屏幕转了或者窗口变了，重新摆一遍。局面不受影响
let size = '';
function resize() {
  if (!stage.clientWidth || !stage.clientHeight) return;
  const now = `${stage.clientWidth}×${stage.clientHeight}×${devicePixelRatio}`;
  if (now === size) return;
  size = now;
  fit(stage, document.getElementById('safe'));
  game.scale.resize(view.width, view.height);
  game.scale.setZoom(view.zoom); // 要放在后面。倍数正好是 1 时，resize() 不改画布在页面上的大小
  document.documentElement.dataset.shape = view.wide ? 'wide' : 'tall';
  document.documentElement.style.setProperty('--map-left', `${Math.round(view.left * view.zoom)}px`);
  document.documentElement.style.setProperty('--map-right', `${Math.round((view.left + (view.wide ? 15 : 12) * 16) * view.zoom)}px`);
  village.arrange();
}
fit(stage, document.getElementById('safe'));
game.events.once(Phaser.Core.Events.READY, () => {
  resize();
  new ResizeObserver(resize).observe(stage);
});

// 告诉智能体和检查程序游戏进行到哪一步，不用看截图猜
window.__GAME__ = {
  api: 1,
  state: () => ({ phase: shell.phase, ...village.state })
};
