<h1 align="center">
  <img src="apps/workbench/favicon.svg" width="64" height="64" alt=""><br>
  如意 Wishplay
</h1>

<p align="center"><strong>开源的 HTML 游戏开发平台：智能体做游戏，平台给工具，作品放在 GitHub</strong></p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="#从源码运行">从源码运行</a> ·
  <a href="#做一个新游戏">做一个新游戏</a> ·
  <a href="#发布到-github">发布到 GitHub</a> ·
  <a href="#接入智能体">接入智能体</a> ·
  <a href="#游戏要满足什么">游戏要满足什么</a> ·
  <a href="CONTRIBUTING.zh-CN.md">参与贡献</a>
</p>

如意由两部分组成：跑在创作者电脑上的本机工具与服务（通过插件、MCP 或命令行使用），和建在 GitHub 上的开源游戏资源库。游戏由智能体制作，如意提供模板、预览、自动试玩、检查和发布。资源库只保存每个游戏的 GitHub 地址、锁定的版本和自动生成的介绍数据，游戏文件始终留在作者自己的仓库里。

> **目前处于早期开发阶段。** 智能体已经能通过十二个 MCP 工具（以及 Cindy、DeepSeek Harness、Claude Code 和 Codex 插件），从模板新建或从资源库搜索/准备 Fork 游戏，离线生成音效和像素精灵图（并离线清理、对齐和打包外部或 AI 生成的 2D 精灵图），一边改一边自动试玩（支持布局自检与多图拼图），通过九项本机检查，再备好发布到 GitHub 要用的一切（同时支持免构建和带构建产物 `--dist` 的项目）。真正公开之前，都要作者自己同意。资源库在 [wishplay-registry](https://github.com/dboy1981/wishplay-registry)，条目由程序生成和核对，收录的游戏可以到[展示站](https://dboy1981.github.io/wishplay-registry/)搜索和试玩。如意聚焦智能体工具链与开源游戏资源库，不做独立的重型可视化编辑器。

## 从源码运行

需要 Node.js 22.13+ 和 git。检查和自动试玩还需要 Chrome 或 Edge。

```sh
git clone https://github.com/dboy1981/Wishplay.git
cd Wishplay
npm ci --ignore-scripts
npm start
```

在同一台电脑的浏览器里打开终端打印的链接。停止服务后链接就失效。

本机控制台的「资源库」和[展示站](https://dboy1981.github.io/wishplay-registry/)都可以按游戏类型筛选，默认按 GitHub Star 数从高到低排列。类型来自游戏标签，可以和关键词、设备筛选一起用。手机上左右滑动类型栏可查看更多分类。

| 命令 | 作用 |
| --- | --- |
| `npm start` | 启动本机控制台（也可用 `wishplay console`）：查看我的作品与资源库并双向关联状态和改版血缘，支持新建、试玩、检查、截图审阅与发布只读预览 |
| `npm start -- new ../my-game` | 新建一个游戏 |
| `npm start -- preview ../my-game` | 在本机打开一个游戏目录来玩 |
| `npm start -- playtest ../my-game --layout --sheet --fps --no-text` | 照写好的步骤自动玩一遍，检查布局、合成截图拼图、统计帧率卡顿，并可拍无字截图检查画面可读性 |
| `npm start -- sound ../my-game assets/sounds/jump.wav --preset jump` | 离线生成可复现的 16-bit WAV 音效并同步写入 `credits.json` |
| `npm start -- sprite make ../my-game assets/hero.png --spec hero.json` | 按像素矩阵 JSON 绘制精灵图并自动登记 `credits.json` |
| `npm start -- sprite inspect ../my-game assets/town.png --tile 16` | 给图块表放大标号并检查跨格溢出，支持 `16x32` 与 `--anim` 动作帧检查 |
| `npm start -- sprite clean ../my-game assets/raw-hero.png --cols 4 --pixel-grid` | 离线清理外部/AI 2D 精灵图：纯色底抠图去溢色、1× 像素格对齐、切帧与脚底对齐打包 |
| `npm start -- check test/fixtures/game-ok` | 检查一个游戏目录，这里用的是自带样本（加 `--cover 封面.webp` 可先看看封面） |
| `npm start -- prepare ../my-game --repo 作者/仓库 --tag v1.0.0` | 准备发布到 GitHub（带构建步骤的项目可加 `--dist dist`） |
| `npm start -- entry 作者/仓库` | 下载 GitHub 上已经公开的游戏，检查后生成登记条目（支持 `--branch` 和 `docs/`） |
| `npm start -- refresh 登记库目录` | 复查登记库中已收录游戏的新版本或失效状态（支持 `--out 报告.json`、`--write`） |
| `npm start -- scan --registry 登记库目录` | 从 GitHub 搜索候选开源游戏并批量跑登记检查 |
| `npm start -- library search 像素 --online` | 搜索如意资源库；`library fork 作者/仓库 目标目录` 准备克隆命令 |
| `npm run site -- preview 登记库目录` | 生成展示资源库的网站，在本机打开看。登记库要先克隆到电脑上 |
| `npm start -- upstreams` | 列出已登记的开源工具 |
| `npm run build:upstream -- jsfxr` | 从锁定的源码编译其中一个工具 |
| `npm run build:plugins` | 打包 Cindy（`.cindy`）、DeepSeek Harness（`.tgz`）以及 Claude Code 和 Codex（`.zip`）插件到 `dist/plugins/` |
| `npm test` | 运行测试 |

检查和自动试玩用电脑上已装的 Chrome，打不开就换 Edge。浏览器装在别的位置时，把 `WISHPLAY_BROWSER` 设成它的可执行文件的完整路径。Linux 上还要有中文字体，例如 `fonts-noto-cjk`。没有字体时中文不会显示，只有文字的画面会被当成一片空白。

`prepare`、`entry` 和 `site` 只读取 GitHub 上的数据，不会改动任何仓库。没有登录时，GitHub 每小时只让查 60 次，登录 [GitHub CLI](https://cli.github.com/) 后会多很多。

### 批量找游戏

运行 `npm start -- scan --out dist/candidates --history dist/candidates/seen.json`，默认按 GitHub 主题和中英文关键词搜索，近期更新与经典项目交替入选，每轮最多检查 100 款。用 `--limit 300` 扩大范围，或用 `--era recent`、`--era classic` 单独搜索一组。`--since YYYY-MM-DD` 设置两组的分界，默认是 90 天前。历史文件让最近 14 天检查过且没有更新的项目靠后。已有本地登记库时加 `--registry 登记库目录` 排除已有和下架的仓库。

可以用 `--topics js13kgames,game-off` 或 `--keywords "browser game,网页小游戏"` 自选搜索词。比赛、热门榜或精选合集里看到的仓库可以直接查，例如 `npm start -- scan --repos www222fff/changthang-drive --out dist/picks`。搜索或入口查询不完整时命令会报告错误并返回非零状态。输出目录里的 `result.jsonl` 记录逐项结果，`registry/` 下是待试玩、补充介绍的草稿，不会自动公开。

平台收录（`indexed`）会优先检查 Release 的 ZIP，其次是单文件 HTML，最后检查仓库文件。同类附件有多个时在草稿 `release.asset` 指定文件名。单文件以原名下载，核对 SHA-256，按 `index.html` 断网试玩。许可证接受 GitHub 能识别且 SPDX 标记为 OSI 认可的开源许可证。单文件标签没有许可证文件时，锁定提交的 `package.json` 声明必须与 GitHub 在默认分支认出的许可证一致。不要求启用 Pages，只有核对过的 GitHub Pages 才显示“马上玩”。作者自行登记仍需 `game.json` 和许可证全文。

## 做一个新游戏

用智能体来做时，直接说想做什么游戏，或者在控制台的「新建游戏」里写下创意交给它，不用选模板。

用命令行时，从一个能玩的小游戏改起。游戏本身不用安装，也不用构建：

```sh
npm start -- new ../my-game --template 2d --title "我的游戏" --author 你的GitHub用户名
npm start -- preview ../my-game
```

在同一台电脑的浏览器里打开终端打印的链接。改了代码，页面会自己刷新。

想让它自己玩一遍，看看有没有改坏，就运行：

```sh
npm start -- playtest ../my-game
```

它照游戏目录里的 `tests/playtest.json`，用键盘和触屏各玩一段，留下截图、报错和游戏状态。改了玩法，步骤也要跟着改。想照另一份步骤玩，例如从头玩到尾的，就加上 `--steps 步骤.json`。步骤里还能运行一段代码，例如载入一个会自己玩的脚本，让它从头玩到尾。写法见 [playtest.schema.json](packages/formats/playtest.schema.json)。

在 Mac 上加 `--safari`，就改用 Safari 的内核 WebKit 玩，能看出断句这类 iPhone 上才有的问题。它要另外下载，约 80 MB，没装时命令会告诉你怎么装。点按、拖动和双指缩放在这里是模拟的，不能代替真的手机。Windows 和 Linux 上它没有沙箱，所以不能用。发布前检查始终用 Chrome 或 Edge。

想从空白开始，并让创意跟着游戏走，就写 `--template blank --idea "你的创意"`。创意写在 `design.md` 里，会跟着游戏一起公开。

| 模板 | 样本游戏 | 引擎 |
| --- | --- | --- |
| `blank` | 还没有玩法，只有操作、面板、手机适配和试玩接口，给和样本都不像的创意用 | 没有用引擎 |
| `2d` | 《拾灯》：像素画，在夜里点亮八盏灯，躲开影子 | Phaser 4.3.0 |
| `3d` | 《踏云》：在云上的浮台之间跳，捡金币，摸到终点的旗子 | Three.js r188 |
| `puzzle` | 《引月》：推镜子让月光拐弯，照开每一朵昙花。24 关，能选关、撤销、看提示 | 没有用引擎 |
| `defense` | 《年来了》：除夕夜在雪路边摆爆竹、灯笼、铜锣和烟花，守到零点。十二波年兽，不开浏览器就能批量试难度 | Phaser 4.3.0 |
| `rhythm` | 《听雨》：雨滴落到荷叶上时点下去，弹出一首曲子。三首曲子，照简谱写，古筝和箫都是当场合成的 | 没有用引擎 |

五个样本都能用键盘或触屏从头玩到尾，手机横着、竖着拿都行。引擎、图片和声音都在游戏目录里。目录里的 `AGENTS.md` 写给智能体看：每个文件管什么、常见的改法、发布前要做什么。

## 发布到 GitHub

先装好 [GitHub CLI](https://cli.github.com/)，用 `gh auth login` 登录，再运行：

```sh
npm start -- prepare ../my-game --repo 你的GitHub用户名/my-game --tag v1.0.0
```

它先检查真正要发布的那一份，打好发布包，截好封面，然后列出会公开的内容和要运行的命令。它自己不往 GitHub 上写任何东西，你看过没有问题，再一条一条运行那些命令。

封面是打开游戏、点一下、按几个键以后自动截的，想换就改开局那一屏。改过以后再运行一次，会重新备一份，同一个仓库上一次备好的就删掉了。

运行完，GitHub 上会有一个公开仓库、一个版本，还有一个用 GitHub Pages 开的网页版，谁都能打开玩。不想开网页版，就加上 `--no-web`。发布过的版本不能再改，改过游戏要换一个版本号。

用同样的参数再来一次，它会核对 GitHub 上的内容，备好登记到资源库的 PR，提交之前同样由你决定。这一步只适合不用构建的游戏。

## 接入智能体

可以在 **Cindy**、**DeepSeek Harness**、**Claude Code** 或 **Codex** 里装插件使用如意，也可以通过 MCP（stdio）接入其他智能体。

- **Cindy 插件**：运行 `npm run build:plugins` 生成 `dist/plugins/wishplay-0.3.2.cindy`（或从 GitHub Release 下载），在 Cindy 里导入即可。插件自带如意和几个游戏模板，智能体打开的预览在右侧栏，控制台里点「试玩」就在当前页面玩，电脑上要有 Chrome 或 Edge。
- **DeepSeek Harness 插件**：运行 `npm run build:plugins` 生成 `dist/plugins/dsh-plugin-wishplay-0.3.2.tgz`（或用 GitHub Release 里的 `.tgz` 下载链接），在「插件」里填入本地路径或链接安装，然后启用。
- **Claude Code 插件**：运行下面两条命令，再开一个新会话。

  ```sh
  claude plugin marketplace add dboy1981/Wishplay@plugins
  claude plugin install wishplay@wishplay
  ```

- **Codex 插件**：运行下面两条命令，再开一个新会话。

  ```sh
  codex plugin marketplace add dboy1981/Wishplay@plugins
  codex plugin add wishplay@wishplay
  ```

  这两个插件带着如意、几个游戏模板，以及做游戏和发布两个技能，装好后直接说想做什么游戏就行。电脑上要有 Node.js 22.13+，以及 Chrome 或 Edge。`plugins` 分支在发布正式版本时自动更新，第一个正式版本发布以后才有。想先用源码里的版本，就运行 `npm run build:plugins`，再把命令里的 `dboy1981/Wishplay@plugins` 换成 `./dist/plugins/coding-agents`。
- **其他 MCP 客户端（stdio）**：在客户端里加入下面的配置，路径换成你电脑上的完整路径：

```json
{
  "mcpServers": {
    "wishplay": {
      "command": "node",
      "args": ["/完整路径/Wishplay/bin/wishplay.js", "mcp"]
    }
  }
}
```

目前有十二个工具：

- `project_create`：在新目录里建一个游戏，从空白或者某个模板开始，创意的原话写进 `design.md`。目录里已经有东西时不会动它。
- `preview`：给出一个链接，在这台电脑的浏览器里打开就能玩，改了代码页面会自己刷新。
- `playtest`：在断网、开着沙箱的浏览器里，照步骤用键盘、鼠标（含滚轮 `wheel`）或触屏（含双指缩放 `pinch`）玩一遍，带回截图、报错和游戏状态；支持步骤级 `burst` 连拍看清动作和特效、`checkLayout` 布局自检、`checkFps` 帧率与卡顿统计、`collectPerf` WebGL DrawCall/三角面采集`contactSheet` 多图拼图，以及在 Mac 上用 Safari 内核玩的 `safari`。
- `sound_make`：基于 jsfxr 离线生成可复现的 16-bit WAV 音效，有 `credits.json` 时自动登记来源。
- `sprite_inspect`：给精灵图/图块表按格子放大标号，返回编号索引图、非空图块列表与跨格边界溢出提示；传 `animations` 时顺带逐帧测量脚底、高度、左右偏移和半透明像素，并生成带共同脚底参考线的连续帧预览图（不改原图，仅作提示）。
- `sprite_make`：用调色板和像素字符矩阵离线生成单帧或多帧 RGBA PNG 精灵表，并可选自动登记来源。
- `sprite_clean`：离线清理外部或 AI 生成的 2D 精灵图：自动或按指定色抠除纯色底（含封闭镂空清理与边缘去溢色）、可选把放大的伪像素画对齐还原到真实 1× 像素网格、按单图/网格/连通域切帧并按统一脚底基线或中心锚点打包成标准 RGBA PNG 精灵表（同步登记 `credits.json`）。
- `model_inspect`：离线体检 GLB/GLTF 3D 模型（统计三角面、图元、材质、贴图尺寸、骨骼、动作、具名节点、脚底原点和外部引用），在断网 Three.js 浏览器里生成多角度与动作帧拼图，并支持一键拍出透明背景 2D 卡面定妆照（自动登记 `credits.json`）。
- `model_optimize`：离线优化 GLB/GLTF 3D 模型，支持去重清理、静态网格安全合并、超尺寸贴图缩放、减面、Meshopt 压缩与一键产出多档 LOD 文件。
- `publish_check`：检查一个游戏目录。它在断网、开着沙箱的浏览器里打开游戏，点一下、按几个键，然后报告有没有黑屏、报错、缺失的文件、绝对路径和外部请求，页面有没有让人复制命令去运行，还会找出夹带的密钥。第三方库和素材的许可证有疑问（例如限制商用）或没写来源时会提醒，但不影响通过。传 `cover` 可先看看发布时会用的封面。
- `publish_prepare`：准备发布，带回封面、会公开的内容和要运行的命令（带构建步骤的项目可传 `dist`）。它自己不公开任何东西，那些命令要作者同意才能运行。
- `library_search`：搜索如意开源游戏资源库；指定 `forkId` 和 `dir` 时，同时准备克隆已核对版本的命令和许可证提醒。

做游戏的完整步骤写在 [skills/make-wishplay-game/SKILL.md](skills/make-wishplay-game/SKILL.md)。如果你用其他工具（如 Vite、OpenGame）制作了 HTML5 游戏，也可以直接参考 [skills/publish-to-wishplay/SKILL.md](skills/publish-to-wishplay/SKILL.md) 完成检查与上架。

## 游戏要满足什么

用什么工具做都可以，但游戏离开如意也要能运行：

- 引擎用官方版本，版本号写死。
- 引擎和素材都放进游戏包，不从外部网站加载。
- 全部使用相对路径，放在任何网址目录下都能运行。
- 页面上不能让玩家复制命令到电脑里运行。骗局就是这样做的，所以正经的安装命令也不行，请写在 README 里。
- 代码使用正式的开源许可证，素材允许别人修改和再发布。

游戏目录里要有入口页面、许可证全文，以及一份 `game.json`：

```json
{
  "schema": 1,
  "title": { "zh": "拾灯", "en": "Lamp Keeper" },
  "summary": { "zh": "在夜里收集八盏灯火" },
  "tags": ["休闲", "像素"],
  "devices": ["phone", "computer"],
  "entry": "index.html",
  "engine": "phaser@4.3.0",
  "license": { "code": "MIT", "assets": "CC-BY-4.0" },
  "publishers": ["your-github-name"]
}
```

`publishers` 写允许登记这个游戏的 GitHub 用户名。`devices` 写适合在手机（`phone`）还是电脑（`computer`）上玩，可以不写，那样就看游戏支不支持触屏。游戏需要联网时，用 `network` 列出会访问的网址，例如 `["https://example.com"]`。检查全程断网，所以连不上这些网址时，游戏也要能正常打开。完整字段见 [game.schema.json](packages/formats/game.schema.json)。

## 用到的开源项目

下面三个工具登记在 [upstreams.yaml](upstreams.yaml)，锁定到具体提交，可以从源码编译。

| 项目 | 用途 | 许可证 |
| --- | --- | --- |
| [Phaser](https://github.com/phaserjs/phaser) | 2D 引擎 | MIT |
| [Three.js](https://github.com/mrdoob/three.js) | 3D 引擎 | MIT |
| [jsfxr](https://github.com/chr15m/jsfxr) | 音效 | Unlicense |

2D 和 3D 模板还用了 [nipplejs](https://github.com/yoannmoinet/nipplejs) 的触屏摇杆，和 [Kenney](https://kenney.nl) 的图片、模型和声音（CC0）。

平台自身使用 [Hono](https://github.com/honojs/hono)、[MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)、[Ajv](https://github.com/ajv-validator/ajv)、[yaml](https://github.com/eemeli/yaml)、[Zod](https://github.com/colinhacks/zod)、[spdx-license-list](https://github.com/sindresorhus/spdx-license-list)、[secretlint](https://github.com/secretlint/secretlint)、[yauzl](https://github.com/thejoshwolfe/yauzl)、[fflate](https://github.com/101arrowz/fflate) 和 [Playwright](https://github.com/microsoft/playwright)，展示网站的搜索使用 [Fuse.js](https://github.com/krisk/Fuse)，插件打包使用 [esbuild](https://github.com/evanw/esbuild)。

## 许可证

[MIT](LICENSE)。模板的代码是 [MIT-0](templates/LICENSE)，用它做游戏不用保留如意的署名。

上面的开源项目各自沿用原来的许可证。`templates/*/vendor/` 里放的是 Phaser、Three.js 和 nipplejs 的官方文件，其他工具的源码不包含在本仓库里。
