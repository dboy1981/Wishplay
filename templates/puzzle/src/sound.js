// 声音全部用代码合成，没有声音文件。浏览器要等玩家点过一下才让出声，所以开始玩的时候才真正打开。
let context;
let output; // 总音量
let hall; // 回声，像在空旷的园子里
let muted = false;
let score; // 背景音乐放到第几拍
const strings = new Map(); // 算好的拨弦声，按音高存着

const pitch = note => 440 * 2 ** ((note - 69) / 12); // note 是 MIDI 音高，69 是 A4，加 1 高半个音

// 拨一下弦：一小段杂音绕着圈反复变钝，听起来就是弦
function string(note) {
  if (strings.has(note)) return strings.get(note);
  const { sampleRate } = context;
  const size = Math.round(sampleRate / pitch(note) - 0.5); // 每绕一圈会多出半个采样
  const buffer = new AudioBuffer({ length: Math.round(sampleRate * 1.9), sampleRate });
  const data = buffer.getChannelData(0);
  const ring = Float32Array.from({ length: size }, () => Math.random() * 2 - 1);
  for (let pass = 0; pass < 2; pass += 1) for (let i = 0; i < size; i += 1) ring[i] = (ring[i] + ring[(i + 1) % size]) / 2; // 拨得柔和一点
  const keep = 0.9965 - Math.max(0, note - 60) * 0.00012;
  for (let i = 0; i < data.length; i += 1) {
    const at = i % size;
    data[i] = ring[at] * Math.min(1, (data.length - i) / 2000);
    ring[at] = (ring[at] + ring[(at + 1) % size]) / 2 * keep;
  }
  strings.set(note, buffer);
  return buffer;
}

// 一个声音从大到小。wet 是送多少去回声里
function send(source, at, long, volume, wet) {
  const level = new GainNode(context, { gain: 0 });
  level.gain.setValueAtTime(0, at);
  level.gain.linearRampToValueAtTime(volume, at + 0.006);
  level.gain.exponentialRampToValueAtTime(0.0001, at + long);
  source.connect(level);
  level.connect(output);
  if (wet) level.connect(new GainNode(context, { gain: wet })).connect(hall);
  source.start(at);
  source.stop(at + long + 0.05);
}

function pluck(note, at, volume = 0.3, wet = 0.5) {
  send(new AudioBufferSourceNode(context, { buffer: string(note) }), at, 1.9, volume, wet);
}

// 磬：几个不成倍数的高音叠在一起
function chime(note, at, volume = 0.12, long = 1.8) {
  [[1, 1], [2.76, 0.4], [5.4, 0.16]].forEach(([times, part]) => send(new OscillatorNode(context, { frequency: pitch(note) * times }), at, long / times ** 0.5, volume * part, 0.7));
}

function knock(from, to, at, long, volume) {
  const tone = new OscillatorNode(context, { frequency: from });
  tone.frequency.exponentialRampToValueAtTime(to, at + long);
  send(tone, at, long, volume, 0.1);
}

function brush(at, long, center, volume) {
  const buffer = new AudioBuffer({ length: Math.round(context.sampleRate * long), sampleRate: context.sampleRate });
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  const source = new AudioBufferSourceNode(context, { buffer });
  const filter = new BiquadFilterNode(context, { type: 'bandpass', frequency: center, Q: 1.1 });
  source.connect(filter);
  const level = new GainNode(context, { gain: volume });
  level.gain.setValueAtTime(volume, at);
  level.gain.exponentialRampToValueAtTime(0.0001, at + long);
  filter.connect(level).connect(output);
  source.start(at);
}

