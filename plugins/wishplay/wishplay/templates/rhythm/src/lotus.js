// 荷叶、荷花和锦鲤的画法。每个函数都以原点为中心画一样东西，摆在哪里、怎么动，由 scenery.js 和 view.js 决定。
import { dice } from './dice.js';
import { mix, smooth, stroke, tint, wander } from './ink.js';

const turn = Math.PI * 2;

// 一片斜着看过去的荷叶。seed 不同，叶边的起伏、卷起来的地方就不同。colors 是 [浅, 深]
export function drawLeaf(pen, { rx, ry, seed, colors: [light, dark], vein, edge, curl = 0.5, detail = 1 }) {
  const random = dice(seed);
  const [a, b, c, d] = [random(), random(), random(), random()].map(value => value * turn);
  const veins = 15 + Math.floor(random() * 3);
  const rim = (angle, size = 1) => {
    const r = size * (1 + 0.04 * Math.sin(3 * angle + a) + 0.028 * Math.sin(5 * angle + b) + 0.018 * Math.cos(veins * angle + c));
    const lift = curl * size ** 3 * (0.16 * Math.sin(2 * angle + d) + 0.1 * Math.sin(3 * angle + a));
    return [Math.cos(angle) * r * rx, (Math.sin(angle) * r - lift) * ry];
  };
  const around = (from, to, count, size) => Array.from({ length: count }, (_, i) => rim(from + (to - from) * i / (count - 1), size));
  const outline = Array.from({ length: 96 }, (_, i) => rim(i / 96 * turn));

  // 叶面：中间浅，往外变深
  pen.save();
  smooth(pen, outline);
  pen.clip();
  pen.save();
  pen.scale(1, ry / rx);
  const face = pen.createRadialGradient(-rx * 0.12, -rx * 0.18, rx * 0.05, 0, 0, rx * 1.12);
  for (const [at, part] of [[0, 0], [0.4, 0.28], [0.75, 0.68], [1, 1]]) face.addColorStop(at, mix(light, dark, part));
  pen.fillStyle = face;
  pen.fillRect(-rx * 1.3, -rx * 1.4, rx * 2.6, rx * 2.8);
  pen.restore();

  // 叶脉把叶面分成一褶一褶的，一边明一边暗
  const angles = Array.from({ length: veins }, (_, i) => (i + 0.32 * (random() - 0.5)) / veins * turn + a);
  angles.forEach((angle, i) => {
    const next = angles[i + 1] ?? angles[0] + turn;
    const middle = (angle + next) / 2;
    const depth = 0.08 + random() * 0.14;
    for (const [from, to, color] of [[angle, middle, dark], [middle, next, light]]) {
      pen.beginPath();
      pen.moveTo(0, 0);
      for (const point of around(from, to, 5, 1.1)) pen.lineTo(...point);
      pen.closePath();
      pen.fillStyle = tint(color, depth);
      pen.fill();
    }
  });

  // 没干的墨积在叶边
  for (let i = 0; i < 9 * detail; i += 1) {
    const [x, y] = rim(random() * turn, 0.72 + random() * 0.3);
    const size = rx * (0.16 + random() * 0.26);
    const pool = pen.createRadialGradient(x, y, 0, x, y, size);
    pool.addColorStop(0, tint(dark, 0.42));
    pool.addColorStop(0.6, tint(dark, 0.2));
    pool.addColorStop(1, tint(dark, 0));
    pen.fillStyle = pool;
    pen.fillRect(x - size, y - size, size * 2, size * 2);
  }
  // 中间凹下去：靠近我们的一边迎着光，远的一边在暗处
  const bowl = pen.createLinearGradient(0, -ry * 1.05, 0, ry * 1.05);
  for (const [at, color, alpha] of [[0, dark, 0.5], [0.3, dark, 0.14], [0.55, light, 0], [1, light, 0.42]]) bowl.addColorStop(at, tint(color, alpha));
  pen.fillStyle = bowl;
  pen.fillRect(-rx * 1.3, -ry * 1.5, rx * 2.6, ry * 3);
  // 天光照在朝上的那一边
  pen.save();
  pen.translate(-rx * 0.3, -ry * 0.42);
  pen.scale(1, ry / rx);
  const shine = pen.createRadialGradient(0, 0, 0, 0, 0, rx * 0.62);
  shine.addColorStop(0, tint(vein, 0.34));
  shine.addColorStop(1, tint(vein, 0));
  pen.fillStyle = shine;
  pen.fillRect(-rx, -rx, rx * 2, rx * 2);
  pen.restore();

  // 叶脉，快到边上分成两叉
  pen.lineCap = 'round';
  for (const angle of angles) {
    const bend = (random() - 0.5) * 0.1;
    const fork = 0.58 + random() * 0.12;
    const [x1, y1] = rim(angle + bend, fork);
    pen.strokeStyle = tint(vein, 0.5);
    pen.lineWidth = Math.max(0.7, rx * 0.017);
    pen.beginPath();
    pen.moveTo(...rim(angle, 0.1));
    pen.quadraticCurveTo(...rim(angle + bend * 1.5, fork * 0.6), x1, y1);
    pen.stroke();
    pen.lineWidth = Math.max(0.5, rx * 0.01);
    for (const side of [-1, 1]) {
      pen.beginPath();
      pen.moveTo(x1, y1);
      pen.quadraticCurveTo(...rim(angle + bend + side * 0.05, (fork + 1) / 2), ...rim(angle + bend + side * turn / veins * 0.3, 0.97));
      pen.stroke();
    }
  }
  pen.restore();

  // 叶边：一笔有粗有细的墨线
  const press = wander(random, 4);
  const line = Array.from({ length: 97 }, (_, i) => rim(i / 96 * turn + 0.6));
  stroke(pen, line, t => rx * (0.02 + 0.05 * Math.max(0, press(t * 7) + 0.16)), edge, 0.8);

  // 卷起来的一段叶边，露出浅色的背面
  const from = d + turn * 0.1;
  const lip = around(from, from + 1.3, 14);
  const fold = lip.map(([x, y], i) => {
    const deep = Math.sin(i / 13 * Math.PI) * 0.17 * curl * 1.6;
    return [x * (1 - deep), y * (1 - deep)];
  });
  smooth(pen, [...lip, ...fold.reverse()]);
  pen.fillStyle = tint(mix(light, vein, 0.45), 0.9);
  pen.fill();
  pen.strokeStyle = tint(edge, 0.45);
  pen.lineWidth = Math.max(0.5, rx * 0.012);
  pen.stroke();
}

