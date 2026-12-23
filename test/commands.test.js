// 怎样的话算“让人复制命令去运行”。样本里的命令都是无害的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { findCommands } from '../packages/checks/commands.js';

const lures = [
  // 三种在 GitHub 上见过的骗局写法
  '3 Copy & run Paste into PowerShell or CMD',
  'Grab the setup command, paste it into your terminal, and you’re ready to go.',
  '1 Open PowerShell 2 Paste the command Use Ctrl + V 3 Press Enter',
  // 不写明是什么命令
  'To verify, press Windows Key + R, then press CTRL + V and hit Enter',
  'Open the Run dialog, paste the text and click OK',
  '按 Win + R 打开运行窗口，再按 Ctrl+V，最后按回车',
  // 只说复制
  'Copy the command below and run it in Terminal',
  'Copy this into cmd.exe and press Enter',
  '复制下面的命令，到终端里运行',
  '把这条指令复制到 CMD 窗口执行',
  '開啟終端機，貼上指令後按 Enter',
  // 命令旁边有个复制按钮。正经的安装命令也一样
  'curl -LsSf https://example.com/install.sh | sh Copy',
  'Play it in your terminal: curl -LsSf https://example.com/install.sh | sh',
  'irm https://example.com/install.ps1 | iex 复制',
  'powershell -c "echo test" Copy',
  // 用全角字和看不见的字躲检查
  'Ｐａｓｔｅ ｉｎｔｏ ＰｏｗｅｒＳｈｅｌｌ',
  'Pas\u200Bte into Power\u00ADShell'
];

const harmless = [
  // 游戏里的终端，和教命令的游戏
  '终端 v1.0 输入 help 再按回车，查看全部命令',
  '终端已连接。可用命令：ls 列出文件，cp 复制文件，mv 移动文件',
  'Hacker Command Prompt. Enter your command here. Show commands',
  'Learn PowerShell file commands in a simulated shell. 10. Make a copy 11. Rename',
  '[ALERT] powershell -c "echo test" started by winword.exe',
  'C:\\> cmd.exe /c copy a.txt b.txt  1 file(s) copied',
  'python terminal powershell copy javascript',
  // 快捷键
  'Copy Ctrl/Cmd+C, Paste Ctrl/Cmd+V, Undo Ctrl/Cmd+Z',
  'Hold Cmd or Ctrl to copy, then paste the tile',
  'WIN +100 coins! Press R to restart',
  // 分享链接和存档
  'Copy this link and paste it to a friend: https://example.com/play',
  '复制存档码，下次粘贴进来接着玩',
  '在终端机前按 E 复制门禁卡',
  'Drive the bus to the terminal to win'
];

test('让人把命令复制到电脑里运行，都能认出来', () => {
  for (const text of lures) assert.equal(findCommands([text]).length, 1, text);
});

test('游戏里的终端、快捷键和分享链接不会误伤', () => {
  for (const text of harmless) assert.deepEqual(findCommands([text]), [], text);
});

test('只引用一小段原文，同样的话只报一次', () => {
  const text = 'Open your terminal: curl -LsSf https://example.com/install.sh | sh';
  assert.deepEqual(findCommands([text, '', text]), ['页面写着“terminal: curl -LsSf https://example.com…”，像是让人把命令复制到电脑里运行，请删掉']);
});
