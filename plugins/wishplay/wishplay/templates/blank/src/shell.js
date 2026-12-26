// 玩法以外的部分：开始、暂停和结束面板，上方的数字，提示，声音开关，存档。
// 面板和文字都写在 index.html 里，这里只管什么时候出现：
//   data-do="start"      按下去做什么。start 是开始或重来，还有 pause、resume、sound、back
//   data-show="lamps"    显示一个数字或一句话，用 shell.show({ lamps: 3 }) 改
// 几个模板用的是同一份。

const folder = location.pathname.replace(/[^/]*$/, ''); // 同一个网站上可能有好几个游戏，存档按目录分开

// 存在玩家自己的浏览器里。浏览器不让存的时候照样能玩，只是记不住
export const saved = {
  get(name) {
    try {
      return JSON.parse(localStorage.getItem(folder + name));
    } catch {
      return null;
    }
  },
  set(name, value) {
    try {
      localStorage.setItem(folder + name, JSON.stringify(value));
    } catch {}
  }
};

// 把秒数写成 1:05
export const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// 一句话放不下的时候，只在标点后面换行。Safari 要看到 <wbr> 才肯在那里换，文字本身没有变
function phrase(element) {
  const texts = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const text of texts) {
    // 从后往前切，前面的位置才不会变
    for (const { 0: mark, index } of [...text.data.matchAll(/[，。！？；：、]+[”’」』）》]*/g)].reverse()) {
      text.splitText(index + mark.length).before(document.createElement('wbr'));
    }
  }
}

// 游戏要提供四个函数：start() 开始新的一局，pause()，resume()，mute(要不要静音)。
// 按钮还要做别的事，就多写几个函数。例如多写一个 undo(按下的按钮)，页面上写 data-do="undo"
export function createShell({ start, pause, resume, mute, ...more }) {
  const page = document.documentElement;
  const speech = document.getElementById('say');
  const soundButton = document.querySelector('[data-do="sound"]');
  let panel = document.getElementById('start'); // 正开着的面板
  let phase = 'loading'; // loading 载入中、ready 等开始、playing 在玩、paused 暂停、over 结束
  let muted = Boolean(saved.get('muted'));
  let speechTimer;

  function enter(next) {
    phase = next;
    page.dataset.phase = next;
  }

  function close() {
    const closing = panel;
    panel = null;
    closing?.close();
    document.activeElement?.blur(); // 不然玩的时候按空格，会再按一次刚才的按钮
  }

  function open(id) {
    panel = document.getElementById(id);
    panel.showModal();
  }

  // 叠在最上面的那一层，例如选关。没有就是空的
  const sheet = () => [...document.querySelectorAll('dialog[open]')].findLast(dialog => dialog !== panel);

  const actions = {
    start() {
      if (phase === 'loading' || phase === 'playing') return;
      close();
      speech.classList.remove('on'); // 上一局的提示不留到这一局
      enter('playing');
      start();
    },
    pause() {
      if (phase !== 'playing') return;
      enter('paused');
      pause();
      open('paused');
    },
    resume() {
      if (phase !== 'paused') return;
      close();
      enter('playing');
      resume();
    },
    sound() {
      muted = !muted;
      saved.set('muted', muted);
      applySound();
    },
    back() {
      sheet()?.close();
    },
    ...more
  };

  for (const text of document.querySelectorAll('dialog p')) phrase(text);

  function applySound() {
    soundButton.setAttribute('aria-pressed', muted);
    mute(muted);
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-do]');
    if (!button) return;
    actions[button.dataset.do](button);
    if (phase === 'playing') button.blur(); // 不然玩的时候按空格，会再按一次刚才的按钮
  });
  // 告诉浏览器，画面上的手指归游戏管。不然手指滑完一松开，安卓和 Windows 上的 Chrome 以为页面还在滑，
  // 这时点按钮只会让它停下来，按钮没有反应
  document.getElementById('game').addEventListener('touchstart', event => event.preventDefault(), { passive: false });
  addEventListener('keydown', event => {
    if (event.repeat) return;
    if (event.code === 'Escape') event.preventDefault(); // 浏览器会用它关面板，这里自己管
    if (sheet()) {
      if (event.code === 'Escape') actions.back();
    } else if (event.code === 'Escape' || event.code === 'KeyP') actions[phase === 'paused' ? 'resume' : 'pause']();
    if (event.code === 'KeyM') actions.sound();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) actions.pause(); });
  // 手机的返回手势会直接关掉面板，那就当成按了面板上的按钮
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('close', () => { if (dialog === panel) actions[phase === 'paused' ? 'resume' : 'start'](); });
  }

  return {
    // 载入完了，可以开始
    ready() {
      const button = panel.querySelector('button');
      button.textContent = button.dataset.ready;
      button.disabled = false;
      button.focus();
      enter('ready');
      applySound();
    },

    show(values) {
      for (const [name, value] of Object.entries(values)) {
        for (const element of document.querySelectorAll(`[data-show="${name}"]`)) {
          if (element.textContent === `${value}`) continue; // 每一帧都会问，没变就不动页面
          element.textContent = value;
          phrase(element);
        }
      }
    },

    say(text, seconds = 4) {
      speech.textContent = text;
      phrase(speech);
      speech.classList.add('on');
      clearTimeout(speechTimer);
      speechTimer = setTimeout(() => speech.classList.remove('on'), seconds * 1000);
    },

    // 这一局结束，打开写着结果的面板。按钮过一会儿才能按，免得玩家还在连按就跳过了结果
    over(id, values) {
      this.show(values);
      enter('over');
      open(id);
      const button = panel.querySelector('button');
      button.disabled = true;
      setTimeout(() => {
        button.disabled = false;
        button.focus();
      }, 600);
    },

    // 和按了 data-do="start" 的按钮一样
    start() {
      sheet()?.close();
      actions.start();
    },

    // 在现在的面板上再叠一层，例如选关。按 data-do="back" 的按钮或 Esc 收起来
    sheet(id) {
      document.getElementById(id).showModal();
    },

    get phase() { return phase; }
  };
}
