// 地面：雪、路、脚印、石台、树和房子，画成一整张图。屏幕转过来或者变了大小，就重画一次。
import { cell, core, fromRoad, houses, pads, roadWidth } from './map.js';
import { view } from './view.js';

// 都是白天的颜色，夜色和灯光由画面里的灯来上
const snow = ['#a9bce8', '#c2d0f1', '#d6e1f8', '#e8effd', '#ffffff'].map(bytes);
const mud = ['#7d6a70', '#95807f', '#aa958e', '#bfada2', '#d8d3da'].map(bytes);
const bank = ['#93a7dc', '#6f84c0', '#5667a0'].map(bytes); // 路边雪堆的侧面
const print = bytes('#92a5d8');

function bytes(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, n >> 8 & 255, n & 255];
}

// 不变的随机数：同一个地方每次都一样
export function chance(x, y, salt = 0) {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(salt, 1274126177);
  n = Math.imul(n ^ n >>> 13, 1274126177);
  return ((n ^ n >>> 16) >>> 0) / 4294967296;
}

// 平滑的起伏，0 到 1
function wave(x, y, salt) {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j].map(t => t * t * (3 - 2 * t));
  const mix = (a, b, t) => a + (b - a) * t;
  return mix(mix(chance(i, j, salt), chance(i + 1, j, salt), u), mix(chance(i, j + 1, salt), chance(i + 1, j + 1, salt), u), v);
}

const pattern = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]; // 两种颜色之间用点阵过渡，这是像素画的老办法
const pick = (colors, value, x, y) => colors[Math.max(0, Math.min(colors.length - 1, Math.floor(value + pattern[(y & 3) * 4 + (x & 3)] / 16)))];

// 手摆的小景。[画什么, x, y]，站的地方是脚下正中
const scenery = [
  ['pine-mid', 0.6, 0.9], ['pine-small', 1.2, 2.1], ['pine', 11.4, 1.9], ['pine-small', 10.7, 2.9], ['rock', 0.5, 3.6],
  ['pine-small', 0.7, 5.6], ['snowman', 0.6, 12.4], ['wood', 9.9, 13.9], ['rock', 9.9, 10.6], ['pine-small', 11.9, 12.2], ['pine-small', 0.4, 10.6]
];

// 人走过的脚印，从哪里到哪里
const trails = [[[6.1, 12.6], [4.7, 12.3]], [[7.2, 12.4], [8.2, 12.1]], [[9.6, 13], [10.9, 10.1]], [[3.2, 14.4], [5.6, 14.6]], [[10.4, 14.4], [7.6, 14.8]], [[1.2, 12.9], [2.8, 12.4]], [[3.2, 8.6], [3.9, 8.5]]];

