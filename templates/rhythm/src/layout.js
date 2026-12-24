// 屏幕多大，东西摆在哪里。只算数。横着拿和竖着拿是两种构图，不是把同一张图拉长：
// 竖着拿，四片荷叶占满宽度，字横排在天上；横着拿，荷叶在中间，字竖排在右边，像一幅题了字的画。

export function layoutFor(width, height) {
  const wide = width > height;
  const unit = Math.min(width, height * 0.9) / 100; // 画景物用的尺子
  const line = Math.round(height * (wide ? 0.78 : 0.79)); // 荷叶中心，也就是雨滴该点的高度
  const span = wide ? Math.min(width * 0.62, height * 1.25, 740) : Math.min(width * 0.98, height * 0.85);
  const lane = span / 4;
  const left = (width - span) / 2;
  const leaf = { rx: lane * 0.52, ry: Math.min(lane * 0.245, height * 0.082) };

  // 荷花开在两条雨线之间，不挡雨滴。[在第几条线的边上（0 到 4）, 比荷叶中心高多少个 unit, 多大, 开局就开几成]
  const spots = wide
    ? [[-0.3, 5, 12, 0.75], [4.35, 1, 13, 0], [-0.85, -9, 14, 0], [1, 13, 8.5, 0], [3, 14, 8, 0.55], [4.9, 14, 9, 0.35], [2, 17, 6.5, 0], [-1.15, 15, 9, 0], [5.15, -10, 13, 0], [1.5, 22, 5, 0], [0.1, 20, 5.5, 0]]
    : [[0.14, 13, 9.5, 0.75], [3.86, 15, 9, 0], [1, 18, 7.5, 0], [3, 20, 7, 0.55], [2, 14.5, 7.5, 0], [0.5, -17, 12, 0], [3.4, -19, 12, 0], [0.12, 27, 6, 0.3], [2.1, 29, 5.5, 0], [3.8, 28, 5.8, 0], [1.9, -23, 10, 0]];
  const flowers = spots.map(([at, up, size, open]) => ({ x: left + at * lane, y: line - up * unit, size: size * unit, open }))
    .filter(({ x, size }) => x > -size && x < width + size)
    .sort((a, b) => a.y - b.y);

  const size = wide ? Math.min(height * 0.076, 44) : Math.min(width * 0.076, 34);
  return {
    width, height, wide, unit, line, lane, left, leaf, flowers,
    horizon: Math.round(height * (wide ? 0.42 : 0.4)),
    radius: Math.min(17, Math.max(9, lane * 0.112)), // 雨滴多大
    lanes: [0, 1, 2, 3].map(i => left + lane * (i + 0.5)),
    // 第几行第几个字在哪里
    verse: {
      size,
      at: (row, column, count) => wide
        ? [width - Math.max(size * 1.3, (width - span) * 0.16) - row * size * 1.45, height * 0.2 + column * size * 1.12]
        : [width / 2 + (column - (count - 1) / 2) * size * 1.12, Math.max(128, height * 0.19) + row * size * 1.4] // 让开上面的提示
    }
  };
}

// 点在哪一片上。屏幕按四列分，两边的列一直伸到屏幕边上，不用点得很准
export const laneAt = ({ left, lane }, x) => Math.min(3, Math.max(0, Math.floor((x - left) / lane)));
