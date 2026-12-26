// 画面：月夜、园子、镜子、月光、花和兔子，全部用代码画在一张画布上，不用图片。
// 发生了什么由 garden.js 决定，这里只管画出来。长度都以“一格”为 1，画之前再放大到屏幕上。
import { dx, dy } from './garden.js';

const round = Math.PI * 2;
const clamp = (value, least = 0, most = 1) => Math.min(most, Math.max(least, value));
const mix = (a, b, part) => a + (b - a) * part;
const toward = (now, goal, step) => Math.abs(goal - now) <= step ? goal : now + Math.sign(goal - now) * step;
// 每个位置固定的随机数，重画的时候样子不变
const luck = (x, y = 0, n = 0) => {
  const value = Math.sin(x * 127.1 + y * 311.7 + n * 74.7) * 43758.5453;
  return value - Math.floor(value);
};

const colors = {
  sky: ['#0a0f2e', '#18214f', '#33406f', '#26315c'],
  moon: ['#fffef6', '#fbeec4', '#ecd28f'],
  hills: ['#2a3768', '#212c58', '#182148'],
  grass: ['#2b5a63', '#316570', '#2f6167'],
  wall: '#121a3a', tile: '#33406f', edge: '#d9e2ff',
  wood: ['#a9744a', '#7b4f31', '#54341f'],
  bronze: ['#ffe3a3', '#d79a4e', '#8a5426'],
  stone: ['#aeb9d8', '#7683a8', '#4c587f'],
  water: ['#1d4177', '#17325f'],
  fur: ['#ffffff', '#ded9f1'], scarf: ['#ea5b4f', '#b53b3d']
};

const oval = (pen, x, y, rx, ry = rx, turn = 0) => {
  pen.beginPath();
  pen.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), turn, 0, round);
};
const glow = (pen, x, y, r, color, strength) => {
  const fade = pen.createRadialGradient(x, y, 0, x, y, r);
  fade.addColorStop(0, `rgba(${color},${strength})`);
  fade.addColorStop(0.35, `rgba(${color},${strength * 0.38})`);
  fade.addColorStop(1, `rgba(${color},0)`);
  pen.fillStyle = fade;
  pen.fillRect(x - r, y - r, r * 2, r * 2);
};
const down = (pen, y1, y2, ...stops) => {
  const fade = pen.createLinearGradient(0, y1, 0, y2);
  stops.forEach((color, i) => fade.addColorStop(i / (stops.length - 1), color));
  return fade;
};

// ---- 夜空和远山，只在换园子和屏幕大小变了以后画一次 ----

function paintSky(pen, width, height, { x, y, r }) {
  pen.fillStyle = down(pen, 0, height, ...colors.sky);
  pen.fillRect(0, 0, width, height);
  for (let i = 0; i < 150; i += 1) {
    pen.globalAlpha = 0.25 + luck(i, 3) * 0.65;
    pen.fillStyle = luck(i, 4) > 0.8 ? '#ffe9bd' : '#dfe8ff';
    oval(pen, luck(i, 1) * width, luck(i, 2) ** 1.4 * height * 0.62, 0.5 + luck(i, 5) ** 3 * 1.3);
    pen.fill();
  }
  pen.globalAlpha = 1;
  pen.globalCompositeOperation = 'lighter';
  glow(pen, x, y, r * 7, '150,172,255', 0.3);
  glow(pen, x, y, r * 2.6, '255,240,200', 0.5);
  pen.globalCompositeOperation = 'source-over';

  const horizon = height * 0.6;
  colors.hills.forEach((color, layer) => {
    const base = horizon + layer * height * 0.075;
    const tall = height * (0.2 - layer * 0.045);
    const rise = px => {
      const at = px / Math.max(width, 700) * 6 + layer * 3.7;
      return base - (Math.sin(at * 1.3) * 0.34 + Math.sin(at * 2.9 + 1) * 0.2 + Math.sin(at * 6.1 + 2) * 0.07 + 0.42) * tall;
    };
    if (layer === 1) paintPagoda(pen, width * (width > 700 ? 0.86 : 0.13), rise(width * (width > 700 ? 0.86 : 0.13)) + 3, clamp(height * 0.16, 70, 125));
    pen.beginPath();
    pen.moveTo(0, height);
    for (let px = 0; px <= width + 8; px += 8) pen.lineTo(px, rise(px));
    pen.lineTo(width, height);
    pen.fillStyle = down(pen, base - tall, base + height * 0.14, color, layer === 2 ? '#111838' : '#3d4b80');
    pen.fill();
  });
  pen.fillStyle = down(pen, height * 0.7, height, 'rgba(12,17,44,0)', 'rgba(12,17,44,.92)');
  pen.fillRect(0, height * 0.7, width, height * 0.3);

  // 两边角上的草，离得近，所以最暗
  pen.strokeStyle = '#080c24';
  pen.lineCap = 'round';
  for (let i = 0; i < 54; i += 1) {
    const [side, near] = [i % 2, luck(i, 91) ** 1.7];
    const px = side ? width - near * width * 0.24 : near * width * 0.24;
    const tall = (0.05 + luck(i, 92) * 0.11) * height * (1 - near * 0.7);
    const lean = (luck(i, 93) - 0.5) * tall * 0.9;
    pen.lineWidth = 1.5 + luck(i, 94) * 2.5;
    pen.beginPath();
    pen.moveTo(px, height + 4);
    pen.quadraticCurveTo(px, height - tall * 0.6, px + lean, height - tall);
    pen.stroke();
  }
}

// 远处山上的一座塔，亮着两扇窗
function paintPagoda(pen, x, y, tall) {
  pen.save();
  pen.translate(x, y);
  pen.scale(tall, tall);
  pen.fillStyle = '#1f2a56';
  for (let floor = 0; floor < 5; floor += 1) {
    const [wide, top] = [0.17 - floor * 0.022, -0.17 * (floor + 1)];
    pen.fillRect(-wide * 0.72, top, wide * 1.44, 0.18);
    pen.beginPath(); // 翘起来的檐角
    pen.moveTo(-wide * 1.35, top - 0.012);
    pen.quadraticCurveTo(-wide * 0.8, top + 0.012, -wide * 0.55, top - 0.055);
    pen.lineTo(wide * 0.55, top - 0.055);
    pen.quadraticCurveTo(wide * 0.8, top + 0.012, wide * 1.35, top - 0.012);
    pen.quadraticCurveTo(wide * 0.9, top + 0.035, 0, top + 0.035);
    pen.quadraticCurveTo(-wide * 0.9, top + 0.035, -wide * 1.35, top - 0.012);
    pen.fill();
  }
  pen.fillRect(-0.008, -1.02, 0.016, 0.14);
  pen.fillStyle = '#ffce7a';
  pen.fillRect(-0.022, -0.105, 0.044, 0.062);
  pen.fillRect(-0.017, -0.44, 0.034, 0.05);
  pen.globalCompositeOperation = 'lighter';
  glow(pen, 0, -0.075, 0.2, '255,200,110', 0.5);
  glow(pen, 0, -0.415, 0.15, '255,200,110', 0.4);
  pen.restore();
}

