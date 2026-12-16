# FrameGantry 文档

首次使用从 [运行示例](guides/render.md) 开始。排查渲染失败时先打开输出目录的 `verdicts.json`，再按出错环节查下面的检查说明。参与维护先读 [仓库规范](../AGENTS.md)。

## 使用与扩展

| 要解决的问题 | 文档 |
|---|---|
| 适合做什么，能力边界在哪里 | [使用范围与选型](guides/scope.md) |
| 怎么从 JSON 得到帧或视频，如何读退出码 | [运行第一个装配项目](guides/render.md) |
| 安装 SDK 后如何调用，组件根如何解析 | [随包 SDK 手册](../packages/sdk/api/docs/assembly-sdk.md) |
| 怎么扩展组件、主题、原语 | [组件开发](guides/components.md) |
| 改动后如何验证 | [开发自测](guides/testing.md) |

## 引擎架构

- [引擎与通用计算开发计划](architecture/engine-development.md) 从[首个空间查询任务](architecture/engine-development.md#b-有边界的空间查询)开始，按[成熟库与自研分工](architecture/engine-development.md#成熟库和自研的分工)、[八册分派](architecture/engine-development.md#分派到八册)和[交付用例](architecture/engine-development.md#如何交付一项任务)组织实施。

- [引擎总体架构](architecture/engine-architecture.md) 从游戏、影视动画、写实视频与宣传片出发，说明[程序化世界](architecture/engine-architecture.md#程序化世界如何构建)、[交互与回放](architecture/engine-architecture.md#从一个世界到多种运行方式)、[自动摄影与导演](architecture/engine-architecture.md#自动摄影与导演)和[多后端呈现](architecture/engine-architecture.md#多后端如何协作)如何配合。
- [通用计算总体架构](architecture/computation-foundation.md) 说明[数据表示](architecture/computation-foundation.md#计算模型与数据表示)、[实时推进与视频取帧](architecture/computation-foundation.md#实时推进与视频取帧如何共用运动)、[成像与信号处理](architecture/computation-foundation.md#光照传输镜头与信号处理)、[并行执行](architecture/computation-foundation.md#计算执行与画质)和[八份开发计划的接入顺序](architecture/computation-foundation.md#与八份开发计划怎样衔接)。
- [如何判定作品复用](architecture/domain-solvers.md#复用如何判定) 区分作者装配与组件开发，查阅[生产库收录边界](architecture/domain-solvers.md#作品与生产组件的归属)和[测试合并与退役](architecture/domain-solvers.md#测试如何随能力演进)。
- [跨领域组合架构](architecture/domain-solvers.md#跨领域组合架构) 查阅[动作混合与约束](architecture/domain-solvers.md#人物动作怎样自由组合)、[对象引用与依赖](architecture/domain-solvers.md#引用调度与失败处理)和[中央入口的复用验证](architecture/domain-solvers.md#用跨题材用例约束中央入口)。
- [领域求解的目标目录](architecture/domain-solvers.md#目标目录) 对照[现有文件与目标模块](architecture/domain-solvers.md#现有代码怎样拆)，按[修改入口](architecture/domain-solvers.md#按需求定位改动入口)追踪组件、计算与渲染之间的数据流。
- [从装配文档到成片](architecture/rendering.md) 解释数据流和模块边界。
- [按职责查找代码](architecture/packages.md) 对应工作区中的包和工具。
- [工具链与选型边界](architecture/toolchain.md) 说明各依赖的用途与升级风险。
- [领域求解与场景复用长期开发计划](architecture/domain-solvers.md) 从[七个领域的目标架构](architecture/domain-solvers.md#七个领域的目标架构)按通用场景查找子领域、计算职责与技术复用，另见[三维地形](architecture/domain-solvers.md#三维地形的实现与验收)和[跨领域集成验收](architecture/domain-solvers.md#七域集成与独立复验)。

八册按领域编号，实际并行关系见[交付顺序](architecture/engine-development.md#交付顺序)。

- [01 领域求解基座](architecture/domain-solvers-dev-01-skeleton-and-core.md) 维护共享契约，扩展世界身份、状态提交、片段时钟与安装态交付。
- [02 二维绘制](architecture/domain-solvers-dev-02-2d-drawing.md) 独立验证字形、截面、附着、遮挡与静帧，再联验 HUD 与群体取样。
- [03 三维造型与空间](architecture/domain-solvers-dev-03-3d-form-and-space.md) 给运动、摄影与材质提供同源网格、支撑、连接点和遮挡查询。
- [04 人物与骨骼动画](architecture/domain-solvers-dev-04-character-animation.md) 处理骨架、姿态和释放，接 05 的根运动与通用接触。
- [05 运动与物理](architecture/domain-solvers-dev-05-motion-and-physics.md) 接通轮点支撑、步内事件、固定步仿真、检查点和群体运动。
- [06 水体与自然效果](architecture/domain-solvers-dev-06-water-and-nature.md) 利用 05 的实际接触计算波源、场与湿润覆盖，可与 04 并行。
- [07 摄影机与光照](architecture/domain-solvers-dev-07-camera-and-lighting.md) 求解取景、焦点、布光与曝光意图，由宿主提交最终视图。
- [08 材质与视觉效果](architecture/domain-solvers-dev-08-materials-and-effects.md) 接入覆盖、光照、同一曝光内的遮挡合成、时域历史与设备资源。
- [跨册交付与媒体生产](architecture/domain-solvers-dev-01-skeleton-and-core.md#跨册交付与媒体生产) 规定 SDK 到成片的实施顺序、生产模块分工及固定安装包复验。

## 画面制作

| 造型与运动 | 渲染与输出 |
|---|---|
| [几何、运动与求解器](authoring/geometry.md) | [资产声明与 Blender 导出](rendering/assets.md) |
| [二维部件、图层与材质](authoring/illustration.md) | [捕获、分段与复现](rendering/capture.md) |
| [三维模型与场景](authoring/models.md) | [图层、色彩与曝光](rendering/compositing.md) |
| [游戏画面与固定步长模拟](authoring/game.md) | [音频、封装与成片诊断](rendering/media.md) |

## 质量检查

- [检查结果与证据来源](quality/evidence.md) 解释状态、缺失信息和复核方式。
- [输入、组件与资源](quality/input.md) 处理编译、清单、组件和资源问题。
- [页面就绪与帧捕获](quality/capture.md) 处理字体、环境、进程、帧数和停滞问题。
- [画面与音频](quality/output.md) 处理黑场、切点、颜色和音轨问题。
- [发布与交付](quality/publication.md) 处理组件入库、依赖回归、版本和交付资格。
- [验证边界](quality/limits.md) 区分自动检查可证明的内容和仍需独立观测的事项。

## 查阅参考

[组件清单与编译契约](reference/contracts.md) · [项目质量参数与阈值](reference/thresholds.md) · [术语](reference/terms.md) · [版本与调用方变化](reference/releases.md)
