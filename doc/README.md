# FrameGantry 引擎文档

当前仓库只有引擎。它接收调用方提供的装配、组件、主题和资产；不提供内置组件库、可安装 SDK 或 FrameGantry CLI。引擎工作区的开发入口见 [仓库规范](../AGENTS.md)，本地构建和测试见 [开发自测](guides/testing.md)。

## 我想做什么

| 问题 | 从这里开始 |
|---|---|
| 这个仓库提供什么，不提供什么 | [引擎使用范围](guides/scope.md) |
| 用现有源码组装、捕获并检查输出 | [使用引擎渲染](guides/render.md) |
| 运行完整的三维产品片示例 | [渲染 VEYRA 音箱宣传片](guides/veyra.md) |
| 查找能力、共享轨迹与读取接触事件 | [让多个机位读取同一个世界](guides/world.md) |
| 引擎怎样找到工程里的组件与主题 | [外部组件与主题](guides/components.md) |
| 改完代码怎么构建和自测 | [开发自测](guides/testing.md) |

## 架构与代码

| 问题 | 文档 |
|---|---|
| 装配、世界、视图、输出由谁负责 | [引擎总体架构](architecture/engine-architecture.md) |
| 时间、计算、状态和恢复怎样约定 | [通用计算](architecture/computation-foundation.md) |
| 七个领域如何求解，哪些路径有限制 | [领域求解](architecture/domain-solvers.md) |
| 编译、捕获、合成和检查怎样连接 | [从装配文档到成片](architecture/rendering.md) |
| 应该先看哪个包 | [按职责查找代码](architecture/packages.md) |
| 哪些是工具依赖，升级要查什么 | [工具链与选型边界](architecture/toolchain.md) |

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
