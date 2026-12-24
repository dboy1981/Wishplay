// 声音，也是整首曲子的时钟。把 synth.js 算出来的乐器接到喇叭上，照谱面提前排好伴奏，告诉别人曲子走到第几秒。
// 判定和画面都以声音为准，不看画面走了多少帧，所以画面卡了也不会越弹越偏。
import * as synth from './synth.js';

const rate = 48000; // 一秒算多少个数。喇叭常见的还有 44100，浏览器会自己换算
const ahead = 0.6; // 伴奏提前这么多秒排进去，画面卡一下也不会断
const lookahead = 0.006; // 压缩器要先听 6 毫秒才放出来，各家浏览器都一样
const loud = { melody: 0.62, flute: 0.5, band: 0.72, plop: 0.07, leaf: 0.09, rain: { dawn: 0.3, dusk: 0.42, storm: 0.75 } };

// 伴奏放在左边还是右边（-1 到 1），带多少回声
const place = {
  string: [-0.25, 0.3], bass: [0, 0.08], pad: [0.3, 0.5], bell: [0.35, 0.5], wood: [0.3, 0.2], drum: [-0.05, 0.16],
  rim: [0.25, 0.14], shaker: [-0.35, 0.1], gong: [0.2, 0.4], thunder: [0, 0.25]
};

// 每个声音有一个名字，写着是什么乐器、多高、多长。同一个名字只算一次
const zither = (notes, wobble) => `zither ${JSON.stringify(notes.map(({ midi, after }) => [midi, Math.round(after * 1000) / 1000]))} ${wobble}`;
const melodyName = ({ notes }) => zither(notes, notes.at(-1).lasts > 0.7 ? 14 : 0); // 留得久的音，余音里揉一揉弦
const fluteName = ({ notes, time, until }) => `flute ${notes[0].midi} ${(until - time).toFixed(2)}`;
const hallName = rate => `hall ${rate}`; // 只有回声，浏览器不肯替它换算，要照着喇叭来算
function bandName({ play, midi, lasts }) {
  if (play === 'string') return zither([{ midi, after: 0 }], 0);
  if (play === 'pad') return `pad ${midi} ${lasts.toFixed(2)}`;
  return midi === undefined ? play : `${play} ${midi}`;
}

function compute(name) {
  const [kind, first, second] = name.split(' ');
  if (kind === 'zither') return synth.zither(rate, JSON.parse(first).map(([midi, after]) => ({ midi, after })), { wobble: Number(second) });
  if (kind === 'pad') return synth.flute(rate, Number(first), Number(second), { rise: 0.5, breath: 0.5 });
  if (kind === 'hall') return synth.hall(Number(first));
  return synth[kind](rate, Number(first), Number(second));
}

const namesIn = ({ drops, band }) => [...new Set([
  hallName(rate), 'rain', 'leaf', 'plop', ...drops.map(melodyName), ...drops.filter(({ until }) => until).map(fluteName), ...band.map(bandName)
])];

// 算好的声音都存在这里
export function createSamples() {
  const buffers = new Map();
  function get(name) {
    if (!buffers.has(name)) {
      const sound = compute(name);
      const sides = Array.isArray(sound) ? sound : [sound];
      const sampleRate = name.startsWith('hall') ? Number(name.split(' ')[1]) : rate;
      const buffer = new AudioBuffer({ length: sides[0].length, sampleRate, numberOfChannels: sides.length });
      sides.forEach((side, i) => buffer.copyToChannel(side, i));
      buffers.set(name, buffer);
    }
    return buffers.get(name);
  }
  return {
    get,
    hasAll: chart => namesIn(chart).every(name => buffers.has(name)),
    // 一次只算一小会儿，算算停停，页面不会卡住
    async prepare(charts) {
      let began = performance.now();
      for (const name of new Set(charts.flatMap(namesIn))) {
        get(name);
        if (performance.now() - began < 8) continue;
        await new Promise(resolve => { setTimeout(resolve, 0); });
        began = performance.now();
      }
    }
  };
}

