# 给智能体的说明

这是一个完整、能直接玩的 2D 小游戏《拾灯》，用 Phaser 4.3.0 写成。照着用户的想法改它，改完仍然要能从头玩到尾。

## 文件

| 文件 | 里面是什么 |
|---|---|
| `design.md` | 一页设计：玩法、操作、胜负、美术方向。改玩法之前先改它 |
| `src/map.js` | 地图，一个字符是一格。图块编号也在这里 |
| `src/night.js` | 玩法。速度、心的数量、灯照多远，都在最上面的 `rules` 里 |
| `src/tiles.js` | 把地图拼成图块，地图写错了就报错。只换地图不用动它；多加一种东西，例如钥匙，要在这里记下它的位置 |
| `src/main.js` | 入口，把引擎、操作、面板和玩法接在一起 |
| `src/controls.js` | 键盘和触屏操作 |
| `src/shell.js` | 开始、暂停和结束面板，上方的数字，提示，静音，存档 |
| `src/boot.js` | 游戏打不开时，告诉玩家原因 |
| `index.html` | 面板和界面上的文字 |
| `src/theme.css`、`src/style.css` | 颜色、布局 |
| `assets/` | 图片和声音 |
| `credits.json` | `assets/` 和 `vendor/` 里每个文件的作者、许可证和来源 |
| `vendor/` | 引擎和摇杆的官方文件，不要改 |
| `tests/playtest.json` | 自动试玩的步骤，改了玩法要跟着改 |

## 运行和试玩

没有安装和构建。但 `index.html` 不能双击打开，要经过本机的网页服务器。有 Wishplay 就用它的两个工具：

- `preview`，命令是 `wishplay preview .`：在浏览器里打开，改了代码页面会自己刷新。
- `playtest`，命令是 `wishplay playtest .`：照 `tests/playtest.json` 里的步骤，用键盘和触屏各玩一段，带回截图、报错和游戏状态。加 `--layout` 可同时检查文字和按钮是否出界或重叠，加 `--sheet` 可把多张截图拼成一张，加 `--no-text` 可隐去文字拍无字截图，确认不看字也能分辨主角、路灯和影子。每改好一处就试一遍，截图也要看，没有报错不等于画面是对的。

没有 Wishplay 就用 `python3 -m http.server 8000`，改完自己刷新。

改了玩法、按键或面板，`tests/playtest.json` 也要改。键盘一段，触屏一段，都要玩到有进展，例如点亮第一盏灯。要等游戏进行到哪一步，就写 `until`，用 `window.__GAME__.state()` 里的值，例如 `state.collected === 1`。不要靠数秒数，电脑有快有慢。

自带的步骤只玩开头一段。要让程序从头玩到尾，就写一个会自己玩的脚本放进 `tests/`，先照平常的步骤开始游戏，再用 `run` 载入它：

```json
{ "run": "const bot = await import('./tests/bot.js'); bot.play()", "until": "state.done", "seconds": 120 }
```

从头玩到尾很花时间，不要写进 `tests/playtest.json`，另写一个步骤文件，用 `wishplay playtest . --steps 步骤.json` 跑。

脚本看 `window.__GAME__.state()` 决定怎么走，每隔 50–150 毫秒再决策一次以模拟人的反应，按键用 `dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight' }))`，松开是 `keyup`。不要直接改游戏里的数值，那样试不出操作有没有坏。

## 常见的改法

