// 屏幕上的数字和按钮：福、铜钱、几点了，下一波来什么，摆塔和升级的菜单，敲钟和倍速。
// 按了什么都交给 village.js 的 act()，这里不改局面。
import { beasts, towers, waves } from './balance.js';
import { paints } from './paints.js';

const make = (tag, name, ...inside) => {
  const element = document.createElement(tag);
  if (name) element.className = name;
  element.append(...inside);
  return element;
};
const find = id => document.getElementById(id);
// 文字没变就不动页面
const write = (element, text) => { if (element.textContent !== `${text}`) element.textContent = text; };

// 从精灵表里取一格当图标
function icon(name, frames, frame = 0) {
  const element = make('i', 'icon');
  element.dataset.name = name;
  element.style.backgroundImage = `url(assets/${name}.png)`;
  element.style.backgroundSize = `${frames * 100}% 100%`;
  element.style.backgroundPosition = `${frames > 1 ? frame / (frames - 1) * 100 : 0}% 0`;
  return element;
}

const price = () => make('span', 'price');

export function createMenu() {
  const bar = find('bar');
  const [call, build, manage, bell, speed] = ['call', 'build', 'manage', 'bell', 'speed'].map(find);
  let act = () => {};
  let looking = null; // 鼠标正停在哪种塔上，画面只画它的射程圈
  let coming; // 正写着哪一波的预告

  // 四张摆塔的卡片
  const cards = Object.entries(towers).map(([kind, tower], i) => {
    const card = make('button', 'card', make('kbd', '', i + 1), icon(kind, 3), make('b', '', tower.name), price(), make('span', 'does', tower.does));
    card.type = 'button';
    card.style.setProperty('--tone', `#${paints[kind].toString(16)}`);
    card.addEventListener('click', () => press('build', kind, card));
    card.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') looking = kind; });
    card.addEventListener('pointerleave', () => { looking = null; });
    build.append(card);
    return { kind, card, cost: card.querySelector('.price') };
  });

  const [title, note, upgrade, sell] = ['title', 'note', 'upgrade', 'sell'].map(name => manage.querySelector(`.${name}`));

  function press(name, detail, button) {
    button.blur(); // 不然接着按空格，会再按一次这个按钮
    act(name, detail);
  }
  for (const button of [call, bell, speed, upgrade, sell]) button.addEventListener('click', () => press(button.dataset.act, undefined, button));

  const restart = (element, name) => {
    element.classList.remove(name);
    void element.offsetWidth; // 让动画从头再放一次
    element.classList.add(name);
  };

  return {
    connect(handler) { act = handler; },
    get looking() { return looking; },

    reset() {
      looking = null;
      coming = null;
      bar.dataset.mode = 'wait';
    },

    // 钱不够，铜钱晃一晃
    shake() { restart(find('coins'), 'shake'); },
    lose() { restart(find('fu'), 'shake'); },

    refresh({ siege, chosen, speed: pace, shell, hour }) {
      shell.show({ fu: Math.min(10, siege.fu), coins: siege.coins, time: hour, wave: `第 ${Math.max(1, siege.wave)}/${waves.length} 波` });
      find('fu').classList.toggle('low', siege.fu <= 3);

      const mode = siege.over ? 'over' : !chosen ? 'wait' : chosen.kind ? 'manage' : 'build';
      if (bar.dataset.mode !== mode) bar.dataset.mode = mode;
      if (mode === 'wait') this.preview(siege);
      else if (mode === 'build') {
        for (const { kind, card, cost } of cards) {
          const coins = siege.price(chosen, kind);
          write(cost, coins);
          card.classList.toggle('poor', coins > siege.coins);
        }
      } else if (mode === 'manage') {
        const { name, levels } = towers[chosen.kind];
        const cost = siege.price(chosen);
        write(title, `${name} · ${['一', '二', '三'][chosen.level - 1]}级`);
        write(note, describe(chosen.kind, levels[chosen.level - 1], levels[chosen.level]));
        write(upgrade.querySelector('b'), cost === null ? '已满级' : '升级');
        write(upgrade.querySelector('.price'), cost ?? '');
        upgrade.classList.toggle('poor', cost === null || cost > siege.coins);
        upgrade.classList.toggle('full', cost === null);
        write(sell.querySelector('.price'), `+${siege.worth(chosen)}`);
      }

      const wait = Math.ceil(siege.bell);
      bell.style.setProperty('--wait', siege.bell / 25);
      bell.classList.toggle('resting', wait > 0);
      write(bell.querySelector('span'), wait > 0 ? `${wait}` : '敲钟');
      speed.setAttribute('aria-pressed', pace === 2);
      write(speed.querySelector('span'), `${pace} 倍`);
    },

    // 下一波来什么，还有几秒，提前叫给多少钱
    preview(siege) {
      const last = siege.wave === waves.length;
      if (coming !== siege.wave) {
        coming = siege.wave;
        const list = call.querySelector('.who');
        list.replaceChildren(...(waves[last ? siege.wave - 1 : siege.wave].groups.map(([kind, count]) => {
          const item = make('span', '', icon(kind, 4), count > 1 ? `×${count}` : '');
          item.title = beasts[kind].name;
          return item;
        })));
      }
      const ready = siege.callable;
      call.classList.toggle('idle', !ready);
      write(call.querySelector('.when'), last ? '最后一波，守住！' : !siege.wave ? '年兽就要下山了' : ready ? `下一波 ${Math.max(1, Math.ceil(siege.countdown))} 秒后` : '下一波');
      write(call.querySelector('.early'), ready && siege.wave ? `现在就来 +${siege.reward}` : '');
    }
  };
}

// 一句话说清楚这一级有多厉害，下一级好在哪里
function describe(kind, now, next) {
  const change = (value, later) => later === undefined || later === value ? `${value}` : `${value}→${later}`;
  const every = level => level && Math.round(10 / level.wait) / 10;
  if (kind === 'lantern') return `慢 ${change(Math.round(now.slow * 100), next && Math.round(next.slow * 100))}%，每秒烧 ${change(now.burn, next?.burn)}`;
  if (kind === 'gong') return `震 ${change(now.stun, next?.stun)} 秒，伤害 ${change(now.damage, next?.damage)}`;
  if (kind === 'rocket') return `伤害 ${change(now.damage, next?.damage)}，炸得更宽`.replace(next ? '' : '，炸得更宽', '');
  return `伤害 ${change(now.damage, next?.damage)}，每秒 ${change(every(now), every(next))} 下${next && next.targets > now.targets ? '，一次打两个' : ''}`;
}
