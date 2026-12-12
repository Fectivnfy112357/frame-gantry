# QP1 历史侧作者简报（local.7 已安装包，自定义组件）

目标：用 local.7（`@framegantry/sdk@0.1.1-local.7`，已安装在
`/home/fectivnfy/下载/图形化渲染测试/multi-segment-proof-20261211/node_modules/@framegantry/sdk`）
出一份与冻结画面规格一致的短片。这是**旧写法**：你自己写组件实现、自己画。

## 你能用什么

- 可用：SDK 文档 `/home/fectivnfy/下载/图形化渲染测试/SDK-文档.md`、**已安装包内的任何文件**（52 份
  `components/**/manifest.json` 与 `components/**/src/index.ts` 就是契约的真实样例）、公开入口 `run()` 的实际行为。
- 不用：仓库源码（`framegantry` 仓库）、其它夹具、别的作者臂的产物、历史日志。
- 只写：你自己的工程目录（`project.json`、`components/...`、`render.mjs`）。不改安装包，不改仓库。


## 工程根（这一条最容易错，先说清）

`run(project, { root })` 的 `root` 是**工程根**：SDK 在 `<root>/components/**` 找组件、在 `<root>/node_modules` 找
HyperFrames 等依赖、把资产按 root 解析。所以正确的摆法是——`project.json`、`components/`、`render.mjs`、
`node_modules` 软链**全在同一个目录**里，且 `root: process.cwd()` 且 cwd 就是那个目录。

只把 `components/` 放在子目录（例如 `initial/components/...`）而把 root 指到它的上级，SDK 会正确地报
`G4/COMP-ID-UNRESOLVED`（它确实没在那个 root 下找到清单）；`node_modules` 放错层则会报
`G11/ENV-HOST-UNREADABLE ... node_modules/hyperframes/package.json unreadable`。这两种都是 root 放错，不是契约缺陷。
两版交付就建两个这样的独立工程根（`initial/`、`variant/`），各自带自己的 `node_modules` 软链。

## 契约（已在 local.7 上实跑核对，不是印象）

**目录与解析**：工程根的 `components/<group>/<name>/` 会被自动发现，`group` 取自闭集
`atoms|effects|shots|segments|layouts|dataviz|hud|shared`。组件 id 必须形如 `<granularity>.<name>`
（例：`layout.qp1-scene` 放在 `components/layouts/qp1-scene/`）。时间线条目引用它的 id+version。

**`manifest.json` 必填 16 项**（`layout`、`slots` 可选）：

| 字段 | 要求 |
|---|---|
| `manifestVersion` | `"1.1.0"`（形如 `x.y.z`） |
| `id` / `version` | 字符串；id 与目录分组一致 |
| `granularity` | `atom\|asset\|effect\|shot\|segment\|layout\|dataviz\|hud` |
| `modality` | `dom\|pixi\|three\|mixed`（本节只用 `dom`） |
| `inputs` | 数组，每项 `{name,type,required}`；`type` ∈ `text\|number\|series\|color-role\|enum\|asset-ref\|component-ref`，可带 `maxLength/maxItems/range/enum` |
| `children` | `null` 或 `{allowedGranularity,min?,max?}` |
| `themeTokens` | `{consumes:[],optional:[]}` |
| `assets` | 数组（无资产就 `[]`） |
| `license` | `null` 或 `{source,license,redistributable}` |
| `timing` | 对象，可写 `durationFrames` |
| `randomness` | `{usesSeed:boolean,notes?}` |
| `acceptance` | 对象，如 `{maxStillFrames:0}` |
| `capabilities` | `{requiresWebGL,requiresThree,requiresPixi,perFrameRender}` 四个布尔 |
| `drawContract` | `{perFrameRender,awaitReady,deterministic}` 三个布尔 |
| `failureHints` | 对象（可为 `{}`） |

**实现契约**：`src/index.ts` 导出 `mount(el, opts)` 与 `drawAt(ctx)`（不必 default export）。

- `mount(el, opts)`：`el` 是该实例的宿主 div；`opts.composition = {width,height}`、`opts.slots`、
  `opts.fps`、`opts.instanceSeed`、`opts.rect`、`opts.theme`、`opts.authoring`、`opts.raster`、`opts.asset()`。
