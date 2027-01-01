# 给智能体的说明

这是一个完整、能直接玩的 3D 小游戏《踏云》，用 Three.js r188 写成。照着用户的想法改它，改完仍然要能从头玩到尾。

## 文件

| 文件 | 里面是什么 |
|---|---|
| `design.md` | 一页设计：玩法、操作、胜负、美术方向。改玩法之前先改它 |
| `src/level.js` | 关卡：浮台、金币、旗子、花草放在哪里 |
| `src/player.js` | 跑、跳、落地。手感都在最上面的 `rules` 里 |
| `src/run.js` | 一局里的规则：浮台怎么动、捡金币、掉下去、过关 |
| `src/view.js` | 画面：模型、灯光、云、镜头和小动画 |
| `src/sound.js` | 声音 |
| `src/main.js` | 入口，把操作、面板、规则、画面和声音接在一起 |
| `src/controls.js` | 键盘和触屏操作 |
| `src/shell.js` | 开始、暂停和结束面板，上方的数字，提示，静音，存档 |
| `src/boot.js` | 游戏打不开时，告诉玩家原因 |
| `index.html` | 面板和界面上的文字 |
| `src/theme.css`、`src/style.css` | 颜色和天空、布局 |
| `assets/` | 模型、图片和声音 |
| `credits.json` | `assets/` 和 `vendor/` 里每个文件的作者、许可证和来源 |
| `vendor/` | 引擎和摇杆的官方文件，不要改 |
| `tests/playtest.json` | 自动试玩的步骤，改了玩法要跟着改 |

`level.js`、`player.js` 和 `run.js` 只算数，不画画，也不依赖浏览器，可以直接在 Node.js 里导入，让程序试跑整关。

## 运行和试玩

没有安装和构建。但 `index.html` 不能双击打开，要经过本机的网页服务器。有 Wishplay 就用它的两个工具：

- `preview`，命令是 `wishplay preview .`：在浏览器里打开，改了代码页面会自己刷新。
- `playtest`，命令是 `wishplay playtest .`：照 `tests/playtest.json` 里的步骤，用键盘和触屏各玩一段，带回截图、报错和游戏状态。加 `--layout` 可同时检查文字和按钮是否出界或重叠，加 `--sheet` 可把多张截图拼成一张，加 `--no-text` 可隐去文字拍无字截图，确认不看字也能分辨浮台、落点光圈、金币和终点。每改好一处就试一遍，截图也要看，没有报错不等于画面是对的。

没有 Wishplay 就用 `python3 -m http.server 8000`，改完自己刷新。

改了玩法、按键或面板，`tests/playtest.json` 也要改。键盘一段，触屏一段，都要玩到有进展，例如捡到第一枚金币。要等游戏进行到哪一步，就写 `until`，用 `window.__GAME__.state()` 里的值，例如 `state.collected === 1`。不要靠数秒数，电脑有快有慢。

自带的步骤只玩开头一段。要让程序从头玩到尾，就写一个会自己玩的脚本放进 `tests/`，先照平常的步骤开始游戏，再用 `run` 载入它：

```json
{ "run": "const bot = await import('./tests/bot.js'); bot.play()", "until": "state.done", "seconds": 120 }
```

从头玩到尾很花时间，不要写进 `tests/playtest.json`，另写一个步骤文件，用 `wishplay playtest . --steps 步骤.json` 跑。

脚本看 `window.__GAME__.state()` 决定怎么走，每隔 50–150 毫秒再决策一次以模拟人的反应，按键用 `dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight' }))`，松开是 `keyup`。不要直接改游戏里的数值，那样试不出操作有没有坏。

## 常见的改法

