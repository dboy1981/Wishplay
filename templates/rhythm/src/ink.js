// 毛笔和水：画水墨用的几种笔法。都画在传进来的画布上，不知道画的是什么。
import { dice } from './dice.js';

export const sheet = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });

// #rrggbb 换成带透明度的颜色
export function tint(color, alpha) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  return `rgb(${r} ${g} ${b} / ${alpha})`;
}
// 两种颜色按比例调在一起
export function mix(from, to, part) {
  return `#${[1, 3, 5].map(i => {
    const [a, b] = [from, to].map(color => parseInt(color.slice(i, i + 2), 16));
    return Math.round(a + (b - a) * part).toString(16).padStart(2, '0');
  }).join('')}`;
}

// 高低起伏的线，像山脊：几层粗细不同的起伏叠在一起。返回一个函数，给位置，得高低（大约 -0.5 到 0.5）
export function wander(random, layers = 5) {
  const rows = Array.from({ length: layers }, () => Array.from({ length: 64 }, random));
  return x => rows.reduce((sum, row, i) => {
    const at = x * 2 ** i;
    const f = at - Math.floor(at);
    const s = f * f * (3 - 2 * f);
    const cell = Math.floor(at) & 63;
    return sum + (row[cell] * (1 - s) + row[(cell + 1) & 63] * s - 0.5) / 2 ** i;
  }, 0) / 1.6;
}

// 把一圈点连成圆滑的形状
export function smooth(pen, points, closed = true) {
  const middle = ([ax, ay], [bx, by]) => [(ax + bx) / 2, (ay + by) / 2];
  pen.beginPath();
  if (closed) pen.moveTo(...middle(points.at(-1), points[0]));
  else pen.moveTo(...points[0]);
  points.forEach((point, i) => {
    const next = points[i + 1] ?? (closed ? points[0] : null);
    if (next) pen.quadraticCurveTo(...point, ...middle(point, next));
    else pen.lineTo(...point);
  });
  if (closed) pen.closePath();
}

// 晕染：同一块颜色淡淡地染好多遍，每一遍的边都洇得不一样，叠起来就像水彩
export function wash(pen, points, color, { random, times = 10, spread = 6, alpha = 0.08 }) {
  pen.fillStyle = tint(color, alpha);
  for (let i = 0; i < times; i += 1) {
    const sway = wander(random, 4);
    smooth(pen, points.map(([x, y], j) => {
      const out = sway(j / points.length * 9) * spread * (1 + i / times);
      const side = sway(j / points.length * 9 + 31) * spread * (1 + i / times);
      return [x + out, y + side];
    }));
    pen.fill();
  }
}

// 一团雾：中间浓，四周淡
export function mist(pen, x, y, width, height, color, alpha) {
  pen.save();
  pen.translate(x, y);
  pen.scale(width, height);
  const fog = pen.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const [at, part] of [[0, 1], [0.35, 0.72], [0.7, 0.22], [1, 0]]) fog.addColorStop(at, tint(color, alpha * part));
  pen.fillStyle = fog;
  pen.fillRect(-1, -1, 2, 2);
  pen.restore();
}

// 干笔：笔上的墨快用完了，拖出来的一道里有很多丝丝的白
export function dry(pen, x, y, length, thick, color, alpha, random) {
  pen.strokeStyle = tint(color, alpha);
  const hairs = Math.max(2, Math.round(thick * 1.3));
  for (let i = 0; i < hairs; i += 1) {
    const lift = (i / hairs - 0.5) * thick;
    let at = x + random() * length * 0.25;
    const end = x + length * (0.7 + random() * 0.3);
    pen.lineWidth = 0.4 + random() * 0.9;
    while (at < end) {
      const run = length * (0.05 + random() * 0.3);
      pen.beginPath();
      pen.moveTo(at, y + lift);
      pen.lineTo(Math.min(end, at + run), y + lift + (random() - 0.5) * 0.8);
      pen.stroke();
      at += run + length * random() * 0.08;
    }
  }
}

