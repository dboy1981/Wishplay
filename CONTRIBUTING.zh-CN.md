# 参与如意 Wishplay 贡献

[English](CONTRIBUTING.md)

感谢你参与如意 Wishplay 的开发。本文说明协作流程、目录划分、本地验证方式和 Pull Request 规范。

## 协作流程

改动通过 Pull Request 合入 `main`，由维护者批准。版本号升级与推送 `vX.Y.Z` 发布标签由维护者统一操作。

### 外部开发者（Fork + PR）

1. 在 GitHub 上将 `dboy1981/Wishplay` Fork 到自己的账号并克隆到本地。
2. 添加上游仓库，并基于最新的 `main` 创建分支：
   ```sh
   git remote add upstream https://github.com/dboy1981/Wishplay.git
   git fetch upstream main
   git checkout -b feat/your-topic upstream/main
   ```
3. 完成修改并在本地运行下面的检查。
4. 将分支推送到自己的 Fork 仓库，向 `dboy1981/Wishplay:main` 提交 Pull Request。

### 内部开发者（同仓库分支 + PR）

1. 拉取最新的 `origin/main` 并切出独立任务分支：
   ```sh
   git fetch origin main
   git checkout -b feat/your-topic origin/main
   ```
2. 完成修改并在本地运行下面的检查。
3. 推送分支到 `origin`，向 `main` 提交 Pull Request。
4. 合入前再次同步最新的 `origin/main` 并解决冲突，等待 CI 通过与审批后合入，合入后删除远程分支。

## 目录说明

- `bin/`：命令行入口。
- `apps/service/` 与 `apps/workbench/`：本机服务、MCP 入口与本机审阅页面。
- `apps/site/`：资源库的展示网站，由登记条目生成，不放进安装包。
- `packages/assets/`：无头素材工具（音效合成、像素图绘制、图块标号索引与截图拼图）。
- `packages/formats/`：游戏名片、试玩步骤、登记条目、上游登记四种数据格式。
- `packages/checks/`：发布前检查。
- `packages/projects/`：新建游戏，在本机打开，自动试玩，准备发布。
- `templates/`：新建游戏从哪里开始。`blank` 是空白起点，其他的都是完整的小游戏。
- `packages/registry/`：生成登记条目，核对和合并资源库收到的 PR，复查与筛选候选游戏，检索与准备 Fork。
- `skills/`：做游戏和发布两个技能，随 Claude Code 和 Codex 插件一起安装，也可以单独使用。
- `plugins/`：Cindy、DeepSeek Harness，以及 Claude Code 和 Codex 插件各自的部分。
- `packages/upstreams/` 与 `upstreams.yaml`：登记开源工具，并从锁定的源码编译。
- `distribution/`：编译和打包插件的脚本。发布正式版本时，Claude Code 和 Codex 插件会自动更新到 `plugins` 分支，不要手动改那个分支。
- `test/`：测试和样本。
- `README.md` 与 `README.zh-CN.md`：使用方式或命令有变化时，请同步更新中英文说明。

## 本地构建与测试

需要 Node.js 22.13+、git，以及 Chrome 或 Edge。部分测试会用浏览器打开样本游戏，全程不联网。在 Mac 上先运行一次 `npx playwright-core install webkit`，才会测 Safari 内核那几项，没装就跳过。

```sh
npm ci --ignore-scripts
npm test
npm run check:distribution
```

`check:distribution` 会核对 git 跟踪的文件和安装包内容，新文件要先 `git add`。小范围回归可直接运行单个测试文件：

```sh
node --test test/service.test.js
```

改了 `upstreams.yaml` 或编译脚本时，把受影响的工具编译一遍，产物在 `dist/upstreams/`：

```sh
npm run build:upstream -- jsfxr
```

改了模板的玩法、操作或界面时，`tests/playtest.json` 里的步骤也要改，再用键盘和触屏各从头玩到尾，手机横着、竖着都看一遍。`boot.js`、`shell.js` 和 `style.css` 是几个模板共用的，`controls.js` 和 nipplejs 是 2D 和 3D 共用的，要改就一起改。`blank` 里不要放偏向某种玩法、画风或引擎的东西。解谜模板改了规则或关卡，运行 `node templates/puzzle/tests/levels.js` 逐关核对；塔防模板改了数值，运行 `node templates/defense/tests/simulate.mjs` 看难度；节奏模板改了曲子、规则或音色，运行 `node templates/rhythm/tests/check.mjs`。

升级 Phaser 或 Three.js 时，把 `templates/*/vendor/` 里的文件换成同一个版本的官方文件，再改模板的 `game.json`、`credits.json`、说明，以及 `test/templates.test.js` 里的校验值。

## 加入开源项目

Wishplay 优先使用现成的开源项目。提议加入新项目时，请说明许可证、维护情况，以及智能体或脚本怎么操作它。

- 要嵌进平台的工具登记到 `upstreams.yaml`，锁定提交号。普通依赖库写进 `package.json`，版本号写死。
- 先用平台这边的适配代码解决问题。通用的修复请直接提给上游项目。
- GPL 项目只能作为独立页面运行，代码不能并进本仓库。

## Pull Request 规范

- 按 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md)如实填写改动原因、验证方式及跳过的检查项。
- 保持单个 PR 聚焦单一主题。涉及数据格式、MCP 工具或检查规则的改动请补充测试。
- **隐私与安全**：
  - 不要提交凭据、`.env`、本机绝对路径、内部文档（`doc/`、`docs/`）或未经授权的素材。
  - 测试必须在临时目录离线运行，不得依赖个人电脑上的数据。
- **审查与 CI**：
  - PR 触发的 CI 仅持有只读权限，并会保留安装包 7 天供验证。
  - PR 在 Linux 和 Windows 上测试。模板游戏只在模板或它们用到的代码改了才试玩。macOS 和最新的 Node.js 每周跑一次。
  - 自动审查工具会提供初审建议，最终批准、合并与发版由人类维护者决定。

## 许可证

向本仓库提交贡献即表示你同意你的代码按项目的 [MIT 许可证](LICENSE) 发布。
