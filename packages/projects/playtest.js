// 照写好的步骤玩一遍游戏，带回截图、报错和游戏状态。和发布前检查用同一个断网的浏览器。
// 步骤怎么写，看 ../formats/playtest.schema.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { playProblems, tidy } from '../checks/index.js';
import { atMost, withGame } from '../checks/play.js';
import { playtestProblems } from '../formats/index.js';
import { findGame } from './index.js';

const planFile = 'tests/playtest.json';

// 手机的大小是 iPhone 上浏览器留给网页的那一块，竖着拿和横着拿。turned 是转一下以后变成哪个
const screens = {
  computer: { label: '电脑', viewport: { width: 1280, height: 720 } },
  phone: { label: '手机竖着拿', viewport: { width: 393, height: 659 }, device: 'Pixel 7', turned: 'phone-landscape' },
  'phone-landscape': { label: '手机横着拿', viewport: { width: 734, height: 343 }, device: 'Pixel 7 landscape', turned: 'phone' }
};

async function browserScreen({ viewport, device }) {
  if (!device) return { viewport };
  const { devices } = await import('playwright-core');
  return { ...devices[device], viewport, deviceScaleFactor: 2 }; // 一个点画成 2×2 个像素，忘了换算的游戏在这里就会露馅
}

// 游戏告诉外面进行到哪一步，约定见模板里的 AGENTS.md
const stateNow = 'window.__GAME__?.state?.() ?? null';
const firstLine = error => error.message.split('\n')[0];
const stuck = '页面卡住了，没有反应';

// 玩家的手：按着的键，和按在屏幕上的手指（电脑上是鼠标）。松开还是接着按，由下一步决定
async function createHands({ context, page, evaluate, look }, screen) {
  const isPhone = Boolean(screen.turned);
  const keys = new Set();
  let drag = null; // 正在拖的那根手指：从哪里按下的，现在在哪里
  let lastPress = 0;

  const devtools = await context.newCDPSession(page);
  const finger = type => (id, [x, y]) => devtools.send('Input.dispatchTouchEvent', { type, touchPoints: [{ id, x, y }] });
  const pointer = isPhone
    ? { down: finger('touchStart'), move: finger('touchMove'), up: finger('touchEnd') }
    : {
        async down(id, at) {
          await page.mouse.move(...at);
          await page.mouse.down();
        },
        move: (id, at) => page.mouse.move(...at),
        up: () => page.mouse.up()
      };

  // 按下以后停一会儿再松开，不然游戏可能看不到：至少 80 毫秒，并且画过两帧。一直不画的，过 1 秒也松开
  const settle = () => Promise.all([
    sleep(80),
    atMost(1_000, look(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))).catch(() => {}))
  ]);

  // 位置写成 x,y，或者写 CSS 选择器，取正中间
  async function locate(place) {
    const { width, height } = screen.viewport;
    const isInside = ([x, y]) => x >= 0 && y >= 0 && x <= width && y <= height;
    if (/^\s*[\d.]+\s*,\s*[\d.]+\s*$/.test(place)) {
      const at = place.split(',').map(Number);
      if (!isInside(at)) throw Error(`${place} 在屏幕外面，屏幕是 ${width}×${height}`);
      return at;
    }
    const target = page.locator(place).filter({ visible: true }).first();
    const center = async () => {
      const { x, y, width, height } = await target.boundingBox({ timeout: 5_000 });
      return [x + width / 2, y + height / 2];
    };
    try {
      const at = await center();
      if (isInside(at)) return at;
      await target.scrollIntoViewIfNeeded({ timeout: 5_000 });
      return await center();
    } catch (error) {
      throw Error(error.name === 'TimeoutError' ? `等了 5 秒，页面上没有看到 ${place}` : `选择器 ${place} 不对：${firstLine(error)}`);
    }
  }

  async function press(key) {
    try {
      await page.keyboard.down(key);
    } catch (error) {
      throw Error(/Unknown key/.test(error.message) ? `不认识的键 ${key}，写法例如 Space、ArrowUp、KeyW` : firstLine(error));
    }
  }

  async function holdKeys(names) {
    for (const key of [...keys].filter(key => !names.includes(key))) {
      await page.keyboard.up(key);
      keys.delete(key);
    }
    for (const key of names.filter(key => !keys.has(key))) {
      await press(key);
      keys.add(key);
      lastPress = performance.now();
    }
  }

  async function holdFinger(places) {
    if (drag && drag.from !== places?.[0]) {
      await pointer.up(1, drag.at);
      drag = null;
    }
    if (!places) return;
    const [from, to] = places;
    if (!drag) {
      drag = { from, at: await locate(from) };
      await pointer.down(1, drag.at);
    }
    const start = drag.at;
    const end = await locate(to);
    if (`${start}` === `${end}`) return;
    // 分几下移过去，和真的拖动一样。不等游戏一下一下处理完，不然画面慢的电脑上，拖一下就要好几秒
    let moving;
    for (let part = 1; part <= 8; part += 1) {
      drag.at = [0, 1].map(axis => start[axis] + (end[axis] - start[axis]) * part / 8);
      moving = pointer.move(1, drag.at).catch(() => {}); // 页面崩溃时会失败，另外有人报告
      await sleep(16);
    }
    await moving;
  }

  // 等到条件成立，或者过了这么久
  async function wait(until, seconds) {
    const started = performance.now();
    while (true) {
      let failure = '';
      if (until) {
        try {
          if (await evaluate(`Boolean((state => (${until}\n))(${stateNow}))`)) return;
        } catch (error) {
          failure = firstLine(error); // 游戏还没载入完时常会这样，接着等
          if (failure.startsWith('SyntaxError')) throw Error(`until 写得不对：${failure}`);
        }
      }
      const left = seconds * 1_000 - (performance.now() - started);
      if (left <= 0) {
        if (until) throw Error(`等了 ${seconds} 秒，没有等到 ${until}${failure && `（${failure}）`}`);
        return;
      }
      await sleep(Math.min(100, left));
      // 键盘上的键按住半秒以后会自己重复，只重复最后按下的那个
      if (keys.size && performance.now() - lastPress > 500) await page.keyboard.down([...keys].at(-1));
    }
  }

  async function turn() {
    await holdFinger(null);
    screen = screens[screen.turned];
    await page.setViewportSize(screen.viewport);
  }

  return async function play({ turn: turning, hold = '', drag: places, move, tap, press: tapped, until, seconds = until ? 10 : 0.3 }) {
    if (isPhone && move) throw Error('手机上没有鼠标，把 move 换成 tap 或 drag');
    if (!isPhone && turning) throw Error('电脑不能转，screen 写成 phone 才能用 turn');
    if (!isPhone && [places, move, tap].filter(Boolean).length > 1) throw Error('电脑上只有一个鼠标，drag、move 和 tap 要分成几步写');
    if (turning) await turn();
    await holdKeys(hold.split(/\s+/).filter(Boolean));
    await holdFinger(places);
    if (move) await pointer.move(1, await locate(move));
    if (tap) {
      const at = await locate(tap);
      await pointer.down(2, at);
      await settle();
      await pointer.up(2, at);
    }
    if (tapped) {
      const names = tapped.split(/\s+/).filter(Boolean);
      for (const key of names) await press(key);
      await settle();
      for (const key of names) await page.keyboard.up(key);
    }
    await wait(until, seconds);
  };
}

