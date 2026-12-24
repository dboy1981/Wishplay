// 特效：火花、纸屑、波纹、烟花、雪和闪光。只管好看，不影响输赢。
// 每一颗都落在整数的像素上，和别的像素画放在一起才不别扭。
import Phaser from 'phaser';
import { view } from './view.js';

const { ADD } = Phaser.BlendModes;
const between = (a, b) => a + Math.random() * (b - a);
const any = list => list[Math.floor(Math.random() * list.length)];

// 一颗火花从亮到灭的颜色。白的只有一瞬间，多数时候是本来的颜色
export const flames = {
  gold: [0xfff6cf, 0xffe07a, 0xffc23e, 0xffa52e, 0xe8761f, 0x9c3c1c],
  red: [0xffe0c8, 0xff8a6a, 0xff4a4a, 0xf0333f, 0xc02040, 0x6e1433],
  green: [0xf0ffd8, 0xa8ff9a, 0x5df08a, 0x35cf78, 0x1f9a68, 0x12604f],
  purple: [0xffe6ff, 0xe0a2ff, 0xc070ff, 0xa24ff0, 0x7436c8, 0x43208c],
  blue: [0xe2fbff, 0x92e6ff, 0x4cc4ff, 0x2f9cf0, 0x2570c8, 0x1b3f8c]
};
const paper = [0xe5383b, 0xe5383b, 0xa3203c, 0xffd34a, 0xff7d5e];
const flakes = [0xffffff, 0xffffff, 0xcfe0f7, 0x9db9e6];

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.floor = scene.add.graphics().setDepth(20); // 贴着地的：波纹、纸屑
    this.solid = scene.add.graphics().setDepth(6000);
    this.shiny = scene.add.graphics().setDepth(6001).setBlendMode(ADD);
    this.poster = scene.add.graphics().setDepth(6002); // 零点的那张福字
    this.air = scene.add.graphics().setDepth(7000); // 飘着的雪
    this.clear();
    this.lights = Array.from({ length: 6 }, () => ({ lamp: scene.lights.addLight(0, 0, 10, 0xffffff, 0, 6), left: 0, life: 1, power: 0 }));
    this.snow = Array.from({ length: 90 }, (_, i) => ({ x: Math.random(), y: Math.random(), fall: between(9, 20) * (i % 6 ? 1 : 1.7), sway: between(0, 6.3), size: i % 6 ? 1 : 2 }));
  }

  // 转屏以后，原来的位置都不对了
  clear() {
    this.bits = [];
    this.rising = [];
    this.rings = [];
    this.scraps = [];
    this.sign = null;
  }

  bit(more) { if (this.bits.length < 2200) this.bits.push({ vx: 0, vy: 0, pull: 0, drag: 0, size: 1, tail: 0, age: 0, life: 0.5, colors: flames.gold, ...more }); }

  // 地上一圈圈往外扩的波纹
  ring(x, y, from, to, color, life = 0.45, width = 2) { this.rings.push({ x, y, from, to, color, life, width, age: 0 }); }

  // 闪一下光，照亮周围的雪地
  flash(x, y, color, radius, life = 0.25, power = 1.4) {
    const light = this.lights.reduce((a, b) => b.left < a.left ? b : a);
    light.lamp.setPosition(x, y).setColor(color);
    light.lamp.radius = radius;
    light.lamp.z = radius * 0.4;
    Object.assign(light, { left: life, life, power });
  }

  // 爆竹打中：一朵小火花，几片红纸屑
  pop(x, y, level) {
    this.bit({ x: x - 1, y: y - 1, size: 4, life: 0.06, colors: [0xffffff], shiny: true });
    for (let i = 0; i < 5 + level * 2; i += 1) {
      const [angle, speed] = [between(0, 6.28), between(30, 80)];
      this.bit({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 15, pull: 160, life: between(0.18, 0.34), size: i % 3 ? 1 : 2, colors: flames.gold, shiny: true });
    }
    for (let i = 0; i < 2 + level; i += 1) this.bit({ x, y, vx: between(-40, 40), vy: between(-70, -20), pull: 220, life: between(0.4, 0.7), colors: [any(paper)], size: Math.random() < 0.4 ? 2 : 1 });
    if (Math.random() < 0.5) this.scrap(x + between(-9, 9), y + between(3, 9));
    this.flash(x, y, 0xffa85a, 34, 0.1, 0.8);
  }

  // 落在雪地上的红纸屑，满地红才像过年
  scrap(x, y) {
    this.scraps.push({ x: Math.round(x), y: Math.round(y), color: any(paper), wide: Math.random() < 0.5 ? 2 : 1 });
    if (this.scraps.length > 260) this.scraps.shift();
  }

  // 一朵烟花。radius 是炸开多大，stay 是在天上停多久（几倍）
  burst(x, y, radius, colors, more = 1, stay = 1) {
    const count = Math.round((14 + radius * 0.55) * more);
    const turn = Math.random();
    this.bit({ x: x - 4, y: y - 4, size: 9, life: 0.07, colors: [0xffffff], shiny: true });
    colors.forEach((name, ring) => {
      const reach = radius * [1, 0.62, 0.34][ring];
      const n = Math.round(count * [1, 0.7, 0.45][ring]);
      for (let i = 0; i < n; i += 1) {
        const angle = (i + turn) / n * Math.PI * 2;
        const speed = reach * between(2.5, 2.9);
        this.bit({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, drag: 2.6, pull: 22, life: between(0.6, 1) * (0.7 + radius / 100) * stay, size: 2, colors: flames[name], tail: 3, twinkle: i % 3 === 0 });
      }
    });
  }

  // 从村里升上天，到了高处再炸开。只在零点放
  soar(x, from, to, radius, colors) { this.rising.push({ x: x + between(-14, 14), over: x, from, to, radius, colors, age: 0, life: between(0.5, 0.75) }); }

  // 金色的柳枝，散开以后慢慢垂下来
  willow(x, y, radius) {
    for (let i = 0; i < 70; i += 1) {
      const angle = i / 70 * Math.PI * 2;
      const speed = radius * between(1.2, 2.9);
      this.bit({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, drag: 2.3, pull: 34, life: between(1.1, 1.9), size: i % 3 ? 1 : 2, colors: flames.gold, tail: 5, twinkle: i % 4 === 0 });
    }
  }

  // 烟花落地炸开
  boom(x, y, radius, level) {
    this.burst(x, y - 6, radius * 1.45, [['gold', 'red'], ['gold', 'green', 'red'], ['gold', 'purple', 'blue']][level - 1], 0.9);
    this.ring(x, y, radius * 0.3, radius, 0xffe27a, 0.28, 2);
    this.flash(x, y - 4, [0xff9a4a, 0xffb85a, 0xd98aff][level - 1], radius * 2.8, 0.35, 1);
    for (let i = 0; i < 5; i += 1) this.scrap(x + between(-radius, radius), y + between(-radius, radius) * 0.7);
  }

  // 倒下化成雪
  melt(x, y, tall, count) {
    for (let i = 0; i < count; i += 1) {
      const angle = between(0, 6.28);
      const speed = between(12, 55);
      this.bit({ x: x + between(-tall, tall) * 0.4, y: y - between(0, tall), vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed * 0.7 - 26, pull: 70, drag: 1.5, life: between(0.45, 0.95), size: i % 3 ? 1 : 2, colors: [any(flakes)] });
    }
  }

  // 扬起一点雪
  puff(x, y, count = 8, wide = 12) {
    for (let i = 0; i < count; i += 1) this.bit({ x: x + between(-wide, wide), y: y + between(-1, 2), vx: between(-26, 26), vy: between(-30, -8), pull: 90, life: between(0.2, 0.45), size: i % 2 ? 1 : 2, colors: [any(flakes)] });
  }

  // 往上冒的金星
  rise(x, y, count = 12) {
    for (let i = 0; i < count; i += 1) this.bit({ x: x + between(-11, 11), y: y - between(0, 24), vy: between(-46, -18), life: between(0.3, 0.7), size: i % 3 ? 1 : 2, colors: flames.gold, shiny: true });
  }

  smoke(x, y) {
    this.bit({ x, y, vx: between(-2, 5), vy: between(-9, -6), life: between(1.4, 2.4), size: 2, colors: [0x8d9ac8, 0x6f7db3, 0x55629a], fade: 0.5 });
  }

  // 零点炸出来的一张红纸金字，在天上停 stay 秒，再散成金星落下来。rows 是字的小图，size 是笔画多粗
  spell(rows, x, y, size, stay) {
    const strokes = rows.flatMap((row, j) => [...row].flatMap((c, i) => c === '.' ? [] : [{ x: (i - row.length / 2) * size, y: (j - rows.length / 2) * size, row: j, slant: i + j }]));
    this.sign = { strokes, x: Math.round(x), y: Math.round(y), size, stay, half: Math.round((rows[0].length + rows.length) / 2 * size) + 11, age: 0 };
    this.burst(x, y, 100, ['gold', 'red', 'gold'], 1.6, 1.3);
    this.flash(x, y, 0xffb03a, 190, 0.9, 0.9);
  }

  drawSign(still) {
    const { poster, sign } = this;
    poster.clear();
    if (!sign) return;
    sign.age += still;
    const { strokes, x, size, stay } = sign;
    const y = sign.y + Math.round(Math.sin(sign.age * 3) * 1.5);
    if (sign.age > stay) {
      this.sign = null;
      for (const stroke of strokes) this.bit({ x: x + stroke.x, y: y + stroke.y, vx: stroke.x * between(3, 5), vy: stroke.y * between(3, 5) - 20, drag: 2, pull: 60, life: between(0.9, 1.6), size: 3, colors: flames.gold, tail: 4, twinkle: true });
      for (let i = 0; i < 110; i += 1) {
        const [across, down] = [between(-1, 1), between(-1, 1)];
        this.bit({ x: x + (across + down) / 2 * sign.half, y: y + (across - down) / 2 * sign.half, vx: across * 70 + between(-20, 20), vy: between(-70, 10), drag: 1.2, pull: 90, life: between(0.8, 1.8), size: 2, colors: [any(paper)] });
      }
      return;
    }
    // 斜着放的方纸：金边、红底、里面再一道细金线
    const open = 1 - (1 - Math.min(1, sign.age / 0.25)) ** 3;
    const half = Math.round(sign.half * open);
    for (const [inset, color] of [[0, 0x5c0f24], [1, 0xffc23e], [3, 0xc4152f], [6, 0xe8963a], [7, 0xd21f35]]) {
      poster.fillStyle(color);
      for (let j = inset - half; j <= half - inset; j += 1) poster.fillRect(x - half + inset + Math.abs(j), y + j, (half - inset - Math.abs(j)) * 2 + 1, 1);
    }
    // 一道亮光从左上扫到右下
    const shine = (sign.age - 0.35) * 26;
    for (const stroke of strokes) {
      const [left, top] = [x + Math.round(stroke.x * open), y + Math.round(stroke.y * open)];
      poster.fillStyle(0x7e0d22).fillRect(left + 1, top + 1, size, size);
    }
    for (const stroke of strokes) {
      const [left, top] = [x + Math.round(stroke.x * open), y + Math.round(stroke.y * open)];
      poster.fillStyle(Math.abs(stroke.slant - shine) < 1.6 ? 0xffffff : [0xffefa8, 0xffe07a, 0xffd052][Math.floor(stroke.row / 4)]).fillRect(left, top, size, size);
    }
  }

  // dt 是游戏里过了多久，still 是真实过了多久（雪不跟着倍速走）
  draw(dt, still) {
    const { floor, solid, shiny, air } = this;
    for (const pen of [floor, solid, shiny, air]) pen.clear();

    for (const { x, y, color, wide } of this.scraps) floor.fillStyle(color, 0.8).fillRect(x, y, wide, 1);
    for (const ring of this.rings) {
      ring.age += dt;
      const t = Math.min(1, ring.age / ring.life);
      floor.lineStyle(t < 0.6 ? ring.width : 1, ring.color, 0.9 * (1 - t)).strokeCircle(ring.x, ring.y, ring.from + (ring.to - ring.from) * (1 - (1 - t) ** 2));
    }
    this.rings = this.rings.filter(ring => ring.age < ring.life);

    for (const rocket of this.rising) {
      rocket.age += dt;
      const t = Math.min(1, rocket.age / rocket.life);
      const x = rocket.x + (rocket.over - rocket.x) * t;
      const y = rocket.from + (rocket.to - rocket.from) * (1 - (1 - t) ** 2);
      this.bit({ x: x - 1, y, size: 2, life: 0.05, colors: [0xffffff], shiny: true });
      this.bit({ x: x + between(-1, 1), y: y + 3, vy: 20, size: 1, life: between(0.15, 0.4), colors: flames.gold, shiny: true });
      if (t < 1) continue;
      if (rocket.colors) this.burst(x, y, rocket.radius, rocket.colors, 1.5, 1.5);
      else this.willow(x, y, rocket.radius);
      this.flash(x, y, flames[rocket.colors?.[0] ?? 'gold'][3], rocket.radius * 2.2, 0.8, 0.5); // 雪地跟着变色，不能照得发白
    }
    this.rising = this.rising.filter(rocket => rocket.age < rocket.life);

    for (const bit of this.bits) {
      bit.age += dt;
      const slow = Math.max(0, 1 - bit.drag * dt);
      bit.vx *= slow;
      bit.vy = bit.vy * slow + bit.pull * dt;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      const t = bit.age / bit.life;
      if (t >= 1 || bit.twinkle && t > 0.5 && Math.random() < 0.4) continue;
      const pen = bit.shiny ? shiny : solid;
      const size = t > 0.65 ? 1 : bit.size;
      const shade = Math.min(bit.colors.length - 1, Math.floor(t * bit.colors.length));
      // 尾巴：沿着飞来的方向往回画几个点，越远越暗。飞慢了尾巴就收起来
      for (let k = Math.abs(bit.vx) + Math.abs(bit.vy) > 22 ? bit.tail : 0; k > 0; k -= 1) {
        pen.fillStyle(bit.colors[Math.min(bit.colors.length - 1, shade + Math.ceil(k / 2) + 1)], 0.9 - k * 0.12);
        pen.fillRect(Math.round(bit.x - bit.vx * 0.028 * k), Math.round(bit.y - bit.vy * 0.028 * k), 1, 1);
      }
      pen.fillStyle(bit.colors[shade], bit.fade ? bit.fade * (1 - t) : 1);
      pen.fillRect(Math.round(bit.x), Math.round(bit.y), size, size);
    }
    this.bits = this.bits.filter(bit => bit.age < bit.life);
    this.drawSign(still);

    for (const light of this.lights) {
      light.left = Math.max(0, light.left - dt);
      light.lamp.intensity = light.power * light.left / light.life;
      light.lamp.setVisible(light.left > 0);
    }

    const wind = Math.sin(this.scene.time.now / 5200) * 7 + 5;
    for (const flake of this.snow) {
      flake.y = (flake.y + flake.fall * still / view.height) % 1;
      flake.x = (flake.x + (wind * (flake.size === 2 ? 1.5 : 1) + Math.sin(this.scene.time.now / 900 + flake.sway) * 5) * still / view.width + 1) % 1;
      const [x, y] = [Math.round(flake.x * view.width), Math.round(flake.y * view.height)];
      if (flake.size === 1) air.fillStyle(0xdce8ff, 0.6).fillRect(x, y, 1, 1);
      else air.fillStyle(0xffffff, 0.75).fillRect(x - 1, y, 3, 1).fillRect(x, y - 1, 1, 3); // 近处的雪花是个小十字
    }
  }
}