// 月光从天上照进围墙上的月门。一层一层叠起来，边上就是柔的
function paintRays(pen, { x, y, r }, gates) {
  pen.save();
  pen.globalCompositeOperation = 'lighter';
  for (const [toX, toY, size] of gates) {
    const far = Math.hypot(toX - x, toY - y);
    const [sideX, sideY] = [(y - toY) / far, (toX - x) / far];
    const fade = pen.createLinearGradient(x, y, toX, toY);
    fade.addColorStop(0, 'rgba(214,220,255,.018)');
    fade.addColorStop(1, 'rgba(255,244,210,.013)');
    pen.fillStyle = fade;
    for (let i = 1; i <= 20; i += 1) {
      const [from, to] = [r * 0.94 * i / 20, size * 0.4 * i / 20];
      pen.beginPath();
      pen.moveTo(x + sideX * from, y + sideY * from);
      pen.lineTo(x - sideX * from, y - sideY * from);
      pen.lineTo(toX - sideX * to, toY - sideY * to);
      pen.lineTo(toX + sideX * to, toY + sideY * to);
      pen.fill();
    }
  }
  pen.restore();
}

function paintMoon(pen, width, { x, y, r }) {
  const face = pen.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
  colors.moon.forEach((color, i) => face.addColorStop(i / 2, color));
  pen.fillStyle = face;
  oval(pen, x, y, r);
  pen.fill();
  pen.save();
  pen.clip();
  pen.fillStyle = 'rgba(205,175,105,.26)';
  for (const [px, py, pr] of [[-0.35, -0.1, 0.3], [-0.12, 0.26, 0.24], [0.36, -0.36, 0.2], [0.42, 0.3, 0.13], [-0.55, 0.42, 0.14], [0.1, -0.62, 0.12]]) {
    oval(pen, x + px * r, y + py * r, pr * r, pr * r * 0.86, px);
    pen.fill();
  }
  pen.restore();
  // 云带：几条两头圆的长条叠在一起
  const cloud = (cx, cy, size, strength) => {
    pen.fillStyle = `rgba(214,224,255,${strength})`;
    for (const [px, py, w] of [[0, 0, 4.4], [-1.1, -0.5, 2.6], [1.3, -0.45, 2.1], [0.5, 0.46, 3]]) {
      pen.beginPath();
      pen.roundRect(cx + (px - w / 2) * size, cy + (py - 0.22) * size, w * size, 0.44 * size, 0.22 * size);
      pen.fill();
    }
  };
  cloud(x - r * 0.75, y + r * 0.62, r * 0.4, 0.3);
  cloud(width - x * 0.62, y + r * 0.9, r * 0.34, 0.1);
}

// 画面角上伸进来的一枝桂花
function paintBranch(pen, width, height) {
  const size = clamp(Math.min(width, height) / 4.6, 74, 156);
  pen.save();
  pen.translate(width, 0);
  pen.scale(size, size);
  pen.lineCap = 'round';
  const twigs = [[[0.15, 0.34], [-0.75, 0.2], [-1.75, 0.86], 0.075], [[-0.52, 0.32], [-0.74, 0.78], [-0.7, 1.36], 0.045], [[-1.02, 0.44], [-1.42, 0.3], [-1.9, 0.34], 0.035]];
  const along = ([from, bend, to], at) => [0, 1].map(i => (1 - at) ** 2 * from[i] + 2 * at * (1 - at) * bend[i] + at * at * to[i]);
  for (const [from, bend, to, wide] of twigs) {
    pen.strokeStyle = down(pen, 0, 1.4, '#3a3050', '#241f42');
    pen.lineWidth = wide;
    pen.beginPath();
    pen.moveTo(...from);
    pen.quadraticCurveTo(...bend, ...to);
    pen.stroke();
  }
  const leaf = (x, y, long, turn, light) => {
    pen.save();
    pen.translate(x, y);
    pen.rotate(turn);
    pen.fillStyle = light ? '#3f7180' : '#28506a';
    pen.beginPath();
    pen.moveTo(0, 0);
    pen.quadraticCurveTo(long * 0.45, -long * 0.34, long, 0);
    pen.quadraticCurveTo(long * 0.45, long * 0.34, 0, 0);
    pen.fill();
    pen.strokeStyle = light ? 'rgba(214,236,255,.5)' : 'rgba(150,190,225,.3)';
    pen.lineWidth = 0.012;
    pen.beginPath();
    pen.moveTo(0.02, 0);
    pen.lineTo(long * 0.92, 0);
    pen.stroke();
    pen.restore();
  };
  twigs.forEach((twig, t) => {
    const many = [8, 5, 5][t];
    for (let i = 1; i <= many; i += 1) {
      const at = i / many;
      const [x, y] = along(twig, at);
      const [aheadX, aheadY] = along(twig, at + 0.04);
      const turn = Math.atan2(aheadY - y, aheadX - x);
      for (const side of [-1, 1]) leaf(x, y, 0.27 + luck(i, t, 12) * 0.09, turn + side * (0.62 + luck(i, t, 13) * 0.5), side < 0);
      if (i === many) leaf(x, y, 0.32, turn, true);
    }
  });
  twigs.forEach((twig, t) => {
    for (let i = 0; i < [7, 4, 3][t]; i += 1) { // 一簇一簇的小花，每朵四瓣
      const [x, y] = along(twig, 0.16 + i * [0.13, 0.24, 0.28][t]);
      for (let n = 0; n < 7; n += 1) {
        const [px, py, r] = [x + (luck(i, n, 21 + t) - 0.5) * 0.17, y + 0.02 + luck(i, n, 31 + t) * 0.12, 0.017 + luck(i, n, 41) * 0.006];
        pen.fillStyle = n % 3 ? '#f3c65f' : '#ffe9ae';
        for (let petal = 0; petal < 4; petal += 1) {
          oval(pen, px + Math.cos(petal * round / 4 + n) * r, py + Math.sin(petal * round / 4 + n) * r, r * 0.95);
          pen.fill();
        }
      }
    }
  });
  pen.restore();
}

// ---- 园子里不动的东西 ----

