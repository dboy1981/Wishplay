// 假的 GitHub，不联网。仓库是本机临时目录里真的 git 仓库，比较、打包和合并都由 git 完成，回答的格式照着真实接口来。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { zipSync } from 'fflate';
import { tempDir } from './helpers.js';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const pack = files => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, Buffer.from(data)]))));

const identity = { GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.com' };

class Repo {
  releases = [];
  pulls = [];
  pages = null; // 网页版的文件，null 表示没开
  private = false;
  stars = 0;

  constructor(dir, id, name, parent) {
    Object.assign(this, { dir, id, name, parent });
    if (parent) execFileSync('git', ['-c', 'core.autocrlf=false', 'clone', '-q', parent.dir, dir]);
    else execFileSync('git', ['init', '-q', '-b', 'main', dir]);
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

  read(ref, name) {
    const [, mode, type, sha] = this.git('ls-tree', ref, '--', name).toString().match(/^(\d+) (\w+) (\w+)\t/) ?? [];
    return type === 'blob' ? { mode, sha, data: this.git('cat-file', 'blob', sha) } : null;
  }
}

export function fakeGitHub(t) {
  const root = tempDir(t);
  const repos = new Map();
  let created = 0;
  const calls = [];
  const find = name => repos.get(name.toLowerCase());

  function describe(repo) {
    return {
      id: repo.id, full_name: repo.name, private: repo.private, stargazers_count: repo.stars, fork: Boolean(repo.parent), has_pages: Boolean(repo.pages), default_branch: 'main',
      owner: { login: repo.name.split('/')[0] }, ...repo.parent && { parent: { full_name: repo.parent.name } }
    };
  }

  const describeRelease = (repo, { tag, immutable, assets }) => ({
    tag_name: tag, immutable,
    assets: assets.map(({ name, data, digest }) => ({ name, size: data.length, digest, browser_download_url: `https://github.com/${repo.name}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}` }))
  });

  const describePull = ({ number, author, from, branch, draft = false }) => ({
    number, draft, state: 'open', user: { login: author }, base: { ref: 'main' }, head: { sha: from.sha(branch), label: `${from.name.split('/')[0]}:${branch}` }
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
    const [, owner, name, rest] = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/?(.*)$/);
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
      case 'releases': {
        const release = detail === 'latest' ? repo.releases[0] : repo.releases.find(({ tag }) => `tags/${tag}` === detail);
        return release && describeRelease(repo, release);
      }
      case 'commits': return repo.sha(detail) && { sha: repo.sha(detail) };
      case 'compare': return compare(repo, detail);
      case 'license': {
        const text = repo.read(query.ref, 'LICENSE')?.data.toString();
        return text && { license: { spdx_id: /^(MIT|GNU GENERAL PUBLIC) L/i.exec(text)?.[1].replace(/^GNU.*/, 'GPL-3.0') ?? 'NOASSERTION' } };
      }
      case 'contents': {
        const file = repo.read(query.ref, detail);
        if (!file) return null;
        if (file.mode === '120000') return { type: 'symlink', sha: file.sha, target: file.data.toString() };
        return { type: 'file', sha: file.sha, encoding: 'base64', content: file.data.toString('base64').replace(/.{60}/g, '$&\n') };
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

  return {
    calls,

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
      return { ...process.env, GITHUB_TOKEN: 'secret-token', NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(code)}` };
    },

    remove: name => repos.delete(name.toLowerCase()),

    repo(name, files, { fork } = {}) {
      const parent = fork && find(fork);
      const repo = new Repo(path.join(root, String(++created)), 1000 + created, name, parent);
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
}
