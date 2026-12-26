# Wishplay for Claude Code and Codex

Say what game you want, such as "Make a game about a cat dodging the rain. It should work on phones too." The agent starts from a small game that already works, plays each change itself, fixes what it finds, and gives you a link to play. To share a game, say "Publish it to my GitHub". You see the cover and everything that will become public first. Nothing is published until you agree.

You need Node.js 22.13+ and Chrome or Edge. Publishing also needs git and a signed-in GitHub CLI.

```sh
# Claude Code
claude plugin marketplace add dboy1981/Wishplay@plugins
claude plugin install wishplay@wishplay

# Codex
codex plugin marketplace add dboy1981/Wishplay@plugins
codex plugin add wishplay@wishplay
```

## 如意 Wishplay

直接说想做什么游戏，例如「做一个小猫躲雨的游戏，手机上也能玩」。智能体会从一个能玩的小游戏改起，自己试玩、修好问题，再给你链接打开玩。想给别人玩，就说「把它发布到我的 GitHub」。它会先列出要公开的内容和封面，你同意了才公开。

电脑上要有 Node.js 22.13+，以及 Chrome 或 Edge。发布还要有 git 和登录过的 GitHub CLI。

This folder is built from [dboy1981/Wishplay](https://github.com/dboy1981/Wishplay). Please send changes there. 这里的文件是打包生成的，要改请到源码仓库。
