# FrameGantry SDK 1.0

本文件随包安装，描述 **qpa/1.1.0 装配契约** 这一个入口。引擎事实（阶段、求解级别、原子目录、字段与空值口径）以包内运行时生成的 `DESCRIBE.json` 为准（由 `describe()` 的同一份数据导出），本文不复制它。

## 入口

- `framegantry preflight --assembly <file.json> [--quality <file.json>] [--out <dir>] [--json]` 编译并检查输入、组件和资源，尚未运行的模块保留缺证据状态。
- `framegantry render --assembly <file.json> [--quality <file.json>] [--check] [--format png-sequence|mp4] [--out <dir>] [--json]` 默认核对组件与帧，`--check` 执行输入、环境、页面就绪、帧捕获和输出检查。纯 PNG 无封装媒体、无音轨时相应检查返回 `not-implemented`。有音轨的 MP4 以 48000 Hz 编码，允许使用 44100 Hz 等其他采样率的源文件。
- SDK 用 `compileAssembly(doc, { ...options, quality })` 编译，`runAssembly(compiled, { check: true, format: 'mp4' })` 执行。读取 `verdicts` 查看逐项结果。`framesDir` 指向最终帧，`outFile` 指向 MP4。`auditPublication(ctx)` 另行检查发布证据，开发渲染不授予发布资格。
- 每次 `runAssembly` 在输出目录写入 `fingerprint.json` 与 `verdicts.json`。预检和渲染指纹分别标注 `preflight` 和 `render`，状态为 `unverified`。缺失的机器、字体及资产变体等证据不能按空值补齐。传入未声明的运行选项、非法格式或非布尔检查开关时抛出 `QualityError`，错误码为 11。发布审计使用 `compileAssembly` 返回的 `bundleInputs`（传给 `publish.bundleInputs`）和 `runAssembly` 返回的 `capture` 捕获摘要。
- 底层调用可用 `renderArtifact`、`buildHyperframesArgv`、`loadTheme`。`inspectFilm`、`describe`、`checkDoc` 用于诊断和查询。错误类型包括 `SdkError`、`RefuseError`、`InternalError` 和 `QualityError`。
- 退出码 0 表示帮助或体检完成，10 表示阻断，11 表示拒绝装配，12 表示不可标合格，13 表示成片不可解码，20 表示用法错误。

## 核对队形路径的间距

组件挂载时可给 `ctx.primitives.prepareFormation` 传可选的 `minSeparation`，单位与队形位置的坐标单位相同。它必须是正有限数，否则拒绝（`E_COLLECTIVE_CLEARANCE`）。省略时不检查间距，不返回 `clearance`。

指定后，`clearance.window` 是从队形开始到最后一个目标期限的闭区间；已先抵达的个体在剩余时段保持原地。检查覆盖原样输出的连续队形路径，不更换分配、不推迟期限、不增加避让运动。`clearance.deadlines` 按个体记录目标、期限与到点距离误差；`clearance.issues` 单列无法满足或不能证明满足最小间距的个体对，每条给出缺口上下界 `deficit`。有已证实的正缺口时为 `violated`；在误差或计算预算内仍无法证明时为 `uncertain`，不能当作通过。整次核对达到工作量或报告大小上限时，`clearance.coverage` 为 `budget-exhausted`，未列出的个体对不能视为已通过。只有 `coverage` 为 `complete` 且没有问题时才证明整组满足间距。期限为零误差不意味着路径符合间距。

## 硬件与分段捕获

WebGL 任务默认使用浏览器硬件渲染。宿主回落到软件、渲染器冲突或无法确认所需设备时抛出 `E_CAPTURE_GRAPHICS`。查看产物目录内的宿主日志、`__renderSdk:graphics` 和实际启动行。纯 DOM 不要求创建 WebGL 上下文。

`buildHyperframesArgv` 和 `renderArtifact` 固定捕获 PNG 序列。传入 `backend`、`format`、`browserGpu`、`gpuMode` 或 `rasterBackend` 将触发 `E_CAPTURE_OPTION`。如需编码 MP4，请将 `format` 传给 `runAssembly`。`renderArtifact` 的 `captureBackend` 只能为 `alpha` 或 `opaque`，用于指定透明通道限制。

`framegantry render --assembly scene.json --segment-frames 120 --resume --total-timeout-ms 300000 --stall-gap-ms 45000 --out out/film --json` 按可用边界分段。SDK 的 `runAssembly` 对应选项为 `segmentFrames`、`resume`、`totalTimeoutMs`、`stallGapMs`。数值必须是正安全整数。只有多段任务可以请求续渲。复用同一输出目录且指定续渲时，`reusedSegments` 返回实际复用的段号。未设置续渲时重新捕获。

总预算由所有捕获共享，排队计入总时限。停滞时限只核对各进程实际执行中的进展。进程异常时读取 `E_ASSEMBLY_CAPTURE` 携带的 `exitCode`、`signal`、`killed`、`segment` 与 `logPath`。未启动的进程没有退出状态。

## 搭建可复用的三维场景

安装包根目录的 `examples/scenery` 是独立项目。把整个目录复制到工作区，保留 `components/shots` 下的组件，进入复制后的目录并运行以下命令。两个镜头均为 1920 × 1080、24 fps、72 帧，正常开发渲染退出码为 12。

```bash
framegantry render --assembly pool.json --out out/pool --total-timeout-ms 180000 --check --format mp4 --json
framegantry render --assembly gallery.json --out out/gallery --check --format mp4 --json
```

同一目录下可通过 SDK 运行。项目根决定自定义组件的查找位置，基础主题由随包主题补齐。

```js
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileAssembly, loadTheme, runAssembly } from '@framegantry/sdk'

const root = process.cwd()
const doc = JSON.parse(readFileSync('pool.json', 'utf8'))
const themeId = doc.theme.base
const compiled = await compileAssembly(doc, {
  root,
  outDir: resolve('out/pool'),
  themeId,
  theme: loadTheme(root, themeId)
})
const result = await runAssembly(compiled, { check: true, format: 'mp4', totalTimeoutMs: 180000 })
console.log(result.exitCode, result.frames, result.outFile)
```

`geo.array` 和舞台阵列都需要正整数 `count`。线性阵列（默认）必须提供三维 `step`，环形阵列可以直接填 `{"kind":"ring","count":8,"radius":2}`。半径必须大于零。

### 按镜头声明三维场景

在 Three 组件中调用 `el.take = ctx.scene3d.direct(ctx, shot)`。在 `drawAt({el, clock})` 中只调用 `el.take.setFrame(clock)`。实例起点为第 0 帧，`ctx.frames` 是该实例持续帧数，范围为左闭右开。可直接跳转到任意有效帧或子帧，越界抛出 `E_SHOT_FRAME`。实例的帧率、主题与随机种子均由宿主提供。使用大厅、平台或演员时，清单应声明 `randomness.usesSeed`。

| shot 配置 | 作者提供的内容 | 引擎计算 |
|---|---|---|
| camera、sky | 必填。固定机位传 position、lookAt，路径传 points、lookAt 和 ease。天空传渐变色 token 与 sun 的 elevation、azimuth（度） | 机位插值、雾、主光、阴影与水面高光。路径在最后一帧到达终点 |
| samples | 可选。泳馆请求 4，省略即不启用 MSAA | 宿主在主场景的半浮点颜色和深度附件上启用相同采样数。不支持时报 `E_SCENE_MSAA`，不会切换到软件 |
| hall、platforms | 大厅跨度、进深、开间和楼层高度。平台顶面中心 center、水平尺寸 size、支撑底高 base，可附栏杆、楼梯和滑道 | 屋架、天窗、装饰、看台、木板、支撑与静态合批 |
| cast | spectators 传起止点、人数、朝向（弧度）、横向离散距离 spread 和步行比例 walk。swimmers 传泳姿与起止点。dives 传起跳帧、位置和初速度（米每秒） | 关节运动、分组实例化、泳道尾迹与手部触水时间。只有显式水上动作或喷溅需要 water，缺少时报告 `E_DOMAIN_WATER_NO_SURFACE`；陆地表演不需要 water |
| water、spray | 水位、尺寸、波幅、波长、必填正有限角速度 `angularSpeed`（弧度/秒）、分段数和可选平面反射。喷溅传每次粒子数和半径 | 水面网格每轴 8 至 256 段。`level` 仍是静水基准面，可用 `amplitude: 0` 关闭基础波幅。相位 = 局部秒 × 角速度，因此 buildScene 必须传宿主项目时钟。泡沫、水滴、扩散波共用入水事件，`el.take.impacts` 可查事件 |
| pieces | 材质字典、构件组 groups、可选 floor。组内用 repeat 声明数量与步长，用 from、to、spin（弧度/秒）声明组位移和角速度 | 生成重复几何，按项目时钟求组变换，按进度求地面倒影 |

在组件的 `scene3d.direct` 调用中，`cast.gait.landingGroups` 可选，仅接受当前镜头已有的具名 `pieces.groups` 箱体组 ID，例如 `['bridge']`。选中的组必须只含箱体，可用不同箱体做桥面和台阶。没有列入的布景不参加步态射线；省略时只查询原有地形。每次 `feet` 的 `ground` 落脚阶段开始，按射线起点到实际表面三角形的世界距离，选择最近朝上的面；桥下起点不能吸到桥面。命中运动箱体时，脚点与法线留在该组局部坐标，随后跟随组的源秒位移和旋转，抬脚才解除。既有 `support` 命名锚点模式不变；未知或非箱体组报 `E_TERRAIN_GAIT_SUPPORT`，未命中报 `E_TERRAIN_GAIT_MISS`。已锁住的真实表面被移除、隐藏或改变几何时拒绝继续读取，不使用上次落脚点。不新增装配 JSON 或 CLI 字段。

完整字段组合见随包的 `examples/scenery/components/shots/pool/src/index.ts` 和 `gallery/src/index.ts`。前者开启 4 倍多重采样，后者使用独立布景与移动雕塑。额外点光源通过 lights 指定，颜色和强度读取 light.fill 主题项。

使用 `opts.scene3d.buildScene` 的路径相机可在同一 SceneDoc 声明具名曲线，以 `rail.curveId` 引用并选取一段弧长。闭合、张力与局部／世界距离规则见[场景模型指南](../../../../doc/authoring/models.md)，不属于装配相机的 `camera.plan`。

同一 SceneDoc 的首个 `type: "sun"` 灯可指定日照开口，例如 `{ id: "sun", type: "sun", daylight: { opening: { min: [-0.35, 2, -0.5], max: [0.35, 2, 0.5] }, receiver: { min: [-2.6, 0, -1.65], max: [2.6, 0, 1.65], normal: [0, 1, 0] } } }`。两个矩形都以场景坐标（米）声明：恰好一轴的 `min/max` 相等，其余两轴严格递增，`normal` 垂直于受光矩形并朝向受光的一面。接收面须有实际已挂载、能接收阴影的不透明三角网格：面朝光，且与声明平面共面，并在开口投影内有正面积交叠。开口须完整位于受光范围的光路上游。只碰到包围盒不算；不接受蒙皮、实例化网格或自定义变形材质作为受光证明。声明不会替作者创建地板或墙。光向只取 `sky.sun`，与 `direction`、`shadow: false` 或第二盏太阳光上的开口互斥。同一 Three 画布只支持一处日照开口。只遮挡穿不过开口的直接日光，不修改环境光和其他灯。空矩形、入射完全错开、缺挂载接收面或阴影通道不可用分别具名拒绝，不回落到固定光位。未声明 `daylight` 按原 SceneDoc 行为出片；不改装配格式。