// 远处的小荷叶，几笔就够
export function drawPad(pen, rx, ry, color, dark, vein, random) {
  pen.beginPath();
  pen.ellipse(0, 0, rx, ry, 0, 0, turn);
  const face = pen.createLinearGradient(0, -ry, 0, ry);
  face.addColorStop(0, mix(color, vein, 0.25));
  face.addColorStop(1, mix(color, dark, 0.45));
  pen.fillStyle = face;
  pen.fill();
  if (rx < 7) return;
  pen.strokeStyle = tint(vein, 0.32);
  pen.lineWidth = Math.max(0.5, rx * 0.02);
  const start = random() * turn;
  for (let i = 0; i < 9; i += 1) {
    const angle = start + i / 9 * turn;
    pen.beginPath();
    pen.moveTo(Math.cos(angle) * rx * 0.1, Math.sin(angle) * ry * 0.1);
    pen.lineTo(Math.cos(angle) * rx * 0.88, Math.sin(angle) * ry * 0.88);
    pen.stroke();
  }
}

function petal(pen, long, wide, [pale, pink, deep], angle, random) {
  pen.save();
  pen.rotate(angle);
  const lean = (random() - 0.5) * 0.24;
  pen.beginPath();
  pen.moveTo(0, 0);
  pen.bezierCurveTo(-wide * 1.05, -long * 0.3, -wide * (0.95 + lean), -long * 0.78, wide * lean * 0.6, -long);
  pen.bezierCurveTo(wide * (0.95 - lean), -long * 0.78, wide * 1.05, -long * 0.3, 0, 0);
  const color = pen.createLinearGradient(0, 0, 0, -long);
  for (const [at, value] of [[0, mix(pale, '#f0efc4', 0.4)], [0.3, pale], [0.68, mix(pale, pink, 0.62)], [0.9, pink], [1, mix(pink, deep, 0.75)]]) color.addColorStop(at, value);
  pen.fillStyle = color;
  pen.fill();
  pen.strokeStyle = tint(deep, 0.5);
  pen.lineWidth = Math.max(0.5, long * 0.012);
  pen.stroke();
  pen.strokeStyle = tint(deep, 0.17);
  for (const side of [-0.45, -0.15, 0.18, 0.48]) {
    pen.beginPath();
    pen.moveTo(side * wide * 0.2, -long * 0.22);
    pen.quadraticCurveTo(side * wide * 1.15, -long * 0.6, side * wide * 0.4, -long * 0.92);
    pen.stroke();
  }
  pen.restore();
}

