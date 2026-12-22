# 外部内容定义与引擎扩展

独立节点若需要实例身份、活动窗口和内容槽，应由调用方定义为组件。纯计算和可复用绘制操作由对应引擎包负责；颜色、材质和字体由主题提供。不要把特定题材的样式或场景结构放进中央求解器。

## 从目录定位组件

```text
<root>/
  components/
    shots/slider/
      manifest.json
      src/index.ts
      src/domain-results.json
    effects/label/
      manifest.json
      src/index.ts
      src/domain-results.json
```

入口优先 `src/index.ts`，也可用 `src/index.js`。`domain-results.json` 在需要声明跨实例输入输出时提供。完整生成代码见[滑块示例](world-example.mjs)。

- [加载器](../../packages/engine/registry/src/loader.ts)按 `atoms, effects, shots, segments, layouts, dataviz, hud, shared` 八个分组扫描，以清单 `id` 匹配。示例的 `shots/slider` 对应 `shot.slider`。装配中的 `path` 是实例名，`component.version` 须精确匹配。
- [装配解析器](../../packages/engine/registry/src/assembly-resolve.ts)优先选项目根，再查指定的随包根。`roots.extras` 填项目内的额外组件根，根下仍按分组放置。额外根同名冲突、同根重复定义、版本错误都拒绝。测试根需显式授权。
- [阶段检查](../../packages/engine/compiler/src/assembly.ts)接受下表中的组合。改 `stage` 时同步核对能力标志，`raster` 使用 Pixi 通道。

| 清单 `modality` | 实例 `stage` | 能力要求 |
|---|---|---|
| `dom` | `dom` | 使用受控 DOM 或原生矢量 |
| `three` | `three` | `requiresThree:true` |
| `pixi` | `pixi` 或 `raster` | `requiresPixi:true` |
| `mixed` | 上述四种阶段 | 所选阶段的能力标志仍须满足 |

## 挂载与主题

1. 通过[清单和装配契约](../reference/contracts.md)声明输入、资产、主题令牌、时间和依赖。组件从所在实例的宿主入口读资源，不能直接读宿主私有状态。通过 [mount 与 drawAt](../reference/client-api.md#组件生命周期与上下文)共享实例状态，异步加载在挂载结束前完成。
2. 把主题交给编译入口解析。内容与主题分别做对照：同主题换内容、同内容换主题，检查变化来自对应输入而不是不同渲染环境。
3. 查找绘制、合成、音频与确定性基础计算时，使用 `ctx.prim`。改通用原语时，查看[内置原语表](../../packages/engine/compiler/src/primitives/builtin.ts)，同步调用说明、宿主注入和真实入口测试。原语不是组件，不能用组件清单代替其输入契约。

## 由宿主预先构建声明式场景

需要由宿主准备 `SceneDoc` 时，在 `src/index.ts` 旁放置 `scene-inputs.json`，声明 `{"scene":"set.json","models":{"body":"body.json"}}`。两个文件相对组件根，清单类型分别是 `scene` 和 `model-doc`。入口用 `export { default as sceneInputBinding } from './scene-inputs.json'` 导出这份本地绑定。[编译器](../../packages/engine/compiler/src/bundle.ts)核对实际导出和打包输入，[绑定解析器](../../packages/engine/compiler/src/scene-input-binding.ts)核对声明资产。

对于这条 Three 路径，宿主在调用 `mount(state,ctx,built)` 前已把 `built.root` 加入本实例场景。直接在组件内手动调用 `ctx.scene3d.buildScene` 时由组件自己装配，避免同时构造两份场景。

## 驱动已挂载的三维机构

外部组件把指定零件加入本实例的 Three 场景后，可用 `ctx.scene3d.motion.mechanism([...])` 绑定零件与驱动。关节给出实际对象、父坐标系的轴、行程和驱动源；旋转支点也在父坐标系。滑动单位为米，铰链为弧度。每次 `apply(drivers)` 从绑定时的姿态求值，返回实际行程和未满足量，不累加前一帧。联动关节使用上游实际行程。同一对象不能交给两条机构，绑定后不要再从别处写它的变换；移除后重新插入也要新建绑定。不再使用时调用 `release()`，它释放所有权但不改最后的可见姿态。引擎不提供预制机械外观，也不从零件名称推断关节。

可选的运行时轨道写法是 `ctx.scene3d.motion.mechanism(joints, tracks)`，每条轨道显式命名本地驱动（`driver`）、单位（滑动 m/cm/mm；铰链 rad/deg）、父坐标空间（`space: 'parent'`）、输入范围（`range: [min,max]` 或明确 `null`）、插值和外推；`keys` 用实例内帧号，不使用第二套时钟。绑定后在 `drawAt(ctx)` 中只用 `applyAt(ctx.clock)`，不能和手动驱动混用。外推可保持端值、拒绝，或沿两侧已有直线延伸；超出声明值域时不写任何关节，而机械限位继续返回实际行程与余量。铰链保留连续周数。此写法只供当前挂载实例使用，不扩展持久化 `MotionDoc` 的 0–1 格式。

[引擎组件夹具](../../tests/fixtures/engine-components)和[隔离组件根夹具](../../tests/fixtures/component-roots)用于覆盖解析、挂载和绘制。测试可显式指定所需根；不要把夹具路径作为正常调用的隐式来源。

[返回文档目录](../README.md)
