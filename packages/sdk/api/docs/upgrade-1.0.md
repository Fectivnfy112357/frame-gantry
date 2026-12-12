# 升级到 1.0.0（候选，只读）

本包是**破坏性**候选：没有兼容开关、别名或过渡代码。旧 Project 输入不再被接受。

## 移除

| 旧面 | 处置 | 迁移 |
| --- | --- | --- |
| CLI `--project/--stdin` 与 `declare/preflight/probe/render/full` 的 Project 入口 | 移除 | 改写成 qpa/1.1.0 装配图，经 `--assembly` 渲染；退出码 12 表示「捕获成功、不可标合格」 |
| `--components-dir` / `--primitive` 与项目级原语模块 | 移除 | 组件只能来自工程根（当前工作目录）的 `components/` 与随包根（工程根优先），或装配图 `roots.extras`（相对工程根、且在工程根内；只补充，同 id 冲突即拒绝）；作者原语不再可执行 |
| 作者 raw（`ctx.raw` 与宿主 raw 通道） | 移除 | 台账类需求走 `describe()`/候选外部记录；组件内没有替代逃生口 |
| 宿主元素句柄（`mount(el, …)` 的 el、DOM 组件的 `el.innerHTML/textContent`） | 移除 | DOM 内容改用 `ctx.dom.box/text` 的盒子声明；three/pixi 仍用 `opts.three`/`opts.pixi` |
| 手写宿主 DOM 与自建 canvas 的旧组件 | 已按 `dom.declared-tree`（含 SVG `text` 叶）与 `pixi.texture-source` 两个原子改写：DOM 走 `ctx.dom.tree`，像素面走 `ctx.pixi.texture({ width, height, x, y }).commit(frame)`；本轮随包 53 枚、`rejected.json` 为空 | 旧写法（`el.innerHTML`/`querySelector`/`setAttribute`/`createElement('canvas')`）不再可用；改用 `ctx.dom.tree` + `ctx.dom.get(id).set(...)` 更新元素，像素改 `commit` |

## 保留

- 装配契约 qpa/1.1.0（本轮版本线不变）、`render/preflight` 的 11/12/20、`inspect` 的 0/13/20。
- three/pixi 宿主通道（设计 doc/design-3d-and-game.md:884 明写不收回 `ctx.three`）。
- 随包组件 53 枚：手写宿主 DOM 的 28 枚已改用 `dom.declared-tree`（`ctx.dom.tree`），`shot.game-race` 的 HUD 同样改成声明式子元素；6 枚 pixi 原子改走受控纹理源（同一套像素算子，组件不再建画布）；`shot.particle-storm`/`shot.sprite-runner` 改为 `mixed` 模态（像素走 `ctx.pixi.texture`，label 走 `ctx.dom.tree`）——**`rejected.json` 为空**。

### 两枚 shot 的接入不等价（必须知道）

`shot.particle-storm` 与 `shot.sprite-runner` 的历史实现是 **DOM** 组件（自己建 canvas 手画）。候选里它们的**清单与入口变了**，行为事实不变：

| 面 | 历史（main） | 候选 |
| --- | --- | --- |
| 清单 `modality` | `dom` | `mixed` |
| `requiresPixi` / `requiresWebGL` | `false` / `false` | `true` / `true` |
| 装配阶段 | 只接受 `dom` | `dom`/`pixi`/`raster`（`three` 仍需 `requiresThree=true`，本候选没有，实测被 `E_ASM_STAGE_MISMATCH` 拒） |
| 层序 | DOM 顶层（z-index 3） | pixi 中层（2）+ DOM 文字顶层 |
| 运行前提 | 无 WebGL 也能出帧 | 需要 WebGL（`vendor/pixi.min.js` + `pixi-adapter`） |
| 不变 | —— | id/版本、`inputs[label]`、themeTokens、48 帧、无资产、MIT |

按「清单相同、入口相同」这一条，**这两枚与 main 不等价**；升到候选时按上表核对，不要假设纯 DOM 出帧。

### `atom.crt` 的清单与默认外观也变了（裁决要求）

| 面 | 历史（main） | 候选 |
| --- | --- | --- |
| 清单 `inputs` | `[lineWidth]` | `[lineWidth, curvature]`（新增可选槽，range `[0,4]`） |
| 曲率 | `raster.crt.curvature` 只登记参数、不做几何变形（旧 CRTFilter 只把 `k` 进扫描线相位） | 真实桶形重采样：默认令牌 1.2 即生效，`curvature=1` 才回到平直 |

不需要曲率的项目把 `curvature` 槽显式置 1（或把主题的 `raster.crt.curvature` 改成 1）；这是**外观变化**，不是渲染失败。

## 输出和字体迁移

将读取 `first.frames.dir` 的成片消费者改为读取 `finalFrames.dir`，CLI 读取 JSON 的 `framesDir`。保留原始捕获用于排查图层和调色差异。工程覆盖主题时一并携带所声明的字体文件。HTML 便利接口的宽高按盒模型处理，描边与填充应留给对应 SVG 图元，错用会报错。动态矢量层由实例时钟驱动，调用方式见同包 SDK.md。

## 调用方检查清单

1. 用 `compileAssembly` 代替旧的 `compile(project)`；输入是装配图，不是 Project JSON。
2. 删除对 `run`/`render`/`defineProject` 的导入；渲染走 `renderArtifact` 或 CLI `--assembly`。
3. 不再传 `--primitive`/`--components-dir`；项目内组件根写进装配图 `roots.extras`。
4. 若引用了 `rejected.json` 里的组件，先补对应原子或改用已入包组件。
