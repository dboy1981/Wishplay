// 在要发布的文件里找密钥，用 secretlint 的内置规则。只报位置和种类，不显示密钥本身。
import fs from 'node:fs';
import path from 'node:path';
import { lintSource } from '@secretlint/core';
import { canaryRules, getBuiltinRule } from '@secretlint/core/builtin';

const prefix = '@secretlint/secretlint-rule-';
const pattern = getBuiltinRule(`${prefix}pattern`);

// 内置规则没有覆盖，但用智能体做游戏时容易带出来的几种
const extra = {
  'google': String.raw`/\bAIza[\w-]{35}(?![\w-])/`,
  'discord-webhook': String.raw`/discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[\w-]{60,}/`,
  'sk-': String.raw`/\bsk[-_][0-9a-f]{32,64}\b/`, // DeepSeek、ElevenLabs 等
  // Supabase 旧格式的管理员密钥是一段 JWT，中间这串字是 "role":"service_role" 编码后的样子
  'supabase-service-role': String.raw`/\beyJ[\w-]+\.[\w-]*Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIs[\w-]*\.[\w-]+/`
};

const config = {
  rules: [
    // filter-comments 让文件里的一句注释就能关掉检查，不启用
    ...canaryRules.filter(({ meta }) => meta.id !== `${prefix}filter-comments`)
      .map(rule => ({ id: rule.meta.id.replace(prefix, ''), rule })),
    ...Object.entries(extra).map(([id, regexp]) => ({ id, rule: pattern, options: { patterns: [{ name: id, patterns: [regexp] }] } }))
  ]
};

// 图片、声音这类二进制文件，开头会有值为 0 的字节
function isBinary(file) {
  const head = Buffer.alloc(8_000);
  const handle = fs.openSync(file);
  try {
    return head.subarray(0, fs.readSync(handle, head)).includes(0);
  } finally {
    fs.closeSync(handle);
  }
}

export async function findSecrets(files) {
  const problems = [];
  for (const [name, file] of files) {
    if (isBinary(file)) continue;
    const { messages } = await lintSource({
      source: { filePath: name, content: fs.readFileSync(file, 'utf8'), contentType: 'text', ext: path.extname(name) },
      options: { config, maskSecrets: true }
    });
    for (const { ruleId, loc } of messages) problems.push(`${name} 第 ${loc.start.line} 行像是密钥（${ruleId}），请删掉，并到对应的平台作废它`);
  }
  return problems;
}
