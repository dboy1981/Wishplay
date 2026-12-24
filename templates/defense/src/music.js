// 背景音乐：没有音频文件，鼓、木鱼、小锣、镲和拨弦都是现场合成的。
// 曲子是自己写的五声调子，写成 1 2 3 5 6，带 ' 的高八度，- 是接着响，. 是歇着。
const tune = {
  a: ['5--65-3-', '5---3-5-', '6--\'6-5-', '3---..35', '6-5-3-2-', '3-5-2---', '1-2-352-', '1---....'],
  b: ['\'--6\'-6-', '5---6-\'-', '"-\'-6-5-', '6---..56', '\'-6-5-3-', '5-3-2-3-', '5--32-3-', '1---....'],
  c: ['3---5---', '6-----5-', '3-5-6-\'-', '5-------', '6---\'---', '"-----\'-', '6-5-3-2-', '5---....']
};
const low = { a: [1, 1, 6, 6, 2, 5, 5, 1], b: [1, 1, 5, 6, 1, 5, 5, 1], c: [1, 6, 1, 5, 6, 2, 5, 5] };
const order = ['a', 'b', 'c', 'b'];
const pitch = { 1: 0, 2: 2, 3: 4, 5: 7, 6: 9, '\'': 12, '"': 14 }; // ' 是高音 1，" 是高音 2
const tonic = 293.66; // D

// 两小节一轮的鼓点，十六格。守得越久敲得越密
const beats = [
  { drum: 'x.....x.x...x...', wood: '..x...x...x...x.', gong: '................', plate: '................' },
  { drum: 'x..x..x.x.x.x...', wood: '..x...x...x...x.', gong: '....x.......x...', plate: '..x...x...x...x.' },
  { drum: 'x.xx.xx.x.xxxxxx', wood: 'x.x.x.x.x.x.x.x.', gong: '....x..x....x.x.', plate: '..x...x...x.x.x.' }
];

// getSound 返回 Phaser 的声音管理器。接在它的总开关后面，静音键就能一起管住
export function createMusic(getSound) {
  let sound;
  let context;
  let bus;
  let noise;
  let timer;
  let step = 0;
  let next = 0; // 下一格什么时候响
  let heat = 0;
  let playing = false;

  function prepare() {
    sound = getSound();
    context = sound?.context;
    if (!context || bus) return Boolean(bus);
    bus = context.createGain();
    bus.connect(sound.destination);
    noise = context.createBuffer(1, context.sampleRate * 0.5, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    return true;
  }

  // 一下就响、慢慢淡掉的音量
  function fade(time, volume, length, attack = 0.004) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    gain.connect(bus);
    return gain;
  }

  function tone(type, from, to, time, volume, length, attack) {
    const wave = context.createOscillator();
    wave.type = type;
    wave.frequency.setValueAtTime(from, time);
    wave.frequency.exponentialRampToValueAtTime(to, time + Math.min(length, 0.12));
    wave.connect(fade(time, volume, length, attack));
    wave.start(time);
    wave.stop(time + length + 0.02);
  }

  function hiss(kind, frequency, time, volume, length) {
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = kind;
    filter.frequency.value = frequency;
    source.connect(filter).connect(fade(time, volume, length, 0.002));
    source.start(time, Math.random() * 0.2, length + 0.02);
  }

  const play = {
    drum(time, loud) {
      tone('sine', 165, 62, time, 0.5 * loud, 0.32);
      hiss('lowpass', 700, time, 0.12 * loud, 0.05);
    },
    wood(time) { tone('sine', 930, 780, time, 0.07, 0.06, 0.002); },
    gong(time) {
      tone('triangle', 610, 660, time, 0.07, 0.34);
      tone('triangle', 921, 985, time, 0.035, 0.26);
    },
    plate(time) { hiss('highpass', 6500, time, 0.045, 0.07); },
    pluck(time, frequency, volume, length) {
      tone('triangle', frequency * 1.012, frequency, time, volume, length);
      tone('sine', frequency * 2, frequency * 2, time, volume * 0.35, length * 0.5);
    }
  };

  function sing(time, beat) {
    const part = order[Math.floor(step / 64) % order.length];
    const bar = Math.floor(step / 8) % 8;
    const at = step % 8;
    const note = tune[part][bar][at];
    if (note in pitch) {
      let hold = 1;
      while (tune[part][bar][at + hold] === '-') hold += 1;
      const frequency = tonic * 2 ** (pitch[note] / 12);
      play.pluck(time, frequency, 0.13, 0.16 + hold * beat * 1.1);
      if (heat > 0.6 && hold > 1) play.pluck(time + beat * 1.02, frequency, 0.06, 0.14); // 后面几波加一点轮指
    }
    if (at % 4 === 0) play.pluck(time, tonic / 4 * 2 ** ((pitch[low[part][bar]] + (at ? 7 : 0)) / 12), 0.16, 0.34);
  }

  function schedule() {
    const beat = 60 / (112 + heat * 24) / 4;
    if (next < context.currentTime) next = context.currentTime + 0.05; // 卡住过一阵，从现在接着来
    while (next < context.currentTime + 0.28) {
      const pattern = beats[heat < 0.34 ? 0 : heat < 0.67 ? 1 : 2];
      for (const name of ['drum', 'wood', 'gong', 'plate']) if (pattern[name][step % 16] === 'x') play[name](next, step % 8 ? 0.7 : 1);
      sing(next, beat);
      next += beat;
      step += 1;
    }
  }

  function volume(value, seconds) {
    bus.gain.cancelScheduledValues(context.currentTime);
    bus.gain.setValueAtTime(bus.gain.value, context.currentTime);
    bus.gain.linearRampToValueAtTime(value, context.currentTime + seconds);
  }

  function run() {
    clearInterval(timer);
    volume(0.65, 0.2);
    timer = setInterval(schedule, 70);
  }

  return {
    start() {
      if (!prepare()) return;
      [step, heat, playing] = [0, 0, true];
      next = context.currentTime + 0.4;
      run();
    },
    stop(seconds = 0.5) {
      if (!bus) return;
      playing = false;
      clearInterval(timer);
      volume(0, seconds);
    },
    pause() {
      if (!playing) return;
      clearInterval(timer);
      volume(0, 0.05);
    },
    resume() { if (playing) run(); },
    // 守到第几成了，0 到 1
    heat(value) { heat = value; }
  };
}
