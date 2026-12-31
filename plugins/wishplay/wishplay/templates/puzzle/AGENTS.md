# 给智能体的说明

这是一个完整、能直接玩的解谜小游戏《引月》，没有用引擎，画面用浏览器自带的 Canvas 画。照着用户的想法改它，改完仍然要能从头玩到尾。

## 文件

| 文件 | 里面是什么 |
|---|---|
| `design.md` | 一页设计：玩法、操作、胜负、美术方向。改玩法之前先改它 |
| `src/levels.js` | 所有的关卡，一个字符是一格。大多数时候只改这里 |
| `src/garden.js` | 规则：怎么走、怎么推、光怎么拐弯。只算数，不画画，每个字符是什么写在最上面 |
| `src/solver.js` | 求解：最少几步能过。提示和关卡核对都用它，改了规则要一起改 |
| `src/view.js` | 画面，全部用代码画 |
| `src/sound.js` | 声音和曲子，全部用代码合成 |
| `src/input.js` | 键盘、滑动和点击，合成“往哪边走一步” |
| `src/main.js` | 入口，把操作、面板、规则、画面和声音接在一起 |
| `src/shell.js` | 开始、暂停和结束面板，上方的数字，提示，静音，存档 |
| `src/boot.js` | 游戏打不开时，告诉玩家原因 |
| `index.html` | 面板和界面上的文字 |
| `src/theme.css`、`src/style.css` | 颜色、布局 |
| `credits.json` | `assets/` 里每个文件的作者、许可证和来源 |
| `tests/levels.js` | 逐关求解，核对解得开、步数写对了 |
| `tests/playtest.json`、`tests/bot.js` | 自动试玩的步骤，和会自己通关的玩家 |

## 运行和试玩

没有安装和构建。但 `index.html` 不能双击打开，要经过本机的网页服务器。有 Wishplay 就用它的两个工具：

- `preview`，命令是 `wishplay preview .`：在浏览器里打开，改了代码页面会自己刷新。
- `playtest`，命令是 `wishplay playtest .`：照 `tests/playtest.json` 里的步骤，用键盘和触屏各玩一段，带回截图、报错和游戏状态。加 `--layout` 可同时检查文字和按钮是否出界或重叠，加 `--sheet` 可把多张截图拼成一张，加 `--no-text` 可隐去文字拍无字截图，确认不看字也能分辨镜子、光路和昙花。每改好一处就试一遍，截图也要看，没有报错不等于画面是对的。

没有 Wishplay 就用 `python3 -m http.server 8000`，改完自己刷新。

改了关卡或规则，先运行 `node tests/levels.js`，再让自动玩家把每一关都走一遍：

```json
{ "run": "const bot = await import('./tests/bot.js'); await bot.play()", "seconds": 240 }
```

通关要好几分钟，不要写进 `tests/playtest.json`，另写一个步骤文件，用 `wishplay playtest . --steps 步骤.json` 跑。

它看 `window.__GAME__.state()` 里的 `rows` 算出怎么走，再真的按键。写 `bot.play({ by: 'swipe' })` 是滑手指，`by: 'tap'` 是点格子，`to: 5` 是只玩到第 5 关。试之前先照平常的步骤开始游戏。不要直接改游戏里的数，那样试不出操作有没有坏。

改关卡的时候，`window.__GAME__.go(7)` 直接打开第 7 关。

## 常见的改法

- **加一关**：在 `src/levels.js` 里照着写。每一行一样长，最外面一圈是 `#` 或者月亮，`least` 随便写一个，`node tests/levels.js` 会告诉你该写多少。名字不能重，过关记录是按名字存的。手机竖着拿，一关最好不超过 9 格宽、10 格高。
- **一关好不好玩**：不看步数多少，看要不要换着推。一直往一个方向推就过了的，没有意思。石头和水只留有用的，或者挪到不碍事的角上当装饰。
- **第一关就是封面**：发布时的封面是打开游戏、点一下画面、按几个方向键以后自动截的。第一关里要有月光、有开着的花，按一遍右、下、左、上还不能刚好过关。
- **加一种镜子或者机关**：`garden.js` 里加字符和规则，`solver.js` 里加同样的规则，`view.js` 里画出来，三处要一致。加完用 `node tests/levels.js` 和自动玩家对一遍，两边算得不一样就会卡住。
- **换一个题材**：规则不用动，改 `view.js` 里的颜色和画法就行，例如把月光换成激光、镜子换成棱镜、兔子换成机器人。想用图片，就放进 `assets/`，载入完再调用 `shell.ready()`，画的地方换成 `drawImage`。
- **换一种解谜玩法**，例如推箱子、滑冰、接水管：留下 `input.js`、`shell.js`、`boot.js` 和 `style.css`，重写 `garden.js`、`solver.js` 和 `levels.js`。规则写成“不画画、只算数”的样子，求解、撤销、提示和自动玩家就都能接着用。
- **数字和提示**：给元素写上 `data-show="名字"`，再用 `shell.show({ 名字: 值 })` 改；`shell.say('一句话')` 会在上方冒出来，几秒后消失。
- **加一个按钮**：页面上写 `<button data-do="名字">`，在 `main.js` 的 `createShell({ … })` 里写一个同名的函数。快捷键写在它下面。
- **名字**：`index.html` 里有两处，`game.json` 里有一处，要一起改。名字很长时，在 `src/theme.css` 里把 `h1` 的字号调小。

## 一直要守住的

- 键盘和触屏都能从头玩到尾。手机横着、竖着拿，以及 320 像素宽的屏幕（试玩时 `screen` 写 `phone-small`），都能玩，文字和按钮不重叠。
- 撤销、重来、提示一直能用。提示算得要快，一关超过 1.5 秒，`tests/levels.js` 会提醒。
- 只用相对路径，不联网。图片、声音都放在这个目录里。
- 新加的图片和声音，要允许别人修改和再发布，例如 CC0 或 CC-BY，并写进 `credits.json`。
- 留着 `window.__GAME__`。它告诉智能体游戏进行到哪一步，新玩法的进度也写进去。
- 页面上不要让玩家复制命令去运行。

## 发布之前

1. `node tests/levels.js` 没有问题，自动玩家用按键和手指各通关一遍。
2. 改 `game.json`：标题、简介、标签、适合的设备。`publishers` 写作者的 GitHub 用户名，`LICENSE` 里的名字也换掉。
3. `README.md` 和 `design.md` 跟着新玩法改。
4. 有 Wishplay 就用 `publish_check` 检查，命令是 `wishplay check .`。全部通过才算完。
5. 要发布到 GitHub，就用 `publish_prepare`，命令是 `wishplay prepare . --repo 作者/仓库名 --tag v1.0.0`。它只列出会公开的内容和要运行的命令，自己不会公开。先给作者看，作者明确同意，才能运行那些命令。