function paintGarden(pen, garden) {
  const { width, height } = garden;
  const [right, bottom] = [width - 1, height - 1];
  // 厚厚的一块地，浮在夜里
  pen.fillStyle = 'rgba(5,8,26,.5)';
  oval(pen, right / 2, bottom + 0.42, right * 0.52, 0.5);
  pen.fill();
  pen.fillStyle = down(pen, bottom, bottom + 0.55, '#2b2450', '#17163a');
  pen.beginPath();
  pen.roundRect(0, 0.3, right, bottom + 0.16, 0.5);
  pen.fill();

  // 围墙：黛瓦，里外两道白边
  pen.fillStyle = colors.wall;
  pen.beginPath();
  pen.roundRect(0, 0, right, bottom, 0.46);
  pen.fill();
  pen.strokeStyle = 'rgba(217,226,255,.5)';
  pen.lineWidth = 0.045;
  pen.stroke();
  const tiles = []; // 一片片瓦，朝外的一头是圆的瓦当
  for (let x = 0.5; x < right - 0.4; x += 0.2) tiles.push([x, 0.4, 0, -1], [x, bottom - 0.4, 0, 1]);
  for (let y = 0.5; y < bottom - 0.4; y += 0.2) tiles.push([0.4, y, -1, 0], [right - 0.4, y, 1, 0]);
  pen.strokeStyle = colors.tile;
  pen.lineWidth = 0.075;
  pen.lineCap = 'round';
  pen.beginPath();
  for (const [x, y, outX, outY] of tiles) { pen.moveTo(x, y); pen.lineTo(x + outX * 0.24, y + outY * 0.24); }
  pen.stroke();
  pen.fillStyle = '#8795c6';
  for (const [x, y, outX, outY] of tiles) {
    oval(pen, x + outX * 0.27, y + outY * 0.27, 0.042);
    pen.fill();
  }

  pen.save();
  pen.beginPath();
  pen.roundRect(0.5, 0.5, right - 1, bottom - 1, 0.16);
  pen.fillStyle = '#26505c';
  pen.fill();
  pen.lineWidth = 0.1;
  pen.strokeStyle = 'rgba(217,226,255,.6)';
  pen.stroke();
  pen.clip();
  for (let y = 1; y < bottom; y += 1) for (let x = 1; x < right; x += 1) paintGrass(pen, x, y);
  paintWater(pen, garden);
  const shade = pen.createLinearGradient(0, 0.5, 0, 1.15); // 围墙投下来的影子
  shade.addColorStop(0, 'rgba(6,10,32,.5)');
  shade.addColorStop(1, 'rgba(6,10,32,0)');
  pen.fillStyle = shade;
  pen.fillRect(0, 0.5, right, 0.7);
  pen.restore();
  for (const moon of garden.moons) paintGate(pen, moon);
}

function paintGrass(pen, x, y) {
  pen.fillStyle = colors.grass[(x + y) % 2 ? 0 : 1];
  pen.fillRect(x - 0.5, y - 0.5, 1.01, 1.01);
  pen.lineCap = 'round';
  for (let i = 0; i < 3; i += 1) {
    if (luck(x, y, i) < 0.42) continue;
    const [px, py] = [x + (luck(x, y, i + 9) - 0.5) * 0.74, y + (luck(x, y, i + 19) - 0.5) * 0.66];
    pen.strokeStyle = i % 2 ? 'rgba(140,205,185,.34)' : 'rgba(18,48,62,.5)';
    pen.lineWidth = 0.026;
    pen.beginPath();
    for (const lean of [-0.055, 0.004, 0.06]) {
      pen.moveTo(px + lean * 0.3, py);
      pen.quadraticCurveTo(px + lean * 0.4, py - 0.06, px + lean, py - 0.1);
    }
    pen.stroke();
  }
  if (luck(x, y, 31) > 0.82) {
    pen.fillStyle = 'rgba(235,240,255,.55)';
    for (const [px, py] of [[0.2, 0.24], [0.27, 0.16], [0.12, 0.17]]) {
      oval(pen, x + px, y + py, 0.025);
      pen.fill();
    }
  }
}

function paintWater(pen, garden) {
  const wet = (x, y) => garden.at(x, y) === '~';
  const shape = grow => {
    pen.beginPath();
    for (let y = 1; y < garden.height - 1; y += 1) for (let x = 1; x < garden.width - 1; x += 1) {
      if (!wet(x, y)) continue;
      const [up, right, below, left] = dx.map((step, i) => wet(x + step, y + dy[i]));
      const r = 0.3;
      const [l, t] = [x - 0.5 - (left ? 0.02 : grow), y - 0.5 - (up ? 0.02 : grow)];
      pen.roundRect(l, t, x + 0.5 + (right ? 0.02 : grow) - l, y + 0.5 + (below ? 0.02 : grow) - t, [up || left ? 0 : r, up || right ? 0 : r, below || right ? 0 : r, below || left ? 0 : r]);
    }
  };
  shape(-0.02);
  pen.fillStyle = 'rgba(160,190,205,.55)';
  pen.fill();
  shape(-0.075);
  pen.fillStyle = colors.water[1];
  pen.fill();
  shape(-0.13);
  pen.fillStyle = colors.water[0];
  pen.fill();
  for (let y = 1; y < garden.height - 1; y += 1) for (let x = 1; x < garden.width - 1; x += 1) {
    if (!wet(x, y) || luck(x, y, 41) < 0.35) continue;
    const [px, py, r] = [x + (luck(x, y, 42) - 0.5) * 0.36, y + (luck(x, y, 43) - 0.5) * 0.36, 0.13 + luck(x, y, 44) * 0.05];
    pen.fillStyle = '#3f8a72';
    pen.beginPath();
    pen.moveTo(px, py);
    pen.ellipse(px, py, r, r * 0.8, 0, 0.5, round - 0.1);
    pen.fill();
    pen.strokeStyle = 'rgba(190,240,215,.4)';
    pen.lineWidth = 0.02;
    pen.stroke();
  }
}

function drawFish(pen, { x, y, wide, tall, phase }, now) {
  const at = now * 0.32 + phase;
  const place = time => [x + Math.sin(time) * wide, y + Math.sin(time * 1.7 + 1) * tall];
  const [px, py] = place(at);
  const [aheadX, aheadY] = place(at + 0.05);
  pen.save();
  pen.translate(px, py);
  pen.rotate(Math.atan2(aheadY - py, aheadX - px));
  const wag = Math.sin(now * 5 + phase) * 0.05;
  pen.fillStyle = 'rgba(255,186,150,.6)'; // 尾巴
  pen.beginPath();
  pen.moveTo(-0.08, 0);
  pen.quadraticCurveTo(-0.17, -0.05 + wag, -0.24, -0.075 + wag * 1.6);
  pen.quadraticCurveTo(-0.19, wag, -0.24, 0.075 + wag * 1.6);
  pen.quadraticCurveTo(-0.17, 0.05 + wag, -0.08, 0);
  pen.fill();
  pen.fillStyle = '#fff1e2';
  oval(pen, 0.02, 0, 0.135, 0.056);
  pen.fill();
  pen.fillStyle = '#ee6b45';
  oval(pen, 0.085, 0, 0.052, 0.046);
  pen.fill();
  oval(pen, -0.035, -0.012, 0.05, 0.034, 0.3);
  pen.fill();
  pen.restore();
}

