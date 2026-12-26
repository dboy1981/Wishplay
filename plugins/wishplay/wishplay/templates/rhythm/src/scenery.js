// 背景：宣纸、远山、雾、水面、岸上的亭子和柳树、远处的荷塘。只在换天气和屏幕变了的时候画一次，玩的时候不再动。
import { dice } from './dice.js';
import { dry, grain, mist, mix, stroke, tint, wander } from './ink.js';
import { drawFlower, drawLeaf, drawPad } from './lotus.js';

const turn = Math.PI * 2;

// 每种天气的山不一样：几座、多高、多陡
const ranges = {
  dawn: { seed: 5, high: [0.62, 0.8, 0.62, 0.3], many: [5, 5, 6, 5], steep: 2.7 },
  dusk: { seed: 24, high: [0.5, 0.52, 0.4, 0.22], many: [3, 4, 4, 4], steep: 1.9 },
  storm: { seed: 12, high: [0.8, 0.9, 0.62, 0.32], many: [5, 5, 6, 6], steep: 2.9 }
};

// size 是 { width, height, horizon（水天交界）, line（荷叶中心的高度）, unit }
export function paintScenery(pen, size, colors, weather) {
  const { width, height, horizon, line, unit } = size;
  const random = dice(ranges[weather].seed);
  const dark = weather === 'storm';

  // 纸和天。几团颜色淡淡地洇开，不要一整块平涂
  pen.fillStyle = colors.paper;
  pen.fillRect(0, 0, width, height);
  const sky = pen.createLinearGradient(0, 0, 0, horizon);
  for (const [at, alpha] of [[0, dark ? 0.95 : 0.5], [0.45, dark ? 0.55 : 0.2], [1, 0]]) sky.addColorStop(at, tint(colors.sky, alpha));
  pen.fillStyle = sky;
  pen.fillRect(0, 0, width, horizon);
  for (let i = 0; i < 9; i += 1) mist(pen, random() * width, random() * horizon * 0.8, unit * (28 + random() * 40), unit * (8 + random() * 14), i % 3 ? colors.sky : colors.mist, dark ? 0.35 : 0.3);

  if (colors.sun) {
    const [x, y, r] = [width * 0.7, horizon * 0.52, unit * 6.2];
    mist(pen, x, y, r * 4.4, r * 4, colors.sun, 0.3);
    pen.fillStyle = tint(colors.sun, 0.82);
    pen.beginPath();
    pen.arc(x, y, r, 0, turn);
    pen.fill();
    mist(pen, x, y + r * 0.9, r * 2.2, r * 0.6, colors.mist, 0.75);
  }

  paintHills(pen, size, colors, ranges[weather], random);
  paintWater(pen, size, colors, random, dark);
  paintShore(pen, size, colors, random, weather);
  paintField(pen, size, colors, random);
  paintWillow(pen, size, colors, random, weather);
  paintFront(pen, size, colors);

  // 四边稍微暗一点，再铺上宣纸的纹理
  const edge = pen.createRadialGradient(width / 2, height * 0.48, Math.min(width, height) * 0.45, width / 2, height / 2, Math.hypot(width, height) * 0.62);
  edge.addColorStop(0, tint(colors.shore, 0));
  edge.addColorStop(1, tint(colors.shore, dark ? 0.55 : 0.2));
  pen.fillStyle = edge;
  pen.fillRect(0, 0, width, height);
  pen.fillStyle = pen.createPattern(grain(220, dark), 'repeat');
  pen.fillRect(0, 0, width, height);
}

