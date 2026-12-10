# demo：点阵像素二次元少女（authoring 工具链可行性验证）

不是交付物，是一次链路验证：一份角色文档 + 一条栅格链 → authoring 求解 → 栅格链 → 一张 PNG。
没有逐像素操作；没有接 HyperFrames 浏览器路径（Node 侧离屏光栅器替代）。

## 跑法

工作树根目录下（不需要 `npm ci`，新增的包没有外部依赖）：

```bash
node --experimental-strip-types src/tooling/demo/draw-pixel-girl.mjs
```

产物（`out/` 已 gitignore）：

- `out/demo/pixel-girl/frame-00000.png` —— 主图（cell=2 → 512×640 采样网格 → ×2 → 1024×1280）
- `out/demo/pixel-girl-poster/frame-00000.png` —— 同角色换链：threshold(4 阶) → quantize → dither(8)

`NO_RUN=1` 只导出文档不渲图，供探针脚本 import。

## 成像链路（2026-12-10 修正后）

```
FigureDoc/PaletteDoc/RasterChainDoc
  → checkDoc（闭合/层序/档位/网格余数/op 序）
  → shapeSolve(立即求值，带 cell)
       · figure.rig / fk / attach   → 每部件世界轮廓
       · 描边：widthCells = round(width/cell)，form.offset（绕向感知）
       · 光照：cel.shade 手写区域（clip 到部件） 或 terminator 逐格分档
  → 直接按采样网格落格（rasterize/gridfill.ts：子扫描线覆盖率 ≥ 0.5 落色）
  → rasterApply（quantize / dither，可选 threshold）
  → 整数倍最近邻放大 → PNG
```

**注意**：旧版是「design 分辨率抗锯齿合成 → raster.pixelate 按格投票」。该两段式采样已从主链
移除（见 `raster/src/pixelate.ts` 顶部说明），`pixelate` 仍保留但不再是渲染路径。

## 引擎改动（本轮）

| 改动 | 文件 | 修的问题 |
|---|---|---|
| 网格原生栅格化 | `authoring/src/rasterize/gridfill.ts` | 双重采样导致的边界抖动与描边塌陷 |
| 描边按格取整 | `authoring/src/shading/outline.ts`、`authoring/src/solve.ts` | 描边粗细随相位在 1/2 格之间跳 |
| 绕向感知 offset | `authoring/src/geometry/offset.ts` | 镜像部件的描边往内缩（右侧细、左侧粗） |
| 接缝描边压制 | `solve.ts` 的 `stroke.over` | 同材质连续体各描一圈，手/臂、袜/腿像分段香肠 |
| 逐格光向分档 | `authoring/src/shading/terminator.ts` | 区域质心单值 bias 导致的矩形色块 |

## 已知粗糙

- `terminator` 的分界是**直线半平面**：大件上会看到一条直的明暗边，不是沿轮廓弯曲的形体阴影。
- `form.offset` 只做 miter，没有布尔自剪；凹角环会自交（起点/发梢能看到轻微尖刺）。
- 光栅器 even-odd 填充、无渐变/文字/布尔；`clip`/`exclude` 是逐格点测试，不做边缘抗锯齿。
- `composeProject` 产出的 Project 字段齐备但没跑 zod；文档没写进 `manifest.assets[]`。
- `encodeFrames` 调 ffmpeg 的代码在，但没跑过。
- 角色几何是手工调的：手臂是四段直线、没有肌肉起伏、没有手指、头发没有分束——这些是内容工作量。

## 第三个 demo：网点屏（tidal-frame）

```bash
node --experimental-strip-types src/tooling/demo/tidal-frame.mjs
# 交叉验证（需要先把参考帧解成裸 RGB，解码不属于引擎）：
#   cp <ref> /tmp/refanalysis/ref.jpg
#   python3 -c "from PIL import Image; d=Image.open('/tmp/refanalysis/ref.jpg').convert('RGB').tobytes(); open('/tmp/refanalysis/ref-rgb.raw','wb').write(d)"
node --experimental-strip-types src/tooling/demo/screen-reference.mjs /tmp/refanalysis/ref-rgb.raw 1191 606
```

产物：`out/demo/tidal-frame/frame-00000.png`（引擎自绘）、`out/demo/tidal-frame/reference-rescreened.png`（用引擎屏算子重打参考帧的音调场）。

**引擎承担**：`packages/engine/raster/src/screen.ts` 的 `applyScreens`——
网点间距/角度/相位、点径上下限、`mapping: area|radius`、gamma/contrast、圆/方点、
半平面遮罩、分隔线、点色与底色。它作用于**任意已渲染的 RasterImage**，不认识角色与题材。

**内容承担**：音调图（人像剪影的路径与档位/渐变）、两区各自的底色与点色、斜切的位置与斜率。

参考帧实测（`/tmp/refanalysis` 里的探针，非引擎）：网点间距 10 px（两区相同）、
点径 0–7.6 px、墨量峰值 0.45（左）/0.50（右）、斜切 `x = -0.267·y + 730`（15° 偏离竖直）、
左区 `#e00080` 底 + `#990854` 点、右区 `#121413` 底 + `#c7c8c7` 点、分隔线 `#22181e` 3 px。

## 第四个 demo：潮汐帧 A / B 两路（1191×606）

```bash
node --experimental-strip-types src/tooling/demo/tidal-a.mjs   # A 位图音调源
node --experimental-strip-types src/tooling/demo/tidal-b.mjs   # B 纯参数化（不读任何位图）
node --experimental-strip-types src/tooling/demo/screen-selfcheck.mjs   # 网点屏四项判据
```

