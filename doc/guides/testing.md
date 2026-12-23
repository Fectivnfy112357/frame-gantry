# 选择开发自测

从仓库根执行。先验证受影响入口，整体验证时按[维护规范](../../AGENTS.md)确定范围。实际命令以根 [package.json](../../package.json) 为准。

| 要核对的行为 | 命令 | 能发现的问题 |
|---|---|---|
| 编译 | `npm run build` | 工作区构建与类型错误 |
| 类型、代码风格、依赖和规格 | `npm run verify` | 类型不符、格式错误、跨层引用、契约字段漂移 |
| 单元与契约 | `npm test` | 算法、错误路径、装配、捕获接纳和引擎页面行为 |
| 示例 | `npm run test:examples` | 独立运行客户端和包内示例各自的测试，不计入引擎自测 |
| 契约 | `npm run test:contract` | 运行真实引擎入口的正反例；部分需要浏览器或图形环境 |
| 检查规则 | `npm run test:gates` | 应通过的输入被误报、故障被漏报、证据不符合检查口径 |
| 字段与文档同步 | `npm run spec:sync` | 核对四份字段表和 schema。新增编译选项与浏览器注入还需逐项对照源码 |
| 文档 | `npm run docs:check`、`npm run md:lint` | 相对链接、导航、包目录覆盖和表格结构；不验证引擎行为 |

`npm test` 和 `npm run test:contract` 通过[测试调度脚本](../../scripts/testing/engine-tests.mjs)分两批运行。普通测试沿用 Node 默认并发。共享工具链渲染锁的 HyperFrames 捕获用例，以及调用 `doc.character` 和 `doc.camera` 逐帧求解器的测试按文件串行运行。前者会把等待渲染锁的时间计入捕获超时，后者的 [4 毫秒墙钟预算](../../packages/engine/authoring/src/levels.ts)包含进程被抢占的时间。两批各自输出统计，任一失败则命令失败。用 `npm test -- --list` 或 `npm run test:contract -- --list` 仅查看分组。新增间接调用入口时，同步核对其调度归属。

## 如何写回归

以能复现实际故障的最小调用为起点，保留会被误伤的合法对照。断言错误类型、失败对象和可定位的证据。构造检查上下文时使用真实工作目录，不能把路径错误误认为业务规则生效。

仅核对文档引用的编译与检查入口，可在仓库根运行下列定向用例。

```bash
node --test --experimental-strip-types tests/contract/assembly-compilation.test.ts \
  tests/unit/compiler/capabilities.test.ts tests/unit/gates/contract-version.test.ts \
  tests/unit/gates/inputs.test.ts
```

[装配编译契约](../../tests/contract/assembly-compilation.test.ts)同时核对候选编译和实际捕获凭据的篡改拒绝；[检查规则契约](../../tests/gates/gate-contracts.test.ts)直接测试各阶段的结构和证据。测试所用[最小组件定义](../../tests/fixtures/engine-components)不作为产品内容。

## 观察真实运行

按[最小客户端](../reference/client-api.md#可直接运行的客户端)检查普通页面，用[滑块示例](render.md#从空工程画一个运动物体)核对实体运动、屏幕标注与归档。浏览器、驱动和分辨率会改变实际结果。记录版本、输入、命令、退出码、通过和跳过数及耗时；区分结构、代码或参数证据与真实画面证据。无法运行的用例按[验证边界](../quality/limits.md)报告，不用模拟帧或工具启动成功替代出片证明。

[返回文档目录](../README.md)
