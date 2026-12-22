# 几何轮廓、覆盖率与距离场

[组件宿主](../reference/client-api.md#组件生命周期与上下文)在 `mount(state,ctx)` 中提供 `ctx.authoring.solve` 的[形状准备方法](../../packages/engine/authoring/src/geometry/shape-tools.ts)。绘制时只读已准备的查询函数。[页面栅格适配器](../../packages/engine/compiler/src/adapters/raster-page.ts)通过 `ctx.raster.shapeFields` 提供像素操作。Node 侧的同名对象从 `@framegantry/raster/browser` 导入。需要把结果提交给页面上的受控纹理时，在所属挂载调用 `paint` 或 `palette`。

## 从覆盖率提取轮廓

`mask` 包含正整数 `width`、`height` 和每像素一个覆盖率字节的行主序 `samples: Uint8Array`。左上角原点 `origin` 默认 `[0,0]`，方形像素的设计宽度 `step` 默认 1。位置 (i,j) 的中心为 `origin + step × (i+0.5,j+0.5)`。从每设计单位有 `scale` 个样本的字形覆盖率转换时，设置 `step = 1 / scale`，有原始字形轮廓时优先沿用原轮廓。当原点或另一端的坐标绝对值大于 2⁵² 倍步长，或横纵轴上任一像素中心在舍入后未严格落在自身两条边界之间时，拒绝网格并报 `E_RASTER_GRID`。

```ts
const shapes = ctx.raster.shapeFields
const expanded = shapes.morphology(mask, 'dilate', 2, { border: 'empty' })
const maskRings = shapes.contours(expanded)
const result = maskRings.rings.length
  ? ctx.authoring.solve.fitContours(maskRings.rings, { cell: 1, maxError: 2 })
  : null
```

本例在空遮罩时返回 `null`，由调用方决定是否跳过绘制。提取轮廓的外环有向面积为正。转给[三维挤出](../guides/world.md#造型参数与面来源)前要按目标坐标系重新核对方向、孔归属和长度单位。

- [形态学](../../packages/engine/raster/src/coverage.ts)支持方形邻域的 `dilate`、`erode`、`open`、`close`。半径使用设计单位，换算后取最近整数像素。默认 `empty` 将图外视为空，`clamp` 复制边缘。默认操作灰度覆盖率，显式提供 `threshold` 时先二值化。阈值单位为字节，范围 (0,255]，相等算内。
- `clean(mask,{threshold,minPixels,fillHoles})` 输出二值覆盖率。默认阈值 127.5，保留至少一个像素的四连通前景，不填洞。显式填洞仅填与边界不八连通的背景。
- `contours(mask,{threshold,smooth})` 由 d3-contour 提取等值线。默认阈值 127.5，交点落在样本中点，边缘封在网格边界。对角前景分开，单像素默认是面积半格的菱形。开启线性插值后，阈值恰好等于孤立样本或换算为设计坐标时精度不足，都可能使环坍缩，此时抛出 `E_RASTER_CONTOUR`，调用方可显式选择中点法。返回的 `polygons` 按外环和其孔分组，`rings` 是展开的点列，隐式闭合，外环有向面积为正、孔为负。保留 `source`、阈值、插值规则及填充规则，空图返回空数组。

## 拟合、配对与笔触

- [fitContours](../../packages/engine/authoring/src/geometry/contour-fit.ts) 以 `{x,y}[][]` 接受非空、独立的环。按需执行锚点简化（`maxAnchors`，需要简化时原轮廓至少 8 点）、样条（显式 `tension`，可加 `segments`）和贴格（`cell`）。在最终坐标按奇偶填充复核面积与每块孔数，返回 `areaChange`、`holesPerComponent` 和原环到结果及反向的距离上界 `forward`、`reverse`。每条边取一个目标段包住两端的最小距离上界，细分密度不同时可能偏大。孔数、连通块变化或两向最大上界超出 `maxError` 时拒绝。可调整锚点数、网格或误差预算后重新准备。
- `preparePath({points})` 固定折线和弧长表。传 `{spline:{points,closed:true}}` 包含末段到起点，显式给出张力时按 [path.spline](../../packages/engine/authoring/src/geometry/spline.ts) 相同规则采样控制点。`path.at` 直接查询须提供 `s`，`points` 与 `spline` 二选一，点列至少两点。`spline.tension` 范围为 [0,1]，取 1 时各段几何沿直线。`spline.segments` 为正整数，默认每段 12 份。省略张力时输入是折线，细分数不参与求值。返回 `length` 和 `at(s,join)`。归一化弧长 s 在 [0,1]，内部接缝默认 `incoming`，可指定 `outgoing`，零长段不参与切向。曲线命令的自适应细分使用有限弦段，保留越过端点的共线回折。
- `prepareMorph([{from,to,count,hole,anchor}])` 的每一项明确对应一对环，按 `hole` 归一绕向，按等弧长重采样。默认取两环较大的点数，搜索对应点距离平方和最小的循环位移。可用 `anchor:[源顶点下标,目标顶点下标]` 固定特征对应。若某端为空数组，须声明 `collapse:{x,y}`。返回按 [0,1] 进度插值的函数。低采样数可能丢失角点。例如 10×1 的矩形映射到自身，默认 4 个等距点围出的面积只有 5.5，改用 `count:22` 可按单位间距保留四个角。此方法不推断跨环配对或保证中间轮廓无自交。
- `prepareStroke({points,id,seed,width,amplitude,spacing,space})` 准备路径和折角。返回函数接收 `{drawing,progress,zoom}`。以换画序号 `drawing`、对象标识和种子确定沿弧长的扰动，点列末端即 `tip`。间距按设计单位，`space` 默认为 `design`，指定 `screen` 时笔宽和扰幅除以正缩放倍数。单次计算可用 `stroke`，参数为两组字段的合并。

## 形状融合与索引色

```ts
const shape = ctx.raster.shapeFields
const drop = shape.circle(grid, x, y, 12)
const united = shape.combine(glyphField, drop, 'smooth', 2)
const slopes = shape.gradient(united)
const image = shape.paint(united, '#59d6ff')
```

[距离场](../../packages/engine/raster/src/shape-fields.ts)的 `values` 为行主序 Float64 数组，以设计单位计，内负外正。静态 `glyphField` 可由 `distance(mask)` 在准备阶段一次生成。网格外为空。分别求到前景和背景的最近距离后相减。对覆盖率为 a（0 < a ≤ 1）的候选样本，中心距离加上 0.5 − a 个像素并截到非负，再比较远近。半透明边缘是采样近似，搜索成本随分布变化。全空遮罩的结果带 `empty:true`，其数值为超过网格对角线的有限正占位值。解析圆和矩形使用 `circle(grid,cx,cy,r)` 和 `box(grid,cx,cy,halfWidth,halfHeight)`。网格沿用遮罩的尺寸与坐标约定。

`combine` 只接受同一网格，可选 `union`、`intersect`、`subtract` 或带正平滑长度的 `smooth`。已知空场不参与平滑并集，取交时保留空场，以 `paint` 绘制始终透明。全正的采样值不足以判定为空，例如网格外的圆仍可能贡献软边。输出标为隐式场，不能假定其数值是精确描边距离。`gradient` 返回按步长换算的 x、y 导数，边缘用单侧差分，单像素轴返回零。`prepareSampler(field)` 固定场快照，按轴读取设计位置。与按上述公式计算的可表示中心完全相同时，直接使用该轴对应的整数下标，避免反算舍入串到邻格。非中心坐标按设计步长计算双线性权重，超界夹到边缘中心。`paint` 以正宽度的过渡带将零线转为覆盖率，默认过渡宽度为一个像素。网格错配、无效标量或不可表示的值会触发具名错误。

`palette({width,height,indices,transparent},colors,{to,mix,scale})` 接收每像素一个字节的色号。调色表有 1–256 个十六进制颜色，目标表必须等长，`mix` 为 [0,1]，按相同槽位插值 RGBA 字节，指定的透明色号始终全透明。查表后再按整数倍率最近邻放大。两个当前同色的槽位可独立变化，越界色号报 `E_RASTER_PALETTE`。

[返回文档目录](../README.md)
