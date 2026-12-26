// 不用浏览器的核对：曲谱写得对不对、手指来不来得及、判定和计分对不对、每个音准不准、毛笔字体里字够不够。
// 改了曲子、规则或音色，就运行 node tests/check.mjs。写错的曲谱会说出是哪一首第几句第几小节。
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { buildChart, checkChart } from '../src/chart.js';
import { flowersFor, Round, rules } from '../src/round.js';
import { songs } from '../src/songs.js';
import { flute, pitch, zither } from '../src/synth.js';

let failed = false;
function report(title, problems) {
  failed ||= problems.length > 0;
  console.log(`${problems.length ? '✗' : '✓'} ${title}`);
  for (const problem of problems.slice(0, 12)) console.log(`    ${problem}`);
}
const near = (value, goal, room = 0.006) => Math.abs(value - goal) <= room;

// ── 曲谱 ──
const charts = songs.map(song => {
  try {
    const chart = buildChart(song);
    const { drops, length } = chart;
    const both = drops.filter(({ pair }) => pair).length;
    const long = drops.filter(({ until }) => until).length;
    report(`《${song.title}》${Math.round(length)} 秒，${drops.length} 滴，其中长雨丝 ${long} 条，两滴一起落 ${both} 次`, checkChart(chart));
    return chart;
  } catch (error) {
    report(`《${song.title}》`, [error.message]);
    return null;
  }
}).filter(Boolean);

// ── 判定和计分 ── 照谱面弹一遍，每一下都偏 off 秒。skip 说哪几滴不弹，early 是长雨丝提前几秒松手
function perform(chart, { off = 0, skip = () => false, early = 0, shake = 0 } = {}) {
  const round = new Round(chart);
  const actions = chart.drops.flatMap((drop, i) => {
    if (skip(i)) return [];
    const at = drop.time + off + (i * 7 % 11 - 5) / 5 * shake; // shake 是手有多抖，每一滴都不一样
    return [{ at, lane: drop.lane, press: true }, { at: drop.until ? drop.until - early : at + 0.05, lane: drop.lane }];
  }).sort((a, b) => a.at - b.at);
  for (const { at, lane, press } of actions) {
    round.step(at);
    if (press) round.press(lane, at);
    else round.release(lane, at);
  }
  round.step(chart.length);
  return round;
}
for (const chart of charts) {
  const total = chart.drops.length;
  const problems = [];
  const expect = (what, round, accuracy, combo) => {
    if (round.judged !== total) problems.push(`${what}：${total} 滴里只判了 ${round.judged} 滴`);
    if (!near(round.accuracy, accuracy)) problems.push(`${what}：准确率 ${round.accuracy.toFixed(3)}，应该是 ${accuracy.toFixed(3)}`);
    if (round.bestCombo !== combo) problems.push(`${what}：最长连击 ${round.bestCombo}，应该是 ${combo}`);
  };
  expect('每一下都准', perform(chart), 1, total);
  expect('每一下晚 40 毫秒', perform(chart, { off: 0.04 }), 1, total);
  expect('每一下早 90 毫秒', perform(chart, { off: -0.09 }), rules.worth.good, total);
  expect('一下都不弹', perform(chart, { skip: () => true }), 0, 0);
  // 漏掉的那滴要等过了才算，要是有一滴和它一起落，那一滴会先接在连击后面，所以有时是 5
  const beside = chart.drops.some(({ pair }, i) => pair && i % 5 === 4 && chart.drops[i + 1]?.time === chart.drops[i].time);
  expect('每五滴漏一滴', perform(chart, { skip: i => i % 5 === 4 }), 1 - Math.floor(total / 5) / total, beside ? 5 : 4);
  if (chart.drops.some(({ until }) => until)) {
    const round = perform(chart, { early: 0.3 });
    if (round.accuracy >= 1 || round.bestCombo === total) problems.push('长雨丝提前松手，应该断连击、扣分');
  }
  // 声音没对齐，要看得出差多少。蓝牙耳机晚 0.2 秒以上的时候，几乎一滴也点不中，也要看得出来
  for (const off of [-0.15, -0.04, 0, 0.04, 0.09, 0.2, 0.28]) {
    const { drift } = perform(chart, { off, shake: 0.045, skip: i => i % 6 === 5 });
    if (!near(drift, off, 0.015)) problems.push(`整体偏 ${off * 1000} 毫秒，算成了 ${Math.round(drift * 1000)} 毫秒`);
  }
  report(`《${chart.song.title}》的判定、计分和对齐`, problems);
}
report('准到多少开几朵', [[1, 5], [0.95, 5], [0.94, 4], [0.85, 4], [0.7, 3], [0.5, 2], [0.2, 1]].filter(([accuracy, count]) => flowersFor(accuracy) !== count).map(([accuracy, count]) => `${accuracy * 100}% 应该开 ${count} 朵，现在是 ${flowersFor(accuracy)} 朵`));

