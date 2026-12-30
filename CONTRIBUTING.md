# Contributing to Wishplay

[简体中文](CONTRIBUTING.zh-CN.md)

Thank you for your interest in Wishplay. This guide covers how to collaborate, how the repository is laid out, how to check your work locally, and what a pull request needs.

## Collaboration workflow

Changes reach `main` through pull requests that a maintainer approves. Maintainers handle version bumps and `vX.Y.Z` release tags.

### External contributors (Fork + PR)

1. Fork `dboy1981/Wishplay` to your own GitHub account and clone your fork.
2. Add the upstream repository and branch off the latest `main`:
   ```sh
   git remote add upstream https://github.com/dboy1981/Wishplay.git
   git fetch upstream main
   git checkout -b feat/your-topic upstream/main
   ```
3. Make your changes and run the local checks below.
4. Push the branch to your fork and open a Pull Request against `dboy1981/Wishplay:main`.

### Internal collaborators (Branch + PR)

1. Sync with the latest `origin/main` and create a task branch:
   ```sh
   git fetch origin main
   git checkout -b feat/your-topic origin/main
   ```
2. Make your changes and run the local checks below.
3. Push your branch to `origin` and open a Pull Request against `main`.
4. Before merging, sync your branch with the latest `origin/main`, resolve any conflicts, and wait for CI and approval. Delete the branch after merging.

## Repository layout

- `bin/`: command line entry point.
- `apps/service/` and `apps/workbench/`: local service, MCP entry point and local review page.
- `apps/site/`: the library's website, generated from library entries. It is not part of the package.
- `packages/assets/`: headless asset tools (deterministic WAV sound synthesis, pixel sprite generation, tileset index inspection and screenshot contact sheets).
- `packages/formats/`: the four data formats: game manifest, playtest steps, library entry and upstream registry.
- `packages/checks/`: checks that run before a game is published.
- `packages/projects/`: creates games, serves and playtests them on this computer, and prepares them for publishing.
- `templates/`: where a new game can start. `blank` has no game in it. The others are complete small games.
- `packages/registry/`: builds library entries, verifies and merges pull requests, refreshes and scans candidates, and searches or prepares forks.
- `skills/`: Skills for making and publishing games. They ship with the Claude Code and Codex plugins and also work on their own.
- `plugins/`: the parts specific to the Cindy, DeepSeek Harness, and Claude Code and Codex plugins.
- `packages/upstreams/` and `upstreams.yaml`: registered open-source tools and how to build them from locked source.
- `distribution/`: scripts that build upstream tools and package the plugins. Every stable release updates the Claude Code and Codex plugin on the `plugins` branch, so do not edit that branch by hand.
- `test/`: tests and samples.
- `README.md` and `README.zh-CN.md`: keep both updated when behavior or commands change.

## Local setup, build and test

You need Node.js 22.13+, git, and Chrome or Edge. Some tests open sample games in the browser, always offline. On a Mac, run `npx playwright-core install webkit` once to include the tests for Safari's engine; without it they are skipped.

```sh
npm ci --ignore-scripts
npm test
npm run check:distribution
```

`check:distribution` looks at the files git tracks and the contents of the package, so `git add` new files first. For quick iteration, run a single test file:

```sh
node --test test/service.test.js
```

If you change `upstreams.yaml` or the build scripts, rebuild the affected tool. The result goes to `dist/upstreams/`:

```sh
npm run build:upstream -- jsfxr
```

If you change how a template plays, how it is controlled or how it looks, update its `tests/playtest.json`. Then play it from start to finish with a keyboard and again with touch, and look at it on an upright phone and on its side. All templates share `boot.js`, `shell.js` and `style.css`, and the 2D and 3D ones also share `controls.js` and nipplejs, so change them together. Keep `blank` free of any particular genre, look or engine. After changing the rules or levels of the puzzle template, run `node templates/puzzle/tests/levels.js` to check every level. After changing the numbers in the tower defense template, run `node templates/defense/tests/simulate.mjs` to see how hard it is. After changing the songs, rules or instruments of the rhythm template, run `node templates/rhythm/tests/check.mjs`.

When you upgrade Phaser or Three.js, replace the files in `templates/*/vendor/` with the official files of the same version. Then update the template's `game.json`, `credits.json` and docs, and the checksums in `test/templates.test.js`.

## Adding open-source projects

Wishplay uses existing open-source projects where it can. When you propose one, tell us its license, how actively it is maintained, and how an agent or a script can operate it.

- Register tools that will be embedded in `upstreams.yaml`, locked to a commit. Put ordinary libraries in `package.json` with an exact version.
- Solve problems with adapter code on our side first. Send general fixes to the upstream project.
- GPL projects may only run as separate pages. Their code must not be merged into this repository.

## Pull request guidelines

- Fill out the [Pull Request template](.github/PULL_REQUEST_TEMPLATE.md), including what changed, how you verified it, and any skipped checks.
- Keep pull requests focused. Add tests when you change a data format, an MCP tool or a check.
- **Privacy and safety**:
  - Never commit credentials, `.env` files, personal paths, internal docs (`doc/`, `docs/`) or assets you may not share.
  - Tests must run offline in temporary directories and must not depend on your personal machine state.
- **Review and CI**:
  - CI runs with read-only repository permissions and keeps the package for 7 days.
  - Pull requests are tested on Linux and Windows. The template games are only played when the templates or the code they depend on changed. macOS and the newest Node.js run weekly.
  - Automated review comments may highlight potential bugs. Human maintainers make final approval, merge and release decisions.

## License

By contributing to Wishplay, you agree that your contributions will be licensed under the [MIT License](LICENSE).
