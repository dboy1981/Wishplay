---
name: publish-to-wishplay
description: Check any HTML5 web game (no-build or Vite/bundled) and prepare it for GitHub release and registration in the open-source Wishplay game library. Use when the user wants to publish a web game to Wishplay or verify it passes Wishplay's offline sandbox checks.
---

# 发布任意 HTML5 游戏到如意 Wishplay 资源库

无论游戏是用 Phaser、Three.js、原生 Canvas、Vite、OpenGame 还是其他工具做的，只要符合如意格式规范，就可以按以下三步完成检查、发布到作者自己的 GitHub 仓库并登记到 [wishplay-registry](https://github.com/dboy1981/wishplay-registry)。

有如意的 MCP 工具时直接用工具：`publish_check` 对应下面的 `wishplay check`，`publish_prepare` 对应 `wishplay prepare`，参数 `repo`、`tag`、`dist` 的意思相同，目录写完整路径。没有工具时用命令行。

## 1. 准备元数据与许可证

在游戏根目录放齐两份文件（带构建步骤的项目，源码根目录放 `game.json` 与 `LICENSE`，构建时请确保使用相对路径，例如 Vite 设 `base: './'`）：

- `LICENSE`：OSI 认可的开源许可证全文（如 MIT、Apache-2.0、GPL-3.0）。
- `game.json`：

```json
{
  "schema": 1,
  "title": { "zh": "游戏名", "en": "Game Title" },
  "summary": { "zh": "一句话介绍玩法" },
  "tags": ["休闲"],
  "devices": ["phone", "computer"],
  "entry": "index.html",
  "engine": "phaser@4.3.0",
  "license": { "code": "MIT", "assets": "CC0-1.0" },
  "publishers": ["作者的GitHub用户名"]
}
```

核对四条硬要求：
1. 引擎版本写死，且全部资源打包在内，不依赖外部 CDN。
2. 全部使用相对路径（Vite 项目设置 `base: './'`），在任意子路径下均可运行。
3. 页面上不能出现“复制命令到终端运行”的文案。
4. `publishers` 填写作者真实的 GitHub 用户名。

## 2. 运行离线发布前检查

- 免构建游戏：
  ```sh
  wishplay check <游戏目录>
  ```
- 带构建步骤的游戏（如 Vite 先运行 `npm run build` 产出 `dist/`，把 `game.json` 与 `LICENSE` 备好后检查产物）：
  ```sh
  wishplay check <构建产物目录>
  ```

全部 9 项检查通过（且无 `skipped` 项）再继续。结果里的“提醒”不影响通过，例如第三方库的许可证限制商用、没有写来源；逐条告诉作者，由作者决定。

## 3. 准备发布与登记（必须先经作者确认）

- 免构建游戏：
  ```sh
  wishplay prepare <游戏目录> --repo <作者/仓库名> --tag v1.0.0
  ```
- 带构建步骤的游戏（主分支保留源码，发布包与 GitHub Pages 放构建产物）：
  ```sh
  wishplay prepare <源码目录> --dist dist --repo <作者/仓库名> --tag v1.0.0
  ```

**严守确认闸门**：
1. 把 `prepare` 输出的封面图、公开内容清单和待执行命令完整展示给作者。
2. 只有在作者明确同意后，才到其指定的临时目录逐条执行列出的命令。
3. 第一步发布完成后，用**完全相同的参数**再运行一次 `wishplay prepare`，生成登记到 `wishplay-registry` 的 PR 准备清单；同样必须经作者明确同意后再执行。