// 一朵荷花，原点在花托。open 从 0（花苞）到 1（全开）
export function drawFlower(pen, size, open, { petal: colors, heart, edge }, seed) {
  const random = dice(seed);
  const ring = (count, spread, long, wide, shift = 0) => {
    // 从两边往中间画，中间的花瓣压在上面
    const order = Array.from({ length: count }, (_, i) => i / (count - 1) * 2 - 1).sort((x, y) => Math.abs(y) - Math.abs(x));
    for (const side of order) petal(pen, size * long * (0.95 + random() * 0.1), size * wide, colors, side * spread + shift + (random() - 0.5) * 0.09, random);
  };
  const grow = (from, to) => from + (to - from) * open;
  pen.lineJoin = 'round';
  if (open > 0.55) { // 开大以后，最外面的花瓣往下垂
    const fall = (open - 0.55) / 0.45;
    for (const side of [-1, 1]) {
      petal(pen, size * 0.86, size * 0.2, colors, side * (1.25 + 0.42 * fall), random);
      petal(pen, size * 0.8, size * 0.2, colors, side * (1.05 + 0.2 * fall), random);
    }
  }
  ring(7, grow(0.1, 1.08), grow(0.94, 1), grow(0.17, 0.215));
  ring(6, grow(0.08, 0.78), grow(0.98, 0.98), grow(0.18, 0.215));
  if (open > 0.6) { // 莲蓬和花蕊
    const show = (open - 0.6) / 0.4;
    pen.save();
    pen.translate(0, -size * 0.4);
    pen.strokeStyle = tint(heart, 0.9);
    pen.lineWidth = Math.max(0.6, size * 0.014);
    for (let i = 0; i < 26; i += 1) {
      const angle = -Math.PI / 2 + (i / 25 - 0.5) * 2.7;
      const long = size * 0.27 * show * (0.8 + random() * 0.35);
      pen.beginPath();
      pen.moveTo(Math.cos(angle) * size * 0.08, Math.sin(angle) * size * 0.04);
      pen.lineTo(Math.cos(angle) * long, Math.sin(angle) * long * 0.8);
      pen.stroke();
      pen.fillStyle = tint(mix(heart, '#ffffff', 0.35), 0.95);
      pen.beginPath();
      pen.arc(Math.cos(angle) * long, Math.sin(angle) * long * 0.8, size * 0.016, 0, turn);
      pen.fill();
    }
    pen.fillStyle = mix(heart, '#8fae5a', 0.55);
    pen.beginPath();
    pen.ellipse(0, -size * 0.02, size * 0.13, size * 0.075, 0, 0, turn);
    pen.fill();
    pen.strokeStyle = tint(edge, 0.35);
    pen.stroke();
    pen.restore();
  }
  ring(5, grow(0.05, 0.86), grow(1, 0.66), grow(0.19, 0.225));
  ring(3, grow(0.03, 0.36), grow(0.96, 0.5), grow(0.19, 0.23));
}

