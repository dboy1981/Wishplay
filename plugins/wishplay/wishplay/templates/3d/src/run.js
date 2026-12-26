// 一局游戏：浮台怎么动、捡金币、掉下去、摸到旗子。只算数，不画画，也不依赖浏览器。
import { coins, flag, platforms, sizes, start } from './level.js';
import { Player } from './player.js';

export const rules = {
  shake: 0.5, // 会掉的浮台，踩上去多久以后往下掉
  gone: 3, // 掉多久以后回来
  tooLow: 7, // 比上一块站稳的浮台低这么多，就算掉下去了
  reach: 0.75, // 离金币多近能捡到
  goal: 0.9 // 离旗子多近算到了
};

const place = ([x, y, z]) => ({ x, y, z });
const round = value => Math.round(value * 100) / 100;

export class Run {
  constructor() {
    this.time = 0;
    this.wonAt = 0;
    this.falls = 0;
    this.solids = platforms.map(({ model, at, to, ...rest }) => ({
      ...rest, ...sizes[model], ...place(at), model, at: place(at), to: to && place(to), moved: place([0, 0, 0]), steppedAt: null
    }));
    this.coins = coins.map(at => ({ ...place(at), takenAt: null }));
    this.player = new Player(place(start));
    this.player.ground = this.safe = this.solids[0];
  }

  // 过一小段时间，返回发生了什么。want 是玩家想做的：x、y 是方向，jump 是按了跳
  step(seconds, want) {
    const { player } = this;
    this.time += seconds;
    const events = this.solids.map(solid => this.move(solid));
    if (this.wonAt) want = { x: 0, y: 0, jump: player.ground && this.time < this.wonAt + 1.2 }; // 到了就高兴地蹦几下
    events.push(player.step(seconds, want, this.solids));

    if (player.ground && !player.ground.falls && !player.ground.to) this.safe = player.ground;
    if (player.y < this.safe.y - rules.tooLow) {
      player.place(this.safe);
      this.falls += 1;
      events.push('fell');
    }
    for (const coin of this.coins) {
      if (coin.takenAt !== null || Math.hypot(coin.x - player.x, coin.y - player.y - 0.2, coin.z - player.z) > rules.reach) continue;
      coin.takenAt = this.time;
      events.push('coin');
    }
    const [x, y, z] = flag;
    if (!this.wonAt && Math.abs(y - player.y) < 1.5 && Math.hypot(x - player.x, z - player.z) < rules.goal) {
      this.wonAt = this.time;
      events.push('won');
    }
    return events.filter(Boolean);
  }

  // 会动的浮台来回走，会掉的浮台先抖再掉
  move(solid) {
    const { at, to } = solid;
    const next = { ...at };
    let event = '';
    let jumpsBack = false;
    if (to) {
      const part = (1 - Math.cos(this.time / solid.seconds * 2 * Math.PI)) / 2; // 0 在 at，1 在 to，两头慢中间快
      for (const axis of ['x', 'y', 'z']) next[axis] += (to[axis] - at[axis]) * part;
    }
    if (solid.falls) {
      if (solid.steppedAt === null && this.player.ground === solid) {
        solid.steppedAt = this.time;
        event = 'shake';
      }
      const falling = solid.steppedAt === null ? 0 : this.time - solid.steppedAt - rules.shake;
      if (falling > rules.gone) {
        solid.steppedAt = null;
        jumpsBack = true;
      } else if (falling > 0) next.y -= 6 * falling ** 2;
    }
    for (const axis of ['x', 'y', 'z']) solid.moved[axis] = jumpsBack ? 0 : next[axis] - solid[axis];
    Object.assign(solid, next);
    return event;
  }

  get collected() {
    return this.coins.filter(coin => coin.takenAt !== null).length;
  }

  get state() {
    const { player: { x, y, z, ground } } = this;
    return {
      done: Boolean(this.wonAt), won: Boolean(this.wonAt),
      collected: this.collected, total: this.coins.length, falls: this.falls,
      seconds: round(this.wonAt || this.time),
      player: { x: round(x), y: round(y), z: round(z), on: ground ? this.solids.indexOf(ground) : null },
      platforms: this.solids.map(({ x, y, z }) => [x, y, z].map(round))
    };
  }
}
