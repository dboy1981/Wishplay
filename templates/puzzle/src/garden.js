// 一座园子里的规则：兔子怎么走、镜子怎么推、月光怎么拐弯。
// 只算数，不画画，也不依赖浏览器，可以直接在 Node.js 里导入。
//
// 关卡是一行一行的字符，一个字符是一格，最外面一圈是围墙：
//   #  石头，什么都过不去        .  草地
//   ~  水，光照得过去，走不过去    *  昙花，光照到就开，不能踩
//   @  兔子
//   /  \   铜镜，推着走
//   z  n   转镜，推不动，碰一下转一面。z 的斜线像 /，n 的斜线像 \
//   Z  N   水晶，推着走，一半的光拐弯，一半的光穿过去
//   v  ^  <  >   月亮，写在围墙上，月光往箭头的方向照

// 方向：0 上、1 右、2 下、3 左
export const dx = [0, 1, 0, -1];
export const dy = [-1, 0, 1, 0];

const bends = { '/': [1, 0, 3, 2], '\\': [3, 2, 1, 0] }; // 光从哪个方向来，拐到哪个方向去
const glasses = {
  '/': { kind: 'mirror', slash: '/' }, '\\': { kind: 'mirror', slash: '\\' },
  z: { kind: 'pivot', slash: '/' }, n: { kind: 'pivot', slash: '\\' },
  Z: { kind: 'crystal', slash: '/' }, N: { kind: 'crystal', slash: '\\' }
};
const moons = { '^': 0, '>': 1, v: 2, '<': 3 };

// 读一关。写错了就说出是第几行第几格
export function readMap(rows) {
  const width = rows[0].length;
  const map = { width, height: rows.length, ground: [], moons: [], flowers: [], mirrors: [], rabbit: null };
  rows.forEach((row, y) => {
    if (row.length !== width) throw Error(`第 ${y + 1} 行有 ${row.length} 格，第 1 行有 ${width} 格，要一样长`);
    [...row].forEach((char, x) => {
      const where = `第 ${y + 1} 行第 ${x + 1} 格的 ${char}`;
      const edge = !x || !y || x === width - 1 || y === rows.length - 1;
      if (edge !== (char === '#' || char in moons) && (edge || char in moons)) throw Error(edge ? `${where} 在最外面一圈，要写成 # 或者月亮` : `${where} 是月亮，要写在最外面一圈`);
      map.ground.push(char === '#' || char in moons ? '#' : char === '~' ? '~' : '.');
      if (char in moons) map.moons.push({ x, y, to: moons[char] });
      else if (char === '*') map.flowers.push({ x, y });
      else if (char === '@') map.rabbit = { x, y };
      else if (char in glasses) map.mirrors.push({ x, y, ...glasses[char] });
      else if (!'#.~'.includes(char)) throw Error(`${where} 没有写是什么`);
    });
  });
  if (!map.rabbit) throw Error('没有兔子 @');
  if (!map.moons.length) throw Error('没有月亮，在围墙上写 v ^ < > 里的一个');
  if (!map.flowers.length) throw Error('没有昙花 *');
  return map;
}

export class Garden {
  constructor(rows) {
    Object.assign(this, readMap(rows));
    this.past = []; // 走过的每一步之前是什么样，撤销用
    this.look();
  }

  at(x, y) {
    return this.ground[y * this.width + x] ?? '#';
  }

  mirrorAt(x, y) {
    return this.mirrors.find(mirror => mirror.x === x && mirror.y === y);
  }

  // 兔子或镜子能不能待在这里
  isFree(x, y) {
    return this.at(x, y) === '.' && !this.flowers.some(flower => flower.x === x && flower.y === y);
  }

  // 往 to 走一步。返回发生了什么：'walk'、'push'、'turn'，走不动是空的
  step(to) {
    const [x, y] = [this.rabbit.x + dx[to], this.rabbit.y + dy[to]];
    const mirror = this.mirrorAt(x, y);
    let event = 'walk';
    let next = { ...this, rabbit: { x, y } };
    if (mirror?.kind === 'pivot') {
      event = 'turn';
      next = { mirrors: this.mirrors.map(other => other === mirror ? { ...mirror, slash: mirror.slash === '/' ? '\\' : '/' } : other), rabbit: this.rabbit };
    } else if (mirror) {
      const [farX, farY] = [x + dx[to], y + dy[to]];
      if (!this.isFree(farX, farY) || this.mirrorAt(farX, farY)) return '';
      event = 'push';
      next.mirrors = this.mirrors.map(other => other === mirror ? { ...mirror, x: farX, y: farY } : other);
    } else if (!this.isFree(x, y)) return '';
    this.past.push({ rabbit: this.rabbit, mirrors: this.mirrors });
    this.rabbit = next.rabbit;
    this.mirrors = next.mirrors;
    if (event !== 'walk') this.look();
    return event;
  }

  undo() {
    const before = this.past.pop();
    if (!before) return false;
    Object.assign(this, before);
    this.look();
    return true;
  }

  get steps() {
    return this.past.length;
  }

  get won() {
    return this.lit.size === this.flowers.length;
  }

  // 现在的样子，写成和关卡一样的字符。智能体不用看图也知道摆成了什么样
  get rows() {
    const char = (x, y) => {
      const mirror = this.mirrorAt(x, y);
      if (mirror) return Object.keys(glasses).find(name => glasses[name].kind === mirror.kind && glasses[name].slash === mirror.slash);
      if (this.rabbit.x === x && this.rabbit.y === y) return '@';
      const moon = this.moons.find(moon => moon.x === x && moon.y === y);
      if (moon) return '^>v<'[moon.to];
      return this.flowers.some(flower => flower.x === x && flower.y === y) ? '*' : this.at(x, y);
    };
    return Array.from({ length: this.height }, (_, y) => Array.from({ length: this.width }, (_, x) => char(x, y)).join(''));
  }

  // 月光照到哪里。beams 是一段一段的直线，after 是从月亮到这一段开头有多远；lit 记着照到的花，和离月亮多远
  look() {
    this.beams = [];
    const seen = new Set();
    const waiting = this.moons.map(({ x, y, to }) => ({ x, y, to, after: 0 }));
    this.lit = new Map();
    for (const { x, y, to, after } of waiting) {
      const beam = { x, y, to, after, length: 0 };
      this.beams.push(beam);
      while (true) {
        const [nowX, nowY] = [x + dx[to] * (beam.length + 1), y + dy[to] * (beam.length + 1)];
        if (this.at(nowX, nowY) === '#') {
          beam.length += 0.5; // 照到石头的边上
          break;
        }
        beam.length += 1;
        const flower = this.flowers.findIndex(flower => flower.x === nowX && flower.y === nowY);
        if (flower >= 0 && !this.lit.has(flower)) this.lit.set(flower, after + beam.length);
        const mirror = this.mirrorAt(nowX, nowY);
        if (!mirror) continue;
        const ways = mirror.kind === 'crystal' ? [bends[mirror.slash][to], to] : [bends[mirror.slash][to]];
        for (const way of ways) {
          const key = `${nowX},${nowY},${way}`;
          if (seen.has(key)) continue; // 光绕回来了
          seen.add(key);
          waiting.push({ x: nowX, y: nowY, to: way, after: after + beam.length });
        }
        break;
      }
    }
  }
}
