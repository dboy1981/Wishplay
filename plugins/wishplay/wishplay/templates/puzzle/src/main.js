// 入口：把操作、面板、规则、画面和声音接在一起。
// 规则在 garden.js，关卡在 levels.js，画面在 view.js，声音在 sound.js。
import { Garden, dx, dy } from './garden.js';
import { createInput } from './input.js';
import { chapters, levels } from './levels.js';
import { createShell, saved } from './shell.js';
import { solve } from './solver.js';
import { sound } from './sound.js';
import { View } from './view.js';

const stage = document.getElementById('game');
const page = document.documentElement;
const done = saved.get('steps') ?? {}; // 每一关最少走过几步，用关卡的名字记
const solved = () => levels.filter(({ name }) => done[name]).length;
const isOpen = at => at < solved() + 3; // 卡住的时候可以先跳过两关

let at = Math.max(0, levels.findIndex(({ name }) => !done[name])); // 现在是第几关，从 0 数起
let next = at; // 按了开始以后玩哪一关
let garden;
let walk = []; // 点了草地以后，还要走的几步
let bloomed = 0; // 开了几朵，用来定声音的高低
let ending = 0; // 花全开以后过了多久，0 是还没有

// 四周留给字和按钮的地方，园子放在剩下的地方正中间
function room() {
  const box = selector => document.querySelector(selector).getBoundingClientRect();
  const { clientWidth: width, clientHeight: height } = stage;
  const tools = box('#tools');
  if (!tools.width) { // 开始画面：标题和按钮的中间；横着拿手机时，它们在左边，园子在右边
    const [title, buttons] = [box('#start > div'), box('#start > div:last-child')];
    if (buttons.top - title.bottom < 60) return { top: 14, right: 14, bottom: 14, left: Math.max(title.right, buttons.right) + 14 };
    return { top: title.bottom + 14, right: 14, bottom: height - buttons.top + 14, left: 14 };
  }
  if (tools.height > tools.width) { // 横着拿手机：按钮在右边一列，提示在左边
    const side = width - tools.left + 12;
    return { top: box('#hud').bottom - 34, right: side, bottom: 12, left: side };
  }
  return { top: box('#hud').bottom + (width < 560 ? 72 : 50), right: 12, bottom: height - tools.top + 14, left: 12 };
}
const view = new View(stage, room);

function load(index) {
  at = next = index;
  garden = new Garden(levels[at].rows);
  walk = [];
  bloomed = ending = 0;
  view.show(garden);
  shell.show({ level: at + 1, name: levels[at].name, steps: 0 });
}

// 走一步
function step(to) {
  if (ending) return;
  const event = garden.step(to);
  if (!event) {
    walk = [];
    view.bump(to);
    sound.play('bump');
    return;
  }
  view.moved(to, event);
  sound.play(event);
  shell.show({ steps: garden.steps });
  if (!garden.won) return;
  ending = 0.001;
  input.enable(false);
}

// 点了画面上的一点：旁边的格子就走一步，远处的草地就自己走过去
function tap(x, y) {
  const goal = view.cellAt(x, y);
  const { rabbit } = garden;
  const beside = dx.findIndex((stepX, i) => rabbit.x + stepX === goal.x && rabbit.y + dy[i] === goal.y);
  if (beside >= 0) {
    walk = [];
    step(beside);
    return;
  }
  walk = findWay(goal) ?? [];
}

// 不碰镜子，怎么走到那一格
function findWay(goal) {
  const seen = new Map([[`${garden.rabbit.x},${garden.rabbit.y}`, []]]);
  for (const [key, path] of seen) {
    const [x, y] = key.split(',').map(Number);
    if (x === goal.x && y === goal.y) return path;
    for (let to = 0; to < 4; to += 1) {
      const [toX, toY] = [x + dx[to], y + dy[to]];
      if (garden.isFree(toX, toY) && !garden.mirrorAt(toX, toY) && !seen.has(`${toX},${toY}`)) seen.set(`${toX},${toY}`, [...path, to]);
    }
  }
  return null;
}

const input = createInput({
  zone: stage,
  step(to) {
    walk = [];
    step(to);
  },
  tap
});

function begin() {
  load(next);
  sound.open();
  input.enable(true);
  shell.say(levels[at].tip ?? `第 ${at + 1} 关 · ${levels[at].name}`, levels[at].tip ? 7 : 2.5);
}

const shell = createShell({
  start: begin,
  pause() {
    input.enable(false);
    sound.rest();
    walk = [];
  },
  resume() {
    sound.open();
    input.enable(true);
  },
  mute: on => sound.mute(on),
  undo() {
    if (shell.phase !== 'playing' || ending || !garden.undo()) return;
    walk = [];
    view.moved();
    sound.play('undo');
    shell.show({ steps: garden.steps });
  },
  again() {
    if (shell.phase !== 'playing' || ending || !garden.steps) return;
    load(at);
    sound.play('undo');
  },
  hint() {
    if (shell.phase !== 'playing' || ending) return;
    const { path } = solve(garden, 600_000);
    if (!path) {
      shell.say('有镜子推到死角了，撤销几步再试');
      return;
    }
    walk = [];
    view.hint = path[0];
    sound.play('hint');
  },
  replay() {
    next = at;
    shell.start();
  },
  levels() {
    listLevels();
    shell.sheet('levels');
    document.querySelector('#levels [aria-current]')?.focus();
  },
  pick(button) {
    next = Number(button.dataset.level);
    shell.start();
  }
});

