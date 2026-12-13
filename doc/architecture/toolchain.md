# 工具链与选型边界

| 任务 | 采用的工具 | 选择理由与限制 |
|---|---|---|
| 页面渲染 | HyperFrames、Chrome、GSAP | 统一组合根与时间线，按指定时间取帧。宿主升级后要复核真实日志与截帧方式。 |
| 页面绘制 | DOM、CSS、SVG | 保持文字布局和路径的独立控制，避免让栅格滤镜改写文字边缘。 |
| 密集像素 | PixiJS、pixi-filters | 精灵、粒子与局部滤镜可在画布内合成。渲染由帧号驱动，关闭自走时钟。 |
| 离屏栅格 | `@thi.ng/rasterize`、`@thi.ng/pixel-dither`、pngjs | 复用多边形填充、Bayer 阈值矩阵与 PNG 编解码。调色板选择留给栅格模块。 |
| 三维画面 | three.js、WebGL | 需要深度、材质、灯光或相机透视时使用。没有满足要求的图形上下文时报告失败。 |
| 资产制作 | Blender | 只参与离线导出。没有源工程时直接使用已提交的合格资产。 |
| 媒体处理 | ffmpeg、ffprobe | 前者负责混音、编码及解码测量，后者检查最终流信息。 |

## 升级时核对什么

JavaScript 依赖由 [锁文件](../../package-lock.json) 固定，运行工具和捕获浏览器由 [环境锁](../../packages/engine/runtime/src/chrome-lock.ts) 核对，Blender 有[独立锁定清单](../../src/tooling/scripts/blender/blender.lock.json)。三者不能互相代证。

候选版本要覆盖正常出帧、故障信号、帧数、像素、音画时长和资源加载。版本一致不代表参数一致。对照运行必须保留实际后端与捕获模式，见 [发布检查](../quality/publication.md)。

[返回文档目录](../README.md)
