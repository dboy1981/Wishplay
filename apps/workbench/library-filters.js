// 展示站和控制台共用。标签也有画风、题材等，只把玩法归入类型，一款游戏可以属于多类。
const genres = {
  '益智解谜': '解谜 益智 扫雷 数独 推理 拼图 三消 消除 推箱子 数学 迷宫 找图 逻辑 puzzle match-3',
  '动作': '动作 格斗 冒险 探索 银河城 生存 幸存者 action adventure survival',
  '射击': '射击 弹幕 飞行 海战 弹弓 shooter shooting shmup fps',
  '平台跳跃': '平台 跳跃 平台跳跃 跑酷 platformer platform runner',
  '策略塔防': '策略 塔防 防守 回合制 即时战略 战棋 strategy rts tower-defense',
  '角色扮演': '角色扮演 地牢 rpg roguelike roguelite',
  '模拟经营': '模拟 经营 养成 放置 沙盒 simulation idle sandbox',
  '体育竞速': '体育 运动 竞速 赛车 驾驶 越野 滑雪 足球 篮球 sports racing',
  '音乐节奏': '音乐 节奏 音游 music rhythm',
  '棋牌': '棋牌 围棋 棋类 纸牌 卡牌 接龙 扑克 麻将 chess cards solitaire',
  '休闲街机': '休闲 街机 躲避 闪避 收集 反应 解压 放松 打砖块 casual arcade'
};

const byTag = new Map();
for (const [genre, tags] of Object.entries(genres)) {
  for (const tag of [genre, ...tags.split(' ')]) byTag.set(tag, genre);
}

export function gameGenres(tags) {
  const matches = new Set();
  for (const tag of tags ?? []) {
    const genre = byTag.get(String(tag).trim().toLowerCase().replaceAll(' ', '-'));
    if (genre) matches.add(genre);
  }
  return matches.size ? [...matches] : ['其他'];
}

// 原生单选组支持方向键。刷新索引时才重建，筛选时保留焦点和横向滚动位置。
export function genreTabs(container, games, selected, onChange) {
  const groups = new Map(games.map(game => [game, gameGenres(game.tags)]));
  const available = new Set([...groups.values()].flat());
  const options = ['', ...Object.keys(genres), '其他'].filter(name => !name || available.has(name));
  let current = options.includes(selected) ? selected : '';
  const counts = new Map();
  container.replaceChildren();
  for (const name of options) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'genre';
    radio.value = name;
    radio.checked = name === current;
    const count = document.createElement('span');
    counts.set(name, count);
    label.append(radio, name || '全部类型', count);
    container.append(label);
    radio.addEventListener('change', () => {
      current = name;
      onChange();
      label.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }
  let restoreScroll = true;

  return {
    get value() { return current; },
    filter(matches, sort) {
      const totals = new Map([['', matches.length]]);
      for (const game of matches) {
        for (const name of groups.get(game)) totals.set(name, (totals.get(name) ?? 0) + 1);
      }
      for (const [name, count] of counts) count.textContent = totals.get(name) ?? 0;
      // 填好数量才知道每个标签的宽度。只移动类型栏，避免打开分享链接时页面跳动。
      if (restoreScroll && container.clientWidth) {
        const active = container.querySelector(':checked').parentElement;
        container.scrollLeft = active.offsetLeft - (container.clientWidth - active.offsetWidth) / 2;
        restoreScroll = false;
      }
      const shown = matches.filter(game => !current || groups.get(game).includes(current));
      // 稳定排序保留同星游戏的原顺序或搜索相关度。缺少星标时排在零星之后。
      if (sort === 'stars') shown.sort((a, b) => (b.stars ?? -1) - (a.stars ?? -1));
      return shown;
    }
  };
}