addEventListener('keydown', event => {
  if (event.repeat && event.code !== 'KeyZ' || event.ctrlKey || event.metaKey || event.altKey) return;
  const name = { KeyZ: 'undo', Backspace: 'undo', KeyR: 'again', KeyH: 'hint' }[event.code];
  if (name && shell.phase === 'playing') document.querySelector(`#tools [data-do="${name}"]`).click();
});

// 走得越省，月亮越圆：3 是满月，2 是弦月，1 是月牙
const moonOf = (steps, least) => !steps ? 0 : steps <= least ? 3 : steps <= least * 1.5 ? 2 : 1;

function listLevels() {
  const list = document.querySelector('#levels .list');
  list.replaceChildren(...chapters.map(({ name, from, to }) => {
    const part = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = name;
    const grid = document.createElement('div');
    for (let i = from; i < to; i += 1) {
      const button = document.createElement('button');
      const moon = moonOf(done[levels[i].name], levels[i].least);
      Object.assign(button.dataset, { do: 'pick', level: i, moon });
      button.disabled = !isOpen(i);
      button.textContent = i + 1;
      button.setAttribute('aria-label', `第 ${i + 1} 关 ${levels[i].name}，${['还没有过', '月牙', '弦月', '满月'][moon]}`);
      if (i === at) button.setAttribute('aria-current', 'true');
      grid.append(button);
    }
    part.append(title, grid);
    return part;
  }));
}

// 选关时用方向键换一关
document.getElementById('levels').addEventListener('keydown', event => {
  const buttons = [...document.querySelectorAll('#levels .list button:not(:disabled)')];
  const now = buttons.indexOf(document.activeElement);
  const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[event.code];
  if (!move || now < 0) return;
  event.preventDefault();
  buttons[Math.min(buttons.length - 1, Math.max(0, now + move))].focus();
});

function finish() {
  const { name, least } = levels[at];
  const { steps } = garden;
  const before = done[name];
  if (!before || steps < before) {
    done[name] = steps;
    saved.set('steps', done);
  }
  const last = at === levels.length - 1;
  next = last ? 0 : at + 1;
  const moon = moonOf(steps, least);
  page.dataset.moon = moon;
  const full = levels.filter(level => moonOf(done[level.name], level.least) === 3).length;
  shell.over('won', {
    title: last && solved() === levels.length ? '满园花开' : ['', '花开了', '花开得正好', '花好月圆'][moon],
    result: steps, least,
    rate: moon === 3 ? '用的步数最少，月亮圆了。' : `最少 ${least} 步。走得越省，月亮越圆。`,
    next: last ? '回到第一关' : '下一关',
    full: `已经有 ${full} 轮满月，一共 ${levels.length} 关`
  });
}

let last = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const seconds = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (shell.phase === 'playing' && !ending) {
    input.tick(seconds);
    walk.wait = (walk.wait ?? 0) - seconds;
    if (walk.length && walk.wait <= 0) {
      step(walk.shift());
      walk.wait = 0.11;
    }
  }
  view.draw(seconds);
  const open = view.open.filter(open => open > 0.15).length;
  if (open > bloomed && shell.phase === 'playing') sound.play('bloom', open - 1);
  bloomed = open;
  if (!ending || shell.phase !== 'playing') return;
  if (view.settled && !view.happy) {
    view.celebrate();
    sound.play('won');
    ending = 0.001;
  }
  if (view.happy) ending += seconds;
  if (ending > 1.5) finish();
}

load(at);
shell.ready();
requestAnimationFrame(frame);
// 开始画面和玩的时候，四周留的地方不一样
new MutationObserver(() => view.fit()).observe(page, { attributes: true, attributeFilter: ['data-phase', 'data-input'] });

// 告诉智能体和检查程序游戏进行到哪一步，不用看截图猜。rows 是现在的样子，写法和 levels.js 一样。
// hint 是画面上的箭头指着哪边：0 上、1 右、2 下、3 左，没有箭头是 null
window.__GAME__ = {
  api: 1,
  state: () => ({
    phase: shell.phase, level: at + 1, levels: levels.length, name: levels[at].name,
    done: garden.won, won: garden.won, steps: garden.steps, least: levels[at].least,
    lit: garden.lit.size, flowers: garden.flowers.length, solved: solved(), hint: view.hint, rows: garden.rows
  }),
  // 园子里的一格在屏幕上的哪里，x、y 从 0 数起，自动试玩点画面的时候用
  where: (x, y) => view.placeOf(x, y),
  // 直接打开第几关，改关卡的时候用
  go(level) {
    next = level - 1;
    if (shell.phase === 'playing') begin();
    else shell.start();
  }
};
