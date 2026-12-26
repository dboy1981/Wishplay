// 屏幕有多大，地图横着放还是竖着放，放大几倍。画面、手指和菜单都从这里问位置。
import { cell, core } from './map.js';

export const view = {
  wide: false, // 横着放的时候，地图的 x、y 对调
  zoom: 1, // 画面上一个像素，等于页面上几个像素
  width: 1, height: 1, // 画面有多少像素
  left: 0, top: 0, // 地图的 (0, 0) 在画面的哪里

  // 地图上的一点，画在哪里
  place(x, y) {
    return view.wide ? { x: view.left + y * cell, y: view.top + x * cell } : { x: view.left + x * cell, y: view.top + y * cell };
  },

  // 反过来：画面上的一点，在地图的哪里
  locate(x, y) {
    const [across, down] = [(x - view.left) / cell, (y - view.top) / cell];
    return view.wide ? { x: down, y: across } : { x: across, y: down };
  }
};

// 数字和按钮占掉的边，地图要让开。竖着拿在上下，横着拿在左右
const upright = { left: 0, right: 0, top: 58, bottom: 100 };
const sideways = { left: 142, right: 66, top: 0, bottom: 0 };

// stage 是放画面的元素，safe 是用来量刘海和底部横条的元素
export function fit(stage, safe) {
  const { clientWidth: width, clientHeight: height } = stage;
  const notch = getComputedStyle(safe);
  const plan = wide => {
    const edge = wide ? sideways : upright;
    const [left, right, top, bottom] = ['left', 'right', 'top', 'bottom'].map(side => edge[side] + parseFloat(notch[`padding-${side}`]));
    const [across, down] = wide ? [core.tall, core.wide] : [core.wide, core.tall];
    const room = { width: width - left - right, height: height - top - bottom };
    // 按屏幕的物理像素整数倍放大，像素画才清楚
    const scale = Math.max(1, Math.floor(Math.min(room.width / across, room.height / down) * devicePixelRatio / cell + 0.001));
    const size = scale * cell / devicePixelRatio; // 一格在页面上多大
    const spare = room.height - down * size;
    return {
      wide, scale,
      left: left + (room.width - across * size) / 2,
      top: top + (wide ? spare / 2 : Math.max(0, spare / 2 - size)) // 竖着拿的时候，多出来的地方留给村子
    };
  };
  const [a, b] = [plan(width > height), plan(width <= height)];
  const best = b.scale > a.scale ? b : a;
  const zoom = best.scale / devicePixelRatio;
  Object.assign(view, {
    wide: best.wide, zoom,
    width: Math.ceil(width / zoom), height: Math.ceil(height / zoom),
    left: Math.round(best.left / zoom), top: Math.round(best.top / zoom)
  });
  return view;
}
