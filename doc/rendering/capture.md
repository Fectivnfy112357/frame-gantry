# 捕获、分段与复现

## 确定时间和环境

- 取帧以 `fps` 和绝对帧为基准。局部帧等于绝对帧减实例起点。`segments[].start/end`、`range.startFrame/endFrame` 和曝光 `shot.start/end` 包含末帧。实例活动窗、`world.plays[].segments[].outputFrames` 与 `shotEffects` 的 `span` 使用半开区间。取工程第 12 到 23 帧时，前者填 12 和 23，后者填 `[12,24]`。
- [启动参数构造器](../../packages/engine/runtime/src/argv.ts) 负责把帧区间转换成宿主接受的时间值，固定严格模式、硬件浏览器参数 `--browser-gpu` 和截图路径。分段与子帧采样都从这里构建参数。
- [浏览器选择](../../packages/engine/runtime/src/chrome-lock.ts) 按 `HYPERFRAMES_BROWSER_PATH`、`PRODUCER_HEADLESS_SHELL_PATH`、`PUPPETEER_EXECUTABLE_PATH` 的顺序处理路径。显式指定的程序探测失败时保留路径和原始错误。没有覆盖值时优先使用已缓存的锁定版本。已选路径只在捕获子进程中生效。实际版本取宿主启动行，缺少启动证据时版本和路径均记为 `unknown`。
- 多 worker 对照须通过引擎 `RenderOptions.envDrift` 明示允许环境偏离。声明环境偏离后不得沿用基准环境的合格结论。

## 从定位到原帧

启用世界时必须使用 `workers:1, envDrift:false`。只有单 worker 且未声明环境漂移的路径建立启动归档。需要 `runId`、选帧或交付回查时，先检查返回的 `first.archives`、`selection` 和 `runId`。编译页默认用于预览。捕获端从原页派生本次启动的独立入口，首个 `hf-seek` 等到组件、资产和领域准备完成，再绘制并提交。非零段的预热线索单独保留，首图仍对应段首绝对帧。捕获禁用跨帧静态去重，相邻像素可以相同。程序探针的首次定位只证明探测页就绪。

[运行归档](../../packages/engine/runtime/src/capture-archive.ts) 按启动保存原页、派生页、宿主编译页、trace 和请求。单行提交不超过 2000 字符。原始块在接收时分流，每次请求按页号、序号、定位时间、长度和摘要重组。捕获选项 `recordBudgetBytes` 可限制单次启动原始提交文件的字节数。断块、缺帧、越窗、预算不足或混入其它页面均拒收。复核宿主构建时重算保留副本摘要，并与 trace 的任务和哈希关联。文件归属与绘制覆盖可从记录核实，画面内容还需另查原帧。

## 分段与续渲

[分段规划](../../packages/engine/runtime/src/segments.ts) 检查边界、顺序、覆盖与切点。[`@framegantry/runtime` 的 `renderArtifact(artifact, plan, options)`](../../packages/engine/runtime/src/render-segments.ts) 用绝对帧调度，逐段记录证据。`planSegments` 在规划时核对 `allowedCutFrames(plan)`。运行时直接传入的 `segments` 不自动调用该规划器。需要按故事切点选择边界时先规划，技术切点单独处理。续渲前核对 [捕获凭据](../../packages/engine/runtime/src/credential.ts) 和盘上帧。即便帧数相同，页面摘要或分层集合改变也不能复用。

分段独立记录退出码、信号、主帧摘要、各层证据、日志摘要与运行环境。仅当宿主正常退出且出帧齐全才写入完成凭据。复用时预探测当前浏览器和设备，与实际捕获记录逐段核对。缺失日志、内容改变或设备不同都需要重新捕获。静默检测同时观察落盘帧与宿主进度。等待渲染锁与渲染中停滞应分开诊断。