function paintRock(pen, x, y) {
  const [a, b] = [luck(x, y, 51), luck(x, y, 52)];
  pen.save();
  pen.translate(x, y + 0.36);
  if (a > 0.5) pen.scale(-1, 1);
  pen.fillStyle = 'rgba(6,12,34,.42)';
  oval(pen, 0.03, 0.02, 0.47, 0.15);
  pen.fill();
  const lump = (points, top, side) => {
    pen.beginPath();
    points.forEach(([px, py], i) => {
      const [nx, ny] = points[(i + 1) % points.length];
      if (!i) pen.moveTo((px + nx) / 2, (py + ny) / 2);
      const [fx, fy] = points[(i + 2) % points.length];
      pen.quadraticCurveTo(nx, ny, (nx + fx) / 2, (ny + fy) / 2);
    });
    pen.closePath();
    pen.fillStyle = down(pen, -0.95, 0.05, top, side, colors.stone[2]);
    pen.fill();
  };
  const tall = 0.62 + b * 0.24;
  lump([[-0.46, 0.05], [-0.44, -0.3], [-0.26, -tall], [0.06, -tall - 0.1], [0.26, -0.5], [0.24, 0.07]], colors.stone[0], colors.stone[1]);
  lump([[0, 0.08], [0.02, -0.28], [0.18, -0.5 - a * 0.1], [0.4, -0.42], [0.49, -0.12], [0.44, 0.08]], '#c2cce6', colors.stone[1]);
  pen.strokeStyle = 'rgba(240,245,255,.55)';
  pen.lineWidth = 0.035;
  pen.lineCap = 'round';
  pen.beginPath();
  pen.moveTo(-0.27, -tall + 0.12);
  pen.quadraticCurveTo(-0.14, -tall - 0.02, 0.02, -tall + 0.02);
  pen.moveTo(0.16, -0.4 - a * 0.1);
  pen.lineTo(0.3, -0.4);
  pen.stroke();
  pen.fillStyle = 'rgba(40,52,92,.55)'; // 太湖石上的窟窿
  oval(pen, -0.13, -0.34, 0.07, 0.1, 0.4);
  pen.fill();
  oval(pen, 0.05, -0.17, 0.045, 0.055);
  pen.fill();
  pen.fillStyle = '#3c7a6c';
  for (const [px, r] of [[-0.38, 0.09], [-0.22, 0.07], [0.32, 0.09], [0.45, 0.06]]) {
    oval(pen, px, 0.04, r, r * 0.6);
    pen.fill();
  }
  pen.restore();
}

// 月门：围墙上一个圆圆的洞，月光从这里进来
const gateAt = ({ x, y, to }) => [x + dx[to] * 0.26, y + dy[to] * 0.26];

function paintGate(pen, moon) {
  const [x, y] = gateAt(moon);
  for (const [r, color] of [[0.37, '#0d1433'], [0.335, '#e6ecff'], [0.265, '#6f7db0'], [0.235, '#fff0bd']]) {
    pen.fillStyle = color;
    oval(pen, x, y, r);
    pen.fill();
  }
}

// ---- 会动的东西。画的时候原点在这一格的正中间 ----

function drawBase(pen, { kind, lit }) {
  pen.fillStyle = 'rgba(6,12,34,.4)';
  oval(pen, 0.02, 0.3, 0.4, 0.13);
  pen.fill();
  if (kind === 'pivot') {
    pen.fillStyle = colors.stone[2];
    oval(pen, 0, 0.13, 0.42, 0.34);
    pen.fill();
    pen.fillStyle = down(pen, -0.3, 0.4, colors.stone[0], colors.stone[1]);
    oval(pen, 0, 0.06, 0.42, 0.34);
    pen.fill();
    pen.strokeStyle = 'rgba(52,64,108,.75)';
    pen.lineWidth = 0.03;
    oval(pen, 0, 0.06, 0.34, 0.27);
    pen.stroke();
    pen.lineCap = 'round';
    pen.lineWidth = 0.045;
    pen.strokeStyle = lit ? '#fff0b8' : '#eef2ff';
    for (const turn of [0, Math.PI]) { // 两个弯箭头，说明它会转
      pen.save();
      pen.translate(0, 0.06);
      pen.scale(1, 0.8);
      pen.rotate(turn - 0.42);
      pen.beginPath();
      pen.arc(0, 0, 0.335, 0.1, 0.82);
      pen.stroke();
      pen.beginPath();
      pen.moveTo(0.335 * Math.cos(0.82) - 0.055, 0.335 * Math.sin(0.82) - 0.06);
      pen.lineTo(0.335 * Math.cos(0.86), 0.335 * Math.sin(0.86));
      pen.lineTo(0.335 * Math.cos(0.82) + 0.075, 0.335 * Math.sin(0.82) - 0.03);
      pen.stroke();
      pen.restore();
    }
    return;
  }
  const [top, side, dark] = kind === 'crystal' ? ['#6f8fc4', '#48639b', '#2f4374'] : colors.wood;
  pen.fillStyle = dark;
  pen.beginPath();
  pen.roundRect(-0.35, -0.2, 0.7, 0.58, 0.14);
  pen.fill();
  pen.fillStyle = down(pen, -0.3, 0.3, top, side);
  pen.beginPath();
  pen.roundRect(-0.35, -0.28, 0.7, 0.58, 0.14);
  pen.fill();
  pen.strokeStyle = 'rgba(255,255,255,.2)';
  pen.lineWidth = 0.025;
  pen.beginPath();
  pen.roundRect(-0.29, -0.225, 0.58, 0.47, 0.09);
  pen.stroke();
}

