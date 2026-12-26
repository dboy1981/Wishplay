// 音效。浏览器要等玩家点过一下才让出声，所以开始玩的时候才真正打开。
const clips = {}; // 解码好的声音
let context;
let output; // 总音量
let steps; // 走路声的音量。它一直在循环，走的时候才听得见
let muted = false;

export const sound = {
  async load(names) {
    const decoder = new OfflineAudioContext(1, 1, 44100);
    await Promise.all(names.map(async name => {
      const file = await fetch(`assets/sounds/${name}.wav`);
      if (!file.ok) throw Error(`没能载入 ${name}.wav`);
      clips[name] = await decoder.decodeAudioData(await file.arrayBuffer());
    }));
  },

  // 玩家点了开始或继续的时候调用。手机切出去再回来，也要重新叫醒
  open() {
    if (!context) {
      context = new AudioContext();
      output = new GainNode(context, { gain: muted ? 0 : 1 });
      output.connect(context.destination);
      steps = this.play('walking', { volume: 0, loop: true });
    }
    context.resume();
  },

  mute(on) {
    muted = on;
    if (output) output.gain.value = on ? 0 : 1;
  },

  // 响一次。pitch 是音高，加 1 就高半个音；after 是过几秒再响
  play(name, { volume = 1, pitch = 0, after = 0, loop = false } = {}) {
    const source = new AudioBufferSourceNode(context, { buffer: clips[name], playbackRate: 2 ** (pitch / 12), loop });
    const level = new GainNode(context, { gain: volume });
    source.connect(level).connect(output);
    source.start(context.currentTime + after);
    return level.gain;
  },

  walk(on) {
    steps?.setTargetAtTime(on ? 1 : 0, context.currentTime, 0.03);
  }
};
