// 平台的四种数据格式：游戏名片、试玩步骤、登记条目、上游登记。
// 每个函数返回问题列表，空数组表示通过。字段说明写在 schema 的 description 里，校验不通过时直接当提示用。
import { Ajv } from 'ajv';
import common from './common.schema.json' with { type: 'json' };
import entry from './entry.schema.json' with { type: 'json' };
import game from './game.schema.json' with { type: 'json' };
import playtest from './playtest.schema.json' with { type: 'json' };
import upstreams from './upstreams.schema.json' with { type: 'json' };
import { allowsRemix, isOpenSource } from './licenses.js';

export const playtestFormat = playtest;
const ajv = new Ajv({ allErrors: true, verbose: true }).addSchema(common, 'common.schema.json');
const validators = Object.fromEntries(Object.entries({ game, playtest, entry, upstreams }).map(([name, schema]) => [name, ajv.compile(schema)]));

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

// 是不是 作者/仓库名
export const isRepoId = text => new RegExp(common.definitions.repoId.pattern).test(text);

export const gameProblems = game => schemaProblems('game', game);
export const playtestProblems = plan => schemaProblems('playtest', plan);

// 说明和模板里，作者的 GitHub 用户名先写成这个。发布前必须换掉
export const placeholderAuthor = 'your-github-name';
// 空白起点的简介。没有换掉，说明游戏还没有做
export const placeholderSummary = '用一句话说清楚这个游戏怎么玩';

// 条目在登记库里的位置。GitHub 的名称不区分大小写，统一转成小写，避免同一个仓库登记两次。
export function entryPath(id) {
  const [owner, name] = id.toLowerCase().split('/');
  return `games/${owner.slice(0, 2)}/${owner}/${name}.json`;
}

// Windows 不能用这些名字建文件。登记库里只要有一个，别人在 Windows 上就克隆不了
const reservedName = /(?:^|\/)(?:con|prn|aux|nul|com\d|lpt\d)(?:[./]|$)/i;

export function entryProblems(entry, file) {
  const problems = schemaProblems('entry', entry);
  if (problems.length) return problems;
  if (reservedName.test(entry.id)) problems.push(`id：${entry.id} 里有 Windows 不能用的文件名，换一个仓库名才能登记`);
  if (entry.repo.url !== `https://github.com/${entry.id}`) problems.push('repo.url：必须和 id 是同一个仓库');
  if (!isOpenSource(entry.repo.license)) problems.push(`repo.license：${entry.repo.license} 不是 OSI 认可的开源许可证`);
  const { assetsLicense } = entry.authored;
  if (assetsLicense !== undefined && !allowsRemix(assetsLicense)) problems.push(`authored.assetsLicense：${assetsLicense} 不允许别人修改后再发布，或不在 SPDX 清单里`);
  const { tag, branch, asset, bytes, sha256 } = entry.release;
  if ([bytes, sha256].some(value => (value === null) !== (asset === null))) problems.push('release：asset、bytes 和 sha256 要么都写，要么都是 null');
  if (asset !== null && tag === null) problems.push('release.tag：用发布包时必须写标签');
  if (branch !== undefined && tag !== null) problems.push('release.branch：写标签时不用再写分支');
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
