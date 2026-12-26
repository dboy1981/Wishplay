// 规则：年兽怎么走、塔怎么打、什么时候算赢。
// 这里不碰画面和声音，所以在 Node.js 里也能跑完一整局，tests/simulate.mjs 就是这样调难度的。
import { beasts as kinds, bell, calm, clearBonus, crumbs, early, flight, litBonus, refund, start, thicker, tougher, towers, waves } from './balance.js';
import { along, pads, roadLength, woods } from './map.js';

export const tick = 1 / 60; // 每次往前算这么久，画面快慢不影响结果

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// 同一个 seed 每次掷出来的都一样
function dice(seed) {
  let n = seed >>> 0;
  return () => {
    n = n + 0x6d2b79f5 >>> 0;
    let t = Math.imul(n ^ n >>> 15, n | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export class Siege {
  constructor(seed = Date.now()) {
    this.random = dice(seed);
    this.time = 0;
    this.fu = start.fu;
    this.coins = start.coins;
    this.wave = 0; // 已经来了几波
    this.countdown = this.span = start.first; // 离下一波还有几秒，一共要等几秒
    this.queue = []; // 这一波里还没下山的
    this.beasts = [];
    this.shots = []; // 飞在半路的爆竹和烟花
    this.bell = 0; // 还要几秒才能再敲钟
    this.left = []; // 每一波还剩几只没解决
    this.over = null; // 'won' 或 'lost'
    this.killed = 0;
    this.count = 0;
    this.events = []; // 发生了什么，画面拿去演
    this.spots = pads.map(([x, y], id) => ({ id, x, y, kind: null, level: 0, wait: 0, spent: 0 }));
    for (const { pad, kind } of start.gifts) this.place(this.spots[pad], kind, 0);
  }

  // 拿走攒下来的事件
  take() {
    const { events } = this;
    this.events = [];
    return events;
  }

  tell(type, more) { this.events.push({ type, ...more }); }

  // ---------- 玩家能做的事，做成了返回 true ----------

  // 摆一座，或者升一级，要花多少钱。满级了返回 null
  price(spot, kind = spot.kind) {
    return towers[kind].levels[spot.kind ? spot.level : 0]?.cost ?? null;
  }

  worth(spot) { return Math.round(spot.spent * refund); }

  build(spot, kind) {
    const cost = this.price(spot, kind);
    if (this.over || spot.kind || this.coins < cost) return false;
    this.place(spot, kind, cost);
    this.tell('build', { spot });
    return true;
  }

  place(spot, kind, cost) {
    this.coins -= cost;
    Object.assign(spot, { kind, level: 1, wait: 0.3, spent: towers[kind].levels[0].cost });
  }

  upgrade(spot) {
    if (this.over || !spot.kind) return false;
    const cost = this.price(spot);
    if (cost === null || this.coins < cost) return false;
    this.coins -= cost;
    spot.spent += cost;
    spot.level += 1;
    this.tell('upgrade', { spot });
    return true;
  }

  sell(spot) {
    if (this.over || !spot.kind) return false;
    const coins = this.worth(spot);
    this.coins += coins;
    this.tell('sell', { spot, kind: spot.kind, coins });
    Object.assign(spot, { kind: null, level: 0, spent: 0 });
    return true;
  }

  // 敲钟，所有年兽吓得不敢动
  ring() {
    if (this.over || this.bell > 0) return false;
    this.bell = bell.wait;
    for (const beast of this.beasts) this.freeze(beast, bell.stun);
    this.tell('bell', { count: this.beasts.length });
    return true;
  }

  // 能不能提前叫下一波：这一波得先全部下山
  get callable() { return !this.over && this.wave < waves.length && !this.queue.length; }
  get reward() { return this.callable ? Math.ceil(this.countdown * early) : 0; }

  call() {
    if (!this.callable) return false;
    const coins = this.wave ? this.reward : 0; // 第一波本来就快来了，不给奖励
    this.coins += coins;
    this.nextWave(coins);
    return true;
  }

  // ---------- 往前走一步 ----------

  step(dt = tick) {
    if (this.over) return;
    this.time += dt;
    this.bell = Math.max(0, this.bell - dt);
    if (this.wave < waves.length) {
      this.countdown -= dt;
      if (this.countdown <= 0) this.nextWave(0);
    }
    while (this.queue[0]?.at <= this.time) this.arrive(this.queue.shift());
    this.shine();
    this.walk(dt);
    for (const spot of this.spots) this.work(spot, dt);
    this.land(dt);
    this.bury();
    if (this.fu <= 0) this.end('lost');
    else if (this.wave === waves.length && !this.queue.length && !this.beasts.length) this.end('won');
  }

  end(result) {
    this.over = result;
    this.tell(result);
  }

  nextWave(coins) {
    const { groups, rest } = waves[this.wave];
    this.wave += 1;
    for (const [kind, count, every, late] of groups) {
      for (let i = 0; i < count; i += 1) this.queue.push({ kind, wave: this.wave, at: this.time + late + i * every });
    }
    this.queue.sort((a, b) => a.at - b.at);
    this.left[this.wave] = this.queue.length;
    this.countdown = this.span = this.queue.at(-1).at - this.time + rest;
    this.tell('wave', { wave: this.wave, coins });
  }

  arrive({ kind, wave }, distance = 0) {
    const { hp, speed, armor } = kinds[kind];
    const full = Math.round(hp * (kind === 'boss' ? 1 : tougher(wave)));
    const beast = {
      id: this.count += 1, kind, wave, hp: full, full, distance, x: 0, y: 0,
      aside: kind === 'boss' ? 0 : (this.random() - 0.5) * 0.8,
      speed: speed * (0.95 + this.random() * 0.1),
      armor: armor + (kind === 'shell' ? thicker(wave) : 0),
      slow: 0, burn: 0, stun: 0, steadyUntil: 0, coming: 0, whole: true
    };
    Object.assign(beast, along(distance, beast.aside));
    this.beasts.push(beast);
    this.tell('arrive', { beast });
    return beast;
  }

  // 灯笼照到谁。几座灯笼一起照，只算最厉害的那一座
  shine() {
    const lanterns = this.spots.filter(spot => spot.kind === 'lantern').map(spot => ({ spot, ...towers.lantern.levels[spot.level - 1] }));
    for (const beast of this.beasts) {
      beast.slow = beast.burn = 0;
      for (const { spot, range, slow, burn } of lanterns) {
        if (beast.distance < woods || gap(spot, beast) > range) continue;
        beast.slow = Math.max(beast.slow, slow);
        beast.burn = Math.max(beast.burn, burn);
      }
    }
  }

  walk(dt) {
    for (const beast of this.beasts) {
      beast.hp -= beast.burn * dt; // 光烧的，皮再厚也没用
      if (beast.stun > 0) beast.stun -= dt;
      else beast.distance += beast.speed * (1 - beast.slow) * dt;
      Object.assign(beast, along(beast.distance, beast.aside));
    }
  }

  // 一座塔干活
  work(spot, dt) {
    if (!spot.kind || spot.kind === 'lantern') return;
    spot.wait -= dt;
    if (spot.wait > 0) return;
    const power = towers[spot.kind].levels[spot.level - 1];
    const near = this.beasts.filter(beast => beast.hp > 0 && beast.distance >= woods && gap(spot, beast) <= power.range);
    if (!near.length) return;
    if (spot.kind === 'gong') {
      this.tell('gong', { spot, range: power.range });
      for (const beast of near) {
        this.hurt(beast, power.damage, 'gong');
        if (this.time < beast.steadyUntil) continue;
        this.freeze(beast, power.stun);
        beast.steadyUntil = this.time + power.stun + calm;
      }
    } else if (spot.kind === 'cracker') {
      const targets = near.filter(beast => beast.hp > beast.coming).sort((a, b) => b.distance - a.distance).slice(0, power.targets);
      if (!targets.length) return;
      for (const beast of targets) {
        const damage = this.damage(beast, power.damage);
        beast.coming += damage;
        this.shots.push({ kind: 'cracker', spot, beast, damage, x: beast.x, y: beast.y, left: flight.cracker, time: flight.cracker });
      }
      this.tell('shoot', { spot, targets });
    } else {
      // 往年兽最多的地方打，一样多就打走得最远的
      const crowd = beast => near.filter(other => gap(beast, other) < power.splash).length + beast.distance / 1000 + (beast.kind === 'boss' ? 2 : 0);
      const { x, y } = near.reduce((best, beast) => crowd(beast) > crowd(best) ? beast : best);
      this.shots.push({ kind: 'rocket', spot, level: spot.level, x, y, ...power, left: flight.rocket, time: flight.rocket });
      this.tell('launch', { spot, x, y });
    }
    spot.wait = power.wait;
  }

  // 打在这只身上实际掉多少血
  damage(beast, amount) {
    return Math.max(1, amount * (beast.burn ? litBonus : 1) - beast.armor);
  }

  land(dt) {
    for (const shot of this.shots) {
      shot.left -= dt;
      if (shot.left > 0) continue;
      if (shot.kind === 'cracker') {
        shot.beast.coming -= shot.damage;
        if (shot.beast.hp > 0) this.hurt(shot.beast, shot.damage, 'cracker', true);
      } else {
        this.tell('boom', { x: shot.x, y: shot.y, range: shot.splash, level: shot.level });
        for (const beast of this.beasts) {
          const far = gap(shot, beast) / shot.splash;
          if (far <= 1) this.hurt(beast, this.damage(beast, shot.damage * (1 - 0.4 * far)), 'rocket', true); // 边上的伤得轻
        }
      }
    }
    this.shots = this.shots.filter(shot => shot.left > 0);
  }

  hurt(beast, amount, by, exact = false) {
    beast.hp -= exact ? amount : Math.max(1, amount - beast.armor);
    this.tell('hit', { beast, by });
  }

  freeze(beast, seconds) {
    beast.stun = Math.max(beast.stun, seconds * kinds[beast.kind].steady);
  }

  // 清走打倒的和进村的
  bury() {
    for (const beast of this.beasts) {
      const { coins, fu } = kinds[beast.kind];
      if (beast.hp <= 0) {
        this.coins += coins;
        this.killed += 1;
        this.tell('die', { beast, coins });
      } else if (beast.distance >= roadLength) {
        beast.home = true;
        this.fu = Math.max(0, this.fu - fu);
        this.tell('enter', { beast, fu });
      } else {
        if (beast.kind === 'boss' && beast.whole && beast.hp < beast.full * crumbs.at) this.crumble(beast);
        continue;
      }
      beast.gone = true;
      this.left[beast.wave] -= 1;
      if (this.left[beast.wave] === 0 && this.fu > 0) {
        const bonus = clearBonus(beast.wave);
        this.coins += bonus;
        this.tell('clear', { wave: beast.wave, coins: bonus });
      }
    }
    this.beasts = this.beasts.filter(beast => !beast.gone);
  }

  // 大年掉到一半血，抖落一身雪团子
  crumble(boss) {
    boss.whole = false;
    for (let i = 0; i < crumbs.count; i += 1) this.arrive({ kind: 'ball', wave: boss.wave }, Math.max(0, boss.distance - 1.2 + i * 0.3));
    this.left[boss.wave] += crumbs.count;
    this.tell('crumble', { beast: boss });
  }
}
