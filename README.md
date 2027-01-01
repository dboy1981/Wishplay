<h1 align="center">
  <img src="apps/workbench/favicon.svg" width="64" height="64" alt=""><br>
  Wishplay · 如意
</h1>

<p align="center"><strong>An open-source HTML game platform: agents make the games, GitHub hosts them</strong></p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#run-from-source">Run from source</a> ·
  <a href="#make-a-new-game">Make a new game</a> ·
  <a href="#publish-to-github">Publish to GitHub</a> ·
  <a href="#connect-an-agent">Connect an agent</a> ·
  <a href="#what-a-game-needs">What a game needs</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

Wishplay has two parts: local tools and services that run on the creator's computer (via plugins, MCP or the command line), and an open-source game library on GitHub. Agents make the games, and Wishplay provides the templates, preview, playtesting, checks and publishing. The library stores only each game's GitHub address, its locked version and generated metadata. Game files always stay in their authors' own repositories.

> **Early development.** With twelve MCP tools (and plugins for Cindy, DeepSeek Harness, Claude Code and Codex), an agent can already create a game from a template or search and prepare forks from the library, generate deterministic sound effects and pixel sprite sheets offline (or clean and pack external/AI 2D sprites), playtest while editing (with layout checks and contact sheets), pass nine local checks and prepare everything needed to publish on GitHub (for both no-build games and bundled `--dist` projects). Nothing goes public until the author agrees. The library lives in [wishplay-registry](https://github.com/dboy1981/wishplay-registry), where a program builds and verifies every entry. Search and play its games on the [library's website](https://dboy1981.github.io/wishplay-registry/). Wishplay focuses on agent tooling and the open-source game library rather than a standalone heavy visual IDE.

## Run from source

You need Node.js 22.13+ and git. Checking or playtesting a game also needs Chrome or Edge.

```sh
git clone https://github.com/dboy1981/Wishplay.git
cd Wishplay
npm ci --ignore-scripts
npm start
```

Open the link printed in the terminal in a browser on the same computer. The link stops working when you stop the service.

In the local console’s library and on the [library website](https://dboy1981.github.io/wishplay-registry/), games appear in descending order of GitHub stars by default. Filter by genre, keyword and device together. Genres come from game tags. On a phone, swipe the genre bar to see more options.

| Command | What it does |
| --- | --- |
| `npm start` | Starts the local console (`wishplay console`): manages your local games, browses the open-source library with two-way status/fork links, runs checks, playtest review and read-only publish preview |
| `npm start -- new ../my-game` | Creates a game |
| `npm start -- preview ../my-game` | Serves a game folder on this computer so you can play it |
| `npm start -- playtest ../my-game --layout --sheet --fps --no-text` | Plays the game by written steps, checks UI layout, builds a contact sheet, measures FPS/frame drops, and optionally captures text-free readability shots |
| `npm start -- sound ../my-game assets/sounds/jump.wav --preset jump` | Generates a deterministic 16-bit WAV sound effect and updates `credits.json` |
| `npm start -- sprite make ../my-game assets/hero.png --spec hero.json` | Renders a pixel-matrix sprite sheet PNG and updates `credits.json` |
| `npm start -- sprite inspect ../my-game assets/town.png --tile 16` | Renders an enlarged, numbered tileset index with cross-cell spill hints (supports `16x32` and `--anim` frame checks) |
| `npm start -- sprite clean ../my-game assets/raw-hero.png --cols 4 --pixel-grid` | Cleans external/AI 2D sprites offline: solid-background keying & despill, 1× pixel-grid snap, slicing and shared-baseline packing |
| `npm start -- check test/fixtures/game-ok` | Checks a game folder, here the included sample (add `--cover cover.webp` to preview the cover) |
| `npm start -- prepare ../my-game --repo owner/repository --tag v1.0.0` | Prepares a release on GitHub (add `--dist dist` for bundled projects) |
| `npm start -- entry owner/repository` | Downloads a game that is public on GitHub, checks it and builds its library entry (supports `--branch` and `docs/`) |
| `npm start -- refresh path/to/registry` | Rechecks listed games for new versions or removed repos (`--out report.json`, `--write` to update locally) |
| `npm start -- scan --registry path/to/registry` | Searches GitHub for candidate open-source games and runs entry checks in batches |
| `npm start -- library search pixel --online` | Searches the Wishplay library; `library fork owner/repo dir` prepares verified clone commands |
| `npm run site -- preview path/to/registry` | Generates the library's website and serves it on this computer. Clone the registry first |
| `npm start -- upstreams` | Lists the registered open-source tools |
| `npm run build:upstream -- jsfxr` | Builds one of those tools from its locked source |
| `npm run build:plugins` | Builds the Cindy (`.cindy`), DeepSeek Harness (`.tgz`), and Claude Code and Codex (`.zip`) plugins into `dist/plugins/` |
| `npm test` | Runs the tests |

The command line, the workbench, the templates and the library's website are in Chinese for now.

Checks and playtests use the installed Chrome, or Edge if Chrome will not start. To use a browser in another location, set `WISHPLAY_BROWSER` to the full path of its executable. On Linux, also install fonts for the languages your game uses, such as `fonts-noto-cjk` for Chinese. Without them the text does not show, and a screen with only text counts as blank.

`prepare`, `entry` and `site` only read from GitHub and never change a repository. GitHub allows 60 requests an hour without signing in, and many more once you sign in with the [GitHub CLI](https://cli.github.com/).

### Finding games in batches

Run `npm start -- scan --out dist/candidates --history dist/candidates/seen.json` to search GitHub topics and keywords. The default alternates recent and classic projects, checking up to 100 per run. Use `--limit 300` for a wider search or select `--era recent` or `--era classic`. The cutoff is 90 days ago unless you pass `--since YYYY-MM-DD`. The history file moves unchanged projects checked in the past 14 days to the back. Add `--registry path/to/registry` to exclude registered and blocked repositories.

Choose your own terms with `--topics js13kgames,game-off` or `--keywords "browser game,HTML5 game"`. For direct picks from game jams, trending lists or curated collections, try `npm start -- scan --repos www222fff/changthang-drive --out dist/picks`. Incomplete searches or entry lookups report errors and exit nonzero. The output contains individual results in `result.jsonl` and local drafts under `registry/`. Play the games and edit the descriptions before submitting anything.

For platform picks (`indexed`), the checker prefers a release ZIP, then standalone HTML, then repository files. Set `release.asset` in the draft to choose among multiple matching attachments. Standalone HTML retains its original download name and SHA-256 and runs offline as `index.html`. The checker accepts GitHub-recognized licenses marked OSI-approved by SPDX. If the standalone release commit lacks a license file, its `package.json` license must match the license GitHub identifies on the default branch. GitHub Pages is optional. Only verified Pages builds get a play button. Author submissions still require `game.json` and the full license.

## Make a new game

Working with an agent? Just say what game you want, or write the idea in the console's **New game** dialog (新建游戏) and hand it over. You do not have to pick a template.

On the command line, start from a small game that already works. The game itself needs no install or build step:

```sh
npm start -- new ../my-game --template 2d --title "My Game" --author your-github-username
npm start -- preview ../my-game
```

Open the link printed in the terminal in a browser on the same computer. The page reloads by itself when you change the code.

To have the game played for you and see whether a change broke it, run:

```sh
npm start -- playtest ../my-game
```

It follows `tests/playtest.json` in the game folder, once with a keyboard and once by touch, and saves screenshots, errors and the game's state. When you change how the game plays, change the steps too. To follow another file, for example one that plays the whole game, add `--steps steps.json`. A step can also run code, for example to load a script that plays the game from start to finish. [playtest.schema.json](packages/formats/playtest.schema.json) explains how to write them.

On a Mac, add `--safari` to play in WebKit, Safari's engine. It shows problems that only appear on an iPhone, such as odd line breaks. It is a separate download of about 80 MB; if it is missing, the command tells you how to install it. Taps, drags and pinches are simulated there, so it does not replace trying the game on a real phone. It is not available on Windows or Linux, where WebKit has no sandbox. Release checks always use Chrome or Edge.

To start from nothing and keep your idea with the game, use `--template blank --idea "your idea"`. The idea goes into `design.md`, which is published with the game.

| Template | Sample game | Engine |
| --- | --- | --- |
| `blank` | No game yet: only the controls, panels, phone layout and playtest hooks, for ideas that are not like any of the samples | None |
| `2d` | Lamp Keeper: pixel art. Light eight lamps at night and stay away from the shadows | Phaser 4.3.0 |
| `3d` | Cloud Hopper: jump between platforms in the clouds, pick up coins and reach the flag | Three.js r188 |
| `puzzle` | Moonlight Mirrors: push mirrors to bend the moonlight until every flower blooms. 24 levels with a level picker, undo and hints | None |
| `defense` | Nian Is Coming: tower defense on New Year's Eve. Line the snowy road with firecrackers, lanterns, gongs and fireworks and hold out until midnight. Twelve waves, with a script that tests the difficulty without a browser | Phaser 4.3.0 |
| `rhythm` | Rain on Lotus: tap as each raindrop lands on a leaf to play a song. Three songs written in numbered notation, with every instrument synthesized in the browser | None |

The samples can all be played from start to finish with a keyboard or a touch screen, with the phone upright or on its side. The engine, art and sounds are all in the game folder. Its `AGENTS.md` is written for agents: what each file does, how to make common changes, and what to do before publishing.

## Publish to GitHub

Install the [GitHub CLI](https://cli.github.com/) and sign in with `gh auth login`. Then run:

```sh
npm start -- prepare ../my-game --repo your-github-username/my-game --tag v1.0.0
```

It checks the exact files that will be published, builds the package and takes a cover picture. Then it lists what will become public and the commands to run. It writes nothing to GitHub itself. Once you are happy with the list, run the commands one by one.

The cover is taken after opening the game, clicking once and pressing a few keys. To change it, change what the game shows at the start. Running the command again prepares a new copy and deletes the last one for the same repository.

You then have a public repository, a release, and a web version on GitHub Pages that anyone can play. Add `--no-web` if you do not want the web version. A published version cannot be changed, so use a new version number after changing the game.

Run the same command again to check what is on GitHub and prepare the pull request that adds the game to the library. That one is also yours to submit. This only works for games without a build step.

## Connect an agent

You can use Wishplay as a plugin in **Cindy**, **DeepSeek Harness**, **Claude Code** or **Codex**, or connect it to any MCP client.

- **Cindy plugin:** Run `npm run build:plugins` to build `dist/plugins/wishplay-0.3.1.cindy` (or download it from a GitHub Release), then import it in Cindy. It bundles Wishplay and the templates, opens agent previews in the right sidebar, plays games inside the console page itself, and needs Chrome or Edge.
- **DeepSeek Harness plugin:** Run `npm run build:plugins` to build `dist/plugins/dsh-plugin-wishplay-0.3.1.tgz` (or use a `.tgz` release download URL), add its path or URL in Plugins, and enable it.
- **Claude Code plugin:** Run these two commands, then start a new session.

  ```sh
  claude plugin marketplace add dboy1981/Wishplay@plugins
  claude plugin install wishplay@wishplay
  ```

- **Codex plugin:** Run these two commands, then start a new session.

  ```sh
  codex plugin marketplace add dboy1981/Wishplay@plugins
  codex plugin add wishplay@wishplay
  ```

  Both plugins bundle Wishplay, its templates, and two skills: one for making games and one for publishing them. Once installed, just say what game you want. You need Node.js 22.13+ and Chrome or Edge. The `plugins` branch is updated with every stable release, so it only exists after the first one. To use the version in your source checkout instead, run `npm run build:plugins` and replace `dboy1981/Wishplay@plugins` with `./dist/plugins/coding-agents`.
- **Any MCP client (stdio):** Add this to your MCP client, using the full path on your computer:

```json
{
  "mcpServers": {
    "wishplay": {
      "command": "node",
      "args": ["/full/path/to/Wishplay/bin/wishplay.js", "mcp"]
    }
  }
}
```

There are twelve tools so far:

- `project_create` creates a game in a new folder, blank or from a template, and keeps the user's own words in `design.md`. It never touches a folder that already has files in it.
- `preview` returns a link that opens the game in a browser on this computer. The page reloads by itself when the code changes.
- `playtest` plays the game by written steps with keys, a mouse (including scroll `wheel`) or touch (including two-finger `pinch` zoom), in a sandboxed browser with no network access. It returns screenshots, errors and the game's state, and supports step-level `burst` sequence capture for inspecting animations and effects, `checkLayout` UI overlap/clipping checks, `checkFps` frame-rate/stutter telemetry, `collectPerf` WebGL draw-call/triangle metrics, `contactSheet` combined screenshot grids, and `safari` to play in Safari's engine on a Mac.
- `sound_make` generates deterministic 16-bit WAV sound effects offline using jsfxr presets and parameters, updating `credits.json` when present.
- `sprite_inspect` renders an enlarged, numbered index image for a sprite sheet or tileset and reports non-empty tile IDs and cross-cell boundary spills; when given `animations`, it also measures per-frame foot baseline, height, horizontal offset, semi-transparent pixels and blank frames and outputs a side-by-side strip preview with a shared baseline (read-only hints, never modifies the source image).
- `sprite_make` generates single-frame or multi-frame RGBA PNG sprite sheets offline from a palette and character grid, optionally updating `credits.json`.
- `sprite_clean` cleans external or AI-generated 2D sprites offline: keys out solid backgrounds (including enclosed holes and edge despill), optionally snaps upscaled pixel art back to a true 1× pixel grid, slices frames by grid or connected components, and packs them with a shared foot baseline or center anchor into a standard RGBA PNG sprite sheet with `credits.json` tracking.
- `model_inspect` inspects GLB/GLTF 3D models offline (triangles, draw primitives, materials, texture sizes, skins, animations, named nodes, origin alignment and external URIs), renders a multi-angle and animation contact sheet in an offline Three.js browser, and optionally exports transparent 2D character card portraits PNG with `credits.json` tracking.
- `model_optimize` optimizes GLB/GLTF 3D models offline: deduplicates and prunes data, safely merges static meshes, optionally downscales oversized textures, simplifies geometry, applies Meshopt compression, and generates multi-level LOD `.glb` files in one call.
- `publish_check` checks a game folder. It opens the game in a sandboxed browser with no network access, clicks once and presses a few keys. It then reports blank screens, errors, missing files, absolute paths, requests to other sites, and pages that tell players to copy a command and run it. It also looks for secrets left in the files. If a third-party library or asset has a questionable license (for example, one that limits commercial use) or no recorded source, it adds a reminder that does not fail the check. Pass `cover` to preview the cover picture a release would use.
- `publish_prepare` prepares a release and returns the cover, what will become public and the commands to run (pass `dist` for projects with a build step). It publishes nothing itself, and the author must agree before those commands are run.
- `library_search` searches the open-source Wishplay game library, and when given `forkId` and `dir`, prepares verified clone/fork commands locked to the checked commit.

The full steps for making a game are in [skills/make-wishplay-game/SKILL.md](skills/make-wishplay-game/SKILL.md). If you build HTML5 games with other tools (such as Vite or OpenGame), see [skills/publish-to-wishplay/SKILL.md](skills/publish-to-wishplay/SKILL.md) to check and publish them to the library.

## What a game needs

Use any tool you like to make a game, as long as the game also runs without Wishplay:

- Use the official build of the engine, with an exact version.
- Ship the engine and assets inside the game package. Do not load them from other sites.
- Use relative paths only, so the game runs under any URL path.
- Never tell players to copy a command and run it on their computer. Scam pages work that way, so real install commands are refused too. Keep those in your README.
- Give the code a recognized open-source license, and use assets that others may modify and share.

The game folder needs an entry page, the full license text and a `game.json`:

```json
{
  "schema": 1,
  "title": { "zh": "拾灯", "en": "Lamp Keeper" },
  "summary": { "en": "Collect eight lamps in the dark" },
  "tags": ["casual", "pixel"],
  "devices": ["phone", "computer"],
  "entry": "index.html",
  "engine": "phaser@4.3.0",
  "license": { "code": "MIT", "assets": "CC-BY-4.0" },
  "publishers": ["your-github-name"]
}
```

`publishers` lists the GitHub users who may register the game. `devices` says whether the game suits a phone, a computer or both. Without it, a game that responds to touch counts as playable on a phone. If the game needs the network, list the sites it contacts in `network`, for example `["https://example.com"]`. Checks run offline, so the game must still start without those sites. See [game.schema.json](packages/formats/game.schema.json) for every field.

## Built on open source

These three tools are registered in [upstreams.yaml](upstreams.yaml), locked to exact commits, and can be built from source.

| Project | Used for | License |
| --- | --- | --- |
| [Phaser](https://github.com/phaserjs/phaser) | 2D engine | MIT |
| [Three.js](https://github.com/mrdoob/three.js) | 3D engine | MIT |
| [jsfxr](https://github.com/chr15m/jsfxr) | Sound effects | Unlicense |

The 2D and 3D templates also use the touch joystick from [nipplejs](https://github.com/yoannmoinet/nipplejs), and art, models and sounds by [Kenney](https://kenney.nl) (CC0).

The platform itself uses [Hono](https://github.com/honojs/hono), the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk), [Ajv](https://github.com/ajv-validator/ajv), [yaml](https://github.com/eemeli/yaml), [Zod](https://github.com/colinhacks/zod), [spdx-license-list](https://github.com/sindresorhus/spdx-license-list), [secretlint](https://github.com/secretlint/secretlint), [yauzl](https://github.com/thejoshwolfe/yauzl), [fflate](https://github.com/101arrowz/fflate) and [Playwright](https://github.com/microsoft/playwright). Search on the library's website uses [Fuse.js](https://github.com/krisk/Fuse), and plugin bundling uses [esbuild](https://github.com/evanw/esbuild).

## License

[MIT](LICENSE). The template code is [MIT-0](templates/LICENSE), so games made from it do not have to credit Wishplay.

The projects above keep their own licenses. `templates/*/vendor/` holds official files from Phaser, Three.js and nipplejs. The source code of the other tools is not part of this repository.