Three 组件可在 `mount` 把本实例已挂载的一件刚性网格交给棚拍布光。引擎按实际绘制范围及主摄影机的右／上／朝镜头方向计算位置和角色，镜面使用同一份灯光。比如：

```ts
opts.scene.add(product)
opts.studioLighting({
  subject: product,
  keyDirection: [3, 4, 5],
  sourceRange: [3, 7],
  fillRatio: 0.4,
  rimRatio: 0.22
})
```

`keyDirection` 是从主体指向主光的主视图坐标方向，须有非零横向分量及正向镜头分量；补光在对侧、轮廓光在后侧。`sourceRange` 是灯位距主体中心的闭区间（米），位置须在主体范围外，不改变方向光的距离衰减规则。主光用主题主光强度和颜色，补光与轮廓光强度由主光乘各自比例；补光使用主题补光颜色，轮廓光使用主题主光颜色。省略或传 0 不创建该灯。按实际遮挡体及接收面拟合主光阴影。无有效主体、灯位范围不足、重复声明或与同一挂载的手设主／补光混用会拒绝，不沿用旧灯位。可仍使用环境光。只接受本挂载有原生受光材质的一件刚性网格，拒绝蒙皮、多材质、实例化或自定义顶点变形，不改装配 JSON；未声明时不创建棚拍灯。随包的 `examples/scenery/studio-lighting.json` 展示移动雕塑的完整出片入口。

Three 组件在 `mount(el, opts)` 读取 `opts.scene3d`。几何和灯光只创建一次，在 `drawAt(ctx)` 按局部帧更新变换，最终摄影机和绘制由宿主控制。

| 任务 | 接口与约束 |
| --- | --- |
| 组装建筑 | 用 `const parts = opts.scene3d.structure()` 建组。调用 `parts.box(center, size, material)`、`parts.beam(from, to, [width, depth], material)`、`parts.place(geometry, material, center)` 添加零件。用 `opts.scene.add(parts.build())` 一次挂载。放在同组的静态件可合批，移动对象单独建组。 |
| 栏杆与踏步 | `parts.rail(path, height, spacing, width, material, closed)` 按弧长均分立柱并保留扶手折点。闭合路径不重复接头。`parts.stairs(from, to, width, count, material)` 使用首尾高差和水平距离确定每级尺寸。 |
| 表面与人物 | `surface({kind, color, seed, scale, wear})` 的颜色来自主题 token。支持木、金属、玻璃、布料和石材。`ctx.scene3d.character.crowd(actors)` 返回 `root` 和 `setTime(seconds)`，支持站、坐和按路径行走。 |
| 入水与尾迹 | `waterTrack(subjectId, partId, surfaceId, keys, level, fps)` 的 `keys` 为按帧递增的 `{frame, position}` 数组。`at(frame)` 求接触点，`entries` 是入水事件，时间为秒、速度为相对表面速度；`wake(intervalFrames, depth)` 取尾迹。用 `source = track.contactSource(opts.instancePath)` 绑定来源，传入 `buildScene(doc, {clock: ctx.clock, waveSources: [{contacts: track.entries, wakes, source}]})`，多条轨迹分别成组。恢复序列化事件时同时保存来源 `version`，以同一完整轨迹和实例路径执行 `track.bindContactSource(instancePath, version)`，版本不符拒绝。尾迹具有独立发射序号，不是新接触。 |
| 水花 | `spray([{contacts, source}], fps, count, radius, material)` 返回 `root` 和 `setFrame(frame)`。来源查询区分初始浸没与新冲击，缺失或不匹配时拒绝；粒子使用解析弹道，可直接定位任意帧。 |
| 抛光地面 | `polishedFloor(id, [width, depth], token)` 返回水平网格。反射标识在实例内唯一，采样宿主提供的平面反射和主题色。展廊只使用该表面，无需水体或事件。 |

泳馆示例用自定义关节和指尖轨迹描述俯冲，用 `opts.entityGroup` 登记泳客并把组名交给 `buildScene` 的 `interactionGroup`。接触检测使用静水面，水波、倒影与水花均为近似效果。展廊更改梁架端点、材质和运镜，移动雕塑保留独立变换。两套示例的颜色采样位置以像素计，改画幅时应核对清单内的采样矩形。

## 生成二维部件静帧

`illustrate(design)` 同步返回 PNG。独立入口 `@framegantry/sdk/illustrate` 不加载 Three、装配编译或浏览器。SDK 根入口导出同一函数。组件在挂载期使用 `authoring.solve.illustrate(pixi, design)`，一次提交求解后的纹理。标准组件 `atom.part-pattern` 从画框、主题和实例种子构建设计，共用同一套几何、材质与投影计算。

独立 PNG 与组件挂载共用可选的 `design.sampling`。它只为显式列出的非文字区域绘制样本，省略时输出不变。区域 ID 必须唯一；点位按有效面积分配并以 ID 补齐整数份额，不读取已绘制文字或整张图的像素。指定 `count` 或 `density` 之一（密度是每平方画布像素的点数）：

```ts
const sampling = {
  count: 24,
  regions: [
    { id: 'cutout', kind: 'outline', fillRule: 'evenodd', rings: [
      [[4, 4], [56, 4], [56, 48], [4, 48]],
      [[16, 16], [44, 16], [44, 36], [16, 36]]
    ] }
  ]
} as const
```

轮廓环在画布坐标中隐式闭合，`nonzero` 按方向求填充。覆盖区域用 `kind: 'coverage'`，声明网格 `width`、`height`、`origin`、`scale`（每画布像素的采样数）、行优先字节数组 `samples`、来源 `source`（`measured` 或 `outline-rasterized`）和非空 `errorNote`；像素覆盖不被解释为精确轮廓。区域必须在画布内；计数、总输入规模及轮廓交点求解工作量均以画布像素数为限。样本使用 `highlight` 色，画为前景单像素，同一像素上的点合为一个像素；点数不等同于可数像素数。若点集无法分配，或量化后的像素中心落在本区域之外（例如过窄的次像素边界），具名拒绝；不扩大覆盖、不默默回落到矩形。此选项不改装配文件格式。


```js
import { illustrate } from '@framegantry/sdk/illustrate'

const png = illustrate({
  width: 640, height: 420, seed: 42, background: '#f6f3ea',
  colors: { primary: '#208780', warning: '#e18a40' },
  slots: {
    linkages: [{ id: 'frame', root: [0.28, 0.65], segments: [
      { id: 'base', length: 0.31, angle: -48 },
      { id: 'beam', parent: 'base', length: 0.36, angle: 69 }
    ] }],
    surfaceGroups: [
      { id: 'post', link: { chain: 'frame', segment: 'base' }, profile: [0.5, 0.5] },
      { id: 'bar', link: { chain: 'frame', segment: 'beam', join: 'round' }, profile: [0.5, 0.5] },
      { id: 'trim', attach: { group: 'bar', at: 0.2, repeat: 4, until: 0.8, clip: true },
        lift: 0.01, length: 0.08, width: 0.04, partTurn: 55, material: 'warning' }
    ]
  }
})
```

