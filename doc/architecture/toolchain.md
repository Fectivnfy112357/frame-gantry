# 工具链与选型边界

外部库提供格式、几何或设备能力，引擎负责时钟、身份、资源拥有权和失败语义。npm 依赖版本以 [锁文件](../../package-lock.json) 为准。

| 任务 | 采用的工具 | 边界 |
|---|---|---|
| 协议与构建 | TypeScript、Zod、esbuild | 验证结构并编译引擎和浏览器产物，不代替真实帧测量 |
| 页面、时间线与捕获 | DOM/CSS/SVG、GSAP、Chrome、HyperFrames | 宿主由明确帧和源秒驱动；HyperFrames 是依赖，不是已移除的 FrameGantry CLI |
| 矢量与字形 | fontkit、polygon-clipping、lineclip、浏览器绘制 | [轮廓运算](../authoring/geometry.md)按引擎环方向交付，字形按各自的填充规则计量 |
| 形状与路径 | d3-polygon、d3-array、d3-contour | [形状准备](../authoring/shape-fields.md)复用单环度量、弧长二分和覆盖率等值线。孔归属、接缝切向、拟合误差和采样坐标由引擎负责 |
| 光斑与画面统计 | d3-polygon、lineclip、d3-array | [光斑](../../packages/engine/scene3d/src/lighting/daylight.ts)用投影凸包裁到接收面，三角形可见性另行核对。[画面分析](../../packages/engine/postprocess/src/pixel-metrics.ts)只将顺序统计交给选择算法，保留分位插值和时长加权规则 |
| 像素 | PixiJS、pixi-filters、`@thi.ng/rasterize`、`@thi.ng/pixel-dither`、pngjs | 复用栅格、纹理与编解码，只读取归属有效的原生输出 |
| 三维 | Three.js、WebGL、three-mesh-bvh、three-bvh-csg | 复用绘制和几何底座；空间绑定、接触、调度、相机和材质有独立引擎语义 |
| 媒体 | ffmpeg、ffprobe | 处理媒体文件并探测音视频流信息 |

## 升级时核对什么

分别检查依赖树、浏览器、后端和媒体工具。[捕获浏览器标识](../../packages/engine/runtime/src/chrome-lock.ts)用于核对捕获环境。带图形、帧数或音频时长要求的改动需要实际观测产物；版本一致或单一检查通过，都不能证明场景等价。

[返回文档目录](../README.md)
