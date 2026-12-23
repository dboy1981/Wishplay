// 把地图里的字符拼成三层图块。改地图不用动这个文件。
import { floor, ground, rows, things } from './map.js';

// 树林的边上露出半棵树，看上、右、下、左四面哪边挨着树林
function forestEdge([up, right, down, left]) {
  if (down) return right ? 6 : left ? 8 : 7;
  if (up) return right ? 30 : left ? 32 : 31;
  return right ? 18 : left ? 20 : -1;
}

// 栅栏往哪几面接，就用哪一块。顺序是上、右、下、左，1 是有
const fences = { '0100': 80, '0001': 82, '0101': 81, '1000': 71, '0010': 47, '0110': 44, '0011': 46, '1100': 68, '1001': 70, '0111': 45 };

export function buildMap() {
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
  return map;
}
