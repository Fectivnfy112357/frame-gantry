# 运动准备、相机与信号采样

在宿主挂载时使用 `ctx.authoring.solve`，保存准备结果。绘制时按原帧号或源秒查询同一对象。输入数据、动画、皮肤、目标轨迹或时钟改变后重新准备。查询不会推进模拟、改变先前结果或发送事件。

## 时间线与角色

`solve.timeline(doc, options)` 返回 `durationFrames`（默认取文档时长，可由 `options.durationFrames` 覆盖）、保留的源帧号 `frames`、同序的轨道列 `values` 和挂载内的 `at(frame)`。稠密模式下列下标等于源帧号。稀疏模式下以 `at` 查询原始整数帧，按实际相邻帧号插值。序列化只保留数据与帧索引。轨道片段按左闭右开计算，重叠时后声明者优先，空窗为零。

`bytes` 按保留的行数 × 列数 × 8 计量数值载荷，`indexBytes` 单列帧索引。构造时按列收集保留值，逐个比较被省略帧，不分配全时长转置表。数值预算不含运行时对象开销、输入文档或临时行。只有显式 `onOverBudget: 'degrade'` 才能稀疏化，且必须保留端点，每一个省略单元的绝对误差须满足 `maxError`。按现有降级通道传递 `degraded`。容量或误差不满足时以 `E_AUTHORING_BUDGET_REFUSED` 拒绝，修改预算或简化轨道后重新准备。

```ts
const solve = ctx.authoring.solve
const positions = solve.timeline(timeline, {
  maxTableBytes: 1024,
  onOverBudget: 'degrade',
  maxError: 0.001
})
for (const record of positions.degraded) ctx.authoring.note(record)
const rig = solve.characterTrack(character, { durationFrames: 120, animation: 'walk', skin: 'rain' })
const pose = rig.at(40)
const tracks = positions.at(40)
```

`characterTrack` 每帧为每根骨保存起终点和旋转，为每个槽位保存附件字典索引。索引字节 `attachmentBytes` 已包含在 `bytes` 中。附件字典另存槽名、归属骨、层序、附件及区域。修改一次返回的姿态不会修改准备表。时间线和角色准备表均按 `[0, durationFrames)` 取整数样本。无片长的 `solve.character(doc, {frame})` 保留单次解析求值，允许小数帧。逐帧读取全片应复用一次装配的准备对象。

## 虚拟相机

`solve.camera(doc, {frame, target})` 查询世界机位与视线。显式 `rig.position` 三轴优先；没有机位时，`rig.center` 或视线目标作为相对机位的中心。静态机位默认锚定文档目标点（缺省取原点），不随目标轨迹平移。`rig.height` 覆盖世界高度。实体目标需要显式解析到世界坐标。视线不可退化为零长度。角抖动按源秒、频率和种子求水平与俯仰偏移，旋转视线并保留机位和目标距离。挂载通道使用项目帧率；直接调用底层单帧入口须传 `fps` 才能按指定项目时钟求抖动，旧的无时钟调用沿用 24 帧基准。

非零阻尼依赖过往机位与方向。单点查询只能在镜头起点初始化。其余帧先调用 `solve.cameraTrack(doc, {firstFrame, targets, cuts, durationFrames})`，再以 `at(frame)` 查询。目标数组依次覆盖从 `firstFrame` 开始的源整数帧，`cuts` 是同一时轴的硬切帧号，`durationFrames` 为整条轨迹时长。技术分段读取须保留自镜头起点或最近硬切以来的完整前缀，缺失时报 `E_AUTHORING_CAMERA_HISTORY`。机位按每帧保留比跟随，朝向沿水平短弧与俯仰角分别跟随。硬切清空历史，抖动不回写阻尼。相机文档求解不改动宿主镜头计划的投影选择。

## 单源播放和事件

