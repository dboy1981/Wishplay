# 给智能体的说明

《未命名》还没有玩法。这是一个空白起点：操作、面板、手机适配和试玩接口都是通的，其他的照用户的创意从零做。做完要能从头玩到尾。

## 先做什么

1. 读 `design.md`。有“用户的创意”那一段，就以它为准，把下面的设计填完。创意里最特别的地方先做，不要改成常见的玩法。
2. 定画面怎么画，见下面的“画面用什么”。
3. 先做出一局能玩完的，再加内容、画面和声音。

## 文件

| 文件 | 里面是什么 |
|---|---|
| `design.md` | 一页设计：创意、玩法、操作、胜负、美术方向。改玩法之前先改它 |
| `src/game.js` | 玩法，现在是空的。东西多了就拆成几个文件，规则和画面分开放 |
| `src/input.js` | 键盘、鼠标和手指。按一下、点一下、一直按着、拖动 |
| `src/main.js` | 入口，把操作、面板和玩法接在一起 |
| `src/shell.js` | 开始、暂停和结束面板，上方的数字，提示，静音，存档 |
| `src/boot.js` | 游戏打不开时，告诉玩家原因 |
| `index.html` | 面板和界面上的文字 |
| `src/theme.css`、`src/style.css` | 颜色、布局 |
| `credits.json` | 每个素材和引擎文件的作者、许可证和来源，现在是空的 |
| `tests/playtest.json` | 自动试玩的步骤，写了玩法要跟着改 |

## 画面用什么

照创意选，不用都会用到：

- **文字、卡牌、经营、问答**：直接用网页元素。在 `index.html` 的 `#game` 后面加一个 `<main id="board">`，样式写进 `src/theme.css`，开头写上 `position: absolute; inset: 0`。能点的东西用 `<button>`，键盘自然也能选。不要把按钮放进 `#game`，那里的手指归游戏管，手机上点按钮没有反应。内容长要滚动的，给那一块写 `overflow: auto; touch-action: pan-y`。
- **棋盘、图形、简单动作**：在 `#game` 里放一个 `<canvas>`，用浏览器自带的 2D 画图。画布的像素要乘上 `devicePixelRatio`，用 `ResizeObserver` 跟着 `#game` 变大变小。
- **很多会动的角色、物理、3D**：用引擎，例如 Phaser 或 Three.js。从官方发布包里拿能直接在网页里用的文件（ES 模块），连许可证一起放进 `vendor` 目录，在 `index.html` 里用 `importmap` 指过去。版本写进 `game.json` 的 `engine`，例如 `phaser@4.3.0`，来源写进 `credits.json`。不要从网上的地址载入。

## 运行和试玩

没有安装和构建。但 `index.html` 不能双击打开，要经过本机的网页服务器。有 Wishplay 就用它的两个工具：

- `preview`，命令是 `wishplay preview .`：在浏览器里打开，改了代码页面会自己刷新。
- `playtest`，命令是 `wishplay playtest .`：照 `tests/playtest.json` 里的步骤，用键盘和触屏各玩一段，带回截图、报错和游戏状态。加 `--layout` 可同时检查文字和按钮是否出界或重叠，加 `--sheet` 可把多张截图拼成一张。每改好一处就试一遍，截图也要看，没有报错不等于画面是对的。

没有 Wishplay 就用 `python3 -m http.server 8000`，改完自己刷新。

自带的步骤只试了开始、按一下和暂停。有了玩法，就换成真的玩到有进展。要等游戏进行到哪一步，就写 `until`，用 `window.__GAME__.state()` 里的值，不要靠数秒数，电脑有快有慢。

要从头玩到尾，就写一个会自己玩的脚本放进 `tests/`，看 `window.__GAME__.state()` 决定怎么走，像真人一样按键或点击，再用 `run` 载入它。不要直接改游戏里的数值，那样试不出操作有没有坏。

## 面板怎么用

- **数字**：给元素写上 `data-show="名字"`，再用 `shell.show({ 名字: 值 })` 改。
- **提示**：`shell.say('一句话')` 会在上方冒出来，几秒后消失。
- **结束一局**：先停下自己的循环，再调用 `shell.over('over', { result: '1:05' })`，会打开 `index.html` 里的结束面板。胜利和失败要分开，就写两个 `<dialog>`。
- **加一个按钮**：页面上写 `<button data-do="名字">`，再给 `main.js` 里的 `createShell({ … })` 加一个同名的函数。
- **另开一个面板**，例如选关、图鉴：用 `shell.sheet('面板的 id')`，按 Esc 或者点写着 `data-do="back"` 的按钮就收起。
- **存档**：从 `shell.js` 引入 `saved`，用 `saved.get('名字')` 和 `saved.set('名字', 值)`。
- **名字**：`index.html` 里有两处，`game.json`、`README.md` 和这个文件里各有一处，要一起改。

## 一直要守住的

- 键盘和触屏都能从头玩到尾。手机横着、竖着拿，以及 320 像素宽的屏幕（试玩时 `screen` 写 `phone-small`），都能玩，文字和按钮不重叠。
- 只用相对路径，不联网。引擎、图片、声音都放在这个目录里。
- 新加的图片和声音，要允许别人修改和再发布，例如 CC0 或 CC-BY，并写进 `credits.json`。有 Wishplay 时，`sound_make` 做音效，`sprite_make` 画像素图，会自动登记。
- 留着 `window.__GAME__`。它告诉智能体游戏进行到哪一步，玩法的进度都写进去。
- 页面上不要让玩家复制命令去运行。

## 发布之前

1. 键盘一遍，触屏一遍，都从头玩到尾。
2. 改 `game.json`：标题、简介、标签、适合的设备。简介没有换掉，检查不会通过。`publishers` 写作者的 GitHub 用户名，`LICENSE` 里的名字也换掉。
3. `README.md` 和 `design.md` 里括号里的话都换成真的内容。
4. 有 Wishplay 就用 `publish_check` 检查，命令是 `wishplay check .`。全部通过才算完。
5. 要发布到 GitHub，就用 `publish_prepare`，命令是 `wishplay prepare . --repo 作者/仓库名 --tag v1.0.0`。它只列出会公开的内容和要运行的命令，自己不会公开。先给作者看，作者明确同意，才能运行那些命令。