// 调音台：所有声音先到 music 或 rain，合起来经过总音量和限幅，再去喇叭。传离线的 context 进来，就能把整首曲子算成文件
export function buildDesk(context, samples) {
  const gain = (value, to) => {
    const node = context.createGain();
    node.gain.value = value;
    node.connect(to);
    return node;
  };
  // 限幅：先用压缩器把突然变响的压下来，剩下的尖峰用一条弯曲线兜住，再响也不超过 1，不会爆音
  const cap = context.createWaveShaper();
  cap.curve = Float32Array.from({ length: 2049 }, (_, i) => {
    const x = i / 1024 - 1;
    return Math.abs(x) < 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((Math.abs(x) - 0.7) / 0.28));
  });
  cap.connect(context.destination);
  const squeeze = context.createDynamicsCompressor();
  for (const [name, value] of Object.entries({ threshold: -14, knee: 10, ratio: 6, attack: 0.004, release: 0.16 })) squeeze[name].value = value;
  squeeze.connect(gain(1.1, cap));
  const out = gain(1, squeeze);
  const rain = gain(0, out);
  const hall = context.createConvolver();
  hall.normalize = false;
  hall.buffer = samples.get(hallName(context.sampleRate));
  hall.connect(gain(0.55, out));

  // 放一个声音。when 是 context 的时间。返回的 stop 能让它提前停下
  function play(name, when, volume, pan = 0, echo = 0.2) {
    const source = context.createBufferSource();
    source.buffer = samples.get(name);
    const level = gain(volume, out);
    source.connect(level);
    if (pan) {
      level.disconnect();
      const side = context.createStereoPanner();
      side.pan.value = pan;
      level.connect(side).connect(out);
    }
    if (echo) level.connect(gain(echo, hall));
    source.start(when);
    return {
      source,
      stop(fade) {
        const now = context.currentTime;
        level.gain.setTargetAtTime(0, now, fade / 3);
        source.stop(Math.max(now, when) + fade * 2);
      }
    };
  }

  return {
    out, rain, play,
    playBand: (event, when) => play(bandName(event), when, event.v * loud.band, ...place[event.play]),
    // 点中一滴雨。长雨丝是先拨一下，箫声再跟着起来
    playDrop(drop, when) {
      const pan = (drop.lane - 1.5) * 0.18;
      const voices = [play(melodyName(drop), when, loud.melody * (drop.until ? 0.8 : 1), pan, 0.28)];
      if (drop.until) voices.push({ ...play(fluteName(drop), when + 0.02, loud.flute, pan, 0.45), holds: drop.id });
      return voices;
    },
    startRain() {
      const source = context.createBufferSource();
      source.buffer = samples.get('rain');
      source.loop = true;
      source.connect(rain);
      source.start();
    }
  };
}

