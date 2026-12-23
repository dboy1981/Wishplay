const play = document.getElementById('play');
const notice = document.getElementById('notice');

// 作者随时能改自己的网页，打开之前先核对首页和检查过的是不是一样。有问题时返回原因
async function verify() {
  const response = await fetch(play.href, { cache: 'no-cache', signal: AbortSignal.timeout?.(15_000) }); // 旧浏览器没有 timeout，就不限时间
  if (!response.ok) return '作者的网页版打不开了，过一阵再来看看。';
  if (!crypto.subtle) return ''; // 不是 https 的预览地址算不了，以生成网站时查到的为准
  const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return sha256 === play.dataset.sha256 ? '' : '作者改过网页版，和检查过的不一样了，要重新检查才能直接玩。现在可以下载检查过的版本。';
}

async function check() {
  const problem = await verify().catch(() => '连不上作者的网页，请检查网络，再点一次。');
  notice.textContent = problem;
  notice.hidden = !problem;
  return !problem;
}

if (play) {
  const label = play.textContent;
  let ready = check();
  play.addEventListener('click', async event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return; // 在新标签页打开
    event.preventDefault();
    play.textContent = '正在打开…'; // 网慢的时候，让人知道点到了
    if (await ready || await (ready = check())) location.assign(play.href);
    else play.textContent = label;
  });
  // 从游戏返回时，浏览器可能直接恢复离开时的样子
  addEventListener('pageshow', () => { play.textContent = label; });
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const text = document.getElementById(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(text.textContent);
      button.textContent = '已复制';
    } catch {
      getSelection().selectAllChildren(text); // 浏览器不让复制，就选中，让人自己复制
    }
  });
}
