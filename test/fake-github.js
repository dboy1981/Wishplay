// 假的 GitHub，不联网。仓库是本机临时目录里真的 git 仓库，比较、打包和合并都由 git 完成，回答的格式照着真实接口来。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { zipSync } from 'fflate';
import { preparePublish } from '../packages/projects/publish.js';
import { createGitHub } from '../packages/registry/github.js';
import { change, copyGame, tempDir } from './helpers.js';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const pack = files => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, Buffer.from(data)]))));

// 核对流程跑完以后，GitHub 发来的事件
export const finished = ({ repository, pull_request: { head } }, edit) => change({
  repository,
  workflow_run: {
    event: 'pull_request', path: '.github/workflows/check.yml', conclusion: 'success',
    head_sha: head.sha, head_branch: head.label.split(':')[1], head_repository: { owner: { login: head.label.split(':')[0] } }
  }
}, edit ?? (() => {}));

const identity = { GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.com' };

class Repo {
  releases = [];
  pulls = [];
  pages = null; // 网页版的文件，null 表示没开
  pagesFrom = { build_type: 'legacy', source: { branch: 'gh-pages', path: '/' }, cname: null };
  private = false;
  stars = 0;

  constructor(dir, id, name, parent) {
    Object.assign(this, { dir, id, name, parent });
    if (parent) execFileSync('git', ['-c', 'core.autocrlf=false', 'clone', '-q', parent.dir, dir]);
    else execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    this.git('config', 'receive.denyCurrentBranch', 'updateInstead'); // 能往这里推送
  }

  git(...args) {
    return execFileSync('git', ['-C', this.dir, '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], {
      env: { ...process.env, ...identity }, maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'ignore']
    });
  }

  sha(ref) {
    try {
      return this.git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).toString().trim();
    } catch {
      return null;
    }
  }

  // 在分支上提交一批文件，内容写 null 表示删除。返回提交号
  commit(files, branch = 'main') {
    this.git('checkout', '-q', this.sha(branch) ? branch : '-B', ...this.sha(branch) ? [] : [branch]);
    for (const [name, data] of Object.entries(files)) {
      const file = path.join(this.dir, name);
      if (data === null) fs.rmSync(file);
      else {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, data);
      }
    }
    this.git('add', '-A');
    this.git('commit', '-q', '--allow-empty', '-m', 'test');
    return this.sha('HEAD');
  }

  // 打标签并发布，assets 是附件的文件名和内容
  release(tag, assets = {}) {
    this.git('tag', '-f', tag);
    this.releases.unshift({ tag, immutable: true, assets: Object.entries(assets).map(([name, data]) => ({ name, data, digest: `sha256:${sha256(data)}` })) });
  }

  // 一个分支里的全部文件
  files(ref) {
    const names = this.git('ls-tree', '-r', '-z', '--name-only', ref).toString().split('\0').filter(Boolean);
    return Object.fromEntries(names.map(name => [name, this.git('cat-file', 'blob', `${ref}:${name}`)]));
  }

  read(ref, name) {
    const [, mode, type, sha] = this.git('ls-tree', ref, '--', name).toString().match(/^(\d+) (\w+) (\w+)\t/) ?? [];
    return type === 'blob' ? { mode, sha, data: this.git('cat-file', 'blob', sha) } : null;
  }
}

