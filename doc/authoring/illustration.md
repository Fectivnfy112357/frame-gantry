# 二维部件、图层与材质

## 从结构到静帧

在有 Pixi 和栅格通道的组件中，将下列调用放进 `mount(state,ctx)`。`design` 是调用方提供的 `IllustrationDesign`，`position` 为可选的放置坐标。该入口完成构图、栅格化和纹理提交，返回值不能当成像素缓冲。

```js
ctx.authoring.solve.illustrate(ctx.pixi, design, { x: 0, y: 0 })
```

只需计算结构时，用 `ctx.authoring.solve.partPattern`、`partSurface` 或 `ribbon`。入口的参数和可用阶段见[宿主求解绑定](../../packages/engine/authoring/src/vendor-entry.ts)。

[二维构图](../../packages/engine/authoring/src/geometry/illustration.ts) 的 `composeIllustration` 读取 `IllustrationDesign`，确定实例、段端、截面、局部表面和材质层。引擎内部把构图结果交给 [`@framegantry/raster` 的 `renderIllustration`](../../packages/engine/raster/src/illustration.ts)。像素归覆盖率、深度和遮罩决定，题材造型和色标是输入，不在引擎中预制人物、花瓣或参考图轮廓。

| 现象 | 对照方式 | 不应据此推断 |
|---|---|---|
| 更改父段后，子件脱开 | 核对父子同一根截面、边缘弧长与末端位置 | 段长正确不意味着自动避碰或比例美观 |
| 转折外侧有裂隙 | 分别关掉补面和接触暗部，核对实际根截面和逐样本深度 | 补圆不保证不同宽度、颜色的边界连续 |
| 倾斜后局部纹饰穿出边缘 | 调整倾角并核对裁剪、节点身份和同深次序 | 遮罩不自动计算三维碰撞 |
| 目标点不可达 | 先扣除定向末段，再核对两条骨段的可达区间 | 不能以伸长骨段或补画绕开拒绝 |

## 附着与局部变形

- [部件展开与附着](../../packages/engine/authoring/src/geometry/part-pattern.ts) 用父子段、截面和锚点定义脸向、宽度和分布；沿真实边缘弧长分布不意味着投影后间距不变。
- [局部关节绑定](../../packages/engine/authoring/src/geometry/part-linkages.ts) 保留骨段长度，并允许显式末段偏移。它不解重心、连续接触、柔体碰撞或任意多目标联立。
- `surfaceWaves` 改变承托面与采样密度；`spine`、`regions` 和 `coats` 分别改变中轴、区域收拢和局部颜色，按实际截面投影并分开验形与验色。
- [带状曲面](../../packages/engine/authoring/src/geometry/ribbon.ts) 的 `solveRibbons` 读取锚点、轴向位置和两侧宽度，生成轮廓与裁剪引用。人体拓扑或服装不是它的默认规则。

`series` 接受标量或双侧半宽剖面。`attach` 只能引用前面的组，隐藏组仍计入实例预算。`linkages` 在承托坐标内求解，子组用 `link` 选段。共享承托面只在本组件内正交投影。中轴偏移与单一弯曲量互斥，角区只引用独立组。材质层依赖浮雕截面，颜色经主题解析。无效频率、投影翻折或超额细分在挂载时拒绝。

## 栅格与显示

[材质合成](../../packages/engine/raster/src/material.ts) 支持命名图层、开口、覆盖、阴影与深度。用 `inspectMaterials` 区分某层贡献和最终颜色。若使用 `compositeTiled(scene, adaptive)`，比较相同采样量下的整幅与分块结果；记录返回的 `tiles`、`refined` 和 `positions`，不能把采样位置数当性能数据。超出缓冲预算时应明确报错。

[矢量原子适配器](../../packages/engine/compiler/src/adapters/vector-atom.ts) 读取实际原子而非 DOM 截图。逐层整形、绘制和最终合成是不同职责；保留文字为相邻独立层，可防止局部效果误改字幕。四类原生图层效果的入口、透明度处理及边界见[图层、色彩与曝光](../rendering/compositing.md#局部原生图层效果)。

[返回文档目录](../README.md)