function paintHills(pen, { width, horizon, unit }, colors, { high, many, steep }, random) {
  const rows = colors.hills.map((color, row) => {
    const count = many[row];
    const peaks = Array.from({ length: count + 2 }, (_, i) => ({
      x: (i - 0.5 + (random() - 0.5) * 0.7) / count * width,
      high: horizon * high[row] * (0.45 + random() * 0.55),
      wide: width / count * (0.3 + random() * 0.26)
    }));
    const rough = wander(random, 5);
    // 左边高右边低，右边留出天空写字
    const lean = x => 1 - 0.5 * Math.min(1, Math.max(0, (x / width - 0.42) / 0.5));
    const top = x => horizon - Math.max(...peaks.map(peak => peak.high / (1 + Math.abs((x - peak.x) / peak.wide) ** steep))) * lean(x) * (1 + rough(x / unit / 9 + row * 7) * 0.24) + rough(x / unit / 3 + row * 3) * unit * 1.1;
    const points = Array.from({ length: 141 }, (_, i) => [(-0.02 + i / 140 * 1.04) * width, 0]).map(([x]) => [x, top(x)]);
    return { color, points, highest: Math.min(...points.map(([, y]) => y)) };
  });

  const shape = points => {
    pen.beginPath();
    pen.moveTo(points[0][0], horizon + 2);
    for (const point of points) pen.lineTo(...point);
    pen.lineTo(points.at(-1)[0], horizon + 2);
    pen.closePath();
  };
  rows.forEach(({ color, points, highest }, row) => {
    pen.save();
    shape(points);
    pen.clip();
    const body = pen.createLinearGradient(0, highest, 0, horizon);
    for (const [at, alpha] of [[0, 0.82], [0.4, 0.55], [0.8, 0.16], [1, 0.02]]) body.addColorStop(at, tint(color, alpha));
    pen.fillStyle = body;
    pen.fillRect(-width * 0.1, 0, width * 1.2, horizon + 4);
    // 山脊上墨最浓，往下洇开
    pen.lineJoin = 'round';
    for (const [thick, alpha] of [[9, 0.07], [5.5, 0.09], [3, 0.11], [1.4, 0.16], [0.5, 0.3]]) {
      pen.strokeStyle = tint(mix(color, colors.shore, 0.35), alpha * (0.5 + row * 0.22));
      pen.lineWidth = unit * thick;
      pen.beginPath();
      points.forEach((point, i) => (i ? pen.lineTo(...point) : pen.moveTo(...point)));
      pen.stroke();
    }
    // 山石的纹路：顺着山势往下的短线
    if (row) {
      for (let i = 0; i < width / unit * (1.6 + row); i += 1) {
        const at = Math.floor(random() * (points.length - 2)) + 1;
        const [x, y] = points[at];
        const slope = (points[at + 1][1] - points[at - 1][1]) / (points[at + 1][0] - points[at - 1][0]);
        const deep = (horizon - y) * random() * 0.55;
        const long = (horizon - y) * (0.05 + random() * 0.16);
        const side = Math.max(-1.1, Math.min(1.1, slope)) * 0.5;
        pen.strokeStyle = tint(mix(color, colors.shore, 0.5), 0.05 + random() * 0.13);
        pen.lineWidth = unit * (0.12 + random() * 0.4);
        pen.beginPath();
        pen.moveTo(x, y + deep);
        pen.quadraticCurveTo(x + long * side * 0.7, y + deep + long * 0.5, x + long * side, y + deep + long);
        pen.stroke();
      }
    }
    pen.restore();
    for (let i = 0; i < 4; i += 1) mist(pen, random() * width, horizon - unit * (3 + random() * 9 + (3 - row) * 3), unit * (24 + random() * 34), unit * (3 + random() * 4), colors.mist, 0.5);
  });

  // 倒影：上下翻过来，压扁一点，淡一点
  pen.save();
  pen.translate(0, horizon * 1.5);
  pen.scale(1, -0.5);
  for (const { color, points, highest } of rows) {
    shape(points);
    const body = pen.createLinearGradient(0, highest, 0, horizon);
    body.addColorStop(0, tint(color, 0.02));
    body.addColorStop(1, tint(color, 0.3));
    pen.fillStyle = body;
    pen.fill();
  }
  pen.restore();
}

