# 项目质量参数与阈值

CLI 用 `--quality` 读取 JSON。SDK 把相同对象交给 `compileAssembly` 的 `quality` 选项。字段均可选，未知字段按 [质量配置定义](../../packages/engine/schema/src/quality.ts) 拒绝。

```json
{
  "maxInstances": 24,
  "maxPixelFrames": 240000000,
  "screenStep": "free"
}
```

示例数值只约束传入该文件的项目。

| 参数 | 作用 |
|---|---|
| `maxInstances` | 实例总数上限，取正整数。 |
| `maxPerComponent` | 为各组件单独设定正整数上限。 |
| `maxPixelFrames` | 限制整次渲染的像素帧预算。 |
| `isolatePath` | 指定需隔离的实例。输出使用 PNG 序列。 |
| `screenStep` | `free` 保留角度，数值步长必须为正且能整除 180°。 |
| `colors` | 键为 `组件标识@版本#区域标识`。每项给出 `maxDelta`（0 到 255）、`maxOutlierRatio`（0 到 1），需要方向时用 `axis` 指定 `x` 或 `y`。 |
| `audio` | 输出须选 MP4。填写音源 `src`、目标 `lufs`（−70 到 −5）、真峰值上限 `truePeakDbtp`（−9 到 0）和非负响度容差 `toleranceLu`。 |

## 如何解释缺省值

引擎的就绪超时、静默间隔、黑场和切点等默认值由 [阈值表](../../packages/engine/schema/src/threshold-defaults.ts) 维护。项目设置与默认值的选择见 [阈值策略](../../packages/engine/gates/src/thresholds-policy.ts)。没有可用阈值时，依赖该值的检查返回 `needs-threshold`。缺少待测帧或音频读数时，查 [证据规则](../quality/evidence.md)。

[返回文档目录](../README.md)