// 一条锦鲤，头朝右，从上往下看。wave 是游到摆尾的哪一步。colors 是 [花斑, 身体, 墨]
export function drawKoi(pen, size, wave, [patch, body, ink], seed) {
  const bend = t => Math.sin(wave - t * 3.4) * size * 0.1 * (0.12 + t * t); // t 从头 0 到尾 1，越靠近尾巴摆得越大
  const spine = t => [size * (0.5 - t), bend(t)];
  const thick = t => size * 0.135 * Math.sin(Math.PI * Math.min(1, (t + 0.08) * 0.92)) ** 0.62 * (1 - t * 0.55);
  const [tx, ty] = spine(0.92);
  const flick = Math.sin(wave - 3.6) * 0.5;

  // 胸鳍和尾巴，薄薄的，透着水
  pen.fillStyle = tint(body, 0.55);
  for (const side of [-1, 1]) {
    const [x, y] = spine(0.24);
    pen.beginPath();
    pen.moveTo(x + size * 0.04, y + side * thick(0.24) * 0.8);
    pen.quadraticCurveTo(x - size * 0.02, y + side * size * (0.25 + 0.03 * Math.sin(wave)), x - size * 0.15, y + side * size * 0.22);
    pen.quadraticCurveTo(x - size * 0.08, y + side * size * 0.12, x - size * 0.06, y + side * thick(0.3) * 0.7);
    pen.fill();
  }
  pen.beginPath();
  pen.moveTo(tx + size * 0.03, ty);
  for (const side of [-1, 1]) {
    const angle = Math.PI + flick + side * 0.42;
    pen.quadraticCurveTo(tx + Math.cos(angle) * size * 0.14, ty + Math.sin(angle) * size * 0.16, tx + Math.cos(angle) * size * 0.32, ty + Math.sin(angle) * size * 0.32);
    pen.quadraticCurveTo(tx + Math.cos(Math.PI + flick) * size * 0.16, ty + Math.sin(Math.PI + flick) * size * 0.16, tx, ty);
  }
  pen.fill();

  const top = Array.from({ length: 13 }, (_, i) => i / 12 * 0.96);
  const side = sign => top.map(t => { const [x, y] = spine(t); return [x, y + sign * thick(t)]; });
  smooth(pen, [...side(-1), ...side(1).reverse()]);
  pen.fillStyle = body;
  pen.fill();
  pen.save();
  pen.clip();
  const random = dice(seed);
  for (const at of [0.06, 0.3 + random() * 0.08, 0.6 + random() * 0.1]) {
    const [x, y] = spine(at);
    pen.fillStyle = random() < 0.2 ? ink : patch;
    pen.beginPath();
    pen.ellipse(x, y + (random() - 0.5) * size * 0.08, size * (0.08 + random() * 0.05), size * (0.08 + random() * 0.05), random() * 3, 0, turn);
    pen.fill();
  }
  pen.restore();
  pen.strokeStyle = tint(ink, 0.4);
  pen.lineWidth = Math.max(0.5, size * 0.012);
  smooth(pen, [...side(-1), ...side(1).reverse()]);
  pen.stroke();
  // 背鳍一道墨，两点眼睛
  pen.beginPath();
  pen.moveTo(...spine(0.3));
  pen.quadraticCurveTo(...spine(0.45), ...spine(0.62));
  pen.lineWidth = size * 0.03;
  pen.stroke();
  pen.fillStyle = ink;
  for (const sign of [-1, 1]) {
    const [x, y] = spine(0.09);
    pen.beginPath();
    pen.arc(x, y + sign * thick(0.09) * 0.72, size * 0.016, 0, turn);
    pen.fill();
  }
}
