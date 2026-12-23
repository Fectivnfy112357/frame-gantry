# 让多个机位读取同一个世界

[返回文档目录](../README.md)

先按[客户端 API](../reference/client-api.md)准备环境，再从[运行示例](render.md)开始。把[单机位脚本](world-example.mjs)复制到工作区内的空工程，先确认能编译、捕获和查出第 12 帧的世界位置与投影。下文说明如何改动轨迹、增加机位、接触和声音。调用脚本从工作区包根导入，组件使用宿主传入的上下文。组件只提供数据和外观，不需要自行推进时间或解接触方程。

## 从想得到的结果检索

```js
import { describeCapabilities, findCapabilities } from '@framegantry/compiler'

const catalog = describeCapabilities()
console.log(catalog.version, catalog.entries.length, catalog.gaps)
console.log(findCapabilities({ goal: '水滴' }))
console.log(findCapabilities({ goal: '探针旁显示读数', space: 'screen', inputs: ['position'] }))
console.log(findCapabilities({ phase: 'mount', result: 'length', devices: ['requiresThree'] }))
console.log(findCapabilities({ goal: '形变', devices: ['requiresThree'] }))
console.log(findCapabilities({ goal: 'shotEffects', phase: 'script', devices: ['requiresThree'] }))
```

目录包含脚本中的 authoring 成员、组件原语、已描述的三维操作及共享世界入口。每项用 `entry` 给出调用位置，`phase` 为 `script`、`mount` 或 `draw`，`guide` 指向下一份说明。对原语的输入摘要有疑问时，以其类型和使用说明为准。目录未提供每项的完整参数校验，缺项见 `gaps`。

检索按名字、说明或结果匹配 `goal` 子串。可给 `result`、`space` 和 `phase` 精确筛选，再用 `inputs` 列出已有输入。`inputs` 省略时跳过输入名检查，传空数组则列出所缺输入。设备与资源按 `devices` 列举，省略按没有相关能力处理。结果中的 `available` 表示给定条件满足，`missing[].needs` 列出缺失资源或输入，`conflicts` 列出不符的阶段、空间或结果。例如，屏幕标注需要 `screenProjection`，可以继续按这个结果找投影，再按 `position` 找运动源。`mount(state,ctx)` 把控制器存入 `state`，`drawAt(ctx)` 从 `ctx.el` 取回。

编译后可传 `findCapabilities({artifact, instancePath:'view', goal:'world.read'})`。此时资源改用已签发的实际宿主页与该实例的注入清单，用户填写的 `devices` 不再生效。产物被替换或文件缺失会拒绝。要回答某帧是否读过，还需查运行结果。

