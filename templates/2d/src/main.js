// 入口：把引擎、操作、面板和玩法接在一起。玩法在 night.js，地图在 map.js。
import Phaser from 'phaser';
import { createControls } from './controls.js';
import { Night } from './night.js';
import { createShell } from './shell.js';

const stage = document.getElementById('game');
const controls = createControls({ zone: stage, button: document.getElementById('action') });

const shell = createShell({
  start() {
    controls.enable(true);
    night.scene.restart({ playing: true });
  },
  pause() {
    controls.enable(false);
    night.scene.pause();
  },
  resume() {
    controls.enable(true);
    night.scene.resume();
  },
  mute(muted) { game.sound.mute = muted; }
});

const night = new Night(controls, shell);
const game = new Phaser.Game({
  type: Phaser.WEBGL, // 灯光只有 WebGL 能画
  parent: stage,
  backgroundColor: '#12162b',
  pixelArt: true,
  scale: { mode: Phaser.Scale.NONE },
  render: { maxLights: 12 },
  physics: { default: 'arcade' },
  loader: { imageLoadType: 'HTMLImageElement' }, // 直接载入图片。默认的办法要用 blob: 地址，有的网页里不允许
  scene: night
});

// 画面短的一边大约 180 个像素，按屏幕的物理像素整数倍放大，像素画才清楚
function fit() {
  const { clientWidth: width, clientHeight: height } = stage;
  const { devicePixelRatio: density } = window;
  const zoom = Math.max(1, Math.floor(Math.min(width, height) * density / 180)) / density;
  game.scale.setZoom(zoom);
  game.scale.resize(Math.ceil(width / zoom), Math.ceil(height / zoom));
}
game.events.once(Phaser.Core.Events.READY, () => {
  fit();
  new ResizeObserver(fit).observe(stage);
});

// 告诉智能体和检查程序游戏进行到哪一步，不用看截图猜
window.__GAME__ = { api: 1, state: () => ({ phase: shell.phase, ...night.state }) };