export function paintGround(textures, key) {
  const { width, height } = view;
  const texture = textures.createCanvas(key, width, height);
  const { context } = texture;
  const picture = context.createImageData(width, height);
  const road = new Uint8Array(width * height);
  const middle = new Float32Array(width * height); // 离路中间多远

  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = view.locate(x + 0.5, y + 0.5);
    const far = fromRoad(at.x, at.y);
    middle[y * width + x] = far;
    if (far + (wave(at.x * 2.3, at.y * 2.3, 1) - 0.5) * 0.34 < roadWidth / 2) road[y * width + x] = 1;
  }

  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    const at = view.locate(x + 0.5, y + 0.5);
    let color;
    if (road[i]) {
      const depth = [1, 2, 3].find(n => y >= n && !road[i - n * width]); // 上边是雪堆，看得见它的侧面
      if (depth) color = bank[depth - 1];
      else {
        const rut = Math.abs(middle[i] - 0.36) < 0.09 && chance(x >> 1, y >> 1, 4) > 0.12; // 车辙
        const slush = middle[i] < 0.17 ? 1.2 : 0; // 中间没人踩，还留着雪
        color = pick(mud, 1.3 + wave(at.x * 3, at.y * 3, 2) * 1.4 + slush - (rut ? 2.2 : 0), x, y);
      }
    } else {
      const edge = y > 0 && road[i - width] ? 1.4 : 0; // 下边的雪堆只看得见一道亮边
      const lump = chance(x, y, 3);
      color = pick(snow, 1 + wave(at.x * 0.45, at.y * 0.45, 5) * 1.7 + wave(at.x * 1.7, at.y * 1.7, 6) * 0.8 + edge, x, y);
      if (lump > 0.994) color = snow[4];
      else if (lump < 0.004) color = snow[0];
    }
    picture.data.set([...color, 255], i * 4);
  }
  context.putImageData(picture, 0, 0);

  const image = name => textures.get(name).getSourceImage();
  const shade = (x, y, wide, tall) => {
    context.fillStyle = 'rgba(38, 48, 110, .3)';
    context.beginPath();
    context.ellipse(x, y, wide, tall, 0, 0, Math.PI * 2);
    context.fill();
  };
  const stand = (name, x, y, frame = 0, frames = 1) => {
    const source = image(name);
    const wide = source.width / frames;
    shade(x + 2, y - 1, wide * 0.44, Math.max(2, wide * 0.15));
    context.drawImage(source, frame * wide, 0, wide, source.height, Math.round(x - wide / 2), Math.round(y - source.height + 1), wide, source.height);
  };

  // 脚印
  context.fillStyle = `rgb(${print})`;
  for (const [from, to] of trails) {
    const steps = Math.hypot(to[0] - from[0], to[1] - from[1]) * cell / 5;
    for (let i = 0; i < steps; i += 1) {
      const { x, y } = view.place(from[0] + (to[0] - from[0]) * i / steps, from[1] + (to[1] - from[1]) * i / steps);
      context.fillRect(Math.round(x), Math.round(y) + (i % 2 ? 2 : -1), 2, 2);
    }
  }

  // 石台
  for (const [x, y] of pads) {
    const at = view.place(x, y);
    context.drawImage(image('pad'), at.x - 16, at.y - 9);
  }

  // 树和房子，后面的先画
  const things = scenery.map(([name, x, y]) => ({ name, ...view.place(x, y) }));
  for (const [x, y, frame] of houses) things.push({ name: 'house', frame, frames: 2, ...view.place(x, y) });
  things.push(...forest());
  for (const { name, x, y, frame, frames } of things.sort((a, b) => a.y - b.y)) stand(name, x, y, frame, frames);

  texture.refresh();
}

// 地图外面的松树林。离地图越远越密，路和村子要空出来
function forest() {
  const corner = [view.locate(-24, -8), view.locate(view.width + 24, view.height + 40)];
  const [x0, x1] = [corner[0].x, corner[1].x].sort((a, b) => a - b);
  const [y0, y1] = [corner[0].y, corner[1].y].sort((a, b) => a - b);
  const step = 1.15;
  const trees = [];
  for (let i = Math.floor(x0 / step); i <= x1 / step; i += 1) for (let j = Math.floor(y0 / step); j <= y1 / step; j += 1) {
    const x = (i + (chance(i, j, 11) - 0.5) * 0.8) * step;
    const y = (j + (chance(i, j, 12) - 0.5) * 0.8) * step;
    const out = Math.max(-x, x - core.wide, -y, y - core.tall); // 在地图外面多远
    const village = y > 13;
    if (out < 0.7 || chance(i, j, 13) > (village ? 0.16 : 0.3 + out * 0.16)) continue;
    const at = view.place(x, y);
    // 树有两格高，树梢也不能挡住路、石台和房子
    const covers = [0, 1, 2].map(up => view.locate(at.x, at.y - up * cell));
    if (covers.some(spot => fromRoad(spot.x, spot.y) < 1.35 || pads.some(([px, py]) => Math.hypot(px - spot.x, py - spot.y) < 1.5))) continue;
    if (houses.some(([hx, hy]) => { const house = view.place(hx, hy); return Math.abs(house.x - at.x) < 36 && at.y > house.y - 40 && at.y < house.y + 30; })) continue;
    trees.push({ name: ['pine', 'pine', 'pine-mid', 'pine-small'][Math.floor(chance(i, j, 14) * 4)], ...at });
  }
  return trees;
}
