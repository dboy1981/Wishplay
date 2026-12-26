// 会自己弹的玩家。只看 window.__GAME__.state()，按键盘、点屏幕和真人一样发消息，不改游戏里的任何数值。
//   const bot = await import('./tests/bot.js');
//   bot.play('keys')                                         用键盘弹，拍拍都准
//   bot.play('touch', { error: 40, spread: 15, miss: 0.2 })  用手指弹，每次晚 40 毫秒，再上下抖 15 毫秒，五滴里漏一滴
// 曲子弹完自己停下。返回的 stop() 可以提前停。

const keys = ['KeyD', 'KeyF', 'KeyJ', 'KeyK'];

export function play(way = 'keys', { error = 0, spread = 0, miss = 0, seed = 1 } = {}) {
  let timers = [];
  let fingers = 100;
  const planned = new Set();
  const random = () => { // 每次跑都一样，才好比较
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const shake = () => (random() + random() + random() - 1.5) / 1.5 * spread * 2;
  const later = (ms, work) => timers.push(setTimeout(work, ms));

  function press(lane) {
    if (way === 'keys') {
      const send = kind => dispatchEvent(new KeyboardEvent(kind, { code: keys[lane], bubbles: true, cancelable: true }));
      send('keydown');
      return () => send('keyup');
    }
    const { lanes, line } = window.__GAME__.state();
    const options = { pointerId: fingers++, pointerType: 'touch', isPrimary: false, bubbles: true, cancelable: true, button: 0, clientX: lanes[lane], clientY: line };
    const target = document.elementFromPoint(lanes[lane], line);
    target.dispatchEvent(new PointerEvent('pointerdown', options));
    return () => target.dispatchEvent(new PointerEvent('pointerup', options));
  }

  const watch = setInterval(() => {
    const { phase, moving, seconds, next } = window.__GAME__.state();
    if (phase !== 'playing') { // 暂停了就放下，回来再重新看
      timers.forEach(clearTimeout);
      timers = [];
      planned.clear();
      if (phase === 'over') clearInterval(watch);
      return;
    }
    if (!moving) return; // 刚开始或刚接着弹，曲子还没走起来
    for (const { id, time, lane, hold } of next) {
      if (time - seconds > 0.4 || planned.has(id)) continue;
      planned.add(id);
      if (random() < miss) continue;
      const wait = (time - seconds) * 1000 + error + shake();
      later(wait, () => {
        const release = press(lane);
        later(hold ? hold * 1000 - error + 25 : 55, release); // 长雨丝按到底，短的点一下就松
      });
    }
  }, 50);

  return {
    stop() {
      clearInterval(watch);
      timers.forEach(clearTimeout);
    }
  };
}