- `drawAt(ctx)`：每帧调用一次。`ctx.frameIndex`（本实例内从 0 起）、`ctx.filmTime`、`ctx.fps`、
  `ctx.slots`、`ctx.el`、`ctx.theme[role]`、`ctx.ease(name,t)`、`ctx.rect`、`ctx.composition`、`ctx.asset()`。

**颜色**：不要在组件源码里写字面量颜色（历史侧确实有一条「组件源码字面颜色」判据会报）。把调色板作为
`slots` 传进去（`inputs` 里声明为 `text`），或写成 `project.theme.overrides` 的角色值再用 `ctx.theme[role]` 取。

**运行前提**：工程根必须能解析到 HyperFrames 可执行文件——把安装环境的依赖软链过来即可：
`ln -s <安装工程>/node_modules node_modules`。浏览器用锁定版本：

```bash
HYPERFRAMES_BROWSER_PATH=/home/fectivnfy/.cache/hyperframes/chrome/chrome-headless-shell/linux-158.0.8127.88/chrome-headless-shell-linux64/chrome-headless-shell \
PUPPETEER_EXECUTABLE_PATH=$HYPERFRAMES_BROWSER_PATH node render.mjs
```

**参考实现**：`run(project, {root, outDir, entry:'render', workers:1, envDrift:false, format:'png-sequence'})`，
返回 `{exitCode, status/fingerprint, framesCount, verdicts}`。PNG 落在 `outDir/frames/frame_000001.png`（帧 0 是
`frame_000001`）。本包这份工程的实跑基线下，这种调用会得到 `exitCode 12 / status unverified` 与
`G17 not-implemented`（PNG 序列不探 MP4）、`G21 not-implemented`（无音轨）——这是既有状态，不是你的错误。

## 画面规格（与候选侧同一份冻结简报）

设计空间 320×180；两种交付都按 contain 居中缩放进画幅，多余留背景；设计空间外要裁掉（裁剪矩形设计坐标 `[12,12,296,156]`）。

| 交付 | 画幅 | 帧数 | fps | 片头停留 |
|---|---|---|---|---|
| initial | 640×360 | 180 | 30 | 1 秒（第 0–29 帧静止，之后线性推进，末帧到终态） |
| variant | 360×640 | 300 | 30 | 1 秒 |

调色板：背景 `#101820`、纸 `#f4f4f4`、蓝 `#2255aa`、金 `#ffaa22`、青 `#55eedd`、光晕 `#55eedd55`。

1. **带洞矩形面板**：原点 (18,20)，70×50，纸色；矩形洞 (37,35)，24×21（洞内是背景）。
2. **圆环弧**：圆心 (117,45)，外半径 22，内半径 13，整环 0–360°，金色。
3. **宽虚线折线**：(150,30) → (194,30) → (194,62)，线宽 4，虚线 12 实 / 7 空，圆角连接，青色。
4. **两个渐变，同一盒**：盒 (210,20) 96×50。线性左→右，蓝→金；径向以盒心为心、半径 18，纸色→纸色全透明。
5. **字形串**：用格块拼字，文字 `A界`，每字 5 列宽、字格 4 像素，从 (24,78) 横排起排，纸色。
   字形格位如下（这是本节唯一给的坐标表，历史侧写法本来就要自己排格）：
   - `A`：列/行 → (1,0)(2,0)(0,1)(3,1)(0,2)(1,2)(2,2)(3,2)(0,3)(3,3)
   - `界`：(0,0)(1,0)(2,0)(3,0)(0,1)(3,1)(0,2)(1,2)(2,2)(3,2)(1,3)(2,3)
6. **水面线簇**：盒 (18,100) 280×52；每像素 0.15 条线（52 高 → 8 条）；振幅 3；每条 16 段正弦；
   线芯宽 1.3 青色，光晕宽 3.9、颜色 `#55eedd55`；相位 = 0 到 1 线性推进（停留 30 帧后开始）。

## 记什么

自己数并记：写入文件次数、运行命令次数与每次墙钟、失败与改动轮次（哪一条不对）、重烘次数。没测写「未测」。
