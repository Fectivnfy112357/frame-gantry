# 三维模型与场景

## 选择资产形式

已完成的模型走 [资产管线](../rendering/assets.md)。需要参数化地调整形体时使用 `ModelDoc`。模型、场景与游戏输入分别由 [模型构造器](../../packages/engine/scene3d/src/model-doc.ts)、[场景构造器](../../packages/engine/scene3d/src/scene-doc.ts) 和 [游戏求解器](../../packages/engine/scene3d/src/game-doc.ts) 处理。

## 模型节点

| 类型 | 参数 | 用途 |
|---|---|---|
| box | 尺寸、圆角 | 车身、建筑块、外壳 |
| sphere | 半径、经纬分段 | 吉祥物头身、球体道具 |
| cylinder | 半径、高度、分段 | 柱、轮轴、管 |
| cone | 半径、高度、分段 | 尖顶、锥形道具 |
| torus | 半径、管径、分段 | 轮胎、环、装饰 |
| plane | 宽高、分段 | 地面、屏幕、贴图载体 |
| capsule | 半径、高度 | 角色体块、软体吉祥物 |
| lathe | 轮廓点列、分段 | 车削件：瓶、碗、灯罩、赛车鼻锥 |
| tube | 曲线点列、半径、分段 | 管道、轨道、线缆 |
| extrude | 二维轮廓、深度、倒角 | 挤出件：标志、齿轮、外壳剖面 |
| group | 子节点 | 层级与整体变换 |
| instance | 源节点 id、数量、变换序列 | 大规模重复（植被、栏杆、观众） |
| csg | 操作（并/交/差）、两个操作数 | 开孔、切角、组合体 |

节点标识在文档内唯一。子节点变换相对父节点，重复物体可引用同一几何。 `instance` 按 `transforms` 的声明顺序填矩阵，拾取返回同一序号；每项变换相对实例节点，和源节点共享几何与材质，但不继承源节点的位姿。位置采用文档单位，旋转用弧度，缩放无单位。合并静态件前确认后续是否仍需独立变换。布尔操作要检查输入几何与降级记录，开放平面不能作为一般闭合实体的成功证据。

## 声明整镜头