// 背景音乐：一拍半秒，0 是不弹。上面一行是曲子，下面一行是低音
const tune = [
  69, 0, 72, 0, 74, 0, 76, 0, 79, 0, 76, 0, 74, 0, 0, 0, 72, 0, 74, 0, 69, 0, 67, 0, 69, 0, 0, 0, 0, 0, 0, 0,
  76, 0, 79, 0, 81, 0, 79, 0, 76, 0, 74, 0, 72, 0, 0, 0, 74, 0, 76, 0, 72, 0, 69, 0, 67, 0, 69, 0, 0, 0, 0, 0,
  64, 0, 67, 0, 69, 0, 72, 0, 74, 0, 0, 72, 69, 0, 0, 0, 67, 0, 69, 0, 72, 0, 74, 0, 76, 0, 0, 0, 0, 0, 0, 0,
  81, 0, 79, 0, 76, 0, 74, 0, 76, 0, 72, 0, 69, 0, 0, 0, 67, 0, 64, 0, 67, 0, 72, 0, 69, 0, 0, 0, 0, 0, 0, 0
];
const bass = [45, 52, 57, 52, 43, 50, 55, 50, 41, 48, 53, 48, 45, 52, 57, 52];

function compose() {
  if (!context || context.state !== 'running') return;
  if (!score || score.at < context.currentTime - 0.5) score = { beat: score?.beat ?? 0, at: context.currentTime + 0.3 };
  while (score.at < context.currentTime + 0.6) {
    const { beat, at } = score;
    const note = tune[beat % tune.length];
    if (note) pluck(note, at + Math.random() * 0.015, 0.34 + Math.random() * 0.06, 0.75);
    if (beat % 2 === 1) pluck(bass[(beat >> 1) % bass.length] + 12, at, 0.1, 0.6);
    if (beat % 8 === 0) pluck(bass[(beat >> 1) % bass.length], at, 0.4, 0.5);
    if (beat % 5 === 0) for (let i = 0; i < 3; i += 1) send(new OscillatorNode(context, { frequency: 4300 + i * 30 }), at + i * 0.055, 0.045, 0.012, 0); // 虫鸣
    score = { beat: beat + 1, at: at + 0.5 };
  }
}

export const sound = {
  // 玩家点了开始或继续的时候调用。手机切出去再回来，也要重新叫醒
  open() {
    if (!context) {
      context = new AudioContext();
      output = new GainNode(context, { gain: muted ? 0 : 0.9 });
      output.connect(new DynamicsCompressorNode(context, { threshold: -14, ratio: 5 })).connect(context.destination);
      const echo = new AudioBuffer({ length: Math.round(context.sampleRate * 2.4), numberOfChannels: 2, sampleRate: context.sampleRate });
      for (const side of [0, 1]) {
        const data = echo.getChannelData(side);
        for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3.2;
      }
      hall = new ConvolverNode(context, { buffer: echo });
      hall.connect(new BiquadFilterNode(context, { type: 'lowpass', frequency: 2600 })).connect(new GainNode(context, { gain: 0.5 })).connect(output);
      setInterval(compose, 200);
    }
    context.resume();
  },

  rest() {
    context?.suspend();
  },

  mute(on) {
    muted = on;
    if (output) output.gain.value = on ? 0 : 0.9;
  },

  play(name, count = 0) {
    if (!context) return;
    const now = context.currentTime + 0.001;
    const scale = [69, 72, 74, 76, 79, 81, 84];
    ({
      walk() { knock(210, 120, now, 0.07, 0.1); },
      push() { knock(130, 70, now, 0.13, 0.26); brush(now, 0.12, 700, 0.07); },
      turn() { chime(93, now, 0.05, 0.5); knock(320, 210, now, 0.06, 0.12); },
      bump() { knock(95, 70, now, 0.08, 0.14); },
      undo() { pluck(64, now, 0.13, 0.2); pluck(60, now + 0.06, 0.1, 0.2); },
      hint() { chime(88, now, 0.06, 0.8); chime(93, now + 0.1, 0.05, 0.8); },
      bloom() { chime(scale[count % 7] + 12, now, 0.13); pluck(scale[count % 7], now, 0.24, 0.8); },
      won() { [69, 72, 76, 81, 84, 88].forEach((note, i) => { pluck(note, now + i * 0.11, 0.26, 0.9); if (i > 2) chime(note, now + i * 0.11, 0.06, 2.4); }); }
    })[name]();
  }
};