function drawPlate(pen, { kind, angle, lit }, now) {
  const [ux, uy] = [Math.cos(angle) * 0.36, Math.sin(angle) * 0.33];
  const bar = (rise, wide, style, size = 1) => {
    pen.lineCap = 'round';
    pen.lineWidth = wide;
    pen.strokeStyle = style;
    pen.beginPath();
    pen.moveTo(-ux * size, -uy * size - rise);
    pen.lineTo(ux * size, uy * size - rise);
    pen.stroke();
  };
  const crystal = kind === 'crystal';
  for (let i = 0; i <= 6; i += 1) bar(i * 0.03 - 0.04, 0.2, crystal ? `rgba(96,190,235,${0.2 + i * 0.03})` : colors.bronze[2]);
  bar(0.15, 0.2, crystal ? 'rgba(176,240,255,.85)' : colors.bronze[1]);
  bar(0.155, 0.16, crystal ? 'rgba(120,214,250,.9)' : colors.bronze[0]);
  bar(0.155, 0.1, lit ? '#fffdf0' : crystal ? '#d9f7ff' : '#a9bfe6');
  bar(0.17, 0.028, lit ? '#ffffff' : 'rgba(255,255,255,.75)', 0.72);
  if (crystal) {
    pen.fillStyle = 'rgba(255,255,255,.9)';
    for (const side of [-1, 1]) {
      const shine = 0.5 + 0.5 * Math.sin(now * 2.4 + side);
      oval(pen, ux * side * 0.6, uy * side * 0.6 - 0.21, 0.012 + shine * 0.02);
      pen.fill();
    }
  } else {
    pen.fillStyle = colors.bronze[1];
    for (const side of [-1, 1]) {
      oval(pen, ux * side * 1.06, uy * side * 1.06 - 0.155, 0.065);
      pen.fill();
    }
  }
}

function drawFlower(pen, open, seed, now) {
  const sway = Math.sin(now * 1.3 + seed * 9) * 0.03;
  pen.fillStyle = 'rgba(6,12,34,.36)';
  oval(pen, 0, 0.3, 0.32, 0.1);
  pen.fill();
  for (const [turn, long, color] of [[-2.65, 0.4, '#2f7a63'], [-0.5, 0.4, '#2f7a63'], [-2.2, 0.32, '#48a07e'], [-0.95, 0.32, '#48a07e'], [2.95, 0.3, '#266a59'], [0.2, 0.3, '#266a59']]) {
    pen.save();
    pen.translate(0, 0.26);
    pen.rotate(turn + sway);
    pen.fillStyle = color;
    pen.beginPath();
    pen.moveTo(0, 0);
    pen.quadraticCurveTo(long * 0.5, -0.12, long, 0);
    pen.quadraticCurveTo(long * 0.5, 0.12, 0, 0);
    pen.fill();
    pen.restore();
  }
  const [headX, headY] = [mix(0.1, 0, open) + sway * 2, mix(-0.12, -0.1, open)];
  pen.strokeStyle = '#48a07e';
  pen.lineWidth = 0.05;
  pen.lineCap = 'round';
  pen.beginPath();
  pen.moveTo(0, 0.26);
  pen.quadraticCurveTo(-0.05, 0.02, headX, headY);
  pen.stroke();
  pen.save();
  pen.translate(headX, headY);
  if (open < 0.98) { // 花苞，低着头
    pen.save();
    pen.globalAlpha = 1 - clamp(open * 1.6 - 0.4);
    pen.rotate(mix(0.75, 0, open));
    pen.fillStyle = down(pen, -0.3, 0.05, '#b99ae0', '#7f74b8');
    pen.beginPath();
    pen.moveTo(0, 0.04);
    pen.bezierCurveTo(-0.16, -0.02, -0.12, -0.24, 0, -0.33);
    pen.bezierCurveTo(0.12, -0.24, 0.16, -0.02, 0, 0.04);
    pen.fill();
    pen.strokeStyle = 'rgba(255,255,255,.35)';
    pen.lineWidth = 0.022;
    pen.beginPath();
    pen.moveTo(0, -0.29);
    pen.quadraticCurveTo(-0.05, -0.14, 0, 0);
    pen.stroke();
    pen.fillStyle = '#3f9474';
    oval(pen, 0, 0.03, 0.08, 0.06);
    pen.fill();
    pen.restore();
  }
  if (open > 0.02) {
    const petals = (count, long, wide, turn, inner, outer) => {
      for (let i = 0; i < count; i += 1) {
        pen.save();
        pen.rotate(i / count * round + turn);
        const fade = pen.createLinearGradient(0, 0, long, 0);
        fade.addColorStop(0, inner);
        fade.addColorStop(1, outer);
        pen.fillStyle = fade;
        pen.beginPath();
        pen.moveTo(0, 0);
        pen.bezierCurveTo(long * 0.3, -wide, long * 0.8, -wide * 0.95, long, 0);
        pen.bezierCurveTo(long * 0.8, wide * 0.95, long * 0.3, wide, 0, 0);
        pen.fill();
        pen.restore();
      }
    };
    const size = open * (1 + Math.sin(now * 2 + seed * 7) * 0.02);
    pen.scale(1, 0.86);
    petals(9, 0.46 * size, 0.13 * size, seed * 3, '#e9c9ff', '#b78cf0');
    petals(8, 0.36 * size, 0.12 * size, seed * 3 + 0.35, '#fff2fb', '#eccfff');
    petals(6, 0.22 * size, 0.09 * size, seed * 3 + 0.1, '#ffffff', '#fff4fd');
    pen.fillStyle = '#ffd968';
    oval(pen, 0, 0, 0.07 * size);
    pen.fill();
    pen.fillStyle = '#fff3b8';
    for (let i = 0; i < 6; i += 1) {
      oval(pen, Math.cos(i * 1.047 + seed) * 0.085 * size, Math.sin(i * 1.047 + seed) * 0.085 * size, 0.018 * size);
      pen.fill();
    }
  }
  pen.restore();
}

