// 荷塘里一直在动的东西：雨丝、水面的涟漪、一朵朵开的荷花、游过来的锦鲤。它们只让画面好看，不影响输赢。
import { dice } from './dice.js';
import { sheet, stroke, tint } from './ink.js';
import { drawFlower, drawKoi } from './lotus.js';

const turn = Math.PI * 2;
const stages = 10; // 一朵荷花从花苞到全开，预先画好这么多张

// 雨丝和涟漪都不用记住上一帧在哪里，知道现在几秒，就算得出每一根的位置
export function drawRain(pen, { width, height, unit }, { rain, falling: { many, wind } }, now) {
  const random = dice(3);
  pen.lineCap = 'round';
  for (const [depth, part] of [[0.5, 0.5], [0.75, 0.3], [1, 0.2]]) {
    pen.beginPath();
    for (let i = 0; i < many * part; i += 1) {
      const long = unit * (5 + random() * 9) * depth;
      const speed = (1.1 + random() * 0.5) * depth;
      const fallen = (now * speed + random()) % 1;
      const y = fallen * (height + long * 2) - long;
      const x = (random() * 1.4 - 0.2) * width + (y - height / 2) * wind;
      pen.moveTo(x, y);
      pen.lineTo(x + long * wind, y + long);
    }
    pen.strokeStyle = tint(rain, 0.16 + 0.2 * depth);
    pen.lineWidth = Math.max(0.6, unit * 0.17 * depth);
    pen.stroke();
  }
}

// 远处一行飞鸟，慢慢飞过天边
export function drawBirds(pen, { width, horizon, unit }, colors, now) {
  pen.strokeStyle = tint(colors.shore, 0.62);
  pen.lineCap = 'round';
  const across = (now / 46 + 0.3) % 1.25 - 0.12;
  for (let i = 0; i < 6; i += 1) {
    const back = i % 2 ? i + 1 : i; // 排成人字
    const size = unit * (1.05 - i * 0.05);
    const x = (1 - across) * width + back * unit * 2.1;
    const y = horizon * (0.42 - across * 0.14) + (i % 2 ? 1 : -1) * back * unit * 0.62 + Math.sin(now * 0.7 + i) * unit * 0.3;
    const flap = Math.sin(now * 5 + i * 0.9) * 0.55;
    pen.lineWidth = Math.max(0.8, unit * 0.2);
    pen.beginPath();
    pen.moveTo(x - size, y - size * flap);
    pen.quadraticCurveTo(x - size * 0.4, y - size * (0.35 + flap * 0.3), x, y);
    pen.quadraticCurveTo(x + size * 0.4, y - size * (0.35 + flap * 0.3), x + size, y - size * flap);
    pen.stroke();
  }
}

export function drawRipples(pen, { width, height, horizon, unit }, { rain, ripples }, now) {
  for (let i = 0; i < ripples; i += 1) {
    const pace = 0.55 + (i * 0.37 % 1) * 0.5;
    const cycle = Math.floor(now * pace + i * 0.618);
    const age = (now * pace + i * 0.618) % 1;
    const random = dice(i * 977 + cycle * 131);
    const depth = random();
    const y = horizon + unit * 2 + (height - horizon) * depth;
    const size = unit * (1 + 6.5 * depth) * (0.25 + age);
    pen.strokeStyle = tint(rain, 0.42 * (1 - age));
    pen.lineWidth = Math.max(0.6, unit * 0.16);
    pen.beginPath();
    pen.ellipse(random() * width, y, size, size * 0.3, 0, 0, turn);
    pen.stroke();
  }
}

