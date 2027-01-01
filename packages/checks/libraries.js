// 提醒作者留意游戏里带的第三方库和素材：许可证不是开源的、认不出的、没写来源的。
// 只是提醒，不影响通不通过：程序认不全许可证，能不能用要作者自己看原文。
import fs from 'node:fs';
import path from 'node:path';
import { allowsRemix, isOpenSource } from '../formats/licenses.js';

// 源码能随便看，但不是开源许可证的几种，认的是它们写在文件开头或许可证全文里的名字
const restricted = [
  { name: 'Prosperity', terms: '商业使用只能试用 30 天', pattern: /\bProsperity (?:Public )?License\b|prosperitylicense\.com/i },
  { name: 'PolyForm', terms: '限制商业使用或使用范围', pattern: /\bPolyForm [\w ]{0,40}License\b|polyformproject\.org\/licenses/i },
  { name: 'Business Source License', terms: '到期以前限制正式使用', pattern: /\bBusiness Source License\b/i },
  { name: 'Commons Clause', terms: '不允许拿去卖', pattern: /\bCommons Clause\b/i },
  { name: 'Server Side Public License', terms: '不是 OSI 认可的开源许可证', pattern: /\bServer Side Public License\b/i },
  { name: 'GSAP Standard License', terms: '不是开源许可证，限制用在可视化动画工具里', pattern: /(?:gsap|greensock)\.com\/standard-license/i }
];

const isCode = name => /\.(?:[cm]?[jt]s|wasm|glsl|vert|frag|wgsl)$/i.test(name);
const isLicense = name => /^(?:(?:un)?licen[cs]e|copying)(?:[.-].*)?$|\.licen[cs]e(?:\.(?:md|txt))?$/i.test(path.posix.basename(name));
const isVendor = name => /(?:^|\/)vendor\//.test(name);
const list = names => `${names.slice(0, 3).join('、')}${names.length > 3 ? ` 等 ${names.length} 个文件` : ''}`;

// 许可证可以写成 MIT OR Apache-2.0：OR 有一个行就行，AND 每一个都要行
const meets = (license, accept) => license.replace(/[()]/g, ' ').split(/\s+OR\s+/i).some(part => part.split(/\s+AND\s+/i).every(id => accept(id.trim())));

const headBytes = 64_000; // 许可证写在文件开头，引擎有好几 MB，不用全读
function readHead(file) {
  const head = Buffer.alloc(headBytes);
  const handle = fs.openSync(file);
  try {
    return head.toString('utf8', 0, fs.readSync(handle, head));
  } finally {
    fs.closeSync(handle);
  }
}

function findRestricted(files) {
  const found = new Map();
  for (const [name, file] of files) {
    if (!isCode(name) && !isLicense(name)) continue;
    const head = readHead(file);
    for (const kind of restricted) if (kind.pattern.test(head)) found.set(kind, [...found.get(kind) ?? [], name]);
  }
  return [...found].map(([{ name, terms }, names]) => `${list(names)} 提到了 ${name}，${terms}。先看许可证原文，确认游戏能不能带着它公开，不行就换一个库`);
}

// credits.json 是陌生人写的，什么样子都可能
function readCredits(file) {
  if (fs.statSync(file).size > 1_000_000) return null;
  try {
    const credits = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(credits) ? credits.filter(credit => credit && typeof credit === 'object') : null;
  } catch {
    return null;
  }
}

const listedFiles = ({ files, file }) => [files, file].flat().filter(name => typeof name === 'string').map(name => name.normalize('NFC'));

function reviewCredits(credits, names) {
  const notes = [];
  const covered = new Set();
  for (const credit of credits) {
    const listed = listedFiles(credit);
    const mine = names.filter(name => listed.some(item => item.endsWith('/') ? name.startsWith(item) : name === item));
    for (const name of mine) covered.add(name);
    const title = [credit.name, listed[0]].find(text => typeof text === 'string' && text.trim()) ?? '有一项';
    const license = typeof credit.license === 'string' ? credit.license.trim() : '';
    const code = mine.some(name => isVendor(name) || isCode(name));
    if (!license) notes.push(`credits.json 里的 ${title} 没有写许可证`);
    else if (!meets(license, code ? isOpenSource : allowsRemix)) {
      notes.push(`credits.json 里的 ${title} 写的许可证是 ${license}，${code ? '不是 OSI 认可的开源许可证' : '不允许别人修改后再发布'}，或不在 SPDX 清单里。先看许可证原文，再决定能不能用`);
    }
  }
  const unlisted = names.filter(name => isVendor(name) && !isLicense(name) && !covered.has(name));
  if (unlisted.length) notes.push(`${list(unlisted)} 没有写进 credits.json，请补上作者、许可证和来源`);
  return notes;
}

// files 是会发布的文件，相对路径对应本机路径。返回要提醒的话，没有就是空的
export function reviewLibraries(files) {
  const names = [...files.keys()];
  const notes = findRestricted(files);
  if (files.has('credits.json')) {
    const credits = readCredits(files.get('credits.json'));
    return [...notes, ...credits ? reviewCredits(credits, names) : ['credits.json 读不出来，没法核对第三方库和素材的许可证']];
  }
  const vendor = names.filter(name => isVendor(name) && !isLicense(name));
  return vendor.length ? [...notes, `${list(vendor)} 像是第三方库，但没有 credits.json，请写明每个库的作者、许可证和来源`] : notes;
}
