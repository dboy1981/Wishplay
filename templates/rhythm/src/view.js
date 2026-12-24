// 画面的总管：量好屏幕，把每样东西按前后顺序一层层画出来。曲子走到哪里、点没点中都是 main.js 告诉它的，它不决定输赢。
// 两层画布：下面一层是背景，换天气或者屏幕变了才重画；上面一层每一帧都画。
import { dice } from './dice.js';
import { createDrops } from './drops.js';
import { createEffects } from './effects.js';
import { mist, sheet, tint } from './ink.js';
import { layoutFor } from './layout.js';
import { drawLeaf } from './lotus.js';
import { createFlowers, createKoi, drawBirds, drawRain, drawRipples } from './pond.js';
import { paintScenery } from './scenery.js';
import { createVerse } from './verse.js';
import { weathers } from './weathers.js';

const turn = Math.PI * 2;
const sharpest = 2; // 屏幕再细，也最多按两倍画，手机才跑得动
const brush = size => `${Math.round(size * 10) / 10}px brush, "Kaiti SC", STKaiti, KaiTi, "Songti SC", SimSun, serif`;
const keyNames = ['D', 'F', 'J', 'K'];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export function createView(host) {
  const canvases = [0, 1, 2].map(() => host.appendChild(document.createElement('canvas')));
  const front = canvases.pop();
  const papers = canvases; // 两张背景轮流用，换天气时旧的慢慢淡掉
  const pen = front.getContext('2d');

  let weather = 'dawn';
  let colors = weathers[weather];
  let layout = null;
  let dpr = 1;
  let leaves = [];
  let parts = null; // 雨滴、字、水花、荷花、锦鲤，每样一个，屏幕或天气变了就重做
  let chart = null; // 正在弹的曲子，还没开始就是空的
  let drops = []; // 这一局的雨滴，点没点中由 round.js 写在上面
  let grown = 0; // 曲子弹好了几成，荷花照着开
  let bolts = []; // 曲子的第几秒打闪
  let idle = { next: 0, falling: [] };
  const inked = new Map(); // 哪一滴是什么时候点中的，字从那时候开始显出来

  function measure() {
    dpr = Math.min(sharpest, window.devicePixelRatio || 1);
    layout = layoutFor(host.clientWidth, host.clientHeight);
    front.width = Math.round(layout.width * dpr);
    front.height = Math.round(layout.height * dpr);
    prepare();
  }

  // 会动的东西都先画好几张小图，每一帧只是贴上去
  function prepare() {
    const { leaf: { rx, ry } } = layout;
    const dark = weather === 'storm';
    leaves = colors.leaves.map((pair, i) => {
      const scale = [1.02, 0.94, 1, 0.97][i];
      const [w, h] = [rx * 2.7 * scale, ry * 3.6 * scale];
      const picture = sheet(w * dpr, h * dpr);
      const ink = picture.getContext('2d');
      ink.scale(dpr, dpr);
      ink.translate(w / 2, h / 2);
      drawLeaf(ink, { rx: rx * scale, ry: ry * scale, seed: [3, 14, 27, 41][i], colors: pair, vein: colors.vein, edge: colors.edge, curl: [0.4, 0.75, 0.6, 0.7][i] });
      const { sink = 0, speed = 0, held = false } = leaves[i] ?? {}; // 弹到一半转屏，正按着的还按着
      return { picture, w, h, tilt: [-0.035, 0.05, -0.05, 0.03][i], sink, speed, held };
    });
    parts = {
      rain: createDrops(layout, colors, dpr, dark),
      verse: createVerse(layout, colors, dpr, brush, dark),
      effects: createEffects(layout, colors, dpr, brush, dark),
      flowers: createFlowers(layout, colors, dpr),
      koi: createKoi(layout)
    };
    parts.flowers.grow(grown);
  }

  function paintPaper(slowly) {
    const [paper, old] = papers.reverse();
    paper.width = front.width;
    paper.height = front.height;
    const ink = paper.getContext('2d');
    ink.scale(dpr, dpr);
    paintScenery(ink, layout, colors, weather);
    host.insertBefore(paper, old); // 新的放在下面，旧的在上面淡掉
    paper.style.transition = 'none';
    paper.style.opacity = 1;
    old.style.transition = slowly ? 'opacity .7s' : 'none';
    old.style.opacity = 0;
  }

  // 荷叶像弹簧：点一下沉下去，再晃回来；长雨丝按着的时候一直压着
  const press = (lane, hard = 1) => { leaves[lane].speed += 13 * hard; };

  function drawLeaves(now, step) {
    const { lanes, line, leaf: { rx, ry }, unit } = layout;
    leaves.forEach((leaf, i) => {
      const goal = leaf.held ? 0.55 : 0;
      for (let rest = step; rest > 0; rest -= 1 / 120) { // 一小步一小步算，帧数低的时候也不会弹飞
        leaf.speed += ((goal - leaf.sink) * 260 - leaf.speed * 15) / 120;
        leaf.sink += leaf.speed / 120;
      }
      // 影子落在水上，叶子离水面有一点高
      pen.fillStyle = tint(colors.edge, 0.2);
      pen.beginPath();
      pen.ellipse(lanes[i] + rx * 0.06, line + ry * 1.02 + unit * 1.5, rx * (0.96 - leaf.sink * 0.05), ry * 0.86, 0, 0, turn);
      pen.fill();
      pen.save();
      pen.translate(lanes[i], line + leaf.sink * ry * 0.42);
      pen.rotate(leaf.tilt + Math.sin(now * 0.8 + i * 1.7) * 0.012);
      pen.scale(1 + leaf.sink * 0.05, 1 - leaf.sink * 0.13);
      pen.drawImage(leaf.picture, -leaf.w / 2, -leaf.h / 2, leaf.w, leaf.h);
      pen.restore();
    });
  }

  // 叶心的圈就是该点的地方，跟着拍子一亮一亮。用键盘的时候，下面写着按哪个键
  function drawTargets(time, keys) {
    const { lanes, line, radius: r, leaf: { ry } } = layout;
    const pulse = time > 0 ? (1 - (time / chart.beat) % 1) ** 2 : 0;
    lanes.forEach((x, i) => {
      const y = line + leaves[i].sink * ry * 0.42;
      pen.fillStyle = tint(colors.halo, 0.26 + 0.12 * pulse);
      pen.beginPath();
      pen.ellipse(x, y, r * 1.55, r * 0.85, 0, 0, turn);
      pen.fill();
      pen.strokeStyle = tint(colors.vein, 0.95);
      pen.lineWidth = r * (0.17 + 0.07 * pulse);
      pen.stroke();
      if (!keys) return;
      pen.font = `600 ${Math.max(11, r * 1.05)}px system-ui, sans-serif`;
      pen.textAlign = 'center';
      pen.textBaseline = 'middle';
      pen.fillStyle = tint(colors.vein, 0.85);
      pen.fillText(keyNames[i], x, y + ry * 0.62);
    });
  }

  // 打闪。整个画面亮一下，天上裂开一道。at 是哪一次闪，age 是闪了多久
  function drawFlash(at, age) {
    if (age < 0 || age > 0.9) return;
    const bright = (age < 0.09 ? 1 : age < 0.15 ? 0.25 : Math.exp(-(age - 0.15) * 5) * 0.8) * (calm.matches ? 0.25 : 1);
    pen.fillStyle = tint(colors.flash, 0.3 * bright);
    pen.fillRect(0, 0, layout.width, layout.height);
    const random = dice(Math.floor(at * 10) + 3);
    const branch = (x, y, end, wide) => {
      const points = [[x, y]];
      while (y < end) {
        x += (random() - 0.46) * layout.unit * 7;
        y += layout.unit * (1.5 + random() * 4);
        points.push([x, y]);
        if (wide > 1 && random() < 0.22) branch(x, y, y + (end - y) * 0.6, wide * 0.45);
      }
      pen.strokeStyle = tint(colors.flash, 0.95 * bright);
      pen.lineWidth = wide;
      pen.beginPath();
      points.forEach((point, i) => (i ? pen.lineTo(...point) : pen.moveTo(...point)));
      pen.stroke();
    };
    pen.lineJoin = 'miter';
    branch(layout.width * (0.25 + random() * 0.45), -5, layout.horizon * 0.62, Math.max(1.6, layout.unit * 0.42));
  }

  // 还没开始的时候，雨自己落着玩
  function playIdle(now) {
    const fall = 1.8;
    if (now > idle.next) {
      const random = dice(Math.floor(now * 50));
      idle.falling.push({ lane: Math.floor(random() * 4), at: now + fall });
      idle.next = now + 0.55 + random() * 0.8;
    }
    idle.falling = idle.falling.filter(({ lane, at }) => {
      if (at > now) {
        parts.rain.single(pen, lane, at - now, fall);
        return true;
      }
      press(lane);
      parts.effects.hit(lane, 'idle', 0, now);
      return false;
    });
  }

  let settle;
  new ResizeObserver(() => {
    measure(); // 会动的东西马上摆好；背景先跟着拉伸，停下来以后再重画
    clearTimeout(settle);
    settle = setTimeout(() => paintPaper(false), 90);
  }).observe(host);
  measure();
  paintPaper(false);

  return {
    get layout() { return layout; },
    repaint: prepare,

    setWeather(name) {
      if (name === weather) return;
      weather = name;
      colors = weathers[name];
      prepare();
      paintPaper(true);
    },

    // 开始一首。chart 是谱面，newDrops 是这一局的雨滴
    start(newChart, newDrops) {
      chart = newChart;
      drops = newDrops;
      grown = 0;
      inked.clear();
      idle.falling = [];
      bolts = chart.band.filter(({ play }) => play === 'thunder').map(({ time }) => time - 0.3); // 先看见闪，再听见雷
      parts.flowers.close();
      parts.effects.clear();
    },

    // 下面几个是手碰到荷叶以后的样子。touch 是点空了
    touch(lane, now) {
      press(lane, 0.5);
      parts.effects.touch(lane, now);
    },
    hit(drop, now, big) {
      press(drop.lane);
      inked.set(drop.id, now);
      leaves[drop.lane].held = drop.state === 'holding';
      parts.effects.hit(drop.lane, drop.grade, drop.off, now, big);
    },
    letGo(lane) { leaves[lane].held = false; },
    miss(lane, now, text) {
      press(lane, 0.3);
      parts.effects.miss(lane, now, text);
    },
    grow(value) {
      grown = value;
      parts.flowers.grow(value);
    },

    // now 是页面走了多少秒，time 是曲子走到第几秒，step 是离上一帧多久。从远到近画
    draw({ now, time, step, combo, keys }) {
      const { width, height, horizon, unit, lanes, line } = layout;
      const { rain, verse, effects, flowers, koi } = parts;
      pen.setTransform(dpr, 0, 0, dpr, 0, 0);
      pen.clearRect(0, 0, width, height);
      for (const i of [0, 1, 2]) mist(pen, ((now * (0.008 + i * 0.004) + i * 0.37) % 1.4 - 0.2) * width, horizon - unit * (1 + i * 5), unit * (30 + i * 8), unit * (2.6 + i), colors.mist, 0.34);
      if (colors.birds) drawBirds(pen, layout, colors, now);
      drawRipples(pen, layout, colors, now);
      koi.draw(pen, colors, now, step, combo, chart ? time / chart.beat : now);
      flowers.draw(pen, now, step, false);
      for (const x of lanes) { // 四条雨线，淡淡的
        const guide = pen.createLinearGradient(0, 0, 0, line);
        guide.addColorStop(0, tint(colors.thread, 0));
        guide.addColorStop(1, tint(colors.thread, 0.24));
        pen.fillStyle = guide;
        pen.fillRect(x - 0.5, 0, 1, line);
      }
      effects.draw(pen, now, true);
      drawLeaves(now, step);
      flowers.draw(pen, now, step, true);
      if (chart) {
        verse.draw(pen, { chart, inked, time, now });
        drawTargets(time, keys);
        rain.rings(pen, drops, time);
        rain.draw(pen, { drops, time, now, fall: chart.song.fall });
      } else playIdle(now);
      effects.draw(pen, now, false);
      drawRain(pen, layout, colors, now);
      if (colors.flash) {
        const at = chart ? bolts.findLast(at => time > at) : Math.floor(now / 7) * 7 + 3; // 开始画面上隔七秒闪一次
        if (at !== undefined) drawFlash(at, (chart ? time : now) - at);
      }
      if (chart) { // 最上面一道墨线，画到哪里就是弹到哪里
        pen.fillStyle = tint(colors.ink, 0.5);
        pen.fillRect(0, 0, width * Math.min(1, Math.max(0, time / chart.end)), 3);
      }
    }
  };
}
