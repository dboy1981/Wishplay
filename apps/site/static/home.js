import Fuse from './fuse.js';
import { genreTabs } from './library-filters.js';

const form = document.getElementById('find');
const list = document.getElementById('games');
const result = document.getElementById('result');
const games = [...list.children].map(card => ({
  card,
  title: card.querySelector('h2').textContent,
  words: card.dataset.words,
  tags: [...card.querySelectorAll('small span')].map(tag => tag.textContent),
  stars: card.dataset.stars ? Number(card.dataset.stars) : null
}));

const fuse = new Fuse(
  games,
  // 几个词都要符合，允许打错一点
  { keys: [{ name: 'title', weight: 3 }, 'words'], useTokenSearch: true, tokenMatch: 'all', threshold: 0.3, ignoreLocation: true }
);

const fits = {
  web: ({ play }) => play === 'web',
  phone: ({ play, phone }) => play === 'web' && phone !== undefined,
  download: ({ play }) => play === 'download'
};

// 手机上默认只列手机能玩的
const usual = matchMedia('(pointer: coarse)').matches ? 'phone' : 'web';

function update() {
  const query = form.q.value.trim();
  const show = form.show.value;
  const sort = form.sort.value;
  form.sort.options[1].textContent = query ? '搜索相关度' : '最近检查';
  const found = query ? fuse.search(query).map(({ item }) => item) : games;
  const shown = genres.filter(found.filter(({ card }) => fits[show](card.dataset)), sort);
  const visible = new Set(shown);
  for (const game of games) game.card.hidden = !visible.has(game);
  list.append(...shown.map(game => game.card));

  const others = found.length - shown.length;
  const words = [];
  if (!shown.length) words.push(query ? `没有找到“${query}”` : '这一类还没有游戏');
  else if (query) words.push(`找到 ${shown.length} 个`);
  if (words.length && others) words.push(`别的分类里还有 ${others} 个`);
  result.textContent = words.join('，');

  // 搜索条件写进网址，返回和分享时都还在
  const address = new URLSearchParams({
    ...query && { q: query }, ...show !== usual && { show },
    ...genres.value && { genre: genres.value }, ...sort !== 'stars' && { sort }
  });
  history.replaceState(null, '', address.size ? `?${address}` : location.pathname);
}

const wanted = new URLSearchParams(location.search);
const genres = genreTabs(document.querySelector('.genre-tabs'), games, wanted.get('genre'), update);
form.q.value = wanted.get('q') ?? '';
const show = wanted.get('show');
form.show.value = Object.hasOwn(fits, show) && form.querySelector(`[name="show"][value="${show}"]`) ? show : usual;
form.sort.value = wanted.get('sort') === 'default' ? 'default' : 'stars';
form.addEventListener('input', update);
form.addEventListener('submit', event => {
  event.preventDefault();
  form.q.blur(); // 手机上收起键盘，露出结果
});
update();