// 兔子。facing 是脸朝哪边，hop 是跳得多高，lean 是推东西时往前倾
function drawRabbit(pen, { facing, hop, lean, happy }, now) {
  const blink = now % 3.7 < 0.13;
  const twitch = Math.max(0, Math.sin(now * 1.7) - 0.93) * 3;
  const flutter = Math.sin(now * 6) * 0.03 + hop * 0.25;
  const fur = down(pen, -0.7, 0.05, ...colors.fur);
  const spot = (color, ...shape) => {
    pen.fillStyle = color;
    oval(pen, ...shape);
    pen.fill();
  };
  const eye = (x, y) => {
    if (blink || happy) {
      pen.strokeStyle = '#3b2c4d';
      pen.lineWidth = 0.022;
      pen.beginPath();
      pen.arc(x, y + (happy ? 0.02 : -0.01), 0.032, happy ? Math.PI : 0, happy ? round : Math.PI);
      pen.stroke();
      return;
    }
    spot('#3b2c4d', x, y, 0.026, 0.038);
    spot('#fff', x + 0.009, y - 0.014, 0.01);
  };
  const ear = (x, y, turn, inner) => {
    pen.save();
    pen.translate(x, y);
    pen.rotate(turn);
    spot(fur, 0, -0.15, 0.068, 0.185);
    if (inner) spot('#f6b3c2', 0, -0.14, 0.034, 0.13);
    pen.restore();
  };
  const scarf = (from, bend, to) => {
    pen.lineCap = 'round';
    pen.strokeStyle = colors.scarf[0];
    pen.lineWidth = 0.085;
    pen.beginPath();
    pen.moveTo(...from);
    pen.quadraticCurveTo(...bend, ...to);
    pen.stroke();
  };

  pen.fillStyle = `rgba(6,12,34,${0.42 - hop * 0.5})`;
  oval(pen, 0, 0.3, 0.27 - hop * 0.2, 0.095);
  pen.fill();
  pen.save();
  pen.translate(0, 0.32 - hop);
  const press = 1 - clamp(0.06 - hop, 0, 0.06) * (hop > 0.001 ? 1 : 0);
  pen.scale(1 / press, press * (1 + Math.sin(now * 2.6) * 0.008));

  if (facing === 1 || facing === 3) {
    if (facing === 3) pen.scale(-1, 1);
    pen.rotate(lean * 0.16);
    spot('#e9e5f6', -0.3, -0.23, 0.085); // 尾巴
    ear(0.06, -0.55, -0.42 - hop * 1.6 - twitch * 0.1, false);
    spot(fur, -0.04, -0.21, 0.27, 0.21);
    spot('rgba(160,152,200,.25)', -0.12, -0.15, 0.15, 0.12);
    spot('#f3effc', -0.13, -0.035, 0.125, 0.045);
    spot('#f3effc', 0.13, -0.035, 0.09, 0.04);
    scarf([-0.04, -0.35], [-0.16, -0.36 + flutter], [-0.27, -0.31 + flutter * 2.4]);
    spot(fur, 0.15, -0.45, 0.2, 0.18);
    ear(0.14, -0.57, -0.2 - hop * 1.4 + twitch * 0.15, true);
    spot(fur, 0.28, -0.4, 0.09, 0.075);
    scarf([-0.02, -0.33], [0.11, -0.22], [0.26, -0.3]);
    eye(0.22, -0.48);
    spot('rgba(255,130,150,.5)', 0.19, -0.385, 0.045, 0.03);
    spot('#ef8fa3', 0.362, -0.425, 0.02, 0.016);
  } else {
    const front = facing === 2;
    pen.translate(0, lean * (front ? 0.05 : -0.05));
    ear(-0.09, -0.56, -0.14 - twitch * 0.12, front);
    ear(0.09, -0.56, 0.14 + hop * 0.6, front);
    spot(fur, 0, -0.21, 0.235, 0.21);
    spot('#f3effc', -0.115, -0.035, 0.09, 0.045);
    spot('#f3effc', 0.115, -0.035, 0.09, 0.045);
    if (!front) spot('#fff', 0, -0.15, 0.085);
    spot(fur, 0, -0.45, 0.22, 0.185);
    scarf([-0.17, -0.32], [0, -0.23], [0.17, -0.32]);
    if (front) {
      scarf([0.1, -0.285], [0.13, -0.2], [0.11 + flutter * 0.4, -0.14]);
      eye(-0.088, -0.46);
      eye(0.088, -0.46);
      spot('rgba(255,130,150,.5)', -0.14, -0.4, 0.04, 0.027);
      spot('rgba(255,130,150,.5)', 0.14, -0.4, 0.04, 0.027);
      spot('#ef8fa3', 0, -0.415, 0.022, 0.016);
      pen.strokeStyle = '#a98fae';
      pen.lineWidth = 0.014;
      pen.beginPath();
      pen.arc(-0.022, -0.39, 0.022, 0, Math.PI * 0.9);
      pen.moveTo(0.044, -0.39);
      pen.arc(0.022, -0.39, 0.022, 0, Math.PI);
      pen.stroke();
    }
  }
  pen.restore();
}

// ---- 把它们放到一起 ----

export class View {
  // room 是四周留给按钮的地方，屏幕大小变了会再问一次
  constructor(stage, room) {
    this.stage = stage;
    this.room = room;
    this.canvas = document.createElement('canvas');
    this.pen = this.canvas.getContext('2d');
    this.still = document.createElement('canvas'); // 不动的东西画在这里，每一帧直接贴上去
    stage.append(this.canvas);
    this.now = 0;
    this.motes = Array.from({ length: 16 }, (_, i) => ({ x: luck(i, 61), y: luck(i, 62), speed: 0.4 + luck(i, 63), phase: luck(i, 64) * round }));
    this.petals = [];
    new ResizeObserver(() => this.fit()).observe(stage);
  }