// 玩一段。clock.left() 是还能玩多少毫秒
async function playRun({ files, entry }, { name, screen = 'computer', steps }, clock, shoot) {
  const options = await browserScreen(screens[screen]);
  const playOnce = () => withGame(files, entry, options, async game => {
    const { page, evaluate } = game;
    const printed = []; // 控制台最后的 10 行
    page.on('console', message => {
      const text = message.text();
      // 载入失败的文件另外会列出来。带 %c 的是引擎的启动横幅，有的还写着让人运行的命令，不转给智能体。最后一种是截图引起的
      if (/^Failed to load resource|%c|GL Driver Message/.test(text)) return;
      const line = `[${message.type()}] ${text}`;
      if (line !== printed.at(-1)) printed.push(line);
      if (printed.length > 10) printed.shift();
    });
    const { stage } = await game.open();
    let problem = stage ? '' : '10 秒内没有出画面，或者画面一直只有一种颜色';
    let done = 0;
    const shots = [];
    async function shot(label) {
      const file = await shoot(page);
      if (file) shots.push({ name: `${name}：${label}`, file });
      else problem ||= stuck;
    }

    const play = await createHands(game, screens[screen]);
    for (const step of steps) {
      if (problem) break;
      const limit = Math.min(clock.left(), (step.seconds ?? 10) * 1_000 + 8_000);
      const failure = limit > 0 ? await atMost(limit, play(step).then(() => '', firstLine)) : null;
      if (failure === '') done += 1;
      else problem = `第 ${done + 1} 步没有做到：${failure ?? (clock.left() > 0 ? stuck : clock.over)}`;
      if (!problem && step.shot) await shot(step.shot);
    }
    // 问不到状态，说明页面卡死了，也就截不了图
    const answer = await atMost(5_000, evaluate(stateNow).then(state => ({ state }), () => ({ state: null })));
    if (!answer) problem ||= stuck;
    else if (problem || !steps.at(-1)?.shot) await shot(problem ? '停下时的画面' : '最后的画面');
    return { opened: Boolean(stage), done, problem, printed, state: answer?.state ?? null, shots };
  });
  let played = await playOnce();
  // 一打开就没有反应，可能是浏览器自己卡住了，换个新的再试一次
  if (!played.opened && !played.shots.length && clock.left() > 0) played = await playOnce();
  const { done, problem, printed, state, shots, external } = played;
  const problems = [...tidy(problem ? [problem] : []), ...playProblems(files, played)];
  return { name, screen, steps: steps.length, done, ok: !problems.length, problems, external, console: tidy(printed), state, shots };
}

