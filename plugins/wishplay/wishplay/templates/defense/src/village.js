// 画面：把规则算出来的局面画出来，把发生的事演出来。规则在 rules.js，火花和烟花在 effects.js。
import Phaser from 'phaser';
import { beasts as kinds, start, towers, waves } from './balance.js';
import { Effects, flames } from './effects.js';
import { paintGround } from './ground.js';
import { bellTower, gate, houses, lamps, pads, roadLength } from './map.js';
import { paints } from './paints.js';
import { Siege, tick } from './rules.js';
import { saved } from './shell.js';
import { view } from './view.js';

const sheets = {
  nian: [26, 22], swift: [26, 18], shell: [30, 25], ball: [15, 16], boss: [52, 46],
  cracker: [28, 38], lantern: [28, 38], gong: [28, 38], rocket: [28, 38],
  coin: [9, 9], fuse: [7, 9], wick: [11, 20]
};
const pictures = ['pad', 'house', 'gate', 'pavilion', 'bell', 'pine', 'pine-mid', 'pine-small', 'rock', 'snowman', 'wood', 'digits'];
const noises = ['pop', 'launch', 'boom', 'gong', 'bell', 'coin', 'build', 'upgrade', 'sell', 'lose', 'nope', 'roar', 'melt'];

const colors = { night: 0x384794, midnight: 0x423d84, finale: 0x1c1f56, lost: 0x222a60, lamp: 0xffa040, shade: 0xa7b2ee, warm: 0xfff1dc };
const stride = { nian: 0.32, swift: 0.4, shell: 0.26, ball: 0.3, boss: 0.42 }; // 走几格换一帧
const fuGlyph = ['.#.#####', '###.....', '..#.###.', '.#..#.#.', '###.###.', '.#.#####', '.#.#.#.#', '.#.#####', '.#.#.#.#', '.#.#####'];

const mix = (a, b, t) => {
  const part = shift => Math.round((a >> shift & 255) + ((b >> shift & 255) - (a >> shift & 255)) * t) << shift;
  return part(16) | part(8) | part(0);
};
// 数字两边的空格不许断开，一句话太长时只在标点后面换行
const phrase = text => text.replace(/ /g, '\u00a0');
const soft = t => { const n = Math.max(0, Math.min(1, t)); return n * n * (3 - 2 * n); };

export class Village extends Phaser.Scene {
  constructor(parts) {
    super('village');
    Object.assign(this, parts); // shell、menu、music
    this.told = new Set();
    this.painted = 0;
  }

  init({ playing = false } = {}) {
    this.playing = playing;
    this.speed = 1;
    this.chosen = null; // 选中的石台
    this.cursor = null; // 上一次选中的，关掉菜单以后方向键从这里接着走
    this.wait = 0;
    this.siege = playing ? new Siege() : rehearse();
    this.ending = 0; // 分出胜负以后过了几秒
    this.shown = false; // 结果面板打开了没有
    this.lostTo = {}; // 每种年兽害我们丢了几个福
    this.hurt = this.ringing = this.nextBurst = 0;
    this.swung = false; // 这一局敲过钟没有
  }

