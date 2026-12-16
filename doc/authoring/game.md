# 游戏画面与固定步长模拟

目标是能按任意帧取回状态的游戏画面。时间由渲染计划决定，外部输入必须转换成可重放的时间线。

## 从输入到画面

1. [输入与模拟](../../packages/engine/game/src) 解析输入事件、碰撞和角色状态。按固定步长执行，保持相同初始状态和事件顺序。
2. [场景烘焙](../../packages/engine/scene3d/src/game-doc.ts) 在绘制前计算车辆、实体和相机。场景与物理使用相同的地形数据。跟随相机需要历史状态时一并烘焙。
3. [竞速组件](../../components/shots/game-race/src/index.ts) 在 `mount` 中准备场景，在 `drawAt` 读取指定帧的姿态、轮子、相机和水面。HUD 用相同帧的数据更新读数。

## 本地交互预览

安装后的 SDK 可通过 `compileAssembly(doc, { ...options, localPreviewInstance: 'shots/runner' })` 额外编译一份页面。选项值是装配里一个 `shot.sprite-runner` 实例的完整路径，要求整数帧率。打开返回结果的 `localPreviewEntry`（`local-preview.html`）。普通成片仍从 `artifact.entry` 出发，预览页不会成为捕获时间线。

在预览页点击 Play 后使用左右方向键和空格。只有有焦点的预览接收按键；离开预览、窗口失焦或标签页隐藏时会释放已按住的键，但不自动暂停。Pause 保留已欠的步数，不把暂停时间计入进度；Stop 解除监听。Save input receipt 可保存本次实际采纳的帧级键位脚本和带时间、顺序、接受状态的输入记录。已排队但尚未采用的输入不进入重放脚本。该入口不是网络游戏、指针选取或规则编辑器。

## 检查重放

对同一帧做顺序、逆序和单独请求，比较实体状态与像素。检查镜头切换时的机位、跟随目标和速度，避免在 `drawAt` 里再次推进物理。粒子和带状轨迹只使用明确给定的采样窗口。

[游戏场景测试](../../tests/unit/scene3d/game-doc.test.ts) 覆盖构造和输入约束。长片烘焙的内存峰值、跨机器浮点一致性需要单独测量。

[返回文档目录](../README.md)
