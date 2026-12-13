# 矢量图、像素人物与材质

## 从路径到图层

用 `form.path` 描述曲线和闭合轮廓，`form.offset` 处理外扩与描边，`form.boolean` 处理相交与开口。贴格先加密轮廓，再吸附到格线并补直角。直接吸附稀疏顶点可能切掉整块剪影。

[DOM 图形适配器](../../packages/engine/compiler/src/dom-atom.ts) 用 `fillRule` 表达带洞面，`clip` 限定裁剪范围，`defs` 定义渐变。渐变和遮罩引用按容器解析。连接两个面板时用 `anchor.route` 解析锚点，在窄布局和镜头变换后重新核对连线。

## 人物与局部变形

| 目标 | 做法 | 核对结果 |
|---|---|---|
| 骨架和末端 | 用 `figure.rig` 建立比例，`figure.ik` 求解关节，`figure.attach` 定位挂件 | 缩放和转动后手脚仍贴合目标 |
| 发束和衣片 | `opts.authoring.solve.ribbon` 读取锚点、轴向位置和两侧宽度 | 根部跟随母带，尖端和局部宽度可独立变化 |
| 衣褶与叠层 | 用具名材质层声明裁剪、开口与 `contactShadow` | 遮挡改变时，阴影跟随裁剪后的投影轮廓 |
| 颜色归因 | 用 `opts.raster.inspectMaterials` 查看指定层的覆盖和最终颜色 | 分辨色阶选错、覆盖率变化和半透明叠加 |

[图层材质实现](../../packages/engine/raster/src/material.ts) 与 [发束测试](../../tests/unit/authoring/strands.test.ts) 分别说明像素合成与相邻区域独立明暗。局部几何、色标和人物风格由作者声明。

## 栅格与显示

`coveragePeakBytes` 估算采样网格所需字节数，等于宽度乘高度再乘子采样倍数的平方。它不包含进程内其他缓冲。限色、抖动和像素化按设计网格求解，网点在输出分辨率绘制。`screenStep` 可按项目指定，检查时分别查看请求角与实际角。扫描线的位移来自帧号。

密集栅格效果放在 Pixi 图层中。文字若需保持清晰，应由独立的 DOM 层绘制，避免受整层滤镜影响。可参考 [栅格重复性测试](../../tests/gates/raster-repeatability.test.ts)。

[返回文档目录](../README.md)
