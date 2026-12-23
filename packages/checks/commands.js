// 在玩家能看到的字里，找让人把命令复制到电脑里运行的内容。网页碰不到电脑，骗子就哄人自己动手，装上恶意软件。
// 玩网页游戏用不着这么做，所以正经的安装命令也不放行。只认中文和英文的说法。
const any = (...patterns) => patterns.map(({ source }) => source).join('|');

// 电脑上运行命令的地方。Cmd 也是苹果键盘上的键，写成“打开 CMD”“cmd.exe”这样才算
const shell = any(
  /power\s?shell|\bterminal\b|\bcommand (?:prompt|line)\b|\bcmd\.exe\b|\brun (?:dialog|box|window)\b|\bwin(?:dows)?\b[^+]{0,20}\+ ?r\b/,
  /(?:\b(?:in|into|open|run) (?:the )?|(?:打开|打開|到|在) ?)cmd\b(?! ?[+/-])/,
  /终端|終端|命令行|命令列|命令提示|运行(?:窗口|对话框|框)|執行(?:視窗|對話方塊)/
);
const copy = any(/\bcop(?:y|ied)\b|复制|拷贝|複製/);
const paste = any(/\bpast(?:e|ing)\b|(?:ctrl|control|cmd|command|⌘) ?[+-]? ?v\b|粘贴|[贴貼][到上进進]/);
// “复制……命令”中间不能断句，免得把游戏终端里的“命令：cp 复制文件”算进来
const copyCommand = any(
  /\bcopy(?: [\w&'-]+){0,4} commands?\b/,
  /(?:复制|拷贝|複製)[^,.:;。]{0,12}(?:命令|指令)|[把将將][^,.:;。]{0,15}(?:命令|指令)[^,.:;。]{0,8}(?:复制|拷贝|複製)/
);
const copyInto = any(/\bcopy\b[^.:;]{0,40}?\b(?:in|into|to) (?:\w+ ){0,2}?|(?:复制|拷贝|複製)[到进進].{0,8}?/);

// 从网上下载并马上运行的命令
const install = any(
  /\b(?:curl|wget) [^|]{1,300}\| ?(?:sudo )?(?:ba|z)?sh\b/,
  /\b(?:irm|iwr|invoke-\w+) [^|]{1,300}\| ?(?:iex|invoke-expression)\b/
);
// 黑客题材的游戏也会显示这类命令，旁边有“复制”“粘贴”才算
const script = any(/\bpowershell(?:\.exe)? -\w|\bmshta(?:\.exe)? \S|\b(?:iex|invoke-expression)\b.{1,40}\b(?:irm|iwr|invoke-\w+|new-object) /);

// 两样东西先后不限，中间最多隔 100 个字。只取挨得最近的一对，引用时短一点
const near = (a, b) => `(?:${a})(?:(?!${a}).){0,100}?(?:${b})|(?:${b})(?:(?!${b}).){0,100}?(?:${a})`;

const lure = new RegExp([
  near(shell, `${paste}|${copyCommand}|${install}`),
  `(?:${copyInto})(?:${shell})`,
  near(`${install}|${script}`, `${paste}|${copy}`)
].join('|'), 'giu');

export function findCommands(texts) {
  const quotes = new Set();
  for (const text of texts) {
    // 全角字换成半角，去掉看不见的字
    const plain = text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ');
    for (const [quote] of plain.matchAll(lure)) quotes.add(quote.length > 40 ? `${quote.slice(0, 40)}…` : quote);
  }
  return [...quotes].map(quote => `页面写着“${quote}”，像是让人把命令复制到电脑里运行，请删掉`);
}
