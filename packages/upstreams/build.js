// 从源码编译一个上游：只取锁定的那一次提交，核对后安装、编译，再把要用的产物和许可证复制出来。
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 编译会运行第三方代码，不把本机的密钥类环境变量传过去。取源码时也不停下来等人输入密码。
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/token|secret|passw|credential|key/i.test(name)));
env.GIT_TERMINAL_PROMPT = '0';

export function buildUpstream(upstream, { outDir, remote = `https://github.com/${upstream.repo}.git`, stdio = 'inherit' }) {
  const { id, version, commit, license, build } = upstream;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `wishplay-${id}-`));
  try {
    const source = path.join(work, 'source');
    const output = path.join(work, 'output');
    fs.mkdirSync(source);
    const git = (...args) => execFileSync('git', args, { cwd: source, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
    git('init', '--quiet');
    git('fetch', '--quiet', '--depth', '1', remote, commit);
    git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
    const head = git('rev-parse', 'HEAD');
    if (head !== commit) throw Error(`${id}：取到的提交 ${head} 和登记的 ${commit} 不一致`);

    for (const command of [build.install, build.run]) if (command) execSync(command, { cwd: source, env, stdio });

    const licenseFiles = fs.readdirSync(source).filter(name => /^(un)?licen[cs]e|^copying|^notice/i.test(name));
    if (!licenseFiles.length) throw Error(`${id}：源码里没有许可证文件`);
    for (const item of [...build.output, ...licenseFiles]) {
      if (!fs.existsSync(path.join(source, item))) throw Error(`${id}：编译后没有找到 ${item}`);
      fs.cpSync(path.join(source, item), path.join(output, item), { recursive: true });
    }
    fs.writeFileSync(path.join(output, 'wishplay-build.json'), `${JSON.stringify({ id, version, commit, license, builtAt: new Date().toISOString() }, null, 2)}\n`);

    // 全部成功后才替换旧产物。临时目录可能在另一个磁盘，所以用复制，不用改名。
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.cpSync(output, outDir, { recursive: true });
    return outDir;
  } finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}