function paintWater(pen, { width, height, horizon, unit }, colors, random, dark) {
  const deep = height - horizon;
  const water = pen.createLinearGradient(0, horizon, 0, height);
  for (const [at, part, alpha] of [[0, 0, 0.35], [0.25, 0.3, 0.62], [1, 1, 0.92]]) water.addColorStop(at, tint(mix(...colors.water, part), alpha));
  pen.fillStyle = water;
  pen.fillRect(0, horizon, width, deep);
  for (let i = 0; i < 10; i += 1) {
    const t = random();
    mist(pen, random() * width, horizon + deep * t, unit * (20 + 40 * t), unit * (2 + 7 * t), i % 2 ? colors.mist : colors.water[1], dark ? 0.16 : 0.3);
  }
  // 水纹：近处长而疏，远处短而密
  for (let i = 0; i < 90; i += 1) {
    const t = random() ** 1.7;
    const long = unit * (3 + 26 * t) * (0.5 + random());
    dry(pen, random() * width * 1.1 - long / 2, horizon + 2 + deep * t, long, unit * (0.12 + 0.7 * t) * random() + 0.6, random() < 0.45 ? colors.mist : colors.shore, (dark ? 0.1 : 0.13) + 0.08 * random(), random);
  }
  mist(pen, width * 0.5, horizon, width * 0.75, unit * 3.4, colors.mist, 0.8);
  // 落日和灯火映在水里，碎成一道一道的
  const glow = (x, color, wide, long, alpha) => {
    for (let i = 0; i < 26; i += 1) {
      const t = i / 26;
      dry(pen, x - unit * wide * (0.5 + t) + (random() - 0.5) * unit * 2, horizon + unit * (1.4 + long * t), unit * wide * (1 + t * 1.6) * (0.5 + random() * 0.6), unit * (0.4 + t * 0.7), color, alpha * (1 - t) ** 1.2, random);
    }
  };
  if (colors.sun) glow(width * 0.7, colors.sun, 5, 24, 0.5);
  if (colors.lamp) glow(Math.max(unit * 17, width * 0.17), colors.lamp, 4, dark ? 13 : 7, dark ? 0.55 : 0.4);
}

// 岸：一抹远树，左边一座亭子，黄昏多一条小船
function paintShore(pen, { width, horizon, unit }, colors, random, weather) {
  const trees = (from, to, tall) => {
    for (let x = from; x < to; x += unit * 0.42) {
      const t = (x - from) / (to - from);
      const swell = Math.sin(t * Math.PI) ** 0.7 * tall * (0.55 + 0.45 * Math.abs(Math.sin(t * 9 + from)));
      for (let i = 0; i < 6; i += 1) {
        const lift = random() * swell;
        pen.fillStyle = tint(colors.shore, 0.13 + 0.26 * (1 - lift / tall) * random());
        pen.beginPath();
        pen.ellipse(x + (random() - 0.5) * unit * 1.6, horizon - lift * unit, unit * (0.35 + random() * 0.75), unit * (0.24 + random() * 0.4), random() * 3, 0, turn);
        pen.fill();
      }
    }
  };
  trees(-unit * 2, width * 0.36, 6.5);
  trees(width * 0.8, width + unit * 2, 4.2);
  for (const [from, to] of [[-unit * 3, width * 0.4], [width * 0.76, width + unit * 3]]) {
    dry(pen, from, horizon + unit * 0.3, to - from, unit * 1.3, colors.shore, 0.42, random);
    mist(pen, (from + to) / 2, horizon + unit * 2.2, (to - from) * 0.6, unit * 1.5, colors.mist, 0.5);
  }
  pen.save();
  pen.translate(Math.max(unit * 17, width * 0.17), horizon + unit * 0.7);
  paintPavilion(pen, unit * 1.02, colors);
  pen.restore();
  if (weather === 'dusk') {
    pen.save();
    pen.translate(width * 0.66, horizon + unit * 5.4);
    paintBoat(pen, unit * 0.95, colors, random);
    pen.restore();
  }
}

