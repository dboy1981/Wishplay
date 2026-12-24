// 不开浏览器，用同一份规则把一局跑完，看几种打法各能守到第几波。改了 src/balance.js 以后跑一遍：
//   node tests/simulate.mjs          每种打法跑 40 局
//   node tests/simulate.mjs 200      跑 200 局
import { towers, waves } from '../src/balance.js';
import { roadLength } from '../src/map.js';
import { Siege } from '../src/rules.js';
import { plan } from './bot.js';

const rounds = Number(process.argv[2]) || 40;
const kinds = Object.keys(towers);
const best = [4, 7, 2, 8, 1, 0, 9, 10, 6, 5]; // 石台从好到差

// 有年兽快进村，或者挤成一堆的时候敲钟
function ringWell(game) {
  const near = game.beasts.filter(beast => beast.distance > roadLength - 6);
  if (near.length >= 2 || near.some(beast => beast.kind === 'boss')) game.ring();
}

// 照着单子一样一样来，钱够了才做下一样。[哪座石台, 摆什么]，已经摆了就是升级
const follow = todo => () => {
  const list = [...todo];
  return game => {
    ringWell(game);
    while (list.length) {
      const [pad, kind] = list[0];
      const spot = game.spots[pad];
      if (!(spot.kind ? game.upgrade(spot) : game.build(spot, kind))) return;
      list.shift();
    }
  };
};

// 知道要搭配，但是位置随便挑：大约四座爆竹、三座烟花、两座灯笼、两座铜锣，先摆开再升级
function casual(random) {
  const pick = list => list[Math.floor(random() * list.length)];
  const share = { cracker: 4, rocket: 3, lantern: 2, gong: 2 };
  let goal = null;
  return game => {
    ringWell(game);
    const used = game.spots.filter(spot => spot.kind);
    const free = game.spots.filter(spot => !spot.kind);
    if (!goal) {
      const lack = kind => used.filter(spot => spot.kind === kind).length / share[kind];
      const low = used.filter(spot => spot.level < 3).sort((a, b) => a.level - b.level);
      if (free.length && used.length < 4 + game.wave * 0.7) goal = [pick(free), kinds.reduce((a, b) => lack(b) < lack(a) ? b : a)];
      else if (low.length) goal = [pick(low.filter(spot => spot.level === low[0].level))];
      else if (free.length) goal = [pick(free), 'rocket'];
      else return;
    }
    const [spot, kind] = goal;
    if (spot.kind ? game.upgrade(spot) : game.build(spot, kind)) goal = null;
  };
}

// 只摆一种：先占好位置，再一座座升满
const only = kind => follow([
  ...best.map(pad => [pad, kind]),
  ...best.flatMap(pad => [[pad], [pad]])
]);

// 随手乱摆：想到哪里点哪里
function careless(random) {
  let next = 0;
  return game => {
    if (game.time < next) return;
    next = game.time + 1 + random() * 4;
    if (random() < 0.08) game.ring();
    const spot = game.spots[Math.floor(random() * game.spots.length)];
    if (spot.kind) game.upgrade(spot);
    else game.build(spot, kinds[Math.floor(random() * kinds.length)]);
  };
}

export const ways = {
  '搭配，位置挑好': follow(plan), '搭配，位置随意': () => casual(Math.random),
  '只摆爆竹': only('cracker'), '只摆灯笼': only('lantern'), '只摆铜锣': only('gong'), '只摆烟花': only('rocket'),
  '随手乱摆': () => careless(Math.random),
  '什么都不摆': () => () => {}
};

export function run(way, seed) {
  const game = new Siege(seed);
  const think = way();
  for (let i = 0; !game.over; i += 1) {
    if (i % 15 === 0) think(game); // 一秒想四次
    game.step();
    game.take();
  }
  return game;
}

if (import.meta.filename === process.argv[1]) {
  const middle = list => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
  const row = cells => console.log(cells.map((cell, i) => `${cell}`.padEnd(i ? 14 : 12, i ? ' ' : '　')).join(''));
  row(['打法', '守住几成', '守到第几波', '剩几个福', '用了几秒']);
  for (const [name, way] of Object.entries(ways)) {
    const games = Array.from({ length: rounds }, (_, i) => run(way, i * 7919 + 1));
    const won = games.filter(game => game.over === 'won');
    row([
      name, `${Math.round(won.length / rounds * 100)}%`,
      `${middle(games.map(game => game.wave))}/${waves.length}`,
      won.length ? `${Math.min(...won.map(game => game.fu))}–${Math.max(...won.map(game => game.fu))}，多数 ${middle(won.map(game => game.fu))}` : '—',
      Math.round(middle(games.map(game => game.time)))
    ]);
  }
}
