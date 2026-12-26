// 点中、点偏、漏掉时冒出来的东西：水花、涟漪、洇开的墨、盖下去的印章。每一样都有一个生日，过了寿命就消失。
import { dice } from './dice.js';
import { sheet, stamp, tint, wash } from './ink.js';

const turn = Math.PI * 2;
const lives = { ripple: 1.1, bloom: 1.5, crown: 0.34, splash: 0.62, mark: 0.75, bead: 0.8, petal: 5 };
const out = t => 1 - (1 - t) ** 3; // 开头快，后面慢

// dark 是夜里，墨要换成亮的颜色
export function createEffects(layout, colors, dpr, brush, dark) {
  const { lanes, line, leaf, radius: r, unit, width, height } = layout;
  let items = [];
  const add = (kind, now, rest) => items.push({ kind, born: now, ...rest });

  // 洇开的墨和印章先画好，用的时候贴上去
  const paint = (w, h, draw) => {
    const picture = sheet(w * dpr, h * dpr);
    const pen = picture.getContext('2d');
    pen.scale(dpr, dpr);
    pen.translate(w / 2, h / 2);
    draw(pen);
    return { picture, w, h };
  };
  const blots = [1, 2, 3].map(seed => paint(leaf.rx * 3.6, leaf.rx * 1.9, pen => {
    const random = dice(seed);
    const circle = Array.from({ length: 26 }, (_, i) => [Math.cos(i / 26 * turn) * leaf.rx * 1.3, Math.sin(i / 26 * turn) * leaf.rx * 0.6]);
    wash(pen, circle, colors.drop[dark ? 0 : 1], { random, times: 18, spread: leaf.rx * 0.55, alpha: dark ? 0.03 : 0.06 });
  }));
  const seal = paint(r * 3.4, r * 3.4, pen => stamp(pen, r * 2.6, '妙', colors.seal, brush));

  const draw = {
    ripple(pen, { x, y, size }, t) {
      for (const late of [0, 0.22, 0.44]) {
        const age = (t - late) / (1 - late);
        if (age <= 0) continue;
        pen.strokeStyle = tint(colors.drop[0], 0.75 * (1 - age));
        pen.lineWidth = Math.max(0.8, r * 0.17 * (1 - age * 0.6));
        pen.beginPath();
        pen.ellipse(x, y, size * (0.85 + 1.15 * out(age)), size * (0.85 + 1.15 * out(age)) * 0.4, 0, 0, turn);
        pen.stroke();
      }
    },
    bloom(pen, { x, y, blot, strong, tilt }, t) {
      const { picture, w, h } = blots[blot];
      const size = 0.5 + 0.62 * out(t);
      pen.save();
      pen.translate(x, y);
      pen.rotate(tilt);
      pen.globalAlpha = strong * (t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88);
      pen.drawImage(picture, -w / 2 * size, -h / 2 * size, w * size, h * size);
      pen.restore();
    },
    // 水花刚溅起来的样子：一圈往外张开的水舌
    crown(pen, { x, y, seed, strong }, t) {
      const random = dice(seed);
      const up = Math.sin(Math.PI * Math.min(1, t * 1.1)) * r * (1.7 + 1.5 * strong);
      const wide = r * (0.8 + 1.7 * out(t));
      pen.strokeStyle = tint(colors.drop[0], 0.95 * (1 - t));
      pen.lineCap = 'round';
      for (let i = 0; i < 9; i += 1) {
        const angle = i / 9 * turn + random() * 0.4;
        const [px, py] = [x + Math.cos(angle) * wide, y + Math.sin(angle) * wide * 0.42];
        pen.lineWidth = r * (0.1 + random() * 0.17) * (1 - t * 0.6) * Math.min(1, t * 4);
        pen.beginPath();
        pen.moveTo(px, py);
        pen.quadraticCurveTo(px + Math.cos(angle) * r * 0.2, py - up * 0.6, px + Math.cos(angle) * r * 0.75, py - up * (0.7 + random() * 0.5));
        pen.stroke();
      }
    },
    splash(pen, { x, y, seed, strong }, t) {
      const random = dice(seed);
      const time = t * lives.splash;
      pen.fillStyle = tint(colors.drop[0], 0.95 * (1 - t * t));
      pen.strokeStyle = tint(colors.halo, 0.6 * (1 - t));
      pen.lineWidth = 0.8;
      for (let i = 0; i < 6 + strong * 8; i += 1) {
        const side = (random() - 0.5) * 2;
        const up = r * (12 + random() * 15) * (0.6 + 0.5 * strong);
        const px = x + side * r * 11 * time * (0.4 + random() * 0.9);
        const py = y - up * time + r * 46 * time * time;
        pen.beginPath();
        pen.arc(px, py, r * (0.09 + random() * 0.2) * (1 - t * 0.5), 0, turn);
        pen.fill();
        pen.stroke();
      }
    },
    // 印章盖在荷叶右下角，不挡上面落下来的雨滴
    mark(pen, { x, y, text, tilt }, t) {
      pen.save();
      pen.translate(x, y);
      pen.globalAlpha = t < 0.62 ? 1 : (1 - t) / 0.38;
      if (text === '妙') {
        const size = t < 0.12 ? 1.5 - t / 0.12 * 0.5 : 1;
        pen.rotate(tilt);
        pen.scale(size, size);
        pen.drawImage(seal.picture, -seal.w / 2, -seal.h / 2, seal.w, seal.h);
      } else {
        pen.font = brush(r * 2);
        pen.textAlign = 'center';
        pen.textBaseline = 'middle';
        pen.lineWidth = r * 0.5;
        pen.lineJoin = 'round';
        pen.strokeStyle = tint(colors.halo, 0.75);
        pen.globalAlpha *= text === '漏' ? 0.55 : 0.95;
        pen.strokeText(text, 0, -r * 0.6 * t);
        pen.fillStyle = colors.ink;
        pen.fillText(text, 0, -r * 0.6 * t);
      }
      pen.restore();
    },
    // 一颗水珠从叶心滚到叶边，掉下去
    bead(pen, { x, y, side, pale }, t) {
      const roll = Math.min(1, t / 0.7);
      const fall = Math.max(0, (t - 0.7) / 0.3);
      const px = x + side * leaf.rx * (0.12 + 0.82 * roll * roll);
      const py = y + leaf.ry * (0.12 + 0.42 * roll) + fall * fall * unit * 5;
      const size = r * (pale ? 0.62 : 0.4) * (1 - 0.4 * fall);
      pen.globalAlpha = (1 - fall) * (pale ? 0.55 : 0.95);
      pen.fillStyle = colors.drop[pale ? 1 : 0];
      pen.beginPath();
      pen.ellipse(px, py, size * 1.15, size * 0.85, 0, 0, turn);
      pen.fill();
      pen.fillStyle = tint('#ffffff', 0.85);
      pen.beginPath();
      pen.arc(px - size * 0.35, py - size * 0.3, size * 0.26, 0, turn);
      pen.fill();
      pen.globalAlpha = 1;
    },
    petal(pen, { seed }, t) {
      const random = dice(seed);
      const x = (random() * 1.3 - 0.3 + t * (0.5 + random() * 0.4)) * width;
      const y = (0.1 + random() * 0.35 + t * (0.5 + random() * 0.3)) * height + Math.sin(t * 9 + seed) * unit * 3;
      pen.save();
      pen.translate(x, y);
      pen.rotate(t * 7 * (random() - 0.5) + seed);
      pen.scale(1, 0.45 + 0.4 * Math.sin(t * 13 + seed));
      pen.globalAlpha = 0.9 * Math.min(1, t * 8, (1 - t) * 4);
      pen.fillStyle = colors.petal[1];
      const size = unit * (1.5 + random());
      pen.beginPath();
      pen.moveTo(-size, 0);
      pen.quadraticCurveTo(0, -size * 0.9, size, 0);
      pen.quadraticCurveTo(0, size * 0.9, -size, 0);
      pen.fill();
      pen.restore();
    }
  };
  const below = new Set(['ripple', 'bloom']); // 画在荷叶下面、水面上的

  return {
    hit(lane, grade, off, now, big) {
      const x = lanes[lane];
      const good = grade === 'perfect';
      const seed = Math.floor(now * 1000) + lane;
      add('bloom', now, { x, y: line + leaf.ry * 0.5, blot: seed % 3, strong: good ? 0.95 : 0.5, tilt: (seed % 7 - 3) * 0.03 });
      add('ripple', now, { x, y: line + leaf.ry * 0.6, size: leaf.rx * (good ? 1 : 0.85) });
      add('crown', now, { x, y: line, seed, strong: good ? 1 : 0.3 });
      add('splash', now, { x, y: line, seed, strong: good ? 1 : 0.4 });
      add('bead', now, { x, y: line, side: seed % 2 ? 1 : -1 });
      if (grade !== 'idle') add('mark', now, { x: x + leaf.rx * 0.56, y: line + leaf.ry * 0.95, text: good ? '妙' : off < 0 ? '早' : '晚', tilt: (seed % 5 - 2) * 0.05 });
      if (big) for (let i = 0; i < 9; i += 1) add('petal', now + i * 0.12, { seed: seed + i * 17 });
    },
    miss(lane, now, text) {
      add('bead', now, { x: lanes[lane], y: line, side: lane < 2 ? -1 : 1, pale: true });
      add('mark', now, { x: lanes[lane] + leaf.rx * 0.56, y: line + leaf.ry * 0.95, text, tilt: 0 });
    },
    touch(lane, now) {
      add('ripple', now, { x: lanes[lane], y: line + leaf.ry * 0.6, size: leaf.rx * 0.6 });
    },
    draw(pen, now, low) {
      if (low) items = items.filter(({ kind, born }) => now - born < lives[kind]);
      for (const item of items) {
        if (below.has(item.kind) !== low || now < item.born) continue;
        draw[item.kind](pen, item, Math.min(1, (now - item.born) / lives[item.kind]));
        pen.globalAlpha = 1;
      }
    },
    clear() { items = []; }
  };
}