按 [镜头参数表](../../packages/sdk/api/docs/assembly-sdk.md#按镜头声明三维场景) 传入几何布局和动作意图。[镜头求解器](../../packages/engine/scene3d/src/direction.ts) 只在挂载时创建模型、批次、轨迹与反射绑定。每次采样均按当前局部帧更新表演、粒子、水面和机位。静态建筑采用分层采光板，水体采用解析波与平面镜像。两者没有折射求解。观众按给定路线和散布宽度放置，作者应预留行人和栏杆间距。参见[含接触事件的组合测试](../../tests/unit/scene3d/direction.test.ts)。

## 表面、构件与人群

组件在挂载时通过 `opts.scene3d` 取得 [场景构件工具](../../packages/engine/scene3d/src/vendor-entry.ts)。用法与正反用例见 [实例绑定测试](../../tests/unit/scene3d/scenery.test.ts)。

- `surface({kind, color, scale, seed, wear})` 以主题颜色 token 和几何 UV 生成稳定的凹凸、粗糙度与金属度纹理。kind 可选 wood、metal、stone、cloth、glass。scale 是正的 UV 重复次数，seed 为整数，wear 范围为 0 到 1。玻璃用透明表面近似。共享同一材质可复用纹理，释放材质时一同释放纹理。
- `sweep(path, outline, steps)` 将二维截面沿三维曲线扫掠为几何。路径至少两点，不能含相邻重复点。截面至少三点并有非零面积。曲线用 Catmull-Rom 插值，转角处增加 steps 有助于保持圆滑。
- `staticGroup(meshes)` 对尚未挂载且无需独立变换、拾取或更新的静态件显式合批。共享材质与渲染状态的同一几何使用 InstancedMesh，不同兼容几何使用 BatchedMesh。透明、带子节点或定制绘制回调的对象保留独立网格。可动物件单独挂载。按视锥分区再合批，比较镜像与主视角的绘制调用、三角数、资源数量和同步帧耗时，避免合批扩大可见范围。
- `crowd(actors)` 生成体块人物，每人传入 position、height、seed、pose 和 outfit、skin 两个材质。姿势有 stand、sit 和 walk。步行可设相对路径 path 与每秒距离 speed。将返回的 root 加入场景，每帧以 `setTime(localSeconds)` 采样。以足底为原点，坐姿髋部高度为身高的四分之一。步态为近似关节摆动，座面位置与穿插需审片。

## 沿路径构造和采样

组件的 `opts.scene3d.geom` 提供 [空间路径和定向](../../packages/engine/scene3d/src/geometry/index.ts)。`geom.route` 按源秒查询折线路程和首次到达时刻；`geom.align(from, to, [width, depth], reference)` 将中心在原点的单位盒沿局部 Y 轴伸展、定向，零长段会报错。

同一父级下的滑轨和活动部件可用 `geom.slideAssembly({ track, part, limit })` 对齐。两者各声明局部枢轴 `pivot` 和方向 `axis`，`limit` 是沿轨道的最小、最大行程（米）。`at(distance)` 返回限位后的局部矩阵 `local`、已达行程 `distance`、枢轴 `pivot` 和是否触发限位 `limited`。将矩阵一次写入活动件的父节点，装饰缩放留给子节点。内置的[产品台环灯](../../components/shots/product-stage/src/index.ts)走这条路径，无需人物、相机或新的装配字段。

要让场景路径相机保持地形净空，可在 `camera.type: "path"` 下改用 `rail: { curve, ground: "terrain", metric, clearance, roll }`，不同时提供原 `points/lookAt/loop`。也可在同一个 SceneDoc 声明 `curves: [{ id: "ridge", points, closed, tension }]`，导轨用 `curveId: "ridge"` 代替 `curve`。

- 省略 `tension` 保持精确折线；显式 `tension`（0–1）用既有 Hermite 张力语义为各控制点跨度采样 12 个近似线段，不承诺解析级切向连续性。`closed: true` 把最后一段接回首点，起止构图都采用接缝出段朝向。内联 `curve` 可自带这两项；引用 `curveId` 后只能在曲线定义处给出。重复或找不到的本地 ID 会拒绝，不跨 SceneDoc 查找。
- `from`、`to` 可选且按先后限定在 0–1 的弧长比例内，省略使用 0 和 1。 `metric: "local"` 按局部距离推进，`"world"` 按实际世界变换后的距离推进；两者都返回世界位姿。镜头末帧仍按宿主局部帧进度确定。
- `clearance` 是非负最小垂直净空（米）。只查当前场景采用的真实地形三角面；需要时在当前采样点抬高相机。没有地形或轨道点在地形范围外会明确拒绝，不用平地兜底，也不保证未请求时刻或其它物体的避碰。
- 镜头沿所声明路径的切向看，并按 `roll` 绕镜头前向转动（度）。遇到垂直切向时，沿同一曲线取最近的非垂直切向（等距取出段方向），不读取上一帧。零长路径、整条轨道都没有可用朝向或位姿不能表示时拒绝。原路径形式不变；这里的引用只认同一场景内的曲线。

使用 `waterTrack(subjectId, partId, surfaceId, keys, level, fps)` 传入接触点的递增帧序列，每项为 `{frame, position:[x,y,z]}`。用 `track.at(f)` 摆放主体，按分段线性轨迹与静水面求出 `track.entries`。从上方向下穿越或到达水面产生入水事件；已知两侧均在水面外的瞬时擦边不计作入水。事件包含主体、部位、表面、局部秒、世界位置、法线、相对速度和穿越序号。浅水移动时用 `opts.scene3d.environment.sampleWake(track.surfaceTimeline, intervalSeconds, depth, contains)` 另取尾迹；`contains(worldPoint)` 读取实际采用的水域范围，域外不发射。

以宿主提供的 `opts.instancePath` 创建 `source = track.contactSource(opts.instancePath)`，将每条轨迹的事件、尾迹和该来源一起传给 `buildScene(doc, {clock: ctx.clock, waveSources: [{contacts: track.entries, wakes: opts.scene3d.environment.sampleWake(track.surfaceTimeline, intervalSeconds, depth, contains), source}]})`；不同轨迹分别放一组。每帧调用 `built.water.setFrame(ctx.clock)` 按绝对时间查取四秒寿命内的解析波纹，波源活跃区间不含右端；冷跳直接定位到仍活跃的波源。镜头宿主从同一已采用事件生成水滴；尾迹不进入喷溅。水面和喷溅通过来源查询排除初始浸没的虚假冲击，缺来源或不匹配时拒绝；尾迹可持续产生。事件序列化时须同时保存来源 `version`，恢复后对相同完整轨迹调用 `track.bindContactSource(instancePath, version)`；版本不符不得复用。同一实例、同一来源版本的相同事件重复到达，只生成一份波源和喷溅；同一事件身份对应不同版本或不同数值时拒绝。居中静止水平水面使用实际网格尺寸判定落点与尾迹，域外不会新增水面扰动或喷溅；这不等同于移动水面或侧界求交。

[水面着色器](../../packages/engine/scene3d/src/environment/water.ts) 在网格上计算长波、径向冲击和泡沫强度，在像素上计算短波坡度与视角相关的镜面反射。太阳高光使用第一个 `sun` 的方向、颜色和强度，未声明时按 `sky.sun` 方向使用白光。将 `amplitude` 设为零可关闭背景波动，独立的接触事件仍会扰动水面。波纹与水滴都支持倒序定位，未模拟流体耦合或水下折射。

可将 [实体位置组](../rendering/assets.md#绑定着色器输入) 名称作为 `buildScene(doc, {clock: ctx.clock, interactionGroup:'actors'})` 传入，和 waveSources 一起使用或单独启用。水面在世界坐标水平放置时，对水面至水下半个项目单位以内的可见接触点产生局部持续扰动。位于水面上方、隐藏或远离水面的接触点没有效果。提高水面网格的分段数可表现更小的扰动。

引擎内部可用 [trajectory.ts](../../packages/engine/scene3d/src/motion/trajectory.ts) 的 `rootSampleAt` 从同秒轨迹取得根位置、朝向与速度，并由 [pose.ts](../../packages/engine/scene3d/src/character/pose.ts) 的 `solveLocalPose` 组合局部关节及世界末端。相机空间投影在 [projection.ts](../../packages/engine/scene3d/src/camera/projection.ts)，空间锚点与静态网格射线查询分别在 [attachments.ts](../../packages/engine/scene3d/src/geometry/attachments.ts) 和 [intersections.ts](../../packages/engine/scene3d/src/geometry/intersections.ts)。这些接口尚未接入宿主的最终视图提交和跨实例绑定。

有界雨区覆盖的 CPU 查询在 [wet-coverage.ts](../../packages/engine/scene3d/src/environment/wet-coverage.ts)：输入世界 XZ 的矩形雨区与已投影矩形遮蔽范围、网格、有效秒窗和调用方提供的内存及采样工作量预算，输出只读覆盖描述与查询。材质侧 [masks.ts](../../packages/engine/scene3d/src/materials/masks.ts) 按实例、对象和表面登记并读取覆盖。静态地面组件 shot.rain-shelter 已实际使用此覆盖；布局资产及可选 label JSON 覆写可声明雨区、遮蔽及有效窗口。roughness 的 dry 和 wet 端点必须分别由作者给出（范围 [0,1]），只在已放置且有效的覆盖区域内插值；覆盖率本身不等于粗糙度。缺席、雨区外和棚下保持干态。未给端点时只使用色带。雨棚可用 `shelterVelocities` 为每个已投影矩形声明 X/Z 速度（米/秒），从有效窗口起点按时间平移；岸外和窗口外仍按原口径处理。雨棚轮廓和材质使用同一时刻，反向或直接跳帧不需重放。覆盖不计算蓄水。

现有雨棚组件可在 `label` JSON 中显式给出 `precipitation`：`seed` 为安全整数，`emitterHeight` 和 `roofHeight` 为相对地面的米数，`fallSpeed` 为下降米/秒，`ratePerSecond` 为每秒滴数，`lifeSeconds` 为最长存活秒数。发射源须高于屋檐且寿命须足以落地；雨区和发射窗口复用现有声明。雨滴会在真实地面或静态屋檐停止，覆盖仍用现有湿润结果，不要求积水也不产生水波。静态固定屋檐角可用；降水开启时不接受移动或转动的屋檐。省略该字段保持原湿润和轮廓行为。

雨棚的 `label` 还可用 `staticMask` 给同一地面加一层局部底色，再由原环境湿润覆盖它。声明 `frame`（`space: "world-xz"`、`axis: "y-up"`、`units: "m"`、`transformOwner: "surface"` 和与地面一致的 `origin`）、地面内的 X/Z 矩形 `rect: {min,max}`、组件局部半开秒窗 `activeSeconds`、`amount`（0 < amount ≤ 1）、主题色 token `color`、以及该地面的环境生产者名 `environment: "wet"`。矩形按地面现有网格的格心采样；遮罩区外保留原底色，潮湿只改变已有雨区。环境名字未登记时拒绝，不会从别的实例借用。省略 `staticMask` 时不改变原成像路径的结果。该配置不影响地面几何、落雨或反射。

可在已有 `scene3d.direct` 的 `cast.gait` 为一位演员声明地形步态。此处只是组件的场景意图，不改变装配 JSON。给出演员 `id`、原有地形描述 `terrain`、实例局部秒窗 `fromSeconds/toSeconds`，以及根的世界端点和朝向 `root: { from, to, yaw }`（米、弧度）。该线性根轨由运动域按源秒计算，关节求解不会改根。人物域把中性的局部骨盆高度投影到两腿共同可达区间，且局部修正不得超过骨架自己的腿长；根与两足矛盾时拒绝。两脚分别在 `feet.left/right` 列出有序、互不重叠的支撑窗；第一段与最后一段必须覆盖演员窗的两端。每段指定向下投射的世界起点 `ground: [x,y,z]`（使用有界 `rayDistance`）或已声明的支撑锚点 `support`。地形是最终绘出的三角网格，命中后保持该点，不按当前脚位置重选。相邻支撑窗之间自动恢复同一脚的摆动，`lift` 是附加抬脚高度。缺命中或根无法够到支撑会报演员、足、位置或时刻，不返回假地面；脚底取样不会产生水波或运动接触记录。

场景内部的姿态记录从已采用的骨架读取实际关节和手足位置，并用同一源秒的运动结果给出速度。局部关节的速度按实际父子链传递，不能拿视图上一帧作差或拿根速度代替手足速度。起跳等不可微边界不编造速度；地形步态调整骨盆且缺少该修正的速度时，不把双手当作刚体随根。此记录不新增跨实例数据入口。

观众行若共享端点，按已有的行走、坐姿、朝向与宽度区分；交换可区分的行不会重排其成员身份；外观与初始相位保留同端点的既有种子口径，添加同端点另一行不会重置先前演员。同一行末尾增员不改既有成员的初始相位与骨长，但可重新分配位置和步行距离。完全相同且没有作者标识的行不可区分成员，只保证可交换的重放。

## 场景装配

水面可声明 `"reflection":{"kind":"planar","id":"pool","scale":0.5}`。镜像阶段使用相同场景和本帧的最终相机，裁去水下几何与镜面，按表面法线扰动投影采样。scale 取大于 0、不超过 1 的值，默认 1。仅有反射消费者时才分配目标。可参考 [峡谷场景](../../components/shots/scene-gorge/assets/scene.json)。

自定义反射表面在挂载期通过 `opts.planarReflection({id,surface,normal,scale})` 登记。surface 是本场景的对象，平面经过其原点，normal 为局部空间法线。着色器以同一 pass 名读取 `pass.color` 和可选的 `pass.depth`（sampler2D）或 `pass.viewProjection`（mat4）。镜像阶段排除所有读取镜像的材质，不允许递归。主题可设置 `post.occlusion.strength`（0 至 1），在合成阶段用主相机深度近似局部接触遮蔽。与景深同时开启时复用主视角深度，镜像深度独立。景深光圈为零时不请求深度。泛光强度为零时跳过亮度提取、双向模糊与两张缓冲，保留场景和合成两次绘制。反射单独执行，不依赖泛光。

先确定地形网格和世界坐标，再放置水面、天空、雾、灯光、实体与相机。物理和渲染应共用高度数据，避免对象在画面上漂浮。`scale.unit` 用于解释尺度，不自动换算为米。相机由装配声明控制时，按镜头时间读取位姿，组件不应另写相机。

`ctx.boxEffects` 读取显式的体积、遮挡和线网盒。体积由密度切片构成，前方遮挡盒截短介质路径，后方遮挡不能改变前景。对照[线网遮挡测试](../../tests/contract/wire-occlusion.test.ts) 区分深度遮挡与颜色变化。

[返回文档目录](../README.md)

SceneDoc 已声明的线性或指数雾会影响直接看到的水面。平面反射由镜像相机绘制时已计算反射路径的雾，因此水面装配时不会再对反射图施加一次雾；没有雾声明时沿用原着色。
