// 伴奏。每小节一个和弦，按弹法拆成一个个音。玩家漏了雨滴，伴奏照样往下走。
// 只算数，不依赖浏览器。play 是用什么响，声音在 synth.js 和 sound.js 里。

// 和弦里的音，比唱名 1 高几个半音，从低到高。多用空五度，听起来才像民乐。根音都放在 1 的上下，换和弦时不会忽高忽低
const chords = {
  1: [0, 7, 12, 16, 19],
  2: [2, 9, 14, 21, 26],
  3: [-8, -1, 4, 11, 16],
  4: [-7, 0, 5, 9, 12],
  5: [-5, 2, 7, 14, 19],
  6: [-3, 4, 9, 12, 16]
};
// 各种乐器弹在什么高度，比旋律高几个半音
const register = { string: -12, bass: -24, pad: -12, bell: 12 };

// at 是第几拍，tone 是和弦里的第几个音，v 是多响。鼓不用 tone
const string = (at, tone, v, lasts = 2) => ({ play: 'string', at, tone, v, lasts });
const bass = (at, v, lasts = 2, tone = 0) => ({ play: 'bass', at, tone, v, lasts });
const pad = (tone, v) => ({ play: 'pad', at: 0, tone, v, lasts: 4 });
const bell = v => ({ play: 'bell', at: 0, tone: 2, v, lasts: 4 });
const hit = (play, v, ...beats) => beats.map(at => ({ play, at, v }));

const drip = [
  bass(0, 0.5, 4), string(0, 0, 0.42), string(1, 1, 0.24), string(2, 2, 0.3), string(3, 3, 0.22),
  ...hit('wood', 0.2, 0), ...hit('wood', 0.1, 1, 2, 3)
];
const flow = [
  bass(0, 0.5), bass(2, 0.36), ...[0, 1, 2, 3, 4, 3, 2, 1].map((tone, i) => string(i / 2, tone, i % 4 ? 0.19 : 0.3)),
  ...hit('wood', 0.16, 1, 3)
];
const drums = [
  ...hit('drum', 0.75, 0, 1.5, 3), ...hit('rim', 0.3, 1, 2, 3.5), ...hit('shaker', 0.12, 0.5, 1.5, 2.5, 3.5),
  bass(0, 0.55, 1.5), bass(1.5, 0.45, 1.5), bass(3, 0.45, 1)
];

// 每种弹法写一小节四拍。写成函数的，参数是这一段里的第几小节、一共几小节
const bands = {
  drip,
  dripMore: [...drip, string(1.5, 2, 0.16), string(2.5, 4, 0.2), string(3.5, 2, 0.16), pad(1, 0.12), bell(0.12)],
  flow,
  flowMore: [...flow, pad(2, 0.1), ...hit('drum', 0.28, 0), ...hit('shaker', 0.07, 0.5, 1.5, 2.5, 3.5)],
  // 前奏：远雷，鼓点越来越近
  gather: bar => bar === 0
    ? [...hit('thunder', 0.7, 0), bass(0, 0.5, 4), ...hit('drum', 0.4, 0, 2), string(2, 2, 0.2)]
    : [bass(0, 0.5, 4), ...hit('drum', 0.5, 0, 1, 2), ...[2.5, 3, 3.25, 3.5, 3.75].map((at, i) => ({ play: 'drum', at, v: 0.35 + i * 0.1 }))],
  storm: [...drums, string(0, 2, 0.24), string(1.5, 3, 0.2), string(2.5, 2, 0.16)],
  stormMore: (bar, bars) => [
    ...drums, string(0, 2, 0.26), string(0.5, 3, 0.16), string(1.5, 4, 0.22), string(2.5, 3, 0.18), string(3, 2, 0.2),
    ...bar === bars - 1 ? hit('drum', 0.5, 3.25, 3.5, 3.75) : [], ...bar % 4 === 0 ? hit('gong', 0.3, 0) : []
  ],
  // 雷雨的中间忽然静下来，只剩远雷和心跳一样的鼓，最后一小节再推上去
  eye: (bar, bars) => [
    bass(0, 0.42, 4), string(0, 1, 0.24), string(1, 2, 0.18), string(2, 3, 0.2), string(3, 4, 0.16), bell(0.12),
    ...bar === 0 ? hit('thunder', 0.9, 0) : [],
    ...bar < bars - 1 ? hit('drum', 0.3, 0, 0.5) : Array.from({ length: 12 }, (_, i) => ({ play: 'drum', at: 1 + i / 4, v: 0.18 + i * 0.05 }))
  ],
  // 雨停了
  clear: bar => [
    bass(0, 0.4, 4), ...[0, 1, 2, 3, 4].map((tone, i) => string(i / 2, tone, 0.24)), bell(0.16), pad(2, 0.12),
    ...bar === 0 ? hit('thunder', 0.25, 0) : []
  ]
};

// parts 是一段一段的 { chords, band, beats, start }，返回每个音 { play, at, midi, v, lasts }，at 是从头数第几拍
export function arrange(parts, tonic) {
  return parts.flatMap(({ chords: written, band, beats, start }) => {
    if (!Object.hasOwn(bands, band)) throw Error(`没有 ${band} 这种伴奏，可以选 ${Object.keys(bands).join('、')}`);
    const bars = written.split('|').map(bar => bar.trim().split(/\s+/));
    return bars.flatMap((names, bar) => {
      const pattern = typeof bands[band] === 'function' ? bands[band](bar, bars.length) : bands[band];
      return pattern.map(({ tone, at, ...rest }) => {
        const name = names[Math.floor(at / 4 * names.length)];
        if (!chords[name]) throw Error(`没有 ${name} 这个和弦`);
        const note = { ...rest, at: start + bar * beats / bars.length + at };
        if (tone === undefined) return note;
        return { ...note, midi: tonic + chords[name][tone] + register[rest.play] };
      });
    });
  });
}