产物：`out/demo/tidal-a/frame-00000.png`、`out/demo/tidal-b/frame-00000.png`。

- **A**：人物明暗来自外部素材 `src/tooling/demo/assets/ref-tone-gray8-596x303.raw`（参考帧反解的灰度音调图），
  网点、两区掩码、斜切、分隔线、配色全部由引擎按参数算出。
- **B**：不读任何位图。人物是路径造型 + `fill.gradient` + `fill.field`（程序化主光）+ `fill.insetShade`（沿轮廓内缩环）。
- 两条路径共用同一条 `chain.screen`（`regions[]`：左区洋红底暗点、右区黑底亮点、斜切半平面 + 3px 分隔线）。

新增引擎能力（本轮）见主回复的能力表；判据自检见 `screen-selfcheck.mjs` 的四项。

## 第五个 demo：B 路径第三版（按网点尺度重画）

```bash
node --experimental-strip-types src/tooling/demo/tidal-b3.mjs
```

产物 `out/demo/tidal-b3/frame-00000.png`。相对 b2 的引擎侧修正：
音调直通（`tone.ts`）、`mapping:'ink'`（音调不再在 0.5 饱和）、
`maxLevel` 从调色板 ramp 长度取（之前硬编码 3 档导致脸部音调饱和成 1.0）、
`formShade` 距离场形体光照、屏前 `edgeBoost` 局部对比增强。

## 第六轮：量化比对（compare-ref）与区域音调重映射

```bash
node --experimental-strip-types src/tooling/demo/tidal-b4.mjs
node --experimental-strip-types src/tooling/demo/compare-ref.mjs /tmp/refanalysis/ref-rgb.raw out/demo/tidal-b4/frame-00000.png
```

`compare-ref` 把产物与原图都按 10px 网格量墨量场（左区暗点 <0.25、右区亮点 >0.55），
逐区域输出相关系数 r、轮廓 IoU、RMSE 与主要可读性指标（σ）。

本轮引擎新增：`regions[].tone`（分区音调重映射 scale/black/white/gamma）、`FilmSpec.baseTone`、
`mapping:'ink'`（已在上轮）、`maxLevel` 从调色板 ramp 长度取（修掉硬编码 3 档导致的音调饱和）。

## 第七个 demo：3D 情景（夜色街角便利店）

```bash
node --experimental-strip-types src/tooling/demo/render-shop.mjs               # 夜间广角
node --experimental-strip-types src/tooling/demo/render-shop.mjs --variant b   # 换店招尺寸 / 机位 / 时段
node --experimental-strip-types src/tooling/demo/render-shop.mjs --probe float # 注入缺陷看诊断
```

产物（`out/` 已 gitignore）：`out/demo/store-3d/frame-00000.png`、`out/demo/store-3d-b/frame-00000.png`。

**能力落在 `packages/engine/solid/`，六个能力族各住一个目录**：

| 目录 | 能力 | 使用面（不写矩阵/顶点） |
|---|---|---|
| `mesh/` | 参数化原语 + 修改器栈 | `box`（可圆角）、`cylinder`、`revolve`（剖面旋转体）、`loft`（截面放样）、`extrude`（轮廓挤出）、`torus`；`bevel`/`array`/`mirror`/`subtract` |
| `assembly/` | 场景装配 | 资产目录、`on`/`against`/`face`/`u`/`v`/`span`/`drop` 关系摆放、命名锚点与插槽、人体尺度表 |
| `look/` | 材质与光照预设 | 材质按角色（混凝土/玻璃/金属/发光招牌/湿地面…）、光照预设（夜间/深夜/黄昏 + 主光方位 + 色温 + 店内灯箱）、曝光目标 |
| `camera/` | 语义机位 | 景别（wide/medium/close）、`from`、`offset`、`height`、`pitch`、`focal`、`aim`（视线瞄准锚点） |
| `render/` | 软件光栅 | z-buffer、阴影贴图、平面反射、玻璃透射、自发光、程序化纹理、招牌贴花、曝光解算、ACES + gamma |
| `diagnose/` | 不变量诊断 | 比例尺、穿模、悬空、法线一致、非流形/不闭合、曝光区间、贴图密度；每条带可执行改法 |

场景文档 `src/tooling/demo/shop-scene.mjs` 是一份「参数 → 数据」的工厂：同一份文档换参数就是另一处店。
文档里出现 `matrix`/`vertices`/`normals`/`quaternion`/`positions` 这类键，或长度 ≥9 的数字数组，
`assertSemanticDoc` 会直接判不合规并在运行器第一段打印（当前实测：违规键 0、长数字数组 0、925 键 / 深度 8）。

**粗糙点（已知）**：

- 阴影只来自主光方向（一张正交阴影贴图），点光源不投影。
- 平面反射是「镜像几何 + 同机位重绘 + 竖直模糊」，只在水平面上成立，不是屏幕空间反射。
- 玻璃是薄盒 + 菲涅尔混合，不做折射/厚度吸收；室内亮度靠点光源，没有 GI。
- `subtract` 要求主体是凸体；凸切割体的接缝靠按位置插点缝合，**曲面切割体（如圆柱）仍会留开边**。
- 招牌文字是 5×7 位图贴花，字高按面板高度缩放，不支持任意字体与排版。
- 穿模判据是包围盒级：靠墙斜置的自行车、贴近的锥桶会误报（见诊断输出里的 INV-CLIP 提示）。
