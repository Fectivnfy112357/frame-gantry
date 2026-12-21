# 按职责查找代码

`packages/engine/*` 是唯一工作区包根。下表与磁盘上的包双向核对；可调用入口以各 `package.json` 的 `exports` 与代码为准。标为 `internal` 的导出供引擎内部受控跨包调用，不是对外稳定 API。

| 包目录 | 适合修改的内容 |
|---|---|
| `packages/engine/schema` | 装配、清单、计划与结果规格；字段验证和错误形状 |
| `packages/engine/det` | 种子派生、随机序列、时间换算、缓动与数值约定 |
| `packages/engine/authoring` | 二维几何、绘制、字形、排版与作者侧计算 |
| `packages/engine/raster` | 受控像素、采样、调色板、网屏与 PNG |
| `packages/engine/scene3d` | 三维几何、空间查询、人物、环境、光照及装配求解 |
| `packages/engine/game` | 固定步仿真、规则、碰撞、轨迹、精灵及输入 |
| `packages/engine/registry` | 调用方的组件根、清单与实例解析；索引与时间归属 |
| `packages/engine/compiler` | 装配编译、资产闭包、页面、浏览器通道和渲染适配器 |
| `packages/engine/runtime` | 浏览器探测、就绪、帧与分段捕获、进度、恢复和只读运行查询 |
| `packages/engine/postprocess` | 合成、调色、音频混合、编码、媒体探测 |
| `packages/engine/validator` | 只读帧分析、颜色与连续性统计、问题归因 |
| `packages/engine/gates` | 检查调度、源证据、输入输出与交付证据判定 |

`runtime` 通过 `postprocess` 包根的媒体时钟和 `selectAudioWindow` 把工程绝对时刻换算成交付样本窗，核验分层合成、输入序列与媒体回执。离线射线复算按需加载 `scene3d` 的归档求交模块。调用方将选片请求交给后期，再把独立核验结论交给运行端。后期不反向读取捕获现场。

`compiler` 从 `det` 取得双向播放时钟，在无需 Three 的宿主中通过 `scene3d` 内部纯值模块准备运动。`scene3d` 复用 `raster` 的场插值和 `game` 的点数上限。`gates` 从 `runtime` 取得已发布记录，委托 `validator` 核对独立参照，交付与修订的签发记录通过 `schema` 内部入口供接纳方核对。

## 包以外的代码

- [契约工具](../../scripts/schema) 生成 JSON Schema 和引擎能力目录，核对文档字段与实现。[文档工具](../../scripts/docs) 检查导航、链接与表格。
- [测试](../../tests) 使用[辅助工具](../../tests/helpers)和[输入夹具](../../tests/fixtures)检查引擎。夹具中的组件定义仅供测试使用。
- `out/` 存放可重建的本地输出，不是另一份源码或文档。

[依赖检查配置](../../.dependency-cruiser.cjs) 强制部分跨包边界。组件通过声明和宿主给它的上下文工作，不直接依赖内核内部实现。

[返回文档目录](../README.md)
