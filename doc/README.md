# FrameGantry

**FrameGantry 是一套用代码制作二维动画和三维视频的渲染引擎。** 开发者用 TypeScript 或 JavaScript 描述场景、物体运动和镜头，调用引擎生成逐帧图像，或将画面与声音合成为 MP4。它适合制作产品宣传片、动态图形和仿真演示。

## FrameGantry 的核心优势

**FrameGantry 的核心优势是跨领域的统一计算与协调。** 开发者定义物体的形状、运动和镜头意图，引擎让不同机位、屏幕标注、视觉效果和声音共用同一套场景数据与时间基准。

### 高层建模

客户端提供剖面、尺寸、倒角半径和阵列规则，引擎生成几何体并按材质槽应用表面效果。在 [VEYRA 音箱宣传片](../examples/veyra/README.md#建模和绘制)中，外壳、旋钮和散热筋复用同一套造型与材质接口。调整旋钮直径或滚花数量时，修改参数即可重新生成模型。

### 物理成像

同一套三维场景可以预览光栅结果，也可以按需启用 GPU 路径追踪。在[黄昏天桥示例](../examples/skybridge/README.md)中，用同一机位检查玻璃的透射、车漆中的倒影和桥下的阴影，再调整采样数、光线反弹次数与降噪。

### 共享世界

多个机位读取同一时刻的物体状态，各自计算取景和屏幕投影。在[双机位示例](guides/world.md#设置分屏晚入场与接触声)中，右侧机位晚 6 帧入场。工程第 12 帧时，两个机位的局部帧号分别为 12 和 6，拍到的滑块仍处于同一个世界位置。

### 自动联动

引擎根据运动轨迹计算接触时刻和位置。启用[喷溅和接触声](guides/world.md#在组件中登记和读取)后，同一次入水事件可以同时驱动水滴和音效。改变运动速度，水滴和声音的触发时间随之更新。两个机位拍到同一次入水，音轨也只安排一次接触声。

### 可复现生产

长片可以[分段渲染和断点恢复](rendering/capture.md#分段与续渲)。中断后，引擎核对输入、运行环境和已生成的帧，复用通过检查的完整分段。启用共享世界后，还能用 [`queryWorld`](rendering/capture.md#离线查询一次捕获) 逐帧追溯物体位置、机位投影和声音预定时间，再与成片对照，排查音画错位。

## 和 Three.js、HyperFrames、Remotion 有什么区别

FrameGantry 的三维场景由 [Three.js 绘制](../packages/engine/scene3d/src/vendor-entry.ts)，运行时调用 [HyperFrames 捕获页面帧](../packages/engine/runtime/src/index.ts)。Remotion 是另一种用代码制作视频的方案，当前项目没有依赖它。

| 工具 | 开发者主要编写什么 | 什么时候优先选它 |
|---|---|---|
| [Three.js](https://github.com/mrdoob/three.js) | 用 JavaScript 创建几何体、材质、灯光和相机，控制三维场景的绘制 | 做交互式产品展示，或需要直接控制渲染细节 |
| [HyperFrames](https://github.com/heygen-com/hyperframes) | 用 HTML、CSS 和 JavaScript 编排画面与时间线，渲染为视频 | 已有网页动画或 HTML 模板，想直接生成视频 |
| [Remotion](https://www.remotion.dev/docs/basics) | 用 React 组件按帧描述画面，也能用 [ThreeCanvas](https://www.remotion.dev/docs/three-canvas) 接入三维场景 | 团队熟悉 React，想复用组件批量生成不同文案、数据或素材的视频 |
| FrameGantry | 声明物体、运动和镜头之间的关系，由引擎计算轨迹、接触、投影和采样时刻 | 同一动作要被多个机位、标注和音效共同使用，或需要分段重渲和逐帧追查 |

使用 FrameGantry 需要先声明组件、主题和对象关系。只做一条简单的文字动效时，直接用 HyperFrames 或 Remotion 通常更省事。

## 如何开始

当前仓库提供引擎源码和可运行的客户端示例。使用时从本地工作区调用 API，自行提供组件、主题和素材。仓库目前不提供独立安装的 SDK、项目命令行工具或内置组件库。

第一次接入，按[安装与首次运行](reference/client-api.md#可直接运行的客户端)准备本机工作区并生成一秒钟的动画。想了解各模块如何协作，阅读[引擎架构设计](architecture/packages.md)。参与开发前请查看[仓库规范](../AGENTS.md)。

## 我想做什么

| 问题 | 从这里开始 |
|---|---|
| 这个仓库提供什么，不提供什么 | [引擎使用范围](guides/scope.md) |
| 在空工程渲染滑块、查询位置并封装 MP4 | [使用引擎渲染](guides/render.md) |
| 从分镜到多镜头产品片 | [渲染 VEYRA 音箱宣传片](../examples/veyra/README.md) |
| 用三维实例、平面反射和连续运镜穿越城市 | [渲染《霓虹港》赛博朋克城市飞越](../examples/estuary/README.md) |
| 用共享世界、关节运动和体积云制作竖屏短片 | [渲染《雪寺与鲸》](../examples/moonwake/README.md) |
| 对比白模、光栅和 GPU 路径追踪 | [渲染黄昏天桥](../examples/skybridge/README.md) |
| 查找能力、共享轨迹与读取接触事件 | [让多个机位读取同一个世界](guides/world.md) |
| 引擎怎样找到工程里的组件与主题 | [外部组件与主题](guides/components.md) |
| 改完代码怎么构建和自测 | [开发自测](guides/testing.md) |

## 输入、求解与输出

| 场景 | 文档 |
|---|---|
| 寻找几何、运动和求解能力 | [几何与运动](authoring/geometry.md) |
| 从遮罩提取轮廓、拟合笔触或混合距离场 | [形状与索引色](authoring/shape-fields.md) |
| 准备动作、重映射时间或读取音量 | [运动采样](authoring/motion-sampling.md) |
| 绘制二维部件和图层 | [二维插画](authoring/illustration.md) |
| 声明三维模型或场景 | [三维模型与场景](authoring/models.md) |
| 推进游戏状态和固定步长仿真 | [游戏与仿真](authoring/game.md) |
| 准备模型、字体和其他文件 | [资产声明与导出](rendering/assets.md) |
| 获取指定帧、分段或恢复捕获 | [捕获与复现](rendering/capture.md) |
| 处理图层、色彩和曝光 | [图层与合成](rendering/compositing.md) |
| 选择投影、遮蔽和玻璃采样 | [相机与场景采样](rendering/camera-sampling.md) |
| 混音、编码或排查媒体 | [音频与媒体](rendering/media.md) |

## 检查与参考

- [检查结果与证据来源](quality/evidence.md)、[输入与资源检查](quality/input.md)、[页面与捕获检查](quality/capture.md)、[画面与音频检查](quality/output.md)、[交付证据契约](quality/publication.md)、[验证边界](quality/limits.md)。
- [编译与装配契约](reference/contracts.md)、[质量参数与阈值](reference/thresholds.md)、[术语](reference/terms.md)、[版本与行为变更](reference/releases.md)。
