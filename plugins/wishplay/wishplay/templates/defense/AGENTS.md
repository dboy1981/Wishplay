# 给智能体的说明

这是一个完整、能直接玩的塔防小游戏《年来了》，用 Phaser 4.3.0 写成。照着用户的想法改它，改完仍然要能从头玩到尾。

## 文件

| 文件 | 里面是什么 |
|---|---|
| `design.md` | 一页设计：玩法、年兽、难度、美术方向。改玩法之前先改它 |
| `src/balance.js` | 所有的数：开局的钱和福，每种年兽，每种塔的三级，每一波来什么。大多数时候只改这里 |
| `src/map.js` | 路、石台、村子各在哪里 |
| `src/rules.js` | 规则：年兽怎么走，塔怎么打，怎么算输赢。只算数，不画画，在 Node.js 里也能跑 |
| `src/village.js` | 画面：把规则算出来的局面画出来，把发生的事演出来。提示的话也在这里 |
| `src/ground.js` | 雪地、路、石台、树和房子，画成一整张图 |
| `src/effects.js` | 火花、纸屑、波纹、烟花、飘雪和闪光 |
| `src/view.js` | 屏幕有多大，地图横着放还是竖着放，放大几倍 |
| `src/menu.js`、`src/paints.js` | 屏幕上的数字、预告、摆塔和升级的菜单；每种塔的颜色 |
| `src/input.js` | 键盘、鼠标和手指，都翻译成同一套动作 |
| `src/music.js` | 配乐，用代码合成的鼓点和五声调子 |
| `src/main.js` | 入口，把上面这些接在一起 |
| `src/shell.js` | 开始、暂停和结束面板，上方的数字，提示，静音，存档 |
| `src/boot.js` | 游戏打不开时，告诉玩家原因 |
| `index.html` | 面板和界面上的文字 |
| `src/theme.css`、`src/style.css` | 颜色和这个游戏自己的界面、几个模板共用的布局。要改就改 `theme.css` |
| `assets/` | 图片和音效 |
| `credits.json` | `assets/` 和 `vendor/` 里每个文件的作者、许可证和来源 |
| `vendor/` | 引擎的官方文件，不要改 |
| `tests/simulate.mjs` | 不开浏览器，用几种打法各打几十局，看难度合不合适 |
| `tests/bot.js` | 自动玩家，发真的按键和手指动作，从头玩到尾 |
| `tests/playtest.json` | 自动试玩的步骤，改了玩法要跟着改 |
| `tests/whole-game.json` | 从头玩到尾的步骤，键盘、触屏各守到零点一次 |

## 运行和试玩

没有安装和构建。但 `index.html` 不能双击打开，要经过本机的网页服务器。有 Wishplay 就用它的两个工具：

- `preview`，命令是 `wishplay preview .`：在浏览器里打开，改了代码页面会自己刷新。
- `playtest`，命令是 `wishplay playtest .`：照 `tests/playtest.json` 里的步骤，用键盘和触屏各玩一段，带回截图、报错和游戏状态。加 `--layout` 可同时检查文字和按钮是否出界或重叠，加 `--sheet` 可把多张截图拼成一张，加 `--no-text` 可隐去文字拍无字截图，确认不看字也能分辨石台、塔种、射程与年兽。每改好一处就试一遍，截图也要看，没有报错不等于画面是对的。

没有 Wishplay 就用 `python3 -m http.server 8000`，改完自己刷新。

`tests/playtest.json` 只玩到第三波。改了按键、菜单或者规则，还要从头玩到尾，键盘、触屏各守到零点一次，大约六分钟。步骤写在 `tests/whole-game.json` 里，用 `wishplay playtest . --steps tests/whole-game.json` 跑；用 `playtest` 工具时，把里面的 `runs` 一段一段交给它。

里面的自动玩家是 `tests/bot.js`。它看 `window.__GAME__.state()` 决定摆什么，自己会开两倍速。想看别的打法，在开始游戏以后加一步：

```json
{ "run": "const bot = await import('./tests/bot.js'); bot.play('touch', 'careless')", "until": "state.done", "seconds": 400 }
```

第一个参数是 `'keys'` 或 `'touch'`。第二个写 `'careless'` 是乱摆，写 `'idle'` 是什么都不做，这两种应该输。

只想看某一刻的画面，不用从头打。先开始游戏，再用 `run` 直接改局面。这样看到的不算试玩：

```json
{ "run": "const { village } = await import('./src/main.js'); const s = village.siege; Object.assign(s.spots[4], { kind: 'cracker', level: 3 }); s.wave = 11; s.countdown = 0; s.coins = 500" }
```

## 改难度

先改 `src/balance.js`，再运行 `node tests/simulate.mjs`。后面加个数是每种打法打几局，例如 `node tests/simulate.mjs 100`。改完应该还是这样：

- 搭配着用、位置也挑好（`tests/bot.js` 里的那张单子），几乎总能守住，福剩六个到十个。
- 知道搭配、位置随便摆，三成到六成守得住。
- 只用一种塔，都守不住。随手乱摆，十局里最多赢一两局。
- 改了核心机制（例如灯笼的减速或增伤）时，用同一组固定种子临时关掉该机制再跑一遍，确认胜率或满福率明显下降，避免机制形同虚设。

哪种年兽在哪一波放跑得最多，看 `step()` 以后 `take()` 拿到的 `enter` 事件。

## 常见的改法