// 荷花。每一朵先记下位置和开了几成，慢慢开到该开的样子
export function createFlowers(layout, colors, dpr) {
  const { unit, line } = layout;
  const size = Math.max(...layout.flowers.map(flower => flower.size));
  const [w, h] = [size * 2.7, size * 1.75];
  const pictures = [11, 29].map(seed => Array.from({ length: stages }, (_, i) => {
    const picture = sheet(w * dpr, h * dpr);
    const pen = picture.getContext('2d');
    pen.scale(dpr, dpr);
    pen.translate(w / 2, h * 0.76);
    drawFlower(pen, size, i / (stages - 1), colors, seed);
    return picture;
  }));
  const flowers = layout.flowers.map((flower, i) => ({ ...flower, goal: flower.open, seed: i }));
  return {
    // part 是整首曲子弹好了多少（0 到 1）。弹得越好开得越多，开了就不再合上
    grow(part) {
      for (const flower of flowers) {
        const late = (flower.seed * 5 % flowers.length) / flowers.length; // 东一朵西一朵地开，不要从左往右
        flower.goal = Math.max(flower.goal, Math.min(1, (part - late * 0.8) * 6));
      }
    },
    // 新的一局，合回开头的样子
    close() {
      for (const flower of flowers) flower.goal = flower.open = layout.flowers[flower.seed].open;
    },
    draw(pen, now, step, front) {
      for (const flower of flowers) {
        if (front !== flower.y > line) continue;
        flower.open += Math.min(flower.goal - flower.open, step * 0.55);
        const sway = Math.sin(now * 0.9 + flower.seed * 2) * 0.035;
        const scale = flower.size / size * (0.62 + 0.38 * flower.open); // 花苞小一些
        const tall = flower.size * 1.15;
        pen.save();
        pen.translate(flower.x, flower.y);
        pen.strokeStyle = tint(colors.rain, 0.4); // 花茎插在水里的地方，有一小圈水纹
        pen.lineWidth = Math.max(0.6, unit * 0.12);
        pen.beginPath();
        pen.ellipse(0, tall, flower.size * 0.17, flower.size * 0.05, 0, 0, turn);
        pen.stroke();
        stroke(pen, [[0, tall], [flower.size * 0.06, tall * 0.5], [Math.sin(sway) * tall * 0.4, 0]], () => flower.size * 0.055, colors.leaves[0][1], 0.85);
        pen.rotate(sway + (flower.seed % 3 - 1) * 0.1);
        pen.scale(scale, scale);
        pen.drawImage(pictures[flower.seed % 2][Math.round(flower.open * (stages - 1))], -w / 2, -h * 0.76, w, h);
        pen.restore();
      }
    }
  };
}

// 锦鲤。连击高了就从边上游进来，在荷叶底下绕；断了就慢慢游走
export function createKoi(layout) {
  const { width, height, line, unit } = layout;
  const fish = [0, 1, 2].map(i => ({ i, here: false, x: 0, y: 0, angle: 0, wave: i * 2 }));
  const size = unit * (layout.wide ? 13 : 15);
  return {
    draw(pen, colors, now, step, combo, beat) {
      fish.forEach(koi => {
        const invited = combo >= [10, 24, 44][koi.i];
        if (!koi.here) {
          if (!invited) return;
          koi.here = true;
          const side = koi.i % 2 ? 1 : -1;
          Object.assign(koi, { x: width / 2 + side * (width / 2 + size), y: line + unit * (4 + koi.i * 5), angle: side > 0 ? Math.PI : 0 });
        }
        // 往一个慢慢移动的地方游；该走了就往屏幕外面游
        const t = now * 0.23 + koi.i * 2.1;
        const goal = invited
          ? [width / 2 + Math.cos(t) * Math.min(width * 0.42, unit * 72), line + unit * (3 + 9 * Math.sin(t * 1.7))]
          : [koi.x < width / 2 ? -size * 2 : width + size * 2, line + unit * 8];
        const want = Math.atan2((goal[1] - koi.y) * 2, goal[0] - koi.x);
        const off = Math.atan2(Math.sin(want - koi.angle), Math.cos(want - koi.angle));
        koi.angle += Math.max(-1.5, Math.min(1.5, off * 1.6)) * step;
        const push = 1 + 0.5 * Math.max(0, Math.sin(beat * Math.PI)); // 跟着拍子一下一下地游
        koi.x += Math.cos(koi.angle) * unit * 13 * push * step;
        koi.y += Math.sin(koi.angle) * unit * 13 * push * step * 0.5;
        koi.wave += step * 7 * push;
        if (!invited && (koi.x < -size || koi.x > width + size)) koi.here = false;
        if (koi.y > height + size) return;
        pen.save();
        pen.translate(koi.x, koi.y);
        pen.scale(1, 0.55);
        pen.rotate(koi.angle);
        pen.globalAlpha = 0.2;
        pen.fillStyle = colors.shore;
        pen.beginPath();
        pen.ellipse(0, size * 0.22, size * 0.46, size * 0.12, 0, 0, turn);
        pen.fill();
        pen.globalAlpha = 0.86;
        drawKoi(pen, size, koi.wave, koi.i === 1 ? ['#e0a63a', colors.koi[1], colors.koi[2]] : colors.koi, koi.i * 5 + 2);
        pen.restore();
      });
    }
  };
}
