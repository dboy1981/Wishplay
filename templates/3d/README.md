# 踏云

踩着云上的浮台一路跳过去，捡金币，摸到终点的旗子。

电脑和手机都能玩，打开网页就行。

| | 键盘 | 触屏 |
|---|---|---|
| 走路 | 方向键或 WASD | 按住屏幕拖动 |
| 跳，空中还能再跳一次 | 空格 | 右下角的按钮 |
| 暂停 | Esc 或 P | 右上角的按钮 |
| 静音 | M | 右上角的按钮 |

掉下去不要紧，会回到刚才站稳的浮台。金币不收齐也能过关，成绩先比金币，再比快慢。

## 在自己的电脑上运行

`index.html` 不能双击打开，要经过本机的网页服务器。在这个目录里运行：

```sh
python3 -m http.server 8000
```

再打开 http://localhost:8000 。改了代码，刷新就能看到，不用安装和构建。

## 许可证

代码是 [MIT](LICENSE)，模型和声音是 CC0，来源都写在 [credits.json](credits.json) 里。引擎是 [Three.js](https://threejs.org) r188，触屏摇杆是 [nipplejs](https://github.com/yoannmoinet/nipplejs) 1.0.4，它们的许可证放在 `vendor/` 里。