- **地图**：改 `src/map.js` 里的字符。每一行一样长，最外面一圈必须是走不过去的 `#`，每盏灯 `L` 都要走得到。写错了，`playtest` 会说出是第几行第几格。
- **看整张地图**：试玩时先等 `state.phase === 'ready'`，下一步写 `{ "run": "window.__GAME__.overview()", "shot": "整张地图" }`。
- **灯的数量**：灯是从地图里数出来的，但 `index.html` 和 `game.json` 里写着“八盏”，要跟着改。照到画面里的光最多画 12 处，再多就只画离镜头中间最近的。现在一共 11 处（8 盏灯、家门口的灯、手里的灯笼、萤火虫）。想同时看到更多，就调大 `src/main.js` 里的 `maxLights`。
- **图块**：编号从左到右、从上到下数，`town.png` 是 0 到 131，`dungeon.png` 是 132 到 263。有 Wishplay 时可以用 `sprite_inspect` 给图块表放大标号，或者用 `sprite_make` 按像素矩阵直接画新的 PNG 精灵图并自动写入 `credits.json`。新的地面写进 `ground`，草地上的小东西写进 `floor`，走不过去的写进 `things`。
- **人物和影子**：是 `dungeon.png` 里的第 99 和 121 块（只数这一张图，从 0 开始）。换成自己的图：放进 `assets/`，在 `night.js` 的 `preload()` 里载入，再改 `create()` 和 `leaveTrail()` 里用到的名字。换成自己的人物时，先用 `sprite_inspect` 检查各帧，再放进游戏里走一圈，有招式的打一遍。
- **声音**：放进 `assets/sounds/`，在 `preload()` 里载入，用 `this.sound.play()` 播放。用 wav 或 mp3，旧一点的 iPhone 放不了 ogg。有 Wishplay 时可以直接用 `sound_make` 生成可复现的 wav 音效并自动写入 `credits.json`；现在的三个声音是用 jsfxr 做的，打开 `credits.json` 里的网址可以接着调。
- **名字**：`index.html` 里有两处，`game.json` 里有一处，要一起改。名字很长时，在 `src/theme.css` 里把 `h1` 的字号调小。
- **数字和提示**：给元素写上 `data-show="名字"`，再用 `shell.show({ 名字: 值 })` 改；`shell.say('一句话')` 会在上方冒出来，几秒后消失。
- **结束面板**：在 `index.html` 里加一个 `<dialog id="名字">`，里面放一个 `data-do="start"` 的按钮，用 `shell.over('名字', { … })` 打开。
- **加一个按钮或面板**，例如选关、升级、图鉴：页面上写 `<button data-do="名字">`，再给 `main.js` 里的 `createShell({ … })` 加一个同名的函数。点了会调用它，并把按钮传进来。另开一个面板用 `shell.sheet('面板的 id')`，它叠在现在的面板上，按 Esc 或者点里面写着 `data-do="back"` 的按钮就收起。
- **多一个动作键**：`controls.js` 里只有一个动作键。要加就同时加一个按键和一个屏幕按钮，别只加一边。
- **换一种玩法**：留下 `controls.js`、`shell.js`、`boot.js` 和 `style.css`，重写 `map.js`、`tiles.js` 和 `night.js`。玩法要给 `main.js` 提供开始、暂停、继续、静音四个动作，载入完调用 `shell.ready()`，结束时调用 `shell.over()`。

## 一直要守住的

- 键盘和触屏都能从头玩到尾。手机横着、竖着拿，以及 320 像素宽的屏幕（试玩时 `screen` 写 `phone-small`），都能玩，文字和按钮不重叠。
- 只用相对路径，不联网。引擎、图片、声音都放在这个目录里。
- 换引擎版本时，把 `vendor/` 里的文件整个换成官方的新文件，再改 `game.json` 里的 `engine` 和 `credits.json`。
- 新加的图片和声音，要允许别人修改和再发布，例如 CC0 或 CC-BY，并写进 `credits.json`。
- 留着 `window.__GAME__`。它告诉智能体游戏进行到哪一步，新玩法的进度也写进去。
- 页面上不要让玩家复制命令去运行。

## Phaser 4 和旧版不一样的地方

网上的教程大多是 Phaser 3，照搬会报错。Phaser 官方给智能体写了[一套说明](https://github.com/phaserjs/phaser/tree/v4.3.0/skills)，动手前先读对应的那一篇，例如 `tilemaps`、`physics-arcade`、`lighting`、`particles`。从旧版搬代码时读 `v3-to-v4-migration`。最容易碰到的几处：

- 受灯光影响要写 `setLighting(true)`，没有 `setPipeline('Light2D')` 了。
- `addLight()` 最后一个数是光有多高，不写就只有半径的十分之一，只会照亮中间一小块。
- `preFX`、`postFX` 没有了。先 `enableFilters()`，再用 `filters.internal` 或 `filters.external`。
- `setTintFill(颜色)` 换成 `setTint(颜色).setTintMode(Phaser.TintModes.FILL)`。
- `Phaser.Geom.Point` 换成 `Phaser.Math.Vector2`。

地图很大时，可以改用 [Tiled](https://www.mapeditor.org) 画，Phaser 能直接读它导出的 JSON。

## 发布之前

1. 键盘一遍，触屏一遍，都从头玩到尾；做过对照试玩（挂机或乱走不会通关），并用 `--no-text` 看过无字截图。
2. 改 `game.json`：标题、简介、标签、适合的设备。`publishers` 写作者的 GitHub 用户名，`LICENSE` 里的名字也换掉。
3. `README.md` 和 `design.md` 跟着新玩法改。
4. 有 Wishplay 就用 `publish_check` 检查，命令是 `wishplay check .`。全部通过才算完。
5. 要发布到 GitHub，就用 `publish_prepare`，命令是 `wishplay prepare . --repo 作者/仓库名 --tag v1.0.0`。它只列出会公开的内容和要运行的命令，自己不会公开。先给作者看，作者明确同意，才能运行那些命令。封面是它打开游戏、点一下画面、按几个键以后自动截的，想换就改开局那一屏。