function readPlan(files) {
  const file = files.get(planFile);
  if (!file) return ['computer', 'phone'].map(screen => ({ name: '打开看看', screen, steps: [] }));
  let plan;
  try {
    if (fs.statSync(file).size > 100_000) throw Error('不能超过 100 KB');
    plan = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw Error(`${planFile} 读不出来：${error.message}`);
  }
  const problems = playtestProblems(plan);
  if (problems.length) throw Error([`${planFile} 有写错的地方：`, ...problems].join('\n- '));
  return plan.runs;
}

// 写了 steps 就照着玩，没写就照游戏目录里的 tests/playtest.json 玩，也没有这个文件就在电脑和手机上各打开看一眼。
// 截图存到 out，不写就放进新的临时目录。seconds 是一共最多玩多久
export async function playtest(directory, { screen, steps, out, seconds = 600 } = {}) {
  const { dir, ...game } = findGame(directory);
  const runs = steps ? [{ name: '试玩', screen, steps }] : readPlan(game.files);
  const shotsDir = out ? path.resolve(out) : fs.mkdtempSync(path.join(os.tmpdir(), 'wishplay-playtest-'));
  fs.mkdirSync(shotsDir, { recursive: true });

  const end = performance.now() + seconds * 1_000;
  const clock = { left: () => end - performance.now(), over: `一次最多玩 ${seconds} 秒，时间用完了` };
  let count = 0;
  // 图的大小和屏幕一样，图上的位置可以直接用来点
  async function shoot(page) {
    const picture = await page.screenshot({ type: 'jpeg', quality: 80, scale: 'css', timeout: 5_000 }).catch(() => null);
    if (!picture) return null;
    count += 1;
    const file = path.join(shotsDir, `${String(count).padStart(2, '0')}.jpg`);
    fs.writeFileSync(file, picture);
    return file;
  }

  const results = [];
  for (const run of runs) {
    results.push(clock.left() > 0 ? await playRun(game, run, clock, shoot)
      : { name: run.name, screen: run.screen ?? 'computer', steps: run.steps.length, done: 0, ok: false, problems: [`没有玩到：${clock.over}`], external: [], console: [], state: null, shots: [] });
  }
  return { dir, ok: results.every(({ ok }) => ok), shotsDir, runs: results };
}

export function describePlaytest({ ok, shotsDir, runs }) {
  const shots = runs.flatMap(({ shots }) => shots);
  return [
    ...runs.flatMap(({ name, screen, steps, done, ok, problems, external, console, state }) => [
      `${ok ? '✓' : '✗'} ${name}（${screens[screen].label}）：${!steps ? '没有写步骤，只打开看了一眼' : done === steps ? `${steps} 步都做完了` : `做完 ${done} 步，一共 ${steps} 步`}`,
      ...problems.map(problem => `    ${problem}`),
      ...external.map(host => `    想访问 ${host}，试玩时不联网，已经拦下`),
      ...console.map(line => `    控制台 ${line}`),
      ...state === null ? [] : [`    最后的状态：${tidy([JSON.stringify(state)], 2_000)}`]
    ]),
    ...shots.length ? [`截图在 ${shotsDir}`, ...shots.map(({ name, file }) => `    ${path.basename(file)} ${name}`)] : [],
    ok ? '玩完了，没有发现问题。' : '有问题，看上面标出来的地方。'
  ].map(line => line.replace(/\p{C}+/gu, ' ')).join('\n'); // 名字也可能是陌生人写的
}
