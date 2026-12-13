# 按职责查找代码

工作区以 `packages/engine/` 和 `packages/sdk/` 为包根。下表覆盖每个工作区包。检查脚本将第一列与实际目录双向比对。

| 包目录 | 适合修改的内容 |
|---|---|
| `packages/engine/schema` | 输入类型、验证、版本、迁移与冻结快照 |
| `packages/engine/det` | 种子派生、可重现随机序列、缓动和时间换算 |
| `packages/engine/authoring` | 路径、构图、造型、字体布局与相机求解 |
| `packages/engine/raster` | 采样、调色板、网点、材质合成和 PNG |
| `packages/engine/scene3d` | 三维模型、场景构造和游戏状态烘焙 |
| `packages/engine/game` | 固定步长模拟、碰撞、输入、精灵和轨迹 |
| `packages/engine/registry` | 组件发现、清单校验、索引、实例树和帧归属 |
| `packages/engine/compiler` | 装配解释、资产闭包、组件打包、页面生成与绘制上下文 |
| `packages/engine/runtime` | 浏览器探测、宿主启动、捕获、分段、进展监控和续渲 |
| `packages/engine/postprocess` | 图层合成、调色、混音、编码、媒体探测与成片诊断 |
| `packages/engine/validator` | 帧扫描、颜色统计、校验规则和问题归因 |
| `packages/engine/gates` | 依据检查规则和证据生成结论，审计发布记录 |
| `packages/sdk/api` | 面向调用方的 SDK、装配编排和能力查询 |
| `packages/sdk/cli` | 命令参数、文件读写、JSON 输出和退出码 |

## 包以外的代码

- [内置组件](../../components) 按分组存放。`themes/` 提供主题，`registry/` 保存生成的索引和交叉运行报告。
- [仓库工具](../../src/tooling/scripts) 处理构建、发布包、文档检查、回归和资产任务。脚本使用的表格在 [工具数据](../../src/tooling/data)。
- [测试](../../tests) 与 [夹具](../../tests/fixtures) 使用独立目录。故障组件不进入生产索引。
- `out/` 放置可重建的输出。工作区之间不共享某次运行的临时目录。

[依赖检查配置](../../.dependency-cruiser.cjs) 约束模块间的引用。组件只能从注入的上下文取能力，禁止直接访问宿主或内核包。

[返回文档目录](../README.md)
