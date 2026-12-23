// 平台的三种数据格式：游戏名片、登记条目、上游登记。
// 每个函数返回问题列表，空数组表示通过。字段说明写在 schema 的 description 里，校验不通过时直接当提示用。
import fs from 'node:fs';
import { Ajv } from 'ajv';
import { isOpenSource } from './licenses.js';

const read = name => JSON.parse(fs.readFileSync(new URL(`${name}.schema.json`, import.meta.url), 'utf8'));
const ajv = new Ajv({ allErrors: true, verbose: true }).addSchema(read('common'), 'common.schema.json');
const validators = { game: ajv.compile(read('game')), entry: ajv.compile(read('entry')), upstreams: ajv.compile(read('upstreams')) };

function explain({ instancePath, keyword, message, params, parentSchema }) {
  const at = [...instancePath.split('/').slice(1), params.missingProperty ?? params.additionalProperty].filter(Boolean).join('.');
  if (keyword === 'required') return `${at}：缺少这一项`;
  if (keyword === 'additionalProperties') return `${at}：不认识的字段`;
  return `${at || '整体'}：${parentSchema.description ?? message}`;
}

function schemaProblems(name, data) {
  const validate = validators[name];
  if (validate(data)) return [];
  // anyOf 和 propertyNames 会把同一个问题报两遍，只留说得最清楚的一条
  const nested = new Set(validate.errors.filter(e => e.keyword === 'anyOf').map(e => e.instancePath));
  return [...new Set(validate.errors
    .filter(e => e.keyword !== 'propertyNames' && (e.keyword === 'anyOf' || !nested.has(e.instancePath)))
    .map(explain))];
}

export const gameProblems = game => schemaProblems('game', game);

// 条目在登记库里的位置。GitHub 的名称不区分大小写，统一转成小写，避免同一个仓库登记两次。
export function entryPath(id) {
  const [owner, name] = id.toLowerCase().split('/');
  return `games/${owner.slice(0, 2)}/${owner}/${name}.json`;
}

export function entryProblems(entry, file) {
  const problems = schemaProblems('entry', entry);
  if (problems.length) return problems;
  if (entry.repo.url !== `https://github.com/${entry.id}`) problems.push('repo.url：必须和 id 是同一个仓库');
  if (!isOpenSource(entry.repo.license)) problems.push(`repo.license：${entry.repo.license} 不是 OSI 认可的开源许可证`);
  if (file !== undefined && file !== entryPath(entry.id)) problems.push(`文件位置：应该是 ${entryPath(entry.id)}`);
  return problems;
}

export function upstreamsProblems(data) {
  const problems = schemaProblems('upstreams', data);
  if (problems.length) return problems;
  const seen = new Set();
  for (const { id, license } of data.upstreams) {
    if (seen.has(id)) problems.push(`${id}：编号重复`);
    if (!isOpenSource(license)) problems.push(`${id}：${license} 不是 OSI 认可的开源许可证`);
    seen.add(id);
  }
  return problems;
}
