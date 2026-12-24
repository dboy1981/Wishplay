const $ = id => document.getElementById(id);

// 口令只留在这个标签页里，并从地址栏去掉，避免随网址一起被复制出去
if (location.hash.startsWith('#token=')) {
  sessionStorage.setItem('token', location.hash.slice('#token='.length));
  history.replaceState(null, '', location.pathname);
}

const authHeaders = () => ({ authorization: `Bearer ${sessionStorage.getItem('token') ?? ''}` });

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { ...authHeaders(), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body)
  }).catch(() => { throw Error('连不上本机服务，请确认终端里的如意还在运行。'); });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}

const blobGroups = new Map();
function releaseGroup(group) {
  for (const url of blobGroups.get(group) ?? []) URL.revokeObjectURL(url);
  blobGroups.set(group, []);
}
async function loadMedia(mediaId, alt, group) {
  const response = await fetch(`/api/media/${encodeURIComponent(mediaId)}`, { headers: authHeaders() });
  if (!response.ok) return null;
  const url = URL.createObjectURL(await response.blob());
  if (!blobGroups.has(group)) blobGroups.set(group, []);
  blobGroups.get(group).push(url);
  return element('img', { src: url, alt, className: 'shot' });
}

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function notify(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

const labels = { passed: '通过', failed: '没通过', skipped: '没检查' };

function showReport({ ok, summary, results }) {
  $('report').replaceChildren(
    element('p', { className: ok ? 'summary' : 'summary failed' }, summary),
    element('ul', {}, ...results.map(({ title, status, problems }) => element('li', {},
      element('span', { className: `status ${status}` }, labels[status]),
      element('div', {}, title, ...problems.map(problem => element('small', {}, problem)))
    )))
  );
}

function requireDir() {
  const dir = $('dir').value.trim();
  if (!dir) throw Error('请先在上方填写游戏目录的完整路径');
  return dir;
}

$('check').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  notify();
  $('report').replaceChildren(element('p', { className: 'summary' }, '正在检查，会试玩几秒……'));
  try {
    showReport(await api('/api/check', { dir: requireDir() }));
  } catch (error) {
    $('report').replaceChildren();
    notify(error.message);
  } finally {
    button.disabled = false;
  }
});

$('playtest').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  notify();
  $('playtest-out').replaceChildren(element('p', { className: 'summary' }, '正在断网试玩并截图……'));
  try {
    const data = await api('/api/playtest', {
      dir: requireDir(),
      checkLayout: $('pt-layout').checked,
      contactSheet: $('pt-sheet').checked
    });
    releaseGroup('playtest');
    const parts = [
      element('p', { className: data.ok ? 'summary passed' : 'summary failed' }, data.ok ? '试玩通过' : '试玩发现问题'),
      element('pre', { className: 'log' }, data.text)
    ];
    const buildGallery = async () => {
      const grid = element('div', { className: 'gallery' });
      for (const { name, mediaId } of data.shots) {
        const img = await loadMedia(mediaId, name, 'playtest');
        if (img) grid.append(element('figure', { className: 'card' }, img, element('figcaption', {}, name)));
      }
      return grid;
    };
    if (data.sheetMediaId) {
      const img = await loadMedia(data.sheetMediaId, '试玩拼图', 'playtest');
      if (img) parts.push(element('figure', { className: 'card' }, img, element('figcaption', {}, '试玩拼图')));
      if (data.shots.length) {
        parts.push(element('details', { className: 'more' }, element('summary', {}, `展开全部 ${data.shots.length} 张单张截图`), await buildGallery()));
      }
    } else if (data.shots.length) {
      parts.push(await buildGallery());
    }
    $('playtest-out').replaceChildren(...parts);
  } catch (error) {
    $('playtest-out').replaceChildren();
    notify(error.message);
  } finally {
    button.disabled = false;
  }
});

$('publish').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  notify();
  $('publish-out').replaceChildren(element('p', { className: 'summary' }, '正在核对本地与 GitHub 状态（只读）……'));
  try {
    const data = await api('/api/publish-preview', {
      dir: requireDir(),
      repo: $('pub-repo').value.trim(),
      tag: $('pub-tag').value.trim(),
      dist: $('pub-dist').value.trim() || undefined,
      web: $('pub-web').checked
    });
    releaseGroup('publish');
    const parts = [element('p', { className: 'summary' }, data.heading)];
    if (data.coverMediaId) {
      const img = await loadMedia(data.coverMediaId, '游戏封面', 'publish');
      if (img) parts.push(element('figure', { className: 'card' }, img, element('figcaption', {}, '自动截取的封面')));
    }
    if (data.confirm.length) {
      parts.push(element('ul', {}, ...data.confirm.map(line => element('li', {}, element('div', {}, line)))));
    }
    if (data.commands.length) {
      const cmdText = [data.cwd ? `cd ${JSON.stringify(data.cwd)}` : '', ...data.commands].filter(Boolean).join('\n');
      const copyBtn = element('button', { type: 'button', className: 'secondary' }, '复制待执行命令');
      copyBtn.addEventListener('click', async () => {
        await navigator.clipboard?.writeText(cmdText).catch(() => {});
        copyBtn.textContent = '已复制';
        setTimeout(() => { copyBtn.textContent = '复制待执行命令'; }, 1500);
      });
      parts.push(element('pre', { className: 'log' }, cmdText), copyBtn);
    }
    if (data.next) parts.push(element('p', {}, data.next));
    $('publish-out').replaceChildren(...parts);
  } catch (error) {
    $('publish-out').replaceChildren();
    notify(error.message);
  } finally {
    button.disabled = false;
  }
});

window.addEventListener('unload', () => {
  for (const group of blobGroups.keys()) releaseGroup(group);
});

try {
  const { version, upstreams } = await api('/api/status');
  $('version').textContent = `v${version}`;
  $('tools').replaceChildren(...upstreams.map(({ name, use, repo, license, version }) => element('li', {},
    element('div', {},
      element('a', { href: `https://github.com/${repo}`, target: '_blank', rel: 'noreferrer' }, name),
      element('small', {}, use)),
    element('small', { className: 'meta' }, version, element('br'), license)
  )));
} catch (error) {
  notify(error.message);
}
