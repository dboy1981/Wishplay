// 乐器。每种声音都是算出来的一串数（Float32Array），不用声音文件，也不依赖浏览器，可以在 Node.js 里核对音高。
// rate 是一秒多少个数，跟着浏览器的声音输出走。midi 是音高，60 是钢琴正中间的 C，加 1 高半个音。

import { dice } from './dice.js';

const turn = Math.PI * 2;
export const pitch = midi => 440 * 2 ** ((midi - 69) / 12);

const blank = (rate, seconds) => new Float32Array(Math.ceil(rate * seconds));
const ease = t => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };

// 常见的滤波器，直接改 sound。peak 把 hz 附近提高 gain 分贝，low 只留低的，high 只留高的，band 只留 hz 附近的
function filter(rate, sound, kind, hz, q = 0.7, gain = 0) {
  const w = turn * Math.min(hz, rate * 0.45) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const lift = 10 ** (gain / 40);
  const [b0, b1, b2, a0, a1, a2] = {
    peak: [1 + alpha * lift, -2 * cos, 1 - alpha * lift, 1 + alpha / lift, -2 * cos, 1 - alpha / lift],
    low: [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha],
    high: [(1 + cos) / 2, -1 - cos, (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha],
    band: [alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha]
  }[kind].map((value, _, all) => value / all[3]);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < sound.length; i += 1) {
    const x = sound[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    sound[i] = y;
  }
  return sound;
}

// 调成一样响：按开头 span 秒的平均响度算，最尖的地方不超过 1。两头各收一下，免得有“咔”的一声
function finish(rate, sound, { level = 0.2, span = 0.25, fade = 0.12 } = {}) {
  let power = 0;
  let peak = 0;
  const first = Math.min(sound.length, Math.round(rate * span));
  for (let i = 0; i < sound.length; i += 1) {
    if (i < first) power += sound[i] ** 2;
    peak = Math.max(peak, Math.abs(sound[i]));
  }
  const gain = Math.min(level / Math.sqrt(power / first || 1), 1 / (peak || 1));
  const tail = Math.round(rate * fade);
  for (let i = 0; i < sound.length; i += 1) sound[i] *= gain * Math.min(1, i / (rate * 0.0008), (sound.length - i) / tail);
  return sound;
}

// 一根弦（Karplus-Strong）：弦的形状存成一圈数，转一圈就是振动一次。每转一圈磨掉一点高音，再变轻一点，就像真的弦慢慢静下来。
// notes 是 [{ midi, after }]。只有一个音就是拨一下。有好几个音，就是古筝的按弦滑音：拨一次，after 秒后左手把音高推过去
function string(rate, notes, { seconds, ring, dull, near, bright, nail, wobble, cents, seed }) {
  const sound = blank(rate, seconds);
  const steps = notes.map(({ midi, after }) => ({ hz: pitch(midi + cents / 100), from: Math.round(after * rate) }));
  const { hz } = steps[0];
  const size = 1 << Math.ceil(Math.log2(rate / Math.min(...steps.map(step => step.hz)) + 8));
  const loop = new Float32Array(size);
  const random = dice(seed);

  // 高音磨得多快：3000 赫兹的声音每秒衰减 dull 倍（自然对数），换算成每一圈的低通滤波
  const k = dull / (hz * (turn * 3000 / rate) ** 2);
  const a = (4 * k + 1 - Math.sqrt(8 * k + 1)) / (4 * k);
  const late = Math.atan2(a * Math.sin(turn * hz / rate), 1 - a * Math.cos(turn * hz / rate)) / (turn * hz / rate); // 滤波自己也要占一点时间，要从一圈里扣掉，音才准

  // 拨下去那一刻弦的形状。near 是拨在哪里，越小越靠边，声音越亮
  function shape(hz, loud) {
    const period = Math.round(rate / hz);
    const table = new Float32Array(period);
    for (let n = 1; n * hz < Math.min(rate * 0.42, 12000) && n <= 64; n += 1) {
      const size = Math.sin(n * Math.PI * near) / n ** 1.05 * Math.exp(-n * hz / bright);
      const w = turn * n / period;
      for (let i = 0; i < period; i += 1) table[i] += size * Math.sin(w * i);
    }
    for (let i = 0; i < period; i += 1) table[i] = loud * (table[i] + (random() - 0.5) * nail);
    return table;
  }
  const first = shape(hz, 1);
  for (let i = 0; i < first.length; i += 1) loop[size - first.length + i] = first[i];

  // 滑到下一个音时，弦又被轻轻带了一下，不然后面的音会听不清
  const pushes = steps.slice(1).map(({ hz, from }) => ({ from, table: shape(hz, 0.42) }));
  const slide = 0.07 * rate;
  let low = 0;
  let index = 0;
  let period = rate / hz;
  let keep = 0;
  for (let i = 0; i < sound.length; i += 1) {
    if (i % 32 === 0) { // 音高变得慢，不用每个数都重算
      while (steps[index + 1]?.from <= i) index += 1;
      const now = steps[index];
      const before = steps[index - 1];
      let tone = now.hz;
      if (before) tone = before.hz * (now.hz / before.hz) ** ease((i - now.from) / slide + 0.4); // 提前一点开始推，到拍子上正好推到
      const held = (i - now.from) / rate - 0.28;
      if (wobble && held > 0) tone *= 2 ** (wobble * ease(held / 0.4) * Math.sin(turn * 5.4 * held) / 1200); // 吟：余音里轻轻揉弦
      period = rate / tone - late;
      keep = 10 ** (-3 / (tone * ring));
    }
    // 从一圈以前读，读的位置不是整数，用前后四个数推出来
    const at = i - period;
    const whole = Math.floor(at);
    const f = at - whole;
    const p0 = loop[(whole - 1) & (size - 1)];
    const p1 = loop[whole & (size - 1)];
    const p2 = loop[(whole + 1) & (size - 1)];
    const p3 = loop[(whole + 2) & (size - 1)];
    const read = p1 + f * (p2 - p0 / 3 - p1 / 2 - p3 / 6 + f * ((p0 + p2) / 2 - p1 + f * ((p3 - p0) / 6 + (p1 - p2) / 2)));
    low = (1 - a) * read + a * low;
    let y = low * keep;
    for (const { from, table } of pushes) if (i >= from && i < from + table.length) y += table[i - from];
    loop[i & (size - 1)] = y;
    sound[i] = y;
  }
  return sound;
}

// 古筝。两根几乎一样高的弦叠在一起，一根很快静下来，一根留得久，余音才有厚度；最后过一遍琴箱的共鸣
export function zither(rate, notes, { seconds = 3, wobble = 0 } = {}) {
  const { midi } = notes[0];
  const ring = 7 * 2 ** ((57 - midi) / 22); // 过几秒才静下来，高音短一些
  const options = { seconds, ring, dull: 11, near: 0.14, bright: 5200, nail: 0.9, wobble, cents: 0, seed: midi };
  const sound = string(rate, notes, options);
  const twin = string(rate, notes, { ...options, ring: ring * 0.4, cents: 2.2, near: 0.21, seed: midi + 500 });
  for (let i = 0; i < sound.length; i += 1) sound[i] += twin[i] * 0.55;
  // 指甲碰到弦，琴箱跟着“咚”一下
  for (let i = 0; i < rate * 0.12; i += 1) sound[i] += 0.35 * Math.sin(turn * 175 * i / rate) * Math.exp(-i / (rate * 0.022));
  filter(rate, sound, 'peak', 240, 0.9, 3.5);
  filter(rate, sound, 'peak', 900, 1, -2.5);
  filter(rate, sound, 'peak', 2600, 1.1, 3);
  filter(rate, sound, 'low', 7800);
  filter(rate, sound, 'high', 90);
  return finish(rate, sound, { fade: 0.5 });
}

// 低音弦。加一点高八度，手机的小喇叭才听得见
export function bass(rate, midi) {
  const sound = string(rate, [{ midi, after: 0 }], { seconds: 2.4, ring: 3.4, dull: 30, near: 0.3, bright: 1500, nail: 0.12, wobble: 0, cents: 0, seed: midi });
  filter(rate, sound, 'low', 1100);
  const hz = pitch(midi);
  for (let i = 0; i < sound.length; i += 1) {
    const t = i / rate;
    sound[i] += Math.min(1, t / 0.006) * (0.5 * Math.sin(turn * hz * t) + 0.22 * Math.sin(turn * hz * 2 * t)) * Math.exp(-t * 1.9);
  }
  return finish(rate, sound, { fade: 0.4 });
}

// 箫。接近一个纯音，加上气声；起音从低一点的地方滑上来，按久了才有颤音。seconds 是吹多久，后面还有一小段收尾
export function flute(rate, midi, seconds, { rise = 0.07, breath = 1 } = {}) {
  const sound = blank(rate, seconds + 0.22);
  const air = blank(rate, seconds + 0.22);
  const random = dice(midi * 7 + Math.round(seconds * 100));
  for (let i = 0; i < air.length; i += 1) air[i] = random() * 2 - 1;
  const hiss = filter(rate, Float32Array.from(air), 'band', 3400, 0.6);
  filter(rate, air, 'band', pitch(midi) * 1.5, 1.6);
  let phase = 0;
  for (let i = 0; i < sound.length; i += 1) {
    const t = i / rate;
    const trill = ease((t - 0.35) / 0.6);
    const sway = Math.sin(turn * 4.9 * t);
    const hz = pitch(midi + (-0.45 * Math.exp(-t / 0.045)) + 0.13 * trill * sway);
    phase += turn * hz / rate;
    const loud = (1 - Math.exp(-t / rise)) * (1 + 0.12 * trill * sway) * (t > seconds ? ease(1 - (t - seconds) / 0.2) : 1);
    const tone = Math.sin(phase) + 0.3 * loud * Math.sin(2 * phase) + 0.13 * loud * Math.sin(3 * phase) + 0.04 * Math.sin(4 * phase) + 0.025 * Math.sin(5 * phase);
    const puff = breath * (0.2 + 0.7 * Math.exp(-t / 0.05));
    sound[i] = loud * (tone + puff * (air[i] * 1.5 + hiss[i] * 0.35));
  }
  return finish(rate, sound, { level: 0.2, span: Math.min(1, seconds), fade: 0.03 });
}

// 敲的声音都是几个很快消失的音，加一小段沙沙声。tones 是 [赫兹, 多响, 几秒消失, 开头高多少]
function strike(rate, seconds, tones, { noise = 0, noiseFade = 0.01, from = 200, to = 6000, seed = 1 }) {
  const sound = blank(rate, seconds);
  const random = dice(seed);
  for (let i = 0; i < sound.length; i += 1) sound[i] = (random() * 2 - 1) * Math.exp(-i / (rate * noiseFade)) * noise;
  if (noise) filter(rate, filter(rate, sound, 'high', from), 'low', to);
  for (const [hz, loud, fade, drop = 0] of tones) {
    let phase = 0;
    for (let i = 0; i < sound.length; i += 1) {
      const t = i / rate;
      phase += turn * hz * (1 + drop * Math.exp(-t / 0.018)) / rate;
      sound[i] += loud * Math.sin(phase) * Math.exp(-t / fade);
    }
  }
  return finish(rate, sound, { level: 0.3, span: Math.min(0.06, seconds), fade: seconds * 0.3 });
}

export const wood = rate => strike(rate, 0.3, [[640, 1, 0.035, 0.12], [1010, 0.5, 0.02, 0.08], [1730, 0.2, 0.01]], { noise: 0.5, noiseFade: 0.003, from: 700, seed: 11 }); // 木鱼
export const drum = rate => strike(rate, 0.9, [[96, 1.2, 0.17, 0.9], [168, 0.7, 0.09, 0.4], [262, 0.35, 0.05, 0.3]], { noise: 0.9, noiseFade: 0.012, from: 120, to: 1800, seed: 12 }); // 小堂鼓
export const rim = rate => strike(rate, 0.18, [[1240, 0.8, 0.014], [1890, 0.6, 0.01], [410, 0.6, 0.02, 0.2]], { noise: 0.8, noiseFade: 0.005, from: 1200, seed: 13 }); // 敲鼓边
export const shaker = rate => strike(rate, 0.16, [], { noise: 1, noiseFade: 0.03, from: 4200, to: 11000, seed: 14 }); // 沙锤
export const leaf = rate => strike(rate, 0.16, [[210, 0.5, 0.02, 0.3]], { noise: 1, noiseFade: 0.016, from: 300, to: 2600, seed: 15 }); // 点空了，手指碰到荷叶
export const plop = rate => strike(rate, 0.22, [[1180, 1, 0.03, -0.45], [2360, 0.2, 0.014, -0.4]], { noise: 0.12, noiseFade: 0.004, from: 1500, seed: 16 }); // 水滴
export const bell = (rate, midi) => strike(rate, 2.4, [[pitch(midi), 1, 0.7], [pitch(midi) * 1.004, 0.8, 0.75], [pitch(midi) * 2.76, 0.4, 0.3], [pitch(midi) * 5.4, 0.18, 0.12]], { seed: 17 }); // 碰铃
export const gong = rate => strike(rate, 2.6, [1, 1.47, 1.93, 2.43, 2.91, 3.6, 4.23, 5.13].map((n, i) => [262 * n, 1 / (1 + i * 0.35), 0.9 / (1 + i * 0.5), -0.05]), { noise: 0.3, noiseFade: 0.05, from: 900, seed: 18 }); // 小锣

// 远雷：一阵一阵的低声滚过去，越滚越闷
export function thunder(rate) {
  const seconds = 5;
  const random = dice(23);
  const rolls = [0, 0.35, 0.8, 1.3, 1.9, 2.7, 3.4].map((at, i) => ({ at: at + random() * 0.2, loud: (1 - i * 0.11) * (0.6 + random() * 0.6), fade: 0.35 + random() * 0.5 }));
  return [1, 2].map(side => {
    const sound = blank(rate, seconds);
    const noise = dice(40 + side);
    let deep = 0;
    let mid = 0;
    for (let i = 0; i < sound.length; i += 1) {
      const t = i / rate;
      const cut = (90 + 620 * Math.exp(-t / 0.9)) * turn / rate;
      deep += cut * (noise() * 2 - 1 - deep);
      mid += cut * (deep - mid);
      let loud = 0;
      for (const { at, loud: size, fade } of rolls) if (t > at) loud += size * Math.min(1, (t - at) / 0.06) * Math.exp(-(t - at) / fade);
      sound[i] = mid * loud / Math.sqrt(cut);
    }
    return finish(rate, sound, { level: 0.3, span: 2, fade: 1.2 });
  });
}

// 一直在下的雨：细细的沙沙声，上面是打在叶子上的一颗颗，偶尔有一滴落进水里。首尾接得上，可以一直循环
export function rain(rate) {
  const seconds = 7;
  const random = dice(31);
  const sides = [1, 2].map(side => {
    const noise = dice(60 + side);
    const sound = blank(rate, seconds);
    for (let i = 0; i < sound.length; i += 1) sound[i] = noise() * 2 - 1;
    filter(rate, filter(rate, sound, 'high', 900, 0.5), 'low', 6500, 0.5);
    const overlap = Math.round(rate * 0.5); // 结尾半秒和开头半秒混在一起，循环的时候听不出接缝
    for (let i = 0; i < overlap; i += 1) sound[i] = sound[i] * Math.sqrt(i / overlap) + sound[sound.length - overlap + i] * Math.sqrt(1 - i / overlap);
    return sound.slice(0, sound.length - overlap).map(value => value * 0.09);
  });
  const { length } = sides[0];
  const drop = (hz, loud, fade, bend) => {
    const start = Math.floor(random() * length);
    const pan = random();
    let phase = 0;
    for (let i = 0; i < rate * fade * 6; i += 1) {
      const t = i / rate;
      phase += turn * hz * (1 + bend * t / fade) / rate;
      const value = loud * Math.sin(phase) * Math.exp(-t / fade) * Math.min(1, i / 12);
      sides[0][(start + i) % length] += value * Math.sqrt(1 - pan);
      sides[1][(start + i) % length] += value * Math.sqrt(pan);
    }
  };
  for (let i = 0; i < 620; i += 1) drop(1400 + 4200 * random(), 0.28 * random() ** 3, 0.0016 + 0.0016 * random(), 0);
  for (let i = 0; i < 26; i += 1) drop(620 + 800 * random(), 0.13 * random() ** 1.5, 0.014 + 0.01 * random(), 0.12);
  const peak = sides.reduce((most, sound) => sound.reduce((top, value) => Math.max(top, Math.abs(value)), most), 0);
  return sides.map(sound => sound.map(value => value / peak * 0.8));
}

// 水面和山谷的回声，给混响用
export function hall(rate) {
  return [1, 2].map(side => {
    const random = dice(80 + side);
    const sound = blank(rate, 1.9);
    let low = 0;
    let power = 0;
    for (let i = 0; i < sound.length; i += 1) {
      const t = i / rate - 0.014;
      const cut = 0.62 * Math.exp(-Math.max(0, t) * 1.6) + 0.04;
      low += cut * (random() * 2 - 1 - low);
      sound[i] = t < 0 ? 0 : low * Math.exp(-t * 3.9) * Math.min(1, t / 0.02 + 0.3);
      power += sound[i] ** 2;
    }
    return sound.map(value => value / Math.sqrt(power));
  });
}
