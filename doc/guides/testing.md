# 选择开发自测

从仓库根执行。常规开发先运行受影响用例，整体验证时再按 [维护规范](../../AGENTS.md) 决定范围。

| 要核对的行为 | 命令 | 能发现的问题 |
|---|---|---|
| 类型、风格、依赖、规格、文档与 Blender 清单 | `npm run verify` | 结构漂移、跨层引用、失效链接、无效清单 |
| 单元与契约 | `npm test` | 参数、算法、错误路径与接口行为，包括真实浏览器和三维样本 |
| SDK 与组件契约 | `npm run test:contract` | 装配、矢量层、字体、图层和色彩等真实调用 |
| 检查规则 | `npm run test:gates` | 合法样本误报、故障漏报、跨主题和内容的交叉结果 |
| 静默故障 | `npm run test:silent` | 进程正常退出但字体、元数据或画面异常 |
| 端到端 | `npm run test:e2e` | 真实 CLI、Chrome、ffmpeg 和安装包路径上的集成故障 |
| 完整流水线 | `npm run ci:full` | 按 [流水线脚本](../../src/tooling/scripts/ci-full.mjs) 的实际顺序执行 |

## 如何写回归

以能复现实际故障的最小工程开始，保留会被误伤的合法对照。断言要覆盖失败类型、问题对象和可定位的证据路径。直接构造检查上下文时，明确提供真实工作目录，避免路径拼接异常被当作业务阻断。

`node --test tests/gates/webgl-availability.test.ts` 验证缺少 WebGL 时的阻断和合法场景。`node --test tests/unit/schema/contract-sync.test.ts` 使用临时契约表验证多字段、少字段和整份文档缺失。

## 观察真实运行

浏览器选择见 [捕获说明](../rendering/capture.md)。不得用模拟帧代替出片结论。依赖版本、时长和硬件会改变耗时，记录退出码、通过数、失败数、跳过数和实测耗时。未运行的场景按 [验证边界](../quality/limits.md) 报告。

安装态工具在 [脚本目录](../../src/tooling/scripts)，文件名以 `installed-` 开头。`installed-behavior-coverage.mjs` 从仓内行为表读取样本，外部参考帧由 `--hist-dir` 提供。缺少对照时记录无法验证。

[返回文档目录](../README.md)
