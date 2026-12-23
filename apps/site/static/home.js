import Fuse from './fuse.js';

const form = document.getElementById('find');
const list = document.getElementById('games');
const result = document.getElementById('result');
const cards = [...list.children];

const fuse = new Fuse(
  cards.map(card => ({ card, title: card.querySelector('h2').textContent, words: card.dataset.words })),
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
  const found = query ? fuse.search(query).map(({ item }) => item.card) : cards;
  const shown = found.filter(card => fits[show](card.dataset));
  for (const card of cards) card.hidden = !shown.includes(card);
  list.append(...shown); // 最符合的排前面

  const others = found.length - shown.length;
  const words = [];
  if (!shown.length) words.push(query ? `没有找到“${query}”` : '这一类还没有游戏');
  else if (query) words.push(`找到 ${shown.length} 个`);
  if (words.length && others) words.push(`别的分类里还有 ${others} 个`);
  result.textContent = words.join('，');

  // 搜索条件写进网址，返回和分享时都还在
  const address = new URLSearchParams({ ...query && { q: query }, ...show !== usual && { show } });
  history.replaceState(null, '', address.size ? `?${address}` : location.pathname);
}

const wanted = new URLSearchParams(location.search);
form.q.value = wanted.get('q') ?? '';
form.show.value = Object.hasOwn(fits, wanted.get('show')) ? wanted.get('show') : usual;
form.addEventListener('input', update);
form.addEventListener('submit', event => {
  event.preventDefault();
  form.q.blur(); // 手机上收起键盘，露出结果
});
update();
