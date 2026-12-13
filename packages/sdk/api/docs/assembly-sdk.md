# FrameGantry SDK 1.0

本文件随包安装，描述 **qpa/1.1.0 装配契约** 这一个入口。引擎事实（阶段、求解级别、原子目录、字段与空值口径）以包内运行时生成的 `DESCRIBE.json` 为准（由 `describe()` 的同一份数据导出），本文不复制它。

## 入口

- `framegantry preflight --assembly <file.json> [--quality <file.json>] [--out <dir>] [--json]` 编译并检查输入、组件和资源，尚未运行的模块保留缺证据状态。
- `framegantry render --assembly <file.json> [--quality <file.json>] [--check] [--format png-sequence|mp4] [--out <dir>] [--json]` 默认核对组件与帧，`--check` 执行输入、环境、页面就绪、帧捕获和输出检查。纯 PNG 无封装媒体、无音轨时相应检查返回 `not-implemented`。
- SDK 用 `compileAssembly(doc, { ...options, quality })` 编译，`runAssembly(compiled, { check: true, format: 'mp4' })` 执行。读取 `verdicts` 查看逐项结果。`framesDir` 指向最终帧，`outFile` 指向 MP4。`auditPublication(ctx)` 另行检查发布证据，开发渲染不授予发布资格。
- 底层调用可用 `renderArtifact`、`buildHyperframesArgv`、`loadTheme`。`inspectFilm`、`describe`、`checkDoc` 用于诊断和查询。错误类型包括 `SdkError`、`RefuseError`、`InternalError` 和 `QualityError`。
- 退出码 0 表示帮助或体检完成，10 表示阻断，11 表示拒绝装配，12 表示不可标合格，13 表示成片不可解码，20 表示用法错误。

## 长片捕获与音轨

以下示例假定编译时已给出 `quality.audio` 的主音源、响度和真峰值参数，片长超过 240 帧。只出画面时去掉 `quality.audio` 和 `audioMix`。

```js
const result = await runAssembly(compiled, {
  format: 'mp4',
  check: true,
  workers: 4,
  envDrift: true,
  segmentFrames: 240,
  resume: true,
  totalTimeoutMs: 1200000,
  stallGapMs: 45000,
  audioMix: {
    main: { sourceOffsetSeconds: 0, fadeOutSeconds: 0.8 },
    tracks: [{ src: '/project/click.wav', startSeconds: 2, durationSeconds: 0.4, gain: 0.6 }]
  }
})
console.log(result.reusedSegments, result.exitCode)
```

- `segmentFrames` 是每段最多捕获的帧数，缺省整片一次捕获。技术分段不增加剪辑切点。`resume` 只用于多段，默认关闭。开启后在同一输出目录以相同输入再次运行，复用通过凭据、分段、环境、帧和日志核对的整段，其余段重拍。返回的 `reusedSegments` 从 0 编号。以最终检查和封装结果为准，单段元数据不代表整片完成。
- 时间选项以毫秒计，默认读取编译计划。主画面的新捕获进程共用 `totalTimeoutMs`，含排队。单个进程内 `stallGapMs` 控制最长无进展时间。探针、调色、编码和输出检查各自执行。`segmentFrames` 和两个时间选项均须为正安全整数，非法值抛出 `QualityError`（11）。多 worker 必须明确允许环境偏离。
- `audioMix.main` 控制原主轨，`tracks` 添加本地音源，均可指定音源起点 `sourceOffsetSeconds`、片内起点 `startSeconds`、长度 `durationSeconds`、线性增益 `gain` 与淡入淡出秒数 `fadeInSeconds`、`fadeOutSeconds`。长度默认使用影片长度。淡入淡出之和不能超过指定长度。偏移为负或包络非法时抛出 `E_MIX_*`，未配置主轨或文件不存在时抛出 `QualityError`。混音后再归一化并从 MP4 解码测量。未传 `audioMix` 时沿用单音源路径。
- 捕获失败时从 `E_ASSEMBLY_CAPTURE` 读取 `logPath`、`killed`、`signal`、`exitCode`、`watch` 和预算。`watch.heartbeatFrames` 是最后观测到的宿主进度，不能作为断点帧号。`E_SEGMENT_FRAME_COUNT` 表示段内编号不完整。组件在就绪后绘制或提交画面出错时抛出 `E_COMPONENT_DRAW`，完整的 `cause` 带实例、帧号和原始消息。

## 生成人物静帧

Node 的 `illustrate(design)` 同步返回 PNG 字节。独立静帧无需装配文档，也不生成视频检查结论。

```js
import { illustrate } from '@framegantry/sdk'
import { writeFileSync } from 'node:fs'

const png = illustrate({ subject: 'bust', width: 480, height: 600, yaw: -35, pitch: 8, mood: 'joy' })
writeFileSync('portrait.png', png)
```