- **加一波、改一波**：`balance.js` 的 `waves`，一行一波，`[哪种, 几只, 隔多久出来一只, 晚多久开始]`。波数是数出来的，但“十二波”写在 `README.md` 和 `design.md` 里，`village.js` 的 `hour` 按一波十分钟算到零点，要一起改。
- **改路和石台**：`map.js` 的 `corners` 是路的拐点，`pads` 是石台。石台占两格见方，离路中间至少 1.6 格，彼此至少隔 2 格。改完用方向键把每座石台走一遍，再看横着、竖着拿的截图，树和房子会自己让开。
- **加一种塔**：`balance.js` 的 `towers` 里加三级，`rules.js` 的 `work()` 里写它怎么打，`paints.js` 里给一个颜色，画一张 `assets/名字.png`（三帧，每帧 28×38，脚底在第 36 行），在 `village.js` 的 `sheets` 里登记，`play()` 里演它打出来的样子，`menu.js` 的 `describe()` 里写一句话。菜单是按 `towers` 自动排的，超过四种要改 `theme.css` 和 `input.js` 里的数字键。
- **加一种年兽**：`balance.js` 的 `beasts` 里加一行，画四帧走路，脸朝右，在 `village.js` 的 `sheets` 和 `stride` 里登记，`announce()` 里写第一次来的时候说什么，`finish()` 里写放跑它以后给什么建议，`theme.css` 里给预告图标一个大小。
- **画新图**：有 Wishplay 时用 `sprite_make` 按像素矩阵画，用 `sprite_inspect` 的 `animations` 检查走路时脚底飘不飘。描边用深紫 `#1a1230`，不用纯黑。
- **声音**：放进 `assets/sounds/`，在 `village.js` 的 `noises` 里登记，用 `this.hear('名字', { volume, detune, every })` 播放。`every` 是隔多少毫秒才能再响一次，一群年兽一起挨打的时候不会糊成一片。用 wav 或 mp3，旧一点的 iPhone 放不了 ogg。
- **配乐**：`music.js` 最上面是谱子和鼓点，写成 1 2 3 5 6。
- **提示**：`this.hint('名字', '触屏的说法', '键盘的说法')`，每个名字只说一次。`this.say('一句话')` 会在上方冒出来，几秒后消失，字多了只在标点后面换行。写在 `index.html` 里的句子，数字两边的空格写成 `&nbsp;`，才不会从那里断开。
- **名字**：`index.html` 里有两处，`game.json` 里有一处，要一起改。标题是文字，金边和描边写在 `theme.css` 的 `h1` 里。
- **换一个题材**：规则不用动。换掉 `assets/` 里的图、`ground.js` 里的地面颜色、`village.js` 最上面的 `colors` 和各处的名字就行。

## 一直要守住的

- `rules.js`、`balance.js`、`map.js` 不碰画面，也不用浏览器才有的东西，不然 `tests/simulate.mjs` 跑不起来。画面只读局面，玩家做的事都走 `village.js` 的 `act()`。
- 键盘和触屏都能从头玩到尾。手机横着、竖着拿，以及 320 像素宽的屏幕（试玩时 `screen` 写 `phone-small`），都能玩，文字和按钮不重叠，按钮至少 44 像素。
- 玩到一半转屏，局面不变。位置都用 `view.place()` 算，不要自己写死。
- 画面按物理像素整数倍放大，画的东西都落在整数的像素上。
- 发布时的封面是打开游戏、点一下画面、按回车、空格和四个方向键以后自动截的。所以开局那几秒就要有年兽、有灯、有爆竹在响。
- 灯很费显卡，`main.js` 的 `maxLights` 是 32，现在最多用到 29 盏（11 座石台、9 座房子、村门、钟亭、6 道闪光，再加首领）。没亮的要 `setVisible(false)`。再多就要调大，先在旧手机上试。
- 只用相对路径，不联网。引擎、图片、声音都放在这个目录里。
- 换引擎版本时，把 `vendor/` 里的文件整个换成官方的新文件，再改 `game.json` 里的 `engine` 和 `credits.json`。
- 新加的图片和声音，要允许别人修改和再发布，例如 CC0 或 CC-BY，并写进 `credits.json`。
- 留着 `window.__GAME__`。它告诉智能体游戏进行到哪一步，新玩法的进度也写进去。
- 页面上不要让玩家复制命令去运行。

## Phaser 4 和旧版不一样的地方

网上的教程大多是 Phaser 3，照搬会报错。Phaser 官方给智能体写了[一套说明](https://github.com/phaserjs/phaser/tree/v4.3.0/skills)，动手前先读对应的那一篇，例如 `lighting`、`graphics`、`text-and-bitmaptext`。从旧版搬代码时读 `v3-to-v4-migration`。这个游戏里碰到过的：

- 受灯光影响要写 `setLighting(true)`，没有 `setPipeline('Light2D')` 了。地面是一张 `createCanvas()` 画的图，也能受光。
- `addLight()` 最后一个数是光有多高，不写就只有半径的十分之一，只会照亮中间一小块。
- `setTintFill(颜色)` 换成 `setTint(颜色).setTintMode(Phaser.TintModes.FILL)`。换回来要写 `MULTIPLY`。
- 位图字体没有现成的字体文件时，用 `RetroFont.Parse()` 从一张图里切。

## 发布之前

1. `node tests/simulate.mjs` 的结果还在上面说的范围里。自动玩家用按键和手指各守到零点一次，乱摆和不摆都会输。
2. 改 `game.json`：标题、简介、标签、适合的设备。`publishers` 写作者的 GitHub 用户名，`LICENSE` 里的名字也换掉。
3. `README.md` 和 `design.md` 跟着新玩法改。
4. 有 Wishplay 就用 `publish_check` 检查，命令是 `wishplay check .`。全部通过才算完。
5. 要发布到 GitHub，就用 `publish_prepare`，命令是 `wishplay prepare . --repo 作者/仓库名 --tag v1.0.0`。它只列出会公开的内容和要运行的命令，自己不会公开。先给作者看，作者明确同意，才能运行那些命令。
