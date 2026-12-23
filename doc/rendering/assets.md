# 从资源声明到三维资产

## 装配资源

编译输入通过资源清单声明相对路径、类型、摘要、字节数和是否必需。下载或导出的文件必须先落入项目允许的根。使用许可由调用方确认，文件摘要只证明内容身份。

1. [类型识别](../../packages/engine/compiler/src/asset-support.ts) 检查类型、扩展名、路径范围和文件内容，阻止把自定义脚本作为普通资源加载。
2. [资源规划](../../packages/engine/compiler/src/assets.ts) 重新读取文件，核对摘要，生成复制计划与引用映射。相同内容可以去重，模型与外部缓冲、纹理之间的相对引用仍须可解析。
3. 编译时保留可检查的静态引用。运行时等待加载承诺。缺少必需文件、路径不可达与文件类型错误分别处理。具体校验顺序以规划器和资源类型识别为准，不靠示例目录作为发布配置。

## 在组件中使用清单资产

`path` 相对组件目录。`ctx.asset(path)` 返回编译后的 URL。模型、贴图和环境在 Three 组件的异步 `mount` 内加载。接触声音由运行时安排。清单类型与扩展名要同时匹配。

| 用途 | 清单 `kind` | 调用 |
|---|---|---|
| glTF 或 GLB | `model` | `await ctx.model(ctx.asset('body.glb'))` |
| PNG、JPEG 或 WebP 底色 | `texture` | `await ctx.texture(ctx.asset('body.png'), 'albedo')` |
| HDR 或 EXR 照明 | `environment` | `await ctx.environment(ctx.asset('studio.hdr'))` |
| 接触声音 | `audio` | 在 [world.sounds](../guides/world.md#设置分屏晚入场与接触声) 填生产组件的逻辑路径，捕获后转交音轨 |

本地视频平面另按[视频与遮罩契约](../reference/contracts.md#本地媒体编译选项)传两个逻辑路径。不要把输出目录中的摘要文件名写回清单。

## 定位图形初始化与绘制失败

Three 与 Pixi 的引擎适配器创建和资源初始化归入同一个挂载承诺。日志中的 `__renderSdk:mount-failed` 指明组件、实例和根因。绘制或相机更新失败时，`__renderSdk:draw-failed` 同时给出绝对帧和局部帧，失败帧不产生成功计数。Three 实例的 `__renderSdk:graphics` 来自实际绘制上下文，设备名被浏览器隐藏时保留空值。

## 绑定着色器输入

用[页面侧 Three 适配器](../../packages/engine/compiler/src/adapters/three-page.ts)注入的 `ctx.shader({fragment, vertex, uniforms})` 创建本实例的材质。每个 uniform 以 u 开头，声明来源和类型。主题色采用 `{source:'theme.token',key:'color.accent',type:'vec3'}`，数值主题用 float。时钟来源包括 `clock.localFrame`、`clock.localSeconds`、`clock.filmSeconds`，类型为 float，可选有限 scale。相机位置用 `camera.position` 与 vec3，视图和投影矩阵用 `camera.view`、`camera.projection` 与 mat4。贴图用 `asset.texture` 与 sampler2D，texture 必须由本实例加载。详见[绑定实现](../../packages/engine/compiler/src/adapters/shader-bindings.ts)。

Three 适配器用 `light('key')` 或 `light('fill')` 创建受主题调色的方向光。创建者必须设置返回灯的 `position`，必要时设置 `target`；渲染前按两者世界位置得到方向。方向为零或非有限值时拒绝，不回落到固定灯位。`ambient` 不需要位置。

绑定世界位置时先在挂载上下文登记 `ctx.entityGroup({id:'actors', entities:[{id:'lead', object:anchor}]})`。anchor 是接触点的 Three.Object3D，绘制时须挂在当前实例场景中。材质用 `{source:'entity.data', group:'actors', type:'sampler2D'}` 读取。组内按稳定 ID 升序，一行 RGBA 浮点数据，xyz 是项目世界坐标，w 为对象及祖先可见时的 1，否则为 0。用 `texelFetch(uActors, ivec2(i, 0), 0)` 按序读取，空组返回单个全零像素。每帧在最终相机更新后、镜像绘制前更新一次，所有读取者共享。声明不合法、缺组或主题越权按实例和输入报告，跨场景实体或非有限坐标在渲染前按实体与帧号拒绝。

同一实例的受控贴图才能用于其材质。标准材质的 map 需要 albedo 通道。模型、贴图、环境、矢量层在实例释放后加载完成时停止挂载并回收资源。通过材质的 `dispose()` 注销其读取关系，最后一个读取者注销时释放实体纹理或对应镜像目标。

## 让体积和涂层共用三维噪声

在 Three 组件的 `mount` 内创建一次场。下例让展示柜里的雾随时间流动，让未展开 UV 的展品表面保留固定的涂层纹理。主题应已声明示例使用的颜色令牌。将展品放入实体场景 `solidScene`，另备一个空场景 `mistScene`。每次绘制前将 `seconds` 更新为当前样本的源时间。

```js
const api = ctx.scene3d
const field = api.noise3d({ seed: 18, size: 32, cells: 2, octaves: 3, gain: 0.5 })
subject.material = api.layeredSurface({
  field, base: { color: 'color.surface', roughness: 0.6, metalness: 0 },
  layers: [{
    color: 'color.accent', roughness: 0.22, metalness: 0.7,
    period: [1, 2, 1], offset: [0, 0, 0], threshold: [0.2, 0.7], amount: 1, wear: 0.3
  }]
})
const fog = api.volume({
  field, min: [-4, -1, -6], max: [4, 2, 0],
  period: [4, 2, 4], velocity: [0.2, 0, 0], threshold: [0.25, 0.65],
  extinction: 1.2, steps: 32, shadowSteps: 4, sun: [1, 1, 0], color: 'color.text', ambient: 0.2
})
mistScene.add(fog.mesh)
api.renderGraph({
  width, height, maxBytes: width * height * 36, output: 'image',
  passes: [
    { id: 'solid', kind: 'scene', scene: solidScene },
    {
      id: 'mist', kind: 'scene', scene: mistScene,
      reads: { depth: { pass: 'solid', channel: 'depth' } },
      prepare({ camera, inputs }) {
        fog.setFrame({ camera, depth: inputs.depth, seconds })
      }
    },
    { id: 'image', kind: 'composite', front: 'mist', back: 'solid', mode: 'over' }
  ]
})
```

[周期场](../../packages/engine/scene3d/src/environment/periodic-noise.ts)用安全整数 `seed` 生成单通道 R8 纹理。每轴 `size` 取 2 至 256 的整数，基本格数 `cells` 与层数 `octaves` 取正整数，每层频率翻倍，要求 `cells * 2 ** octaves <= size`。振幅比 `gain` 大于 0 且不超过 1。`field.sampleAt([u, v, w])` 在量化后的数据上做三线性插值，结果在 0 至 1 之间，每轴周期为 1，允许负坐标。`field.texture` 仅供读取，勿改动字节或采样设置。跨挂载借用、已释放或非法参数报 `E_NOISE_3D`。

[涂层](../../packages/engine/scene3d/src/materials/layered-surface.ts)返回 Three 的 `MeshPhysicalMaterial`。至少一层，按数组顺序覆盖。各层以变形前的局部坐标除以三轴正周期 `period`，再加归一化偏移 `offset`。阈值 `threshold` 是 0 至 1 内严格递增的两个数，控制遮罩平滑过渡。`wear` 以四倍频率的场削弱覆盖，`amount` 控制总覆盖率。底色、金属度和粗糙度共用遮罩。磨损、覆盖率及物理参数均取 0 至 1。无效层或着色器插入点缺失报 `E_LAYERED_SURFACE`。

[体积](../../packages/engine/scene3d/src/environment/medium.ts)在世界坐标 `min` 与 `max` 之间积分。边界和正周期以米计，速度以米每秒计。阈值与涂层相同，控制密度。`extinction` 是每米非负消光系数。`sun` 指向光源，不能为零。`ambient` 为 0 至 1 的环境光占比。视线步数 `steps` 为 1 至 256，自阴影步数 `shadowSteps` 为 0 至 32，取 0 关闭自阴影。每像素最多求值 `steps * (1 + shadowSteps)` 次密度。仅计算介质自身沿光线的衰减。

需要边缘渐隐的雾带时，给 `volume` 增加可选的 `layer: { thickness: 0.5, variation: 0.6, detail: 0.8, shadowDistance: 12 }`。高度按世界 Y 轴在盒内归一化。`thickness` 是 (0, 1] 范围内的基础厚度占比，`variation` 控制中心高度随场起伏的幅度，`detail` 控制细节侵蚀，二者均取 0 到 1。`shadowDistance` 为正数，以米限制介质内的采光距离。该模式在上下边界渐隐，采用固定像素偏移，每次密度求值最多读取四次纹理。省略 `layer` 时仍直接对周期场设阈值，按等分中点积分。

每次绘制体积前都要传同一透视或正交视图的普通 WebGL `DepthTexture`，禁用深度比较。深度 1 表示远裁面，镜头在盒内时从近裁面开始。体积输出线性预乘颜色，不写深度。不支持反向深度、对数深度、读写同一深度附件。无效体积、相机或深度输入报 `E_VOLUME`。挂载负责回收资源，也可先对消费者调用 `dispose()`，再释放场。体积不拥有传入的深度纹理。

### 给涂层添加自定义图案

`layeredSurface` 可接收 `pattern: {fragment, offset?, uniforms?}`。这里的字符串是可信组件代码中的 GLSL 函数。引擎处理蒙皮、实例、投影和物理光照，图案提供颜色与表面细节。

```js
const pattern = {
  uniforms: { stripe: { value: 5 } },
  fragment: `
    uniform float stripe;
    void fgPaint(inout vec3 base, inout vec3 n, inout vec3 glow, inout float visibility) {
      base *= mix(0.6, 1.0, step(0.0, sin(fgRest.y * stripe)));
    }
  `
}
```

`fgRest` 是变形前局部坐标，`fgWorld` 和 `fgNormal` 是世界位置与法线，`fgInstance` 是实例或顶点颜色，缺省为白色。图案自行决定如何使用实例颜色。输入为涂层底色、世界法线、零附加辐射与初值为 1 的可见率。引擎对物理光照乘以可见率，再叠加附加辐射。可选 `offset` 定义返回世界坐标偏移的 `vec3 fgOffset()`。它仅改变绘制位置，不更新包围盒、几何查询或默认阴影材质。有自定义图案的材质不能作为已验证的表面查询依据。

每个 uniform 使用 `{ value }` 槽位，通过修改 `value` 更新。图案和[输出滤色](compositing.md#在一个组件内合成多个三维场景)均保留内置绑定与 `fg`、`gl_` 前缀。不要另写 `main`、`#include` 或片段深度。入口或绑定错误报 `E_LAYERED_SURFACE` 或 `E_RENDER_GRAPH`。其余 GLSL 语法与类型仍由浏览器编译验证。

## 烘焙可平铺的风化材质

在 Three 组件挂载时用 [weatheredSurface](../../packages/engine/scene3d/src/materials/weathered-surface.ts) 将周期场烘焙为标准 `MeshPhysicalMaterial`。光栅与路径追踪可共用同一材质。几何需要正常展开的主 UV，每个顶点两项坐标。下例为金属外壳添加露底磨痕和浅色粉尘，使用前声明并配置三个颜色令牌。

```js
const field = ctx.scene3d.noise3d({ seed: 37, size: 48, cells: 3, octaves: 4, gain: 0.6 })
const enamel = ctx.scene3d.weatheredSurface({
  field, size: 512, repeat: [2, 1],
  base: { color: 'color.paint', roughness: 0.52, metalness: 0.1 },
  wear: { color: 'color.alloy', roughness: 0.23, metalness: 0.85, amount: 0.7 },
  dust: { color: 'color.dust', roughness: 0.93, metalness: 0, amount: 0.24 },
  micro: { color: 0.15, roughness: 0.1, normal: 0.35 },
  weathering: {
    frequency: [4, 2],
    bands: [{ axis: 'u', center: 0.27, width: 0.08, strength: 0.6 }]
  },
  wet: { amount: 0.42, roughness: 0.14, darkening: 0.4 }
})
shell.material = enamel
field.dispose() // 仅在没有其他场读取者时提前释放
```

材质的 `size` 是方形贴图的边长，取 16 至 2048 的整数，与场的体素边长相互独立。`repeat` 表示 U、V 两轴的正重复次数，省略时均为 1。低频场控制起伏，磨损在高处露出 `wear` 层，积尘随后在低处覆盖 `dust` 层。两层的 `amount` 分别控制覆盖强度。`micro` 三项分别控制高频颜色变化、粗糙度变化与切线空间法线强度。覆盖强度与物理参数均取 0 至 1。

可选的 `weathering` 在保留低频起伏的同时调整磨痕和颗粒的尺度。`frequency` 为两轴频率倍数，取不超过 `size / 2` 的正整数，省略整个选项时均为 1。可选的 `bands` 数组模拟反复摩擦形成的压痕。每条压痕沿 `axis` 指定的坐标 `u` 或 `v` 测量，中心 `center` 与强度 `strength` 取 0 至 1，总宽 `width` 取 (0, 1]，位置与宽度都相对单张贴图归一化。压痕跨周期边缘连续，相交时按最强的一条计算。压实区颜色变暗，表面磨光，积尘减少。

可选的 `wet` 为凹处和压痕添加水膜。三项均取 0 至 1。`amount` 控制从干燥到全覆盖的填充程度，`roughness` 是全覆盖区的水膜粗糙度，边缘更粗糙，`darkening` 控制底色变暗的最大比例。湿润处的微观法线趋于平坦。起伏来自纹理，不改变几何，也不会自动推断网格的朝向或接触位置。

每份干燥材质持有三张可周期平铺的 RGBA16F 贴图。颜色图存线性 RGB，物理参数图的红、绿、蓝通道分别存高度、粗糙度和金属度，法线图由跨边界的高度差生成。`wet.amount` 大于 0 时额外分配一张贴图，红、绿通道分别供 `clearcoatMap` 和 `clearcoatRoughnessMap` 读取。基础级每张占 `8 * size ** 2` 字节，光栅另生成 mip。路径追踪的 `maxTextures` 为每份独立材质预留三层或四层，图集按 `textureSize` 重采样为 RGBA8，不能保证与光栅逐像素一致。

可在同次挂载内将材质直接用于多个网格。烘焙完成后不再读取输入场。不要替换或单独释放贴图，停用所有读取者后可调用材质的 `dispose()`，或交由挂载回收。已失效或其他挂载创建的场报 `E_NOISE_3D`。参数不合法、颜色令牌无效、缺失主 UV 或材质贴图失效报 `E_WEATHERED_SURFACE`。

## 烘焙线性天空全景图

在 Three 组件的 `mount` 中调用 `ctx.scene3d.environment.sky`，给同一场景的背景、漫反射照明和镜面反射提供一张经纬全景图。下面的晴天展台把日盘直射交给单独的方向灯，环境图只保留太阳周围的光晕。

```js
const T = ctx.three
const { texture, sunDirection } = ctx.scene3d.environment.sky({
  width: 1024,
  zenith: [0.15, 0.34, 0.78],
  horizon: [1.6, 1.4, 1.1],
  horizonWidthDeg: 9,
  ground: [0.11, 0.09, 0.08],
  sun: { elevation: 35, azimuth: 70, radiusDeg: 0.27, disc: [0, 0, 0], halo: [1.5, 1.1, 0.6] },
  clouds: { seed: 54, coverage: 0.46, scale: 0.6, stretch: 2.2, azimuth: 18, color: [0.82, 0.86, 0.93], detail: 0.8 }
})
const stage = new T.Scene()
stage.background = stage.environment = texture
const sun = new T.DirectionalLight(0xffeddc, 2.8)
sun.position.fromArray(sunDirection).multiplyScalar(30)
stage.add(sun)
```

把 `stage` 交给[三维渲染图](compositing.md#在一个组件内合成多个三维场景)。已有 `ctx.environment` 加载清单中的外部环境图，`ctx.scene3d.environment.sky` 则在挂载时从参数生成。它不添加灯光或场景几何。若日盘也要参与环境照明，可直接用 `disc` 给出辐射值，注意不要再用方向灯重复计算同一束直射光。

| 输入 | 约束和含义 |
| --- | --- |
| `width` | 128 至 2048 的偶数，图高为宽的一半。宽度 2048 时 RGBA16F 基础图占 16 MiB，宿主和采样器的派生资源另计 |
| `zenith`、`horizon`、`ground` | 天顶、地平线和下半球颜色。这里所有颜色都用非负线性 RGB 三元组，可超过 1。输入及合成结果必须能存入半精度浮点数 |
| `horizonWidthDeg` | 可选，取 (0, 90] 度。地平线颜色的权重随高度角按高斯曲线衰减，在该角度与天顶各占一半。省略时沿用按视线仰角正弦值指数衰减的渐变 |
| `sun` | `elevation` 是 −90 至 90 度的高度角，`azimuth` 从 +Z 朝 +X 计，`radiusDeg` 取 (0, 90] 度。`disc` 和 `halo` 分别控制日盘与周边光晕。返回的 `sunDirection` 是从原点指向太阳的单位向量 |
| `clouds` | 可省略。整数种子 `seed` 决定云形，`coverage` 取 0 至 1，0 表示无云。`scale` 是投影频率，取 (0, 128]，值越大云纹越细。`stretch` 沿 `azimuth` 指定的方位拉伸，最小为 1。`color` 给出云层颜色 |
| `clouds.detail` | 细云混合量，取 0 至 1，省略或 0 保留原云形。1 使用多尺度扰动形成云团、细丝和透光边缘，按局部密度计算透光率。中间值在线性空间混合两种结果 |

细云增加挂载期的噪声采样，烘焙结果仍为一张全景图。远处云纹受全景纹素大小限制，烘焙会按投影面积削弱高频。需要更清晰的薄云时，先提高 `width`，再调 `scale` 和 `coverage`。同一覆盖参数下两种云形的可见面积可能不同。

云纹按方向投影到固定全景图，移动相机不会产生近景云的视差，也不会自动改变方向灯亮度。需要空间厚度时另用[体积介质](#让体积和涂层共用三维噪声)。不支持的角度、颜色、分辨率或云参数报 `E_SKY`。宿主在卸载时释放纹理，提前调用 `texture.dispose()` 前应先解除所有场景引用。

[返回文档目录](../README.md)