场景操作可以按中文职责、英文名或完整调用检索。例如“形变”和 `ctx.scene3d.geom.deformation` 指向同一入口。[格网散布和面积散布](render.md#贴坡运动与形变查询)分别用 `scatterOn`、`scatterArea`。搜“透射”可查到 [`ctx.scene3d.finish`](render.md#物理材质和照明) 的材质前置条件。搜“扫光”返回 `shotEffects.lamps` 的灯轨，与三维截面扫掠分别列出。

检索 `shotEffects` 时，四类脚本结果的 `example` 可直接作为编译选项中的 `shotEffects` 值，预算是该例的显式输入。视图、灯光和转场示例假设装配有覆盖 24 帧的 Three 实例 `stage`，挂载还须登记所用的 `actor` 点或 `main` 全层。启用镜头选项后才提供 `shot.bindings`，其中图层、图像、轮廓及姿态登记另需本实例的 `shot.transitions`。快门示例需编译 `subframe:true`，另在捕获时传入获授权的曝光参数。详见[视图与目标点](../rendering/capture.md#用实际物体控制摄影机)、[灯光](render.md#物理材质和照明)及[转场与快门](../rendering/capture.md#同一挂载内的转场与曝光)。

## 编译共享数据

`compileAssembly(assembly, { ...options, world })` 的第二个参数接受 `world`。省略时沿用旧工程。装配 JSON、RenderPlan 和捕获凭据保持既有格式。脚本用 `readWorldManifest(artifact)` 取得编译器保存的只读清单。它只接受本进程编译返回的原始产物，对无世界或复制的产物返回 `undefined`。清单中的实例名已经换成 `instancePath`。改播放速率、源输入或机位后要重新编译和捕获。

| 字段 | 含义和约束 |
|---|---|
| `id` | 工程内世界标识。运动对象和表面分别按类别命名，实例名不决定对象身份 |
| `surfaces` | 数组，每项 `{id,min,max,velocity}`。基础边界是世界坐标中的盒体，默认可穿过。可另选[支撑或水域](#支撑水体和场)，三轴的最小值须严格小于最大值。边界为源秒 0 的米制坐标，速度为米每秒。无接触时传空数组 |
| `sources` | 非空数组，每项 `{object,producer,readers,stepsPerSecond,sourceSeconds,surfaceIds,requireReplay}`。可选 `entity` 只关联既有且唯一的实体主实例 |
| `plays` | 每个对象至少有一次播放，每项 `{object,clip,playbackId,segments}`。同一对象的播放 ID 唯一，跨对象允许同名 |
| `sounds` | 可选数组，每项 `{track,object,surfaceId,asset,gain}`。同一轨道、对象和表面只声明一次。表面须在该源的 `surfaceIds` 内，增益非负。音源为生产组件清单已声明的 `kind: 'audio'` 逻辑路径 |

每个对象只有一名生产者 `{instance,key}`。读者用数组逐个授权，每项 `{instance,key,playbackId?}`。两者的 `instance` 均取装配组件的 `path`。同一实例内生产键要唯一，读取键也要唯一。可生产多个对象，或只生产而不绘制。一个物体供两个机位读取时，给 `readers` 加一项并在装配中提供对应新实例。保留原生产者和原播放即可。旧实体的 `additionalInstances` 仍只描述出场，不能替代读者授权。

`stepsPerSecond` 取正数，`sourceSeconds:[u,v]` 表示源窗 `[u,v)` 且 `u >= 0`。`surfaceIds` 只列采用的表面且不重复。用 `requireReplay` 数组声明希望验证的 `time`、`state`、`events`。声明本身不能证明已复现，数值与像素另看比较证据。

每个区间写成 `{outputFrames:[a,b],sourceStartSeconds:s,rate:r}`。输出帧窗 `[a,b)` 必须在工程内，端点为整数。输出帧 `f` 对应的源秒为 `s+(f-a)*r/fps`，支持分数帧。连续区间的两端和方向必须吻合。正速左闭右开，倒放包含源起点、排除终点。倒放起点不能是 `v`，每个负速段须指定一致的 `reverseEvents`，取 `mute` 不派发，取 `source` 按反向时间派发原始进入。零速为停顿，首次到达才派发，全程停顿不发声。跳剪、折返和重播分别新建播放。不同播放可重叠，读者须至少和授权的播放有一段交集。

## 设置分屏、晚入场与接触声

沿用[滑块示例](world-example.mjs)中的 `shot.slider` 和 `distance` 槽。把画幅改为 640×180，保留 24 fps 和 24 帧。以本节的 `components` 替换原装配的组件数组，移除标注实例并替换原 `world`。先省略 `sounds` 即可无声运行。

两个机位的 `mount` 只在 `ctx.instancePath === 'wide'` 时调用 `ctx.world.motion`，两者均调用 `ctx.world.bind('item')`。相机的 `fov` 可分别设为 45 和 35。把 `projectOpaqueAnchor` 第二参改为 `{width:ctx.rect.w,height:ctx.rect.h}`。回查时去掉原来的 `view:'view'` 过滤条件，或改成 `wide` 或 `close`。

```js
const components = ['wide', 'close'].map((path,i)=>({
  path,component:{id:'shot.slider',version:'1.0.0'},stage:'three',slots:{distance:1},
  startFrame:6*i,durationFrames:24-6*i,rect:{x:320*i,y:0,w:320,h:180}
}))
const world = {
  id:'lab',
  surfaces:[{id:'pool',min:[0,0,-1],max:[0.5,2,1],velocity:[0,0,0]}],
  sources:[{
    object:'slider',producer:{instance:'wide',key:'path'},
    readers:components.map(({path})=>({instance:path,key:'item'})),
    stepsPerSecond:120,sourceSeconds:[0,1],surfaceIds:['pool'],requireReplay:['state','events']
  }],
  plays:[{object:'slider',clip:'cross',playbackId:'once',
    segments:[{outputFrames:[0,24],sourceStartSeconds:0,rate:1}]}],
  sounds:[{object:'slider',surfaceId:'pool',asset:'hit.wav',gain:1,track:'impact'}]
}
```

输出帧 12 对应源秒 0.5，滑块首次进入 `pool`。此时 `wide` 与 `close` 的 `localFrame` 分别为 12 和 6，两条读取记录的 `indices` 都是 `[0]`。源秒 0.75 时离开。可从 `q.samples[0].reads` 和 `q.events` 核对。

需要接触声时，在组件目录放置 `hit.wav`，保留 `sounds`，并在写入 `manifest.json` **之前**声明资产。下例沿用示例的绝对目录变量 `component` 和 `join`，把 `readFileSync` 并入已有的 `node:fs` 导入。两个视图共用一次声音预定。全片从 0 开始时，`q.cues` 中的 `outputSeconds` 为 0.5，48 kHz 下 `absoluteSample` 和 `localSample` 都为 24000。

```js
import { readFileSync } from 'node:fs'
import { sha256Hex } from '@framegantry/schema'

const data = readFileSync(join(component, 'hit.wav'))
manifest.assets = [{kind:'audio',path:'hit.wav',bytes:data.length,sha256:sha256Hex(data),required:true}]
```

## 在组件中登记和读取

以下片段中 `ctx` 是组件的挂载上下文。源步率为 120，源窗为 `[0,1)`，生产者本地键为 `path`，读者本地键为 `item`。保留示例的视图和材质，按需要在挂载中更换输入。

```js
ctx.world.motion('path', {
  partId: 'tip',
  keys: [{ frame: 0, position: [-1, 1, 0] }, { frame: 120, position: [1, 1, 0] }],
  spray: { ratePerSecond: 1, windowSeconds: 1/16, lifeSeconds: 1/8, acceleration: [0, -9.81, 0] }
})
ctx.world.bind('item')
```

`frame` 按源步填写，键严格递增并精确覆盖源窗首尾，末键仅作插值端点。输入使用世界米制坐标，不接受未换算的父变换。省略 `spray` 则无发射。若启用，每次真实进入以接触点和外法向为起点，出生率为每秒粒数，发射窗和寿命用源秒，加速度为米每二次方秒。初始重叠、切触及退出不触发声音和喷溅。不得为同一事实另挂旧接触声音。

上述两个调用分别放在生产者和读者的 `mount` 内。宿主等所有组件、资源与领域准备成功后封存输入。允许使用无 Three 的 DOM 组件生产轨迹，且可省略其绘制函数。读者在同步 `drawAt(ctx)` 中调用 `ctx.world.read('item')`。返回只读数组，空档为 `[]`。晚开的视图仍读取同一源时刻。指定 `playbackId` 只取该播放，否则按播放声明顺序逐项绘制。每项包含以下数据。

| 字段 | 使用方式 |
|---|---|
| `object,clip,playbackId,segment` | 区分对象、片段、播放和零基区间 |
| `sourceSeconds,step,offsetSeconds` | 实际源秒、归属源步和步内秒偏移 |
| `position,velocity,surfaces` | 世界点、分段速度和已平移至该源秒的边界 |
| `events` | 恰在该时刻的源事件序号。帧间事件查完整记录，不能靠轮询本数组判定是否发生 |
| `particles` | 逐粒含 `surfaceId,crossingIndex,index,age,position,velocity`，年龄按源秒计算 |
| `contacts` | 处于半开接触窗内的表面、交次、相对最小角的局部坐标、入面法线、相对速度和 `kind`。透过区为 `inside`，平台为 `attached` 或 `sliding` |
| `feedback` | 下一源步起生效的水面尾流位置、时龄、方向和衰减强度，只用于后续显示 |

投影使用实例自己的画布尺寸。有设计布局时取设计宽高，否则取 `ctx.rect` 的 `w,h`，无矩形时取 `ctx.composition`。在 `ctx.onBeforePaintFromView` 回调内读取已采用机位，示例的 `projectOpaqueAnchor` 接收世界位置、视口和身份。两个视图各用自己的 `direct` 机位。像素坐标相对局部视口，换到合成画幅还需应用布局与实例偏移。既有 `resultRefs` 仍只绑定局部锚点和屏幕投影。

## 支撑、水体和场

默认表面是可穿过的盒子。可为表面另选以下一种行为。

- `support:true` 表示水平升降板上面。脚底轨迹在接触段的两个键都须位于移动后的板面内。局部水平速度决定贴合或滑移，离开不再返回对应接触，重新落板增加交次。穿透板面和未给出边缘键的跨边运动会失败。起始重叠不产生新冲击。需要复用另一个三维实例已求得的支撑位姿时，另在读者声明加 `support:true`，使该实例排在生产者之后。
- `water:{shoreSlopeX:0.5,wakeSeconds:0.25,decaySeconds:1}` 声明有界水域。平均水面为 `max[1]`，底床从 `min[1]` 沿正 X 每米升高 `shoreSlopeX` 米，整域按声明的 `velocity` 平移。可在 `water` 内加 `levels:[[0,0],[0.5,0.25],[1,0]]`，每个键为源秒和相对平均水面的高度增量（米）。键须递增并覆盖源窗，段内线性插值。绘制时从 `state.surfaces[i].wet` 读 `height,base,x0,x1,velocity` 得到瞬时高度、底床起点高度、湿区左右边界和水面速度。水深、碰撞、尾流和水滴使用同一水位记录。反馈不改写引发它的物理面。材质细波不参与接触。当前只处理水平面和沿 X 升高的斜岸。

可在 `spray.wind` 传下列三分量网格。输运从出生起按源步率取样，余步只用于当次观测。三维组件可在挂载时调用 `ctx.scene3d.field(spec)` 保存同一场，用 `sampleAt(position,seconds)` 读取风速，或用 `uploadAt(seconds)` 更新本挂载持有的 Three 数据纹理。纯脚本入口是 `@framegantry/raster/browser` 的 `prepareWorldField`，其 `textureAt` 返回不做颜色解码的 RGBA 浮点缓冲。

```js
const spec = {
  id:'wind',space:'world',origin:[0,0,0],basis:[[1,0,0],[0,1,0],[0,0,1]],
  spacing:[1,1,1],size:[1,1,1],location:'center',components:3,unit:'m/s',
  interpolation:'linear',outside:'clamp',encoding:'float32',times:[0],values:[0.5,0,0]
}
```

网格的分量、X、Y、Z、时间从快到慢排列。单层轴和单个时间键为常量。多层轴可取顶点 `vertex` 或格心 `center`，域外策略可选拒绝 `reject` 或钳制 `clamp`。单分量场用 `components:1`，单位为 `1` 或 `m`。坐标基不可奇异，步距为正，时间键递增。

## 在同一机位挂载点集

`ctx.scene3d.points(input)` 在挂载时将点批次加入本实例场景。点集以固定参考姿态建立对应。每次绘制用 `drawAt(frame)` 更新这一批次，`sampleAt(frame)` 只返回点身份和位置，`reference()` 返回各点各键的来源，`usage()` 统计本次页面所有点集的活动峰值、位置缓冲数和字节数。绝对帧可用 `ctx.clock.instanceStartFrame + ctx.clock.localFrame`。完整构造见[点集组件](../../tests/fixtures/lifting-stage/cloud.ts)。

| 输入 | 约束 |
|---|---|
| `id, count, seed, span, referenceFrame` | 名称、正整数点数、种子、实例内的全片半开帧窗、窗内参考帧。多视图显式给相同 `sharedSource` 和 `id` 且参考表完全一致时，活动点只计一次，缓冲分开计。活动点数按窗口汇总，上限 4096，采样时同时检查世界喷溅 |
| `frame:{node,local}` | 场景内节点和三维锚点。点云采用刚性基，参考姿态须保持静止。几何变更或卸载后重新准备 |
| `keys:[{at,parts:[{partition,count,samples}]}]` | 帧键递增并覆盖帧窗，各键分区一致且点数相同。显式点用 `samples:{kind:'points',owner:{node,local},positions,ids?}`，位置为三倍点数的 Float32Array。静态表面用 `{kind:'surfaces',regions:[{surfaceId,mesh,faces?}]}`，按世界面积抽样，保留面号、修订和重心 |
| `map,spread,maxDelayFraction` | `map` 可按显式唯一标签 `id`、顺序 `index` 或同一空间包围盒排序 `spatial`。聚散长度非负，最大延迟比例为 0 至 1 之间且不含 1，扰动在段端归零 |
| `fields,pointRadiusPx,color` | 解析场按声明顺序叠加 `{kind:'drift',direction,distance}` 或 `{kind:'vortex',center,axis,turns,falloff}`，距离按米，旋向按圈，衰减系数非负。点半径按输出像素，颜色为 Three 可解析颜色 |

## 造型参数与面来源

`ctx.scene3d.geom.solid({id,kind,...})` 在当前场景挂载静态网格。同一代内名称唯一。剖面默认使用 `material`，`slots` 可按面带名指定实际材质。返回的 `object` 为挂入场景的对象，实心和开口表面均按 `status:'solid'` 返回网格，闭合性另验。对表面用 `sourceAt(faceId)` 查来源与槽，几何或参考姿态变动后不可沿用。见[造型组件](../../tests/fixtures/lifting-stage/solid.ts)。

| kind | 形状输入与边界 |
|---|---|
| `revolve` | `radiusHeight` 为半径、高度对，`axis` 为非零轴，`divisions` 为整周等分数。截面 `profile` 取 `open` 或逆时针 `closed`，`caps` 取 `none/start/end/both`，仅开截面可加端盖。用 `hardVertices` 列原剖面锐点下标，`bands` 每段一个槽名。`fillets:[{vertex,radius,arcSteps,slot}]` 对凸角作指定半径的圆弧。相邻切距重叠时拒绝 |
| `extrude` | `section:{outer,holes}` 外环顺时针、孔环逆时针，各环只列一次顶点。正数 `totalDepth` 包含两端斜面。选配 `edge:{lateral,axial,steps}` 同时作用于外边和孔，侧移和轴深都为正时开启，中段深度须为正。端盖、外壁、孔壁及各自斜带分别标记 |
| `array` | 借用脱离场景的 `source` 网格。从初始变换沿 `axis` 展开 `count` 项，`pattern` 为 `linear` 或 `radial`，`pitch` 用米或度。绕 `pivot` 展开时由 `followRotation` 决定朝向。单材质不透明可选 `mode:'instances'`，其余用 `separate`。返回 `ids` 和 `placements` |
| `boolean` | 借入两个脱离场景的闭合静态网格 `left,right`，`op` 取 `union/intersect/subtract`。仅差集提供 `cutSlot,cutMaterial`，新切面追踪至右侧面组。包围盒分离的空交集返回 `status:'empty'`。共面歧义、开放操作数和无凭据零面拒绝。复杂自交和任意规模实时布尔无保证 |

## 定位与撤回局部修订

用编译器的 `readWorldSources(artifact)` 查看组件版本、装配位置、槽值和读取关系。实际用到的对象与视图以指定运行的读记录为准。要移动某个标注，先用原帧定位并做撤层对照，再把确认的实例名、原值、单位与可改范围交给编译器。当前只处理没有布局缩放的单个数值槽，局部像素与合成像素一一对应。

1. 调用 `prepareSlotRevision(artifact,{instancePath:'close-label',slot:'offset',from:-26,to:-38,unit:'px',allowed:[-60,0]})` 得到 `revision`。核对输入声明和原始装配后，返回候选装配、正反补丁与摘要。范围由调用方按设计指定。原值过期、绑定不唯一或单位不适用时拒绝准备。
2. 对原件和 `revision.candidate` 的同一区间分别完成编译、捕获、编码、核验及交付接纳。以两次的 `{outDir,runId,deliveryId}` 作为 `before` 和 `after`。用检查包的 `verifyRevision(revision,{before,after,object,view,marker,protectedBoxes})` 验证。色标为 RGB 三元组，保护区采用合成像素矩形 `{x,y,w,h}`，要保证不变的每个区域均需明确给出。
3. 将签发结果交给 `acceptSlotRevision(originalDoc,revision,checks)` 得到可采用的装配。缺少保护记录、原始帧或声音变化时拒绝。需要撤回时，用 `restoreSlotRevision(adoptedDoc,revision)` 核对当前版本并恢复原装配。文件保存和原文件格式由调用方管理。

完整调用和越界反例见[双机位标注修订测试](../../tests/contract/world-label-revision.test.mjs)。[核验范围](../quality/evidence.md#世界运行的可选核验)只涵盖实测区间和声明的保护对象。

## 检查读取和声音

```js
import { queryWorld } from '@framegantry/runtime'

const q = queryWorld(outDir, { runId: result.runId, object: 'slider', frame: 12 })
console.log(q.samples[0].states, q.samples[0].reads, q.events, q.cues)
```

按 `view` 缩小到特定三维机位，按 `instancePath` 查实例。用 `sourceSeconds` 反查 `outputs` 的所有时间点或停顿窗。用 `sourceRange` 限制源事件窗。读者的 `indices` 指向该次样本的 `states`。射线记录按[渲染指南](render.md)启用。声音预定在 `cues`，实际交付音轨由捕获结果的 `audioTracks` 交给后期。预定不证明成片实响，投影在画内也不证明无遮挡。

错误会指出失败阶段。检查 `E_WORLD_DEFINITION` 时先核对名称、实体、实例窗口、音频资产和播放端点。`E_WORLD_MOUNT` 检查重复、缺失、越权与过期的登记和读取。`E_WORLD_PREPARE` 检查键和源窗、盒体边界、数值精度与发射配置。实例释放后不能再用旧读句柄，重复采样不会追加事件。

## 用参数曲面和骨架控制同一张网格

在 Three 组件的 `mount(el, ctx)` 中给出局部米制形状和关节。下面的弯管沿 X 轴延伸，圆周沿 V 方向闭合。纹理坐标在接缝两侧分别保留 0 和 1，两侧共享法线。组件需声明并提供 `color.accent` 令牌。

```js
const { geom } = ctx.scene3d
const { geometry } = geom.parametric({
  segments: [48, 24],
  wrapV: true,
  flip: true,
  position: (u, v) => [u * 2, 0.1 * Math.cos(v * 2 * Math.PI), 0.1 * Math.sin(v * 2 * Math.PI)]
})
el.pipe = geom.skin({
  geometry,
  material: ctx.material('color.accent'),
  joints: [
    { id: 'root', position: [0, 0, 0] },
    { id: 'elbow', parent: 'root', position: [1, 0, 0] },
    { id: 'end', parent: 'elbow', position: [2, 0, 0] }
  ]
})
el.pipeQuery = geom.deformation(
  [{ surfaceId: 'tube', mesh: el.pipe.mesh }],
  { record: 'pipe', units: 'm', archive: false }
)
```

[参数曲面](../../packages/engine/scene3d/src/geometry/parametric.ts)的 `segments` 是 U、V 两向的正整分段数。`patches` 默认 1，设为正整数可一次生成多片互不连面的带或板。`position(u, v, patch, i, j)` 按片、行、列求值，前两个参数在单位区间内，后三个分别是从 0 开始的片号、列号、行号。回调应只由其输入和稳定参数决定，返回三个可存入 Float32 的有限数。默认正面沿 U 切线叉乘 V 切线，`flip` 翻转面序和法线。`wrapU` 或 `wrapV` 要求该向至少三段，末端位置从首端复制。整条开边收至一点时自动去掉冗余三角形。非法细分、其他塌缩面或无有效法线时抛 `E_PARAMETRIC`。单独使用曲面时自行创建并挂载网格。

[蒙皮](../../packages/engine/scene3d/src/geometry/skin.ts)克隆输入几何并挂入当前场景或场景内指定的 `parent`，无需再添加原网格。输入须有位置、法线、有效三角形和常规材质，避免额外顶点位移或自定义着色器绕过查询。只允许一个根，父关节先声明，静止位置都用网格局部绝对坐标。每个顶点投影到最近的骨段，在两端间线性分配权重，同距时取先声明的段。单关节对应刚性部件。可用 `weights(point, index)` 覆盖投影，返回一至四个关节名互异的 `[id, weight]`，例如 `[['elbow', 2], ['end', 1]]`。引擎归一化非负且总和为正的权重。

在 `drawAt({el, clock})` 中先更新整套局部四元数，再取同一姿态的表面。重复取帧不累积转角。

```js
const half = 0.35 * Math.sin(clock.projectSeconds)
const rest = [0, 0, 0, 1]
el.pipe.setPose([rest, [0, 0, Math.sin(half), Math.cos(half)], rest])
const sample = el.pipeQuery.at({ sourceSeconds: clock.projectSeconds })
const nearest = sample.nearest([1.8, 0, 0], 2)
```

姿态按关节声明顺序传入非零 `[x, y, z, w]`，错误输入不会改动之前的姿态。无效骨链、权重、姿态或失效绑定报 `E_SKIN`。组件卸载时自动清理，提前调用 `el.pipe.dispose()` 会移除绑定网格、释放克隆几何与骨架，原几何和材质仍由原持有方管理。