- **关卡**：改 `src/level.js`。单位是米，`at` 是浮台顶面正中间，往画面远处走 z 变小。跳一次能上 1.2 米高、过 2 米宽的空隙，跳两次大约 2.1 米高、3.5 米宽，浮台之间不要超过这个距离。
- **会动的浮台**：写 `to` 和 `seconds`。前面一定要有一块站得稳的地方，让玩家等它过来。不要接在会掉的浮台后面，否则玩家只能站着跟它掉下去。
- **手感**：改 `player.js` 里的 `rules`。调了速度、重力或跳跃，关卡里的距离也要重新看一遍。
- **换模型**：用 GLB 格式，放进 `assets/models/`，在 `level.js` 里写文件名（不带 `.glb`），大小写进 `sizes`。原点要在底面正中间。模型引用的贴图也要放好，路径不变。有 Wishplay 时，先用 `model_inspect` 查面数、原点、缺件并看多角度拼图（还可顺手拍透明背景 2D 卡面立绘），再用 `model_optimize` 合并网格、Meshopt 压缩并生成多档 LOD。加载经过 Meshopt 压缩的模型时，引入 `vendor/three/addons/libs/meshopt_decoder.module.js` 并调用 `loader.setMeshoptDecoder(MeshoptDecoder)`；需要自由缩放/旋转镜头时，可直接引入 `vendor/three/addons/controls/OrbitControls.js`。
- **换主角**：主角要有 `idle`、`walk`、`jump` 三个动作，脸朝 z 轴的正方向。名字不一样，就改 `view.js` 里的 `drawHero()`。
- **声音**：放进 `assets/sounds/`，在 `main.js` 最后的 `sound.load()` 里加上名字，用 `sound.play()` 播放。用 wav 或 mp3，旧一点的 iPhone 放不了 ogg。有 Wishplay 时可以直接用 `sound_make` 生成可复现的 wav 音效并自动写入 `credits.json`。
- **新的事件**：`run.js` 的 `step()` 返回这一刻发生了什么，例如 `'coin'`。加一种新的，就在 `main.js` 的 `reactions` 里写出声音和动作。
- **名字**：`index.html` 里有两处，`game.json` 里有一处，要一起改。名字很长时，在 `src/theme.css` 里把 `h1` 的字号调小。
- **数字和提示**：给元素写上 `data-show="名字"`，再用 `shell.show({ 名字: 值 })` 改；`shell.say('一句话')` 会在上方冒出来，几秒后消失。浮台上写 `say`，第一次踩上去就会说。
- **结束面板**：在 `index.html` 里加一个 `<dialog id="名字">`，里面放一个 `data-do="start"` 的按钮，用 `shell.over('名字', { … })` 打开。
- **加一个按钮或面板**，例如选关、升级、图鉴：页面上写 `<button data-do="名字">`，再给 `main.js` 里的 `createShell({ … })` 加一个同名的函数。点了会调用它，并把按钮传进来。另开一个面板用 `shell.sheet('面板的 id')`，它叠在现在的面板上，按 Esc 或者点里面写着 `data-do="back"` 的按钮就收起。
- **多一个动作键**：`controls.js` 里只有一个动作键。要加就同时加一个按键和一个屏幕按钮，别只加一边。
- **斜坡、滚动的球、复杂碰撞**：这里的碰撞只认方块和圆台。需要更多时，换成 [Rapier](https://rapier.rs)：从 npm 包 `@dimforge/rapier3d-compat` 0.21.0 里拿 `dist` 下的 rapier.mjs 和许可证，放进 `vendor/` 下面自己的目录，来源写进 `credits.json`。压缩后多约 1.6 MB。载入时先空跑 60 步，不然手机上开局会卡一下；会被撞开的东西，要给快的那个开 `setCcdEnabled(true)`；长路面用一整张网格，不要一块块拼。
- **跑得更快**：速度加到平常的好几倍，或者加了冲刺，就用最高速度把每种障碍撞 10 次，确认不会穿过去。

## 一直要守住的

- 键盘和触屏都能从头玩到尾。手机横着、竖着拿，以及 320 像素宽的屏幕（试玩时 `screen` 写 `phone-small`），都能玩，文字和按钮不重叠。竖着拿时画面窄，下一块浮台要看得见。
- 只用相对路径，不联网。引擎、模型、声音都放在这个目录里。
- 换引擎版本时，把 `vendor/three/` 里的文件整个换成官方的新文件，再改 `game.json` 里的 `engine` 和 `credits.json`。
- 新加的模型和声音，要允许别人修改和再发布，例如 CC0 或 CC-BY，并写进 `credits.json`。
- 留着 `window.__GAME__`。它告诉智能体游戏进行到哪一步，新玩法的进度也写进去。
- 页面上不要让玩家复制命令去运行。

## Three.js r188 要注意的地方

- 后期效果、更多载入器这些插件不在主文件里。从[同一个版本的 examples/jsm](https://github.com/mrdoob/three.js/tree/r188/examples/jsm) 拿，放进 `vendor/three/addons/` 里相同的位置，它引用的文件也要一起拿。
- `PCFSoftShadowMap` 没有了，默认的阴影已经是柔和的。
- `Clock` 不建议再用。时间用 `setAnimationLoop()` 传进来的那个。
- 灯光用的是新的强度单位，网上旧例子里的 `1` 会偏暗，这里用 2 到 3。
- 自己载入的颜色贴图要设 `texture.colorSpace = THREE.SRGBColorSpace`，不然颜色发白。

## 发布之前

1. 键盘一遍，触屏一遍，都从头玩到尾；做过对照试玩（只按前进不跳或乱走不能到达终点），并用 `--no-text` 看过无字截图。
2. 改 `game.json`：标题、简介、标签、适合的设备。`publishers` 写作者的 GitHub 用户名，`LICENSE` 里的名字也换掉。
3. `README.md` 和 `design.md` 跟着新玩法改。
4. 有 Wishplay 就用 `publish_check` 检查，命令是 `wishplay check .`。全部通过才算完。
5. 要发布到 GitHub，就用 `publish_prepare`，命令是 `wishplay prepare . --repo 作者/仓库名 --tag v1.0.0`。它只列出会公开的内容和要运行的命令，自己不会公开。先给作者看，作者明确同意，才能运行那些命令。封面是它打开游戏、点一下画面、按几个键以后自动截的，想换就改开局那一屏。
