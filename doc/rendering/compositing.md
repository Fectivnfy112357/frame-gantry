# 图层、色彩与曝光

## 在一个组件内合成多个三维场景

在 Three 组件的 `mount` 建图一次。在 `drawAt` 根据绝对时间更新物体和 `el.seconds`。下面的 `objects` 是只在图中绘制的 Three.Scene，`fog` 来自[非均匀体积](assets.md#让体积和涂层共用三维噪声)。雾在主视图每个子样本绘制时读取该次实体深度。

```js
const air = new ctx.three.Scene()
air.add(fog.mesh)
el.seconds = 0
el.graph = ctx.scene3d.renderGraph({
  width: 1280, height: 720, maxBytes: 32 * 1024 ** 2, output: 'result',
  passes: [
    { id: 'objects', kind: 'scene', scene: objects },
    {
      id: 'fog', kind: 'scene', scene: air, scale: 0.5,
      reads: { stop: { pass: 'objects', channel: 'depth' } },
      prepare({ camera, inputs }) {
        fog.setFrame({ camera, depth: inputs.stop, seconds: el.seconds })
      }
    },
    { id: 'result', kind: 'composite', front: 'fog', back: 'objects', mode: 'over' }
  ]
})
```

[渲染图](../../packages/engine/scene3d/src/render/graph.ts)在挂载根中放置输出面。它写出线性颜色和主视图深度，参与宿主深度测试。适合用作场景底图。自定义着色器要输出线性预乘颜色。源场景可独立，也可作为挂载根的隐藏直属子场景，后者便于使用要求挂载的蒙皮对象。不要传入主场景本身。源对象、材质和灯光仍由原所有者管理。

| 结点 | 可读资源与合成约定 |
| --- | --- |
| `scene` | 使用宿主正在绘制的相机。用 `reads` 给上游的 `color`、`depth`、`viewProjection` 取别名。同步 `prepare` 仅更新此场景的输入，不改相机、依赖和借用资源 |
| `shadow` | 指定 `scene`、透视或正交光相机 `camera`，输出光源深度和投影视图矩阵。默认双面深度材质适用于不透明网格和标准蒙皮。自定义位移、镂空需要匹配的 `material`。禁止把光源视图直接合入主视图 |
| `composite` | `mode: 'depth'` 在非空的同视图像素中选最近者，同深度选前层。`mode: 'over'` 用前层透明度合成并保留后层深度，适合已截断的体积层 |

`ctx.scene3d.depth.encode(camera, distance)` 把近远裁面内的正向轴距变为标准 WebGL 深度，`decode(camera, z)` 逆变换。斜射线长度要先投影到相机前轴。仅支持透视与正交常规深度。GLSL 片段 `depth.glsl` 提供 `fgDepth(distanceZ, clip, ortho)`、`fgDistance(z, clip, ortho)`，其中 `clip` 为近远平面向量。`fgShadowVisibility(shadowDepth, lightVP, worldPosition, bias)` 用 3×3 比较过滤返回可见率，偏置为归一化深度，光锥外视为可见。

每个结点独立使用 `scale` 在 (0, 1] 缩放宽高并向上取整。颜色线性采样，深度最近邻。用 `graph.order` 核对拓扑顺序，`graph.bytes` 为全部 RGBA16F 与深度目标按每像素 12 字节估算的载荷，不含驱动、宿主和源场景资源。必须显式给出正整数宽高和 `maxBytes`。重复标识、缺失引用、环、孤立结点、超预算或递归绘制报 `E_RENDER_GRAPH`。无效裁面报 `E_CAMERA_DEPTH`。资源只在图存活期间借用，提前结束调用 `graph.dispose()`，也可随宿主卸载。完整接法见[展板组件实画测试](../../tests/contract/scene-composition.test.mjs)。

可选的 `filter: { fragment, uniforms? }` 直接作用在图的输出面，不新增目标。组件在 `fragment` 中定义 `vec4 fgFilter(vec2 uv, vec4 rgba, vec3 ray, float distanceToSurface)`，接收归一化画面坐标、线性预乘颜色、当前视图的世界单位射线和沿射线的表面距离。透视距离从相机中心量起，正交距离沿相机前轴量起。远裁面或无表面传 0。返回线性预乘颜色，图继续写入原深度。函数约定与[涂层图案](assets.md#给涂层添加自定义图案)共用。参考[天空与调色](../../examples/moonwake/src/light.frag)。

**控制高光**

在渲染图根选项里加入 `highlights: { threshold: 1, shoulder: 2, scatter: 0.09, radius: 3 }`，光栅与混合光追都可用。输出面先扩散亮部，再压缩高光，之后才执行 `filter`。保留原覆盖率、深度和线性 HDR，曝光、色调映射和编码仍由宿主统一执行。省略此选项保持原输出，不额外分配图像目标。

- `threshold` 为线性直色的最大通道阈值。超出部分按 `shoulder × ln(1 + 超出量 / shoulder)` 回落，肩宽越大越接近原值。RGB 同比例缩放以保留色相。
- `scatter` 取 0–1。设为 0 只压缩高光。正值按两个采样环和邻点覆盖率扩散亮部，适合表现小面积强光在镜头里的散射。完全透明的像素不会凭空产生光。已有宿主泛光时需考虑叠加效果。
- `radius` 按图的原画幅像素计，不超过长边。半径、阈值和肩宽都必须是可用单精度正规数表示的正数。启用后滤色片段不得重复定义 `fgHighlights`、`fgHalo`、`fgPeak`、`fgExcess`、`fgResponse` 或 `FG_HIGHLIGHTS`。

## 给光栅场景添加射线反射

在 `compileAssembly` 的第二个参数中启用 `rayReflections: true`，为透视视图的 `scene` 结点传入 `rayReflections`。适合从移动的车漆、玻璃或波动的水面观察静态建筑和灯光。以下变量均由客户端持有，`glass` 是 `objects` 中写入深度的网格。

```js
const pass = {
  id: 'street', kind: 'scene', scene: objects,
  rayReflections: {
    staticMeshes: [facade, sign],
    receivers: [{ mesh: glass, strength: 0.35 }],
    maxTriangles: 250000, maxDistance: 480
  }
}
```

[反射实现](../../packages/engine/scene3d/src/render/ray-reflections.ts)在挂载时把 `staticMeshes` 的三角形变换到世界空间，构建一棵包围盒层次结构（BVH）。之后每个接收面片元按世界法线反射视线，查询一次最近的双面命中，按视角和距离混合近似底色、发光颜色和发光纹理。屏幕外也能命中。超过 `maxDistance` 或未命中保留原有光栅结果。不会计算多次反弹、折射或动态物体之间的镜像。

- 两份列表都不能为空。静态集合只放完整的单材质 Mesh 或 InstancedMesh，使用三角形和有限变换。请排除不应遮挡射线的透明面和运动网格。静态位置、材质颜色与发光强度取挂载时的值，更新这些值需要重建图。最多借用 4 张二维发光贴图，按原始 UV0 读取。未模拟贴图矩阵、裁切、顶点色、实例色和自定义顶点位移。
- 接收面在原场景中正常绘制，必须有法线并写入深度。每个网格只列一次。`strength` 取 (0, 1]。可选的非负 `normalScale` 在大于零时要求有 UV0 和法线贴图，用于扰动射线方向。网格变换和法线可动，实例矩阵变化后须标记 `needsUpdate`。蒙皮、变形目标、批处理网格不适用。
- `maxTriangles` 是展开实例后的正整数上限，`maxDistance` 是正的世界空间距离。非法参数、超出三角形预算、缺失光追模块或非透视视图报 `E_RENDER_GRAPH`。反射直接复用既有颜色和深度目标。几何、索引和 BVH 数据纹理单独占用显存，不计入图像预算。图销毁时释放这些资源，原网格和纹理由客户端持有。
- 输出滤色函数可通过 `frontColor`、`frontDepth` 在相邻坐标读取输出结点原始的线性预乘颜色和深度，采样值尚未经过图级高光或滤色。参见[霓虹港光照](../../examples/estuary/src/light.ts)。

## 按源时间绘制弹道粒子

需要逐点对应关系时用[点集](../guides/world.md#在同一机位挂载点集)。需要大量独立的碎屑、雪粉或火星时在 `mount` 创建[实例化粒子](../../packages/engine/scene3d/src/environment/ballistic.ts)。

```js
el.sparks = ctx.scene3d.particles({
  maxInstances: 40000, maxBytes: 2000000,
  emitters: [{
    id: 'spark', seed: 8, count: 10000, startSeconds: 0, spreadSeconds: 0.4, lifeSeconds: 2,
    origin: [0, 1, 0], extent: [0.6, 0, 0.2], velocity: [0, 0.1, 0], jitter: [1, 0.3, 1],
    gravity: 9.81, radius: 0.015, color: '#ffce75', opacity: 0.8, groundY: 0, restitution: 0.4,
    impact: { count: 3, lifeSeconds: 0.3, speed: 1.5, radius: 0.008, color: '#ff913c' }
  }]
})
```

在 `drawAt` 调用 `el.sparks.drawAt(seconds, [windX, 0, windZ])`。位置用局部米，Y 向上。发射时间分散在起点后的指定秒数内，位置与速度按各轴半幅随机。每次按给定的恒定水平风重新计算全段位移，上一帧和机位不改变结果。平面首次碰撞可反弹一次并发射一代细粒。粒子软边、寿命后半程淡出，测试深度但不写深度。视觉接触不产生世界事件或声音。

`object` 自动挂到当前场景，首次求值前隐藏。`usage()` 给出包含派生粒子的实例数和字节载荷，每个发射器 72 字节，每实例 40 字节。预算按单个系统核对，超额或非法配置报 `E_BALLISTIC_PARTICLES`。`dispose()` 可重复调用。

## 颜色与顺序

Three 场景在线性光中整合后按 [v1 场景映射](../../packages/engine/compiler/src/color/v1.ts) 映射并编码一次。场景 LUT 只修改它所绑定的三维输出；矢量、栅格、Pixi 和显示参考为 sRGB。光照域不是画布读回色域：8 位显示数据不能用作线性 HDR 源。

[层捕获](../../packages/engine/runtime/src/layers.ts) 保留图层身份，[后处理合成](../../packages/engine/postprocess/src/layers.ts) 按绑定的层序消费它们。不把跨画布层序当成跨视口深度。透明空窗必须有实际像素证据；没有空窗是未证实，不是通过。LUT 由[调色解析](../../packages/engine/compiler/src/color/grade.ts)核查指定作用域；文件摘要证明原文件，而非色格的解释结果。

编译器从声明的资产读取含 `lutVersion` 的 JSON。[作用域解析](../../packages/engine/compiler/src/color/grade.ts)将恒等 LUT 跳过。同一输出层只能由一个有效 LUT 写入。`scope:'layers'` 激活[分层页面](../../packages/engine/compiler/src/index.ts)，按 [backdrop → three → pixi → dom](../../packages/engine/schema/src/internal/layer-ids.ts) 的固定顺序合成。涉及 Pixi 或 DOM 时须声明 `includesDisplayReference:true`。`scope:'film'` 也必须明确包含显示参考层。脚本接法见[分层捕获](../reference/client-api.md#捕获和恢复)。

## 局部原生图层效果

[效果计划](../../packages/engine/compiler/src/adapters/layer-effects.ts) 的图层说明包括实际尺寸、像素密度、局部到输出变换、色域、透明度、有效边界和所有者。操作作用于同一挂载的原生输出，不对普通 DOM 截图，也不让邻层的像素充当输入。

```ts
const effects = [
  { kind: 'crop', rect: [20, 12, 80, 48] },
  { kind: 'blur', footprintPx: 4 }
] as const
```

| 原生输出 | 引擎适配器 |
| --- | --- |
| 矢量原子 | [局部矢量画面](../../packages/engine/compiler/src/adapters/vector-surface.ts) 直接绘制图元；发光用同坐标的 `emissive` 原子 |
| 栅格 | [`ctx.raster.effects(image, chain, emissive?)`](../../packages/engine/compiler/src/adapters/raster-page.ts) 只处理本次签发、同尺寸的发光图；返回图像与裁剪后位置 |
| Pixi 纹理 | [`ctx.pixi.texture({ width, height, effects })`](../../packages/engine/compiler/src/adapters/pixi-page.ts) 用本挂载上传的纹理，泛光需和底图一起提交 `emissive`；实际滤波在本精灵所有的原生渲染目标上做 |
| Three 合成目标 | [Three 组件的 `ctx.layerEffects(chain, { emissive: [mesh] })`](../../packages/engine/compiler/src/adapters/three-page.ts) 读取本场景实际合成目标；泛光只读点名且采用的自发光网格 |

裁剪用半开整数矩形，持续约束整条链。先裁再模糊不读取被裁像素，先模糊再裁能在可见区保留来自邻近像素的柔边。模糊足迹是每轴原生像素的最大读距，颜色在线性光中按预乘透明度处理。泛光为 `{kind:'glow', footprintPx, gain}`，只消费显式发光源；缺源、跨挂载或超原生容量会拒绝。关闭效果不分配中间目标。GPU 路径按需复用暂存目标并随挂载释放；Pixi 缓存只在原纹理、裁界和挂载仍有效时复用。不包含通用拖影、深度／速度滤镜或任意屏幕输出读取。

## 单次栅格处理

在提交纹理前，用同一挂载准备的底图或当前绘制产生的图调用 [ctx.raster.passes](../../packages/engine/compiler/src/adapters/raster-passes.ts)。下面将 128 × 72 的底图缩小后模糊，只将覆盖率指定的部分混回原尺寸。最后一步的输出为 `image`。

```ts
const { image, peakBytes } = ctx.raster.passes(base, {
  byteLimit: 1024 * 1024,
  passes: [
    { id: 'small', from: 'source', kind: 'resize', width: 64, height: 36 },
    { id: 'soft', from: 'small', kind: 'blur', radius: 2 },
    { id: 'full', from: 'soft', kind: 'resize', width: 128, height: 72 },
    { id: 'glass', from: 'source', kind: 'mix', over: 'full', mask: coverage }
  ]
})
```

输入为 sRGB 字节图。中间步骤在线性光中使用预乘 Float32，最后才编码。缩小按面积平均，放大按像素中心双线性取样，任一轴不得超过初始图。模糊按当前尺寸使用整数半径的可分离高斯核。混合使用同尺寸图和每像素一个字节的 `Uint8Array`，255 取 `over`，0 取 `from`。

- `warp` 在目标位置加上 `dx,dy` 后读取源图。每轴传常数或逐像素行主序 `Float64Array`，单位为当前像素，越界夹边。
- `chroma` 沿 `dx,dy` 指定方向扩散色度，`length` 为正整数像素长度。保留中心亮度和覆盖率，编码时裁到可表示颜色。
- `clip` 将 `rect: [x,y,width,height]` 以外清为透明。后续操作仍可将像素扩散到矩形外，要限制最终边界应在末尾裁剪。

名字唯一，只读此前结果，每个中间结果都须有消费者。空链复用原图。无效尺寸或依赖报 `E_RASTER_PASS`。按最后一次读取计算活跃缓冲的峰值 `peakBytes`，含解码、中间像素、模糊暂存与核、输出字节，不计调用方的源图、遮罩、位移场和运行时开销。超出正整数 `byteLimit` 在分配前报 `E_RASTER_MEMORY`。

同一挂载在 `mount` 时准备的图可反复使用。宿主在动态求值前开始一次新采样。动态结果回调和随后的 `drawAt` 共享本次采样生成的图。下一次求值时这些图失效，即使再次读取同一帧。[栅格通道](../../packages/engine/compiler/src/adapters/raster-page.ts)在读取、改写、裁切和滤镜处理前检查图的来源，过期图报 `E_RASTER_PASS`，其他挂载的图报 `E_DOMAIN_LAYER_EFFECT`。Pixi 纹理提交遇到这两种情况都报 `E_PIXI_TEXTURE_SOURCE_OWNER`。

## 快门曝光与显示参考

对已经采集的样本，Node 脚本可从 `@framegantry/runtime` 导入 `resolveExposurePixels({ width, height, samples, weights, opaque })`。按采集顺序传直通 sRGB RGBA8 的 `Uint8Array` 数组及总和为 1 的非负权重。按块在线性光中预乘、累加再还原，返回新的直通 RGBA8。可选 `opaque: true` 要求全部样本完全不透明。帧幅、权重或透明度不符报 `E_EXPOSURE_PIXELS`。此函数只处理像素，采样计划、帧窗授权和文件封装仍由原流程负责。

[`exposureCapturePlan`](../../packages/engine/compiler/src/exposure.ts) 由帧、镜头边界和快门生成取样时间。[运行时曝光采集](../../packages/engine/runtime/src/exposure-capture.ts) 在独立目录逐样本取帧，进行 sRGB 解码和线性预乘累加；不同子帧不会舍入到同一整数帧。技术段只决定该段交付的帧，不改变绝对取样或冒充硬切；复用要求产物、参数、环境和所有帧证据一致。

引擎按 [`AssemblyCompileOptions.displayReferenceInstances`](../../packages/engine/compiler/src/assembly.ts) 将显式选中的显示参考实例独立成页。通过 [`renderArtifact`](../../packages/engine/runtime/src/render-segments.ts) 执行时，显示参考不进快门积分，在输出整帧时刻独立捕获，再在线性光中后叠。场景 LUT 不应用到这些参考层；显式包含显示参考的全片 LUT 仍可最后处理。

整景快门只接受有证据的覆盖和层序，如合格的不透明 Three 画布、纯色 DOM 及受支持的 SVG 填充。Pixi、任意文字、未知滤镜和跨画布共享深度未获支持；分层 LUT 与该快门路径同时启用返回 `E_EXPOSURE_LAYER_ORDER`。真正改变像素的 Three 局部滤镜不能冒充不透明曝光源，也不能与同帧依赖最终可见主体的自动对焦同时使用；将其作为独立图层处理。覆盖全画幅的无效裁剪保留直接画面和对焦证据。

若报 `E_EXPOSURE_LINEAR_COMPOSITION` 或 `no current opaque Three receipt`，先查[不透明曝光检查](../../packages/engine/compiler/src/adapters/three-page.ts)收到的实际绘制。输出看似全不透明仍可能提交透明材质。透明例外只允许满足专门约束的单次平面绘制。用[产品片曝光小样](../../examples/veyra/README.md#中断后从哪里继续)可对照实际路径。只对确实不贡献画面的装饰剔除绘制，不能靠改透明标志伪造覆盖。

独立、可按给定时间重绘的 DOM 实例可在编译时传 `{ subframe: true, instanceShutter: { short: 0.5, still: 0 } }`。键为实例路径。取样时间为输出帧加上子帧偏差乘比例，合法范围 [0,1]，缺省为 1。端点裁窗仍以原输出帧为中心。比例 0 的对象仍参与原层序的遮挡和曝光合成。调用方需保证绘制不依赖上次调用的私有状态。显示参考、显式跨实例依赖、受求解或响应轨迹控制的目标及非 DOM 目标会触发 `E_EXPOSURE_INSTANCE`。运行时仍需按整景曝光要求提供采样和授权参数。

即便省略装配的 `solve` 声明，宿主也会在挂载完成后核对 `instanceShutter` 指定的实例。若该实例通过 `domain.add` 注册了随时间读取的节点，曝光页在准备前以 `E_EXPOSURE_INSTANCE` 拒绝。仅在准备时读取的静态节点可以保留。未指定独立快门的实例仍按全片采样时钟求值。

## 视图遮挡查证

[深度规约](../../packages/engine/compiler/src/adapters/camera-depth-reduction.ts) 只读取当前主视图的已采用深度附件。每块取最大深度；只要一个像素仍可见，就不能证明完全遮挡。采样须绑定同一已提交视图和实际对象；对滤镜改写、附件不可靠或不能证实的输出报告未知。临时目标按需分配、逐次清零、卸载释放，不拿上一帧读回冒充。

[返回文档目录](../README.md)
