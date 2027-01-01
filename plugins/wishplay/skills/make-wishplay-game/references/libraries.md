# 选用第三方库

要加物理、后处理、联机、地形这类现成的库，或者用户点名要用某个库时，先读这份清单。版本和许可证核对于 2027-01-01，用之前再看一眼官方页面。

## 1. 先看要不要加

1. **自带的够不够**：Phaser 有碰撞、粒子、镜头和缓动，Three.js 的 `addons` 有后处理和模型载入。方块和圆柱的碰撞，几十行代码就够。
2. **引擎只选一个**：Three.js、Babylon.js、PlayCanvas、LittleJS 做的是同一层事，不混装。给 Three.js 写的配套库，换了引擎就不能用。
3. **一款游戏加一两个就好**：每加一个，都多一份下载、一份许可证和一处版本要对。

## 2. 五项都过才能用

| 看什么 | 怎么算过 |
| --- | --- |
| 语言 | 有能在浏览器里直接载入的 JavaScript 文件。仓库是 C#、Rust 写的，要找官方网页包或移植版，移植版的许可证另外看 |
| 引擎 | 看 npm 上的 `peerDependencies`，游戏现在的引擎版本要在范围里。不要为了一个库退回旧引擎 |
| 许可证 | 代码要是 MIT、Apache-2.0、Zlib、BSD 这类 OSI 认可的。看仓库里的许可证原文，不看介绍里的“免费” |
| 维护 | 近半年还有更新；选定的版本已经发布满 7 天，安全修复除外 |
| 体积 | 看压缩后多大。手机网速 5 Mbps 时，每多 1 MB 大约多等 1.6 秒 |

## 3. 按需要选

| 需要 | 用什么 | 要注意 |
| --- | --- | --- |
| 2D 碰撞、堆叠、弹跳 | Phaser 自带的 Arcade 或 Matter | 不用另外加库 |
| 3D 斜坡、滚球、车、能撞飞的东西 | Rapier，`@dimforge/rapier3d-compat` 0.21.0，Apache-2.0 | 压缩后多约 1.6 MB，写法见第 5 节 |
| 发光、调色 | Three.js 自带的 `addons/postprocessing/` | 和引擎同一个版本。泛光一共要拿 10 个文件、约 50 KB，见下面 |
| 更多后处理效果 | postprocessing，Zlib | r188 要用 6.39.7 或更新的，6.39.6 只支持到 r187 |
| 3D 镜头 | 模板自带的跟随镜头；要自由转动就用 `OrbitControls` | 都不够时再看 camera-controls（MIT） |
| 触屏摇杆 | 2D 和 3D 模板已经带了 nipplejs | 不用再加 |
| 音效 | `sound_make` | 生成的是 wav 文件，不用带运行库 |
| 树木 | EZ-Tree（MIT），导出 GLB 再放进游戏 | 用 `model_optimize` 减面，不把生成器带进游戏 |
| 拼接生成地图 | wavefunctioncollapse（MIT，JavaScript 移植版） | 原仓库是 C#，网页用不了。移植版 2023 年后没有更新，小地图自己写更省事 |

泛光要拿的文件：`postprocessing/` 里的 EffectComposer、Pass、ShaderPass、MaskPass、RenderPass、UnrealBloomPass、OutputPass，`shaders/` 里的 CopyShader、LuminosityHighPassShader、OutputShader。

**先别用的**：

- **LYGIA**（着色器）：Prosperity 许可证，商用只能试用 30 天。
- **GSAP**（动画）：不是开源许可证。用引擎自带的缓动。
- **Trystero**（联机）：要连外面的服务器，断网的自动试玩测不了。约一成多的网络直连不上，成绩也没有人核对。用户坚持要联机时，先说清楚，并保证断网也能单人玩。

## 4. 放进游戏

1. 在游戏目录外面的空目录里运行 `npm pack 包名@版本`，解开。只拿游戏用到的文件和许可证全文，不运行包里的脚本。
2. 放进 `vendor/库名/`，内容一个字都不改。`.mjs` 可以改名成 `.js`，有的网页服务器不认 `.mjs`。
3. 在 `index.html` 的 `importmap` 里指过去，只用相对路径，不从 CDN 载入。
4. 在 `credits.json` 里写上文件、名称和版本、作者、许可证、来源。`publish_check` 会提醒没写来源的和许可证有疑问的。提醒不算没通过，但要告诉用户。
5. 先做最小的一步（例如一个球撞一面墙），`playtest` 通过了再往上加。

## 5. Rapier 的写法

用 `-compat` 这个包：WebAssembly 已经写在 JS 文件里，不用构建。只要 `dist/rapier.mjs` 和 `LICENSE`。

```js
import RAPIER from '../vendor/rapier/rapier3d.js';
await RAPIER.init();

const step = 1 / 60;
const world = new RAPIER.World({ x: 0, y: -14, z: 0 });
world.timestep = step;
let late = 0;
export function advance(seconds) { // 攒够一步算一步，帧数高低手感都一样
  for (late += Math.min(seconds, 0.1); late >= step; late -= step) world.step();
}
```

下面几条是用它做一个滚球下坡游戏时实际遇到的：

- **先空跑再开始**：头几步要现编译。处理器降速 6 倍时，不预热开局会卡约 185 毫秒，载入时先空跑 60 步就降到 20 毫秒以内。空跑完重新建一局。
- **会动的东西互相撞，给快的那个开 CCD**：`RigidBodyDesc.dynamic().setCcdEnabled(true)`。0.21.0 撞固定的墙默认不会穿；撞会动的箱子和机关，不开 CCD 时每秒 40 米就开始穿。
- **长路面用一整张网格**：`ColliderDesc.trimesh(点, 面, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)`。用方块一段段拼，接缝会把快的球顶飞。
- **护栏和柱子的摩擦设成 0**，再写 `setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)`。不然球会滚着爬上去，翻到外面。看得见的护栏可以矮，碰撞要做高。
- **重新开始时 `world.free()`**：WebAssembly 的内存不会自己回收。
- **数量**：降速 6 倍时，100 个会动的箱子每步约 1 毫秒，500 个约 5 毫秒。手机上先控制在 200 个以内。

这些是在电脑上降速、用 Chrome 和 Safari 内核测的，不能代替真的手机。发热、省电模式和内存，要在真手机上看。

## 6. 用如意验收

- 照 [feel-and-camera.md](feel-and-camera.md) 第 6 节做高速碰撞验收。
- `playtest` 开 `checkFps`，电脑和手机屏各跑一次；在 Mac 上再用 `safari: true` 跑一次。
- 告诉用户加了哪个库、多大、什么许可证，以及还没有在真手机上试过。
