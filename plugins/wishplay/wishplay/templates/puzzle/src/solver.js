// 求解：从现在的样子出发，最少几步能让花全开。游戏里的提示、关卡自检都用它。
// 一圈一圈往外试（广度优先），第一次试成的就是最少的步数。

const dx = [0, 1, 0, -1];
const dy = [-1, 0, 1, 0];
const bends = [[1, 0, 3, 2], [3, 2, 1, 0]]; // 第 0 个是 /，第 1 个是 \

// 记住试过的样子。样子写成一个整数，比用文字当键快得多
class Seen {
  constructor(size = 1 << 12) {
    this.keys = new Float64Array(size).fill(-1);
    this.count = 0;
  }

  add(key) {
    if (this.count * 2 > this.keys.length) {
      const old = this.keys;
      this.keys = new Float64Array(old.length * 4).fill(-1);
      this.count = 0;
      for (const each of old) if (each >= 0) this.add(each);
    }
    const mask = this.keys.length - 1;
    let i = (Math.imul(key % 4294967296, 0x9e3779b1) ^ Math.imul(key / 4294967296, 0x85ebca6b)) >>> 7 & mask;
    while (this.keys[i] >= 0) {
      if (this.keys[i] === key) return false;
      i = i + 1 & mask;
    }
    this.keys[i] = key;
    this.count += 1;
    return true;
  }
}

// garden 是 garden.js 里的 Garden。返回 { path, states }：path 是每一步的方向，解不开是 null；试过 most 个样子还没解开也停下
export function solve(garden, most = 2_000_000) {
  const { width, height, ground } = garden;
  const cells = width * height;
  const flower = new Int8Array(cells).fill(-1);
  garden.flowers.forEach(({ x, y }, i) => { flower[y * width + x] = i; });
  const free = Array.from(ground, (kind, i) => kind === '.' && flower[i] < 0);
  const all = (1 << garden.flowers.length) - 1;
  const move = dx.map((x, i) => x + dy[i] * width);

  // 一样的镜子换个次序还是同一个样子，所以把一样的排在一起，写成整数前先排好
  const kinds = ['mirror/', 'mirror\\', 'crystal/', 'crystal\\', 'pivot/', 'pivot\\'];
  const kindOf = ({ kind, slash }) => kinds.indexOf(kind + slash);
  const movable = garden.mirrors.filter(({ kind }) => kind !== 'pivot').sort((a, b) => kindOf(a) - kindOf(b));
  const pivots = garden.mirrors.filter(({ kind }) => kind === 'pivot');
  const type = movable.map(kindOf);
  const pivotAt = new Int8Array(cells).fill(-1);
  pivots.forEach(({ x, y }, i) => { pivotAt[y * width + x] = i; });
  const mirrorAt = new Int8Array(cells);

  // 这样摆，花是不是全开了
  const beenAt = new Uint32Array(cells * 4);
  let round = 0;
  function wins(places, turned) {
    round += 1;
    mirrorAt.fill(-1);
    for (let i = 0; i < places.length; i += 1) mirrorAt[places[i]] = i;
    let lit = 0;
    const waiting = garden.moons.map(({ x, y, to }) => [y * width + x, to]);
    for (const [from, to] of waiting) {
      let at = from + move[to];
      while (ground[at] !== '#') {
        if (flower[at] >= 0) lit |= 1 << flower[at];
        const mirror = mirrorAt[at];
        const pivot = pivotAt[at];
        if (mirror >= 0 || pivot >= 0) {
          const slash = pivot >= 0 ? turned >> pivot & 1 : type[mirror] & 1;
          const ways = mirror >= 0 && type[mirror] >= 2 ? [bends[slash][to], to] : [bends[slash][to]];
          for (const way of ways) {
            const key = at * 4 + way;
            if (beenAt[key] === round) continue;
            beenAt[key] = round;
            waiting.push([at, way]);
          }
          break;
        }
        at += move[to];
      }
    }
    return lit === all;
  }

  const code = (rabbit, places, turned) => {
    let key = turned;
    for (const place of places) key = key * cells + place;
    return key * cells + rabbit;
  };
  // 推动第 i 面以后，和旁边一样的镜子重新排好次序
  function slide(places, i, to) {
    const next = places.slice();
    next[i] = to;
    while (i > 0 && type[i - 1] === type[i] && next[i - 1] > next[i]) [next[i - 1], next[i], i] = [next[i], next[i - 1], i - 1];
    while (i < next.length - 1 && type[i + 1] === type[i] && next[i + 1] < next[i]) [next[i + 1], next[i], i] = [next[i], next[i + 1], i + 1];
    return next;
  }

  let first = movable.map(({ x, y }) => y * width + x);
  for (let i = 1; i < first.length; i += 1) first = slide(first, i, first[i]);
  const start = { rabbit: garden.rabbit.y * width + garden.rabbit.x, places: first, turned: pivots.reduce((sum, { slash }, i) => sum | (slash === '\\') << i, 0), from: null, way: -1 };
  const pathTo = state => state.from ? [...pathTo(state.from), state.way] : [];
  if (wins(start.places, start.turned)) return { path: [], states: 1 };

  const seen = new Seen();
  seen.add(code(start.rabbit, start.places, start.turned));
  const known = new Map(); // 镜子这样摆开不开花，算过的记下来
  let ring = [start];
  while (ring.length && seen.count < most) {
    const next = [];
    for (const state of ring) {
      for (let way = 0; way < 4; way += 1) {
        const at = state.rabbit + move[way];
        let { rabbit, places, turned } = state;
        const pivot = pivotAt[at];
        const pushed = pivot < 0 ? places.indexOf(at) : -1;
        if (pivot >= 0) turned ^= 1 << pivot;
        else {
          if (!free[at]) continue;
          if (pushed >= 0) {
            const far = at + move[way];
            if (!free[far] || pivotAt[far] >= 0 || places.includes(far)) continue;
            places = slide(places, pushed, far);
          }
          rabbit = at;
        }
        const key = code(rabbit, places, turned);
        if (!seen.add(key)) continue;
        const found = { rabbit, places, turned, from: state, way };
        if (pivot >= 0 || pushed >= 0) {
          const layout = Math.floor(key / cells);
          if (!known.has(layout)) known.set(layout, wins(places, turned));
          if (known.get(layout)) return { path: pathTo(found), states: seen.count };
        }
        next.push(found);
      }
    }
    ring = next;
  }
  return { path: null, states: seen.count };
}
