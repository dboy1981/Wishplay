# 拾灯

天黑了，影子跑了出来。点亮八盏灯，等到天亮。

电脑和手机都能玩，打开网页就行。

| | 键盘 | 触屏 |
|---|---|---|
| 走路 | 方向键或 WASD | 按住屏幕拖动 |
| 冲刺 | 空格 | 右下角的按钮 |
| 暂停 | Esc 或 P | 右上角的按钮 |
| 静音 | M | 右上角的按钮 |

影子怕光，进不了灯照着的圈。被追上时可以冲刺，既能甩开它，也能把它冲散一会儿。跟着萤火虫走，就能找到下一盏灯。

## 在自己的电脑上运行

`index.html` 不能双击打开，要经过本机的网页服务器。在这个目录里运行：

```sh
python3 -m http.server 8000
```

再打开 http://localhost:8000 。改了代码，刷新就能看到，不用安装和构建。

## 许可证

代码是 [MIT](LICENSE)，图片和声音是 CC0，来源都写在 [credits.json](credits.json) 里。引擎是 [Phaser](https://phaser.io) 4.3.0，触屏摇杆是 [nipplejs](https://github.com/yoannmoinet/nipplejs) 1.0.4，它们的许可证放在 `vendor/` 里。