  preload() {
    this.load.setPath('assets');
    for (const [name, [frameWidth, frameHeight]] of Object.entries(sheets)) this.load.spritesheet(name, `${name}.png`, { frameWidth, frameHeight });
    for (const name of pictures) this.load.image(name, `${name}.png`);
    for (const name of noises) this.load.audio(name, `sounds/${name}.wav`);
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, ({ src }) => { throw Error(`没能载入 ${src}`); });
  }

  create() {
    this.makeTextures();
    this.ambient = this.playing ? colors.night : colors.midnight;
    this.lights.enable().setAmbientColor(this.ambient);
    this.bodies = new Map(); // 每只年兽的样子
    this.flying = new Map(); // 飞在半路的爆竹
    this.popups = []; // 冒出来的铜钱和数字
    this.heard = {};

    this.land = this.add.image(0, 0, '__WHITE').setOrigin(0).setDepth(0);
    this.marks = this.add.graphics().setDepth(30); // 射程圈
    this.gate = this.add.image(0, 0, 'gate').setOrigin(0.5, 1).setLighting(true);
    this.pavilion = this.add.image(0, 0, 'pavilion').setOrigin(0.5, 1).setLighting(true);
    this.bell = this.add.image(0, 0, 'bell').setOrigin(0.5, 0.08);
    this.swing = 0;
    this.wicks = lamps.map(() => ({ look: this.add.sprite(0, 0, 'wick', 0).setOrigin(0.5, 1), glow: this.glow(0.32) }));
    this.homes = houses.map(() => ({ glow: this.glow(0.8, 0xffb35c), light: this.lights.addLight(0, 0, 64, colors.lamp, 0.6, 24) }));
    this.gateGlows = [this.glow(0.7), this.glow(0.7)];
    this.gateLight = this.lights.addLight(0, 0, 104, colors.lamp, 0.8, 40);
    this.bellLight = this.lights.addLight(0, 0, 60, colors.lamp, 0.7, 26);
    this.stands = this.siege.spots.map(spot => ({
      spot, look: this.add.sprite(0, 0, 'cracker', 0).setOrigin(0.5, 36 / 38).setVisible(false),
      glow: this.glow(1), light: this.lights.addLight(0, 0, 60, colors.lamp, 0, 30), born: 9, kick: 9, shine: 0
    }));
    this.bars = this.add.graphics().setDepth(5000); // 血条和头上转的星星
    this.effects = new Effects(this);

    this.arrange();
    this.menu.reset();
    this.menu.refresh(this);
    if (this.playing) {
      this.music.start();
      this.hint('go', '点路边的石台，摆一座爆竹', '方向键选石台，按 1 摆爆竹');
    } else this.shell.ready();
  }

  makeTextures() {
    if (this.textures.exists('glow')) return;
    // 中间亮、四周淡的圆，灯的光晕用它
    const glow = this.textures.createCanvas('glow', 64, 64);
    const fade = glow.context.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, 'rgba(255,255,255,1)');
    fade.addColorStop(0.25, 'rgba(255,255,255,.4)');
    fade.addColorStop(1, 'rgba(255,255,255,0)');
    glow.context.fillStyle = fade;
    glow.context.fillRect(0, 0, 64, 64);
    glow.refresh();
    const shade = this.textures.createCanvas('shade', 32, 12);
    shade.context.fillStyle = 'rgba(16, 18, 60, .42)';
    shade.context.beginPath();
    shade.context.ellipse(16, 6, 16, 6, 0, 0, Math.PI * 2);
    shade.context.fill();
    shade.refresh();
    this.cache.bitmapFont.add('digits', Phaser.GameObjects.RetroFont.Parse(this, { image: 'digits', width: 5, height: 7, chars: '0123456789+-', charsPerRow: 12, offset: { x: 0, y: 0 }, spacing: { x: 0, y: 0 } }));
  }

  glow(size, color = colors.lamp) {
    return this.add.image(0, 0, 'glow').setScale(size).setTint(color).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.6);
  }

  // 屏幕转了或者变了大小：地面重画，站着不动的东西挪到新位置。局面不变
  arrange() {
    if (!this.land) return;
    const old = this.land.texture.key;
    const key = `ground-${this.painted += 1}`;
    paintGround(this.textures, key);
    this.land.setTexture(key).setLighting(true);
    if (old.startsWith('ground-')) this.textures.remove(old);
    this.effects.clear();

    const stand = (look, [x, y], down = 0) => {
      const at = view.place(x, y);
      look.setPosition(Math.round(at.x), Math.round(at.y) + down).setDepth(1000 + at.y + down);
      return look;
    };
    stand(this.gate, gate, 10);
    const { x, y } = this.gate;
    this.gateGlows.forEach((glow, i) => glow.setPosition(x + (i ? 14 : -14), y - 24).setDepth(this.gate.depth + 1));
    this.gateLight.setPosition(x, y - 14);
    stand(this.pavilion, bellTower);
    this.bell.setPosition(this.pavilion.x, this.pavilion.y - 25).setDepth(this.pavilion.depth + 1);
    this.bellLight.setPosition(this.pavilion.x, this.pavilion.y - 10);
    lamps.forEach((lamp, i) => {
      stand(this.wicks[i].look, lamp, 3);
      this.wicks[i].glow.setPosition(this.wicks[i].look.x, this.wicks[i].look.y - 13).setDepth(this.wicks[i].look.depth + 1);
    });
    houses.forEach((house, i) => {
      const at = view.place(...house);
      this.homes[i].glow.setPosition(at.x, at.y - 10).setDepth(40);
      this.homes[i].light.setPosition(at.x, at.y - 2);
    });
    pads.forEach((pad, i) => {
      const { look, glow, light } = this.stands[i];
      stand(look, pad, 5);
      glow.setDepth(look.depth + 1);
      light.setPosition(look.x, look.y - 6);
    });
    this.warmth = [
      { x, y: y - 10, reach: 74 }, { x: this.pavilion.x, y: this.pavilion.y - 10, reach: 40 },
      ...this.homes.map(({ light }) => ({ x: light.x, y: light.y, reach: 46 }))
    ];
  }

  // ---------- 玩家做的事，键盘、鼠标、手指最后都走到这里 ----------

  act(name, detail) {
    const { siege, chosen } = this;
    if (!this.playing || siege.over) return;
    if (name === 'pick') return this.choose(detail);
    if (name === 'speed') {
      this.speed = this.speed === 1 ? 2 : 1;
      return;
    }
    if (name === 'bell') {
      if (siege.ring()) this.told.add('bell');
      else this.refuse(`钟还要歇 ${Math.ceil(siege.bell)} 秒`);
      return;
    }
    if (name === 'call') {
      if (!siege.call() && siege.wave < waves.length) this.refuse('这一波还没下完山');
      return;
    }
    if (!chosen) {
      if (name === 'build') this.refuse('先选一座石台');
      return;
    }
    if (name === 'build' && !chosen.kind) {
      if (!siege.build(chosen, detail)) this.short(siege.price(chosen, detail));
    } else if (name === 'upgrade' && chosen.kind) {
      const cost = siege.price(chosen);
      if (cost === null) this.refuse('已经升到顶了');
      else if (!siege.upgrade(chosen)) this.short(cost);
    } else if (name === 'sell' && chosen.kind) siege.sell(chosen);
  }

  choose(spot) {
    this.chosen = spot;
    if (spot) this.cursor = spot;
  }

  short(cost) { this.refuse(`还差 ${cost - this.siege.coins} 个铜钱`, true); }

  say(text, seconds) { this.shell.say(phrase(text), seconds); }

  refuse(text, money = false) {
    this.say(text, 1.8);
    this.hear('nope', { volume: 0.4 });
    if (money) this.menu.shake();
  }

  // ---------- 每一帧 ----------

  update(now, delta) {
    const still = Math.min(0.1, delta / 1000);
    const dt = still * this.speed;
    this.wait += dt;
    while (this.wait >= tick) {
      this.wait -= tick;
      this.siege.step();
    }
    for (const event of this.siege.take()) this.play(event);
    if (!this.playing && this.siege.over) this.siege = this.stage(rehearse());

    this.drawVillage(now, dt);
    this.drawStands(now, dt);
    this.drawBeasts(now, dt);
    this.drawShots(dt);
    this.drawMarks(now);
    this.drawPopups(dt);
    this.effects.draw(dt, still);
    this.menu.refresh(this);
    if (this.playing) {
      this.music.heat(this.siege.over ? 0 : this.siege.wave / waves.length);
      this.teach();
    }
    if (this.playing && this.siege.over) this.finale(still);
  }

  // 换一局来演，画面上的东西跟着换
  stage(siege) {
    this.stands.forEach((stand, i) => { stand.spot = siege.spots[i]; });
    return siege;
  }

  drawVillage(now, dt) {
    const { siege, gate, bell } = this;
    const breath = Math.sin(now / 170) * 0.05 + Math.sin(now / 61) * 0.03;
    const lost = siege.over === 'lost' ? soft(this.ending / 1.2) : siege.over ? soft(this.ending / 0.8) * 0.45 : 0; // 输了灯全灭；赢了灯暗一点，好看烟花
    const goal = siege.over === 'won' ? colors.finale : lost ? colors.lost : mix(this.playing ? colors.night : colors.midnight, colors.midnight, siege.wave / waves.length);
    this.ambient = mix(this.ambient, goal, Math.min(1, dt * 2.5));
    this.lights.setAmbientColor(this.ringing > 0 ? mix(this.ambient, 0xffd9a0, this.ringing * 0.5) : this.ambient);
    this.ringing = Math.max(0, this.ringing - dt * 2.2);

    gate.setTint(this.hurt > 0 ? 0xff8f8f : 0xffffff);
    this.hurt = Math.max(0, this.hurt - dt);
    this.gateLight.setColor(this.hurt > 0 ? 0xff5040 : colors.lamp).setIntensity((0.8 + breath) * (1 - lost * 0.8));
    for (const glow of this.gateGlows) glow.setAlpha((0.62 + breath) * (1 - lost));
    for (const { glow, light } of this.homes) {
      glow.setAlpha((0.42 + breath) * (1 - lost * 0.9));
      light.setIntensity((0.55 + breath) * (1 - lost * 0.9));
    }
    this.bellLight.setIntensity(0.6 + breath + this.ringing);
    this.swing += dt;
    bell.setAngle(siege.bell > 0 && this.swung ? Math.sin(this.swing * 8) * 26 * Math.exp(-this.swing * 0.9) : 0).setTint(siege.bell > 0 ? 0xb9b4d8 : 0xffffff);

    // 丢一个福，灭一盏灯，从两头往中间灭
    this.wicks.forEach(({ look, glow }, i) => {
      const order = i < 5 ? i * 2 : (9 - i) * 2 + 1;
      const on = order >= 10 - siege.fu || !this.playing;
      if (this.playing && look.frame.name === 0 && !on) for (let n = 0; n < 5; n += 1) this.effects.smoke(look.x, look.y - 14);
      look.setFrame(on ? 0 : 1).setTint(on ? 0xffffff : colors.shade);
      glow.setVisible(on).setAlpha(0.7 + Math.sin(now / 130 + i * 2) * 0.08);
    });
    if (Math.random() < dt * 1.6) {
      const { x, y } = view.place(...houses[0]);
      this.effects.smoke(x + 13, y - 45);
    }
  }

  drawStands(now, dt) {
    for (const stand of this.stands) {
      const { spot, look, glow, light } = stand;
      stand.born += dt;
      stand.kick += dt;
      look.setVisible(Boolean(spot.kind));
      const lit = spot.kind === 'lantern';
      glow.setVisible(lit);
      light.setVisible(lit); // 没亮的灯不要算，省显卡
      if (!spot.kind) continue;
      // 摆下来的时候从上面落下，压扁一下再弹回来
      const fall = soft(stand.born / 0.14);
      const squash = stand.born > 0.14 && stand.born < 0.34 ? Math.sin((stand.born - 0.14) / 0.2 * Math.PI) * 0.16 : 0;
      const kick = stand.kick < 0.12 ? (spot.kind === 'gong' ? Math.round(Math.sin(stand.kick * 90)) : 0) : 0;
      const at = view.place(spot.x, spot.y);
      look.setTexture(spot.kind, spot.level - 1).setPosition(Math.round(at.x) + kick, Math.round(at.y) + 5 - Math.round((1 - fall) * 26)).setScale(1 + squash, 1 - squash);
      if (spot.kind === 'rocket' && stand.kick < 0.1) look.y += 1;
      stand.shine = Math.max(0, stand.shine - dt * 4);
      const warm = this.warm(at.x, at.y - 6);
      if (stand.shine > 0.5) look.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
      else look.setTint(lit ? 0xffffff : mix(0xb9c2f4, colors.warm, warm)).setTintMode(Phaser.TintModes.MULTIPLY);
      if (lit) {
        const flicker = Math.sin(now / 140 + spot.id * 3) * 0.05 + Math.sin(now / 53 + spot.id) * 0.03;
        const { range } = towers.lantern.levels[spot.level - 1];
        const high = [22, 21, 17][spot.level - 1];
        glow.setPosition(look.x, look.y - high).setScale(0.9 + spot.level * 0.25).setAlpha((0.6 + flicker) * fall);
        light.radius = range * 16 * 1.5;
        light.z = range * 16 * 0.55;
        light.setIntensity((0.6 + spot.level * 0.08 + flicker) * fall * (this.siege.over ? 1 - soft(this.ending / 0.8) * (this.siege.over === 'won' ? 0.5 : 0.8) : 1));
      }
    }
  }

  // 这个地方被照得多亮，0 到 1
  warm(x, y) {
    let best = 0;
    for (const lamp of this.warmth) best = Math.max(best, 1 - Math.hypot(lamp.x - x, lamp.y - y) / lamp.reach);
    for (const { spot, look } of this.stands) {
      if (spot.kind === 'lantern') best = Math.max(best, 1.1 - Math.hypot(look.x - x, look.y - 6 - y) / (towers.lantern.levels[spot.level - 1].range * 20));
    }
    return soft(best * 1.5);
  }

  drawBeasts(now, dt) {
    const { bars, bodies, siege } = this;
    bars.clear();
    for (const beast of siege.beasts) {
      const [, tall] = sheets[beast.kind];
      if (!bodies.has(beast.id)) {
        const big = beast.kind === 'boss';
        bodies.set(beast.id, {
          look: this.add.sprite(0, 0, beast.kind, 0).setOrigin(0.5, 1),
          shade: this.add.image(0, 0, 'shade').setDepth(50).setScale(sheets[beast.kind][0] / 34, big ? 1.2 : 0.7),
          light: big ? this.lights.addLight(0, 0, 80, 0xff9a4a, 0.8, 34) : null, white: 0, hurt: 0, left: false, frame: 0
        });
      }
      const body = bodies.get(beast.id);
      const { x, y } = view.place(beast.x, beast.y);
      const [sx] = view.wide ? [beast.dy] : [beast.dx];
      if (Math.abs(sx) > 0.3) body.left = sx < 0;
      const frozen = beast.stun > 0;
      const frame = Math.floor(beast.distance / stride[beast.kind]) % 4;
      if (beast.kind === 'boss' && frame !== body.frame && frame % 2) {
        this.cameras.main.shake(90, 0.004);
        this.effects.puff(x, y + 6, 6, 20);
      }
      body.frame = frame;
      const down = Math.round(y) + 6;
      const across = Math.round(x) + (frozen && beast.stun > 0.15 ? Math.round(Math.sin(now / 24 + beast.id)) : 0);
      const fade = Math.max(0, Math.min(1, beast.distance / 1.5, (roadLength - beast.distance) / 0.7)); // 从夜色里走出来，进了村就看不见了
      body.look.setPosition(across, down).setFrame(frame).setFlipX(body.left).setDepth(1000 + y + 6).setAlpha(fade);
      body.shade.setPosition(across, down - 1).setAlpha(fade);
      body.light?.setPosition(x, y - 10);
      body.white = Math.max(0, body.white - dt);
      body.hurt = Math.max(0, body.hurt - dt);
      if (body.white > 0 && beast.kind === 'boss') body.look.setTint(0x7a4a28).setTintMode(Phaser.TintModes.ADD); // 首领个头大，整个变白太晃眼，亮一下就好
      else if (body.white > 0) body.look.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
      else body.look.setTint(frozen ? 0xbfe4ff : mix(colors.shade, colors.warm, Math.max(this.warm(x, y), beast.kind === 'boss' ? 0.8 : 0))).setTintMode(Phaser.TintModes.MULTIPLY);

      if (beast.burn && Math.random() < dt * 3) this.effects.bit({ x: x + Math.random() * 14 - 7, y: y - Math.random() * 8, vy: -24, life: 0.4, size: 1, colors: flames.gold, shiny: true });
      if (beast.kind !== 'ball' && beast.hp < beast.full) {
        const wide = beast.kind === 'boss' ? 40 : 14;
        const left = Math.max(0, beast.hp / beast.full);
        const top = down - tall - 4;
        bars.fillStyle(0x140f2a, 0.9).fillRect(across - wide / 2 - 1, top - 1, wide + 2, 4);
        bars.fillStyle(left > 0.5 ? 0x7be08a : left > 0.25 ? 0xffd34a : 0xff5b4a).fillRect(across - wide / 2, top, Math.max(1, Math.round(wide * left)), 2);
      }
      if (frozen) {
        for (let i = 0; i < 3; i += 1) {
          const angle = now / 210 + i * 2.1;
          bars.fillStyle(i ? 0xffe98a : 0xffffff).fillRect(across + Math.round(Math.cos(angle) * 8) - 1, down - tall + Math.round(Math.sin(angle) * 2) - 1, 2, 2);
        }
      }
    }
  }

  drop(beast) {
    const body = this.bodies.get(beast.id);
    if (!body) return;
    this.bodies.delete(beast.id);
    body.look.destroy();
    body.shade.destroy();
    if (body.light) this.lights.removeLight(body.light);
  }

  drawShots(dt) {
    const alive = new Set();
    for (const shot of this.siege.shots) {
      const t = 1 - shot.left / shot.time;
      const from = view.place(shot.spot.x, shot.spot.y);
      if (shot.kind === 'cracker') {
        const to = view.place(shot.beast.x, shot.beast.y);
        if (!this.flying.has(shot)) this.flying.set(shot, this.add.sprite(0, 0, 'fuse', 0).setDepth(5500));
        this.flying.get(shot)
          .setPosition(Math.round(from.x + (to.x - from.x) * t), Math.round(from.y - 20 + (to.y - 4 - from.y + 20) * t - Math.sin(t * Math.PI) * 9))
          .setAngle(Math.round(t * 5) * 90).setFrame(t > 0.5 ? 1 : 0);
        alive.add(shot);
      } else {
        const to = view.place(shot.x, shot.y);
        const high = 34 + Math.hypot(to.x - from.x, to.y - from.y) * 0.3;
        const x = from.x + (to.x - from.x) * t;
        const y = from.y - 26 + (to.y - 6 - from.y + 26) * t - Math.sin(t * Math.PI) * high;
        this.effects.bit({ x: x - 1, y: y - 1, size: 3, life: 0.05, colors: [0xffffff], shiny: true });
        for (let i = 0; i < 3; i += 1) this.effects.bit({ x: x + Math.random() * 2 - 1, y: y + Math.random() * 2, vx: Math.random() * 12 - 6, vy: 14 + Math.random() * 10, life: 0.22 + Math.random() * 0.2, size: 2, colors: flames.gold, shiny: true });
      }
    }
    for (const [shot, look] of this.flying) {
      if (alive.has(shot)) continue;
      look.destroy();
      this.flying.delete(shot);
    }
  }

  // 选中的石台和射程圈
  drawMarks(now) {
    const { marks, chosen, siege } = this;
    marks.clear();
    if (!this.playing || siege.over) return;
    if (!chosen) {
      // 没摆东西的石台轻轻闪，钱够的时候才闪
      if (siege.coins < 50) return;
      for (const spot of siege.spots) {
        if (spot.kind) continue;
        const { x, y } = view.place(spot.x, spot.y);
        const alpha = 0.35 + Math.sin(now / 420 + spot.id * 0.6) * 0.25;
        marks.fillStyle(0xffe9a8, alpha).fillRect(Math.round(x) - 3, Math.round(y), 7, 1).fillRect(Math.round(x), Math.round(y) - 3, 1, 7);
      }
      return;
    }
    const at = view.place(chosen.x, chosen.y);
    const [x, y] = [Math.round(at.x), Math.round(at.y)];
    const circle = (range, color, dashes) => {
      const r = range * 16;
      const n = Math.round(r * Math.PI * 2);
      marks.fillStyle(color, 1);
      let last = '';
      for (let i = 0; i < n; i += 1) {
        if (dashes && (i + Math.floor(now / 90)) % dashes >= dashes / 2) continue;
        const [px, py] = [Math.round(x + Math.cos(i / r) * r), Math.round(y + Math.sin(i / r) * r)];
        if (`${px},${py}` !== last) marks.fillRect(px, py, 1, 1);
        last = `${px},${py}`;
      }
    };
    if (chosen.kind) {
      const { range } = towers[chosen.kind].levels[chosen.level - 1];
      marks.fillStyle(paints[chosen.kind], 0.13).fillCircle(x, y, range * 16);
      circle(range, paints[chosen.kind], 0);
      const next = towers[chosen.kind].levels[chosen.level];
      if (next) circle(next.range, 0xffffff, 8);
    } else {
      const kind = this.menu.looking;
      for (const name of Object.keys(towers)) {
        if (kind && kind !== name) continue;
        const { range } = towers[name].levels[0];
        if (kind) marks.fillStyle(paints[name], 0.13).fillCircle(x, y, range * 16);
        circle(range, paints[name], kind ? 0 : 6);
      }
    }
    // 四个角一收一放
    const wide = 18 + Math.round(Math.sin(now / 160));
    const high = wide - 6;
    marks.fillStyle(0xffffff, 1);
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const [cx, cy] = [x + sx * wide, y + 1 + sy * high];
      marks.fillRect(sx < 0 ? cx : cx - 4, cy, 5, 1).fillRect(cx, sy < 0 ? cy : cy - 4, 1, 5);
    }
  }

  // 冒出一枚铜钱和加了多少
  earn(x, y, coins, quiet = false) {
    const coin = this.add.sprite(x, y, 'coin', 0).setDepth(6500);
    const text = quiet ? null : this.add.bitmapText(x + 6, y - 4, 'digits', `+${coins}`).setDepth(6500);
    this.popups.push({ coin, text, x, y, age: 0 });
  }

  drawPopups(dt) {
    for (const popup of this.popups) {
      popup.age += dt;
      const t = popup.age / 0.8;
      const y = Math.round(popup.y - 16 * (1 - (1 - Math.min(1, t * 1.6)) ** 2));
      popup.coin.setPosition(popup.x, y).setFrame(Math.floor(popup.age * 14) % 4).setAlpha(t > 0.75 ? 0.5 : 1);
      popup.text?.setPosition(popup.x + 6, y - 4).setAlpha(t > 0.75 ? 0.5 : 1);
      if (t < 1) continue;
      popup.coin.destroy();
      popup.text?.destroy();
      popup.gone = true;
    }
    this.popups = this.popups.filter(popup => !popup.gone);
  }

  // ---------- 发生的事 ----------

  play(event) {
    const { effects } = this;
    const at = place => view.place(place.x, place.y);
    const stand = event.spot && this.stands[event.spot.id];
    switch (event.type) {
      case 'wave': {
        this.announce(event.wave);
        if (event.coins) this.earn(this.gate.x, this.gate.y - 40, event.coins);
        break;
      }
      case 'arrive': {
        if (event.beast.kind === 'boss') {
          this.hear('roar', { volume: 0.8 });
          this.cameras.main.shake(500, 0.006);
        }
        break;
      }
      case 'build': {
        const { x, y } = at(event.spot);
        stand.born = 0;
        effects.puff(x, y + 5, 14, 15);
        this.hear('build', { volume: 0.6 });
        if (event.spot.kind !== 'lantern') this.hint('lantern', '灯笼照着的年兽走得慢，挨打也更疼');
        break;
      }
      case 'upgrade': {
        const { x, y } = at(event.spot);
        stand.born = 0.14;
        stand.shine = 1;
        effects.rise(x, y, 18);
        effects.ring(x, y + 2, 6, 24, 0xffe98a, 0.35);
        this.hear('upgrade', { volume: 0.5, detune: event.spot.level * 200 - 400 });
        this.told.add('upgrade');
        break;
      }
      case 'sell': {
        const { x, y } = at(event.spot);
        effects.puff(x, y + 4, 16, 14);
        this.earn(x, y - 10, event.coins);
        this.hear('sell', { volume: 0.5 });
        break;
      }
      case 'shoot': stand.kick = 0; break;
      case 'launch': {
        const { x, y } = at(event.spot);
        stand.kick = 0;
        effects.flash(x, y - 26, 0xffd08a, 40, 0.15, 0.8);
        this.hear('launch', { volume: 0.22, every: 90, detune: Math.random() * 300 - 150 });
        break;
      }
      case 'hit': {
        const { beast } = event;
        const body = this.bodies.get(beast.id);
        // 一直挨打的时候不能一直白着，隔一会儿才闪一下
        if (body && !body.hurt) [body.white, body.hurt] = [0.05, beast.kind === 'boss' ? 0.5 : 0.2];
        if (event.by === 'cracker') {
          const { x, y } = at(beast);
          effects.pop(x, y - sheets[beast.kind][1] * 0.35, 1);
          this.hear('pop', { volume: 0.3, every: 45, detune: Math.random() * 900 - 450 });
        }
        break;
      }
      case 'boom': {
        const { x, y } = at(event);
        effects.boom(x, y, event.range * 16, event.level);
        this.hear('boom', { volume: 0.42, every: 70, detune: Math.random() * 400 - 200 - event.level * 80 });
        break;
      }
      case 'gong': {
        const { x, y } = at(event.spot);
        const r = event.range * 16;
        stand.kick = 0;
        effects.ring(x, y, 8, r, 0xffd34a, 0.42, 3);
        effects.ring(x, y, 2, r * 0.75, 0xfff3b5, 0.5, 1);
        effects.flash(x, y - 12, 0xffcf70, r * 1.6, 0.3, 0.9);
        for (let i = 0; i < 10; i += 1) effects.puff(x + Math.cos(i * 0.628) * r * 0.9, y + Math.sin(i * 0.628) * r * 0.9, 1, 3);
        this.hear('gong', { volume: 0.34, every: 110, detune: event.spot.level * -140 });
        this.hear('gong', { volume: 0.16, every: 110, detune: 720, as: 'gong2' });
        break;
      }
      case 'bell': {
        const { x, y } = this.bell;
        this.swing = 0;
        this.swung = true;
        this.ringing = 1;
        const far = Math.hypot(view.width, view.height);
        for (let i = 0; i < 3; i += 1) effects.ring(x, y + 8, -i * 40, far - i * 40, [0xffe98a, 0xffb84a, 0xfff6cf][i], 1.1, 3 - i);
        for (const [detune, volume] of [[0, 0.6], [1200, 0.25], [1910, 0.18]]) this.hear('bell', { detune, volume, as: `bell${detune}` });
        if (event.count) this.cameras.main.shake(160, 0.003);
        break;
      }
      case 'crumble': {
        const { x, y } = at(event.beast);
        effects.melt(x, y, 34, 50);
        effects.ring(x, y, 8, 50, 0xcfe0f7, 0.5, 3);
        this.hear('roar', { volume: 0.6, detune: 300 });
        this.say('大年抖了一地雪团子！', 2.5);
        break;
      }
      case 'die': {
        const { beast, coins } = event;
        const { x, y } = at(beast);
        const [, tall] = sheets[beast.kind];
        effects.melt(x, y + 4, tall, beast.kind === 'boss' ? 120 : beast.kind === 'ball' ? 9 : 18);
        this.earn(Math.round(x), Math.round(y - tall / 2), coins, beast.kind === 'ball');
        this.hear('melt', { volume: 0.22, every: 50, detune: Math.random() * 500 - 250 });
        this.hear('coin', { volume: 0.2, every: 80, detune: Math.random() * 200 });
        if (beast.kind === 'boss') {
          this.cameras.main.shake(400, 0.01);
          for (let i = 0; i < 3; i += 1) effects.burst(x + (i - 1) * 24, y - 26 - (i % 2) * 14, 40, ['gold', 'red', 'purple']);
          this.hear('boom', { volume: 0.7, detune: -500 });
        }
        this.drop(beast);
        break;
      }
      case 'enter': {
        this.drop(event.beast);
        if (!this.playing) break;
        this.hurt = 0.35;
        this.lostTo[event.beast.kind] = (this.lostTo[event.beast.kind] ?? 0) + event.fu;
        this.cameras.main.shake(220, 0.008);
        effects.flash(this.gate.x, this.gate.y - 16, 0xff4030, 110, 0.5, 1.6);
        for (let i = 0; i < 12; i += 1) effects.bit({ x: this.gate.x + Math.random() * 20 - 10, y: this.gate.y - 30, vx: Math.random() * 70 - 35, vy: -30 - Math.random() * 40, pull: 120, life: 0.9, size: 2, colors: [i % 3 ? 0xe5383b : 0xffd34a] });
        this.hear('lose', { volume: 0.6, every: 120 });
        this.menu.lose();
        break;
      }
      case 'clear': {
        this.earn(this.gate.x, this.gate.y - 40, event.coins);
        this.hear('coin', { volume: 0.4, detune: 300 });
        break;
      }
      case 'won': case 'lost': {
        this.chosen = null;
        this.speed = 1;
        this.music.stop(1.2);
        if (event.type === 'won') this.hear('bell', { volume: 0.7 });
        else this.hear('roar', { volume: 0.5, detune: 200 });
      }
    }
  }

  // 新的一波来了，说清楚来的是什么；头一回见到的，教一句怎么对付
  announce(wave) {
    if (!this.playing) return;
    this.hear('roar', { volume: 0.25, detune: 700 });
    const { groups } = waves[wave - 1];
    const lessons = {
      swift: '飞毛腿跑得快，灯笼能把它照慢', ball: '雪团子扎堆来，铜锣一震一大片',
      shell: '铁壳皮厚，爆竹打不动，要用烟花炸', boss: `大年来了！放进村要丢 ${kinds.boss.fu} 个福`
    };
    const fresh = groups.map(([kind]) => kind).find(kind => lessons[kind] && !this.told.has(kind));
    if (fresh) {
      this.told.add(fresh);
      this.say(lessons[fresh], 4.5);
    } else if (wave > 1) this.say(`第 ${wave} 波：${groups.map(([kind, count]) => `${kinds[kind].name} ${count} 只`).join('，')}`, 3);
  }

  // 开头几波顺便教几件事
  teach() {
    const { siege } = this;
    if (siege.over) return;
    if (siege.time > 11 && siege.spots.filter(spot => spot.kind).length <= start.gifts.length) this.hint('hurry', '年兽来了！点一座石台，摆爆竹', '年兽来了！按方向键选石台，再按 1');
    if (siege.wave >= 2 && siege.beasts.length >= 5) this.hint('bell', '年兽太多就敲右下角的钟，全场停两秒', '年兽太多就按空格敲钟，全场停两秒');
    if (siege.wave >= 3 && siege.spots.some(spot => spot.kind && siege.price(spot) <= siege.coins)) this.hint('upgrade', '点摆好的塔可以升级', '选中摆好的塔，按 U 升级');
  }

  // 每种提示只说一次。手指和键盘说法不一样
  hint(name, touch, keys = touch) {
    if (!this.playing || this.told.has(name)) return;
    this.told.add(name);
    this.say(document.documentElement.dataset.input === 'touch' ? touch : keys, 5);
  }

  hear(name, { volume = 0.5, detune = 0, every = 0, as = name } = {}) {
    if (!this.playing || performance.now() < (this.heard[as] ?? 0)) return;
    this.heard[as] = performance.now() + every;
    this.sound.play(name, { volume, detune });
  }

  // ---------- 分出胜负 ----------

  finale(still) {
    const { siege, effects } = this;
    const before = this.ending;
    this.ending += still;
    const passed = time => before < time && this.ending >= time;
    if (siege.over === 'lost') {
      if (passed(1.5)) this.finish('lost');
      return;
    }
    for (const time of [0.9, 1.8]) if (passed(time)) this.hear('bell', { volume: 0.6, as: `bell${time}` });
    if (passed(0.1)) this.say('零点到，过年啦！', 3);
    if (passed(1.3)) {
      effects.spell(fuGlyph, view.width / 2, view.height * 0.36, 5, 2.1);
      this.hear('boom', { volume: 0.6, detune: -300 });
    }
    if (passed(3.6)) this.finish('won');
    // 满天烟花，面板打开以后也接着放，只是稀一些。隔一阵子来一排，一齐升上去
    if ([0.05, 2.3, 3.1].some(passed) || this.shown && passed(Math.floor(this.ending / 3.5) * 3.5)) {
      for (let i = 0; i < 6; i += 1) this.firework((i + 0.5) / 6, 0.14 + (i % 2) * 0.2);
    }
    this.nextBurst -= still;
    if (this.nextBurst > 0) return;
    this.nextBurst = this.shown ? 0.18 + Math.random() * 0.2 : 0.09 + Math.random() * 0.09;
    this.firework(0.05 + Math.random() * 0.9, 0.08 + Math.random() * 0.56);
  }

  // 放一颗。across、down 是在画面上的哪里炸开，0 到 1
  firework(across, down) {
    const names = Object.keys(flames);
    const pick = () => names[Math.floor(Math.random() * names.length)];
    const y = view.height * down;
    this.effects.soar(view.width * across, Math.min(view.height, y + view.height * 0.5), y, 30 + Math.random() * 34, Math.random() < 0.22 ? null : [pick(), 'gold', pick()]);
    this.hear('launch', { volume: this.shown ? 0.05 : 0.12, every: 160, detune: Math.random() * 600 });
    this.time.delayedCall(620, () => this.hear('boom', { volume: this.shown ? 0.12 : 0.28, every: 90, detune: Math.random() * 1000 - 300 }));
  }

  finish(result) {
    this.shown = true;
    const { siege } = this;
    if (result === 'won') {
      const best = saved.get('best') ?? 0; // 以前最多留住几个
      if (siege.fu > best) saved.set('best', siege.fu);
      const praise = siege.fu === 10 ? '十全十美！' : siege.fu >= 7 ? '红红火火！' : siege.fu >= 4 ? '平平安安！' : '有惊无险！';
      this.shell.over('won', {
        praise, left: siege.fu,
        best: phrase(siege.fu === 10 ? (best === 10 ? '又是一个都没丢！' : '一个都没丢，年兽明年怕是不敢来了。')
          : !best ? '下次试试一个都不丢。' : siege.fu > best ? `比以前最好的 ${best} 个还多！` : `最好的一次留住了 ${best} 个。`)
      });
      return;
    }
    const worst = Object.entries(this.lostTo).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'nian';
    this.shell.over('lost', {
      reached: siege.wave,
      advice: phrase({
        nian: '爆竹便宜，先在拐弯的地方多摆几座。', swift: '放跑的多半是飞毛腿。先用灯笼照慢，再让爆竹打。',
        ball: '放跑的多半是雪团子。铜锣和烟花对付一大群最管用。', shell: '放跑的多半是铁壳。爆竹打不动它，用烟花炸，旁边点上灯笼。',
        boss: '大年怕光又怕炸，灯笼和烟花要挨着摆，钟留给它。'
      }[worst])
    });
  }

  // 现在几点。一波十分钟，守完十二波正好零点
  get hour() {
    const { siege } = this;
    if (siege.over === 'won') return '00:00';
    const through = siege.wave < waves.length ? 1 - siege.countdown / siege.span : 0.95;
    const minutes = 22 * 60 + (siege.wave ? (siege.wave - 1) * 10 + Math.floor(through * 10) : 0);
    return `${Math.floor(minutes / 60)}:${String(Math.min(1439, minutes) % 60).padStart(2, '0')}`;
  }

  get state() {
    if (!this.land || !this.playing) return {};
    const { siege } = this;
    const page = ({ x, y }) => [x, y].map(n => Math.round(n * view.zoom));
    const near = n => Math.round(n * 100) / 100;
    return {
      done: Boolean(siege.over) && this.shown, won: siege.over === 'won',
      wave: siege.wave, waves: waves.length, fu: siege.fu, coins: siege.coins, killed: siege.killed, seconds: near(siege.time), hour: this.hour,
      bell: near(siege.bell), speed: this.speed, countdown: near(Math.max(0, siege.countdown)), callable: siege.callable,
      coming: waves[siege.wave]?.groups.map(([kind, count]) => ({ kind, count })) ?? [],
      chosen: this.chosen?.id ?? null, road: roadLength,
      spots: siege.spots.map(spot => ({ id: spot.id, at: page(view.place(spot.x, spot.y)), kind: spot.kind, level: spot.level })),
      beasts: siege.beasts.map(beast => ({ kind: beast.kind, hp: Math.round(beast.hp), full: beast.full, walked: near(beast.distance), at: page(view.place(beast.x, beast.y)) }))
    };
  }
}

// 开始画面后面演的一段：村口已经摆好了阵势，年兽正在下山。打得不算狠，好让画面里一直有年兽
function rehearse() {
  const show = new Siege(20);
  show.fu = Infinity;
  for (const [pad, kind, level] of [[3, 'cracker', 1], [4, 'lantern', 1], [2, 'rocket', 1], [5, 'rocket', 2], [8, 'cracker', 2], [6, 'gong', 2], [7, 'lantern', 3], [9, 'rocket', 3], [10, 'cracker', 3]]) {
    Object.assign(show.spots[pad], { kind, level, wait: 0 });
  }
  show.wave = 10;
  show.countdown = 0;
  for (let i = 0; i < 17 / tick; i += 1) show.step();
  show.take();
  return show;
}