function paintPavilion(pen, s, { shore, lamp, mist: fog }) {
  const ink = alpha => tint(shore, alpha);
  if (lamp) mist(pen, 0, -s * 3, s * 11, s * 9, lamp, 0.55);
  pen.fillStyle = lamp ? tint(lamp, 0.85) : tint(fog, 0.75);
  pen.fillRect(-s * 3.6, -s * 5.4, s * 7.2, s * 5);
  pen.fillStyle = ink(0.92);
  pen.fillRect(-s * 5.2, -s * 0.7, s * 10.4, s * 0.9);
  for (const x of [-3.8, -1.5, 1.5, 3.8]) pen.fillRect(s * (x - 0.17), -s * 5.6, s * 0.34, s * 5);
  pen.fillRect(-s * 3.8, -s * 2, s * 2.3, s * 0.22);
  pen.fillRect(s * 1.5, -s * 2, s * 2.3, s * 0.22);
  const roof = (y, wide, tall) => {
    pen.beginPath();
    pen.moveTo(-s * wide, y - s * 0.5); // 飞檐往上翘
    pen.quadraticCurveTo(-s * wide * 0.62, y + s * 0.15, -s * wide * 0.16, y - s * tall);
    pen.lineTo(s * wide * 0.16, y - s * tall);
    pen.quadraticCurveTo(s * wide * 0.62, y + s * 0.15, s * wide, y - s * 0.5);
    pen.quadraticCurveTo(s * wide * 0.5, y + s * 0.62, 0, y + s * 0.5);
    pen.quadraticCurveTo(-s * wide * 0.5, y + s * 0.62, -s * wide, y - s * 0.5);
    pen.fill();
  };
  roof(-s * 5.5, 6.6, 2.7);
  roof(-s * 8.1, 3.9, 2.5);
  pen.beginPath();
  pen.arc(0, -s * 11, s * 0.42, 0, turn);
  pen.fill();
}

function paintBoat(pen, s, { shore, mist: fog, lamp }, random) {
  pen.fillStyle = tint(shore, 0.9);
  pen.beginPath();
  pen.moveTo(-s * 8, -s * 1.5);
  pen.quadraticCurveTo(0, s * 0.8, s * 8.4, -s * 1.9);
  pen.quadraticCurveTo(s * 5, s * 1.5, 0, s * 1.4);
  pen.quadraticCurveTo(-s * 5, s * 1.4, -s * 8, -s * 1.5);
  pen.fill();
  pen.beginPath();
  pen.moveTo(-s * 3.4, -s * 0.1);
  pen.bezierCurveTo(-s * 3.2, -s * 4.2, s * 2.8, -s * 4.2, s * 3, -s * 0.2);
  pen.fill();
  pen.fillStyle = tint(lamp ?? fog, 0.8);
  pen.beginPath();
  pen.ellipse(s * 2.5, -s * 1.2, s * 0.34, s * 1, 0.1, 0, turn);
  pen.fill();
  // 船头戴斗笠的人，撑着一根竿
  pen.fillStyle = tint(shore, 0.92);
  pen.beginPath();
  pen.moveTo(s * 5.3, -s * 1.2);
  pen.quadraticCurveTo(s * 5.5, -s * 4, s * 6, -s * 4.2);
  pen.quadraticCurveTo(s * 6.7, -s * 4, s * 6.8, -s * 1.4);
  pen.fill();
  pen.beginPath();
  pen.moveTo(s * 4.7, -s * 4);
  pen.lineTo(s * 6, -s * 5.3);
  pen.lineTo(s * 7.3, -s * 4);
  pen.fill();
  stroke(pen, [[s * 8.4, -s * 7.4], [s * 7.4, -s * 3], [s * 6.6, s * 2.4]], () => s * 0.18, shore, 0.85);
  for (let i = 0; i < 5; i += 1) dry(pen, -s * (7 - i), s * (2 + i * 0.7), s * (14 - i * 2), s * 0.5, shore, 0.2 - i * 0.03, random);
}

