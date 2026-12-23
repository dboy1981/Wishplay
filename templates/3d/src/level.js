// 关卡。单位是米，x 向右，y 向上，往画面远处走 z 会变小。改完要自己玩一遍，确定过得去。
//
// 一次能跳上 1.2 米高、跳过 2 米宽的空隙；空中再跳一次，大约是 2.1 米高、3.5 米宽。

// 每种浮台多大：宽、厚、深。round 是圆的
export const sizes = {
  platform: { w: 2, h: 0.5, d: 2 },
  'platform-medium': { w: 3, h: 0.5, d: 3 },
  'platform-large': { w: 5, h: 0.5, d: 5 },
  'platform-falling': { w: 2.2, h: 0.5, d: 2.2 },
  'platform-grass-large-round': { w: 5, h: 0.5, d: 5, round: true },
  brick: { w: 1, h: 1, d: 1 }
};

// 从哪里出发，旗子插在哪里
export const start = [0, 0, 0.8];
export const flag = [9.4, 5.6, -39.4];

// 浮台，按走过的先后排。at 是顶面正中间的位置，下面几样可以不写：
//   to 和 seconds   在 at 和 to 之间来回，走一个来回要几秒
//   falls           踩上去会掉，过一会儿再回来
//   say             第一次踩上去时说的话
export const platforms = [
  { model: 'platform-grass-large-round', at: [0, 0, 0] },
  { model: 'platform-medium', at: [0, 0.3, -5.6] },
  { model: 'platform', at: [3.4, 0.8, -7.6], say: '在空中还能再跳一次' },
  { model: 'platform', at: [5.6, 1.5, -10.4] },
  { model: 'platform-large', at: [5.6, 2.2, -16] },
  { model: 'brick', at: [7, 3.2, -17] },
  { model: 'brick', at: [7, 3.2, -18] },
  { model: 'brick', at: [7, 4.2, -18] },
  { model: 'platform-falling', at: [0.8, 2.4, -17], falls: true, say: '这种浮台会掉，快走！' },
  { model: 'platform-falling', at: [-2.4, 2.8, -18.2], falls: true },
  { model: 'platform-falling', at: [-5.6, 3.2, -17.2], falls: true },
  { model: 'platform-medium', at: [-9.2, 3.4, -18], say: '等它靠过来，站上去' },
  { model: 'platform-medium', at: [-9.2, 3.4, -22], to: [-9.2, 5.2, -27.4], seconds: 7 },
  { model: 'platform-grass-large-round', at: [-9.2, 5.2, -33.2] },
  { model: 'platform-medium', at: [-4.6, 5.4, -36.8], to: [3, 5.4, -38.2], seconds: 7 },
  { model: 'platform-large', at: [8.6, 5.6, -38] }
];

// 金币，也写在离地面多高的地方
export const coins = [
  [0, 0.4, -5.6],
  [3.4, 0.9, -7.6],
  [5.6, 1.6, -10.4],
  [4.2, 2.3, -14.8],
  [7, 4.3, -18],
  [-0.8, 3.4, -17.6],
  [-4, 3.8, -17.7],
  [-9.2, 5.3, -34.8],
  [-10.8, 5.3, -33.2],
  [-7.6, 5.3, -33.2],
  [-0.8, 6.8, -37.5],
  [7.4, 5.7, -36.8]
];

// 只好看，碰不到
export const decor = [
  { model: 'grass', at: [-1.5, 0, -0.9] },
  { model: 'grass-small', at: [-1.1, 0, -1.4] },
  { model: 'grass', at: [1.7, 0, -0.3] },
  { model: 'grass-small', at: [1.3, 0, 1.6] },
  { model: 'grass', at: [-10.6, 5.2, -32] },
  { model: 'grass-small', at: [-10.1, 5.2, -31.6] },
  { model: 'grass', at: [-7.9, 5.2, -34.6] },
  { model: 'grass-small', at: [-8.1, 5.2, -31.9] }
];
