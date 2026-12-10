/**
 * 内置原语的唯一清单（names() 的输出顺序即此顺序排序后的结果）。
 *
 * 四域 = 2D 图形与文字（draw.*）、相机与合成（composite.*）、音频（audio.*）、确定性基础（det.*）。
 * 栅格滤镜（点阵/像素/半调/抖动/通道错位/CRT）是既有 6 枚粒度组件的能力，不在这里重复登记：
 * 它们的参数由主题 raster.* 令牌与 pixi 适配器持有，组件只是把滤镜挂到自己的层上。
 */
import type { PrimitiveSpec } from './registry.ts'
import { blendMode, cssLinearGradient, gradientAt, parseColor, shapePoints, transformOf, typeLines } from './draw.ts'
import { cameraAt, parallaxOffsets, revealRect, transitionAt } from './composite.ts'
import { alignAudio, beatGrid, beatQuantize, cueFrame, duckAt, envelopeAt, mixLevelAt } from './audio.ts'
// det.* 的实现在 @framegantry/det（§4.3 C1 迁出）；本文件只登记名字与签名，不持有实现
import { ease, frameAt, spring, springConfig, timeOf } from '@framegantry/det'
import { jitter, rngStream } from '@framegantry/det'

type Fn = (...args: never[]) => unknown
const as = (fn: unknown): Fn => fn as Fn

export const BUILTIN_PRIMITIVES: readonly PrimitiveSpec[] = [
  // 2D 图形与文字
  {
    name: 'draw.shape',
    kind: 'draw',
    fn: as(shapePoints),
    summary: 'shape spec → closed point list (rect/ellipse/polygon)'
  },
  { name: 'draw.gradient-at', kind: 'draw', fn: as(gradientAt), summary: 'gradient stops → rgba at t∈[0,1]' },
  {
    name: 'draw.gradient-css',
    kind: 'draw',
    fn: as(cssLinearGradient),
    summary: 'angle + stops → css linear-gradient string'
  },
  { name: 'draw.color', kind: 'draw', fn: as(parseColor), summary: '#rgb/#rrggbb/#rrggbbaa → {r,g,b,a}' },
  { name: 'draw.blend', kind: 'draw', fn: as(blendMode), summary: 'closed blend-mode enum lookup' },
  { name: 'draw.transform', kind: 'draw', fn: as(transformOf), summary: 'trs spec → affine matrix + css transform' },
  { name: 'draw.type-lines', kind: 'draw', fn: as(typeLines), summary: 'deterministic line breaking; overflow throws' },
  // 相机与合成
  {
    name: 'composite.camera',
    kind: 'composite',
    fn: as(cameraAt),
    summary: 'progress → camera transform (push/pull/pan/tilt/roll/shake)'
  },
  {
    name: 'composite.parallax',
    kind: 'composite',
    fn: as(parallaxOffsets),
    summary: 'layer factors + scroll → per-layer offsets'
  },
  {
    name: 'composite.transition',
    kind: 'composite',
    fn: as(transitionAt),
    summary: 'transition kind + progress → alphas/reveal'
  },
  {
    name: 'composite.reveal',
    kind: 'composite',
    fn: as(revealRect),
    summary: 'reveal kind + progress → clip rect/radius'
  },
  // 音频
  { name: 'audio.beat-grid', kind: 'audio', fn: as(beatGrid), summary: 'bpm/fps → frame-aligned beat grid' },
  { name: 'audio.cue-frame', kind: 'audio', fn: as(cueFrame), summary: 'seconds → integer frame' },
  { name: 'audio.envelope', kind: 'audio', fn: as(envelopeAt), summary: 'gain + fades → level at t' },
  { name: 'audio.mix-level', kind: 'audio', fn: as(mixLevelAt), summary: 'tracks → summed level at t' },
  {
    name: 'audio.beat-quantize',
    kind: 'audio',
    fn: as(beatQuantize),
    summary: 'frame → beat (nearest/floor/ceil); float beat frame kept for reconciliation'
  },
  {
    name: 'audio.duck',
    kind: 'audio',
    fn: as(duckAt),
    summary: 'trigger frames + depth → gain at frame (no cross-frame state)'
  },
  { name: 'audio.align', kind: 'audio', fn: as(alignAudio), summary: 'cue seconds → frame + beat offset in ms' },
  // 确定性基础
  { name: 'det.rng', kind: 'determinism', fn: as(rngStream), summary: 'seed + label → reproducible substream' },
  {
    name: 'det.jitter',
    kind: 'determinism',
    fn: as(jitter),
    summary: 'seed + label + index → deterministic scalar in [-a,a]'
  },
  { name: 'det.ease', kind: 'determinism', fn: as(ease), summary: 'named easing (closed set)' },
  { name: 'det.spring', kind: 'determinism', fn: as(spring), summary: 'analytic damped spring at a frame' },
  {
    name: 'det.spring-config',
    kind: 'determinism',
    fn: as(springConfig),
    summary: 'named spring preset → (frequency, damping); closed set, unknown throws'
  },
  { name: 'det.time', kind: 'determinism', fn: as(timeOf), summary: 'frame → seconds (fps is the only clock)' },
  { name: 'det.frame-at', kind: 'determinism', fn: as(frameAt), summary: 'seconds → nearest integer frame' }
]
