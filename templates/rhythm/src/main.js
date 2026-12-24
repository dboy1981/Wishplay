// 入口：把曲谱、判定、声音、画面、手和面板接在一起。
import { buildChart } from './chart.js';
import { createHands } from './hands.js';
import { laneAt } from './layout.js';
import { flowersFor, Round, rules } from './round.js';
import { createShell, saved } from './shell.js';
import { songs } from './songs.js';
import { createSound } from './sound.js';
import { createView } from './view.js';

const page = document.documentElement;
const charts = songs.map(buildChart);
const best = saved.get('best') ?? {}; // 每首的最好成绩：{ 曲子编号: { accuracy, combo } }
const learned = saved.get('learned') ?? {}; // 哪些提示已经不用再说

const sound = createSound();
const view = createView(document.getElementById('game'));

let chosen = Math.max(0, songs.findIndex(({ id }) => id === saved.get('song')));
let chart = charts[chosen];
let round = new Round(chart);
let tips = []; // 还没说的提示：{ 曲子第几秒说, 说什么 }
let waiting = 0; // 点了开始，声音还没走起来，等了多久

const now = () => performance.now() / 1000;
const percent = accuracy => `${Math.floor(accuracy * 100)}%`;

// ── 选曲 ── 三张卡片，开始、暂停和结算的面板上都有。点一张就弹那一首

const cards = songs.flatMap(({ id, title, scene, weather, level }, i) => [...document.querySelectorAll('.songs')].map(list => {
  const card = document.createElement('button');
  card.className = 'song';
  card.dataset.do = 'pick';
  card.dataset.song = i;
  card.dataset.weather = weather;
  const add = (kind, text) => card.appendChild(Object.assign(document.createElement('span'), { className: kind, textContent: text }));
  add('name', title);
  if (list.dataset.full !== undefined) {
    add('scene', scene);
    add('level', '●'.repeat(level) + '○'.repeat(songs.length - level)).setAttribute('aria-label', `难度 ${level}`);
    add('best', '');
  }
  list.append(card);
  return { card, id, i };
}));

function choose(i) {
  chosen = (i + songs.length) % songs.length;
  page.dataset.weather = songs[chosen].weather;
  for (const { card, i } of cards) card.setAttribute('aria-pressed', i === chosen);
  view.setWeather(songs[chosen].weather);
  sound.prepare([charts[chosen]]);
}

function showBest() {
  for (const { card, id } of cards) {
    const line = card.querySelector('.best');
    if (line) line.textContent = best[id] ? `${percent(best[id].accuracy)} · ${flowersFor(best[id].accuracy)} 朵` : '还没弹过';
  }
}

// 面板上用方向键挑：开始画面换曲子，别的面板在按钮之间走
addEventListener('keydown', event => {
  const way = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.code];
  const panel = document.querySelector('dialog[open]');
  if (!way || !panel) return;
  event.preventDefault();
  if (shell.phase === 'ready') {
    choose(chosen + way);
    panel.querySelector(`[data-song="${chosen}"]`).focus();
  } else {
    const buttons = [...panel.querySelectorAll('button:not(:disabled)')];
    buttons[(buttons.indexOf(document.activeElement) + way + buttons.length) % buttons.length]?.focus();
  }
});

// ── 声音和画面对不对得齐 ──
let nudge = 0; // 毫秒。声音比画面晚，就是正的
function setNudge(value) {
  nudge = Math.max(-300, Math.min(300, Math.round(value)));
  saved.set('nudge', nudge);
  sound.nudge = nudge / 1000;
  shell.show({ nudge: `${nudge > 0 ? '+' : ''}${nudge} 毫秒` });
}

// ── 一局 ──

const shell = createShell({
  start() {
    chart = charts[chosen];
    round = new Round(chart);
    tips = tipsFor(chart);
    waiting = 0;
    saved.set('song', chart.song.id);
    view.start(chart, round.drops);
    sound.start(chart);
  },
  pause() {
    round.letGo(); // 正按着的长雨丝就算按到底了，停下来不该吃亏
    for (const lane of [0, 1, 2, 3]) view.letGo(lane);
    sound.pause();
  },
  // 退回去一点再开始，让玩家听着伴奏找回拍子
  resume() {
    waiting = 0;
    sound.resume(1.8, round.drops.filter(({ grade }) => grade && grade !== 'missed'));
  },
  mute: value => sound.mute(value),

  // 下面几个是这个游戏自己的按钮：曲子卡片、加减号、“帮我对齐”
  pick(card) {
    choose(Number(card.dataset.song));
    shell.start();
  },
  nudge(button) { setNudge(nudge + Number(button.value)); },
  align(button) {
    setNudge(nudge + round.drift * 1000);
    button.disabled = true;
    document.querySelector('#won button').focus(); // 用键盘的人，接着按回车就能再弹
    shell.show({ drift: '好了，下一首会准一些。' });
  }
});

// 第一次遇到一种雨滴，在它落下来的时候说一句怎么点。做到过一次就不再说
function tipsFor({ drops, song }) {
  const keys = page.dataset.input === 'keys';
  const first = (name, test, text) => {
    const drop = !learned[name] && drops.find(test);
    return drop ? [{ time: drop.time - song.fall - 0.2, text }] : [];
  };
  return [
    ...first('tap', () => true, keys ? '雨滴落进叶心的圈里，就按那片叶子上的字母' : '雨滴落进叶心的圈里，就点那一片'),
    ...first('hold', ({ until }) => until, '长长的雨丝要按住，流完再松手'),
    ...first('pair', ({ pair }) => pair, '两滴连着一根丝，就两片一起点')
  ].sort((a, b) => a.time - b.time);
}
function learn(name) {
  if (learned[name]) return;
  learned[name] = true;
  saved.set('learned', learned);
}

