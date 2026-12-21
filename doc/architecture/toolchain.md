# 工具链与选型边界

外部库提供格式、几何或设备能力，引擎负责时钟、身份、资源拥有权和失败语义。npm 依赖版本以 [锁文件](../../package-lock.json) 为准。

| 任务 | 采用的工具 | 边界 |
|---|---|---|
| 协议与构建 | TypeScript、Zod、esbuild | 验证结构并编译引擎和浏览器产物，不代替真实帧测量 |
| 页面、时间线与捕获 | DOM/CSS/SVG、GSAP、Chrome、HyperFrames | 宿主由明确帧和源秒驱动；HyperFrames 是依赖，不是已移除的 FrameGantry CLI |
| 矢量与字形 | 浏览器绘制、字体度量及引擎造型算法 | 原生文本与绘制输出分开，布局和取样由引擎负责 |
| 像素 | PixiJS、pixi-filters、`@thi.ng/rasterize`、`@thi.ng/pixel-dither`、pngjs | 复用栅格、纹理与编解码，只读取归属有效的原生输出 |
| 三维 | Three.js、WebGL、three-mesh-bvh、three-bvh-csg | 复用绘制和几何底座；空间绑定、接触、调度、相机和材质有独立引擎语义 |
| 资产与媒体 | Blender、ffmpeg、ffprobe | Blender 是离线资产工具，不是常驻渲染器；ffmpeg/ffprobe 用于媒体处理和探测 |

## 升级时核对什么

分别检查依赖树、浏览器、后端和媒体工具。[捕获浏览器标识](../../packages/engine/runtime/src/chrome-lock.ts) 与 [Blender 锁定清单](../../src/tooling/scripts/blender/blender.lock.json) 不能互相代证。带图形、帧数或音频时长要求的改动需要实际观测产物；版本一致或单一检查通过，都不能证明场景等价。

[返回文档目录](../README.md)
