// 把 songs.js 里的简谱换成雨滴：几秒落在哪片荷叶、响哪几个音、要不要按住。
// 只算数，不依赖浏览器，可以在 Node.js 里直接导入。写错了就报错，说出是哪一首第几句第几小节。
import { arrange } from './band.js';

const meter = 4; // 一小节四拍
const steps = [0, 2, 4, 5, 7, 9, 11]; // 1 到 7 各比 1 高几个半音
const lead = 0.4; // 开头多留一点，等声音完全打开
const tail = 2.6; // 最后一个音以后，留给余音的时间

const count = (text, char) => text.split(char).length - 1;

function readNote(text) {
  const [, name, octave, short, dot, hold] = /^([0-7])([',]*)([_=]*)(\.?)(~?)$/.exec(text) ?? [];
  if (!name) return null;
  return {
    pitch: name === '0' ? null : steps[name - 1] + 12 * (count(octave, "'") - count(octave, ',')),
    beats: (dot ? 1.5 : 1) / 2 ** (count(short, '_') + 2 * count(short, '=')),
    hold: Boolean(hold)
  };
}

// 读一行谱，返回每一次要点的地方。beat 是从这一句开头数的第几拍
function readNotes(text, where) {
  const taps = [];
  let beat = 0;
  let bar = 1;
  let barStart = 0;
  let open = null; // 正在读的括号
  const fail = message => { throw Error(`${where}第 ${bar} 小节：${message}`); };
  const endBar = () => {
    if (Math.abs(beat - barStart - meter) > 1e-6) fail(`一共 ${beat - barStart} 拍，要凑满 ${meter} 拍`);
    barStart = beat;
    bar += 1;
  };
  for (const word of text.replace(/[()<>|]/g, ' $& ').trim().split(/\s+/)) {
    if (word === '|') {
      if (open) fail('括号没有写完');
      endBar();
    } else if (word === '(' || word === '<') {
      if (open) fail('括号里面不能再套括号');
      open = { beat, beats: 0, notes: [], together: word === '<', hold: false };
    } else if (word === ')' || word === '>') {
      if (!open?.notes.length) fail(`多了一个 ${word}`);
      if (open.together) beat += open.beats;
      taps.push(open);
      open = null;
    } else if (word === '-') {
      if (open || !taps.length) fail('- 前面要有一个音');
      const last = taps.at(-1);
      last.beats += 1;
      last.notes.at(-1).beats += 1;
      beat += 1;
    } else {
      const note = readNote(word) ?? fail(`看不懂 ${word}`);
      const { hold, ...sound } = note;
      if (open) {
        if (sound.pitch === null) fail('括号里不能停');
        open.notes.push({ ...sound, after: open.together ? 0 : beat - open.beat });
        open.beats = open.together ? sound.beats : open.beats + sound.beats;
        if (!open.together) beat += sound.beats;
      } else {
        taps.push({ beat, beats: sound.beats, notes: [{ ...sound, after: 0 }], together: false, hold });
        beat += sound.beats;
      }
    }
  }
  if (beat > barStart) endBar();
  return { beats: beat, taps: taps.filter(({ notes }) => notes[0].pitch !== null) };
}

// 把一行谱和落在哪片荷叶、写什么字对上
function readVoice({ notes, lanes, words }, where) {
  const { beats, taps } = readNotes(notes, where);
  const places = lanes.replace(/\s/g, '');
  const needed = taps.reduce((sum, { notes, together }) => sum + (together ? notes.length : 1), 0);
  if (!/^[1-4]*$/.test(places)) throw Error(`${where}lanes 只能写 1 到 4`);
  if (places.length !== needed) throw Error(`${where}有 ${needed} 滴雨，lanes 写了 ${places.length} 个`);
  // 每个字在第几行第几个
  const letters = [];
  const rows = [];
  for (const row of (words ?? '').replace(/\s/g, '').split('/')) {
    let column = 0;
    for (const word of row) letters.push(word === '·' ? null : { word, row: rows.length, column: column++ });
    rows.push(column);
  }
  if (words && letters.length !== taps.length) throw Error(`${where}要点 ${taps.length} 次，words 写了 ${letters.length} 个字`);
  let next = 0;
  const drops = taps.flatMap(({ beat, beats, notes, together, hold }, i) =>
    (together ? notes.map(note => [note]) : [notes]).map((notes, j) => ({
      beat, notes, lane: places[next++] - 1, holds: hold ? beats : 0, letter: (!j && letters[i]) || null
    })));
  return { beats, drops, rows: rows.filter(Boolean) };
}

// 一首曲子要用到的全部数据。时间都是秒，从曲子开头算起
export function buildChart(song) {
  const beat = 60 / song.tempo;
  const introBeats = song.intro.split('|').length * meter;
  const drops = [];
  const verses = []; // 一句一句的字，rows 是每一行有几个字。点中一滴，纸上就显出一个
  const parts = [{ chords: song.intro, band: song.band, beats: introBeats, start: 0 }];
  let start = introBeats;
  song.lines.forEach((line, i) => {
    const where = `《${song.title}》第 ${i + 1} 句`;
    const voices = [readVoice(line, where)];
    if (line.left) voices.push(readVoice(line.left, `${where}的 left `));
    const { beats } = voices[0];
    for (const voice of voices) if (voice.beats !== beats) throw Error(`${where}：left 有 ${voice.beats / meter} 小节，notes 有 ${beats / meter} 小节`);
    if (line.chords.split('|').length !== beats / meter) throw Error(`${where}：chords 有 ${line.chords.split('|').length} 小节，notes 有 ${beats / meter} 小节`);

    const { rows } = voices[0];
    if (rows.length) verses.push({ rows, from: lead + start * beat, to: lead + (start + beats) * beat });
    for (const drop of voices.flatMap(({ drops }) => drops)) {
      const time = lead + (start + drop.beat) * beat;
      drops.push({
        time, lane: drop.lane,
        until: drop.holds ? time + drop.holds * beat - 0.08 : null, // 长雨丝断在下一个音前面一点，好腾出手
        notes: drop.notes.map(({ pitch, after, beats }) => ({ midi: song.tonic + pitch, after: after * beat, lasts: beats * beat })),
        letter: drop.letter && { ...drop.letter, verse: verses.length - 1 }
      });
    }
    parts.push({ chords: line.chords, band: line.band ?? song.band, beats, start });
    start += beats;
  });
  drops.sort((a, b) => a.time - b.time || a.lane - b.lane);
  drops.forEach((drop, id) => { drop.id = id; });
  drops.forEach((drop, i) => { drop.pair = drops[i + 1]?.time - drop.time < 0.01 ? i + 1 : null; }); // 两滴一起落，画的时候连起来
  return {
    song, beat, drops, verses,
    firstBeat: lead,
    band: arrange(parts, song.tonic).map(({ at, lasts, ...rest }) => ({ ...rest, time: lead + at * beat, lasts: (lasts ?? 1) * beat })).sort((a, b) => a.time - b.time),
    end: lead + start * beat, // 最后一小节结束
    length: lead + start * beat + tail
  };
}

// 手指来不来得及。返回看着别扭的地方，没有就是空的
export function checkChart({ song, drops }) {
  const problems = [];
  const say = (drop, text) => problems.push(`《${song.title}》${drop.time.toFixed(2)} 秒，第 ${drop.lane + 1} 片荷叶：${text}`);
  drops.forEach((drop, i) => {
    const before = drops.slice(0, i).filter(({ lane }) => lane === drop.lane).at(-1);
    const gap = before && drop.time - (before.until ?? before.time);
    if (before && gap < (before.until ? 0.1 : 0.2)) say(drop, `离上一滴只有 ${Math.round(gap * 1000)} 毫秒`);
    if (drop.until && drop.until - drop.time < 0.4) say(drop, '长雨丝太短，不用按住');
    const fingers = drops.filter(other => other.time <= drop.time + 0.01 && (other.until ?? other.time) >= drop.time - 0.01);
    if (fingers.length > 2) say(drop, `要同时用 ${fingers.length} 根手指`);
  });
  return problems;
}
