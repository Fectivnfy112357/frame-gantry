# 运行第一个装配项目

在仓库根安装依赖后，用 [双栏布局示例](../../tests/fixtures/assemblies/contract-a.json) 走一遍编译、捕获和报告读取。示例只需内置组件与主题。

```bash
node packages/sdk/cli/src/index.ts preflight --assembly tests/fixtures/assemblies/contract-a.json --out out/example-preflight --json
node packages/sdk/cli/src/index.ts render --assembly tests/fixtures/assemblies/contract-a.json --out out/example-render --check --json
```

两条命令独立执行。开发输出正常也可能返回 `12`，在会遇到非零退出码即停止的脚本中要单独处理。捕获需要本机 Chrome 和 HyperFrames。选择 `--format mp4` 时还要准备 ffmpeg 与 ffprobe。

## 从结果定位问题

1. 先看 JSON 的 `status` 和 `exitCode`。`10` 表示检查阻断，`11` 表示拒绝装配，`12` 表示没有发布资格，`20` 表示命令用法错误。未分类异常返回 `1`。
2. 在输出目录打开 `verdicts.json`。从最早的阻断记录查看 `objectId`、`field`、`current`、`limit` 和 `remediation`。如果中途停止，后续步骤没有运行证据。
3. 页面字体或图形环境异常时查 `probe.json`。最终画面取 `framesDir`，有调色时中间捕获帧可能与它不同。MP4 路径取 `outFile`。
4. 单独分析成片可用 `node packages/sdk/cli/src/index.ts inspect --media out/example-render/out.mp4 --json`。需要先生成对应的 MP4。诊断完成返回 `0`，无法解码返回 `13`。

[随包 SDK 手册](../../packages/sdk/api/docs/assembly-sdk.md) 说明组件根的选择、坐标和 API 调用。[项目质量参数](../reference/thresholds.md) 说明资源预算、颜色和音轨配置。

[返回文档目录](../README.md)