// ── 音准 ── 在声音里找每隔多久重复一次，换算成音高，和谱面比。一个半音是 100 音分，差 5 音分以内听不出来
const rate = 48000;
function cents(sound, from, midi) {
  const start = Math.round(from * rate);
  const count = Math.round(0.08 * rate);
  const guess = rate / pitch(midi);
  const alike = lag => {
    let [both, a, b] = [0, 0, 0];
    for (let i = start; i < start + count; i += 1) {
      both += sound[i] * sound[i + lag];
      a += sound[i] ** 2;
      b += sound[i + lag] ** 2;
    }
    return both / Math.sqrt(a * b);
  };
  let best = Math.floor(guess * 0.8);
  for (let lag = best; lag <= guess * 1.25; lag += 1) if (alike(lag) > alike(best)) best = lag;
  const [left, middle, right] = [alike(best - 1), alike(best), alike(best + 1)];
  return 1200 * Math.log2(guess / (best + (left - right) / (2 * (left - 2 * middle + right))));
}
const wrong = [];
const heard = new Set();
for (const { drops, song } of charts) {
  for (const { notes, until } of drops) {
    const name = JSON.stringify(notes.map(({ midi, after }) => [midi, after]));
    if (!heard.has(name)) {
      heard.add(name);
      const sound = zither(rate, notes);
      for (const { midi, after } of notes) {
        const off = cents(sound, after + 0.12, midi);
        if (Math.abs(off) > 5) wrong.push(`《${song.title}》拨弦 ${midi}：差 ${off.toFixed(1)} 音分`);
      }
    }
    if (until && !heard.has(notes[0].midi)) {
      heard.add(notes[0].midi);
      const off = cents(flute(rate, notes[0].midi, 1), 0.2, notes[0].midi);
      if (Math.abs(off) > 5) wrong.push(`《${song.title}》箫 ${notes[0].midi}：差 ${off.toFixed(1)} 音分`);
    }
  }
}
report(`${heard.size} 种音都准，差不到 5 音分`, wrong);

// ── 毛笔字 ── 字体里只留了用到的字。加了新字要重新取一次，不然那几个字会换成系统自带的楷体
const title = /<h1>(.*?)<\/h1>/.exec(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))[1];
const written = '荷塘妙早晚漏歇一会儿开了二三四五朵花'; // 印章、判定和面板标题上的字
const sung = songs.map(({ title, from, lines }) => title + from + lines.map(({ words }) => words).join('')).join('');
const needed = [...new Set((title + written + sung).match(/\p{Script=Han}/gu))]; // 字母和数字用系统的字体就行
function lettersIn(woff) {
  const u16 = (data, at) => data.readUInt16BE(at);
  const at = Array.from({ length: u16(woff, 12) }, (_, i) => 44 + i * 20).find(at => woff.toString('latin1', at, at + 4) === 'cmap');
  const [start, packed, full] = [4, 8, 12].map(offset => woff.readUInt32BE(at + offset));
  const raw = woff.subarray(start, start + packed);
  const cmap = packed < full ? inflateSync(raw) : raw;
  const letters = new Set();
  for (let i = 0; i < u16(cmap, 2); i += 1) {
    const table = cmap.subarray(cmap.readUInt32BE(8 + i * 8));
    if (u16(table, 0) !== 4) continue; // 汉字都在第 4 种格式的表里：一段一段连着的编号
    const count = u16(table, 6) / 2;
    for (let j = 0; j < count; j += 1) {
      for (let code = u16(table, 16 + (count + j) * 2); code <= u16(table, 14 + j * 2) && code < 0xffff; code += 1) letters.add(String.fromCharCode(code));
    }
  }
  return letters;
}
const letters = lettersIn(readFileSync(new URL('../assets/brush.woff', import.meta.url)));
const lacking = needed.filter(letter => !letters.has(letter));
report(`毛笔字体里的字够用，一共要写 ${needed.length} 个`, lacking.length ? [`缺 ${lacking.join('')}。照 AGENTS.md 里“毛笔字”那一段重新取，要留下的字是：`, needed.join('')] : []);

process.exitCode = failed ? 1 : 0;
