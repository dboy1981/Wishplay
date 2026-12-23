// 读取上游登记文件 upstreams.yaml
import fs from 'node:fs';
import { parse } from 'yaml';
import { upstreamsProblems } from '../formats/index.js';

export function readUpstreams(file = new URL('../../upstreams.yaml', import.meta.url)) {
  const data = parse(fs.readFileSync(file, 'utf8'));
  const problems = upstreamsProblems(data);
  if (problems.length) throw Error(`上游登记文件有问题：\n${problems.join('\n')}`);
  return data.upstreams;
}

// 给人看的版本：有标签写标签，跟分支的写短提交号
export const versionLabel = ({ datasource, version, commit }) =>
  datasource === 'git-tags' ? version : `${version} @ ${commit.slice(0, 10)}`;
