# 引擎调用与排错

先在仓库根按根 [package.json](../../package.json) 指定的 Node.js 与 npm 安装工作区依赖（`npm ci`）。仓内最小可复查入口是[装配编译契约](../../tests/contract/assembly-compilation.test.ts)：

```bash
node --test --experimental-strip-types tests/contract/assembly-compilation.test.ts
```

该测试用显式测试根和主题调用真实编译器，核对装配、编译产物和捕获接纳，并验证篡改后的拒绝。它不是应用示例，也不表示已经完成浏览器捕获。实际 Chrome 页面可参照[布光渲染契约](../../tests/contract/studio-lighting-page.test.mjs)，工具选择见[工具链](../architecture/toolchain.md)。

## 调用顺序

1. 调用方提供装配、项目根、组件定义和主题，给 [`compileAssembly`](../../packages/engine/compiler/src/assembly.ts) 指定输出目录。编译返回 `plan`、`artifact` 及解释、解析记录。不从输出页面反推或修改已采用计划。
2. 用引擎 [捕获参数构造器](../../packages/engine/runtime/src/argv.ts) 和 [`renderArtifact`](../../packages/engine/runtime/src/render-segments.ts) 捕获同一产物与计划。按需要传分段、worker 与时间预算，查看返回的分段、退出状态、帧和日志。捕获依赖 HyperFrames 配置的浏览器；导出编码媒体另外依赖 FFmpeg 和 ffprobe。
3. 有帧后用[画面校验](../../packages/engine/validator/src/index.ts)，需要封装时调用 [`postprocess`](../../packages/engine/postprocess/src/index.ts)。[检查规则](../quality/evidence.md)需要相应阶段的真实证据；调用方负责调度阶段和把需要保留的结果落盘。

## 从结果定位问题

- 编译失败先看装配错误的字段指针、实例与引用链。捕获不能替代编译输入检查。
- 页面未就绪或少帧时对照浏览器探针、实际捕获环境和进程日志，不能只看退出码。见[页面就绪与帧捕获](../quality/capture.md)。
- 出现黑场、切点、颜色或音轨问题时用相同计划复查已解码帧与媒体；帧序列和封装文件的证据不能混用。见[画面与音频](../quality/output.md)。

[返回文档目录](../README.md)
