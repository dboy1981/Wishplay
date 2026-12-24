// 雨滴：短的、要按住的长雨丝、连在一起的两滴，还有提示什么时候点的圈。
// 只管画。落在哪片荷叶、几秒落到是 chart.js 算的，点没点中是 round.js 判的。
import { mix, sheet, tint } from './ink.js';

const turn = Math.PI * 2;
const early = 0.75; // 提前这么多秒，叶心外面开始有一个圈往里收

// dark 是夜里，圈要换成亮的颜色
export function createDrops(layout, colors, dpr, dark) {
  const { lanes, line, radius: r } = layout;
  const strong = colors.drop[dark ? 0 : 1];
  const size = r * 6;
  const picture = paintDrop();

  // 还有 away 秒落到叶心的雨滴，现在在多高。fall 是从天上落下来一共要几秒
  const heightAt = (away, fall) => line - away / fall * (line + r * 4);

  // 一滴雨先画好一张，每一帧只是贴上去。上尖下圆，外面一圈浅色，落在什么颜色上都看得清
  function paintDrop() {
    const picture = sheet(size * dpr, size * dpr);
    const pen = picture.getContext('2d');
    pen.scale(dpr, dpr);
    pen.translate(size / 2, size / 2);
    const shape = () => {
      pen.beginPath();
      pen.moveTo(0, -r * 2.35);
      pen.bezierCurveTo(r * 0.2, -r * 1.35, r, -r * 0.75, r, r * 0.02);
      pen.bezierCurveTo(r, r * 0.62, r * 0.56, r, 0, r);
      pen.bezierCurveTo(-r * 0.56, r, -r, r * 0.62, -r, r * 0.02);
      pen.bezierCurveTo(-r, -r * 0.75, -r * 0.2, -r * 1.35, 0, -r * 2.35);
      pen.closePath();
    };
    shape();
    pen.lineJoin = 'round';
    pen.strokeStyle = tint(colors.halo, 0.9);
    pen.lineWidth = r * 0.42;
    pen.stroke();
    const body = pen.createLinearGradient(0, -r * 2.2, r * 0.3, r);
    for (const [at, part] of [[0, 0.1], [0.45, 0.35], [0.8, 0.9], [1, 1]]) body.addColorStop(at, mix(...colors.drop, part));
    pen.fillStyle = body;
    pen.fill();
    pen.save();
    shape();
    pen.clip();
    pen.strokeStyle = tint(colors.drop[1], 0.5); // 墨沉在右下边
    pen.lineWidth = r * 0.5;
    pen.beginPath();
    pen.arc(0, 0, r, -0.5, Math.PI * 0.7);
    pen.stroke();
    pen.restore();
    pen.strokeStyle = tint('#ffffff', 0.8); // 左边留一道白
    pen.lineWidth = r * 0.16;
    pen.lineCap = 'round';
    pen.beginPath();
    pen.arc(0, r * 0.04, r * 0.62, Math.PI * 0.86, Math.PI * 1.3);
    pen.stroke();
    return picture;
  }

  // 雨滴后面拖着的一根细丝，越往上越淡
  function thread(pen, x, y) {
    const long = r * 11;
    const wide = r * 0.34;
    const fade = pen.createLinearGradient(0, y - long, 0, y);
    fade.addColorStop(0, tint(colors.thread, 0));
    fade.addColorStop(1, tint(colors.thread, 0.85));
    pen.fillStyle = fade;
    pen.beginPath();
    pen.moveTo(x - 0.3, y - long);
    pen.lineTo(x + 0.3, y - long);
    pen.lineTo(x + wide / 2, y);
    pen.lineTo(x - wide / 2, y);
    pen.fill();
  }

  // 长雨丝：一束轻轻晃的水线，一直挂到该松手的地方。按住的时候更亮，水往叶心里流
  function hold(pen, x, low, high, held, now) {
    const top = Math.max(high, -r * 2);
    const long = low - top;
    if (long <= 0) return;
    const veil = pen.createLinearGradient(x - r * 1.05, 0, x + r * 1.05, 0);
    for (const [at, alpha] of [[0, 0], [0.3, 0.3], [0.5, 0.42], [0.7, 0.3], [1, 0]]) veil.addColorStop(at, tint(colors.drop[0], alpha * (held ? 1.6 : 1)));
    pen.fillStyle = veil;
    pen.fillRect(x - r * 1.05, top, r * 2.1, long);
    pen.lineCap = 'round';
    for (let i = 0; i < 5; i += 1) {
      const side = (i - 2) * r * 0.25;
      const wave = at => x + side * (1 + 0.25 * Math.sin(at / r * 0.16 + i)) + Math.sin(at / r * 0.22 + now * 3 + i * 1.9) * r * 0.1;
      pen.strokeStyle = tint(i % 2 ? colors.halo : colors.drop[1], (i % 2 ? 0.75 : 0.85) * (held ? 1 : 0.72));
      pen.lineWidth = r * (i === 2 ? 0.2 : 0.13);
      pen.beginPath();
      pen.moveTo(wave(top), top + Math.abs(side) * 0.8);
      const count = Math.ceil(long / (r * 2.4));
      for (let j = 1; j <= count; j += 1) {
        const y = top + long * j / count;
        pen.lineTo(wave(y), y);
      }
      pen.stroke();
    }
    if (held) { // 一颗颗水珠顺着往下走
      const gap = r * 5;
      const count = Math.floor(long / gap);
      pen.fillStyle = tint('#ffffff', 0.9);
      for (let i = 0; i < count; i += 1) {
        const y = top + (i * gap + now * r * 26) % (count * gap);
        pen.beginPath();
        pen.ellipse(x + Math.sin(i * 2.4) * r * 0.4, y, r * 0.13, r * 0.26, 0, 0, turn);
        pen.fill();
      }
    }
    pen.fillStyle = colors.drop[1]; // 收尾的地方打一个结
    pen.beginPath();
    pen.ellipse(x, top, r * 0.68, r * 0.3, 0, 0, turn);
    pen.fill();
  }

  function drop(pen, x, y) {
    pen.globalAlpha = Math.min(1, (y + r * 4) / (r * 8) + 0.2) * (y > line + r ? Math.max(0, 1 - (y - line - r) / (r * 4)) : 1); // 刚出来时淡，漏过去了也淡
    pen.drawImage(picture, x - size / 2, y - size / 2, size, size);
    pen.globalAlpha = 1;
  }

  return {
    // 单独一滴，还有 away 秒落到第 lane 片荷叶。开始画面上自己落着玩的雨用它
    single(pen, lane, away, fall) {
      const y = heightAt(away, fall);
      thread(pen, lanes[lane], y - r * 1.8);
      drop(pen, lanes[lane], y);
    },

    // 曲子走到 time 秒时，天上所有的雨滴。now 是页面的时间，水线靠它晃动
    draw(pen, { drops, time, now, fall }) {
      const shown = [];
      for (const drop of drops) {
        if (drop.time - time > fall) break;
        if (drop.state !== 'done') shown.push(drop);
      }
      for (const drop of shown) { // 一起落的两滴，中间连一根丝
        const other = drop.pair && drops[drop.pair];
        if (!other || drop.state !== 'falling') continue;
        const y = heightAt(drop.time - time, fall) - r * 0.2;
        const [a, b] = [lanes[drop.lane], lanes[other.lane]];
        pen.strokeStyle = tint(colors.thread, 0.75);
        pen.lineWidth = Math.max(1.2, r * 0.16);
        pen.beginPath();
        pen.moveTo(a, y);
        pen.quadraticCurveTo((a + b) / 2, y + r * 1.6, b, y);
        pen.stroke();
      }
      for (const { time: due, until, lane, state } of shown) {
        const x = lanes[lane];
        const held = state === 'holding';
        const y = held ? line : heightAt(due - time, fall);
        if (until) hold(pen, x, y, heightAt(until - time, fall), held, now);
        else thread(pen, x, y - r * 1.8);
        if (!held) {
          drop(pen, x, y);
          continue;
        }
        pen.strokeStyle = strong; // 叶心的圈一点点画满，满了就能松手
        pen.lineWidth = r * 0.34;
        pen.lineCap = 'round';
        pen.beginPath();
        pen.ellipse(x, line, r * 1.9, r * 1.05, 0, -turn / 4, -turn / 4 + turn * Math.min(1, (time - due) / (until - due)));
        pen.stroke();
      }
    },

    // 每片荷叶上最近的一滴快到时，一个圈往叶心收。和叶心的圈合上，就是该点的时候
    rings(pen, drops, time) {
      const seen = new Set();
      for (const { time: due, lane, state } of drops) {
        const away = due - time;
        if (away > early) break;
        if (state !== 'falling' || away < 0 || seen.has(lane)) continue;
        seen.add(lane);
        const near = 1 - away / early;
        pen.strokeStyle = tint(strong, 0.15 + 0.75 * near);
        pen.lineWidth = r * (0.1 + 0.12 * near);
        pen.beginPath();
        pen.ellipse(lanes[lane], line, r * (1.55 + 3.2 * (1 - near)), r * (0.85 + 1.5 * (1 - near)), 0, 0, turn);
        pen.stroke();
      }
    }
  };
}