// 有粗细变化的一笔：沿着点走，宽度由 width(走了多少) 决定
export function stroke(pen, points, width, color, alpha = 1) {
  const left = [];
  const right = [];
  points.forEach(([x, y], i) => {
    const [ax, ay] = points[Math.max(0, i - 1)];
    const [bx, by] = points[Math.min(points.length - 1, i + 1)];
    const long = Math.hypot(bx - ax, by - ay) || 1;
    const half = width(i / (points.length - 1)) / 2;
    left.push([x - (by - ay) / long * half, y + (bx - ax) / long * half]);
    right.unshift([x + (by - ay) / long * half, y - (bx - ax) / long * half]);
  });
  smooth(pen, [...left, ...right]);
  pen.fillStyle = tint(color, alpha);
  pen.fill();
}

// 盖一方红印，中心在原点。text 从上往下写，font 给字号得字体
export function stamp(pen, size, text, color, font) {
  const random = dice(9);
  const letters = [...text];
  const [w, h] = [size, size * (letters.length > 1 ? letters.length * 0.86 : 1)];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const edge = corners.flatMap(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % 4];
    return Array.from({ length: 7 }, (_, j) => (j + 0.5) / 7)
      .map(t => [(ax + (bx - ax) * t) * w / 2 + (random() - 0.5) * size * 0.04, (ay + (by - ay) * t) * h / 2 + (random() - 0.5) * size * 0.04]);
  });
  smooth(pen, edge); // 刀刻出来的边，不会完全直
  pen.fillStyle = color;
  pen.fill();
  pen.fillStyle = '#fff6e8';
  pen.font = font(size * 0.84);
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  letters.forEach((letter, i) => pen.fillText(letter, 0, ((i + 0.5) / letters.length - 0.5) * h * 0.94 + size * 0.03));
  // 印泥没有沾匀，边上缺一点，里面有些小白点
  pen.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 80; i += 1) {
    const edge = random() < 0.6;
    const [a, b] = edge ? [(random() < 0.5 ? -1 : 1) * (0.46 + random() * 0.06), random() - 0.5] : [random() - 0.5, random() - 0.5];
    pen.globalAlpha = 0.35 + random() * 0.5;
    pen.beginPath();
    pen.arc(...(random() < 0.5 ? [a * w, b * h] : [b * w, a * h]), size * (0.006 + random() * 0.022), 0, Math.PI * 2);
    pen.fill();
  }
  pen.globalCompositeOperation = 'source-over';
  pen.globalAlpha = 1;
}

// 宣纸的纹理，一小块，铺满整张纸
export function grain(size, dark) {
  const random = dice(7);
  const tile = sheet(size, size);
  const pen = tile.getContext('2d');
  const dots = pen.createImageData(size, size);
  for (let i = 0; i < dots.data.length; i += 4) {
    const value = random();
    dots.data[i] = dots.data[i + 1] = dots.data[i + 2] = value < 0.5 ? 0 : 255;
    dots.data[i + 3] = Math.abs(value - 0.5) * (dark ? 14 : 22);
  }
  pen.putImageData(dots, 0, 0);
  for (let i = 0; i < size / 3; i += 1) { // 纸里的长纤维
    const x = random() * size;
    const y = random() * size;
    const angle = random() * Math.PI;
    pen.strokeStyle = random() < 0.5 ? `rgb(120 100 70 / ${dark ? 0.03 : 0.07})` : `rgb(255 255 255 / ${dark ? 0.03 : 0.22})`;
    pen.lineWidth = 0.6;
    pen.beginPath();
    pen.moveTo(x, y);
    pen.quadraticCurveTo(x + Math.cos(angle) * 9, y + Math.sin(angle) * 9 + 3, x + Math.cos(angle) * 20, y + Math.sin(angle) * 20);
    pen.stroke();
  }
  return tile;
}