`resume: true` 配合连续多段和单 worker 使用。跨进程续渲需在新进程重新编译相同输入，再指向同一个输出根。只有携带原启动归档、完整文件、世界输入前缀与游标的段才有资格复用。普通分段的完成标记为 `segment.meta.json`，曝光还需检查按采样计划签发的 `shutter.meta.json`。中断留下的工作目录无效。检查 `result.segments[].reused` 区分复用与重新捕获。按段完成只保证原序列可用，整片还需[选帧与交付核验](media.md#选帧与交付核验)。

## 单独导出非零起点的片段

以下代码可替换[最小客户端](../reference/client-api.md#可直接运行的客户端)中从 `const capture` 开始的部分，已导入的名称不重复导入。下面从至少 24 帧的普通工程取绝对帧 12 至 23。使用 `compileAssembly` 返回的 `artifact`、`plan`，以 `toolchainRoot` 指向安装工具链的目录，`outDir` 为本次捕获路径。构造整片参数后还要提供 `buildArgv`，以便宿主实际启动时得到段窗。

```js
import { join } from 'node:path'
import { buildHyperframesArgv, renderArtifact } from '@framegantry/runtime'
import { postprocess } from '@framegantry/postprocess'

const capture = { workers: 1, envDrift: false }
const buildArgv = range => buildHyperframesArgv({
  ...capture, range, compositionFile: artifact.entry, outDir: join(outDir, 'frames'),
  fps: plan.fps, compositionWidth: plan.compositionWidth, compositionHeight: plan.compositionHeight
})
const result = await renderArtifact(artifact, plan, {
  ...capture, root: toolchainRoot, outDir, argv: buildArgv(), buildArgv, selfCompare: false,
  segments: [{ index: 0, start: 12, end: 23, frames: 12 }]
})
if (!result.runId || result.first.frames.count !== 12 || result.first.frames.naming.gaps.length) throw Error('incomplete range')
const audioTracks = result.audioTracks ?? []
const movie = await postprocess({
  framesDir: result.first.frames.dir, fps: plan.fps, audio: null, audioTracks,
  encodeSpec: { ...plan.encodeSpec, streamLayout: audioTracks.length ? 'video+audio' : 'video' },
  target: { lufs: null, truePeakDbtp: null }, outFile: join(outDir, 'clip.mp4')
})
console.log(result.runId, result.first.frames.dir, movie.mediaPath, movie.probe.streams)
```

首图 `frame_000001.png` 对应绝对帧 12，声音按 [局部片段规则](media.md#导出局部片段) 裁剪。曝光取 `result.exposure.dir`，分层需等调色合成完成。上述示例只转交普通序列。核对导出的流、起点和解码内容后再判断画音同步。

## 离线查询一次捕获

从 `renderArtifact` 返回值保留 `runId` 和输出目录。用 [queryWorld](../../packages/engine/runtime/src/world-query.ts) 读取已有提交。示例工程见 [单物体导出脚本](../guides/world-example.mjs)。

```js
import { queryWorld } from '@framegantry/runtime'

const at = queryWorld(outDir, { runId, object: 'slider', frame: 12 })
const sample = at.samples[0]
const times = queryWorld(outDir, { runId, object: 'slider', sourceSeconds: 0.5 }).outputs
```

| 查询 | 读取范围 |
|---|---|
| `sources`、`plays`、`components`、`assets` | 生产者、读者、部件和资产来源。声明不证明实际读取 |
| `samples`、`outputs` | 按绝对帧查提交，按源秒反查所有播放。停顿给出整段。反查只换算时间，不补算缺失状态 |
| `reads`、`rays` | 读者持有当前样本索引。用原 `rayKey` 查执行过的射线，完整未命中与未记录分开 |
| `provenance`、`regionCandidates` | 带绝对帧和合成画幅内的 `region: {x,y,w,h}` 时，按布局框初筛实例、模块、槽位和实际读取。布局重叠不证明像素来源或可修改性 |
| `reads[].projections` | `pixel` 是视口内坐标，`compositionPixel` 是有明确布局依据时的合成坐标。遮挡与合成贡献仍需单独核验 |
| `events`、`cues` | 按对象及半开源窗 `sourceRange` 查询。播放提示来自完整源事件，实际声音须解码查验 |
| `identity`、`constraints`、`evidence` | 捕获身份、已接纳时基和约束，以及提交、原图和预定轨道的证据范围 |

用 `playbackId`、`clip`、`instancePath` 或 `view` 限定出场。`revision` 省略时以编译输入摘要为准。未知参数、错对象、越窗、缺视图、已损坏索引以及未启用世界的运行均会拒绝查询。保留整个输出目录和原资产位置，索引引用实际文件路径。只读查询不调浏览器，不派发事件。

在带世界记录的曝光运行中，`queryWorld(outDir, {runId, frame:3})` 给出整帧参照和 `exposurePlan`。用 `{runId, frame:3, sampleIndex:0}` 查该帧实际采用的首个子样本，索引从零开始。若另拍显示参考层，可用 `sampleIndex:'display'` 查那次独立提交。无对应页或索引越界时拒绝。返回的 `sampleFrame`、`seconds` 和读者 `localFrame` 对应实际采样时刻。核对 `weight`、`evidence.purpose` 与 `evidence.image`，可区分子样本原图、显示层和整帧参照。临时页内的 `pageSeconds` 不参与世界时钟换算。累积画面另查 `selection`。

现行索引保存选帧和来源。仍可按旧版索引查原有样本。缺少来源、视口或选帧记录时，不能据此反查区域或关联新交付。

### 从已有几何换方向求交

需要在捕获前为几何查询登记 `{ record: 'readerKey', units: 'm', archive: true }`。先从 `queryWorld` 读取原射线，再给同一实际时刻提出新的查询。

```js
import { queryArchivedRay } from '@framegantry/runtime'

if (!at.rays.length) throw Error('no recorded ray in this selection')
const { rayKey } = at.rays[0]
const answer = await queryArchivedRay(outDir, {
  runId, rayKey, request: { origin: [0, 0, 2], direction: [0, 0, -1], maxDistance: 5 }
})
```

运行端逐块核对小端浮点顶点、法线与整数索引，按摘要去重，相同拓扑下只更新变化的数据。一般查询只返回数组引用。复算核对实际目标、矩阵、修订和原命中，结果标为 `recomputed`。缺快照、错代或损坏均拒绝。读取其他时刻需要那个时刻自己的记录。二进制传输与普通请求共用每次启动的 `recordBudgetBytes`，预算不足时本次启动失败，已发布数据保持不变。

## 排查证据不全

- `FG_LOG_DAMAGED` 指出日志文件、首个损坏行和该通道损坏条数。有效实例仍参与核对。主题与求解降级事件全部损坏时按缺证据处理，不会报告零违规。
- `watch.malformedHeartbeat` 记录首个损坏心跳的位置。跨批次的半行等待下次读取，零帧或反复报告相同帧数都不延长停滞时限。独占进程锁等待与渲染停滞分别记账；排队仍计入总预算。
- `FG_SEGMENT_DAMAGED` 指明损坏的段元数据或帧。文件读取失败、图层验证错误和内部异常仍保留原始原因。
- 探针的 `fonts.families[].loadError` 保存主动加载失败的原因，同时保留字体的 `status` 和 `checkOk` 供回退检查。

## 用实际物体控制摄影机

`compileAssembly(doc, { ...options, shotEffects })` 接受 [ShotEffects](../../packages/engine/compiler/src/shot-effects.ts)。引用使用装配中的组件路径，点名只在所属挂载内有效。在 Three 组件的 `mount` 中将点绑定到本实例场景内的物体。可选的第四参 `true` 表示从封存开始世界矩阵不得改变。相机在组件本次更新后解算，轨道生效时不要再写 `ctx.camera`。下例假定 `stage` 覆盖绝对帧 0 至 23，页面由工具链照常编译和捕获。

```js
// 组件 mount 中，actor 已加入 ctx.scene
ctx.scene3d.bindings.point('actor', actor)
ctx.scene3d.bindings.point('front', actor, [0, 0, 1])
ctx.scene3d.bindings.point('back', actor, [0, 0, -1])
```

```js
// 调用方，limits 是本次工程申请的上限
const point = id => ({ instance: 'stage', kind: 'point', id })
const track = (from, to = from) => [
  { frame: 0, value: from, ease: 'linear' },
  { frame: 23, value: to, ease: 'linear' }
]
const shotEffects = {
  limits: { residentBytes: 67108864, scratchBytes: 16777216, points: 1000000, vertices: 100000, indices: 300000 },
  views: [{
    instance: 'stage', span: [0, 24], aim: point('actor'),
    move: { kind: 'dolly', axis: [0, 0, 1], distance: track(6, 4) },
    lens: { kind: 'fov', verticalDeg: track(45) },
    focus: { from: point('front'), to: point('back'), mix: track(0, 1), aperture: 1, range: 0.1 }
  }]
}
```

窗口右端不含，角度用度，点坐标和距离用场景单位。关键帧严格递增，覆盖窗口内所有整帧。区间由左键选择 `linear` 或 `smooth`，键外保持端值。轨道和灯光按真实绝对采样时间求值，只有快门倍率用输出帧中心选窗。

| 意图 | 取值与检查 |
|---|---|
| `orbit` | 动态 `aim`，正的 `radius` 和 `yawDeg`、`pitchDeg` 轨。保留整圈数 |
| `dolly` | 从目标指向机位的世界轴 `axis` 和正的 `distance` 轨。可改用 `lens.kind='lockHeight'`，提供 `points` 两点、占画高比例 `fraction`、`fovRangeDeg`。复核滚转后的画面高度 |
| `whip` | 固定眼点 `at` 和静态 `aim`，相对初始朝向取连续方位、俯仰轨 |
| `pass` | 用 `bindings.opening(id, mesh, { outer, islands })` 登记实墙。环由局部 XY 坐标对组成。沿世界 `path` 的累计弧长以 `progress` 从 0 到 1 单次穿过。给出 `opening` 引用、`direction`、`gaze`、`clearance` 与正整数 `subdivisionBudget` |
| `focus` | 两锚点分别取正向轴深，倒数按 `mix` 插值。需要透视、实深度及景深合成，拒绝与自动对焦或多空间样本叠用 |

开口支持单片刚性平面墙，本地正 Z 为前，外框矩形、双面不透明实心材质。三角补集必须与声明的孔和岛吻合。主机在实际机位提交时复核原始几何、可见性和材质。[净空检查](../../packages/engine/compiler/src/adapters/passage.ts) 对直线切向、固定投影用扫掠截面，固定目标或变投影用最大角点半径保守包围。切线不连续、路径端点落在门面、预算不足或无法证明净空均拒绝。

### 同一挂载内的转场与曝光

将 [TransitionCue](../../packages/engine/compiler/src/shot-effects.ts) 放入 `shotEffects.cuts`。用 `bindings.view('a', ctx.scene, 'primary')`、`bindings.layer('main', 'a', 'full')`、`bindings.output('color', 'main', 'linear')` 分别登记主视图、全层和图像。双源的第二视图以独立 `Three.Scene` 登记为 `mapped`，其余登记步骤相同，各用独立名字。引用结构和点相同，将 `kind` 换成 `view`、`layer`、`image`、`rings` 或 `opening`。

- `leak` 在主层线性预乘颜色上加光带，中心为左上原点 UV，宽度以画高为单位。可用 `bindings.rings(id, node, records)` 限定覆盖。首环 `{id, points, hole:false, parent:null}`，后续孔的 `parent` 指向首环名。只支持独立全层。
- `match` 的 `alignCut` 要求已声明硬切、单个固定视图，出镜和入镜各自提供一对可独立重放的锚点。按投影相似变换对齐入镜并按 `release` 回到原位。两锚对齐不保证轮廓一致。`contour` 在同一时刻用两套不透明视图和显式配对环合成，孔必须完整配对。
- `portal` 和一次 `frontToBack` 穿越同窗直到实例尾。出口孔按入口局部横坐标反号并逆序，逆向拍摄时交换场景及门基。主视图实深度决定入口前景是否遮住出口，出口仅绘本侧实体。拒绝递归、快门、焦面、透射与不明遮挡。
- `shutter` 使用 `{kind:'shutter', span:[12,24], target:'scene', scale:0.5}`，也可把 `target` 换成 `{dom:['title']}` 缩短独立 DOM 的曝光。需编译 `subframe:true` 并在 `renderArtifact` 中启用已授权曝光。整景零倍率只取一次中心，独立 DOM 零倍率锁定本实例在中心时刻，其余实例继续按计划采样。技术分段不充当硬切。

[目标预算](../../packages/engine/compiler/src/shot-capacity.ts) 汇总整页挂载实例的新增常驻载荷，暂存按逐个绘制的峰值检查。上限覆盖受管数据，不代表驱动实测显存。检查捕获日志中的 `__renderSdk:adopted-view`、`__renderSdk:opening` 与 `__renderSdk:effect-capacity` 时须同时核对相应帧和提交来源。离屏输出和主视图定位证据不可互用。

### 硬切两侧独立取样

静止时登记 `bindings.point(id, group, local, true)`。对于移动物体，先把图形的根组直接加入场景，再以 `bindings.pose(id, group, {span, position, rotationDeg})` 声明位置及可选的 XYZ 欧拉角轨道，两者均按三个分量传轨。根组仅在指定半开窗内出场，在该根组登记点时保留默认的非静态模式。不要在 `drawAt` 重写受管姿态、缩放或可见性。[移动指示牌示例](../../tests/fixtures/cut-registration/source.mjs) 演示两段互斥的出场窗。

准备阶段按 `cutFrame-1` 与 `cutFrame` 分别求各自姿态，将对应实体几何的副本提交到临时画面。两次都取得投影后仅保留配准数值，释放临时目标和网格。预取不调用组件绘制，不重复派发世界事件。正式提交边界帧时再核对相应一侧的物体、投影和实际绘制。用 `__renderSdk:alignment` 查看两次取样时刻和坐标。该路径只接纳能独立重放的普通不透明网格与分组。未登记数值轨的自管运动、骨骼和自定义顶点变形不满足此条件。

## 如何比较两次运行

先对比 [指纹字段](../../packages/engine/schema/src/fingerprint.ts) 中参与比较的内容，再检查相同帧的像素。相同声明不保证运行环境相同。改变浏览器、驱动、并行度、尺寸或后端时，记录变更，并把结果限定在对照条件内。

对于镜头随机跳转，单独捕获目标帧并与顺序播放结果对照。端点误差先检查秒与帧的转换，间歇性差异先检查异步资源和跨帧累积状态。

调用 [compareWorldRuns](../../packages/engine/runtime/src/world-comparison.ts)，两端各提供 `{ outDir, runId, fingerprint }`。启用世界后还要核实世界定义、求解输入、捕获凭据、环境与交付映射。缺指纹时只能查看逐项比较，显式 `requestC2` 沿用对照模式。分开报告时钟、状态、事件、数值、原始 PNG 的相等性及首处差异。相同结果只说明相应范围可重复，物理正确性和最终解码另验。

[返回文档目录](../README.md)