// 远处的荷塘：越近越大，中间留出一条水路
function paintField(pen, { width, horizon, line, unit }, colors, random) {
  const far = horizon + unit * 3.2;
  const near = line - unit * 7;
  const rows = Math.round((near - far) / unit / 2.1);
  for (let row = 0; row < rows; row += 1) {
    const t = row / rows;
    const y = far + (near - far) * t ** 1.25;
    const r = unit * (1.3 + 5.6 * t);
    const gap = width * (0.2 + 0.14 * t); // 水路有多宽
    const middle = width * (0.56 + 0.05 * Math.sin(t * 5));
    for (let x = -r + random() * r * 2; x < width + r; x += r * (1.35 + random() * 1.5)) {
      const away = Math.abs(x - middle) / gap;
      if (random() > 0.05 + 0.42 * away) continue; // 越靠边越密，中间留白
      const color = mix(colors.far[random() < 0.6 ? 0 : 1], colors.water[1], 0.34 - 0.22 * t);
      const lift = unit * random() * 2.2 * (0.4 + t);
      pen.save();
      pen.globalAlpha = 0.5 + 0.32 * t;
      pen.translate(x, y - lift);
      stroke(pen, [[0, 0], [r * 0.05, lift * 0.6], [r * (random() - 0.5) * 0.3, lift + r * 0.5]], () => Math.max(0.6, r * 0.05), colors.edge, 0.32);
      pen.rotate((random() - 0.5) * 0.2);
      drawPad(pen, r, r * (0.27 + 0.1 * random()), color, colors.edge, colors.vein, random);
      pen.restore();
      if (random() < 0.13 && t > 0.08) { // 远处零星开着的花
        pen.save();
        pen.globalAlpha = 0.72 + 0.2 * t;
        pen.translate(x + r * (random() - 0.5), y - lift - r * 0.35);
        drawFlower(pen, r * (0.62 + random() * 0.3), 0.15 + random() * 0.85, colors, Math.floor(random() * 99));
        pen.restore();
      }
    }
  }
}

// 左上角垂下来的柳条，雷雨里被风吹斜
function paintWillow(pen, { width, height, unit }, colors, random, weather) {
  const wind = weather === 'storm' ? 0.55 : 0.1;
  const count = width > height ? 13 : 9;
  for (let i = 0; i < count; i += 1) {
    const x = unit * (-3 + i * 3.1 + random() * 2);
    const long = unit * (40 - i * 2.4) * (0.55 + random() * 0.5);
    const sway = (random() - 0.35) * 0.16 + wind;
    const at = t => [x + long * (sway * t * t + 0.05 * t), -unit * 2 + long * t * (1 - 0.18 * wind * t)];
    const points = Array.from({ length: 12 }, (_, j) => at(j / 11));
    stroke(pen, points, t => unit * (0.3 - 0.2 * t), colors.shore, 0.42);
    for (let t = 0.12; t < 1; t += 0.022 + random() * 0.012) {
      const [px, py] = at(t);
      const side = random() < 0.5 ? -1 : 1;
      const size = unit * (1.3 + random() * 1.3) * (1 - 0.35 * t);
      const angle = Math.PI / 2 - side * (0.35 + random() * 0.45) - wind * 0.6;
      stroke(pen, [[px, py], [px + Math.cos(angle) * size * 0.5, py + Math.sin(angle) * size * 0.5], [px + Math.cos(angle) * size, py + Math.sin(angle) * size]],
        s => unit * 0.42 * Math.sin(Math.PI * (0.1 + s * 0.85)), mix(colors.leaves[1][1], colors.shore, 0.3), 0.24 + random() * 0.3);
    }
  }
}

// 最前面压角的大荷叶和莲蓬，把画面框住
function paintFront(pen, { width, height, line, unit }, colors) {
  const low = Math.max(height + unit * 2, line + unit * 20);
  for (const [x, y, r, seed, pair] of [[-unit * 5, low - unit * 3, 25, 71, 2], [width + unit * 4, low - unit, 28, 83, 0], [width * 0.52, height + unit * 8.5, 22, 95, 1]]) {
    pen.save();
    pen.translate(x, y);
    pen.globalAlpha = 0.94;
    drawLeaf(pen, { rx: unit * r, ry: unit * r * 0.4, seed, colors: colors.leaves[pair].map(color => mix(color, colors.shore, 0.42)), vein: mix(colors.vein, colors.shore, 0.35), edge: colors.edge, curl: 0.7 });
    pen.restore();
  }
}