Pixi 组件在 `mount` 调用 `authoring.solve.illustrate(pixi, design)`。求解器创建与指定尺寸相同的受控纹理，放在组件原点。组件声明 Pixi 和 WebGL 能力，尺寸按组件画幅选择。装配图只传组件清单已声明的槽位。此函数不在 `drawAt` 暴露。

```js
export default {
  mount(el, { authoring, pixi }) {
    authoring.solve.illustrate(pixi, { subject: 'figure', pose: 'stroll', setting: 'rain', finish: 'print', width: 480, height: 680 })
  },
  drawAt() {}
}
```

两种入口共享下表。仅 `subject` 必填。颜色名称指定整套人物配色，角色随动作、风向和角度重算。没有参考图输入或自定义绘图回调。

| 参数 | 可选值与含义 |
|---|---|
| subject | `bust` 胸像、`figure` 全身、`floating` 漂浮人物、`eye` 单眼特写 |
| width、height | 各为至少 64 的整数像素。默认上限 2048，显式选择 fine 或 adaptive 时每边上限 4096。指定宽度时由构图推算缺省高度 |
| quality | 默认 `standard` 与 `fine` 都固定每像素 2×2 采样。后者允许更大画幅。`adaptive` 在轮廓和遮罩边缘保留 2×2，平坦区取中心样本，允许颜色微差 |
| seed | 0 到 4294967295 的整数，默认 0。分别控制晶体纹理、长发、窗灯和空气粒子。独立于装配种子 |
| iris | 默认 `classic`，`crystal` 随配色生成纤维和局部高光。闭眼时跳过虹膜 |
| framing | `full`、`face`、`eye`。单眼主体固定为 eye，其他主体默认 full |
| yaw、pitch、tilt | 左右转头 ±90°、俯仰 ±25°（正值抬头）、画面内侧倾 ±20°。角度相对躯干 |
| mood、gaze、pupil | `quiet`、`joy`、`thoughtful`、`rest` 闭眼、`wink` 眨眼。视线 −1 到 1，瞳孔比例 0.5 到 1.4 |
| hair、volume、wind | `bob`、`waves`、`tail`、`knot`、`flowing` 长发。头部体量 0 到 1，风向强度 −1 到 1 |
| palette、tone | `copper`、`lagoon`、`plum`、`rose`。肤色为 `peach`、`honey`、`umber` |
| finish、detail | `cel` 原色、`comic` 网点、`print` 纸纹。细节量 0 到 1，影响虹膜、裙褶和漂浮发束等局部密度 |
| pose、setting | 仅 figure。姿态为 `rest`、`sing`、`dash`、`balance`、`stroll` 撑伞、`pray` 合十（默认闭眼、俯首 12°）。环境为 `paper`、`sunset`、`garden`、`rain`、`arcade` 拱廊、`avenue` 夜街。完整环境只在 full 取景生成 |
| alignment | 仅 figure 的 full 取景。默认 `center`，`left` 或 `right` 在可用留白内偏移人物，拱廊与夜街的消失点跟随主体 |
| clothes、build、stature、energy | 仅 figure 和 floating。服装为 `coat`、`silk`、`track`、`apron`、`gown` 长裙。体宽、身高和动作幅度各为 0 到 1 |

未知字段、越界值和不适用的主体选项抛出 `E_AUTHORING_ILLUSTRATION`，读取错误的 `path` 定位字段。缺少 Pixi 挂载环境时报同码和 `/pixi`。这些参数描述有限造型空间，不承诺所有姿势无穿插。挂载时只生成一张静帧。

同一入口可以更换场景与取景。独立 PNG 不要求客户端划分采样区域。

```ts
const design = { subject: 'figure', palette: 'rose', hair: 'flowing', iris: 'crystal', seed: 46 } as const
const hall = illustrate({ ...design, pose: 'pray', clothes: 'gown', setting: 'arcade', quality: 'adaptive', width: 3200, height: 1800 })
const street = illustrate({ ...design, pose: 'dash', clothes: 'track', setting: 'avenue', alignment: 'right' })
const eye = illustrate({ ...design, framing: 'eye', mood: 'joy', yaw: 20 })
```

装配捕获时，即使未启用检查，`runAssembly` 和 `renderArtifact` 收到宿主的挂载失败记录也会抛出 `E_COMPONENT_MOUNT`。读取 `error.logPath` 查原始日志，完整的 `error.cause` 含 `instance`、`component`、`code`（无原始码时为 null）和 `message`。仅有聚合就绪失败时抛出 `E_PAGE_READY`，原因是失败列表。日志被截断时保留原因原文。捕获日志缺失不能证明页面成功就绪。

## 根的顺序与合并规则

**工程根 = 当前工作目录（`process.cwd()`），不是装配图文件所在目录**。

一个组件 id 只从一处取用，不合并、不覆盖：

