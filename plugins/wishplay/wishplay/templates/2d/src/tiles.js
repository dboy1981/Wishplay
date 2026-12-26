// 把地图里的字符拼成三层图块，地图写错了就报错。
// 只换地图不用动这个文件；多加一种东西，例如钥匙，要在这里记下它的位置。
import { floor, ground, rows as village, things } from './map.js';

// 树林的边上露出半棵树，看上、右、下、左四面哪边挨着树林
function forestEdge([up, right, down, left]) {
  if (down) return right ? 6 : left ? 8 : 7;
  if (up) return right ? 30 : left ? 32 : 31;
  return right ? 18 : left ? 20 : -1;
}

// 栅栏往哪几面接，就用哪一块。顺序是上、右、下、左，1 是有
const fences = { '0100': 80, '0001': 82, '0101': 81, '1000': 71, '0010': 47, '0110': 44, '0011': 46, '1100': 68, '1001': 70, '0111': 45 };

const known = new Set([...'#=.@hLx', ...Object.keys({ ...ground, ...floor, ...things })]);
const cell = pixels => Math.floor(pixels / 16);
const where = (x, y) => `地图第 ${y + 1} 行第 ${x + 1} 格`; // 从 1 数起

// 拼之前看：每一行一样长，每个字符都认识，房子和树没有伸到外面
function checkRows(rows) {
  rows.forEach((row, y) => {
    if (row.length !== rows[0].length) throw Error(`地图第 ${y + 1} 行有 ${row.length} 格，第 1 行有 ${rows[0].length} 格，要一样长`);
    [...row].forEach((char, x) => {
      if (!known.has(char)) throw Error(`${where(x, y)}的 ${char} 没有写是什么`);
      const tiles = things[char] ?? [[char]];
      const [wide, tall] = [tiles[0].length, tiles.length];
      if (x + wide > row.length || y + 1 < tall) throw Error(`${where(x, y)}的 ${char} 伸到了地图外面，它宽 ${wide} 格、高 ${tall} 格`);
    });
  });
  for (const char of '@hL') if (!rows.some(row => row.includes(char))) throw Error(`地图里没有 ${char}`);
}

// 拼好以后看：走不到地图外面去，每盏灯都走得到
function checkWays({ solid, start, lamps }) {
  solid.forEach((row, y) => row.forEach((blocked, x) => {
    if (!blocked && (!x || !y || x === row.length - 1 || y === solid.length - 1)) throw Error(`${where(x, y)}在最外面一圈，要写成走不过去的 #`);
  }));
  const reached = new Set();
  const next = [[cell(start.x), cell(start.y)]];
  for (const [x, y] of next) {
    if (solid[y][x] || reached.has(`${x},${y}`)) continue;
    reached.add(`${x},${y}`);
    next.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  for (const { x, y } of lamps) if (!reached.has(`${cell(x)},${cell(y)}`)) throw Error(`${where(cell(x), cell(y))}的灯走不到`);
}

export function buildMap(rows = village) {
  checkRows(rows);
  const at = (x, y) => rows[y]?.[x] ?? '#';
  const sides = (x, y, char) => [at(x, y - 1), at(x + 1, y), at(x, y + 1), at(x - 1, y)].map(other => other === char);
  const layer = () => rows.map(row => Array(row.length).fill(-1));
  const map = {
    width: rows[0].length, height: rows.length,
    ground: layer(), below: layer(), above: layer(), // 地面、人物下面、挡在人物前面
    solid: rows.map(row => Array(row.length).fill(false)), // 走不过去的格子
    lamps: [], shadows: []
  };
  const cells = rows.flatMap((row, y) => [...row].map((char, x) => ({ char, x, y })));

  for (const { char, x, y } of cells) {
    map.ground[y][x] = ground[char] ?? ((x * 7 + y * 13 + x * y) % 5 ? 0 : 1); // 1 是长着草叶的草地
    if (char === '#') {
      map.below[y][x] = 19;
      map.solid[y][x] = true;
      continue;
    }
    const edge = forestEdge(sides(x, y, '#'));
    map[edge < 9 ? 'above' : 'below'][y][x] = edge;
    if (char in floor) map.below[y][x] = floor[char];
    if (char === '=') {
      // 两边竖着的栅栏，柱子要靠外
      map.below[y][x] = fences[sides(x, y, '=').map(Number).join('')] ?? (rows[y].indexOf('=', x + 1) > 0 ? 56 : 58);
      map.solid[y][x] = true;
    }
    const place = { x: x * 16 + 8, y: y * 16 + 8 };
    if (char === '@') map.start = place;
    if (char === 'h') map.home = place;
    if (char === 'L') map.lamps.push(place);
    if (char === 'x') map.shadows.push(place);
  }

  // 房子和树会占到旁边的格子，等别的都放好了再放
  for (const { char, x, y } of cells) {
    things[char]?.forEach((tiles, i, { length }) => tiles.forEach((tile, dx) => {
      const top = y - length + 1 + i;
      const passable = length > 1 && i === 0;
      map[passable ? 'above' : 'below'][top][x + dx] = tile;
      if (!passable) map.solid[top][x + dx] = true;
    }));
  }
  checkWays(map);
  return map;
}