// 登录的账号是 user。accounts 里是别的账号
export function fakeGitHub(t, { user = { login: 'lamp', id: 42, type: 'User' }, accounts = [] } = {}) {
  const root = tempDir(t);
  // git 用这份设置时，访问 GitHub 上的仓库就是访问这里的
  const gitConfig = path.join(root, 'gitconfig');
  fs.writeFileSync(gitConfig, `[url "${pathToFileURL(root).href}/"]\n\tinsteadOf = https://github.com/\n`);
  const repos = new Map();
  let created = 0;
  const calls = [];
  const find = name => repos.get(name.toLowerCase());

  function describe(repo) {
    return {
      id: repo.id, full_name: repo.name, private: repo.private, stargazers_count: repo.stars, fork: Boolean(repo.parent), has_pages: Boolean(repo.pages), default_branch: 'main',
      owner: { login: repo.name.split('/')[0] }, permissions: { push: repo.name.toLowerCase().startsWith(`${user.login.toLowerCase()}/`) },
      ...repo.parent && { parent: { full_name: repo.parent.name } }
    };
  }

  const describeRelease = (repo, { tag, immutable, assets }) => ({
    tag_name: tag, immutable,
    assets: assets.map(({ name, data, digest }) => ({ name, size: data.length, digest, browser_download_url: `https://github.com/${repo.name}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}` }))
  });

  const describePull = ({ number, author, from, branch, draft = false }) => ({
    number, draft, state: 'open', html_url: `https://github.com/pull/${number}`, user: { login: author }, base: { ref: 'main' }, head: { sha: from.sha(branch), label: `${from.name.split('/')[0]}:${branch}` }
  });

  function compare(repo, range) {
    const [base, head] = range.split('...').map(ref => repo.sha(ref));
    if (!base || !head) return null;
    const start = repo.git('merge-base', base, head).toString().trim();
    const [behind, ahead] = repo.git('rev-list', '--left-right', '--count', `${base}...${head}`).toString().trim().split('\t').map(Number);
    const words = { A: 'added', M: 'modified', D: 'removed', R: 'renamed', T: 'changed' };
    const files = repo.git('diff', '--raw', '--no-abbrev', '-M', start, head).toString().split('\n').filter(Boolean).map(line => {
      const [info, ...names] = line.split('\t');
      const [, , , sha, status] = info.split(' ');
      return { filename: names.at(-1), status: words[status[0]], sha };
    });
    return { status: ahead ? behind ? 'diverged' : 'ahead' : behind ? 'behind' : 'identical', merge_base_commit: { sha: start }, files };
  }

  function answer(method, url, body) {
    const [, id] = url.pathname.match(/^\/repositories\/(\d+)$/) ?? [];
    if (id) {
      const repo = [...repos.values()].find(repo => repo.id === Number(id));
      return repo && describe(repo);
    }
    if (url.pathname === '/user') return user;
    const [, account] = url.pathname.match(/^\/users\/([^/]+)$/) ?? [];
    if (account) return [user, ...accounts].find(({ login }) => login.toLowerCase() === account.toLowerCase());
    if (url.pathname === '/search/repositories') {
      const q = url.searchParams.get('q') ?? '';
      const minStars = Number(/stars:>=?(\d+)/.exec(q)?.[1] ?? 0);
      return { items: [...repos.values()].filter(repo => !repo.private && repo.stars >= minStars).map(describe) };
    }
    const [, owner, name, rest] = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/?(.*)$/) ?? [];
    if (!owner) return null;
    const repo = find(`${owner}/${name}`);
    if (!repo) return null;
    const target = decodeURIComponent(rest);
    const query = Object.fromEntries(url.searchParams);
    const [, kind, detail = ''] = target.match(/^([^/]*)\/?(.*)$/s);
    if (method === 'PUT' && kind === 'pulls') {
      const pull = repo.pulls.find(pull => `${pull.number}/merge` === detail);
      if (body.sha !== pull.from.sha(pull.branch)) return { status: 409, body: { message: 'Head branch was modified. Review and try the merge again.' } };
      repo.git('checkout', '-q', 'main');
      repo.git('merge', '-q', '--squash', body.sha);
      repo.git('commit', '-q', '-m', body.commit_title);
      repo.pulls = repo.pulls.filter(other => other !== pull);
      return { merged: true, sha: repo.sha('main') };
    }
    switch (kind) {
      case '': return describe(repo);
      case 'pages': return repo.pages && repo.pagesFrom;
      case 'releases': {
        const release = detail === 'latest' ? repo.releases[0] : repo.releases.find(({ tag }) => `tags/${tag}` === detail);
        return release && describeRelease(repo, release);
      }
      case 'commits': return repo.sha(detail) && { sha: repo.sha(detail) };
      case 'compare': return compare(repo, detail);
      case 'license': {
        const text = repo.read(query.ref, 'LICENSE')?.data.toString();
        return text && { license: { spdx_id: /^(MIT|ISC|GNU GENERAL PUBLIC) L/i.exec(text)?.[1].replace(/^GNU.*/, 'GPL-3.0') ?? 'NOASSERTION' } };
      }
      case 'contents': {
        const ref = query.ref ?? 'main';
        if (!detail) {
          const all = Object.keys(repo.files(ref));
          const entries = new Map();
          for (const item of all) {
            const [head, ...restParts] = item.split('/');
            entries.set(head, { name: head, type: restParts.length ? 'dir' : 'file' });
          }
          return [...entries.values()];
        }
        const file = repo.read(ref, detail);
        if (file) {
          if (file.mode === '120000') return { type: 'symlink', sha: file.sha, target: file.data.toString() };
          return { type: 'file', sha: file.sha, encoding: 'base64', content: file.data.toString('base64').replace(/.{60}/g, '$&\n') };
        }
        const prefix = `${detail.replace(/\/$/, '')}/`;
        const children = Object.keys(repo.files(ref)).filter(item => item.startsWith(prefix));
        if (!children.length) return null;
        const entries = new Map();
        for (const item of children) {
          const [head, ...restParts] = item.slice(prefix.length).split('/');
          entries.set(head, { name: head, type: restParts.length ? 'dir' : 'file' });
        }
        return [...entries.values()];
      }
      case 'git': {
        const [, ref] = detail.match(/^trees\/(.+)$/) ?? [];
        if (!ref || !repo.sha(ref)) return null;
        return { tree: Object.keys(repo.files(ref)).map(path => ({ path, type: 'blob' })) };
      }
      case 'pulls': return repo.pulls.map(describePull).filter(({ base, head }) => base.ref === query.base && head.label === query.head);
    }
  }

  function file({ hostname, pathname }) {
    const parts = pathname.slice(1).split('/').map(decodeURIComponent);
    if (hostname === 'github.com') {
      const repo = find(parts.slice(0, 2).join('/'));
      if (parts[2] === 'archive') return repo.git('archive', '--format=zip', `--prefix=${parts[1]}-${parts[3].slice(0, 40)}/`, parts[3].slice(0, 40));
      return repo.releases.find(({ tag }) => tag === parts[4])?.assets.find(({ name }) => name === parts[5])?.data;
    }
    const { pages } = find(`${hostname.replace('.github.io', '')}/${parts[0]}`) ?? {};
    return pages?.[parts.slice(1).join('/').replace(/(^|\/)$/, '$1index.html')];
  }

  // gh 命令，只认准备发布会给出的这几种写法
  const gh = {
    'repo create': ([name], { public: open }) => {
      if (!open || find(name)) throw Error(`建不了仓库 ${name}`);
      hub.repo(name);
    },
    'repo fork': ([name], { clone }) => {
      if (clone !== 'false') throw Error('会在当前目录里多出一份');
      hub.repo(`${user.login}/${name.split('/')[1]}`, null, { fork: name });
    },
    'release create': ([tag, ...assets], { repo: name, 'verify-tag': verify, title, 'notes-file': notes }, cwd) => {
      const repo = find(name);
      if (!verify || !repo.sha(`refs/tags/${tag}`)) throw Error(`线上没有标签 ${tag}`);
      const read = file => fs.readFileSync(path.resolve(cwd, file));
      repo.releases.unshift({ tag, title, notes: read(notes).toString(), immutable: Boolean(repo.immutable), assets: assets.map(read).map((data, i) => ({ name: path.basename(assets[i]), data, digest: `sha256:${sha256(data)}` })) });
    },
    'pr create': ([], { repo: name, base, head, title }) => {
      const [owner, branch] = head.split(':');
      const repo = find(name);
      const from = find(`${owner}/${name.split('/')[1]}`);
      if (base !== 'main' || !from.sha(branch)) throw Error(`提不了 PR ${head}`);
      return hub.pull(repo, from, branch, user.login, { title });
    },
    api: ([address], { method, f: fields = [] }) => {
      const [, name, kind] = address.match(/^repos\/([^/]+\/[^/]+)\/(.+)$/);
      const repo = find(name);
      if (method === 'PUT' && kind === 'immutable-releases') repo.immutable = true;
      else if (method === 'POST' && kind === 'pages' && fields.join() === 'build_type=legacy,source[branch]=gh-pages' && repo.sha('gh-pages')) repo.pages = {};
      else throw Error(`没有这个接口：${method} ${address}`);
    }
  };

  const hub = {
    calls, gitConfig,

    // 运行准备发布给出的命令。git 是真的，推送到这里的仓库；gh 是假的
    run(command, cwd) {
      const [program, ...words] = command.match(/(?:"[^"]*"|\S)+/g).map(word => word.replaceAll('"', ''));
      if (program === 'git') return execFileSync('git', words, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: gitConfig }, stdio: ['ignore', 'pipe', 'pipe'] });
      const kind = words[0] === 'api' ? words.shift() : words.splice(0, 2).join(' ');
      const rest = [];
      const options = {};
      while (words.length) {
        const word = words.shift();
        if (!word.startsWith('-')) rest.push(word);
        else if (word === '-f') (options.f ??= []).push(words.shift());
        else {
          const [name, value] = word.slice(2).split('=');
          options[name] = value ?? (['public', 'verify-tag'].includes(name) || words.shift());
        }
      }
      return gh[kind](rest, options, cwd);
    },

    // 给子进程用的环境变量：换掉它的 fetch，请求都转到这里
    async env(t) {
      const server = http.createServer(async (request, response) => {
        const body = Buffer.concat(await Array.fromAsync(request)).toString();
        const result = await this.fetch(request.headers['x-url'], { method: request.method, headers: request.headers, body });
        response.writeHead(result.status, { 'content-type': result.headers.get('content-type') }).end(Buffer.from(await result.arrayBuffer()));
      }).listen(0, '127.0.0.1');
      await once(server, 'listening');
      t.after(() => server.close());
      const code = `const { fetch } = globalThis;
        globalThis.fetch = (url, options) => fetch('http://127.0.0.1:${server.address().port}', { ...options, headers: { ...options.headers, 'x-url': url } });`;
      return { ...process.env, GIT_CONFIG_GLOBAL: gitConfig, GITHUB_TOKEN: 'secret-token', NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(code)}` };
    },

    find,
    remove: name => repos.delete(name.toLowerCase()),

    repo(name, files, { fork } = {}) {
      const parent = fork && find(fork);
      const repo = new Repo(path.join(root, `${name}.git`), 1000 + ++created, name, parent);
      repos.set(name.toLowerCase(), repo);
      if (files) repo.commit(files);
      return repo;
    },

    // 从 fork 的分支提 PR。fork 里的提交，用原仓库的地址也读得到，和真的一样
    pull(repo, from, branch, author, options) {
      repo.git('fetch', '-q', from.dir, branch);
      const pull = { number: (repo.lastPull = (repo.lastPull ?? 0) + 1), from, branch, author, ...options };
      repo.pulls.push(pull);
      return { repository: describe(repo), pull_request: describePull(pull) };
    },

    async fetch(address, { method = 'GET', headers = {}, body } = {}) {
      const url = new URL(address);
      calls.push({ method, url: address, authorization: headers.authorization });
      if (url.hostname !== 'api.github.com') {
        const data = file(url);
        return new Response(data ?? 'Not Found', { status: data ? 200 : 404 });
      }
      const result = answer(method, url, body && JSON.parse(body)) ?? { status: 404, body: { message: 'Not Found' } };
      return Response.json(result.body ?? result, { status: typeof result.status === 'number' ? result.status : 200 });
    }
  };
  return hub;
}

// 一个准备发布的点灯游戏，和一个空的登记库。备好的东西都放进这个测试自己的临时目录
export function readyToPublish(t, { publisher = 'Lamp', edit = () => {}, ...accounts } = {}) {
  const tmp = tempDir(t);
  t.mock.method(os, 'tmpdir', () => tmp);
  const hub = fakeGitHub(t, accounts);
  process.env.GIT_CONFIG_GLOBAL = hub.gitConfig;
  const registry = hub.repo('dboy1981/wishplay-registry', { 'README.md': '登记库', '.github/workflows/check.yml': 'name: check' });
  const dir = copyGame(t, game => { game.publishers = [publisher]; edit(game); });
  const github = createGitHub({ token: 'secret-token', fetch: hub.fetch });
  return {
    hub, github, registry, dir,
    prepare: options => preparePublish(dir, { repo: 'lamp/lamp-game', tag: 'v1.0.0', ...options }, github),
    run: ({ commands, cwd }) => commands.map(command => hub.run(command, cwd)),
    leftovers: () => fs.readdirSync(tmp).filter(name => name.startsWith('wishplay-publish-'))
  };
}
