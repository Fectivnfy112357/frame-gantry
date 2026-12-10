# demo：点阵像素二次元少女（authoring 工具链可行性验证）

这不是交付物，是**一次链路验证**：一份角色文档 + 一条栅格链 → authoring 求解 → 栅格链 → 一张 PNG。
没有一行「逐像素操作」，也没有接 HyperFrames 的浏览器渲染路径（Node 侧最小离屏光栅器替代）。

## 跑法

工作树根目录下（不需要 `npm ci`，新增的包没有外部依赖）：

```bash
node --experimental-strip-types src/tooling/demo/draw-pixel-girl.mjs
```

产物（`out/` 已 gitignore）：

- `out/demo/pixel-girl/frame-00000.png` —— 主图，quantize → dither，768×960（256×320 网格 ×3）
- `out/demo/pixel-girl-poster/frame-00000.png` —— 同角色 + 另一条链，threshold(4 阶) → quantize → dither(8)

## 这份 demo 用到了什么

| 层 | 入口 | 落在哪 |
|---|---|---|
| 高层 | `renderFrames(project, { outDir, range })` | `packages/sdk/api/src/authoring.ts` |
| 中层 | `composeProject` / `defineFigureDoc` / `definePaletteDoc` / `defineRasterChainDoc` / `defineCameraPlanDoc` / `checkDoc` | 同上 |
| 求解 | `shapeSolve` / `figureSolve` / `cameraSolve` | `packages/engine/authoring/src/solve.ts` |
| 几何 | `form.path` `form.bezier` `form.offset` `form.measure` | `packages/engine/authoring/src/geometry/` |
| 骨架 | `figure.rig` `figure.fk` `figure.attach` | `packages/engine/authoring/src/figure/` |
| 上色 | `cel.ramp` `cel.shade` `cel.outline` `palette.ramp` `palette.lock` | `packages/engine/authoring/src/shading/` |
| 栅格 | `raster.grid` `raster.sample` `raster.pixelate` `raster.quantize` `raster.dither` `raster.threshold` `rasterApply` | `packages/engine/raster/src/` |
| 确定性 | `det.rng` `det.jitter` `det.ease` `det.spring` `det.time` `det.frame-at` | `packages/engine/det/src/` |
| 文档类型 | ShapeDoc / FigureDoc / RasterChainDoc / CameraPlan / PaletteDoc | `packages/engine/schema/src/authoring-docs.ts` |

## 已知粗糙（都在主回复里列了，这里只留最短版）

- 色区（`cel.shade`）的 auto 法线是「区域质心相对部件质心的方向」，不是真法线。
- `form.offset` 只做 miter，凹角会自交；没有 `form.boolean`，所以真凹形描边会出现尖刺。
- 离屏光栅器是 demo 落点：even-odd 填充、4 条子扫描线超采样、无渐变/文字/布尔。
- `composeProject` 产出的 Project 字段齐备但**没有跑 zod 校验**；文档也没有真的写进 `manifest.assets[]`。
- `encodeFrames` 调 ffmpeg 的代码在，但没跑过（demo 不需要视频）。
