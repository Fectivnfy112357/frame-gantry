# 材质与视觉效果：表面、通道与图层效果

| 项 | 内容 |
|---|---|
| 在本套文档中的位置 | 第 8 份，共 8 份；主线最后一份 |
| 依赖 | 01（时间、身份、结果、资源、失败口径）、06（湿润区域的覆盖范围）、07（曝光意图与最终机位） |
| 下游 | 无。02–07 在表面参数、通道与图层效果上按需引用本册 |
| 设计依据 | [领域设计](domain-solvers.md) · [开发总计划](engine-development.md) · [成像与设备](engine-development.md#h-成像曝光和设备执行) |
| 本册状态 | 已有遮罩登记与 CPU 覆盖读取。补实际材质响应、曝光内遮挡、时域历史、设备寿命和成片联验。 |

本册回答一个问题：把「表面是什么材质、哪里湿了、光在哪一步变成像素、图层怎么叠、历史帧还能不能用」这套计算从现有实现里取出来之后，它由哪几个模块组成、各自交什么、按什么顺序做、每一步怎么算做完。几何生成、接触求解、相机求解、颜色编码与成片调色不在本册，边界见第一节。

## 怎么读这一册

### 三种标记

- **〔设计〕**：语义由设计正本固定。引法为 `设计 §章节标题 · L起–L止`，行号对应当前这版 `domain-solvers.md`。
- **〔现状〕**：仓库当前实读，给文件路径与符号。它只说明「这个文件与这个函数存在」，能力成熟度仍按设计正本的「现状」判定（设计 L5：下文的「现状」与实测表描述已有行为，其余是目标与验收条件）。
- **〔待定〕**：设计未写，需要裁定。编号对应[第八节](#八待定与未覆盖)，每条写清影响哪一步、谁定。

### 接口形状的口径

设计固定的是语义、写入方与失败口径，不固定标识符。本册给出的 TypeScript 形状是**落地提议**：名字可与实现对齐后调整，以下四项不可改。引用自基座 `results` 冻结契约的形状（如 `SurfaceHit` 六字段）不属本册提议，按已裁项 A1 原样引用，字段名、枚举取值与类型都不在本册调整范围内。

1. 语义字段不能少：每张契约表的「最少数据」列就是清单。
2. 唯一写入方不能换人：表面响应由环境域写覆盖范围、材质域写颜色粗糙度法线、适配器绑资源（设计 §可复用的结果与唯一写入方 · L799）。
3. 失败与拒绝不能合并成同一个空值（设计 §声明、绑定与采样分别能证明什么 · L753–L761）。
4. 本册加一条域内口径（**提议**）：同一通道的资源创建与释放必须可计数。设计对通道的验收写的是「实际绘制次数」与「资源释放」（设计 §七、材质与视觉效果领域 · L387），「没有抛错」不构成证据。

### 开工前置

设计以 `393cb83` 为基线（设计 L5），现状复核以 `263e0f9` 为准（设计 §现有入口与计算去向 · L445），当前仓库 HEAD 是 `7aa9ac7`。本册所有〔现状〕条目都要在开工提交上重新确认；第一步不是写代码，而是把本册涉及的文件行补进 01 的 M0 台账（01 §七 M0 基线重枚举与消费者台账），不另建台账。

## 一、本册范围

### 属于本册

| 计算 | 设计出处 | 设计给的目标模块 | 现状锚点 |
|---|---|---|---|
| 材质意图转表面参数（基础色、纹理、法线或凹凸、粗糙度、清漆、污渍、磨损） | §七、材质与视觉效果领域 · L382–L387；§表面与成像的通用场景 · L393 | 拟设 `scene3d/src/materials/surface.ts` | 待拆：[scenery.ts](../../packages/engine/scene3d/src/materials/surface.ts) 的 `surface()` 与 `finishes` 表 |
| 地表混合（高度、坡度、覆盖遮罩转纹理权重与映射方向） | §表面与成像的通用场景 · L394 | 拟设 `scene3d/src/materials/terrain.ts` | 待拆：[scene-doc.ts](../../packages/engine/scene3d/src/scene-doc.ts) 建地形时的顶点色混合 |
| 局部变化（湿润、磨损、污渍、积雪） | §表面与成像的通用场景 · L395 | `scene3d/src/materials/masks.ts` | 已有实例级登记与采样，待验证最终材质响应 |
| 反射与透射的通道与资源 | §表面与成像的通用场景 · L396；§技术复用清单 · L512 | 现有 [planar-reflection.ts](../../packages/engine/compiler/src/adapters/planar-reflection.ts) | 现有·待拆：登记与释放内联，缺统一账本 |
| 发光与特效的通道与提取范围 | §表面与成像的通用场景 · L397 | 现有 [three-page.ts](../../packages/engine/compiler/src/adapters/three-page.ts) | 现有·待拆：泛光与合成趟在 1045 行文件内 |
| 页内图层效果 | §二维实例与跨后端图层效果 · L404–L407 | 拟设 `compiler/src/adapters/layer-effects.ts` | 拟设：页内无独立效果层，成片侧另有 [layers.ts](../../packages/engine/postprocess/src/layers.ts) |
| 颜色与风格的作用域 | §表面与成像的通用场景 · L399 | 拟设 `authoring/src/shading/style.ts` | 现有：[shading](../../packages/engine/authoring/src/shading) 的算子与七个造型成员 |
| 时域与镜头效果的历史有效性 | §表面与成像的通用场景 · L400 | 拟设 `compiler/src/adapters/temporal.ts` | 拟设：现状无历史帧 |
| 通道登记与资源账本 | §七、材质与视觉效果领域 · L386；§技术复用清单 · L512；§当前技术栈在何处参与计算 · L496 | 现有 [shader-bindings.ts](../../packages/engine/compiler/src/adapters/shader-bindings.ts)、[entity-data.ts](../../packages/engine/compiler/src/adapters/entity-data.ts) | 现有·待拆 |
| 解除题材绑定：材质行 | §解除题材绑定 · L1003 | 同 8A–8E | 待删：[direction.ts](../../packages/engine/scene3d/src/direction.ts) 的木板与金属覆写、[architecture.ts](../../packages/sdk/api/examples/scenery/components/shots/pool/src/venue-preset.ts) 的固定 roughness 与 emissive |

### 不属于本册

| 内容 | 归属 | 依据 |
|---|---|---|
| 地形高度、网格索引、面命中、支撑面选择 | 03 | §表面与成像的通用场景 · L394 要求「着色不改支撑高度」；§同一物理规律由谁计算 · L819 |
| 水域边界、波源、湿润区域的覆盖范围 | 06 | §可复用的结果与唯一写入方 · L799（环境域产生覆盖范围）；01 §八 文件级边界第 3 行 |
| 水体专用 GLSL、波相位、喷溅 | 06 | §现有代码怎样拆 · L164（专用着色按用途放 environment 或 materials）；01 已裁定通道登记归本册 |
| 曝光意图（曝光轨、明暗关系、逆光与色块） | 07 | §六、摄影机与光照领域 · L365 |
| 最终机位、投影、景深参数与切镜点 | 07 | §可复用的结果与唯一写入方 · L798；§最终视图的核对方法 · L807–L809 |
| 颜色编码（工作域、传递函数、色调映射算子） | 现有 [color/v1.ts](../../packages/engine/compiler/src/color/v1.ts)，本册只固定唯一写入位置 | §七、材质与视觉效果领域 · L387；§分清作品、预设、求解与编排 · L546 |
| 成片调色（LUT）、封装、视频编码 | 01 媒体生产 | §编排、生产与证据边界 · L915；§表面与成像的通用场景 · L398 指向 `postprocess/layers.ts` |
| 多边形、抖动、像素、纹理算子 | 02 | 01 §九 §技术复用清单的逐行分派 L511 |
| 角色外观（肤色、衣物、道具选择） | 04 | §代码去向与过拟合风险 · L522（外观交给主题及角色预设） |
| 题材专用的颜色与磨损数值 | 主题与组件预设 | §七、材质与视觉效果领域 · L384 |

### 判据：一段内容该写进哪一册

- 只有一个域读它，写进该域册；两个域必须写同一句话才能说清，写进 01 并由本册引用编号。这条判据沿用 01 第一节的范围判据，对应设计对中央协议的约束（§分清作品、预设、求解与编排 · L548）。
- 表面**属性**（颜色、粗糙度、法线、清漆、磨损）是本册；**覆盖范围**（哪里湿、哪里积雪、哪里浸水）是 06；**值**（具体色号、具体磨损强度）是主题与组件预设（§解除题材绑定 · L996–L1007）。三者混在一处，就是设计点名的「题材专用的颜色、磨损分布和固定水线」还留在引擎里（§七、材质与视觉效果领域 · L384）。
- 与本册相邻、最容易误收的四类：地形高度（03）、波面与水体着色（06）、曝光意图（07）、颜色编码与成片调色（现有 `color/v1.ts` 与生产链）。本册对它们只做一件事——指定自己那一侧的交接点。

## 二、模块分解

七块计算加一份账本。编号 8A–8G 只在本册内使用，不进入作者字段，也不进入生成物。

| 编号 | 模块 | 落点 | 现状 | 唯一写入 | 不做什么 |
|---|---|---|---|---|---|
| 8A | 表面参数 | 拟设 `packages/engine/scene3d/src/materials/surface.ts` | 现有·待拆：`scenery.ts` 的 `surface()`、`finishes`、程序纹理与 `wear` | 材质域 | 不选外观（选哪种材质由组件与预设） |
| 8B | 地表混合 | 拟设 `packages/engine/scene3d/src/materials/terrain.ts` | 现有·待拆：`scene-doc.ts` 的顶点色混合 | 材质域（读 03 的高度与坡度） | 不生成网格、不改高度 |
| 8C | 局部遮罩 | [materials/masks.ts](../../packages/engine/scene3d/src/materials/masks.ts) | 已有按实例登记及采样，待接完整表面响应 | 环境写覆盖，材质读 | 不产生覆盖范围 |
| 8D | 颜色与风格作用域 | 拟设 `packages/engine/authoring/src/shading/style.ts` | 现有：`shading` 七个造型成员与 `raster` 算子 | 材质域 | 不实现传递函数、色调映射与 LUT |
| 8E | 通道登记与资源账本 | 现有 `compiler/src/adapters/{shader-bindings,planar-reflection,entity-data}.ts` | 现有·待拆：三处各自惰性创建与最后释放 | 适配器（创建者） | 不执行领域计算、不启动绘制 |
| 8F | 页内图层效果 | 拟设 `compiler/src/adapters/layer-effects.ts` | 拟设：页内无独立效果层 | 来源声明，效果链消费 | 不截图冒充可读纹理 |
| 8G | 时域与镜头效果 | 拟设 `compiler/src/adapters/temporal.ts` | 拟设：现状无历史帧 | 切镜与分段标记方判定 | 不实现时域抗锯齿与运动模糊本体（实现范围与授权见待定 D8-10） |

### 8A 表面参数

**〔设计〕** 作者指定材质种类、老化、湿度、表面处理和局部遮罩；引擎产生颜色、纹理、物理材质参数、着色程序绑定和所需通道（设计 §七、材质与视觉效果领域 · L382）。以木材为例，按局部坐标与尺度生成木纹、基础色、法线或凹凸、粗糙度、清漆、污渍和磨损；局部水膜只改变遮罩内的响应；优先映射到 Three 物理材质，缺失的效果使用受控 GLSL；二维消费者按自己的颜色和像素规则出图（设计 §七、材质与视觉效果领域 · L385）。验收口径是固定光源换材料，核对高光与纹理尺度（设计 §表面与成像的通用场景 · L393）。

**〔现状〕** [scenery.ts](../../packages/engine/scene3d/src/materials/surface.ts) 的 `surface({ kind, color, scale, seed, wear })` 覆盖 5 种 `Finish`（wood、metal、glass、cloth、stone）：每个种类给一组 `[roughness, metalness, bumpScale]`，生成 128×128 的 RGBA `DataTexture` 同时挂成 bump、roughness、metalness 三张图，`wear` 只控制划痕概率，贴图在材质 `dispose` 时释放。[direction.ts](../../packages/engine/scene3d/src/direction.ts) 用 `k.surface` 起 `finish`，紧接着覆写 `metal.metalness`、`metal.emissive`、`wood.roughness`、`wood.clearcoat`、`wood.clearcoatRoughness` 与颜色乘子；[architecture.ts](../../packages/sdk/api/examples/scenery/components/shots/pool/src/venue-preset.ts) 另有固定 `roughness` 与按 token 缩放的 `emissive`。这些逐处覆写正是设计点名的题材特化（设计 §代码去向与过拟合风险 · L522；§七、材质与视觉效果领域 · L384）。

**职责边界**　本模块只回答「给定意图与主题 token，表面参数与纹理需求是什么」，并用注入的 Three 把参数组装成材质对象。组装留在同一文件，是为了让散落在 `direction` 与 `architecture` 的覆写有唯一去处；它不是第二个材质实现。它不回答「用哪种材质」——选木板、选金属、选肤色属于组件与角色预设（设计 §代码去向与过拟合风险 · L522）。

**失败边界**　未知材质种类、颜色 token 缺失、参数越界、纹理尺度非正、种子非整数，分别具名失败并带实例与字段路径（设计 §新能力怎样接到客户端 · L187；01 的 B-C9）。不得用 `undefined` 装扮「没登记」与「登记为 0」这两种情况：现状 [three.ts](../../packages/engine/compiler/src/adapters/three.ts) 的 `optionalNum` 已经把「主题没启用清漆」与「清漆为 0」分开，本模块沿用这条口径（设计 §七、材质与视觉效果领域 · L385）。

### 8B 地表混合

**〔设计〕** 由高度、坡度、覆盖遮罩求纹理权重与映射方向；换场景的验收是缩放地形和跨分块时无错位，且着色不改支撑高度（设计 §表面与成像的通用场景 · L394）。地形网格、索引、局部到世界变换与几何法线归空间域，调用方按自己的射线选支撑面（设计 §同一物理规律由谁计算 · L819）。集成验收里材质承担「混合岩土」这一段（设计 §七域集成与独立复验 · L1015）。

**〔现状〕** [scene-doc.ts](../../packages/engine/scene3d/src/scene-doc.ts) 建地形时按单元高度与四邻差分算一个 `slope`，再把 `low/mid/high` 三个 token 颜色按高度插值、按坡度向 `low` 偏移，写进 `geometry` 的 `color` 属性，材质是 `MeshStandardMaterial({ vertexColors: true, roughness: tokenNumber(...), metalness: tokenNumber(...) })`。没有覆盖遮罩，没有映射方向，也没有跨分块约定。

**职责边界**　输入是 03 交付的高度与坡度查询（或等价的注入回调），输出是每格或每顶点的带 id 权重和映射方向；不生成网格、不写高度、不改 `mesh`。改权重后 `heightAt` 必须逐位不变——这是设计「着色不改支撑高度」的可判定形式（设计 §表面与成像的通用场景 · L394）。

**失败边界**　高度未命中不得当作 0 高度；权重之和不为 1 必须由输入显式声明（`normalize: false`），不得静默归一；跨分块用稳定键对齐，错位时报分块标识与键。

### 8C 局部遮罩

**〔设计〕** 按局部坐标和环境遮罩修改表面属性；验收是移动对象与改变湿度后，遮罩归属正确、实例之间不串（设计 §表面与成像的通用场景 · L395）。遮罩只影响对应实例与表面（设计 §可复用的结果与唯一写入方 · L799）。局部水膜只改变遮罩内的响应（设计 §七、材质与视觉效果领域 · L385）。执行顺序被明确固定：先用静态遮罩验证表面参数，再接入环境产生的湿润区域（设计 §解除题材绑定 · L1003）。

**现状。** [登记表](../../packages/engine/scene3d/src/materials/masks.ts)与[静态覆盖](../../packages/engine/scene3d/src/environment/wet-coverage.ts)已能验证局部采样。标量 `wear` 不能表达空间覆盖。动态降雨演化和最终着色仍需真实消费者证据。

**职责边界**　登记实例级遮罩引用，按局部坐标查询 0..1 覆盖，把「遮罩内的属性改变量」交给 8A 合成；不产生覆盖范围。静态遮罩与 06 产出的环境遮罩使用同一形状，区别只在 `producer` 字段与有效时间窗（01 的 B-C1 秒口径）。

**失败边界**　遮罩引用缺失报实例与引用路径（设计 §新能力怎样接到客户端 · L187）；同一个 `(实例, 对象, 键)` 重复登记拒绝；跨实例写入拒绝——这条对应基座对「不同实例中的同名对象互不相干」的要求（01 的 B-C3）。

### 8D 颜色与风格作用域

**〔设计〕** 按目标色域、调色板和作用域执行颜色变换；验收是同一色卡跨输出核对，局部处理不改变字幕（设计 §表面与成像的通用场景 · L399）。颜色编码与捕获由适配器、runtime 与 postprocess 按各自边界处理（设计 §分清作品、预设、求解与编排 · L546）。最终验收要用已知色块核对解码结果，定位重复曝光或颜色转换（设计 §七、材质与视觉效果领域 · L387）。内置的像素化、半色调、扫描线、颜色分离等组件的采样与时钟要单独核对，复用现有算子，局部风格参数留在组件（设计 §内置组件与示例的改造范围 · L978）。

**〔现状〕** [shading](../../packages/engine/authoring/src/shading) 的七个造型成员（`cel.ramp`、`cel.shade`、`palette.ramp`、`palette.lock`、`material.grade`、`material.surface`、`light.rig`）都是 L0 纯函数，`material.grade` 用闭集档位决定哪些字段被消费，`material.surface` 用 `rngStream(seed, "material.surface")` 出确定性噪声（见 [material.ts](../../packages/engine/authoring/src/shading/material.ts)）。像素算子放在 [raster](../../packages/engine/raster/src)。数值权威与色调映射算子在 [color/v1.ts](../../packages/engine/compiler/src/color/v1.ts)（`COLOR_V1` 版本 `color/1.0.0`、线性 Rec.709、sRGB 传递、输出端预乘）。全片 LUT 在 [grade.ts](../../packages/engine/postprocess/src/grade.ts)，并要求显式承认它会改到显示参考层。

**职责边界**　本模块只声明「哪种作用域、哪个色域、哪个调色板、应用几次」，让「同一色块跨输出」成为可核对的断言；不实现传递函数、色调映射与 LUT。作用域是闭集、缺省即拒绝是**本册提议**：设计只要求按作用域执行颜色变换（设计 §表面与成像的通用场景 · L399），未规定缺省语义；提议拒绝的理由是默认全片会把字幕一起改掉，正是 L399 验收要防的事。

**失败边界**　作用域未知拒绝、缺省也拒绝（缺省拒绝属本册提议，见上）；同一作用域被两处应用在编译期拒绝；色域或调色板未知具名失败；要求「平面模糊冒充真实景深」的声明拒绝（设计 §二维实例与跨后端图层效果 · L406）。现状 [layer-grading.test.ts](../../tests/contract/layer-grading.test.ts) 已有一条同向用例：场景作用域 LUT 在没有 three 实例的工程里编译期就拒，不静默忽略。

### 8E 通道登记与资源账本

**〔设计〕** 按实际消费者分配深度、反射、折射和后处理目标，明确读写顺序、颜色编码和释放方（设计 §七、材质与视觉效果领域 · L386）。复用反射通道、实体纹理与 GLSL；CPU 算事件，GPU 做密集变形与着色；保留平面裁剪、排除自身、同帧最终相机、无消费者不分配、资源释放（设计 §技术复用清单 · L512）。设计点名的通道是六类：时钟、相机、主题、资产、实体和反射（设计 §当前技术栈在何处参与计算 · L496）；代码里落成七组 uniform 来源，见下条现状。绘制只有宿主发起，销毁时同一共享资源由最后一个使用者释放（设计 §新能力怎样接到客户端 · L190–L191）。

**〔现状〕** [shader-bindings.ts](../../packages/engine/compiler/src/adapters/shader-bindings.ts) 的 `ShaderUniformSource` 已是七类来源：`theme.token`、`clock.localFrame|localSeconds|filmSeconds`、`camera.position|view|projection`、`pass.viewProjection`、`pass.color|depth`、`entity.data`、`asset.texture`；`bindShader` 逐项校验 uniform 名（必须 `u` 开头）、类型与多带的字段，失败抛 `E_SHADER_BINDING` 并带实例与 uniform 名；`clock.*` 先登记闭包，`update(local, absolute, fps)` 时才求值，缺 fps 时失败。[planar-reflection.ts](../../packages/engine/compiler/src/adapters/planar-reflection.ts) 用 `consumers` 集合做「最后一个读者释放」，`release(reader)` 清空后才 `dispose`，并对平面法线、对象、相机距离、投影分母与 framebuffer 完整性分别给 `E_REFLECTION_PLANE|ID|SURFACE|CAMERA|PROJECTION|FRAMEBUFFER`；[entity-data.ts](../../packages/engine/compiler/src/adapters/entity-data.ts) 用 `readers` 做同样的事，纹理在 `acquire` 时才创建，超 `MAX_TEXTURE_SIZE` 失败，实体必须在本实例场景内。[three-page.ts](../../packages/engine/compiler/src/adapters/three-page.ts) 在 `render(frame)` 里先 `mirrors.render()`，再主画面；泛光用半分辨率两级缓冲，合成趟才做色调映射与 sRGB 编码。折射没有任何来源；泛光与景深的中间目标仍在 `three-page` 内部分配，不走账本。

**职责边界**　把三处「惰性创建 + 最后释放」收成一份可审计账本：谁请求、读序、尺寸与像素密度、色彩空间、资源所有者。它不执行领域计算、不启动绘制、不建第二个 renderer（设计 §当前技术栈在何处参与计算 · L495）。

**失败边界**　缺通道报实例与 uniform 名（现状已有）；读者在释放后继续读拒绝；读者要求「主画面之后才能读的通道」而声明顺序在前，拒绝并报双方；同一 pass 两个读者共享一份目标，不允许各建一份。

### 8F 页内图层效果

**〔设计〕** 拟由 `compiler/src/adapters/layer-effects.ts` 接收可绘制矢量、光栅图、Pixi 纹理或 Three 渲染目标的受控输出，并标明尺寸、局部到输出变换、像素密度、色彩空间、透明度约定、有效边界和资源所有者；纯 DOM 节点没有可读纹理时只允许其原生支持的效果；依赖深度、速度或离屏采样的组合须在准备时核对实际来源，缺失则指出受影响图层，禁止静默截图或复制半透明轮廓冒充等价效果（设计 §二维实例与跨后端图层效果 · L405）。局部细节与镜头效果分开（设计 §二维实例与跨后端图层效果 · L406）。效果按声明顺序执行，区分先裁剪后模糊与先模糊后裁剪，按滤镜足迹扩大离屏边界，只在消费者需要时创建中间目标，尺寸变化后释放旧资源（设计 §二维实例与跨后端图层效果 · L407）。造型复用与合批顺序另归矢量适配器（设计 §二维实例与跨后端图层效果 · L404）。

**〔现状〕** 四种可绘制来源各自输出：矢量侧 [vector-surface.ts](../../packages/engine/compiler/src/adapters/vector-surface.ts) 与 [vector-layer.ts](../../packages/engine/compiler/src/adapters/vector-layer.ts)，栅格侧 [raster-page.ts](../../packages/engine/compiler/src/adapters/raster-page.ts)，Pixi 侧 [pixi-page.ts](../../packages/engine/compiler/src/adapters/pixi-page.ts)，Three 侧由 `three-page` 交出渲染目标。没有统一的「可读输出」描述，也没有页内效果链。成片侧另有 [layers.ts](../../packages/engine/postprocess/src/layers.ts)：按绑定 z 序 overlay，LUT 只改 RGB、alpha 原样叠回，并明确「不声称与整片直渲逐像素等价」。

**职责边界**　定义可读输出七项字段与效果链，按声明顺序执行、按足迹扩边、按需创建与释放中间目标。它不做成片合成，也不接管捕获（设计 §编排、生产与证据边界 · L915）。**与转场的交接**：设计把「转场」列在图层与合成一行（设计 §表面与成像的通用场景 · L398），但转场的时间映射、切点与成片合成顺序归生产链（设计 §转场与媒体生产 · L921；§转场的时间与视觉语义 · L925）；8F 只交有效边界、透明度约定与层序，不实现转场。

**失败边界**　来源是无纹理的 DOM 却要求需要纹理的效果，拒绝并报图层；缺深度或速度来源却要求依赖它们的组合，拒绝并报受影响图层（禁止截图替代）；效果顺序未声明，拒绝而不猜；足迹扩张超过上限，见待定 D8-8。

### 8G 时域与镜头效果

**〔设计〕** 消费焦点、深度、运动轨迹和切镜标记，求采样与历史有效性；验收是切镜和分段首帧无上一镜残影，冷定位可重建（设计 §表面与成像的通用场景 · L400）。需要历史帧的抗锯齿或运动模糊必须定义切镜清空与分段预热策略（设计 §七、材质与视觉效果领域 · L386）。评估这类效果前，先解决冷定位所需历史状态、镜头切换、透明边缘和分段首帧；不能为了连续播放改善而损坏任意帧重放（设计 §能力扩展的进入条件 · L1032）。缓存键必须覆盖种子、输入、单位、步长、资产与求解版本（设计 §所有领域共用的最小约定 · L878）。

**〔现状〕** 仓库没有历史帧：`three-page` 每次 `render(frame)` 独立绘制，直渲或走合成趟，合成趟不保留上一帧。切镜点由摄影域与分段决定（07 与 runtime 的范围）。

**职责边界**　给「历史能不能用」一个可判定的结论（可用、需预热、不可用），由采样方决定是否跳过该效果。它负责采样与历史有效性判定，不负责效果本体：设计把 `temporal.ts` 定为本域的拟设模块（设计 §表面与成像的通用场景 · L400），但把时域抗锯齿与运动模糊列进需先解决冷定位、切镜、透明边缘与分段首帧的候选技术（设计 §能力扩展的进入条件 · L1032）。效果本体的实现范围与授权见待定 D8-10，本册只交判定与预热策略。

**失败边界**　声明需要历史但历史不可用，拒绝并要求预热区间，不静默退化为「无该效果」（退化会让报告失真：看起来生效，实际没跑）；冷定位请求必须能重建，不得复用陈旧帧（设计 §所有领域共用的最小约定 · L878）。

## 三、核心契约

七条契约覆盖本册全部计算。它们只约束本域内的写入方与交接点；跨域语义一律引用 01 的 B-C 编号，不在这里重定义。

### 契约登记表

| 编号 | 契约 | 语义出处 | 唯一写入方 | 验收观测 |
|---|---|---|---|---|
| C8-1 | 材质意图转表面参数 | §七、材质与视觉效果领域 · L382–L387；§表面与成像的通用场景 · L393 | 材质域 | 材质字段取值、贴图创建与释放计数 |
| C8-2 | 遮罩归属 | §可复用的结果与唯一写入方 · L799；§表面与成像的通用场景 · L395；§解除题材绑定 · L1003 | 环境域写覆盖，材质域读 | 两实例干湿对照、遮罩外逐位不变 |
| C8-3 | 通道登记与资源 | §七、材质与视觉效果领域 · L386；§技术复用清单 · L512；§新能力怎样接到客户端 · L191 | 适配器（创建者） | 创建次数、绘制趟次、最后释放 |
| C8-4 | 曝光与颜色唯一写入位置 | §六、摄影机与光照领域 · L365；§七、材质与视觉效果领域 · L387；§解除题材绑定 · L1003 | 合成趟一处 | 色块偏差、同一作用域应用次数 |
| C8-5 | 图层可读输出 | §二维实例与跨后端图层效果 · L405–L407 | 来源适配器声明，效果链消费 | 七项字段齐全、效果顺序可复现 |
| C8-6 | 时域历史有效性 | §表面与成像的通用场景 · L400；§七、材质与视觉效果领域 · L386；§所有领域共用的最小约定 · L878 | 切镜与分段标记方判定 | 首帧残影、冷定位一致 |
| C8-7 | 地表混合 | §表面与成像的通用场景 · L394；§同一物理规律由谁计算 · L819 | 空间域给高度坡度，材质域给权重 | 缩放与跨块无错位、高度不变 |

### C8-1 材质意图转表面参数

**语义**

- 输入是意图（种类、尺度、老化、湿度、表面处理、遮罩引用），输出是表面参数与纹理需求；所有权不在这里转移，句柄按 C8-3 由适配器绑（设计 §七、材质与视觉效果领域 · L382、L385）。
- 七项效果必须各自可表达：木纹、基础色、法线或凹凸、粗糙度、清漆、污渍、磨损（设计 §七、材质与视觉效果领域 · L385）。
- 优先映射到 Three 物理材质；该材质缺这一项时才用受控 GLSL，且只在有消费者时启用（设计 §七、材质与视觉效果领域 · L385；§解除题材绑定 · L1003 的「无消费者的通道不执行」）。
- 二维消费者按自己的颜色与像素规则出图。本契约只保证参数可被二维重新解释，不保证与三维逐像素一致（设计 §七、材质与视觉效果领域 · L385）。

**落地提议**

```ts
export interface MaterialIntent {
  id: string            // 实例内唯一；随机子流与遮罩归属都用它（01 的 B-C2、B-C3）
  kind: string          // 预设名，未知即失败；闭集由主题与组件维护，不由本模块枚举
  base: string          // 颜色 token；字面色值拒绝
  textureScale: number  // 世界单位到纹理周期的比例，必须 > 0
  wear?: number         // 0..1
  coat?: number         // 0..1；缺省表示主题未启用，不是 0
  normalStrength?: number
  wet?: MaskRef | null  // 见 C8-2；null 表示干
  seed: number
}

export interface SurfaceResolution {
  params: { base: unknown; roughness: number; metalness: number; clearcoat?: number; normalScale?: number }
  maps: Array<{ slot: "bump" | "roughness" | "metalness" | "base"; from: "procedural" | "asset"; key: string; repeat: number }>
  glslNeeds: string[]   // 物理材质缺该项时需要的受控能力名；空数组表示全部走物理材质
  owned: string[]       // 本次需要由创建者释放的资源键
}

export interface SurfaceDeps {
  T: unknown
  token(name: string): string | number | null
  color(hex: string): unknown
  rngFor(intentId: string, purpose: string): { at(i: number): number }
  preset(kind: string): SurfacePreset | null
}

export function resolveSurface(intent: MaterialIntent, deps: SurfaceDeps): SurfaceResolution
```

**失败边界**

| 情形 | 必须报告 | 禁止 | 依据 |
|---|---|---|---|
| 未知 `kind` | 实例、kind、已登记预设名 | 回落到某个默认预设 | §新能力怎样接到客户端 · L187 |
| `base` 缺失或写成字面色值 | 实例、字段路径、token 名 | 用中性灰兜底 | 现状 [validate.ts](../../packages/engine/scene3d/src/validate.ts) 的 `token()` 已拒绝字面色值 |
| 参数越界（`wear`、`coat`、`normalStrength`） | 字段路径与合法区间 | 夹断后继续 | 现状 `material.grade` 的 `E_AUTHORING_MATERIAL_RANGE` |
| `coat` 未登记 | 无（合法缺席） | 把「主题未启用」写成 0 | 现状 [three.ts](../../packages/engine/compiler/src/adapters/three.ts) 的 `optionalNum` 口径 |
| `glslNeeds` 非空但无消费者 | 拒绝启用该分支 | 默认开启以「以后可能用到」 | §解除题材绑定 · L1003 |

**反例**　同一几何、同 seed，只把 `kind` 从木材换石头：`roughness`、贴图周期与法线强度应各自变化，贴图字节必须不同。再只改主题的 `material.roughness`：贴图字节不变、材质参数变。两条断言方向相反，能区分「换了预设」与「只是换了色号」。

### C8-2 遮罩归属

**语义**

- 覆盖范围由环境域写，表面属性由材质域写，遮罩只影响对应实例与表面（设计 §可复用的结果与唯一写入方 · L799）。
- 局部水膜只改遮罩内的响应；遮罩外逐位不变（设计 §七、材质与视觉效果领域 · L385）。
- 执行顺序固定：先静态遮罩验证表面参数，再接入环境产生的湿润区域（设计 §解除题材绑定 · L1003）。
- 时间用秒，窗口的闭合由消费方声明；帧号从时钟派生（设计 §所有领域共用的最小约定 · L875、L877；01 的 B-C1）。
- 坐标系与单位由遮罩声明：局部原点、轴、输入单位与变换所有者（设计 §所有领域共用的最小约定 · L876）。跨空间查询先按 `transformOwner` 给的变换换算，不在查询里临时猜坐标系。

**落地提议**

```ts
export interface MaskRef {
  scope: "instance"
  owner: string        // 规范实例路径 + 对象 ID（01 的 B-C3）
  key: string
  producer: "static" | "environment" | "contact"
  space: "local" | "uv" | "world"
  frame: { origin: [number, number, number]; axis: "y-up"; units: "m"; transformOwner: "instance" | "surface" | "adapter" }
  validWindow?: { fromSeconds: number; toSeconds: number }
}

export interface MaskedChange {
  target: "roughness" | "metalness" | "normal" | "base" | "coat"
  amount: number
  edge: "hard" | "soft"
}

export function registerMask(
  ref: MaskRef,
  coverage: (p: readonly [number, number, number], seconds: number) => number
): void

// null 表示该时刻不在窗口内：这是合法缺席，不是失败（01 的 B-C7 失败矩阵）。
export function maskAt(
  owner: string,
  key: string,
  p: readonly [number, number, number],
  seconds: number
): number | null
```

**失败边界**

| 情形 | 必须报告 | 禁止 | 依据 |
|---|---|---|---|
| 引用缺失 | 实例、引用路径、key | 当作全覆盖或全不过 | §新能力怎样接到客户端 · L187 |
| 重复登记 | 双方 owner 与 key | 后者覆盖前者 | 01 的 B-C3 |
| 跨实例写入 | 写入方与目标实例 | 静默接受 | 01 的 B-C3；§镜头内共享空间与跨实例引用 · L718 |
| 无对应覆盖生产者却声明 `environment` | 实例、key、期望生产者 | 用假覆盖冒充 | §解除题材绑定 · L1003 |
| 未声明坐标系或单位，或 `transformOwner` 与 owner 不一致 | 实例、key、缺失项 | 用默认世界坐标 | §所有领域共用的最小约定 · L876 |

**反例**　两个实例各有一个 `deck` 对象，同一时刻一湿一干：属性只能在一侧变；把湿侧的 key 抄给干侧，必须报引用缺失，而不是悄悄套用同一份覆盖。

### C8-3 通道登记与资源

**语义**

- 通道按消费者分配，无消费者不建目标（设计 §技术复用清单 · L512）。
- 读序由声明给出：辅助通道（镜像）先于主画面；声明为「主画面之后才可读」的通道不能在之前被读（设计 §七、材质与视觉效果领域 · L386；§新能力怎样接到客户端 · L190）。
- 尺寸、像素密度与颜色编码由请求声明，不由通道自己猜（设计 §七、材质与视觉效果领域 · L386；§二维实例与跨后端图层效果 · L405）。
- 折射与后处理目标也是通道，不是「顺手建的中间贴图」：设计要求按实际消费者分配深度、反射、折射和后处理目标（设计 §七、材质与视觉效果领域 · L386）。现状没有折射来源，泛光与景深目标在 `three-page` 内部分配，接入账本后按同一口径创建与释放。
- 同一共享资源由最后一个使用者释放；同一 pass 的多个读者共享一份（设计 §新能力怎样接到客户端 · L191；现状 `consumers` 与 `readers` 已是这个形状）。

**落地提议**

```ts
export type ChannelKind =
  | "pass.color"
  | "pass.depth"
  | "pass.viewProjection"
  | "pass.refraction"   // 折射：设计要求与反射、深度同列（L386）；现状无来源
  | "post.target"       // 后处理目标：泛光、景深等中间目标（L386）
  | "entity.data"
  | "asset.texture"

export interface ChannelRequest {
  channel: ChannelKind
  id: string        // pass id、实体组 id 或资产 key
  reader: string    // 实例路径 + 材质 id + uniform 名
  size?: { width: number; height: number; pixelRatio: number }
  colorSpace?: "linear-bt709" | "srgb"
  order: "before-main" | "after-main"
  lifetime: "frame" | "instance"
}

export interface ChannelLedger {
  request(r: ChannelRequest): unknown
  release(reader: string): void
  report(): Array<{ id: string; channel: ChannelKind; created: boolean; readers: string[]; order: string }>
}
```

**失败边界**

| 情形 | 必须报告 | 禁止 | 依据 |
|---|---|---|---|
| 缺通道 | 现有 `E_SHADER_BINDING`，带实例与 uniform 名 | 返回 `null` 让着色静默变黑 | 现状 [shader-bindings.ts](../../packages/engine/compiler/src/adapters/shader-bindings.ts) |
| 释放后继续读 | reader、通道、释放时刻 | 返回上一份纹理 | 01 的 B-C8 |
| 读序冲突 | 双方 reader 与各自的 `order` | 按登记顺序凑合 | §七、材质与视觉效果领域 · L386 |
| 同一 id 两种尺寸 | 两个请求的尺寸与 reader | 取先到的 | 同上 |
| 要求折射但无来源 | 消费者、通道、缺失来源 | 退化成正射冒充折射 | §七、材质与视觉效果领域 · L386 |
| 后处理目标被两个读者以不同尺寸请求 | 两个请求的尺寸与 reader | 取先到的 | 同上 |
| 目标创建失败 | 现有 `E_REFLECTION_FRAMEBUFFER` 等 | 退回直渲且不报 | 现状 [planar-reflection.ts](../../packages/engine/compiler/src/adapters/planar-reflection.ts) |

**反例**　关闭反射时，镜像绘制趟次与 target 创建次数都必须是 0（不是「已释放」）；两个实例先后卸载，先卸载者的 `release` 不能让后者丢目标。这两条分别对应设计 §七、材质与视觉效果领域 · L387 与 §新能力怎样接到客户端 · L191 的验收写法。通道还要用标靶验：镜外标靶在镜像里可见且位置对应（平面裁剪与排除自身仍成立），真实折射生产者交付时另验水下标靶只在折射通道里可读（设计 §表面与成像的通用场景 · L396）；把两者合并成一句「画面有反射」不算证据。

### C8-4 曝光与颜色唯一写入位置

**语义**

- 摄影域决定曝光意图；材质与合成链指定唯一应用位置（设计 §六、摄影机与光照领域 · L365）。
- 同一色块只能被应用一次曝光与一次编码；重复应用会表现为解码结果偏移（设计 §七、材质与视觉效果领域 · L387）。
- 颜色编码归适配器、runtime 与 postprocess；本契约只固定「在哪一步、由谁」（设计 §分清作品、预设、求解与编排 · L546）。
- 作用域是闭集，局部处理不得改变字幕（设计 §表面与成像的通用场景 · L399）。

**落地提议**

```ts
export interface ExposureWritePoint {
  id: string                          // 全局唯一，例如 "scene-composite"
  scope: "scene" | "figure" | "layer"
  stage: "composite-pass" | "material-pass"
  colorSpaceAfter: "srgb"
  applied: boolean                    // 由实现置位；测试读它，不从像素反推
}

export interface StyleScope {
  scope: "scene" | "figure" | "layer" | "label" | "subtitle"
  gamut: "srgb" | "linear-bt709"
  palette?: string
  limit?: number
  amount: number
}
```

注册表保证同一 `scope` 只有一个 `ExposureWritePoint` 的 `applied` 为真。`applied` 是给测试读的观测点：设计要求「定位重复曝光或颜色转换」，从像素反推做不到定位（设计 §七、材质与视觉效果领域 · L387）。

**失败边界**

| 情形 | 必须报告 | 禁止 | 依据 |
|---|---|---|---|
| 同一 scope 两处 `applied` | 两处 id 与 scope | 后写入者获胜 | §七、材质与视觉效果领域 · L387 |
| scope 缺省 | 调用点 | 默认 scene（会改字幕） | §表面与成像的通用场景 · L399 |
| 合成趟缺失却声明 `applied` | 实例、阶段 | 记为通过 | 同上 |
| 8 位中间目标承载线性高光 | 目标类型与阶段 | 夹断后照常输出 | 现状 [three-page.ts](../../packages/engine/compiler/src/adapters/three-page.ts) 的 `HalfFloatType` 字段注释与 `rt()` 处的注释：8 位 target 会在合成趟之前把 >1 的线性值夹断 |
| 调色板未知或限色数越界 | 名字与合法区间 | 静默退化为原色 | 现状 `palette.lock` 的具名错误 |

**反例**　已知色块经场景后应在阈值内；把同一 LUT 在场景作用域与全片作用域各套一次，偏差必须能被检出，而不是被平均掉。阈值见待定 D8-4。

### C8-5 图层可读输出

**语义**

- 七项字段必须齐全：尺寸、局部到输出变换、像素密度、色彩空间、透明度约定、有效边界、资源所有者（设计 §二维实例与跨后端图层效果 · L405）。
- 纯 DOM 节点没有可读纹理时，只允许其原生支持的效果（同上）。
- 缺来源时指出受影响图层，禁止静默截图或复制半透明轮廓（同上）。
- 效果按声明顺序执行，按滤镜足迹扩边，按需创建中间目标，尺寸变化后释放旧资源（设计 §二维实例与跨后端图层效果 · L407）。

**落地提议**

```ts
export interface ReadableOutput {
  id: string
  kind: "vector" | "raster" | "pixi" | "three-target"
  size: { width: number; height: number; pixelRatio: number }
  localToOutput: readonly number[]      // 4x4 列主序；与来源的一致性是验收项
  colorSpace: "linear-bt709" | "srgb"
  alpha: "straight" | "premultiplied"
  bounds: { x: number; y: number; width: number; height: number }
  owner: string
  depth?: "none" | "sampler2d"
  velocity?: "none" | "sampler2d"
}

export interface LayerEffect {
  kind: "crop" | "blur" | "glow" | "shadow" | "trail"
  order: number
  footprintPx: number
  source: "mask" | "emissive" | "trajectory"
}

export function planLayerEffects(input: ReadableOutput, effects: readonly LayerEffect[]): LayerEffectPlan
```

**失败边界**

| 情形 | 必须报告 | 禁止 | 依据 |
|---|---|---|---|
| 无纹理却要求需要纹理的效果 | 图层 id 与效果名 | 静默截图 | §二维实例与跨后端图层效果 · L405 |
| 缺 `depth` 或 `velocity` 却要依赖它们的组合 | 图层、缺失来源 | 用假深度或假速度 | 同上 |
| 顺序重复或缺失 | 冲突的两条效果 | 按数组下标凑 | §二维实例与跨后端图层效果 · L407 |
| 足迹超上限 | 图层、footprint 与上限（待定 D8-8） | 静默截断 | 同上 |
| 尺寸变化未释放旧目标 | 图层、旧尺寸 | 泄漏 | 同上 |

**反例**　同一图层先裁剪后模糊与先模糊后裁剪，边缘亮度分布必须不同且各自可复现。只断言「两次结果不一样」不算证据，要给各自期望：裁剪后模糊不得出现外扩光晕。

### C8-6 时域历史有效性

**语义**

- 消费焦点、深度、运动轨迹与切镜标记（设计 §表面与成像的通用场景 · L400）。
- 切镜清空与分段预热必须显式定义（设计 §七、材质与视觉效果领域 · L386）。
- 冷定位必须可重建，不能为连续播放牺牲任意帧重放（设计 §能力扩展的进入条件 · L1032）。
- 缓存键覆盖种子、输入、单位、步长、资产与求解版本（设计 §所有领域共用的最小约定 · L878）。

**落地提议**

```ts
export interface TemporalQuery {
  shotId: string
  instancePath: string
  viewId: string
  sourceSeconds: number
  timelineDigest: string
  samplingDigest: string // 采样模式、资产、效果配置和实现版本
  frame: number
  segmentStartFrame: number
  resetSeconds: readonly number[] // 时间表给出的本源视图重置点
  needs: ReadonlyArray<{ effect: "taa" | "motion-blur" | "dof"; requiresHistory: boolean }>
  availableHistory: { streamKey: string; sampleSeconds: readonly number[] } | null
}

export interface TemporalVerdict {
  usable: boolean
  warmup: { fromFrame: number; toFrame: number } | null
  reason: "ok" | "cold-start" | "cut" | "segment-first" | "no-history"
}

export function temporalVerdict(q: TemporalQuery): TemporalVerdict
```

**失败边界**

| 情形 | 必须报告 | 禁止 | 依据 |
|---|---|---|---|
| 有效果明确依赖历史但缺样本 | 在同源视图内预热或拒绝 | 跳过必需效果或阻止无历史的单帧景深 | §七、材质与视觉效果领域 · L386 |
| 冷定位请求落在切镜之前 | 重建区间 | 读上一镜历史 | §能力扩展的进入条件 · L1032 |
| 分段首帧沿用上段历史 | 段号与帧 | 静默接受 | 同上 |
| 历史键缺资产或版本 | 缺失项 | 复用陈旧状态 | §所有领域共用的最小约定 · L878 |

**反例**　同一帧先用连续播放取一次，再从冷启动直接定位取一次，两次必须逐位一致；切镜首帧必须等于「无历史」的结果，而不是上一镜的残影。

历史流键由记录版本、播放片段、实例、镜头、视图提交版本、时间表和采样摘要组成，流内按源秒和子样本定位，不能把同帧最后一个样本当作前一帧。斜擦两侧分别预热，不共享深度或运动数据。对照普通帧、双视图、子帧倒序、切镜与段中冷启动。仅需要当前帧深度的景深不申请历史。

### C8-7 地表混合

**语义**

- 高度、坡度、覆盖遮罩求纹理权重与映射方向（设计 §表面与成像的通用场景 · L394）。
- 高度与坡度由空间域提供，调用方按自己的射线选支撑面（设计 §同一物理规律由谁计算 · L819）。
- 着色不改支撑高度，也不改网格（设计 §表面与成像的通用场景 · L394）。
- 输入声明局部原点、轴、单位与变换所有者，权重在声明空间里算，输出带同一 `surfaceId`（设计 §所有领域共用的最小约定 · L876）。

**落地提议**

```ts
export interface TerrainShadingInput {
  surfaceId: string
  frame: { origin: [number, number, number]; axis: "y-up"; units: "m"; transformOwner: "surface" }
  mapping: "planar" | "triplanar"
  textureScale: number
  bands: ReadonlyArray<{ id: string; role: string; fromHeight: number; toHeight: number; maxSlope?: number }>
  coverage?: readonly MaskRef[]
  normalize: boolean
  chunkKeys?: readonly string[]
}

export interface TerrainShading {
  surfaceId: string
  weights: Array<{ cell: string; band: string; weight: number }>
  mapping: "planar" | "triplanar"
  alignedChunks: readonly string[]
}

export function terrainShading(
  input: TerrainShadingInput,
  deps: { hitAt(cell: string): SurfaceHit | null } // 预绑定同实例、表面、源秒与对应网格采样点
): TerrainShading
```

**失败边界**

| 情形 | 必须报告 | 禁止 | 依据 |
|---|---|---|---|
| 高度未命中 | 位置与 `surfaceId` | 当作 0 高度 | §同一物理规律由谁计算 · L819 |
| 权重和不为 1 且 `normalize` 为假 | 单元、实际和 | 悄悄归一 | 01 的 B-C4（不得用空值或默认值掩盖） |
| 跨块键不一致 | 两个键 | 按顺序对齐 | §表面与成像的通用场景 · L394 |
| 遮罩引用缺失 | 同 C8-2 | 当全覆盖 | §可复用的结果与唯一写入方 · L799 |
| 未声明坐标系或单位 | 实例、字段路径 | 默认世界坐标 | §所有领域共用的最小约定 · L876 |

**反例**　同 XZ 桥上与桥下绑定不同表面，比较高度和坡度，交换命中必须拒绝。缩放后按声明空间重算高度与坡度，仅当实际输入不变时要求权重不变。改权重前后同一射线的支撑命中逐位不变。

## 四、文件落点与替换

### 替换表

路径默认相对仓库根。每行先在原入口建立行为对照，再移动计算与调用点；保留的入口要有实际职责，只剩转发的直接删除（设计 §现有代码怎样拆 · L156）。

| 现有实现 | 目标模块与职责 | 调用方与删除边界 | 设计依据 |
|---|---|---|---|
| [scenery.ts](../../packages/engine/scene3d/src/materials/surface.ts) 的 `surface()`、`finishes`、`random`、128×128 程序纹理 | `materials/surface.ts`：意图转参数、纹理需求、材质组装 | 调用方是 [direction.ts](../../packages/engine/scene3d/src/direction.ts) 的 `finish` 与 [architecture.ts](../../packages/sdk/api/examples/scenery/components/shots/pool/src/venue-preset.ts) 的 `kit.surface`。`surface` 迁出后 `scenery` 只留 `sweep`、`staticGroup` 等造型能力；`E_SURFACE_INPUT` 换成具名域码 | §七、材质与视觉效果领域 · L384；§表面与成像的通用场景 · L393 |
| [architecture.ts](../../packages/sdk/api/examples/scenery/components/shots/pool/src/venue-preset.ts) 的固定 `roughness` 与按 token 缩放的 `emissive` | 参数改由 8A 的预设给出；架构只交形态与连接点 | 删除材质常数；「固定配色」按拆分表迁到实际镜头组件配置 | §现有代码怎样拆 · L162；§代码去向与过拟合风险 · L523 |
| [direction.ts](../../packages/engine/scene3d/src/direction.ts) 的木板与金属覆写、贴图尺寸与阴影尺度 | 材质走预设；阴影配置归 07 与适配器 | 删除 `metal.metalness`、`metal.emissive`、`wood.roughness`、`wood.clearcoat*`、颜色乘子；`Shot` 不再认识材质字段 | §代码去向与过拟合风险 · L522、L531 |
| [scene-doc.ts](../../packages/engine/scene3d/src/scene-doc.ts) 建地形时的顶点色混合 | `materials/terrain.ts`：权重与映射方向；材质对象由适配器按参数建 | 保留 `heightFieldOf`、`buildScene` 入口；只构造一份地表数据 | §现有代码怎样拆 · L161；§表面与成像的通用场景 · L394 |
| [scene-doc.ts](../../packages/engine/scene3d/src/scene-doc.ts) 的 `buildWater` 材质装配 | 水面 GLSL、波相位、`uImpacts` 归 06；通道绑定与资源归本册 8E | 拆成两半搬：着色与参数去 `environment/`，通道登记留适配器。两边都不接管对方的半边 | §现有代码怎样拆 · L164；01 §八 文件级边界第 3 行 |
| [staging.ts](../../packages/engine/scene3d/src/staging.ts) 的 `polishedFloor`（102 行起）与 `spray` | `polishedFloor` 归本册 8E：它用 `graphics.planarReflection` 加 `pass.color`／`pass.viewProjection` 消费镜像，属表面响应（设计 §代码去向与过拟合风险 · L525）。`spray` 归 06 | 06 先迁出 `spray` 并保留 `polishedFloor` 原样；本册再迁 `polishedFloor`，删除内联 shader、uniform 与 `E_FLOOR_REFLECTION`。设计要求「保留显式地板反射」（设计 §时空与随机性问题的改法 · L991） | §代码去向与过拟合风险 · L525；§时空与随机性问题的改法 · L991 |
| [shader-bindings.ts](../../packages/engine/compiler/src/adapters/shader-bindings.ts) 的七类来源 | 扩成 C8-3 账本；来源语义不变 | 保留 `E_SHADER_BINDING`、uniform 名规则、`clock.*` 的延迟求值 | §七、材质与视觉效果领域 · L386；§当前技术栈在何处参与计算 · L496 |
| [planar-reflection.ts](../../packages/engine/compiler/src/adapters/planar-reflection.ts) 的 `register`/`render`/`release` | 增加可读的 `report()` 与创建计数；平面裁剪、排除自身、最后释放保持 | 不改变「读者集合为空才 dispose」的语义 | §技术复用清单 · L512；§新能力怎样接到客户端 · L191 |
| [entity-data.ts](../../packages/engine/compiler/src/adapters/entity-data.ts) 的 `acquire`/`release`/`update` | 同样加计数；保持「只为有消费者的组建纹理」 | 不改变实体必须在本实例场景内的判据 | §技术复用清单 · L512 |
| [three-page.ts](../../packages/engine/compiler/src/adapters/three-page.ts) 的合成趟与泛光 | 固定曝光与编码的唯一写入位置；镜像与泛光的创建走账本 | 不重写合成趟本体：它是适配器既有实现，设计未要求拆 | §七、材质与视觉效果领域 · L387；§分清作品、预设、求解与编排 · L546 |
| [model-doc.ts](../../packages/engine/scene3d/src/model-doc.ts) 的 `materials` 字段 | 留在造型域（03）：它已做 token 化与字面色值拒绝 | 本册不接管它的校验，只在其需要时提供参数映射 | §公开意图与领域绑定 · L599 |
| [three.ts](../../packages/engine/compiler/src/adapters/three.ts) 的主题材质解析 | 留在适配器：把 token 解析成实例配置 | 8A 消费这份配置，不重复解析 | 现状 `optionalNum` 口径；§七、材质与视觉效果领域 · L385 |
| [authoring/shading](../../packages/engine/authoring/src/shading) 的七个造型成员 | 保留为 L0 纯函数与造型目录成员 | `style.ts` 只加作用域声明，不复制算子，不改成员签名 | §表面与成像的通用场景 · L399；§内置组件与示例的改造范围 · L978 |
| [raster/material.ts](../../packages/engine/raster/src/material.ts) 的二维材质合成 | 留 02：二维按自己的颜色与像素规则出图 | 本册只要求它能消费同一份表面参数重新解释，不要求逐像素一致 | §七、材质与视觉效果领域 · L385；§技术复用清单 · L511 |

### 不搬的东西

- **`model-doc` 的材质校验**：`base`/`roughness`/`metalness`/`emissive`/`opacity`/`transmission` 已按 token 校验并拒绝字面色值（现状 `E_MODEL_MATERIALS`、`E_MODEL_MATERIAL_LITERAL`），属于造型域。搬进本册会让同一份校验出现两处（设计 §公开意图与领域绑定 · L599）。
- **主题到实例配置的解析**：`roughness`、`metalness`、`clearcoat`、`transmission`、`ior` 在 [three.ts](../../packages/engine/compiler/src/adapters/three.ts) 的 `optionalNum` 里已经区分「主题没启用」与「登记为 0」。这是 8A 的输入，不是它的输出。
- **颜色算子**：[color/v1.ts](../../packages/engine/compiler/src/color/v1.ts) 的色调映射、sRGB 传递与亮度系数是数值权威，本册只引用版本 `color/1.0.0` 与「half-float 中间目标」的约束。
- **主题隔离的静态规则**：`LINT-THEME-007` 已由 [material-theme-isolation.test.ts](../../tests/unit/gates/material-theme-isolation.test.ts) 的四条用例覆盖——`GT-G29-3D-01`、`GT-G29-3D-02` 查拦截，`GR-G29-3D-03`、`GR-G29-3D-04` 查不误伤。本册不新增同类规则，只要求新增的材质入口仍走 `opts.material(token)` 这类受控入口（即 `GR-G29-3D-04` 的既有判据）。
- **成片分层调色合成**：[layers.ts](../../packages/engine/postprocess/src/layers.ts) 按绑定 z 序 overlay、LUT 只改 RGB、alpha 原样叠回，属于生产链，本册不改。

### 切换方式

仓库约定与设计一致：单点切换、不留兼容或过渡代码，切换时同时改实现、绑定、组件、示例、夹具与断言，删除旧函数、旧单位、分流开关与别名（设计 §实施验证与单一实现交付 · L1140；01 §六 切换方式与冲突记录）。本册不记录这两处口径的冲突。

每一步的回退等于回到该步之前的提交：不留「新材质走 8A、旧材质走 scenery」的双路开关，否则验收无法判断走的是哪一条。

## 五、与基座和其它册的接口

### 引用基座契约

本册不自造跨域契约。下表说明用到哪一条、需要它提供什么、本册不重复定义什么。

| 基座契约 | 本册需要它提供 | 本册不重复定义 |
|---|---|---|
| B-C1 时钟与单位 | 秒与帧的换算、项目帧率，用于遮罩窗口与 C8-6 判定 | 不新建计时入口，不猜默认帧率 |
| B-C2 随机子流 | `rngStream(seed, label)` 的 `at(i)` 索引取值 | 不新增全局游标；用途标签由本册给（提议 `material.<intentId>.<用途>`） |
| B-C3 身份 | 规范实例路径与对象 ID，作遮罩 `owner` 与通道 `reader` 前缀 | 不新建第四级身份 |
| B-C4 表面响应 | 「环境写覆盖、材质写属性、适配器绑资源」的分工；结果形状按已裁项 A1 落在 `schema` 的 `results` 冻结契约（含 `SurfaceHit` 六字段），本册只读 | 不把三类写入合并成一个状态对象；不在领域内重复定义结果形状 |
| B-C5 接触事件 | 接触类遮罩的 `producer` 与事件时间窗 | 不从主体名推断冲击强度 |
| B-C6 调度与求解等级 | L0 静态材质与预设、L1 逐帧遮罩查询、L2 贴图烘焙的预算与失败阶段 | 不新增求解等级 |
| B-C7 绑定与引用 | 声明、绑定、采样三段的可证范围与失败矩阵 | 不合并「缺失、失败、未命中」三类空值 |
| B-C8 资源所有权 | 创建者释放、最后使用者释放、无消费者不分配 | 不另建资源管理器 |
| B-C9 拒绝口径 | `RefuseError` 三段式与具名域码的形态 | 不新增数字编号体系 |

### 与 06（水体与自然效果）

06 产出覆盖范围（湿润区域、积水、雪线）与水面着色；本册消费覆盖范围，并持有通道登记与资源。交界有两处必须钉死：

1. **绑定。** 06 交 WetCoverage。08 的 `materials/masks.ts` 验证描述中的生产者、目标实例与 surfaceId，以规范路径和对象生成 owner，以结果名和表面生成 key，构造域内 MaskRef，producer 为 environment，space 为 world，frame 取世界米制 Y 向上和描述原点，复制半开秒窗。适配器将采样点变到世界坐标一次，回调按 XZ 与同一源秒调用 coverageAt。域外零、过期缺席、必需生产者缺失报错。纹理按描述分辨率由适配器管理，卸载释放。
2. **半边**：水体材质的装配里，「着色代码与波相位」归 06，「通道请求与资源释放」归本册。01 §八 文件级边界第 3 行已裁定，本册不重开。

### 与 07（摄影机与光照）

07 给两样东西：曝光意图，以及一次提交的最终机位（设计 §最终视图的核对方法 · L807–L809）。本册接两处：

1. **曝光**：07 决定意图，本册指定唯一写入位置（C8-4）。07 不应自己再写一遍色调映射或乘一个曝光系数。
2. **镜像**：平面镜像必须读 07 提交之后的相机；当前 [three-page.ts](../../packages/engine/compiler/src/adapters/three-page.ts) 在 `render()` 内先 `mirrors.render()` 再主画面，所以「提交」必须发生在 `render()` 之前，或由宿主在镜像前写入一次（设计 §技术复用清单 · L512 的「同帧最终相机」）。

### 与 03（三维造型与空间）

`SurfaceHit` 的六字段（`surfaceId`、`faceId`、`worldPoint`、`worldNormal`、`worldNormalSmooth`、`distance`）按已裁项 A1 进了 `schema` 的 `results` 冻结契约，是唯一形状定义；03 只实现查询函数、高度查询与分块标识，不另持形状（03 册 G-5「表面命中与有序命中」）。核对 surfaceId 后由同一命中的 worldPoint 取高度、worldNormal 取坡度，按声明坐标系转换，worldNormalSmooth 仅做外观对齐。不得拼接其他表面的高度与法线。

### 与 02（二维绘制）

02 给像素、抖动、排版与二维材质合成算子。本册给「作用域与参数重解释」。交界是：算子不搬进 `style.ts`，`style.ts` 不实现算子；二维消费者读同一份表面参数，按自己的颜色与像素规则出图（设计 §七、材质与视觉效果领域 · L385）。

### 与 04（人物与骨骼动画）

04 给角色外观派生（肤色、衣物、道具选择），本册给表面参数。交界是设计的一句原话：外观交给主题及角色预设（设计 §代码去向与过拟合风险 · L522）。因此 `finish("cloth", name)` 这类「选哪件衣服」留在 04 与组件，`resolveSurface` 只回答「这件布料是什么参数」。

### 与生产链（runtime、postprocess、validator、gates）

生产链持有捕获、全片调色、封装与验证。本册只保证两件事：场景作用域的颜色变换在自己的写入点完成一次（C8-4），以及交出去的图层输出带齐七项字段（C8-5），使捕获端不必猜。生产链不得重复应用已完成的颜色转换（设计 §编排、生产与证据边界 · L915）。

**转场**：交接只有一句——图层交出有效边界、透明度约定与层序，转场的时间映射与切分归生产链（设计 §表面与成像的通用场景 · L398；§转场的时间与视觉语义 · L925）。本册不实现转场，也不在捕获前插入自己的合成趟。

## 六、开发顺序与里程碑

### 先明确每个样本在哪里合成

1. **M8-1 至 M8-3。** Three 负责已有的材质、光源与 GPU 绘制，现有 Pixi 适配器承载适合的页内效果。引擎维护单位、表面语义、工作色域及通道依赖。从 `createMaskRegistry` 消费 06 的真实覆盖。只改光向不重建湿润场。核对同名表面、透明边缘、粗糙度数值与实际反射。
2. **M8-4 至 M8-6。** 将曝光强度和快门时间积分分别核对。宿主以 07 锁定视图逐样本确定遮挡，在线性预乘空间合成后归一化累积。若分层捕获不能表达交错遮挡，就走可保真的整景路径或拒绝。静态字幕按声明后叠。验证[两次采样的黑白反例](computation-foundation.md#曝光与遮挡次序)，期望 0，错误顺序为 0.25。
3. **M8-5、M8-7。** 通道记录最早写入和最后读者。区分 GPU 命令提交、完成、回读可用。设备丢失时丢弃迟到读回，按有效资产与表演记录恢复，无法恢复的通道明确失败。按播放片段、视图、版本、源秒和子样本隔离历史。硬切清旧历史，分段先预热再提交。
4. **与生产联验。** [分层捕获](../../packages/engine/runtime/src/render-segments.ts)和[曝光采集](../../packages/engine/runtime/src/exposure-capture.ts)由生产侧改造，08 交出逐样本颜色、可见性与合成顺序。检查整景和拆层、前后景交换、移动反射、横竖版和解码连续帧。记录带宽、峰值和入队等待。更换后端与新增效果本体按原授权边界另计。

顺序按三条依赖排：先说清表面是什么（8A），才能被遮罩修改（8C，设计 §解除题材绑定 · L1003 的「先静态后环境」）；曝光与编码的写入位置要早于 07 联调与图层效果合成，否则每加一层都要重定位置（C8-4）；离屏目标都从通道创建，所以通道账本（8E）必须早于图层效果（8F）与时域（8G）。8B 与 8A 无强依赖，但它的验收要等 03 的查询可用。

回退点口径与 01 一致：单点切换不留兼容层，回退等于回到该步之前的提交。

### M8-1 表面参数与材质选择提取（8A、C8-1）

**改动范围**　新建 `materials/surface.ts`；把 `scenery` 的 `surface`、`finishes`、程序纹理与 `wear` 迁出；把 `direction` 与 `architecture` 的材质覆写改成预设参数；按 C8-1 的失败边界给具名错误。

**落点**　`packages/engine/scene3d/src/materials/surface.ts`；[scenery.ts](../../packages/engine/scene3d/src/materials/surface.ts)、[direction.ts](../../packages/engine/scene3d/src/direction.ts)、[architecture.ts](../../packages/sdk/api/examples/scenery/components/shots/pool/src/venue-preset.ts) 只保留调用。

**出口**

- 新增 `tests/unit/scene3d/materials-surface.test.ts`，五条断言：同 seed 重取样逐字节相同；换 `kind` 后 `roughness`、贴图周期、`normalScale` 三者各自变化且贴图字节不同；只改主题 token 时贴图字节不变而 `params.base` 变；`coat` 缺省与 `coat: 0` 在 `params` 上可区分；材质释放后贴图释放计数加一。
- 现有 [scenery.test.ts](../../tests/unit/scene3d/scenery.test.ts) 的「材质表面取主题颜色，按种子生成可重放的凹凸、粗糙与磨损纹理，随材质释放」一条保持通过；若随文件迁移改名，在提交说明里写清去向。
- 删除 `scenery.ts` 的 `surface`、`finishes`、`random` 与 `E_SURFACE_INPUT`，删除 `direction.ts` 的材质覆写（`metal.metalness`、`metal.emissive`、`wood.roughness`、`wood.clearcoat`、`wood.clearcoatRoughness`、颜色乘子）与 `architecture.ts` 的材质常数；不留别名、转调或双读。
- `npm run typecheck`、`npm run depcruise` 退出码 0。

**通过判据**　设计 §表面与成像的通用场景 · L393：固定光源换材料，高光宽度与纹理尺度各自可测。观测点是 `roughness` 与 `maps[].repeat`，不是「画面看起来不一样」。

**假通过**　只断言材质对象存在；用两个不同 seed 断言「对象不相等」；把 `coat: 0` 与缺省都写成 0（正好抹掉设计要求的「主题没启用」与「登记为 0」之分）。

**回退点**　M8-1 之前的提交。

### M8-2 地表混合（8B、C8-7）

**改动范围**　新建 `materials/terrain.ts`；`scene-doc` 建地形时的顶点色混合改为调用它；保留 `heightFieldOf`、`buildScene` 与网格构建。

**落点**　`packages/engine/scene3d/src/materials/terrain.ts`；[scene-doc.ts](../../packages/engine/scene3d/src/scene-doc.ts)。

**出口**

- 新增 `tests/unit/scene3d/materials-terrain.test.ts`：验同 XZ 双层表面与错绑拒绝，缩放 0.5× 与 2× 后按声明空间独立重算权重；两块相邻分块在键一致时权重连续、键不一致时具名失败；改权重前后 `heightAt` 返回值逐位相同；未声明 `frame`（原点、轴、单位、变换所有者）时失败并报字段路径。
- 现有 [scene-doc.test.ts](../../tests/unit/scene3d/scene-doc.test.ts) 的 UT-SCENE-02 格点反例保持通过（设计 L260 的 a、b、c、d 高度 0、0、0、1 米反例）。
- 删除 `scene-doc.ts` 内联的高度/坡度→顶点色计算，只保留对 `terrainShading` 的调用；不留旧分支或开关。
- `npm run typecheck`、`npm run depcruise` 退出码 0。

**通过判据**　设计 §表面与成像的通用场景 · L394 的两句：缩放与跨分块无错位；着色不改支撑高度。

**假通过**　只测单块；只用格点采样代替内部点；把归一化写进断言，等于自己证自己。

**回退点**　M8-1 之后的提交。

### M8-3 局部遮罩（8C、C8-2）

**改动范围**　复用 `materials/masks.ts` 的实例登记和窗口采样，在 `surface` 接通对应表面的实际属性。已有环境生产者时验证直接读取，声明环境来源却未登记时明确失败。

**落点**　`packages/engine/scene3d/src/materials/masks.ts`、`materials/surface.ts`。

**出口**

- 新增 `tests/unit/scene3d/materials-masks.test.ts`：两实例各一个同名 `deck`，同刻一湿一干，只有湿侧属性变；遮罩外采样逐位不变；遮罩引用缺失报实例与引用路径；重复登记与跨实例写入分别失败；`environment` 在生产方未登记时失败；未声明 `frame` 或 `transformOwner` 与 owner 不一致时失败。
- 现有 `tests/unit/scene3d/materials-surface.test.ts` 保持通过（`wet: null` 路径）。
- `node --test tests/unit/scene3d/materials-masks.test.ts` 与 `npm run typecheck` 退出码 0。

**通过判据**　设计 §表面与成像的通用场景 · L395（遮罩归属与实例隔离）、§可复用的结果与唯一写入方 · L799（只影响对应实例与表面）、§解除题材绑定 · L1003（先静态后环境）。

**假通过**　用全局变量传遮罩；场景里只放一个实例就断言「没串」；遮罩外一个采样点都不取。

**回退点**　M8-2 之后的提交。

### M8-4 曝光写入位置与颜色作用域（8D、C8-4）

**改动范围**　新建 `authoring/shading/style.ts`：作用域与色域的闭集校验、注册表、`ExposureWritePoint` 的唯一性；在合成趟登记唯一写入点并置 `applied`；不改编码算子本身。

**落点**　`packages/engine/authoring/src/shading/style.ts`；[three-page.ts](../../packages/engine/compiler/src/adapters/three-page.ts) 的合成趟与直渲趟登记点；[color/v1.ts](../../packages/engine/compiler/src/color/v1.ts) 不动。

**出口**

- 新增 `tests/contract/domain-color-scope.test.ts`：同一 scope 两处 `applied` 时编译期失败并报两处 id；scope 缺省拒绝；`subtitle` 层同帧像素不受 `scene` 作用域影响；`applied` 计数在关闭调色时为 0。
- 现有 [layer-grading.test.ts](../../tests/contract/layer-grading.test.ts) 的两条保持通过，尤其「场景作用域 LUT 在没有 three 实例的工程里编译期就拒」。
- 扩展 [material-color.test.ts](../../tests/e2e/material-color.test.ts)：已知色块经最终解码后与期望的偏差在阈值内（阈值见 D8-4）。
- `npm run test:contract` 退出码 0。

**通过判据**　设计 §七、材质与视觉效果领域 · L387（已知色块定位重复曝光或颜色转换）、§表面与成像的通用场景 · L399（局部处理不改变字幕）、§六、摄影机与光照领域 · L365（唯一应用位置）。

**假通过**　只比「亮度变了」；把场景作用域与全片作用域接在同一条路径上测；用 8 位中间目标（会在合成趟之前夹断高光，现状 `three-page.ts` 的 `HalfFloatType` 与 `rt()` 注释已写明）。

**回退点**　M8-3 之后的提交。

### M8-5 通道账本（8E、C8-3）

**改动范围**　把 `shader-bindings`、`planar-reflection`、`entity-data` 的创建与释放收进一份账本；`three-page` 按 `order` 排序渲染，泛光与景深的中间目标改为账本请求；迁入 `staging.ts` 的 `polishedFloor`；保留既有错误码与惰性创建语义。

**落点**　三个适配器文件 + `three-page.ts` 的 `render()` 段 + [staging.ts](../../packages/engine/scene3d/src/staging.ts)。

**出口**

- 新增 `tests/contract/domain-passes.test.ts`：关闭反射时镜像趟次与 target 创建次数均为 0；两个读者共享同一 target；两实例先后卸载，先卸载者不破坏后者；释放后读被拒绝；读序冲突报双方 reader；镜外标靶在镜像里可见且位置对应，真实浏览器验证镜面标靶与同帧视图一致，折射无来源时显式失败（设计 §表面与成像的通用场景 · L396）。
- 泛光提取只从发光遮罩取值：关闭泛光后发光本体仍在，邻近文字层同帧像素不被抬高（设计 §表面与成像的通用场景 · L397）。
- 迁入 [staging.ts](../../packages/engine/scene3d/src/staging.ts) 的 `polishedFloor`：改为 8E 的 `pass.color`／`pass.viewProjection` 请求加 8A 的表面参数，删除内联 shader、uniform 与 `E_FLOOR_REFLECTION`。06 先迁出 `spray` 并保留 `polishedFloor` 原样，本步只接地板镜像；**06 未迁出 `spray` 时本项未覆盖**，不记通过（设计 §代码去向与过拟合风险 · L525；§时空与随机性问题的改法 · L991）。
- 现有 [planar-reflection.test.mjs](../../tests/contract/planar-reflection.test.mjs) 保持通过（真实浏览器，含倒序定位与失败恢复）；并在同一装置上补两条：无消费者时 target 与镜像趟次为 0、两实例先后卸载先卸载者不破坏后者。设计要求扩展这份反射契约（设计 §时空与随机性问题的改法 · L990），本册是它的通道侧补充。
- `npm run test:contract` 与 `npm run typecheck` 退出码 0。

**通过判据**　设计 §七、材质与视觉效果领域 · L386（读写顺序与释放方）、§技术复用清单 · L512（平面裁剪、排除自身、同帧最终相机、无消费者不分配、资源释放）、§新能力怎样接到客户端 · L191（最后使用者释放）、§表面与成像的通用场景 · L396（本步验镜外标靶与折射无源拒绝）、L397（邻近文字不被误选）。

**真实折射出口。** D8-9 与 06 的 D06-8 获准且有实际需求后，适配器按介质和深度建立独立折射趟。真实 GPU 分别读取镜外、水下标靶，关闭折射或只改法线不得冒充折射。记录分辨率、额外趟次和释放。此前标为未覆盖，模拟通道仅证明调度。

**假通过**　只断言「没有抛错」；直接读 `consumers.size` 这类内部字段绕过公开账本；把「未创建」测成「已释放」。

**回退点**　M8-4 之后的提交。

### M8-6 页内图层效果（8F、C8-5）

**改动范围**　新建 `layer-effects.ts`；矢量、栅格、Pixi、Three 四类输出补齐 `ReadableOutput` 的七项字段；实现按声明顺序与足迹扩边的效果链。

**落点**　`packages/engine/compiler/src/adapters/layer-effects.ts`；[vector-surface.ts](../../packages/engine/compiler/src/adapters/vector-surface.ts)、[raster-page.ts](../../packages/engine/compiler/src/adapters/raster-page.ts)、[pixi-page.ts](../../packages/engine/compiler/src/adapters/pixi-page.ts)、`three-page.ts` 各自补字段。

**出口**

- 新增 `tests/contract/layer-effects.test.ts`：四类来源各跑一次效果；无纹理的 DOM 请求纹理效果被拒绝并报图层；`crop` 后 `blur` 与 `blur` 后 `crop` 各自对上期望（前者不出现外扩光晕）；足迹扩边后半透明边缘无灰边、无切断；关闭特效时中间目标创建次数为 0；相邻文字同帧像素不受影响；尺寸变化后旧目标释放；半透明层按绑定 z 序叠加，遮挡前后关系正确、边缘无黑边（设计 §表面与成像的通用场景 · L398），颠倒调用顺序结果不变。
- 现有 [atom-layer.test.ts](../../tests/contract/atom-layer.test.ts) 保持通过（五类受控原子真实出帧）。
- `npm run test:contract` 退出码 0。

**通过判据**　设计 §二维实例与跨后端图层效果 · L405（七项字段与禁止截图）、L406（局部细节与镜头效果分开）、L407（顺序、足迹、按需创建与释放）。

**假通过**　只测矢量一种来源；用截图比对当「可读输出」的证据（恰是 L405 禁止的做法）；只断言「两次结果不同」而不给各自期望。

**回退点**　M8-5 之后的提交。

### M8-7 时域历史与湿润接入（8G、C8-6；依赖 06）

**改动范围**　由 `temporal.ts` 判定历史有效性。沿用既有环境覆盖读者，扩展动态变化、切镜与分段冷启动用例。

**落点**　`packages/engine/compiler/src/adapters/temporal.ts`、`materials/masks.ts`。

**出口**

- 新增 `tests/contract/temporal-history.test.ts`：同一帧连续播放与冷启动定位两次结果逐位一致；切镜首帧等于「无历史」结果；存在 requiresHistory 为真的效果且无历史时拒绝并给出预热区间；分段首帧沿用上段历史被拒绝。
- 双侧转场交换渲染顺序不得串历史。两实例同名表面仅一侧淋雨，检查时窗内外、平移后取样及卸载重建。群体抵达后关闭辅助文字和辉光，交 01 核对真实可见轮廓。
- 湿润接入用例：两实例一湿一干，湿润只来自 06 的覆盖范围，遮罩外逐位不变（复用 M8-3 的形状，替换 `producer`）。
- `npm run test:contract` 退出码 0。

**通过判据**　设计 §表面与成像的通用场景 · L400（切镜与分段首帧无残影、冷定位可重建）、§七、材质与视觉效果领域 · L386（切镜清空与分段预热）、§能力扩展的进入条件 · L1032（不能为连续播放损坏任意帧重放）、§所有领域共用的最小约定 · L878（缓存键）。

**假通过**　用连续播放的相邻帧冒充冷定位；只测切镜不测分段首帧；用全帧平均色差判残影（残影常是局部）。

**回退点**　M8-6 完成后的提交。若 06 动态覆盖未就绪，保留静态覆盖回归，动态响应与相关画面联验列为未覆盖。

## 七、本册的验收判据

1. **七条契约各有实现与可执行断言**，对应关系如下；缺一条即本册未完成。

| 契约 | 用例文件 | 必须能区分的两件事 |
|---|---|---|
| C8-1 | `tests/unit/scene3d/materials-surface.test.ts` | 换预设与只换色号 |
| C8-2 | `tests/unit/scene3d/materials-masks.test.ts` | 遮罩归属正确与跨实例污染 |
| C8-3 | `tests/contract/domain-passes.test.ts` | 未创建与已释放 |
| C8-4 | `tests/contract/domain-color-scope.test.ts` | 应用一次与应用两次 |
| C8-5 | `tests/contract/layer-effects.test.ts` | 可读输出与截图替代 |
| C8-6 | `tests/contract/temporal-history.test.ts` | 冷定位与连续播放 |
| C8-7 | `tests/unit/scene3d/materials-terrain.test.ts` | 着色权重与支撑高度 |

2. **设计的验收逐条有观测**：

| 设计要求 | 观测 | 依据 |
|---|---|---|
| 固定几何、灯光与相机，只改湿度、粗糙度或材质：高光宽度、纹理方向、遮罩边缘、其他实例不受污染 | M8-1 与 M8-3 的断言 | §七、材质与视觉效果领域 · L387 |
| 关闭反射后核对实际绘制次数与资源释放 | M8-5 的趟次与创建计数 | 同上 |
| 用已知色块核对最终解码结果，定位重复曝光或颜色转换 | M8-4 的色块偏差与 `applied` 计数 | 同上 |
| 干湿变化只作用于目标实例与遮罩区域；切换材质无需重建结构；无消费者的通道不执行 | M8-3 与 M8-5 | §解除题材绑定 · L1003 |
| 平面裁剪、排除自身、同帧最终相机、无消费者不分配、资源释放 | M8-5 五条分别对应 | §技术复用清单 · L512 |
| 镜外与水下标靶分验 | M8-5 验镜外，水下随真实折射交付，缺生产者为未覆盖 | §表面与成像的通用场景 · L396 |
| 关闭泛光仍保留发光本体，邻近文字不被误选 | M8-5 的泛光提取断言 | §表面与成像的通用场景 · L397 |
| 半透明边缘无黑边，遮挡前后关系正确 | M8-6 的层序断言 | §表面与成像的通用场景 · L398 |

3. **命令与退出码**：上表用例按 01 的落点跑（`node --test <文件>` 或 `npm run test:contract`），连同 `npm run typecheck`、`npm run depcruise` 无跳过项时退出码为 0；有跳过项时按[验证边界](../quality/limits.md)报告，不记通过。

4. **引用可机械复核**：本册每条 `L<数字>` 与 `L<数字>–L<数字>` 都指回正本同一行，口径与 01 §十 第 4 条相同（该行有正文、不是表头、不是分隔行、不是代码围栏、不是 Mermaid 连线）。

5. **未覆盖项显式**：曲面环境反射与透射实现（D8-9）、时域抗锯齿与运动模糊本体（D8-10）、06 未交付时的 `environment` 遮罩接入、**06 未迁出 `spray` 时的 `polishedFloor` 迁移**。这四项在完成报告里单列，不并入通过。

## 八、待定与未覆盖

以下每项都是设计没写、而本册开工必须用到的决定。每条给一个建议默认值，标为「建议、未裁定」：它只让对应步骤有口径可依，不构成对设计的补充；裁定后以裁定为准。

| 编号 | 缺什么 | 影响 | 谁定 | 建议默认值（建议、未裁定） |
|---|---|---|---|---|
| D8-1 | 材质预设的闭集与登记位置（谁声明 `kind`，是否进主题或清单） | M8-1 | 用户 | 预设由主题与组件维护，领域只校验「已登记」；不新增全局枚举表，也不把预设名写进装配字段 |
| D8-2 | 纹理来源与资产字段（程序化贴图与资产贴图的取舍、资产引用位置） | M8-1、M8-2 | 用户 | 先只做程序化 + 主题 token；资产贴图等第一个真实消费者再立字段 |
| D8-3 | 环境遮罩引用 06 的 D06-1 | M2 前、M8-3、M8-7 | 同 D06-1 | 只在实例内绑定，数据形状由 01 维护，08 不另定 |
| D8-4 | 已知色块核对的阈值、度量与色彩空间（设计要求核对但未给数值） | M8-4 | 用户（未决阈值需授权） | 不填数值；M8-4 只验「应用一次」与「应用两次」可区分 |
| D8-5 | 曝光意图的数据形状（07 交给 08 什么） | M8-4 | 用户 | 只接一个标量曝光意图 + 作用域，不接完整曝光轨 |
| D8-6 | 通道账本是否进结构记录与证据 | M8-5 | 用户 | 只作为测试可读的 `report()`，不进结构记录；需要长期取证时另立 |
| D8-7 | 预热帧数与分段策略的具体数值 | M8-7 | 用户 | 不设默认值；M8-7 只验「需要预热」与「无历史」两条判定 |
| D8-8 | 图层离屏尺寸上限与像素密度倍率 | M8-6 | 用户 | 不设上限数值，超限时显式失败；上限定了再填 |
| D8-9 | 曲面环境反射与透射的落点与授权 | M8-5 之后 | 用户（涉新增依赖与后端） | 本册只做平面镜像与透射参数映射；曲面环境反射留未覆盖，按设计 §能力扩展的进入条件 · L1029 另行评估 |
| D8-10 | 时域抗锯齿与运动模糊**本体**的实现范围与授权（设计把 `temporal.ts` 定为本域模块，但把这两个效果列进需先解决冷定位的候选技术） | M8-7 之后 | 用户（新增效果实现需授权） | 本册只交历史有效性判定与预热策略，不实现效果本体；要实现时按 §能力扩展的进入条件 · L1032 先解决冷定位、切镜、透明边缘与分段首帧，再另行评估 |

由实现者自定、不需要裁定的项：测试文件命名与用例编号（沿用现有 `UT-`、`CT-`、`GT-` 前缀，不复用退役编号）、台账与证据放 `out/`、内部函数命名、C8-1 方法名与字段顺序（在 D8-1 裁定后）。

## 九、与其它册的边界问题

以下八条是写本册时发现的归属重叠或缺口。每条给现象、依据与建议处置；本册不擅自扩大或缩小范围。其中 X4 已由 04 答复结案、X6 已由已裁项 A1 结案，其余六条仍等对应册或用户确认。

| 编号 | 现象 | 依据 | 建议处置 |
|---|---|---|---|
| X1 | 「图层与合成」一行把目标主模块指向 `postprocess/layers.ts`，但那是生产链的成片侧；本册的落点是页内 `layer-effects.ts` | §表面与成像的通用场景 · L398；§编排、生产与证据边界 · L915 | 按两层切：页内可读输出与效果归本册，成片分层调色合成与转场留生产链（01 组织，设计 §转场与媒体生产 · L921）。按 01 的媒体生产联验 |
| X2 | 颜色有四处：`style.ts` 的作用域、`raster` 的像素算子、`color/v1.ts` 的编码、`grade.ts` 的成片调色 | §表面与成像的通用场景 · L399；§分清作品、预设、求解与编排 · L546；§编排、生产与证据边界 · L915 | 按「作用域／算子／编码／成片调色」四分。需 02 确认像素算子不搬进本册 |
| X3 | 固定水线既被要求「移回主题、组件或显式遮罩」，又被 01 判给 `raster/illustration.ts` | §七、材质与视觉效果领域 · L384；§解除题材绑定 · L1003；01 §九 逐行分派 L1001 | 本册只消费显式水线遮罩；若 02 认为水线属材质域，以 02 册为准并回改本册第一节 |
| X4 | 外观选择（肤色、衣物、木板）与表面参数相邻 | §代码去向与过拟合风险 · L522 | 已结。04 册第九节答复（现第 650 行）：**本册不实现表面参数**——不产出材质对象、不写 Shader、不登记通道、不碰颜色编码，只交「选哪件衣服／哪个道具」的外观选择与部件身份。结论：选择归 04 与组件，参数归本册 `resolveSurface`，04 明示无异议 |
| X5 | 镜像必须读「同帧最终相机」，而最终机位由 07 一次提交 | §技术复用清单 · L512；§最终视图的核对方法 · L807–L809 | 需 07 确认提交点在 `render()` 之前，或由宿主在镜像前写入一次 |
| X6 | 坡度既用于外观（本册）又用于接触（03），而设计要求接触用几何法线、平滑法线仅供外观 | §三维地形的实现与验收 · L259；§表面与成像的通用场景 · L394 | 已由已裁项 A1 结案（01 册 §九「已裁项」A1，2026-12-14）。`schema` 的 `results` 契约里 `SurfaceHit` 同时冻结 `worldNormal`（接触、支撑、坡度）与 `worldNormalSmooth`（只供外观）；8B 只用后者做跨块对齐，坡度只读前者，两条不得互替（见第五节与 03 的交界） |
| X7 | 曝光与编码现在都在合成趟，全片 LUT 在 postprocess | §六、摄影机与光照领域 · L365；§七、材质与视觉效果领域 · L387 | 需 07 与生产链确认不另建第二处；本册只登记唯一写入点 |
| X8 | `atoms`、`effects` 组件组的「复用现有算子、局部风格参数留在组件」横跨 02 与 08 | §内置组件与示例的改造范围 · L978 | 像素算子归 02；组件内局部风格参数不搬进 `style.ts`。需 02 确认 |

### 与邻册草案的交叉核对

写本册时 02、06、07 的草案已在同一目录成稿。以下四条是逐条对读的结果，记的是**当时的草案快照**（草案还会改，以各册定稿为准）：

- 06 把「水面、波浪、流动的 GLSL 与参数」留给自己，把「通道登记与资源释放」交给本册，与 01 §八 文件级边界第 3 行一致；WetCoverage 经本册绑定为内部 MaskRef。
- 载体与精度只由 06 的 D06-1 记录，D8-3 引用该决定。
- 06 要求由本册主导扩展 `planar-reflection.test.mjs`（设计 §时空与随机性问题的改法 · L990 点名扩展反射契约），本册 M8-5 已把它写成出口。
- 07 交「机位提交 + 曝光意图 + 焦点与切镜标记」，把曝光应用位置、景深与时域历史有效性留给本册；02 交「像素与半调算子、局部风格参数」，把页内 `layer-effects.ts` 留给本册。三处都与本册 §五 的写法一致，无冲突。

[返回文档目录](../README.md)
