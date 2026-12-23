# FrameGantry 客户端 API 调用手册

这是当前源码工作区的客户端接入入口。**Node 脚本负责装配、编译、捕获、查询、编码与接纳。浏览器组件在挂载时创建资源，在绘制时按宿主时钟取样。** 本页维护调用顺序、参数位置、返回值和错误处理。完整输入字段见[契约](contracts.md)，模块依赖见[架构设计](../architecture/packages.md)。

- 初次接入从[可直接运行的客户端](#可直接运行的客户端)开始。
- 已有工程可直接查[编译](#编译装配)、[组件上下文](#组件生命周期与上下文)、[三维造型](#三维造型与材质)、[共享运动](#共享运动与跨实例结果)、[捕获](#捕获和恢复)、[选帧与交付](#选帧与交付)或[错误定位](#错误定位)。
- 要看完整工程，运行[滑块与屏幕标注](../guides/render.md)、[多镜头产品片](../../examples/veyra/README.md)、[霓虹港城市飞越](../../examples/estuary/README.md)、[雪寺与鲸竖屏短片](../../examples/moonwake/README.md)或[黄昏天桥](../../examples/skybridge/README.md)。

## 可直接运行的客户端

在[仓库根](../../package.json)用 Node.js 22.18 或更高版本与项目指定的 npm 安装一次依赖（`npm ci`）。工作区导出 TypeScript 源文件，以下命令直接执行 ESM。使用 HyperFrames 可启动的浏览器，编码需要 `ffmpeg`、`ffprobe`。三维和 Pixi 还需可用的图形环境。没有单独发布的 SDK 或项目 CLI。

从仓库根执行下列命令。它会创建独立的 `out/dot-*` 工程，在本地写入组件、输入记录和媒体。放在工作区内是为了让 Node 能找到私有包。`toolchainRoot` 指定引擎工具链，不能替代脚本自身的模块解析。

```bash
node --experimental-strip-types --input-type=module <<'JS'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly } from '@framegantry/compiler'
import { buildHyperframesArgv, renderArtifact } from '@framegantry/runtime'
import { postprocess } from '@framegantry/postprocess'

const toolchainRoot = process.cwd()
mkdirSync('out', { recursive: true })
const root = mkdtempSync(join(toolchainRoot, 'out/dot-'))
const outDir = join(root, 'output')
const component = join(root, 'components/effects/dot')
mkdirSync(join(component, 'src'), { recursive: true })
const theme = { id: 'night', primitives: {}, semantic: {
  'color.surface': '#142036', 'color.accent': '#ffb642'
} }
const manifest = {
  manifestVersion: '1.2.0', id: 'effect.dot', version: '1.0.0',
  modality: 'dom', granularity: 'effect', inputs: [], children: null,
  assets: [], timing: {}, acceptance: {}, failureHints: {},
  license: { source: 'local drawing', license: 'MIT', redistributable: true },
  randomness: { usesSeed: false },
  themeTokens: { consumes: ['color.surface', 'color.accent'], optional: [] },
  capabilities: { requiresThree: false, requiresWebGL: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: false, awaitReady: true, deterministic: true }
}
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(join(component, 'src/index.ts'), `
export default {
  mount(state, ctx) {
    ctx.dom.box({ x: 0, y: 0, w: 320, h: 180, background: 'color.surface' })
    state.dot = ctx.dom.box({ x: 12, y: 82, w: 16, h: 16, background: 'color.accent' })
  },
  drawAt({ el, clock, frames }) {
    el.dot.set({ x: 12 + 280 * clock.localFrame / Math.max(1, frames - 1) })
  }
}
`)
const composition = { id: 'moving-dot', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 7 }
const assembly = {
  assemblyVersion: 'qpa/1.1.0', composition, theme: { base: theme.id },
  components: [{ path: 'marker', stage: 'dom', component: { id: manifest.id, version: manifest.version } }]
}
writeFileSync(join(root, 'input.json'), JSON.stringify({ assembly, theme }))
const compiled = await compileAssembly(assembly, { root, toolchainRoot, outDir, theme, themeId: theme.id })
const { artifact, plan } = compiled
const capture = { workers: 1, envDrift: false }
const buildArgv = range => buildHyperframesArgv({
  ...capture, range, compositionFile: artifact.entry, outDir: join(outDir, 'frames'),
  compositionWidth: plan.compositionWidth, compositionHeight: plan.compositionHeight, fps: plan.fps
})
const result = await renderArtifact(artifact, plan, {
  ...capture, root: toolchainRoot, outDir, argv: buildArgv(), buildArgv, selfCompare: false
})
const { first, runId, audioTracks } = result
if (!runId || first.frames.count !== composition.durationFrames || first.frames.naming.gaps.length)
  throw Error('incomplete capture')
const movie = await postprocess({
  framesDir: first.frames.dir, fps: plan.fps, audio: null, audioTracks,
  encodeSpec: { ...plan.encodeSpec, streamLayout: 'video' },
  target: { lufs: null, truePeakDbtp: null }, outFile: join(outDir, 'dot.mp4')
})
console.log({ runId, count: first.frames.count, file: movie.mediaPath, audioError: movie.audioError })
JS
```

输出一秒、320×180、24 fps 的无声视频。首帧橙色方块的左边界在 x=12，末帧在 x=292。`output/frames/frame_000001.png` 对应工程帧 0。这个最小例只走普通捕获和直接封装。需要可复核的交付记录时，用下文的交付流程替换最后一次 `postprocess`。

## 包入口和能力检索

脚本按表从 `@framegantry/<包名>` 导入，类型与可见导出以对应包根为准。组件源码通过宿主访问引擎，不深导入 `src`、`internal` 或访问宿主全局对象。

| 包 | 客户端何时用 |
|---|---|
| [schema](../../packages/engine/schema/src/index.ts)、[registry](../../packages/engine/registry/src/index.ts) | 预检 `parseAssembly(input)` 的 `ok/doc/faults`，需要单独定位根时调用 `resolveAssembly(doc,{root})`。正常编译内含解析 |
| [compiler](../../packages/engine/compiler/src/index.ts) | 检索能力、编译、读世界清单和来源、准备或撤回修订 |
| [runtime](../../packages/engine/runtime/src/index.ts) | 构造捕获参数、执行、读档、比较及接纳媒体 |
| [postprocess](../../packages/engine/postprocess/src/index.ts) | 合成图层、选取音频窗、混音、编码与探测 |
| [validator](../../packages/engine/validator/src/index.ts)、[gates](../../packages/engine/gates/src/index.ts) | 扫描帧、分析报告、阶段检查、交付和修订核验 |
| [authoring](../../packages/engine/authoring/src/index.ts)、[det](../../packages/engine/det/src/index.ts) | 脚本准备形状、机位、运动、舞台及确定性计算。成员名含点时使用 `authoring['form.measure']` 这样的键 |
| [raster](../../packages/engine/raster/src/index.ts)、[game](../../packages/engine/game/src/index.ts)、[scene3d](../../packages/engine/scene3d/src/index.ts) | 离线像素处理、输入回放与仿真、模型和场景数据。挂载专用的 `ctx.scene3d` 由宿主绑定 |

```js
import { describeCapabilities, findCapabilities } from '@framegantry/compiler'

const { version, entries, gaps } = describeCapabilities()
const choice = findCapabilities({ goal: '扫光', phase: 'script', devices: ['requiresThree'] })
console.log(version, entries.length, gaps, choice.available, choice.missing, choice.conflicts)
```

`goal` 匹配 ID、调用名、说明和结果的子串。`phase`、`space`、`result` 精确筛选，传 `inputs` 才检查输入名，省略 `devices` 视为没有设备。读 `missing[].needs` 找缺项，读 `available[].example` 和 `constraints` 看用法。`gaps` 列出描述盲区。编译后改传 `{artifact,instancePath,goal}`，使用本次实例的注入清单。实例路径从 `compiled.interpretation.components` 取。可用性与实际采用分开核对。

## 编译装配

`await compileAssembly(assembly, options)` 返回 [AssemblyCompileResult](../../packages/engine/compiler/src/assembly.ts)。第一参是装配数据，第二参是编译选项。把两份输入和外部文件一起保存，以便以后重编。

| 位置 | 必填项、单位及默认行为 |
|---|---|
| `assembly` | `assemblyVersion` 用 `qpa/1.1.0`。`composition` 给出 `id,width,height,fps,durationFrames,seed`。`theme.base` 选主题，`components` 中每个实例有 `path,stage,component:{id,version}` |
| 实例节点 | `slots` 按清单填值。用 `startFrame,durationFrames` 指定活动窗，用 `rect:{x,y,w,h}` 限定画面。`resultRefs` 连接消费者与生产者。目录、阶段与能力标志见[外部组件](../guides/components.md) |
| `options.root,outDir` | 必填。分别为内容工程根和编译输出目录。并行任务分开输出，避免替换仍在使用的页面 |
| `options.theme,themeId` | 两个字段都传入。主题对象经 `theme.overrides` 解析，传 `null` 时得到空令牌表。保持 `themeId`、主题 ID 与装配选择一致。`themeFonts` 可覆盖主题字体声明 |
| `toolchainRoot,packagedComponentRoot` | 可选，默认分别为引擎源码根和该根下的 `components`。当前不随引擎附送组件。`allowFixtureRoot` 仅供隔离测试 |
| `quality` | 省略按空对象解析。实例、像素帧、颜色和音频参数见[项目质量](thresholds.md) |
| `world,shotEffects` | 分别声明共享源与镜头。只需要其中一项时可单独传入。两者都在编译选项层 |
| `pathTracing` | 可选布尔值。设为 `true` 时向 Three 工程提供物理积分器。组件在 [renderGraph 中选择 pathTrace](../rendering/compositing.md#用路径追踪绘制物理场景)，其它结点沿用原绘制方式 |
| `subframe,displayReferenceInstances,instanceShutter` | 子帧页、曝光外绘制的 DOM 实例、独立 DOM 快门缩放，按[合成约束](../rendering/compositing.md)使用 |
| `mediaLayer,localPreviewInstance` | 单个本地离线视频平面、受支持实例的本地预览。视频平面与本地预览、子帧曝光及非空显示参考列表互斥 |

`compiled.resolution` 记录命中的组件目录，`interpretation` 记录阶段和实例映射，`resolved` 为解析结果，`timeline` 为时间线。`plan` 给出实际尺寸、帧率和编码规格，`artifact.entry` 是页面。保留原始 `artifact` 和同次 `plan` 给捕获。`credentialDigest` 只用于关联。换进程后重编相同输入，保留原输出目录供续渲检查。

如果先做结构预检，使用下面的同步调用。它只检查装配数据，不读取组件文件。

```js
import { parseAssembly, canonicalPaths } from '@framegantry/schema'

const parsed = parseAssembly(assembly)
if (!parsed.ok) throw Error(JSON.stringify(parsed.faults))
const paths = canonicalPaths(parsed.doc)
console.log(paths.get('marker'))
```

## 组件生命周期与上下文

默认导出一个对象。`mount(state, ctx)` 在每次挂载时执行，可返回 Promise。`drawAt(ctx)` 由宿主同步调用，可能跳帧、重复或接收小数帧。`ctx.el` 是同一个实例状态对象。不要向其中写 `style`、`innerHTML` 或调用 DOM 方法。使用 `ctx.dom.box` 返回的句柄更新属性。纯生产者可仅提供挂载函数。

| 需求 | 挂载时 | 绘制时 |
|---|---|---|
| 定位与数据 | `ctx.instancePath, slots, instanceSeed, rect, composition, frames, fps` | 从 `ctx.el` 取保存的句柄，按 `clock.localFrame` 或 `frameIndex` 计算局部帧，`filmTime` 与 `clock.projectSeconds` 为工程秒 |
| 计算 | `ctx.authoring.solve` 准备 `layout, typography, timeline, sourceTime, characterTrack` 等 | `ctx.authoring.query` 提供 `motion, camera, path, anchor, screenLabel` 等查询，或调用已保存的 `at`。通道未注入时先查组件声明 |
| 通用原语 | `ctx.prim` 下的 `draw`、`composite`、`audio`、`det` 命名空间，如 `ctx.prim.det.ease(name,t)` | 同样可用 `ctx.prim`。绘制时还可用 `ctx.ease(name,t)` 和按本次帧时初始化的 `ctx.random()` |
| DOM 和原生矢量 | `ctx.dom.box(spec)`、`ctx.dom.vectorLayer(spec)` | 用句柄 `set` 更新，颜色使用已声明的主题令牌 |
| Pixi 和栅格 | `ctx.pixi.stage, PIXI, texture, vectorLayer` 与 `ctx.raster`。插画用 `ctx.authoring.solve.illustrate(ctx.pixi,design,position)` | 写入本实例拥有的纹理，按[栅格处理](../rendering/compositing.md)提交 |
| Three | `ctx.three, scene, camera, scene3d`。异步等待 `ctx.model`、`texture`、`environment` 等。用 `ctx.asset(logicalPath)` 解析清单路径 | `ctx.three, scene, camera` 仍可用。访问挂载期保存的对象和控制器，例如 `el.take.setFrame(clock)`。实际视图相关操作用挂载时登记的 `onBeforePaintFromView` |
| 跨实例 | `ctx.domain.publish` 与 `ctx.results.bind`，世界用 `ctx.world.motion/bind` | `ctx.results.read` 读单个具名结果，`ctx.world.read` 读零个或多个播放样本 |

`ctx.frames` 是实例持续帧数，`clock.instanceStartFrame + clock.localFrame` 为工程帧。禁止依赖上一次绘制推进状态。挂载结束前完成登记和必要加载。宿主释放所属资源，主动解绑时调用相应对象提供的 `dispose()` 或 `release()`。不要跨挂载复用材质、表面、纹理和读句柄。具体注入见[宿主实现](../../packages/engine/compiler/src/host-template.ts)和[求解通道](../../packages/engine/compiler/src/authoring-channel.ts)。

## 三维造型与材质

下列能力均在 Three 组件 `mount(el, ctx)` 中从 `ctx.scene3d` 获取。逐帧在 `drawAt` 更新绝对姿态、源时间与粒子，图内的视图参数由每次绘制时的 `prepare` 读取。

| 目标 | 入口与用法 |
| --- | --- |
| 回折曲面、关节赋权与变形 | [geom.parametric、geom.skin](../guides/world.md#用参数曲面和骨架控制同一张网格) |
| 共用三维场、分层体积、物理涂层与图案 | [noise3d、volume、layeredSurface](../rendering/assets.md#让体积和涂层共用三维噪声) |
| 太阳方向、云层与线性 HDR 环境反射 | [environment.sky](../rendering/assets.md#烘焙线性天空全景图) 生成光栅与光追共用的经纬全景图。用 `horizonWidthDeg` 控制地平线渐变，用 `clouds.detail` 调节细云混合量 |
| 多尺度磨损、压痕和水膜 | [weatheredSurface](../rendering/assets.md#烘焙可平铺的风化材质) 的 `weathering`、`wet` 生成标准物理材质 |
| 阴影、深度、多分辨率图层、高光和输出滤色 | [renderGraph、depth](../rendering/compositing.md#在一个组件内合成多个三维场景)，图级 `highlights` 先于 `filter` 执行 |
| 物理反弹、反射、透射、光圈与降噪 | [pathTrace](../rendering/compositing.md#用路径追踪绘制物理场景) 提供 `denoise` 参数，自动判断能否复用最近一次几何 |
| 独立碎屑、反弹与首次碰撞飞溅 | [particles](../rendering/compositing.md#按源时间绘制弹道粒子) |

[空间采样与景深](../rendering/camera-sampling.md#空间采样与景深)由主题和机位配置。已捕获样本的[离线曝光积分](../rendering/compositing.md#快门曝光与显示参考)从 Node 包 `@framegantry/runtime` 取 `resolveExposurePixels`。

[雪寺与鲸](../../examples/moonwake/README.md#核对引擎和组件的分工)给出曲面、骨架、涂层图案、分层雾和滤色共同使用的完整接法。

[黄昏天桥](../../examples/skybridge/README.md#复用场景部件)演示如何在同一机位对照白模、光栅与路径追踪，复用环境图、风化材质和车流的绝对时间轨迹。

以下片段放进异步 Three 挂载函数。要求组件消耗 `color.accent`、`material.roughness`、`material.metalness`，主题提供颜色和数值字符串，并已配置相机及光照。把这一段接入[三维示例](../guides/world-example.mjs)时，把第一个 `mount(el, ctx)` 改为 `async mount(el, ctx)`，给清单的 `themeTokens.consumes` 增加两个 `material.*` 键，再替换从创建 `block` 到赋值 `el.block` 的三行，保留原有投影与运动。

```js
const stock = ctx.material('color.accent')
const template = ctx.scene3d.geom.solid({
  id: 'panel', kind: 'extrude', material: stock, totalDepth: 0.2,
  section: { outer: [[-0.2, -0.2], [-0.2, 0.2], [0.2, 0.2], [0.2, -0.2]], holes: [] },
  edge: { lateral: 0.015, axial: 0.015, steps: 3 }
})
if (template.status !== 'solid') throw Error('missing panel')
template.object.visible = false
const block = new ctx.three.Mesh(template.object.geometry, stock)
ctx.scene.add(block)
await ctx.scene3d.finish(block, 0, {
  base: {
    kind: 'metal', color: { key: 'color.accent', as: 'srgb' },
    roughness: { key: 'material.roughness', as: 'number' },
    metalness: { key: 'material.metalness', as: 'number' }
  }
})
el.block = block
```

`solid` 自动挂入静态对象。需要移动时像上例一样共享几何，别把运动副本当成模板调用 `sourceAt`。修改顶点属性前克隆几何。拉丝需要有效切线，见 [VEYRA 的周向切线与清漆](../../examples/veyra/src/parts.ts)。更多参数见[旋转、阵列与布尔](../guides/world.md#造型参数与面来源)。局部纹理可用 [ctx.shader](../rendering/assets.md#绑定着色器输入)。

编排镜头时在 `shotEffects` 给出 `views`、`lamps` 或 `cuts`，同时提供 `limits:{residentBytes,scratchBytes,vertices,indices,points}`。用 `ctx.scene3d.bindings.point(id,mesh,local)` 把脚本目标绑定到当前场景。先查[完整机位轨道](../rendering/capture.md#用实际物体控制摄影机)，再按[灯轨说明](../guides/render.md#物理材质和照明)选择光源与反射卡。实际配置见 [direct.mjs](../../examples/veyra/direct.mjs) 和 [stage.mjs](../../examples/veyra/stage.mjs)。

## 共享运动与跨实例结果

在[滑块示例](../guides/world-example.mjs)中，运动、屏幕投影与事后查询分三步。

1. 脚本把 `world:{id,surfaces,sources,plays}` 交给编译器。一个源声明 `producer:{instance:'view',key:'path'}`、`readers:[{instance:'view',key:'item'}]`，用 `stepsPerSecond:120`、`sourceSeconds:[0,1]` 指定源窗。每次播放通过 `segments` 把工程帧换算到源秒。
2. 组件挂载时 `ctx.world.motion('path',{partId:'center',keys})` 登记源步 0 到 120 的位置，`ctx.world.bind('item')` 绑定读取。绘制时遍历 `ctx.world.read('item')`，使用每项的 `position,sourceSeconds,contacts,particles`。示例只有一次播放，才可直接取首项。帧间事件从档案查。
3. `src/domain-results.json` 声明结果端口，生产者 `ctx.domain.publish` 给出引用、空间、窗口及采样函数。标注用 `resultRefs` 引用 `{instancePath:'view',objectId:'slider',resultName:'center'}`，挂载调用 `ctx.results.bind('anchor','screenProjection','screen',true)`，绘制用 `ctx.results.read('anchor')` 取 `point`。可选且未提供的引用返回 `null`。

编译时 `readWorldManifest(artifact)` 查源和播放，`readWorldSources(artifact)` 查组件和槽位。只有启用世界的运行才能调用 `queryWorld`。无世界的普通捕获也可以有 `runId`，查询世界会报 `E_WORLD_QUERY: world disabled`。运行后从 `@framegantry/runtime` 调用 `queryWorld(outDir,{runId,object:'slider',view:'view',frame:12})`，检查 `samples[].states` 与 `reads`。改用 `sourceSeconds` 可反查 `outputs`。归档射线用 `await queryArchivedRay(outDir,{runId,rayKey,request})`。比较用 `compareWorldRuns(a,b,options)`，参见[查询与比较](../rendering/capture.md#如何比较两次运行)。

若需要编辑已验证的数值槽，按[局部修订](../guides/world.md#定位与撤回局部修订)在 compiler 里 `prepareSlotRevision`，分别捕获并接纳原件和候选，交给 gates 的 `verifyRevision`，再用 compiler 的 `acceptSlotRevision` 或 `restoreSlotRevision`。保存文件由调用方负责。

## 捕获和恢复

`buildHyperframesArgv(options)` 返回字符串数组，`await renderArtifact(artifact,plan,options)` 返回 [SegmentRenderOutput](../../packages/engine/runtime/src/render-segments.ts)。两个入口的 worker 和环境参数保持一致。普通捕获按上例传整片 `argv`，编译的 `root` 指向内容工程，捕获的 `root` 指向工具链。

| 目的 | 做法与检查 |
|---|---|
| 常规可回查运行 | `workers:1, envDrift:false`。有共享世界时必须如此。`selfCompare` 省略时按计划决定是否自对照。检查 `first.frames.count`、`naming.gaps`、`runId` 与 `selection`，缺归档时不可假定运行已发布 |
| 片段 | 额外传 `buildArgv` 与 `segments:[{index:0,start:12,end:23,frames:12}]`。段尾含第 23 帧。首张文件编号从 1 开始，回查仍用绝对帧 12 |
| 续渲 | 传连续多段与 `resume:true`。重新编译相同工程，复用输出目录，逐段检查 `segments[].reused`。保留日志、段凭据与启动档案 |
| 曝光 | 编译传 `subframe:true`，捕获再传 `exposure:{samples,shutter,authorized,shot:{start,end}}`。`samples` 为正整数，`0 < shutter ≤ 1`，180° 对应 0.5，`authorized` 必须为 `true`。`shot.end` 为镜头最后的绝对帧时，`cuts[].span` 排除右端。技术分段不裁快门 |
| 分层 | 已绑定图层组时传 `layerCapture:true` 与 `buildLayerArgv`，按层页面构造参数。与曝光互斥 |
| 预算 | `totalTimeoutMs` 控制时间上限，`stallGapMs` 控制停滞容限，`recordBudgetBytes` 限制单次启动的原始提交字节数。检查日志再调整 |

单段示例见[局部导出](../rendering/capture.md#单独导出非零起点的片段)。按规划器自动分段时，`planSegments(plan, ranges, options)` 接受 `{start,end}` 数组，返回带 `index,frames` 的段表。`options.frameBudget` 可增加技术切点。`options.partial` 允许不覆盖全片，非零起点仍要在 `allowedCutFrames(plan)` 中。直接传 `segments` 时，运行时核对区间连续、编号唯一、范围合法且 `frames === end-start+1`。

分层捕获需要编译产物已经绑定[非恒等的分层 LUT](../rendering/compositing.md#颜色与顺序)。先用 `layerCapturePlanOf(artifact)` 检查，返回 `null` 时不能打开这一模式。以下函数与最小客户端的 `capture,plan,outDir` 共用配置，连同 `layerCapture:true` 交给 `renderArtifact`。

```js
import { layerCapturePlanOf } from '@framegantry/runtime'

const layers = layerCapturePlanOf(artifact)
if (!layers) throw Error('no bound layer pages')
const buildLayerArgv = (id, range) => buildHyperframesArgv({
  ...capture, range, compositionFile: layers.binding.entries[id].file,
  outDir: join(outDir, 'frames'), compositionWidth: plan.compositionWidth,
  compositionHeight: plan.compositionHeight, fps: plan.fps
})
```

## 选帧与交付

普通预览可直接把 `first.frames.dir` 给 `postprocess`。有曝光时取 `selection.framesDir`，分层时先 `await gradeLayersAndComposite(selection.input)`。世界音轨用 `audio:null,audioTracks:result.audioTracks`，有轨才选 `video+audio`。读取 `movie.probe`、`movie.audio` 和 `movie.audioError`。自定义编码要单独保存处理依据。

需要可回查的交付时，使用[完整接纳代码](../rendering/media.md#选帧与交付核验)。各步必须传同一次运行的原始结果。

| 顺序 | 调用与结果 |
|---|---|
| 1 | runtime 的 `requestDelivery(outDir,{runId,encodeSpec,target,composite,gains})` 检查帧选择和音轨并分配交付目录。`composite` 只在分层时传，`gains` 可省略 |
| 2 | postprocess 的 `await postprocess(request)` 返回媒体与 `receipt` |
| 3 | gates 的 `await verifyDelivery(request,receipt)` 核对媒体和选择，返回 `checks` |
| 4 | 同进程 runtime 的 `acceptDelivery(outDir,{runId,receipt,checks})` 返回 `deliveryId` 等。`queryDelivery(outDir,{runId,deliveryId})` 返回记录数组，检查 `status` |

要做质量分析，用 validator 的 `openFrameSource(dir)` 和 [`scanSequence`](../quality/output.md) 获得帧统计，再将统计、计划、清单集合和工具版本等交给 `validateOutput`。阶段检查先从 `@framegantry/gates/all` 调用 `registerAllGates()`，再从 `@framegantry/gates` 调用 `await runGates(stage,ctx)`。阶段上下文和证据边界见[质量检查](../quality/evidence.md)。媒体接纳与整套发布审计的结论各自独立。

## 错误定位

| 症状或代码 | 首先检查 |
|---|---|
| 无法解析私有包 | 脚本文件是否位于能解析工作区依赖的目录，是否从仓库根安装 |
| `E_ASM_STAGE_MISMATCH`、装配拒绝 | 看 `faults` 中的 `pointer,stage,what,why,alternatives`，对照清单模态、能力标志、版本与槽位 |
| `E_CAPABILITY_INSTANCE`、`E_CAPABILITY_STALE` | 传本进程原始产物、实际路径，检查宿主页或 vendor 是否被覆盖 |
| `E_HOST_HANDLE_REMOVED`、`E_DOMAIN_REFERENCE_UNUSED` | 使用状态对象与受控 DOM 接口，在挂载期绑定每个已声明引用 |
| `E_WORLD_DEFINITION`、`E_WORLD_MOUNT`、`E_WORLD_PREPARE` | 依次核对工程关系、实例权限、源窗与轨迹端点 |
| `E_EXPOSURE_LINEAR_COMPOSITION` | 查实际提交的透明材质、主视图和当前不透明绘制回执。裁掉画面中的透明物体仍可能提交绘制 |
| 少帧、黑场或无声 | 查[捕获日志](../quality/capture.md)、[实际解码帧和音轨](../quality/output.md)，区分捕获、选择和封装阶段 |

[返回文档目录](../README.md)