这里的 `solve` 来自 `mount(state,ctx)` 的 `ctx.authoring.solve`。`sourceTime` 只为调用者持有的一条轨迹做时钟换算。需要让不同实例共享状态、接触、声音与回查记录时，使用[编译选项 world](../guides/world.md#编译共享数据)。两个入口的区间字段不同。

```ts
const playback = solve.sourceTime({
  source: 'pure',
  instanceStartSeconds: 2,
  segments: [
    { duration: 1, from: 0, to: 1 },
    { duration: 0.5, from: 1, to: 1 },
    { duration: 1, from: 1, to: 0 }
  ],
  events: [{ id: 'turn', seconds: 1 }]
})
const motion = playback.at(2.25)
const ink = playback.at(2.25, 6)
const events = playback.events(3, 3.5)
```

示例中工程 2.25 秒对应局部 0.25 秒、源 0.25 秒。工程 3 到 3.5 秒停在源 1 秒，随后反向读取。

`at` 接收绝对输出秒，返回 `outputSeconds`、实例内的 `localSeconds` 和连续的 `sourceSeconds`。提供换画频率时还返回绘制序号 `drawing` 及该画对应的 `heldSeconds`。换画频率不改变连续轨迹。可寻址记录传 `source: 'recorded'` 和闭合的 `recordedRange: [最早源秒, 最晚源秒]`。超出可读范围或传入不可寻址源时报 `E_SOURCE_TIME`。调用者负责持有并按源秒读取记录，映射器不会倒走仿真。

宿主自动提供项目帧率。需要整帧对齐时，时间和段长都用帧号或帧数除以帧率给出。引擎对可精确往返的整帧边界按帧累加和映射，避免正放、停顿和倒放交界处的舍入误差使 PCM 或换画提前一格。变速时，一个输出帧可能落在两个源帧之间。若该输出帧映射到的源秒恰好等于换画或事件时刻，就以此帧作为对应的输出边界。其他时刻仍按秒计算。

`events(begin,end)` 按绝对输出秒的左闭右开区间只读返回记录。正向使用 `[from,to)`，反向使用 `(to,from]`，停顿和紧随其后的同源起点只记录首次到达。返回值含源事件 `id`、`sourceSeconds`、输出 `outputSeconds` 和片段序号 `segment`。重复查询同一窗口得到相同记录。消费者按不相交的交付区间结算，不能在快门子样本循环内重复执行。

## 波形和弹簧响应

```ts
const envelope = solve.pcmEnvelope({
  channels: [left, right],
  sampleRate: 48000,
  window: 480,
  hop: 480,
  alignment: 'start',
  mix: 'energy',
  normalize: 'none'
})
const level = envelope.at(motion.sourceSeconds)
const spring = solve.springResponse({
  position: 0, velocity: 0, mass: 1, stiffness: 100, damping: 12,
  targets: [{ seconds: 0, value: 1 }, { seconds: 0.6, value: 0 }]
})
const { position, velocity } = spring.at(motion.sourceSeconds)
```

`pcmEnvelope` 接收等长的分声道数值数组，采样率为 Hz，窗宽与步长均以样本计。每个步长边界锚定矩形窗左端（`start`）或中心（`center`，向左取半窗向下取整）。边缘只统计实际样本。查询保持最近一步，音频结束后返回零。`mono` 先平均各声道，`energy` 平均声道能量，可避免反相信号抵消。`peak` 返回未归一峰值，`normalize: 'peak'` 按峰值归一，静音保持零。错误输入以 `E_AUTHORING_PCM_INPUT` 拒绝。

`springResponse` 以秒为时间单位，按质量、刚度、阻尼系数求解分段恒定目标的二阶运动。目标时间从零开始严格递增。切换目标时位置与速度连续。响应不依赖查询顺序，既有样式缓动和运动文档的旧弹簧外观不变。无效初值、参数、时间或不可表示的结果以 `E_SPRING_RESPONSE` 拒绝。

[返回文档目录](../README.md)
