# 三维模型、场景与空间查询

## 先选建模入口

| 已有输入 | 组件调用 | 产物与约束 |
|---|---|---|
| 半径高度剖面、截面、阵列或布尔操作数 | [`ctx.scene3d.geom.solid`](../guides/world.md#造型参数与面来源) | 自动登记静态对象。`status` 区分 `solid`、`array`、`empty`。需动画时参考[共享模板](../reference/client-api.md#三维造型与材质) |
| 顶点、地形采样或已挂载网格 | [`ctx.scene3d.geom.surface`](../guides/render.md#贴坡运动与形变查询) | 获得实际表面、签名与锚点。变形面改用 `geom.deformation` |
| 声明式模型或场景 | `ctx.scene3d.build`、`ctx.scene3d.buildScene` | 先核对节点、曲线和资产引用。使用组件负责装配的对象时，显式加入实例场景 |
| 本地 glTF 文件 | `await ctx.model(ctx.asset(path))` | 按清单声明模型和关联文件，等待宿主加载 |
| 已入场网格的表面处理 | `await ctx.scene3d.finish(mesh,slot,input)` | 按材质槽指定金属、玻璃或磨砂，详见[材质与灯光](../guides/render.md#物理材质和照明) |

## 模型与场景边界

[`@framegantry/scene3d`](../../packages/engine/scene3d/src/index.ts) 区分 [`ModelDoc`](../../packages/engine/scene3d/src/model-doc.ts)、[`SceneDoc`](../../packages/engine/scene3d/src/scene-doc.ts) 和[车辆求解输入](../../packages/engine/scene3d/src/game-doc.ts)。表中声明式构件走 ModelDoc，现成模型走[资源管线](../rendering/assets.md)。用 `validateSceneDoc` 校验原始场景，实际绘制由 `createSceneDoc({ THREE, buildModel, resolveToken, graphics })` 构造；其中 `graphics` 用于反射等需要宿主绑定的通道。

| 模型构件 | 当前约定 |
|---|---|
| box、sphere、cylinder、cone、torus、plane、capsule | 声明几何尺寸与合法分段；不填题材模板 |
| lathe、tube、extrude | 使用实际轮廓或路径，校验退化输入 |
| group、instance | 层级相对父节点；实例共享既有几何和材质，不继承源节点位姿 |
| csg | 布尔运算须核对闭合输入；降级不是通用成功证据 |

`ctx.scene3d.build(doc)` 返回 `root,digest,degraded,nodeIndex,materials,variants`。显示前检查 `degraded` 再把 `root` 加入场景。模型文档的 CSG 可能记录降级，不能将这一行为套用到 `geom.solid` 的布尔调用。

节点 ID 在同文档唯一，旋转用弧度，缩放无单位。实例序号和拾取序号沿用声明的 `transforms`。需要后续动画或独立拾取的件不要提前合批。模型文档不接收 `tool`、`params`。

## 几何、机位和人物

[几何域](../../packages/engine/scene3d/src/geometry/index.ts) 含弧长、扫掠、阵列与附着。轨道滑动按局部轴、枢轴和行程限位返回矩阵；宿主应一次提交矩阵，饰物缩放由子节点负责。地形命中读取实际空间三角面，不用标量插值兜底。

SceneDoc 地形可二选一：用 `terrain.colorBand` 的低／中／高主题色，或声明 `terrain.material.bands`。后者沿用 `material.frame`（Y 向上、米、表面拥有变换）和正的 `material.scale`；每带提供唯一 `id`、半开高度范围 `fromHeight` / `toHeight`、主题色 token `color`，可选最大坡度 `maxSlope`（0–1，取真实三角面的面积加权坡度）。高度由三角面上的局部 Y 样本按 `(Y - frame.origin[1]) / scale` 归一化。原生材质在三角面内逐像素求权重：分带在范围中点达到峰值、向端点衰减为零，重叠带按归一权重混合线性 RGB。无法证明三角面被有效分带覆盖时拒绝，不回退到另一套配色。分带不改物理高度和接触；命名缝边除了实际位置外，还要核对分带配置和边缘插值数据。此入口不接受外部纹理、UV 或贴图。

SceneDoc 路径机位可用 `rail` 内联曲线，或以 `curveId` 引用同文档 `curves`；两者互斥。不与旧 `points/lookAt/loop` 混用。局部／世界距离口径需要明示，有界净空查采用地形，找不到地面或朝向不能表示时报错。垂直切向从同一曲线选择最近的有效切向，不从前一帧重建。

[人物姿态](../../packages/engine/scene3d/src/character/pose.ts) 读取运动域的根样本，沿父子链求出真实骨骼末端；不会把根速度冒充手足速度。起跳等不可微边界或缺少骨盆修正速度时不编造导数。地形步态采用已绑定的支撑或真实地形射线，已选中的足点在本支撑窗保持。根与双足的可达约束矛盾则拒绝。群体属于 [`character` 域](../../packages/engine/scene3d/src/character/index.ts)，不是全局几何工具。

泳姿和跳水的记录由实际关节与运动源统一采样。挂载后的固定平移、转向及正的等比缩放可把渲染根、末端点及已有速度变换到同一世界坐标；不会改写水面接触的模拟记录。父放置改变、剪切或非等比缩放时不发布无法证明的完整运动样本，仍可读取当前绘制位置。

在 `ctx.scene3d.character.crowd(actors)` 中，显式 `label` 必须唯一，重复时报告 `E_CHARACTER_CROWD_ID`。群体中，原有 `pose: 'sit'` 的人物可选填 `riseAndWalk: { rise: [开始秒, 结束秒], walkIn: [开始秒, 结束秒] }`，并复用已有 `path` 与 `speed`。两个半开窗按源秒顺序执行，允许中间保持站姿；未开始起步时，人物停在路径的起点，起步后由同一运动根沿路径前进，航向按曲线切向连续展开；没有可表示的连续水平切向时拒绝。实际骨架一次提交融合后的关节和骨盆，不另加位移，也不从上一帧累积。不填则仍按既有坐、站、走处理。该入口不代替脚底接触求解。

`scene3d.character.crowd` 的 `adoptedCharacter(label, seconds)` 只读当前已调用 `setTime` 的同一源秒，给出当时姿态阶段、实际根的世界位置和矩阵、骨骼局部姿态，以及 FK 反算的双掌、双足世界点。普通路径只在可证明的连续区间报告群体局部坐标的 `root.sourceVelocity`；运动根明确静止、挂载变换固定且处于坐姿或站姿保持区间时，同一组姿态系数派生关节角速度，沿实际骨架得出手足世界速度。原生场景里两点直线路径的普通走姿也可给出手足速度：实际根位移、骨盆起伏以及支撑／摆动关节的速率按同一源秒求出。起步混合结束后，沿连续航向曲路行走的角色也使用同一段曲线的导数与实际弧长查表斜率计算转向和手足速度。脚在步相换接或膝关节限位边界不发布速度；旧普通曲线路径的航向、曲线路段或弧长查表折点、未知外部放置和起立／起步混合的世界导数仍保留为空，不用根速或零冒充末端速度。绘制归属失效或关节被手写矩阵替代时拒绝读取。读取不重放、不推进，也不写骨骼。

原生站姿的 `gaze.rig.neck: { joint, limits }` 为选填项，`joint` 必须命中被采用骨架中直接拥有头骨的颈部关节；各局部轴上下限以弧度计，联合选取合法头颈姿态，按转动后头部起点与实际朝向寻找最小偏差，再从采用的骨骼读取真实误差；有界搜索不承诺全局最优。省略时仍只控制头；不改变躯干和手足。

## 水、降雨与材质

[`waterTrack`](../../packages/engine/scene3d/src/motion/water-contact-track.ts) 从分段线性静水轨迹生成接触，事件带主体、部位、表面、源秒和稳定穿越序号。静水的接触先由实际采用的地形与有限水域裁定：波源、喷溅和接触音读取同一获准事件，被地形盖住的水面不发布这些事件。尾迹只进入水面，不进入喷溅；初始浸没不伪造一次冲击。重复事件必须对得上同一完整轨迹来源与版本。域外请求不得生成新波纹。 不声明水面时，`direct` 的 `spray` 可消费同一镜头明确湿润地板上的道具落地接触；缺少接触来源仍拒绝，越过有限地板也不会分配喷溅粒子。独立喷口则使用原生 `environment.flow` 和明确的挂载锚点，不把 `spray` 样式当作喷口。

可在原生 SceneDoc 中为有限水域二选一声明固定中心匀速旋转，或声明 `water.translation: { offset, velocity, stationaryPoints }`。平移的初始偏移以米计、速度以米／源秒计；旋转和平移不叠加。显式静止点的入离由运动域求解，水面在同一源秒采用实际网格姿态，并在事件发生时把波源换算到水域局部坐标。不要混入静水轨迹或静态绘制波源。这不支持任意轨迹、移动父节点、倾斜、共享跨段检查点或流体折射。

[雨区覆盖](../../packages/engine/scene3d/src/environment/wet-coverage.ts) 可在世界 XZ 平面查询有效秒窗的矩形雨区与遮蔽。 [实体降水](../../packages/engine/scene3d/src/environment/precipitation.ts) 与材质覆盖是不同通道；前者对实际采用的静态地面／屋檐求落点。可选有界风和已挂载喷口改变雨滴发射与落点；树冠锚点可读取弯曲参数，不等于树冠拦雨。未声明天气选项时仍是竖直雨。暂不支持移动屋檐。见[三维天气契约](../reference/contracts.md)。[材质遮罩](../../packages/engine/scene3d/src/materials/masks.ts) 按实例、对象和表面绑定覆盖；湿润只改变相应材质，不改变几何或催生水波。

## 光照与反射

固定主体的 `ctx.studioLighting` 与按镜头声明的 [`shotEffects.lamps`](../guides/render.md#物理材质和照明) 使用不同入口。棚拍约束由组件挂载，灯轨由编译选项编排。

- [开口日光](../../packages/engine/scene3d/src/lighting/daylight.ts) 读环境的太阳方向，开口与显式接收面给出受光范围。空范围或没有真实共面接收三角形时拒绝，不回落到固定布光。
- [摄影棚求解](../../packages/engine/scene3d/src/lighting/studio.ts) 的 `solveStudioLights` 读取主视图基、实际主体包围范围、主光方向、光源距离范围及显式补光／轮廓光比例，输出灯光描述。它不创建第二套镜像灯光；反射复用本帧已经提交的布光。
- 水面可声明 `reflection: { kind: 'planar', id: 'pool', scale: 0.5 }`。镜像按当前相机、实际表面法线和反射通道绘制，排除反馈读取者；仅有消费者时才占用目标。水平旋转水域开关反射不改变既有物理事件。雾已由反射路径计算，不再对反射图重复施雾。该结果不是水下折射。

[返回文档目录](../README.md)