createHands({
  surface: document.getElementById('game'),
  laneAt: x => laneAt(view.layout, x),
  playing: () => shell.phase === 'playing',
  press(lane, at) {
    const hit = round.press(lane, sound.time(at));
    if (!hit) {
      sound.tap(lane);
      view.touch(lane, now());
      return;
    }
    sound.pluck(hit.drop);
    view.hit(hit.drop, now(), round.combo % 25 === 0);
    if (round.combo > 3) learn('tap');
    if (hit.drop.pair) learn('pair');
  },
  release(lane, at) {
    const end = round.release(lane, sound.time(at));
    view.letGo(lane);
    if (end?.kind !== 'broken') return;
    sound.letGo(end.drop);
    view.miss(lane, now(), end.drop.grade === 'missed' ? '漏' : '早');
  }
});

function finish() {
  const { id, title } = chart.song;
  const { accuracy, bestCombo, counts: { perfect, good, missed }, drift } = round;
  const before = best[id];
  const record = !before || accuracy > before.accuracy;
  if (record) best[id] = { accuracy, combo: bestCombo };
  saved.set('best', best);
  showBest();
  sound.rest();
  const count = flowersFor(accuracy);
  document.querySelectorAll('#won .bloom').forEach((flower, i) => flower.classList.toggle('open', i < count));
  const off = Math.round(drift * 1000);
  const align = document.querySelector('[data-do="align"]');
  align.disabled = false;
  document.querySelector('#won .align').hidden = Math.abs(off) < 25;
  choose(chosen); // 面板上把这一首标出来
  shell.over('won', {
    title, flowers: `开了${'一二三四五'[count - 1]}朵荷花`, accuracy: percent(accuracy), longest: bestCombo, perfect, good, missed,
    best: record ? (before ? `比上次好，原来是 ${percent(before.accuracy)}` : '第一次弹完这一首') : `最好的一次 ${percent(before.accuracy)}`,
    drift: `你平均点${off > 0 ? '晚' : '早'}了\u00a0${Math.abs(off)}\u00a0毫秒，${off > 120 ? '多半是蓝牙耳机慢了。外放更跟手。' : '也可能是声音没对齐。'}`
  });
}

let last = now();
function frame() {
  requestAnimationFrame(frame);
  const at = now();
  const step = Math.min(0.1, at - last);
  last = at;
  sound.update();
  const time = sound.time();
  const playing = shell.phase === 'playing';
  if (playing && sound.cut) document.querySelector('[data-do="pause"]').click(); // 听不见就停下来等，别让曲子自己走完
  else if (playing) {
    for (const { kind, drop } of round.step(time)) {
      if (kind === 'missed') view.miss(drop.lane, at, '漏');
      if (kind === 'kept') {
        view.letGo(drop.lane);
        learn('hold');
      }
    }
    view.grow(round.points / round.drops.length);
    shell.show({ combo: round.combo, accuracy: round.bestCombo ? percent(round.accuracy) : '—' }); // 一滴都没点中的时候，不急着说 0%
    if (tips[0]?.time <= time) shell.say(tips.shift().text, 4.5);
    if (!sound.running && waiting < 0.6 && (waiting += step) >= 0.6) shell.say('正在调弦，马上就好'); // 慢一点的手机，声音还没算完
  }
  view.draw({ now: at, time, step, combo: round.combo, keys: page.dataset.input === 'keys' });
  if (shell.phase === 'playing' && time > chart.length) finish();
}

showBest();
setNudge(saved.get('nudge') ?? 0);
choose(chosen);
requestAnimationFrame(frame);
shell.ready();
document.fonts.load('30px brush', '荷塘').then(view.repaint, () => {}); // 荷叶上盖的印要用毛笔字体画，载入以后重画一遍
sound.prepare([charts[chosen], ...charts]); // 趁玩家还在看开始画面，把要用的声音先算好

// 给智能体和自动玩家看的：曲子走到哪里，接下来的雨滴什么时候落在哪一片
window.__GAME__ = {
  api: 1,
  state: () => ({
    phase: shell.phase,
    song: (shell.phase === 'ready' ? charts[chosen] : chart).song.id,
    moving: sound.running, // 曲子在走。刚点开始、刚接着弹的那一小会儿还没走起来
    seconds: sound.time(),
    length: chart.length,
    lanes: view.layout.lanes, // 四片荷叶的中心在屏幕上的哪里
    line: view.layout.line,
    next: round.drops.filter(({ state }) => state === 'falling').slice(0, 12).map(({ id, time, lane, until }) => ({ id, time, lane, hold: until ? until - time : 0 })),
    score: Math.round(round.points * 100),
    accuracy: round.accuracy,
    combo: round.combo,
    bestCombo: round.bestCombo,
    ...round.counts,
    drift: Math.round(round.drift * 1000), // 平均早了（负的）还是晚了多少毫秒
    judged: round.judged,
    total: round.drops.length,
    flowers: flowersFor(round.accuracy),
    done: shell.phase === 'over'
  }),
  rules
};