  // 换一座园子
  show(garden) {
    this.garden = garden;
    this.rabbit = { ...garden.rabbit, facing: 2, lean: 0 };
    this.mirrors = garden.mirrors.map(mirror => ({ ...mirror, angle: mirror.slash === '/' ? -Math.PI / 4 : Math.PI / 4 }));
    this.open = garden.flowers.map(() => 0);
    this.beams = garden.beams;
    this.reach = 0; // 月光已经照出去多远
    this.petals = [];
    this.hint = null;
    this.happy = false;
    // 两格以上连着的水里有一条锦鲤，沿着水来回游
    const wet = (x, y) => garden.at(x, y) === '~';
    this.fish = [];
    garden.ground.forEach((kind, i) => {
      const [x, y] = [i % garden.width, Math.floor(i / garden.width)];
      if (kind !== '~' || wet(x - 1, y) || wet(x, y - 1)) return; // 只看每片水的左上角
      let [right, bottom] = [x, y];
      while (wet(right + 1, y)) right += 1;
      while (wet(x, bottom + 1)) bottom += 1;
      if (right > x && bottom > y && !wet(right, bottom)) bottom = y;
      if (right > x || bottom > y) this.fish.push({ x: (x + right) / 2, y: (y + bottom) / 2, wide: (right - x) / 2 + 0.2, tall: (bottom - y) / 2 + 0.2, phase: luck(x, y, 45) * round });
    });
    this.fit();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) this.canvas.animate({ opacity: [0.2, 1] }, 420);
  }

  // 走了一步，或者撤销了一步。to 是方向，event 是 garden.step() 返回的
  moved(to, event) {
    if (to !== undefined) this.rabbit.facing = to;
    if (event === 'push' || event === 'turn') this.rabbit.lean = 1;
    this.hint = null;
    const { beams } = this.garden;
    if (beams === this.beams) return;
    // 和原来一样的那一段不动，从不一样的地方重新照出去
    let same = Infinity;
    for (let i = 0; i < Math.max(beams.length, this.beams.length); i += 1) {
      const [old, now] = [this.beams[i], beams[i]];
      if (!old || !now || old.x !== now.x || old.y !== now.y || old.to !== now.to) same = Math.min(same, (old ?? now).after, (now ?? old).after);
      else if (old.length !== now.length) same = Math.min(same, now.after + Math.min(old.length, now.length));
    }
    this.beams = beams;
    this.reach = Math.min(this.reach, same);
  }

  // 走不动的时候，朝那边顶一下
  bump(to) {
    this.rabbit.facing = to;
    this.rabbit.lean = 0.7;
  }

  // 花全开了，月光也照到头了
  get settled() {
    return this.open.every(open => open > 0.9);
  }

  // 一格的正中间在屏幕上的哪里
  placeOf(x, y) {
    return { x: this.left + x * this.size, y: this.top + y * this.size };
  }

  // 屏幕上的一点落在哪一格
  cellAt(x, y) {
    return { x: Math.round((x - this.left) / this.size), y: Math.round((y - this.top) / this.size) };
  }

  fit() {
    const { clientWidth: width, clientHeight: height } = this.stage;
    if (!width || !height || !this.garden) return;
    const { top, right, bottom, left } = this.room();
    const [wide, tall] = [this.garden.width - 1, this.garden.height - 1];
    this.size = Math.min((width - left - right) / wide, (height - top - bottom) / (tall + 0.3), 92);
    this.left = left + (width - left - right - wide * this.size) / 2;
    this.top = top + (height - top - bottom - (tall + 0.3) * this.size) / 2;
    const density = Math.min(devicePixelRatio || 1, 3);
    for (const canvas of [this.canvas, this.still]) {
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
    }
    Object.assign(this.canvas.style, { width: `${width}px`, height: `${height}px` });
    this.density = density;

    const pen = this.still.getContext('2d');
    pen.setTransform(density, 0, 0, density, 0, 0);
    // 月亮挂在园子外面看得见的地方：横着放在左边，竖着放在上面
    const side = this.left > 150;
    const r = side ? clamp(this.left * 0.26, 40, 92) : clamp(width * 0.12, 34, 60);
    this.moon = side ? { x: this.left * 0.46, y: height * 0.27, r } : { x: width - r * 1.5, y: Math.max(Math.min(this.top * 0.6, r * 2), r * 0.9), r };
    paintSky(pen, width, height, this.moon);
    paintRays(pen, this.moon, this.garden.moons.map(gateAt).map(([x, y]) => [this.left + x * this.size, this.top + y * this.size, this.size]));
    paintMoon(pen, width, this.moon);
    if (side || width > 560) paintBranch(pen, width, height);
    pen.setTransform(density * this.size, 0, 0, density * this.size, density * this.left, density * this.top);
    paintGarden(pen, this.garden);
    this.draw(0);
  }

  // seconds 是离上一帧过了几秒
  draw(seconds) {
    const { pen, garden, density, size } = this;
    if (!garden || !density) return;
    this.now += seconds;
    this.move(seconds);
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.drawImage(this.still, 0, 0);
    pen.setTransform(density * size, 0, 0, density * size, density * this.left, density * this.top);
    this.drawRipples(pen);
    const struck = new Set(this.beams.slice(garden.moons.length).filter(({ after }) => after <= this.reach + 0.01).map(({ x, y }) => garden.mirrorAt(x, y)));
    const things = [];
    this.mirrors.forEach((mirror, i) => {
      mirror.lit = struck.has(garden.mirrors[i]);
      things.push({ y: mirror.y, draw: () => drawPlate(pen, mirror, this.now), x: mirror.x });
      pen.save();
      pen.translate(mirror.x, mirror.y);
      drawBase(pen, mirror);
      pen.restore();
    });
    this.drawHint(pen);
    this.drawLight(pen);
    garden.flowers.forEach(({ x, y }, i) => things.push({ x, y, draw: () => drawFlower(pen, this.open[i], luck(x, y, 71), this.now) }));
    for (let y = 1; y < garden.height - 1; y += 1) for (let x = 1; x < garden.width - 1; x += 1) if (garden.at(x, y) === '#') things.push({ x, y, rock: true });
    const { rabbit } = this;
    const far = Math.hypot(garden.rabbit.x - rabbit.x, garden.rabbit.y - rabbit.y);
    const hop = this.happy ? Math.abs(Math.sin(this.now * 6.5)) * 0.2 : far % 1 * (1 - far % 1) * 0.62;
    const nudge = rabbit.lean * 0.1;
    things.push({ x: rabbit.x + dx[rabbit.facing] * nudge, y: rabbit.y + dy[rabbit.facing] * nudge + 0.001, draw: () => drawRabbit(pen, { ...rabbit, hop, happy: this.happy, facing: this.happy ? 2 : rabbit.facing }, this.now) });
    for (const { x, y, draw, rock } of things.sort((a, b) => a.y - b.y)) {
      if (rock) {
        paintRock(pen, x, y);
        continue;
      }
      pen.save();
      pen.translate(x, y);
      draw();
      pen.restore();
    }
    this.drawGlow(pen);
    pen.setTransform(density, 0, 0, density, 0, 0);
    this.drawAir(pen, seconds);
  }

  move(seconds) {
    const { garden, rabbit } = this;
    const far = Math.abs(garden.rabbit.x - rabbit.x) + Math.abs(garden.rabbit.y - rabbit.y);
    const step = seconds * Math.max(9, far * 9); // 一步大约 0.11 秒，落后了就赶上去
    rabbit.x = toward(rabbit.x, garden.rabbit.x, step);
    rabbit.y = toward(rabbit.y, garden.rabbit.y, step);
    rabbit.lean = toward(rabbit.lean, 0, seconds * 6);
    garden.mirrors.forEach((mirror, i) => {
      const seen = this.mirrors[i];
      seen.x = toward(seen.x, mirror.x, step);
      seen.y = toward(seen.y, mirror.y, step);
      seen.angle = toward(seen.angle, mirror.slash === '/' ? -Math.PI / 4 : Math.PI / 4, seconds * 13);
    });
    this.reach += seconds * 26;
    garden.flowers.forEach((_, i) => {
      const after = garden.lit.get(i);
      const goal = after !== undefined && after <= this.reach ? 1 : 0;
      this.open[i] = toward(this.open[i], goal, seconds * (goal ? 2.6 : 4));
    });
  }

  // 水面上的反光，和大一点的池子里的锦鲤
  drawRipples(pen) {
    const { garden, now } = this;
    for (const fish of this.fish) drawFish(pen, fish, now);
    pen.lineCap = 'round';
    pen.lineWidth = 0.03;
    for (let y = 1; y < garden.height - 1; y += 1) for (let x = 1; x < garden.width - 1; x += 1) {
      if (garden.at(x, y) !== '~') continue;
      for (let i = 0; i < 2; i += 1) {
        const wave = Math.sin(now * 1.1 + x * 2.1 + y * 1.3 + i * 2.6);
        pen.strokeStyle = `rgba(196,222,255,${0.16 + wave * 0.13})`;
        pen.beginPath();
        pen.moveTo(x - 0.22 + i * 0.16 + wave * 0.04, y - 0.12 + i * 0.27);
        pen.lineTo(x + 0.02 + i * 0.16 + wave * 0.04, y - 0.12 + i * 0.27);
        pen.stroke();
      }
    }
  }

  drawLight(pen) {
    const { reach, now, garden } = this;
    const across = pen.createLinearGradient(0, -0.46, 0, 0.46); // 从一边到另一边
    for (const [at, color] of [[0, 'rgba(110,150,255,0)'], [0.26, 'rgba(120,165,255,.16)'], [0.4, 'rgba(170,205,255,.42)'], [0.46, 'rgba(255,246,214,.86)'], [0.5, 'rgba(255,255,255,1)']]) {
      across.addColorStop(at, color);
      across.addColorStop(1 - at, color);
    }
    pen.save();
    pen.globalCompositeOperation = 'lighter';
    for (const { x, y, to, after, length } of this.beams) {
      const from = after ? 0 : 0.26; // 从月门的正中间出来
      const shown = Math.min(length, reach - after);
      if (shown <= from) continue;
      pen.save();
      pen.translate(x, y);
      pen.rotate((to - 1) * Math.PI / 2);
      pen.globalAlpha = 0.92 + Math.sin(now * 2.3) * 0.08;
      pen.fillStyle = across;
      pen.fillRect(from, -0.46, shown - from, 0.92);
      pen.globalAlpha = 1;
      for (let i = 0; i < length * 3; i += 1) { // 光里飘着的细尘
        const at = (luck(i, x, y) * length + now * (0.2 + luck(i, 8) * 0.3)) % length;
        if (at > shown || at < from) continue;
        pen.fillStyle = `rgba(255,250,225,${0.75 * Math.sin(at / length * Math.PI)})`;
        oval(pen, at, (luck(i, x + 5, y) - 0.5) * 0.52 + Math.sin(now + i) * 0.03, 0.013 + luck(i, 7) * 0.013);
        pen.fill();
      }
      if (shown === length && length % 1) glow(pen, length, 0, 0.42, '210,222,255', 0.55); // 照在石头或围墙上
      pen.restore();
    }
    for (const moon of garden.moons) glow(pen, ...gateAt(moon), 0.85 + Math.sin(now * 1.5) * 0.05, '255,236,180', 0.4);
    pen.restore();
  }

  // 镜子和花的光晕，盖在最上面
  drawGlow(pen) {
    const { garden, now } = this;
    pen.save();
    pen.globalCompositeOperation = 'lighter';
    for (const mirror of this.mirrors) if (mirror.lit) glow(pen, mirror.x, mirror.y - 0.12, 0.62, '255,244,205', 0.6);
    garden.flowers.forEach(({ x, y }, i) => {
      const open = this.open[i];
      if (!open) return;
      glow(pen, x, y - 0.1, 1.25 * open, '226,180,255', 0.34 + Math.sin(now * 2 + i) * 0.05);
      for (let n = 0; n < 7; n += 1) {
        const rise = (now * 0.28 + luck(n, i, 81)) % 1;
        pen.fillStyle = `rgba(255,236,190,${open * Math.sin(rise * Math.PI) * 0.9})`;
        oval(pen, x + Math.sin(rise * 5 + n * 2) * 0.24 + (luck(n, i, 82) - 0.5) * 0.5, y - rise * 1.1, 0.026);
        pen.fill();
      }
    });
    pen.restore();
  }

  // 提示：一只萤火虫停在该去的那一格上，画一个箭头
  drawHint(pen) {
    if (this.hint === null) return;
    const { garden: { rabbit }, now, hint } = this;
    const beat = 0.5 + 0.5 * Math.sin(now * 5);
    pen.save();
    pen.translate(rabbit.x + dx[hint], rabbit.y + dy[hint]);
    pen.globalCompositeOperation = 'lighter';
    glow(pen, 0, 0, 0.75, '225,255,140', 0.5 + beat * 0.25);
    pen.rotate((hint - 1) * Math.PI / 2);
    pen.lineCap = pen.lineJoin = 'round';
    pen.lineWidth = 0.1;
    pen.strokeStyle = `rgba(240,255,170,${0.75 + beat * 0.25})`;
    pen.beginPath();
    pen.moveTo(-0.16 + beat * 0.08, -0.22);
    pen.lineTo(0.1 + beat * 0.08, 0);
    pen.lineTo(-0.16 + beat * 0.08, 0.22);
    pen.stroke();
    pen.restore();
  }

  // 萤火虫，和通关时飘下来的花瓣
  drawAir(pen, seconds) {
    const { clientWidth: width, clientHeight: height } = this.stage;
    const { now } = this;
    pen.save();
    pen.globalCompositeOperation = 'lighter';
    for (const { x, y, speed, phase } of this.motes) {
      const px = (x + Math.sin(now * 0.11 * speed + phase) * 0.12) * width;
      const py = (y + Math.cos(now * 0.13 * speed + phase * 2) * 0.09) * height;
      const light = 0.5 + 0.5 * Math.sin(now * 1.6 * speed + phase);
      glow(pen, px, py, 11, '214,255,130', light * 0.55);
      pen.fillStyle = `rgba(250,255,210,${light})`;
      oval(pen, px, py, 1.3);
      pen.fill();
    }
    pen.restore();
    for (const petal of this.petals) {
      petal.age += seconds;
      petal.x += (petal.drift + Math.sin(petal.age * 2 + petal.turn) * 26) * seconds;
      petal.y += petal.fall * seconds;
      pen.save();
      pen.globalAlpha = clamp(petal.age * 3) * clamp((height - petal.y) / 90);
      pen.translate(petal.x, petal.y);
      pen.rotate(petal.turn + petal.age * petal.spin);
      pen.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(petal.age * 2.4 + petal.turn)));
      pen.fillStyle = petal.color;
      pen.beginPath();
      pen.moveTo(-petal.size, 0);
      pen.quadraticCurveTo(0, -petal.size * 0.8, petal.size, 0);
      pen.quadraticCurveTo(0, petal.size * 0.8, -petal.size, 0);
      pen.fill();
      pen.restore();
    }
    this.petals = this.petals.filter(({ y }) => y < height + 20);
  }

  celebrate() {
    this.happy = true;
    const { clientWidth: width, clientHeight: height } = this.stage;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.petals = Array.from({ length: calm ? 12 : 60 }, (_, i) => ({
      x: Math.random() * width, y: -Math.random() * height * 0.7 - 10, age: 0, size: 4 + Math.random() * 6,
      fall: 60 + Math.random() * 90, drift: Math.random() * 40 - 10, spin: Math.random() * 3 - 1.5, turn: Math.random() * round,
      color: ['#f7e3ff', '#d9b6ff', '#fff6fd', '#ffe39a'][i % 4]
    }));
  }
}