// 游戏里用的声音。先 prepare() 算好，点了开始再 start()，之后每一帧 update()，用 time() 问曲子走到第几秒
export function createSound() {
  const Context = window.AudioContext;
  const samples = createSamples();
  let context = null; // 玩家点了才能建，不然浏览器不让出声
  let desk = null;
  let muted = false;
  let chart = null;
  let voices = []; // 排进去还没放完的
  let recap = []; // 接着弹的时候，要替玩家重弹的那几个音
  let next = 0; // 伴奏排到第几个了

  // still 停着，没有声音。rest 弹完了，只有雨声。waiting 等声音准备好。audio 跟着声音走。silent 出不了声，先跟着页面的时间走
  let mode = 'still';
  let still = 0; // 停着的时候，停在第几秒
  let since = 0; // 从页面的哪一刻开始等，或者开始走
  let startAt = 0; // 曲子的第 0 秒，是声音时间的哪一刻
  let anchor = null; // 声音时间比页面时间多几秒
  let anchoredAt = 0;
  let latency = 0; // 声音排进去以后，过几秒耳朵才听到。蓝牙耳机会到 0.2 秒
  let nudge = 0; // 玩家自己调的：声音比画面晚几秒

  const delay = () => lookahead + Math.min(0.5, context.outputLatency || context.baseLatency || 0);

  // 对时。currentTime 一格一格地跳，读到的只会偏小，所以取最近读到的最大值；再慢慢往回退一点，跟上两个时钟的快慢差别
  function sync() {
    if (context?.state !== 'running') return;
    const now = performance.now() / 1000;
    const sample = context.currentTime - now;
    if (anchor === null || Math.abs(sample - anchor) > 0.15) {
      anchor = sample;
      latency = delay();
    } else {
      anchor = Math.max(sample, anchor - (now - anchoredAt) * 0.002);
      latency += (delay() - latency) * 0.02; // 浏览器报的数会跳，慢慢跟
    }
    anchoredAt = now;
  }

  // 页面时间是 at 的那一刻，耳朵听到曲子的第几秒
  function time(at = performance.now()) {
    if (mode === 'audio') return anchor + at / 1000 - latency - nudge - startAt;
    if (mode === 'silent') return still + (at - since) / 1000;
    return still;
  }

  const keep = voice => {
    voices.push(voice);
    voice.source.onended = () => { voices = voices.filter(other => other !== voice); };
  };

  // 从停着的这一秒开始走
  function run() {
    startAt = context.currentTime + 0.1 - still;
    next = chart.band.filter(event => event.time < still).length;
    for (const drop of recap) if (drop.time >= still) desk.playDrop(drop, startAt + drop.time).forEach(keep);
    recap = [];
    mode = 'audio';
  }

  // 在玩家点击或按键的时候调用
  function wake() {
    since = performance.now();
    mode = 'waiting';
    anchor = null;
    if (!Context) return;
    if (!context) {
      if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iPhone 拨到静音时照样响，和放音乐一样
      const fresh = new Context({ latencyHint: 'interactive' });
      desk = buildDesk(fresh, samples);
      desk.startRain();
      context = fresh; // 放在最后：前面哪一步出了错，就当没有声音，照样能玩
    }
    context.resume().catch(() => {});
    desk.out.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, 0.03);
    desk.rain.gain.setTargetAtTime(loud.rain[chart.song.weather], context.currentTime, 0.5);
  }

  // 浏览器只肯在玩家点击的时候放行。上次没放行，就趁这一下再问一次
  function retry() {
    context?.resume().catch(() => {});
  }

  function hush() {
    for (const voice of voices) voice.stop(0.1);
    voices = [];
  }

  // 离开页面时雨也停下。曲子走到一半的话，外面会先调用 pause()
  document.addEventListener('visibilitychange', () => {
    if (mode !== 'rest' || !context) return;
    (document.hidden ? context.suspend() : context.resume()).catch(() => {});
  });

  return {
    prepare: samples.prepare,
    time,

    update() {
      sync();
      const ready = () => anchor !== null && samples.hasAll(chart);
      if (mode === 'waiting') {
        if (ready()) run();
        else if (performance.now() - since > (!Context ? 0 : anchor === null ? 2500 : 12000)) { // 浏览器一直不让出声，也让玩家先玩起来
          since = performance.now();
          mode = 'silent';
        }
      } else if (mode === 'silent' && ready()) { // 又能出声了，从这里接上
        still = time();
        run();
      }
      if (mode !== 'audio') return;
      while (next < chart.band.length && startAt + chart.band[next].time < context.currentTime + ahead) {
        const event = chart.band[next];
        const when = startAt + event.time;
        if (when > context.currentTime - 0.05) keep(desk.playBand(event, when));
        next += 1;
      }
    },

    start(newChart) {
      hush();
      chart = newChart;
      still = 0;
      recap = [];
      samples.prepare([chart]);
      wake();
    },

    pause() {
      still = Math.max(0, time());
      mode = 'still';
      if (!context) return;
      desk.out.gain.setTargetAtTime(0, context.currentTime, 0.025);
      hush();
      setTimeout(() => { if (mode === 'still') context.suspend().catch(() => {}); }, 160);
    },

    // 接着弹。退回 back 秒，让玩家听着伴奏找回拍子。这一小段里已经点中的 played，替他再弹一遍
    resume(back, played) {
      const from = Math.max(0, still - back);
      recap = played.filter(({ time }) => time >= from && time <= still);
      still = from;
      wake();
    },

    // 曲子弹完了，雨还在下，小一点
    rest() {
      still = time();
      mode = 'rest';
      desk?.rain.gain.setTargetAtTime(loud.rain[chart.song.weather] * 0.6, context.currentTime, 1.5);
    },

    // 点中一滴。点早了就等到拍子上再响，曲子不会乱；点晚了马上响
    pluck(drop) {
      if (mode !== 'audio') return retry();
      desk.playDrop(drop, Math.max(context.currentTime, startAt + drop.time)).forEach(keep);
      keep(desk.play('plop', context.currentTime, loud.plop, (drop.lane - 1.5) * 0.3));
    },
    // 长雨丝没按到底，箫声断掉
    letGo(drop) {
      voices.find(({ holds }) => holds === drop.id)?.stop(0.14);
    },
    // 点空了，只有手指碰到荷叶的一声
    tap(lane) {
      if (mode !== 'audio') return retry();
      keep(desk.play('leaf', context.currentTime, loud.leaf, (lane - 1.5) * 0.3, 0));
    },

    mute(value) {
      muted = value;
      if (desk && mode !== 'still') desk.out.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, 0.02);
    },
    set nudge(value) { nudge = value; },
    get running() { return mode === 'audio' || mode === 'silent'; },
    get cut() { return mode === 'audio' && context.state !== 'running'; } // 正弹着，声音被手机掐断了，例如来了电话
  };
}
