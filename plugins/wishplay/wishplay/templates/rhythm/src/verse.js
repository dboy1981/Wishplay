// 写在纸上的字。前奏的时候是曲名和作者，之后是一句一句的词：先是淡淡的影子，点中一滴，那个字就洇出来，漏掉的一直是影子。
// 整句都点中，句尾盖一方印。
import { mist, sheet, stamp, tint } from './ink.js';

const bloom = 0.55; // 一个字洇开要几秒

export function createVerse(layout, colors, dpr, brush, dark) {
  const { wide, verse: { size, at } } = layout;
  const seal = sheet(size * 1.6 * dpr, size * 2.4 * dpr);
  const ink = seal.getContext('2d');
  ink.scale(dpr, dpr);
  ink.translate(size * 0.8, size * 1.2);
  stamp(ink, size * 0.82, '荷塘', colors.seal, brush);

  // 洇开的一个字。t 从 0 到 1，show 是整体有多浓
  function write(pen, word, x, y, size, t, show) {
    if (t < 1) mist(pen, x, y, size * (0.5 + t * 0.7), size * (0.5 + t * 0.7), colors.ink, 0.34 * (1 - t) * show);
    const grow = 1 + 0.4 * (1 - t) ** 3;
    pen.save();
    pen.translate(x, y);
    pen.scale(grow, grow);
    pen.font = brush(size);
    pen.lineWidth = size * 0.2;
    pen.strokeStyle = tint(colors.mist, 0.5 * t * show); // 字边上留一圈浅色，压在山上也看得清
    pen.strokeText(word, 0, 0);
    pen.fillStyle = tint(colors.ink, Math.min(1, t * 3) * 0.96 * show);
    pen.fillText(word, 0, 0);
    pen.restore();
  }

  // 盖印。t 是盖下去多久了，刚盖的时候大一点
  function press(pen, x, y, t, show) {
    const big = Math.max(1, 1.7 - t / 0.14 * 0.7);
    pen.save();
    pen.translate(x, y);
    pen.rotate(-0.05);
    pen.scale(big, big);
    pen.globalAlpha = Math.min(1, t / 0.08) * show;
    pen.drawImage(seal, -size * 0.8, -size * 1.2, size * 1.6, size * 2.4);
    pen.restore();
  }

  // 题款：横着拿写成竖行，曲名在右，作者在左；竖着拿写成横行，曲名在上，作者在下
  function title(pen, { title, from }, time, end) {
    const show = Math.min(1, (end - time) / 0.4);
    if (time <= 0 || show <= 0) return;
    const [big, small] = [size * 1.75, size * 0.66];
    const [left, top] = at(0, 0, 1);
    const y0 = top + big * (wide ? 0.2 : 0.5);
    let count = 0;
    const row = (text, size, place) => [...text].forEach((word, i) => {
      const t = Math.min(1, (time - 0.1 - count * 0.07) / bloom);
      count += 1;
      if (t > 0 && word !== ' ') write(pen, word, ...place(i - (text.length - 1) / 2, i), size, t, show);
    });
    row(title, big, (middle, i) => wide ? [left, y0 + i * big * 1.06] : [left + middle * big * 1.06, y0]);
    const side = wide ? left - big * 0.62 - small * 0.5 : y0 + big * 0.62 + small * 0.6;
    row(from, small, (middle, i) => wide ? [side, y0 + i * small * 1.08] : [left + middle * small * 1.08, side]);
    const after = from.length * small * 1.08;
    const t = time - 0.35 - count * 0.07;
    if (t > 0) press(pen, wide ? side : left + after / 2 + size * 0.75, wide ? y0 + after + size * 0.55 : side, t, show);
  }

  return {
    // inked 记着哪一滴是什么时候点中的。time 是曲子的时间，now 是页面的时间
    draw(pen, { chart: { song, drops, verses }, inked, time, now }) {
      pen.textAlign = 'center';
      pen.textBaseline = 'middle';
      pen.lineJoin = 'round';
      const current = verses.findLastIndex(({ from }) => time > from - 0.9);
      if (current < 0) return title(pen, song, time, (verses[0]?.from ?? drops[0].time) - 0.9);
      const { rows, from, to } = verses[current];
      const leave = current === verses.length - 1 ? 1 : (to + 0.6 - time) / 0.4; // 最后一句一直留着
      const show = Math.min(1, (time - from + 0.9) / 0.4, leave);
      if (show <= 0) return;
      let missing = false;
      let latest = 0;
      for (const { id, letter } of drops) {
        if (letter?.verse !== current) continue;
        const place = at(letter.row, letter.column, rows[letter.row]);
        const since = inked.get(id);
        missing ||= since === undefined;
        latest = Math.max(latest, since ?? 0);
        const t = since === undefined ? 0 : Math.min(1, (now - since) / bloom);
        if (t < 1) {
          pen.font = brush(size);
          pen.fillStyle = tint(colors.ink, (dark ? 0.32 : 0.36) * show * (1 - t));
          pen.fillText(letter.word, ...place);
        }
        if (t > 0) write(pen, letter.word, ...place, size, t, show);
      }
      const last = rows.length - 1;
      if (!missing && now - latest > 0.25) press(pen, ...at(last, rows[last] + (wide ? 0.5 : 0.1), rows[last]), now - latest - 0.25, show);
    }
  };
}
