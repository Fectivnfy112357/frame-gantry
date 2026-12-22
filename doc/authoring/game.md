# 游戏画面的确定性取样

引擎接收带时间身份的输入、初始状态和地形，交付可从目标帧直接读取的姿态与画面数据。浏览器按键、预览界面和网络同步不属于求解接口。

## 离散输入与小型模拟

工作区包 [`@framegantry/game`](../../packages/engine/game/src/index.ts) 导出 `prepareInputReplay` 与 `simulateToFrame`：

```ts
import { prepareInputReplay, simulateToFrame } from '@framegantry/game'

const inputAt = prepareInputReplay([{ frame: 2, right: true }, { frame: 5 }])
const position = simulateToFrame(0, 3, 1 / 24, (x, dt) => x + 2 * dt)
```

`inputAt(4.5).right` 为真，`inputAt(5).right` 为假。每个键位行是该时刻的完整状态，省略字段为假；同帧最后一条声明生效。`simulateToFrame` 按显式步长从初态重放，本例位置为 0.25；它不自动把输入传给回调，调用方须按自己的整数步号查询。不要从上一张已绘制帧累加状态。

## 三维车辆与场景

[`@framegantry/scene3d`](../../packages/engine/scene3d/src/index.ts) 的 [`validateGameSpec`、`prepareGame` 与 `bakeGame`](../../packages/engine/scene3d/src/game-doc.ts) 区分输入校验、求解和帧表。交付帧率与车辆物理步长分开；同一源秒的车辆与世界样本不应随着画面帧率变化。绘制端使用已烘焙的车辆、实体和机位数据，不重复推进物理。跟随镜头的派生状态也不能反写车辆状态。

车辆只在整个物理步有效时提交。固定水平障碍扩张成圆，从实际运动段找最早进入点；瞬时擦边不算撞击，步末进入归下一步。同一步中不能稳定判定事件顺序、无法解除约束或出现不可表示的数值时拒绝，不保留残缺帧。这不是运动障碍或通用三维碰撞模型，也不代表轮点着地约束已经实现。

[游戏场景测试](../../tests/unit/scene3d/game-doc.test.ts) 直接调用引擎。对照同帧顺播、逆查及冷定位；检查点恢复与世界状态比较独立于画面。需要多机位复用同一对象时，另用[世界源与播放段](../guides/world.md#编译共享数据)登记生产者、读者和播放。车辆检查点只恢复对应车辆链路，见[状态恢复边界](../architecture/packages.md#分段恢复与验收)。

[返回文档目录](../README.md)
