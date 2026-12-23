const $ = id => document.getElementById(id);

// 口令只留在这个标签页里，并从地址栏去掉，避免随网址一起被复制出去
if (location.hash.startsWith('#token=')) {
  sessionStorage.setItem('token', location.hash.slice('#token='.length));
  history.replaceState(null, '', location.pathname);
}

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${sessionStorage.getItem('token') ?? ''}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body)
  }).catch(() => { throw Error('连不上本机服务，请确认终端里的如意还在运行。'); });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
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

const labels = { passed: '通过', failed: '没通过', skipped: '没检查', todo: '还没做' };

function showReport({ ok, complete, results }) {
  const todo = results.filter(({ status }) => status === 'todo').length;
  const summary = !ok ? '没有通过，请先处理下面标出的问题。'
    : complete ? '全部通过。'
    : `已实现的检查全部通过。还有 ${todo} 项没有实现，目前不能只凭这个结果发布。`;
  $('report').replaceChildren(
    element('p', { className: ok ? 'summary' : 'summary failed' }, summary),
    element('ul', {}, ...results.map(({ title, status, problems }) => element('li', {},
      element('span', { className: `status ${status}` }, labels[status]),
      element('div', {}, title, ...problems.map(problem => element('small', {}, problem)))
    )))
  );
}

$('check').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  notify();
  $('report').replaceChildren();
  try {
    showReport(await api('/api/check', { dir: $('dir').value.trim() }));
  } catch (error) {
    notify(error.message);
  } finally {
    button.disabled = false;
  }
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