1. 工程根的 `components/`（如存在）——与随包根同 id 时以工程根为准。
2. 随包根 `node_modules/@framegantry/sdk/components`。
3. 装配图 `roots.extras`（相对工程根解析；必须落在工程根内部，否则 `E_ASM_ROOT_OUTSIDE`）是**补充层**，只提供上面两处都没有的 id。同一 id 在额外根与工程根/随包根同时出现即 `E_ASM_ROOT_CONFLICT`（不是覆盖）；两个额外根同时提供同一 id、或同一根里出现两份同 id，也各自拒绝。

装配图不在当前工作目录时，组件不会从装配图旁边找：请在工程根目录运行，或把装配图移到工程根，或把项目组件根写进 `roots.extras`（同样必须在工程根内）。3D/游戏/主题不改变上述顺序。

## 组件表达

- 一个节点 = `{ path, component:{id,version}, stage, slots?, children?, startFrame?, durationFrames?, rect? }`；`path` 在树内唯一。
- `slots` 键必须在该组件清单 `inputs` 里；类型/范围在声明期拒绝（未知键不静默忽略）。
- `children` 只用于清单声明了容器的组件；实例路径按树位置规范化。

## 帧、时间与坐标

- `composition.durationFrames` 是绝对帧数；`fps` 唯一来源是计划。
- 实例 `startFrame` 是绝对帧起点，`durationFrames` 是长度；镜头的 `from/to` 是绝对帧闭区间（响应窗口同为闭区间）。
- 组件 `ctx.frameIndex` 是**实例内**偏移；`filmTime` 是绝对秒。
- 坐标单位：DOM 为合成画幅像素；three 为声明场景单位（`scale.unit` 只是标签，不做米制换算）。

## 资产与主题

- 资产由 `manifest.assets[].path` 声明，`ctx.asset(logicalPath)` 取用；未声明即拒绝。
- 外观只来自主题 token；SDK 不向组件暴露宿主元素或作者 raw，DOM 内容只能经 `ctx.dom` 声明：`tree`（**dom.declared-tree** 原子，声明式元素树，叶子可取 `div/span/strong` 与 `svg/circle/line/path/polyline/rect/text`，带封闭的 style/attrs 白名单与 `samplePath(d)` 纯数学弧长采样（不读 DOM 布局）），`box`/`text` 是它的两条便捷糖；three/pixi 仍经 `opts.three` / `opts.pixi`。
- 像素算子组件（栅格原子、粒子/精灵这类自画像素的 shot）不自己建画布：`ctx.pixi.texture({ width, height, x, y })`（**pixi.texture-source** 原子）由引擎持有画布/纹理/精灵与最近邻采样，组件只把一帧 rgba 缓冲交给 `commit(frame)`；尺寸或缓冲长度不符显式失败。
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

Pixi 使用 `await opts.pixi.vectorLayer(spec)`，three 使用 `await opts.vectorLayer(spec)`。DOM 按容器等比居中，Pixi 的位置是左上角，three 的位置是平面中心。三种入口都支持多轮廓 path、arc、命名面板间的 route、沿弧长的 marker 和 particles。可用 `clip: [x,y,w,h]` 裁剪，或用 `mask` 声明另一组原子，以其合成 alpha 作用于本层。遮罩和内容共享粒子预算。时钟由宿主根据实例起点和帧率提供，跳帧时重新计算。三维体积与遮挡仅支持显式世界盒。

## 读取输出

`renderArtifact` 返回的 `first.frames` 是原始捕获，`finalFrames.dir` 是最终序列目录。CLI 使用 `render --assembly ... --json` 返回的 `framesDir`。不要拼接固定的合成目录名。层组 LUT 只修改指定层的 RGB，按宿主顺序合成后再应用全片 LUT。涉及 DOM 或 Pixi 的层组及全片 LUT 必须声明 `includesDisplayReference: true`。捕获成功仍返回 12。

主题声明的字体相对该主题目录解析，工程主题整体优先。浏览器负责文本成形与换行，声明字体缺字会报告 `E_FONT_GLYPH_MISSING`。HTML 盒尺寸使用样式，SVG 几何属性只适用于对应的图元。

## 阶段与空值

- 阶段由清单 `modality/capabilities` 决定；three 需要 `requiresThree`。未知阶段不换臂。
- 求解级别 `solve.level` 的字段与预算见 `DESCRIBE.json`；解不出时不回落默认值。
- 缺声明写 `null`/未声明，不填 0。

## 拒绝与诊断

- 装配拒绝抛 `RefuseError`（`E_ASM_*` / `E_COMPONENT_REMOVED`），CLI 退出 11，并给声明内指针与替代建议。
- 成功也只返回 12（`status:"unverified"`、`deliverable:false`）；不产生发布合格结论。
- `inspect --media <film>` 只读成片：0 完成 / 20 用法 / 13 不可解码；不改出片、不给门禁。