| 设计参数 | 用法 |
|---|---|
| `width`、`height`、`slots` | 必填。宽高为正整数像素。部件声明与[装配二维部件图案](#装配二维部件图案)相同。省去 `surfaceGroups` 时使用普通分布 |
| `seed`、`colors`、`background` | 种子是 0 至 4294967295 的整数，默认 0。可按需覆盖 primary、secondary、positive、warning、neutral、highlight，色值为 #rrggbb。背景默认透明 |
| `quality`、`finish` | 默认 adaptive，按块自适应。fine 固定采样，两者边长上限 4096。standard 上限 2048。输出处理可选 cel（默认）、print、comic。槽内 finish 控制部件表面 |
| `ripple` | 可选局部扰动。mask 是至少三个像素点的多边形，direction 是非零二维方向，strength 在 0 到 1。只影响蒙版内已有颜色 |

旧的人物词表和 `figure.*` 求解器已删除。没有自动转换。作者提供部件比例、连接关系、目标及材质，不接收参考图、最终轮廓、逐像素数据或绘制回调。无效设计报 `E_AUTHORING_ILLUSTRATION`，部件约束失败报 `E_AUTHORING_PART_PATTERN`，错误带字段路径。静帧不证明连续动作质量。

通过 `describe('linkage').namespaces` 查询建链、正解、逆解和附着。以 SDK 包根为起点，读取各项 `examples[0]` 目录中的 `call.json`，按完整名称（如 `linkage.ik`）取出示例参数。四个示例共用一组杆长和目标点。

装配捕获时，即使未启用检查，`runAssembly` 和 `renderArtifact` 收到宿主的挂载失败记录也会抛出 `E_COMPONENT_MOUNT`。读取 `error.logPath` 查原始日志，完整的 `error.cause` 含 `instance`、`component`、`code`（无原始码时为 null）和 `message`。仅有聚合就绪失败时抛出 `E_PAGE_READY`，原因是失败列表。日志被截断时保留原因原文。捕获日志缺失不能证明页面成功就绪。

宿主就绪后才调用组件绘制。捕获时组件 `drawAt` 或矢量绘制抛错，SDK 收到对应日志会抛出 `E_COMPONENT_DRAW`。例如在 `catch` 中检查 `error.code === 'E_COMPONENT_DRAW'`，从 `error.cause.frame` 读取全片帧，从 `error.cause.localFrame` 读取实例局部帧。其余字段与挂载失败相同。

完整检查执行画面扫描后，输出目录的 `validate-scan.ndjson` 每行对应一帧。用零基帧号加一定位行，检查 `diffPrev`（RGB 绝对差均值）和 `diffRms`（均方根）。G19 通过记录中的 `localized` 与 `motion` 分别列出局部强变化和镜内连续运动。

## 根的顺序与合并规则

**工程根 = 当前工作目录（`process.cwd()`），不是装配图文件所在目录**。

一个组件 id 只从一处取用，不合并、不覆盖：

1. 工程根的 `components/`（如存在）——与随包根同 id 时以工程根为准。
2. 随包根 `node_modules/@framegantry/sdk/components`。
3. 装配图 `roots.extras`（相对工程根解析；必须落在工程根内部，否则 `E_ASM_ROOT_OUTSIDE`）是**补充层**，只提供上面两处都没有的 id。同一 id 在额外根与工程根/随包根同时出现即 `E_ASM_ROOT_CONFLICT`（不是覆盖）；两个额外根同时提供同一 id、或同一根里出现两份同 id，也各自拒绝。

装配图不在当前工作目录时，组件不会从装配图旁边找：请在工程根目录运行，或把装配图移到工程根，或把项目组件根写进 `roots.extras`（同样必须在工程根内）。3D/游戏/主题不改变上述顺序。

## 组件表达

- 一个节点 = `{ path, component:{id,version}, stage, slots?, resultRefs?, children?, startFrame?, durationFrames?, rect? }`；`path` 在树内唯一。
- `slots` 键必须在该组件清单 `inputs` 里；类型/范围在声明期拒绝（未知键不静默忽略）。
- `resultRefs` 可选，以消费方名称映射 `{instancePath, objectId, resultName}`；它只声明跨实例来源，不代表资源已经绑定或采样可用。被引用组件以随源码的 `src/domain-results.json` 声明 `outputs`（结果名映射 `{kind, objectIds?}`），消费组件以同名文件声明 `inputs`（本地名称映射 `{kind, required}`）。省略 `objectIds` 表示具体对象由挂载时的资产或数据确定；结果名、类型及实例间静态时间覆盖在编译时检查。组件在 mount 用 `opts.results.bind(name, kind, space, required)` 声明消费，逐帧用 `ctx.results.read(name)` 读取同一全片时刻的只读结果，投影的 `seconds` 为来源实例起点起算的局部秒；未消费的声明和显式引用不存在的对象在首帧前拒绝。可选输入未指定来源或来源暂时不活动时返回 `null`，标注应隐藏。当前支持 `screenProjection`/`screen` 与 `attachPoint`/`local`。`direct` 的游泳与跳水角色公开 `screen` 投影；`point` 为空或 `clip` 不是 `inside` 时应显式隐藏标注，不能使用上一帧位置。
- `children` 只用于清单声明了容器的组件；实例路径按树位置规范化。

## 帧、时间与坐标

- `composition.durationFrames` 是绝对帧数；`fps` 唯一来源是计划。
- 实例 `startFrame` 是绝对帧起点，`durationFrames` 是长度；镜头的 `from/to` 是绝对帧闭区间（响应窗口同为闭区间）。
- 组件 `ctx.frameIndex` 是**实例内**偏移；`filmTime` 是绝对秒。
- 坐标单位：DOM 为合成画幅像素；three 为声明场景单位（`scale.unit` 只是标签，不做米制换算）。

## 资产与主题

- 资产由 `manifest.assets[].path` 声明，`ctx.asset(logicalPath)` 取用；未声明即拒绝。对已取得的骨架，组件可用 `opts.scene3d.bindings.bindSkeletonBone(instancePath, anchor, skeleton, boneName, asset)` 按资产映射绑定局部骨骼；缺失或重名时分别报错，不从场景树猜测替代对象。
- 外观只来自主题 token；SDK 不向组件暴露宿主元素或作者 raw，DOM 内容只能经 `ctx.dom` 声明：`tree`（**dom.declared-tree** 原子，声明式元素树，叶子可取 `div/span/strong` 与 `svg/circle/line/path/polyline/rect/text`，带封闭的 style/attrs 白名单与 `samplePath(d)` 纯数学弧长采样（不读 DOM 布局）），`box`/`text` 是它的两条便捷糖；three/pixi 仍经 `opts.three` / `opts.pixi`。
- 像素算子组件（栅格原子、粒子/精灵这类自画像素的 shot）不自己建画布：`ctx.pixi.texture({ width, height, x, y })`（**pixi.texture-source** 原子）由引擎持有画布/纹理/精灵与最近邻采样，组件只把一帧 rgba 缓冲交给 `commit(frame)`；尺寸或缓冲长度不符显式失败。 用 `ctx.raster.crop(image, { x, y, w, h })` 可按整数像素复制图内的非空矩形，保留 RGBA，不做重采样；分数或越界裁剪报 `E_RASTER_RECT`。
- 这条入口是**只上传、不取图**：返回对象只有 `{ width, height, commit, dispose }`，没有 canvas、没有 2D/WebGL 上下文、没有采样模式开关。
- `commit(image)` **只接受 `ctx.raster` 签发的图**：图像缓冲在引擎私有 WeakMap 里，`image.data` 是只读快照（写它不会回写）；结构相同但非引擎生成的 `{data,width,height}` 会被拒（`E_PIXI_TEXTURE_NOT_ENGINE_IMAGE`）。因此像素只能经 `ctx.raster` 的算子（几何、色阶、抖动、扫描线、曲率）产出，纹理源只负责上传。
- CRT 曲率（**raster.crt** 的几何层）：`ctx.raster.crtCurvature(img, { curvature })`。`curvature = 1` 是中性（逐字节不变），`> 1` 是桶形鼓起（强度 = curvature − 1），`< 1` 按中性处理；采样越界按边缘外扩，只写面板内部。`atom.crt` 的 `curvature` 槽位可覆盖主题令牌 `raster.crt.curvature`。
- 主题来自 `components/themes/<id>`；覆盖只接受 token 名。

## 矢量层和逐帧采样

在 DOM 组件的 `mount(state, opts)` 中声明沿折线移动的标记。主题和组件清单都要提供 `color.accent`，实例长度至少两帧。

```js
opts.dom.vectorLayer({
  width: 320,
  height: 180,
  holdSeconds: 0,
  atoms: [{
    kind: 'marker',
    points: [[20, 90], [60, 90], [300, 90]],
    radius: 6,
    fill: { kind: 'solid', token: 'color.accent' }
  }]
})
```

Pixi 使用 `await opts.pixi.vectorLayer(spec)`，three 使用 `await opts.vectorLayer(spec)`。DOM 按容器等比居中，Pixi 的位置是左上角，three 的位置是平面中心。三种入口都支持多轮廓 path、arc、命名面板间的 route、沿弧长的 marker 和 particles。可用 `clip: [x,y,w,h]` 裁剪，或用 `mask` 声明另一组原子，以其合成 alpha 作用于本层。裁剪按各自矢量层的局部坐标与输出范围相交；没有交集时本层透明，不影响相邻层。遮罩和内容共享粒子预算。时钟由宿主根据实例起点和帧率提供，跳帧时重新计算。三维体积与遮挡仅支持显式世界盒。

## 局部图层效果

随包示例 `examples/scenery/ordered-layer-effects.json` 展示四种输出的同一组局部效果。效果写在组件代码中，不写入装配 JSON。数组就是执行顺序；坐标是所选原生图层的左上角像素坐标，不是世界坐标。省略或传空数组保持原画面，不创建效果中间目标。

```js
const effects = [
  { kind: 'crop', rect: [20, 12, 80, 48] },
  { kind: 'blur', footprintPx: 4 }
]
```

裁剪使用非空整数半开矩形，裁剪后的区域一直约束本链。先裁再模糊不会读被裁去的像素；先模糊再裁剪，区域内可以看到由邻近像素贡献的柔边。模糊足迹是双轴各自的最大整数像素读距；颜色按线性光的预乘透明度混合。泛光使用 `{ kind: 'glow', footprintPx: 4, gain: 1 }`，只读当前图层显式声明的发光来源，不从亮色或邻层猜遮罩。

| 原生来源 | 调用方式 | 发光数据 |
| --- | --- | --- |
| 矢量原子 | `opts.dom.vectorLayer({ width, height, atoms, effects })`；Pixi/Three 的矢量装配也可声明同样的属性 | 同一矢量声明的 `emissive` 原子列表，和内容、遮罩同坐标 |
| 受控栅格 | `ctx.raster.effects(image, effects, emissiveImage)` 返回 `{ x, y, image }`；空裁剪得到 `image: null` | 当前挂载签发、与底图同尺寸的图像 |
| Pixi 原生纹理 | `ctx.pixi.texture({ width, height, x, y, effects })`，每次 `commit(image, { emissive })` | 当前挂载签发、和这次底图同时提交的同尺寸图像；未用泛光时不传 |
| Three 合成图层 | 在 `mount` 中调用一次 `opts.layerEffects(effects, { emissive: [mesh] })`，不需要泛光则省略第二个参数 | 当前场景实际采用的显式网格及其自发光材质 |

输入不可读、来源不属当前挂载、超原生目标范围或缺来源时报 `E_DOMAIN_LAYER_EFFECT`；不会给普通 DOM 截图作为替代。独立的原生栅格／矢量表面和 Three 视口仍是最外层的输出裁界，应给边缘柔化留出相应透明留白。Pixi 的受控纹理可在所布置的目标内部向外扩边。Three 的局部链在本场景合成后处理，不支持以该图层作为不透明快门合成的输入，也不充当几何遮挡见证。

## 曝光后叠字幕和界面

需要让字幕避开快门曝光时，在 `compileAssembly` 选项传 `subframe: true` 和 `displayReferenceInstances: ['caption']`，其中 `caption` 是装配中明确存在的 DOM 实例路径。再通过 `renderArtifact(artifact, plan, { ...captureOptions, exposure })` 执行快门采样并读取 `finalFrames`。这是 SDK 编译选项，不是装配 JSON 字段；没有启用曝光时绘制方式保持不变。 同一 `renderArtifact` 可同时指定连续的技术分段与曝光；`resume: true` 只复用原始捕获和曝光序列均已验证的完整段，技术分段不截断快门。

显示参考只取输出帧自己的时刻，不参与场景遮挡或场景调色。建议字幕用 `authoring.solve.typography` 与 `dom.vectorLayer` 输出已有的字体轮廓。不支持普通 HTML 文本和未经验证的复杂覆盖效果。不存在、重复、非 DOM 的路径，跨组结果引用和字幕写场景铺底会报告 `E_EXPOSURE_DISPLAY_REFERENCE`；依赖分别捕获的层组 LUT 与曝光混用仍按 `E_EXPOSURE_LAYER_ORDER` 拒绝。

曝光对同一次快门采样先做同一场景的可见性和合成，再用现有 `workers` 上限按独立像素行归并，任一时刻只保留一份待归并样本。小画幅直接走标量路径，两者的样本次序相同。合成目录的 `exposure-execution.json` 区分捕获、解码和累加时间以及明确持有的像素字节；受支持的 Three 读回日志区分命令提交、已知设备完成和可读时间，这些是宿主观测而不是 GPU 硬件计时。输入依然是已量化的 sRGB8，不把提高分辨率或累加精度称为无损 HDR、体积或折射支持。

## 本地交互预览

装配中已有 `shot.sprite-runner` 时，可编译一份独立的键盘预览页：

```js
const compiled = await compileAssembly(doc, {
  ...options,
  localPreviewInstance: 'shots/runner'
})
console.log(compiled.localPreviewEntry)
```

使用装配中的完整实例路径，且帧率须为整数。不满足条件时会报 `E_LOCAL_PREVIEW`。在浏览器打开返回的本地页面，并保留旁边编译出的资源目录。点击 Play 后用左右方向键移动、空格跳跃；Pause 暂停，Stop 解除按键监听。Save input receipt 下载本轮输入记录。成片仍从 `artifact.entry` 捕获，未传此选项时不生成预览页。

精灵预览可点选画面中的角色或传送带工件。Reverse view 改变已提交画面的观察方向，不改物理时钟、物件身份和它的局部坐标；点选记录包含所见视图的版次，在实际采用步核对物件仍属同一代。没有可证明的画面、点中空白、对象重生或暂停时不会补猜。仅有画面或点选记录不能续演；保存的重启点绑定所选实例可达的计算依赖和已采用输入，不保存点选和画面。仅改独立字幕不会改变同一项目的重开资格；改变该实例声明的规则、其读取的资源版本或相连实例会拒绝旧重启点。重开重演输入，不宣称移植上次浏览器内结果；旧格式不会自动升级。

在该组件的 `slots.rules` 最多声明 16 条有限规则；不提供即不结算。每条必须有唯一 `id`、目标 `target`、布尔值 `value`，以及三个触发器之一：`lineX` 越线、`jumpBeforeX` 线前起跳，或 `enter: { body: 'conveyor-part', area: { x, y, width, height } }` 物体完全进入区域；主体可选 `conveyor-part` 或 `player`。目标限 `gatePassed`、`permit`、`certifiedPass` 和 `partInside`；`requires` 可读取其中一个前态为真的目标，`reset: 'lap'` 按圈重新结算。同一时刻的冲突写入会拒绝整步，不允许脚本。越线规则可明确声明 `effect: 'lock-motion'`：在本步首个进入处锁定该角色的横向位置，丢弃不再能到达的后续触发，锁定持有者、分段运动和规则一起提交。相同位置有两个同时请求锁定的规则时整步失败；圈内锁在换圈释放。这里仅支持这个局部预览的横向约束，不是通用关节或任意脚本。

## 读取输出

`renderArtifact` 返回的 `first.frames` 是原始捕获，`finalFrames.dir` 是最终序列目录。曝光启用时，`segments[].dir` 指向曝光合成帧，段首尾摘要与该目录内的 PNG 字节对应；若之后再做全片调色，最终结果仍从 `finalFrames.dir` 读取。 普通分段续渲复用已验完整段时，仍返回同一组段首尾摘要。CLI 使用 `render --assembly ... --json` 返回的 `framesDir`。不要拼接固定的合成目录名。层组 LUT 只修改指定层的 RGB，按宿主顺序合成后再应用全片 LUT。涉及 DOM 或 Pixi 的层组及全片 LUT 必须声明 `includesDisplayReference: true`。捕获成功仍返回 12。

主题声明的字体相对该主题目录解析，工程主题整体优先。浏览器负责文本成形与换行，声明字体缺字会报告 `E_FONT_GLYPH_MISSING`。HTML 盒尺寸使用样式，SVG 几何属性只适用于对应的图元。

## 装配二维部件图案

取景与造型独立。可选 `slots.fitPadding` 为画幅短边的 0 至 0.45 倍。设置后，插画组合阶段用可见部件投影后的基础轮廓等比取景，可放大或缩小。裁剪前的完整基础轮廓参与边界，局部高光不参与。仅在启用留白时可选 `fitAlignment`，默认 center。left 和 right 在剩余横向留白内最多偏移可用宽度的六分之一。跟随内容取景会改变屏幕尺度，要求不同帧共用固定镜头时省略这两项。原始求解器的几何结果不受影响。

通过 `describe('drawing.part-pattern').domains[0]` 找到随包的 `atom.part-pattern` 清单与装配示例。
该组件接收画幅位置、长度、宽度、弯曲和宽度剖面，无需提供轮廓点。
`profile` 用根部到末端的 2–8 个正数指定相对半宽，各值不超过 1。也可全部写成半宽对，如 `[[0.2,0.2],[0.6,0.2],[0.2,0.6],[0.05,0.05]]`，形成两侧交替突出的剖面。轴向右时第一项朝画布下方。半宽对不能混入标量或叠加 `profileBias`。长度、宽度与半径以画幅短边为单位。
`profileBias`（−0.65 到 0.65）保持各截面的总宽和两端的配置，只在中段重新分配左右半宽；可用正负值形成镜向非对称轮廓。
`count` 是整数；`distribution` 可选 `ring`（等角环形）或 `spiral`（沿半径扩展，可指定 `stepAngle`）。
`orientation` 决定各部件沿半径、切线或固定方向排列。`band` 控制轮廓内表面带的比例。
该组件在挂载时准备几何（目录中的 `mount-only`），无需给装配节点声明 `solve` 等级。
未声明的槽会在编译前拒绝，非法宽度剖面会拒绝挂载，而不是静默出空帧。

安装包内的 `examples/authoring/part-pattern/` 提供 `radial-flower.json` 和 `mechanical-rotor.json`。
两者用相同组件、不同装配数据；复制到项目后可用 `framegantry render --assembly <文件> --format png-sequence`，
或把同一份 JSON 交给 `compileAssembly` 和 `runAssembly`。
还可打开 `finish: "relief"`：同一截面生成轮廓与照明采样框架。用 `curl` 调整纵向卷曲，`ridge` 控制横脊，`ribs` 指定整数筋纹数量，`transmission` 控制材质透过背景的比例。`lightAngle` 与 `lightAltitude` 以度表示画幅方位和离面角。不会生成三维物体，也不推断照片。
`cap: "round"` 从末截面的实际宽度导出椭圆端帽；`capLength` 决定端帽占总长比例，末宽度给出圆帽肩宽。默认 `flat` 是平钝端。
`support: "ellipse"` 在同组部件下面绘制一张连续承托面；其径向材质可由 `supportMaterial` 与 `supportRim` 声明，不借颗粒填满背景。正的 `densityBias` 将同一数目的螺旋部件向中心集中，负值向外缘集中。
`variation` 使用宿主种子对每个稳定部件 ID 分流，改变局部姿态及尺寸，默认 0；`layoutAspect` 只改变排列的画幅纵横关系。
`depthOrder` 让调用方明确画面前后顺序，默认按声明序列；`occlusion` 为同一图案中的前景重叠边缘产生接触暗部，不是全场景阴影。
`relief-flower.json` 与 `relief-rotor.json` 以同一个出口展示不同结构；素材是声明的形态、灯光与主题值，没有像素输入。

### 开口、渐变排布与局部纹带

`ring` 的 `sweepAngle` 为 0.001–360 度。默认整圈，第一根在 `startAngle`。小于 360 时从起始角顺时针划分等宽单元，根部取单元中心，随机扰动也限制在单元内。部件边缘仍可能伸出弧段。

`progression` 按顺序给出 2–8 个等距样本。每项可设相对 `length` 和 `width`（0.2–2，默认 1）、叠加偏角 `turn`（−90° 到 90°，默认 0）。整圈在末项和首项之间也做线性插值。开弧首末实例取两端值，单实例取中点。螺旋不接受上述两项。

`spine` 控制从根到肩的横向弯曲。例如 `[0,0.1,-0.05,0.04]`。给出 2–8 个等距偏移，第一项为 0，范围为 −0.5 到 0.5，单位为实例缩放前的主体长度（扣除圆帽）。各段使用单调 Hermite 插值。横移量随实例宽度一起缩放。不能同时设置 `bend`。这条轴沿纵向单调前进，不能回折或形成闭环。

只在 `finish: "relief"` 下可设以下三项。

- `reliefStrength` 在 0–1 之间插值，0 关闭局部浮雕明暗，1 为默认值。曲面照明、透射和遮挡单独计算。
- `marks` 接收 1–8 条纹带。例如 `[{"start":0.1,"end":0.9,"from":-0.4,"to":0.3,"width":0.2,"gain":0.15}]`。沿轴的起止范围满足 0 ≤ start < end ≤ 1，横向中心从 from 过渡到 to，两者均在 −1 到 1 之间。width 是相对当前截面半宽的比例，范围 (0,1]。gain 在 −1 到 1 之间，负值压暗，正值提亮。纹带沿截面中心变化，两端渐隐，不移动轮廓或改变透明度。

- `coats` 接收 1–6 层局部颜色。每层必填 `material`，可取 primary、secondary、positive、warning、neutral。可选 `blend` 为 mix（默认）、multiply 或 screen，可选 `opacity` 为 0–1，默认 1。可选 `along` 从根到末截面，`across` 从横坐标 −1 到 1，各为 2–8 个等距线性插值的权重，范围 0–1，省略时全为 1。两者乘以 opacity 和主题色透明度，得到混合权重。按声明顺序将底色向目标色、正片叠底或滤色结果插值，之后再计算光照和透射。只改变基底颜色，覆盖率、深度和附着保持不变。

例如给弯曲部件的中段加一条浅色反光带。

```json
{
  "finish": "relief",
  "spine": [0, 0.1, -0.05, 0.04],
  "coats": [
    {"material": "warning", "blend": "screen", "along": [0, 0.8, 0], "across": [0, 1, 0, 0]}
  ]
}
```

### 一组部件共用可倾斜的曲面

在同一个组件的 `slots.surfaceGroups` 中声明 1–12 个命名组，总部件数上限为 1400（隐藏组也计入）。
组对象需要唯一的 `id`（小写字母起头，后续可用小写字母、数字或短横线，最多 32 个字符）。
组内继续声明 `count/distribution/orientation`、形状、材料、圆端与变体等部件选项；未知字段拒绝挂载。
`visible: false` 只隐藏该组，别组的几何、种子及位置不变。

#### 让部件沿分枝生长或转动

每个 `linkages` 元素可选择下面的目标逆解，或提供 `{id, root, segments}` 做正向求解。同一项不能混用。整组最多六项，链名唯一。根点按画幅宽高分别归一化。正解和逆解的 `root` 以及逆解的 `target` 也可以用 `{chain, segment, at}` 引用之前已求解的链。`at` 沿原始段轴从 0 到 1，默认 1。引用在投影前解析，不包含圆端、饰件或后续形变。同一目标下的链不得互引。每段声明 `id`、按短边计算的 `length`（0.002 至 0.46）和顺时针相对角 `angle`（度），可用 `parent` 指向本链任意一段。无父段时以根点和向右方向为基准。有父段时从父段末端开始。每链 1 至 128 段，允许乱序与分枝，拒绝环、缺失引用和重复标识。组内 `link` 的 `segment` 取段名。正向与逆向绑定均可用 `join: "round"` 在根截面背面补半圆，附着参数仍从原始根截面量起。不同宽度、不同材质不会自动融合。

组内 `attach.spacing` 默认 `section`。选 `arc` 时，沿 `across` 指定的局部折线，以投影前弧长解释 `at` 和 `until`。圆端和根部补面不计入。设置 `attach.clip: true` 时，子件会裁到对应父实例的投影轮廓内，包括父件已继承的裁剪区域。隐藏的父件也可作遮罩。缺省不裁剪。

随包的 `examples/authoring/part-pattern/sprig.json` 和 `gripper.json` 分别演示分枝与带局部色带的夹具。改变一段角度，只带动该段及后代。切换材质不改变结构。

#### 让关节部件跟随接触点

在 `atom.part-pattern` 的 `slots` 内声明 `linkages`，通过 `surfaceGroups[].link` 绑定部件。下面是正方形画幅内的一条折臂。移动 `target` 时，第二段上的环跟随转动。

```json
{
  "linkages": [{
    "target": [0.65, 0.38],
    "chains": [{
      "id": "arm", "root": [0.25, 0.5], "lengths": [0.34, 0.32], "side": 1,
      "tip": { "length": 0.08, "angle": -30 }
    }]
  }],
  "surfaceGroups": [
    { "id": "upper", "link": { "chain": "arm", "segment": "first" } },
    { "id": "lower", "link": { "chain": "arm", "segment": "second" } },
    { "id": "end", "link": { "chain": "arm", "segment": "tip" } },
    { "id": "ring", "attach": { "group": "lower", "at": 0.8 }, "length": 0.04, "material": "warning" }
  ]
}
```

每个组件可选 1–6 个接触点，每点有 1–2 条链。每条链的 `id` 遵循组名格式，在所有链中唯一。投影前的 `root` 和 `target` 都按组件宽、高分别归一化到 [0,1]。两段 `lengths` 和可选的 `tip.length` 按短边计，均为 0.002–0.46。变更宽高比后应复查可达性。

若有 `tip`，先按 `angle` 从接触点反推第二段的终点，角度从向右顺时针计，范围为 −360° 到 360°。沿根到第二段终点的方向看，`side: 1` 将关节放在顺时针侧，`-1` 选另一侧。两段的可达距离为长度差的绝对值到长度和。首尾重合时没有定向依据，绑定会拒绝该输入。

每个绑定组生成一个实例，段名为 `first`、`second` 或已声明的 `tip`。可以设宽度、剖面、材质、圆端与局部起伏。绑定固定排布、方向、长度和端点高度，不能另设排布字段、`length`、`bend`、`spine`、`partTurn`、`variation`、`progression`、`lift`、`rise` 或 `attach`，也不能作为 `regions` 的目标。用独立的 `attach` 子组添加偏转、深度和装饰。接触约束作用于轴端，非对称剖面、圆端肩部或饰件的可见边缘可能与轴端不同。

挂载时不可达、未知引用、重复链名和字段冲突报 `E_AUTHORING_PART_PATTERN`，路径指向对应链或组。清单可提前拒绝槽类型或数量错误。随包的 `examples/authoring/part-pattern/sleeves.json` 可将唯一的 `target` 改成 `[0.45, 0.51]` 比较双袖位置。`desk-lamp.json` 演示同一接口用于折臂灯。两者均为静帧。

#### 连续起伏与多尺度纹理

用 `surfaceWaves` 让承托面和所有组一起起伏。把它放在 `surfaceGroups` 同级，指定 1–6 个正弦波。必填的 `angle` 是从画面向右顺时针转动的角度（投影前），`period` 是周期长度（0.04–4），`height` 是有符号振幅（−0.15 到 0.15）。长度与振幅按画幅短边计。可选 `phase` 是中心点相位，默认为 0。两个角度均为 −360° 到 360°。例如 `[{"angle":14,"period":0.47,"height":0.072,"phase":50}]`。

起伏改变真实高度、法向、附着点、轮廓投影与遮挡。倾斜为零时不改变平面轮廓。组合斜率可能导致投影翻折时会拒绝挂载，可降低振幅或倾角。投影时按波面曲率细分边缘，单轮廓上限 4096 个点，超出时返回 `E_AUTHORING_PART_PATTERN`。

要让色纹顺着部件走，在一层 `coats` 内声明 1–6 项 `waves`。例如下列一层同时包含宽纹和细纹。

```json
{
  "material": "warning",
  "blend": "screen",
  "opacity": 0.5,
  "waves": [
    {"along": 0.2, "across": 3, "bow": 0.4},
    {"across": 12, "phase": 30, "weight": 0.5}
  ]
}
```

波项中的 `along` 与 `across` 表示从根到端、从一侧到另一侧的周期数，各为 −128 到 128，默认 0，至少一个非零。`bow` 是中点额外偏移的周期数（−16 到 16），两端为零。`phase` 是起始角（−360° 到 360°）。两项默认 0。`weight` 为 (0,1] 内的权重，默认 1。将各项余弦加权平均并映射到 0–1，再乘上本层原有的纵横权重及透明度。局部周期投影到 4 像素以下时逐渐降低对比度，到 2 像素时回到该项均值。不会更改形状或深度。

随包的 `silk.json` 演示布面和流苏共享起伏，`morpho.json` 演示不对称翼面上的局部纹理。删除 `surfaceWaves` 可单独查看平面效果。移除某层的 `waves` 并将该层 `opacity` 减半，可对照均值着色。

#### 角区和附着

可在 `surfaceGroups` 同级声明 1–8 个 `regions`，例如 `[{"groups":["blades","inlays"],"center":-30,"halfSpan":74,"length":0.55,"width":0.72,"turn":-36}]`。每项的 `groups` 必须是非空且不重复的独立组名列表。附着组跟随父件，不能直接选作目标。`center` 为 −360° 到 360° 的顺时针中心角，`halfSpan` 为 0.001° 到 180° 的半角，两者必填。可选比例和转角与 `progression` 范围相同，比例相乘，偏角相加。

在随机扰动之后、间距校正之前，以各实例的排布角计算到区域中心的最短圆周距离。权重由中心的 1 平滑降至边界的 0。多区偏差按权重相加，权重之和超过 1 时改取加权平均。局部形变可通过间距校正、附着、遮挡和阴影间接影响邻居。

随包 `examples/authoring/part-pattern/turbine.json` 可删除 `regions` 观察双层叶轮恢复均匀排布。`plume.json` 可删除第一组的 `spine` 观察两侧附着随轴展平。挂载时未知材质、冲突曲线、越界采样和无效组引用会触发 `E_AUTHORING_PART_PATTERN`，错误路径指向所在槽或组。清单层可提前拒绝类型和数量错误。

组内的 `attach` 可以引用同一组件中已声明组的每个部件。以下两组构成一条弯轴和轴上一排由长到短的齿。

```json
[
  {"id":"bar","count":1,"radius":0,"length":0.4,"width":0.02,"bend":0.3},
  {"id":"teeth","attach":{"group":"bar","at":0.1,"across":1,"repeat":8,"until":0.9},
   "partTurn":90,"length":0.06,"width":0.012,"progression":[{"length":1.3},{"length":0.5}]}
]
```

`at` 在 0–1 范围内沿父件主体从根移到肩部，不含圆帽，默认 0.5。`across` 为 −1 到 1，默认 0 取两侧中点，1 取第一侧。默认附着一次。整数 `repeat` 大于 1 时等距采到 `until`（默认 1，必须大于 at），可设置每个父件各自重启的 `progression`。单次附着不接受 until 或 progression。

随包的 `examples/authoring/part-pattern/track.json` 用两排附着件沿连续弯道排列枕木。父件相邻截面之间按中线切向向量插值，使朝向平滑变化。子件从父截面取得起点、中线方向和起点高度，再应用自己的 `partTurn`、`lift` 和曲面参数。子件自身的长度、宽度仍按短边计算，只有根部跟随父曲面。子件可以继续被引用。隐藏父件不隐藏子件。每组展开后至多 384 件，所有层都计入组件总预算。附着组不再单独指定数量、根部布局、朝向模式、分布或邻距。自引用、前向引用、超预算和冲突字段在挂载时以 `E_AUTHORING_PART_PATTERN` 拒绝。

随包 `examples/authoring/part-pattern/dial.json` 展示开口刻度和随指针旋转的尾部，`frond.json` 展示弯轴两侧的二级附着。改变第一组的 `bend` 可以观察后者的分枝跟随。

组内 `lift` 是相对曲面的离面高度，以画幅短边归一化（−0.18 到 0.18）；
`rise` 是沿部件轴的升降斜率（−0.14 到 0.14），不会移动根的局部位置。

同组件顶层的 `centerX/centerY`、`supportRadius`、`lightAngle/lightAltitude` 由所有组共享。
`surfaceTilt` 是绕画幅横轴的正交倾角（−50° 到 50°）；`surfaceCrown` 是圆面拱度（−0.6 到 0.6，默认 0）。
`support: "ellipse"` 绘制承托面；不绘制承托面时也可保留这套局部坐标。
螺旋可用 `innerRadius`（小于 `radius`）限定环带，`outerScale` 指定外环相对内环的部件尺度（0.3 到 2.5）；随半径插值，可分别声明内区和外环，环形分布不支持这两个参数。
`neighborSpacing: "balance"` 在螺旋的有限相位偏移内改善最近邻间隙，保持每个部件的半径与稳定 ID 不变；它不保证形状边缘无碰撞。
`neighborSpacing: "footprint"` 改用由实际部件剖面近似的有向足迹，尽量减少近邻重叠；不改半径、身份、部件尺度或 seed，不保证零重叠。
`surfaceFlex`（−0.85 到 0.85）让部件的中段沿表面法向鼓起或下凹，根和尖端保持原来局部位置；这会改变几何、法线和遮挡，而非仅改材质。
若与过大的倾斜和拱度组合可能使正交投影出现折返，则拒绝，不静默钳制。
`surfaceTwist`（−0.65 到 0.65）在根尖之间让同一截面的两侧分别升降，保持中轴及两端不动；折返组合拒绝。
`radialMaterial: { to, inner, outer }` 把组的主题材料 `material` 和 `to` 锚在承托坐标的内外半径；半径按画幅短边计。各部件不各自重置渐变。
`surfaceRings` 可为共享承托面声明最多 3 个不相交的环带，每个记录含 `at`（归一化半径中心）、`span`（归一化半宽）与 `height`（相对承托半径的有符号高度）。环带边界连续贴回原承托面，不移动部件的局部附着点。
`surfaceContact`（0–1，默认关闭）用相邻屏幕采样的可见深度差产生局部接触暗部，跨分块边界连续；不是全局投射阴影。
`surfaceBulge`（0–0.9，默认 0）声明中轴隆起：截面从中轴对称圆滑变薄，根部与尖端回到原高度。它参与正交轮廓、法线和同位置深度合成。
组内不能覆写中心、倾角、画幅纵横比、灯光或平面叠放顺序；遮挡由原栅格按同一屏幕位置的采样深度计算。
精确同深时按稳定组 ID 和组内身份处理。这里只支持单轴压缩、连续圆面及其向外切线延伸，不是透视三维建模。
旧式 `depthOrder` / `occlusion` 仍属于平面模式；共享模式不使用局部画家顺序阴影。同组深度不影响其他组件。

`surface-flower.json` 与 `surface-rotor.json` 是安装包里的两种可渲染示例。
换 `surfaceTilt` 可以保持装配、种子和灯光而重算轮廓、承托面和遮挡；无需在多个组件之间抄变换参数。

## 查询场景运算

`describe('camera.path').domains[0]` 给出随包组件、清单路径、必需资产、输入约束、输出、阶段和资源。`example` 可直接放进装配的 `components`，例如 `{ ...op.example, solve: {level:'L1', errorBound:0.01} }`。组件没有开放的资产字段不能写成装配槽。缺少目录条目时查询返回空列表。

组件在挂载时用 `opts.scene3d.buildScene(doc, {models, clock:opts.clock})` 得到场景，再将挂载上下文、场景和接收函数传给 `opts.scene3d.camera.path(opts, built, consume)` 或 `opts.scene3d.motion.vehicle(opts, built, consume)`。前者只接受路径机位，以实例有效帧数确定末帧构图，单帧保持起点，按当前分数帧直接调用相机曲线，位置与目标相对原曲线无近似误差。后者由宿主准备整帧表，按整数帧交付车辆根姿态、世界速度、轮转、相机和 HUD。用 `game.budget.maxTableFloats` 限制浮点通道，切镜标记按每帧一字节另计。容量不足、烘焙超时、状态子帧分别拒绝为 `E_DOMAIN_L2_CAPACITY`、`E_DOMAIN_L2_TIMEOUT`、`E_DOMAIN_L2_SUBFRAME`。接收函数保存当次结果供 `drawAt` 使用。

`ModelDoc` 只装配已提交的模型节点，不运行造型工具。不要在模型文档中写入 `tool` 或 `params`；编译准备与直接构建都以 `E_MODEL_UNKNOWN_FIELD` 拒绝它们。需要程序化造型时先通过领域求解得到几何，再装配节点。

组件的 Three 挂载期可用 `ctx.scene3d.character.bindClips` 将局部动作片段绑定到实际具名关节。每次用实例有效秒数采样姿态；片段不拥有角色根、世界接触或机位。超出有效窗回到绑定姿态，缺失关节会明确拒绝。同一实际关节只允许一个姿态写者；片段可以驱动不同关节或独立角色，但不能同时写入 `planarGrasps` 的链或它依赖的固定祖先。冲突报 `E_CHARACTER_POSE_OWNERSHIP`，不会采用争用中的姿态。水面相位和天空风场分别取自 `ctx.scene3d.environment.waterPhaseAt` 与 `wind`，同一局部秒数不因输出帧率而变化。

组件作者可用 `describe('motion.rotatingContacts').componentDomains` 查找挂载期的 `ctx.scene3d.motion.rotatingContacts`。它只求固定世界 Y 轴、匀角速度的有限矩形扫过静止点；输出半开源秒范围内的进入与退出，并报告接触相对速度。缺运动界或交点预算不足时拒绝，不替代一般碰撞或自动改变水域。

SceneDoc 水面需要真实旋转时，在组件内的 `water` 声明中添加可选的 `rotation`，并在 `drawAt` 把宿主提供的 `clock` 交给 `built.water.setFrame(clock)`。以下水域宽 6 米、深 2 米，从 90° 开始，绕自身中心的世界 Y 轴每秒转 −1 弧度。静止点是米制世界坐标，不是水面局部坐标或实体模型的中心推断：

```json
{
  "level": 0,
  "size": [6, 2],
  "color": "color.accent",
  "angularSpeed": 1.44,
  "rotation": {
    "initialYaw": 1.5707963267948966,
    "radiansPerSecond": -1,
    "stationaryPoints": [
      { "id": "stationary", "point": [2, -0.5, 0], "maxRoots": 16 }
    ]
  }
}
```

`initialYaw` 用 [−π, π] 弧度表示，`radiansPerSecond` 可正、可负或为零；它们控制水体，`angularSpeed` 仍只控制波相。点 ID 在本水域内唯一；`maxRoots` 是运动域逐点的显式根枚举预算，不是波纹槽位数。预算不足时拒绝，不截断，`stationaryPoints: []` 表示旋转但不求静止点交互。

`built.water.rotationContacts` 提供该实例半开源秒窗内排序的只读接触收据，包含进入、退出和 `isInitialOverlap`。只有真实进入产生波，起始已经浸没或退出不另生波；波心按进入时水体坐标固定，冷定位由源事件重建，不按播放次数触发。水面及其父级不能另加位移、旋转或缩放；游泳、跳水或 GPU 实体交互的静面轨迹不适用于此入口，合用会以 `E_DOMAIN_WATER_MOTION` 拒绝。不声明 `rotation` 时沿用静水结构。本入口不改变装配格式。

组件作者可用 `describe('geom.sweep').componentDomains` 查找挂载期的 `ctx.scene3d.geom.sweep`。它接收实例局部米制的路径、截面和步数，返回几何、弧长和采样框架；退化截面明确拒绝。需要启用 Three 的组件，不属于可直接放入装配 JSON 的 `domains` 运算。

对已登记的 SceneDoc，在同一编译输出目录重新编译时，世界布局、地形样本和网格、ModelDoc 的纯基元缓冲、路径机位的连续曲线按各自实际输入复用。改镜头不会重算这些不相关的世界结果；改模型不重算独立镜头路径。新的浏览器仍会建立自己的 GPU 资源，并按实际机位重新计算依赖视图的反射、裁切与画面。这里不是同一页面内热换资源，也不承诺不同输出目录共享计算缓存。

`SceneDoc.terrain.material` 可为原有低／中／高主题色带声明专用坐标：`{ surfaceId: "terrain", frame: { origin: [0, 0, 0], axis: "y-up", units: "m", transformOwner: "surface" }, scale: 4 }`。色带沿地表局部 Y 轴从原点到 `scale` 米过渡，范围外固定到两端；仍使用真实三角面的坡度。没有该声明时保留按地形高度尺度配色。地形几何、射线和支撑高度不受材质影响。

独立构建并加入同一 Three 场景的地块可各自声明 `material.boundaries` 中的 `west`（−X）、`east`（+X）、`north`（−Z）、`south`（+Z）键。在完成实际摆放后调用 `terrain.verifyMaterialBoundary(edge, peerTerrain, peerEdge)`。它校验双方声明的同一键、边界采样、世界顶点和实际混合颜色；不移动、不缝合地面，也不校验已经换成分块 LOD 的展示网格。不支持跨实例或跨场景自动接边，也不加载纹理资产。

场景资产的路径机位可选择 `camera: { type: "path", rail: { curve, ground: "terrain", metric, clearance, roll } }`；它仍是组件机位，由宿主采用，不覆盖装配机位。

### 装配相机路径

`camera.plan` 中显式的 `path` 与固定点注视可以驱动画面。各镜头的 `span` 从第 0 帧起按左闭右开区间连续覆盖全片；`camera.shots` 在这一路径只填写绑定，不另填 `scale` 或 `view`。装配共用一条主机位轨，沿用独立计划的视角。普通页面按整帧取样；子帧曝光页面按请求时刻求同一条路径，在各镜的左闭右开区间内取值，不跨切点混合。确实采用的路径在切点两侧均有三维内容时，会把换镜边界交给分段和快门采样；仅写入结构记录的计划不影响裁窗。只支持静止相机的体积切片也会在实际子帧检查前提，不符合时拒绝该帧。

尺度镜可声明 `view.lock.position`（世界坐标）或 `view.lock.direction`（世界前向向量，非零，长度不影响结果），也可同时声明。只锁位置时，取景仍可以根据观测到的主体调整朝向；只锁方向时，位置仍可沿该方向取景。两项都锁时不移动或重新瞄准；原有 FOV 和 roll 仍独立生效；锁定坐标或前向时，它优先于由 azimuth/elevation 推导的相应量。新锁和裁剪许可要求尺度镜连续覆盖成片且相关镜头有活动的 Three 实例，不与独立 `camera.plan` 混用。

`scale.maxCrop` 可显式给出允许裁掉的最大比例，范围 `[0,1)`。仓外出片用实际采用镜头，比较主体完整投影宽、高各自在画幅外的比例，取两者中较大值。省略时不放宽原有检查，显式 `0` 要求核对且不许裁掉。裁剪许可不允许必看锚点出画、不允许前后裁面切主体，也不豁免遮挡或作者给定的构图比例。需有唯一的真实 `screenProjection` 绑定，按必看片段和该镜中帧取证；超出许可时出片拒绝并留下导演收据。只锁一项时会主动观察主体以求解另一项；两项都锁且作者显式给定 `scale.framing` 时也会主动取证核对。两种情况均不要求有必看操作。

`camera.shots[].exposureGain` 可为该镜头指定一个线性曝光增益，例如 `2`。它是正的有限 GPU 浮点值（转为 float32 后必须是有限正常值），省略或 `1` 不改变画面。它跟随现有镜头的整数闭区间；子帧取其所在帧，镜头空档恢复为原亮度。只在每个活动 Three 场景的最终合成中，于色调映射前应用一次；反射先进入场景，字幕、页面 HUD 和其它非 Three 图层不经过此增益。该值不改变光源、物理、机位或快门采样。

要只作用到一个 Three 图层，可改用 `camera.shots[].layerExposure: { instance: "scene/main", gain: 2 }`。`instance` 是已装配的实例路径，且其 Three 画布必须覆盖整个镜头时窗。可添 `region: { x: 32, y: 24, w: 80, h: 60 }`，只处理该画布内从左上起算的逻辑像素矩形。逻辑画布尺寸等于装配的 `composition.width/height`，不等于缩放或裁切后的页面矩形；右边和下边不包含，坐标和宽高必须是整数且处于画布内。合成按画布采样位置判断后再缩放/导出，区域不会随产物分辨率漂移。它仍在同一次线性合成、色调映射前应用，区域外、其他实例、HUD/字幕和透明覆盖不变。同一镜头不能同时声明 `exposureGain` 和 `layerExposure`（即使增益为 1）；非 Three、未绑定、窗口不匹配和超界不静默退化。


已采用的 `camera.plan.shots[].dof` 为本镜指定固定对焦距离 `focus`、光圈 `aperture` 和景深范围 `range`，三者须为正数，换算结果须能被渲染使用。固定机位和路径机位都可声明。整帧、分数帧和冷定位均从当前镜头取值，不沿用上一镜的景深；未声明时恢复该场景原有的主题景深，没有主题景深则关闭。景深计划存在覆盖缺口、片外切点、匹配约束或非固定点注视时拒绝采用；与尺度/视角绑定轨竞争或没有活动 Three 画面可消费时同样拒绝，不会悄悄丢弃景深。

镜内跟焦也可用 `dof: { subjects: [ResultRef, ...], aperture, range }`，不得再声明固定 `focus`。按列表顺序选择首个在**同一个** Three 场景中经当前主绘制确认可见的主体；引用必须指向该场景已声明和挂载的 `screenProjection`，不跨画布。跟焦从同一次主绘制中已注册的主体网格及其已注册网格后代取得真实三角范围，按当前视图裁剪，最多查九个像素中心。锚点中心出画不代表主体消失；找到无遮挡、真正命中主体表面的像素才取沿采用相机视轴的正距离。查不到可信样本是未知，不等于主体全被遮挡。普通导演仍按自己声明的单点事实判定。对象缺席、被遮住或无法证实时继续检查下一项；均不可用时恢复主题景深，不沿用上一次焦点。未知、重复、跨场景引用和无可用景深合成通道会具名拒绝。

`__renderSdk:camera-focus` 收据记录实际主体、同秒世界包围范围、已证像素、轴向距离、当前镜头归属键和硬切首帧标识。`__renderSdk:camera-focus-switch` 只在同一次挂载、同一镜头切段的相邻已完成整帧之间记录主体变化；冷定位的首帧、硬切、绘制失败以及新交付页都不继承之前的切换历史。只取证的绘制不读写这个历史。该历史只用于记录焦点选择变更，成像始终采用当前视图和主体；跟焦不反写摄影机、不改变曝光，也不提供 GPU 深度贴图读取或时域抗锯齿。

不要求景深时，不能采用的独立计划仍可参与既有结构计算。已用尺度参照生成的绑定轨继续驱动画面；两条解冲突仍记录冲突，不把结构记录当成实拍证明。

### 按已测事实挑选相机

普通离线 `runAssembly` 与 CLI `render` 可为尺度镜头补选未声明的 `view.azimuth`。同时声明相机与 `operations[].visible` 时，必看三维实例须在状态生效帧具有唯一的已绑定 `screenProjection`。它的锚点必须对应当前画面实际提交、按该对象登记的 Three 表面；只有坐标落在视锥、空画面无挡物、另一机位的点或不确定的透明遮挡，都不能证明对象入画。候选或作者锁定视角无法证明必看内容（包括绑定缺失）时拒绝出片，具体原因在输出目录的 `director/` 收据里。这里不修改全锁定方向和已有绝对轨 `camera.plan`，也不移动作者切点或响应窗。没有方向锁或响应窗的长镜头可在已有动作之间提议切点，选用后会再查接缝。无必看声明时原有出片路径不变。本离线流程不读取尚未发生的实时操作，也不会从整轨音频猜哪句旁白改了。

导演收据里的遮挡判断绑定实际采用的画布、视图和生产者局部秒。交错时按同一像素射线上的最近实体判定，并在有证据时记录挡在前面的对象名；主绘制深度附件无法区分两者、主体消失或缺少该视图的提交证明时记为 `unknown`，不沿用上一帧。收据提供该次主绘制可核实的归一化定点深度位数；浮点、未知格式或多重采样没有单像素中心覆盖证明，不签发这类结论。这只限制射线判断的精度，不是深度贴图读回，也不会自动改写焦点。

要显式缩短一句，可在有两个作者锁界定的窗口内，使用一次性 `runAssembly(revised, { format: 'mp4', narrationEdit: { previous: 'old-render/narration-baseline.json', before: { at: 4, asset: 'old.wav' }, after: { at: 4, asset: 'new.wav' }, released: 'silence' } })`。 `previous` 是同一作品、同一主音轨上次真实出片留下的 SDK 收据路径，允许在新进程使用。SDK 核对旧计划和逐帧证据，并用原帧与原声重编码比对旧片的两路解码内容；没有旧收据的作品需先用原装配重跑；`revised` 表示重新以相同装配和音频设置编译到一个输出目录，只有调用参数明确表示替换。两个 `at` 都是原项目零基帧号。原句与主轨该段的实际解码样本必须一致（不允许把混有乐底的片段猜成一句话），新句必须缩短。以新句尾、已有可移动内切和声明动作边界提出有限方案，在真正的视图中核查两端以及已声明的必看动作后选择；没声明必看动作不凭空补目标。旧切点无需正好对齐旧句尾。作者锁定的方向或响应窗、此前采用的锁内相机、动作帧、两端相邻画面和其余音频位置不动；若释放出的空隙明确要刻意静音，`released: 'silence'` 只声明该实际样本区间；省略后仍按普通音频门禁判断。缺位、冲突、不能验证接缝或最终解码音频时返回 `E_NARRATION_EDIT`，不发布新的 MP4。完整验过时生成旁白收据；该参数不进装配 JSON，不用于预检或恢复。

`selectCameraSequence({ id, windows, switchPenalty })` 是离线的选镜步骤，不会自动执行候选渲染。把作者定好的相邻窗口、必看事实和各候选在同一时间测得的视图结果交给它；不要用其他机位或其他帧的可见性代替。成功时将 `result.plan` 交给现有的 `camera.plan`，再用 SDK 编译出片。该方法不新增装配字段。

每个窗口使用从零连续覆盖的左闭右开 `span: [from, to]`。必看事实用 `{ id, frame }` 描述，候选用 `{ id, shot, observations, penalty }` 描述。候选机位只支持可出片的显式路径和固定点注视，镜头跨度须与窗口一致。观测用同一个事实 ID 和绝对帧，状态为 `visible`、`occluded`、`outside` 或 `unknown`。缺失和未证实均不算通过。候选的非负局部代价由调用方给出，切换候选 ID 加 `switchPenalty`，同代价按候选 ID 序列稳定择优。

`lockedId` 只保留选定候选，不强行覆盖必看约束。成功结果给出 `choices`、`rejections` 与总代价；无解返回 `ok: false`、首个不可行窗口的起始帧和排除原因，不生成机位轨。该步骤不自动调整时长、采集可见性或估算构图与运动代价。

## 离线本地视频平面

在 `compileAssembly` 的选项中临时提供一层本地视频，不修改装配 JSON：

```ts
const compiled = await compileAssembly(doc, {
  root, outDir, themeId, theme,
  mediaLayer: {
    instancePath: 'window',
    video: 'assets/window.mp4',
    mask: 'assets/window.png',
    sourceStartFrame: 2,
    rect: { x: 20, y: 25, w: 128, h: 64 }
  },
  quality: { audio: { src: 'narration.wav', lufs: -24, truePeakDbtp: -1, toleranceLu: 8 } }
})
const result = await runAssembly(compiled, { format: 'mp4' })
```

这里的 `window` 是已声明的 DOM 实例，不使用缩放设计空间。视频与遮罩必须在同一组件清单登记，分别用现有 `other` 和 `texture` 类型，路径只能指向组件内的本地资产。视频支持从零起始、与整数项目帧率一致的恒定节拍 H.264 MP4，8 位限幅 BT.709。遮罩为与源画面同尺寸、带显式 alpha 的 PNG。`rect` 相对实例显示矩形，以输出像素计；省略时占整个实例。合成按实例的半开时间窗，从 `sourceStartFrame`（缺省 0）逐帧读，窗外不重复末帧。视频自身音轨不混入成片；用已有 `quality.audio` 提交该项目时轴上的配音或主声。

这是平面叠加，不投射三维阴影、不重建深度、不参与实时预览或子帧曝光。该层活动时不以仅有三维几何的观察证明最终画面中的必看对象。非法来源、颜色或时间表、缺失遮罩与越界源窗在编译拒绝，编译后换掉文件则无法通过捕获凭据验证。

有响度目标时，离线渲染先固定主音轨与宿主已准备的接触事件，按项目长度预混至 48 kHz，检查恒定增益、真峰余量及实际 AAC 试编码是否可达；不可达先报 `E_MEDIA_AUDIO_TARGET`，不做动态压缩来凑目标。正式捕获的事件必须与这份预分析一致，捕获开始后才注册的接触音不支持。预分析的来源、增益、响度、真峰与静音观测写入 `audio-preanalysis.json`；正式成片仍由 G21 独立检查。

多段恢复仍用原来的 `segmentFrames` 与 `resume`。帧、视频编码及音轨分别确认；仅改主音轨或其响度时，已验证的帧和视频可复用。成片先在同一磁盘暂存，经显示时间戳、音频样本边界和本次实际门禁检查后，才原子替换 `out.mp4`；拒绝或中断保留上次成片，不能以“文件存在”代替验收。按 `out.mp4` 的 SHA-256 在 `.delivery-success/` 核对该片的成功记录；`fingerprint.json` 和 `verdicts.json` 仍记录最近一次尝试。`delivery-stages.json` 是同一片哈希所对应的可选阶段复用诊断，不代表可对外发布。

## 阶段与空值

- 阶段由清单 `modality/capabilities` 决定；three 需要 `requiresThree`。未知阶段不换臂。
- 在 `describe().assembly` 或 `DESCRIBE.json` 的 `assembly` 下查询装配版本和求解声明。L0 禁止填写误差和预算。L1 必须给出 `0 < errorBound <= 1`。L2 的 `budgetMs` 必须为正整数，上限取 `assembly.solve.L2.budgetMs.maximum`。例如 `{"level":"L2","budgetMs":16}` 可通过声明检查，17 会触发 `E_ASM_SOLVE_BUDGET`。
- 求解声明须定位到唯一且支持该等级的实际结果。资产相关候选在挂载后绑定，无法定位、有歧义或等级不受支持时以 `E_DOMAIN_OUTPUT` 拒绝首帧并报告候选。角色接触事件由 L0 准备后交给水面与喷溅消费；省略等级时使用该计算的默认执行方式。
- L2 的 `budgetMs` 约束该任务的准备耗时；烘焙器另按每帧字节数和整表字节数限制数据规模，捕获阶段的实际运行时限由 `totalTimeoutMs` 控制。
- `quality.screenStep` 由宿主通过 `raster.screenStep` 提供给光栅组件，省略时按算子默认值处理。可设为 `free` 或可整除 180 的正数。组件槽位只接收清单声明的输入。
- 缺声明写 `null`/未声明，不填 0。

## 拒绝与诊断

- 装配拒绝抛 `RefuseError`（`E_ASM_*` / `E_COMPONENT_REMOVED`），CLI 退出 11，并给声明内指针与替代建议。
- 成功也只返回 12（`status:"unverified"`、`deliverable:false`）；不产生发布合格结论。
- `inspect --media <film>` 只读成片：0 完成 / 20 用法 / 13 不可解码；不改出片、不给门禁。

### Repaint a prepared illustration

`prepareIllustration(design)` solves and fits the illustration once, then returns a
handle with `paint(colors?)`. Each call uses the original design palette plus the
supplied role colors, rerasterizes a new PNG, and does not retain its overrides for
later calls. It is also available from `@framegantry/sdk/illustrate` without loading
the scene compiler or a graphics backend.

Use a new preparation after changing any design option other than role color
values, including slot material assignments, coat flags, clipping, fitting, and
raster finish. This is explicit geometry reuse, not a shared cache or a guarantee
that color-dependent finish effects preserve the same RGB pattern.

### Moving support and contact effects

The packaged example `examples/scenery/support-study.json` calls `ctx.scene3d.direct` from an ordinary component. The author supplies intentions and assets; the component does not submit solved matrices, impact times or wetness pixels.

- Give a moving set-piece group a unique `id`. On one explicit box, `topAnchors: {anchorName:[x,z]}` declares a point on its finite top face, in metres relative to the box center. Use `{instancePath, objectId: groupId, resultName: anchorName}` to select that anchor. Phase readers currently require a same-shot rigid owner. A missing face/owner, repeated source box, or parent motion without a declared basis is refused.
- `cast.stances` binds a named actor's left or right sole, with `pelvis:[height,forward]` in metres relative to the anchor and a local `[fromSeconds,toSeconds)` phase. The support supplies the carried root; the pose solver owns the articulated leg and checks its final endpoint. An unreachable pose is an error, not a clamped foot.
- `drops` binds a ModelDoc's origin and authored `offset` (plus optional quaternion `orientation`) to the same anchor. Its `releaseSeconds` lies strictly inside the local source interval. Release reads the exact left-hand rigid velocity, including angular offset. Once released, playback never reads the original anchor again. Before release, a retired anchor blocks the whole prop update for that sample. Detaching and remounting the prop itself does not restore the previous playback owner. This mode solves origin contact against one explicit finite horizontal plane, not arbitrary mesh collision or rolling contact.
- For a dive, mount the existing `buildScene` result in the same component scene before calling `direct`. Only its explicitly declared `entities[].physics` can constrain the flying palms. Set-piece render geometry (with or without top anchors) is not an obstacle. The bounded pose solver can certify clearance for fixed, axis-aligned boxes: it checks both palm paths and the contact midpoint across the flight, not just the predicted water crossing. A supported shape that leaves no certified pose, a nearby unsupported shape, or a moving member with no finite motion bounds produces `E_DIVE_CONSTRAINT` instead of publishing a predicted contact. This is not whole-body collision avoidance.
- A free prop may use `hold: { actorId: 'actor', hand: 'left', transfers: [{ seconds: 0.4, actorId: 'recipient', hand: 'right' }] }` **instead of** `support`. Hands must belong to declared supported stances covering their ownership windows. `offset` and `orientation` are relative to the initial palm. At each transfer the prop keeps its exact world pose and takes a new offset relative to the receiving palm. At `releaseSeconds` it takes the outgoing hand's exact left-side rigid motion. Times are instance-local seconds; ownership intervals are half-open. Missing actors, uncovered windows, competing support sources and out-of-order transfers are rejected. This does not pose either wrist, support animated hands without a rigid motion source, or give two hands simultaneous ownership.

- Use the shot's existing `water` to consume that event as waves/spray, or choose `contactFloor:{id,level,size,wetness:{radius,lifetimeSeconds,resolution,dry,wet}}` to feed the same event into a bounded, independently sampled floor material. `dry` and `wet` are theme color tokens. The footprint never wets a different floor; outside the authored footprint or effect lifetime it returns dry.
- For one drop on an explicit `contactFloor`, optionally set `restitution` to a number in `[0,1]`. Omit it to preserve the falling (permeable) path and its original wetness and sound. With it, the same first finite inward impact starts a frictionless rebound: the tangential velocity is unchanged and the normal speed is multiplied by the coefficient and reversed. `0` slides directly; the next landing of a rebound on the same footprint also slides, without a second rebound, wet pulse, or sound. The point leaves the finite floor at its edge and then falls freely. This only constrains the authored prop origin, not its model extents or spin. Water, a second enabled drop, and invalid coefficients are refused.
- `contactSound:{asset,gain?}` names a declared audio asset. The SDK places one cue for each adopted entry at its project sample time; the image frame rate does not quantize it. Repeated render segments and agreeing views of an explicitly shared world owner do not replay the cue. Conflicting declarations refuse rather than choosing by camera order. This local-source feature does not add cross-shot playback or time-remapping contracts.

The example's `impact` slot selects `hit`, `miss`, `floor`, or `floor-miss`. Miss variants leave the support and release method unchanged and move the released origin clear of the finite plane, so they produce no wetness, waves or sound.


### Optional two-link grasp in a Three component

A component using `ctx.scene3d.direct(ctx, shot)` may set `shot.planarGrasps`. Each entry binds one actor-owned rig to one of this shot's declared box-top anchors; the same solver can drive a figure or a mechanical assembly. Supply the **mounted** model root, its actual skeleton and three unique joint names, not a table of solved matrices:

```ts
const grasp = {
  id: 'tool-grip',
  rig: {
    root: model.scene,
    skeleton: skin.skeleton,
    asset: 'assets/rig.gltf',
    joints: ['shoulder', 'elbow', 'grip']
  },
  support: { instancePath: ctx.instancePath, objectId: 'carrier', resultName: 'grasp-point' },
  fromSeconds: 0.2,
  toSeconds: 1.4
}
```

Mount `model.scene` directly under `ctx.scene` after loading the declared asset, then pass `planarGrasps: [grasp]` to `direct`. The proximal, distal and terminal bones must be a direct chain. Both rest links point along their parent's local −Y; rotate the fixed rigid base to select a world-space plane. The terminal bone's origin is the world grip point. The phase is half-open and evaluated at the absolute shot clock; outside it the joints return to their bind rotations. The target may translate on the binding plane but may not rotate. Preparation checks the whole target path for reachability, including its closest approach to the root; folded or extended singularities, shared joint writers, and out-of-plane or unreachable targets are refused. One grasp cannot write an ancestor of another grasp’s fixed base. This does not provide general three-dimensional IK, authored joint-limit tables, a moving root, or collision or sound events. Root and contact ownership stay with their original producers.

#### Local fixed-step race preview

For a `shot.game-race` instance named `race`, pass `localPreviewInstance: 'race'` to `compileAssembly`. The separate `localPreviewEntry` uses the existing preview controls. Left/Right steer, Space accelerates. Frames and cameras only read the last committed source step; physics never advances while drawing or when paused. Saving and restoring the existing input prefix reconstructs a fresh local run with the wheel/contact solver used by ordinary offline captures. Live local keys do not alter the assembly, its ordinary capture page, the authored input script or the offline L2 result. The mounted static collision directory uses the declared position and collider snapshot. Edit those declarations and rebuild the scene to move or reshape a static collider; writes to frozen mounted values are refused. Deleting or redefining a Three renderer object's properties is not a collision-editing interface. The private preview receipt includes the steps actually evaluated and adopted contact evidence.

For a particular capture, pass `vehicleClock: { instancePath: 'race', authoredFps: 24, physicsFps: 120, maxStepsPerOutputFrame: 5 }` to `runAssembly` or `renderArtifact`. The first rate interprets existing authored action frames; the second advances physics; the project FPS still determines output samples. This option applies only to the selected `shot.game-race` instance and this invocation, not other vehicles, interactive preview, the Assembly JSON or CLI. Use one composed, unexposed worker; multiple capture segments must be contiguous from zero. Incompatible jobs requiring other camera witness timing or narration editing are refused instead of silently using a different clock. Without the option the asset's ordinary project time convention applies. A collision can send a vehicle backward without reverse input. Its world velocity and continuation state preserve that signed motion; the dashboard shows a nonnegative speed.


In the one-worker vehicle path, a direct SDK capture with `resume: true` and a partial range can reuse a sealed physical checkpoint when reopened under a new capture credential. It does not reuse old PNGs. The accepted vehicle, stage window, output and source clocks, physical dependencies and the already-adopted input prefix must agree; changed prior controls, geometry or rate require reconstruction. An input strictly after the last sampled source step does not discard an otherwise valid earlier checkpoint. At the last sampled step, the visible right side can already read a boundary contact without committing that step's event; its input must still match.

Chase damping is visual. A resumed capture can prewarm changed damping from its separate, verified world-sample sections and then reuse the same physical checkpoint. Archive records are a bounded, disposable local optimization (up to 8,192 consecutive samples per archived section and 48 MiB of derived view data per scoped output). Longer histories can be recorded as bounded sections. Incomplete or damaged archives cannot be substituted for world data; an older usable prefix or a cold capture remains valid.

### 跟随已提交镜头的屏幕标签

随包的 `examples/scenery/view-label-study.json` 演示跨组件标签。复制该 JSON 与
`components/shots/label-subject`、`components/hud/view-label` 到自己的工程，运行
`framegantry render --assembly view-label-study.json --format png-sequence --out out/view-label`。

镜头组件提供实际的不透明目标，按该时刻已经提交的视图发布 `ScreenProjection`。
HUD 通过 `resultRefs` 绑定目标，显示 `slots.label` 指定的文字。示例要求同一道锁定视图射线
命中目标自身的真实几何，作为定位参考，不证明目标已经通过最终渲染。目标隐藏、被遮挡、
遮挡未知或结果缺席时清除文字与引线，不重新计算相机、不沿用上一帧。
套用到自己的工程时，用 `slots.view` 指定 HUD 选择的投影视图身份，并让画幅与绑定的
投影生产者一致；绑定指向另一视图时不显示。示例默认隐藏离屏标签。提供
`slots.offscreen: "edge"` 可以提示已知左右方向，但不代表目标可见；正后方没有方向、
远近裁剪、视图缺席时仍不显示。

### 用已登记字体绘制图表

随包的 `examples/scenery/font-chart-study.json` 和
`examples/scenery/components/shots/font-chart` 演示用同一字形结果度量和绘制。
把它们复制到项目，在组件的 `assets/chart.woff2` 放入有权使用且覆盖示例文本及刻度字符的字体，
并核对组件 manifest 的 `bytes` 和 `sha256`。仓库的 `font-present` 主题字体匹配示例
默认登记；示例不额外打包字体。再用正常的 `framegantry render --assembly` 出图。

图表从已登记字体的字形行盒读实际刻度宽度，重叠只报告，不自动避让。把同一画面改成竖版，
长文会按实际字宽重新换行；高度不足时，示例会在画面节点的 `measurements` 文本中记录
`needed` 与 `available`，不把被省略的段落算成可放入。普通不绘制刻度文本的图表
仍不生成标签重叠结果。

#### Optional stance gaze

On an existing `ctx.scene3d.direct(ctx, shot)` support stance, set
`cast.stances[].gaze` to a world-space target and the actor rig's local
head limits in radians. Each interval is ordered as `[min, max]`; the
three intervals are X, Y and Z, with rotation composed in YXZ order.
The planted leg keeps its existing owner and target; gaze writes only
the named head joint, without turning the hips or moving the foot.

```ts
gaze: {
  target: [3, 2, 1],
  rig: { head: [[-0.25, 0.20], [-0.40, 0.40], [-0.10, 0.10]] }
}
```

After `take.setFrame(clock)`, `take.gazeAt(actorId, clock)` reads that
same adopted sample: the target, actual world direction, angular
residual in radians, and whether it was satisfied. Without a gaze
declaration, no gaze is solved or reported; an invalid declared target
or range is rejected with `E_CHARACTER_GAZE`. This component-local
option adds no persistent Assembly field.

Alternatively, `gaze.target` can be the exact `ResultRef` of a declared
same-shot moving set-piece anchor. The target is read at the sampled
source seconds, not at the previous rendered frame. An optional
`gaze.window: [fromSeconds, toSeconds]` is half-open within the stance;
outside it, the head returns to its bound rest orientation and there
is no gaze sample. In addition to the angular residual, `axisResidual`
reports the signed requested-minus-applied local X, Y and Z angles.
