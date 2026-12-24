// 地图：路、石台、村子各在哪里。
// 坐标按竖着拿的屏幕写，x 向右、y 向下，一格是 1，画出来是 16 像素。
// 横着拿的时候 x、y 对调，所以这里只写一份。画面怎么摆由 village.js 决定。

export const cell = 16;
export const core = { wide: 12, tall: 15 }; // 一定要看得见的范围，再往外铺雪地和松树

// 年兽走的路，从山上一直到村门。写的是路中间的拐点
export const corners = [[2.5, -7], [2.5, 2.8], [9.5, 2.8], [9.5, 6.4], [2.5, 6.4], [2.5, 10], [6.5, 10], [6.5, 15]];
export const street = [6.5, 22.6]; // 路穿过村门，再往村里伸一截，只是画着好看
export const mountain = [2.5, -40]; // 往山里也伸一截，屏幕再宽也看不到路的尽头
export const roadWidth = 1.6;

// 能摆东西的石台，占两格见方，不能压着路
export const pads = [
  [5, 1.05], [7.8, 1.05],
  [2.3, 4.6], [4.7, 4.6], [7.1, 4.6], [11.1, 4.6],
  [0.8, 8.2], [4.7, 8.2], [7.3, 8.2],
  [3.8, 11.9], [8.7, 11.5]
];

// 村子里的东西，站的地方是脚下正中
export const gate = [6.5, 15];
export const bellTower = [11.1, 9.4];
export const houses = [[1.8, 15.1, 1], [11.4, 14.6, 0], [3.4, 18.7, 0], [9.9, 18.4, 1], [0, 19.6, 1], [13.6, 18.9, 1], [6.5, 23, 0], [2.4, 22.8, 1], [11, 22.4, 0]];
export const lamps = [[0.4, 13.1], [1.3, 13.35], [2.2, 13.45], [3.1, 13.35], [4, 13.1], [9, 13.1], [9.8, 13.35], [10.6, 13.45], [11.4, 13.35], [12.2, 13.1]]; // 村口挂的十盏小灯，一个福一盏

// 把拐角磨圆，每 0.1 格取一个点
const track = (() => {
  const bend = 0.9;
  const rough = [corners[0]];
  for (let i = 1; i < corners.length - 1; i += 1) {
    const [a, b, c] = [corners[i - 1], corners[i], corners[i + 1]];
    const toward = ([x, y]) => {
      const far = Math.hypot(x - b[0], y - b[1]);
      return [b[0] + (x - b[0]) / far * bend, b[1] + (y - b[1]) / far * bend];
    };
    const [from, to] = [toward(a), toward(c)];
    for (let t = 0; t <= 1; t += 0.05) {
      rough.push([0, 1].map(k => (1 - t) ** 2 * from[k] + 2 * t * (1 - t) * b[k] + t ** 2 * to[k]));
    }
  }
  rough.push(corners.at(-1));

  const even = [];
  let left = 0;
  for (let i = 1; i < rough.length; i += 1) {
    const [[x0, y0], [x1, y1]] = [rough[i - 1], rough[i]];
    const far = Math.hypot(x1 - x0, y1 - y0);
    for (; left <= far; left += 0.1) even.push([x0 + (x1 - x0) * left / far, y0 + (y1 - y0) * left / far]);
    left -= far;
  }
  return even;
})();

// 路有多长，单位是格
export const roadLength = (track.length - 1) / 10;
export const woods = 6.5; // 走过这么长才算出了林子，露了面，塔才打得到

// 沿着路走了 distance 格以后在哪里，正朝哪边走。aside 是偏离路中间多少
export function along(distance, aside = 0) {
  const place = Math.max(0, Math.min(track.length - 1.001, distance * 10));
  const i = Math.floor(place);
  const [[x0, y0], [x1, y1]] = [track[i], track[i + 1]];
  const [dx, dy] = [(x1 - x0) * 10, (y1 - y0) * 10];
  const t = place - i;
  return { x: x0 + (x1 - x0) * t - dy * aside, y: y0 + (y1 - y0) * t + dx * aside, dx, dy };
}

// 离路中间最近有多远，画地面和种树的时候用
export function fromRoad(x, y) {
  let best = Infinity;
  const line = [mountain, ...corners, street];
  for (let i = 1; i < line.length; i += 1) {
    const [[x0, y0], [x1, y1]] = [line[i - 1], line[i]];
    const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2)));
    best = Math.min(best, Math.hypot(x - x0 - (x1 - x0) * t, y - y0 - (y1 - y0) * t));
  }
  return best;
}
