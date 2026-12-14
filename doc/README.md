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

- [如何判定作品复用](architecture/domain-solvers.md#复用如何判定) 区分作者装配与组件开发，查阅[生产库收录边界](architecture/domain-solvers.md#作品与生产组件的归属)和[测试合并与退役](architecture/domain-solvers.md#测试如何随能力演进)。
- [跨领域组合架构](architecture/domain-solvers.md#跨领域组合架构) 查阅[动作混合与约束](architecture/domain-solvers.md#人物动作怎样自由组合)、[对象引用与依赖](architecture/domain-solvers.md#引用调度与失败处理)和[中央入口的复用验证](architecture/domain-solvers.md#用跨题材用例约束中央入口)。
- [领域求解的目标目录](architecture/domain-solvers.md#目标目录) 对照[现有文件与目标模块](architecture/domain-solvers.md#现有代码怎样拆)，按[修改入口](architecture/domain-solvers.md#按需求定位改动入口)追踪组件、计算与渲染之间的数据流。
- [从装配文档到成片](architecture/rendering.md) 解释数据流和模块边界。
- [按职责查找代码](architecture/packages.md) 对应工作区中的包和工具。
- [工具链与选型边界](architecture/toolchain.md) 说明各依赖的用途与升级风险。
- [领域求解与场景复用长期开发计划](architecture/domain-solvers.md) 从[七个领域的目标架构](architecture/domain-solvers.md#七个领域的目标架构)按通用场景查找子领域、计算职责与技术复用，另见[三维地形](architecture/domain-solvers.md#三维地形的实现与验收)和[跨领域集成验收](architecture/domain-solvers.md#七域集成与独立复验)。
- [领域求解基座](architecture/domain-solvers-dev-01-skeleton-and-core.md) 是拆分开发的第一份：新架构的分层、共享契约（时间、身份、结果、调度、绑定、资源、拒绝）、目录落点、与现有实现的单点切换方式，以及七步开发顺序与每步验收出口。
- [二维绘制](architecture/domain-solvers-dev-02-2d-drawing.md) 是拆分开发的第二份、基础绘制可并行，HUD 与群体成字分阶段联验：版式、字排、插画、像素到静帧出口各自由哪个模块负责、交出什么可验证的结果，以及它与其余七份的切面；不碰 Three、宿主与生产链。
- [三维造型与空间](architecture/domain-solvers-dev-03-3d-form-and-space.md) 是拆分开发的第三份、顺序 2：把作者的结构意图（无钟厂房、铁路桥、带开孔的外壳）变成可绘制的网格、可查询的表面与可附着的连接点，交出运动、摄影和材质都要读的命中、法线与包围范围。
- [人物与骨骼动画](architecture/domain-solvers-dev-04-character-animation.md) 是拆分开发的第四份、顺序 5：关节、姿态、动作混合、限位与冲突诊断的模块与契约，含足底接触与握点残差在依赖缺位时必须标记为未覆盖的口径。
- [运动与物理](architecture/domain-solvers-dev-05-motion-and-physics.md) 是拆分开发的第五份、顺序 3：轨迹、接触、约束、车辆、回放与群体怎样变成按时刻可查询的位置、速度、方向、接触与模拟状态。
- [水体与自然效果](architecture/domain-solvers-dev-06-water-and-nature.md) 是拆分开发的第六份、顺序 4：水域、波源、风场、大气与粒子的模块与契约，口径是 CPU 算事件、GPU 做密集变形，两者不得互相冒充。
- [摄影机与光照](architecture/domain-solvers-dev-07-camera-and-lighting.md) 是拆分开发的第七份、顺序 6：机位一次提交、取景与跟踪、布光与阴影覆盖、曝光意图，以及响应轨的解析与提交顺序。
- [材质与视觉效果](architecture/domain-solvers-dev-08-materials-and-effects.md) 是拆分开发的第八份、顺序 7（主线最后一份）：表面参数、湿润遮罩、通道登记与图层效果，以及曝光和颜色只应用一次的位置。
- [跨册交付与媒体生产](architecture/domain-solvers-dev-01-skeleton-and-core.md#跨册交付与媒体生产) 规定 SDK 到成片的实施顺序、生产模块分工及固定安装包复验。

## 画面制作

| 造型与运动 | 渲染与输出 |
|---|---|
| [几何、运动与求解器](authoring/geometry.md) | [资产声明与 Blender 导出](rendering/assets.md) |
| [矢量图、像素人物与材质](authoring/illustration.md) | [捕获、分段与复现](rendering/capture.md) |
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
