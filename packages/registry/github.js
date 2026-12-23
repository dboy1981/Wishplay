// 和 GitHub 打交道。除了合并 PR，其余都是读取公开数据。令牌只发给 GitHub 的接口地址。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const api = 'https://api.github.com';

// 在自己电脑上用时，借用 GitHub CLI 的登录。没装或没登录也能查公开数据，只是每小时只有 60 次
export function localToken() {
  try {
    return process.env.GITHUB_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {}
}

// 标签和文件名里可能有斜杠、空格和中文
export const encodePath = name => name.split('/').map(encodeURIComponent).join('/');

// 网络偶尔会断，GitHub 偶尔会忙，读取的请求多试两次
async function patiently(fetch, url, options) {
  for (let left = options.method === 'GET' ? 2 : 0; ; left--) {
    try {
      const response = await fetch(url, options);
      if (response.status < 500 || !left) return response;
      await response.body?.cancel();
    } catch (error) {
      if (!left) throw Error(`连不上 ${new URL(url).host}：${error.cause?.message ?? error.message}`);
    }
    await sleep(1_000);
  }
}

function explain({ headers, status, statusText }, message) {
  if (headers.get('x-ratelimit-remaining') === '0') {
    const reset = new Date(headers.get('x-ratelimit-reset') * 1_000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    return `GitHub 的查询次数用完了，${reset} 以后再试。登录 GitHub CLI（gh auth login）或设置 GITHUB_TOKEN 后，次数会多很多`;
  }
  return `GitHub 返回 ${status}：${message ?? statusText}`;
}

export function createGitHub({ token, fetch = globalThis.fetch } = {}) {
  async function call(method, path, body) {
    const url = api + path;
    // 仓库名和标签来自陌生人，里面夹着 .. 会把请求引到别的仓库
    if (new URL(url).href !== url) throw Error(`不能用的 GitHub 地址：${path}`);
    const response = await patiently(fetch, url, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(token && { authorization: `Bearer ${token}` })
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(60_000)
    });
    if (response.ok) return response.json();
    const message = (await response.json().catch(() => null))?.message;
    // 查不到，或者仓库被 GitHub 封掉了
    if (method === 'GET' && ([404, 422].includes(response.status) || message === 'Repository access blocked')) return null;
    throw Error(explain(response, message));
  }

  return {
    // 登录的账号，没有登录时是 null
    me: async () => token ? call('GET', '/user') : null,
    get: path => call('GET', path),
    put: (path, body) => call('PUT', path, body),

    // 下载公开文件，边下边算校验值。不写 file 就只算不存。跳转到别处或没有这个文件时返回 null
    async download(url, { file, limit, redirect = 'follow' }) {
      const response = await patiently(fetch, url, { method: 'GET', redirect, signal: AbortSignal.timeout(600_000) });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status >= 500) throw Error(`${new URL(url).host} 暂时出错了，返回 ${response.status}`);
        return null;
      }
      const hash = createHash('sha256');
      let bytes = 0;
      const output = file && await fs.open(file, 'w');
      try {
        for await (const chunk of response.body) {
          bytes += chunk.length;
          if (bytes > limit) throw Error(`超过 ${Math.round(limit / 1e6)} MB，不下载了：${url}`);
          hash.update(chunk);
          await output?.appendFile(chunk);
        }
      } finally {
        await output?.close();
      }
      return { bytes, sha256: hash.digest('hex') };
    }
  };
}
