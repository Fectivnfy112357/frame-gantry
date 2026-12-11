import { readFileSync, writeFileSync } from 'node:fs'
import { decodePng } from '../../../../packages/engine/raster/src/png.ts'
import { drawPixelScene, type ColorAdjustment, type Part } from './drawing.ts'
import { buildBaseScene } from './reference-scene.ts'
import { pixelShapes } from './shapes.ts'
import { surfaceBasis, type Surface } from './paint.ts'

const baseScene = buildBaseScene(pixelShapes)

const ref = decodePng(readFileSync(process.argv[2]))
const { cells, pitch } = baseScene
if (ref.width !== cells * pitch || ref.height !== cells * pitch) throw new Error('Unexpected reference dimensions')
const targets = Array.from({ length: cells * cells }, (_, i) => {
  const x = (i % cells) * pitch + pitch / 2
  const y = Math.floor(i / cells) * pitch + pitch / 2
  const source = (y * ref.width + x) * 4
  return [ref.data[source], ref.data[source + 1], ref.data[source + 2]]
})

const parts = structuredClone(baseScene.parts) as Part[]
const colors: ColorAdjustment = {}
const background = [11, 15, 20]
function score() {
  const { pixels } = drawPixelScene({ cells, pitch: 1, parts, colorAdjustment: colors })
  let training = 0
  let holdout = 0
  targets.forEach((target, i) => {
    const rendered = [pixels[i*4], pixels[i*4+1], pixels[i*4+2]]
    const visible = (rgb: number[]) => rgb.some((channel, c) => Math.abs(channel - background[c]) > 5)
    const error = target.reduce((sum, c, k) => sum + Math.abs(c - rendered[k]), 0)
      + (visible(target) === visible(rendered) ? 0 : 36)
    if ((i % cells + Math.floor(i / cells)) % 2) holdout += error
    else training += error
  })
  return { training, holdout }
}

const initial = score()
let best = initial.training
function tune(values: number[], index: number, step: number, lower: number, upper: number,
  apply?: (value: number) => void) {
  const center = values[index]
  let accepted = center
  for (const delta of [-step, step]) {
    values[index] = Number(Math.max(lower, Math.min(upper, center + delta)).toFixed(4))
    if (values[index] === center) continue
    apply?.(values[index])
    const { training } = score()
    if (training < best) {
      best = training
      accepted = values[index]
    }
  }
  values[index] = accepted
  apply?.(accepted)
}

const major = new Set(['tail', 'left-lock', 'right-lock', 'left-tip', 'right-tip', 'skirt', 'dress', 'apron',
  'fringe-base', 'face', 'bangs', 'cap', 'tuft', 'eye-left', 'eye-right', 'mouth', 'hand-left', 'hand-right',
  'ear-left', 'ear-right', 'ribbon', 'pocket', 'clip', 'left-pearl', 'right-pearl', 'shirt',
  'eye-left-light', 'eye-right-light', 'eye-left-blush', 'eye-right-blush', 'eye-left-iris', 'eye-right-iris'])
const roles = [...new Set(parts.map((part) => part.color))]
for (const [position, proportion, degrees, light] of [[.042, .067, 8, .047], [.023, .035, 4, .024],
  [.012, .019, 2, .012], [.006, .010, 1, .006]]) {
  for (const role of roles) {
    const value = colors[role] ??= [0, 0, 0]
    tune(value, 0, degrees, -18, 18)
    tune(value, 1, light, -.10, .10)
    tune(value, 2, light, -.10, .10)
  }
  parts.forEach((part, i) => {
    if (!major.has(part.id)) return
    const original = baseScene.parts[i]
    const offset = part.offset ??= [0, 0]
    for (const axis of [0, 1]) {
      const baseOffset = original.offset?.[axis] ?? 0
      tune(offset, axis, position, baseOffset - .08, baseOffset + .08)
      tune(part.size, axis, proportion, original.size[axis] * .78, original.size[axis] * 1.22)
    }
    if (typeof part.shape !== 'string' && typeof original.shape !== 'string') {
      const originalSpec = original.shape.spec
      for (const [name, value] of Object.entries(part.shape.spec)) {
        if (name === 'teeth') continue
        const base = originalSpec[name]
        const parameter = [value]
        tune(parameter, 0, position * 2.4, base - .18, base + .18,
          (next) => { part.shape.spec[name] = next })
      }
    }
  })
}
for (const part of parts) {
  if (part.outline === false) continue
  let strength = 1
  for (const trial of [.25, .55, .80]) {
    part.outlineStrength = trial
    const { training } = score()
    if (training < best) {
      best = training
      strength = trial
    }
  }
  part.outlineStrength = strength
}
// 局部调色保留同类材质的主题色，通过少量参数解决各区域的照明差异。
for (const [degrees, amount] of [[7, .034], [3, .016], [1, .008]]) {
  for (const part of parts) {
    const tint = part.tint ??= [0, 0, 0]
    tune(tint, 0, degrees, -14, 14)
    tune(tint, 1, amount, -.07, .07)
    tune(tint, 2, amount, -.085, .085)
  }
}
const tuned = score()
if (tuned.holdout >= initial.holdout) throw new Error('Held-out pixels did not improve')
const trace = {
  owner: new Int32Array(cells * cells).fill(-1),
  u: new Float32Array(cells * cells),
  v: new Float32Array(cells * cells)
}
const baseline = drawPixelScene({ cells, pitch: 1, parts, colorAdjustment: colors }, trace)
const byPart = parts.map((_, owner) => targets.flatMap((rgb, i) => {
  if (trace.owner[i] !== owner || (i % cells + Math.floor(i / cells)) % 2
    || rgb.every((value, c) => Math.abs(value - background[c]) <= 5)) return []
  return [{ i, rgb }]
}))

for (const [layer, observations] of byPart.entries()) {
  if (observations.length < 14) continue
  // 密度受图层样本量约束。拟合的是连续材质光色变化，每个控制量影响多个网格。
  const side = Math.min(8, Math.max(2, Math.floor(Math.sqrt(observations.length / 4))))
  const surface: Surface = {
    columns: side, rows: side,
    controls: Array.from({ length: side * side }, () => [0, 0, 0])
  }
  const samples = observations.map(({ i, rgb }) => ({
    weights: surfaceBasis(trace.u[i], trace.v[i], side, side),
    residual: rgb.map((value, c) => value - baseline.pixels[i * 4 + c])
  }))
  const residual = samples.map((sample) => sample.residual.slice())
  // 对 UV 控制面做带 L2 正则的坐标下降，保留与拟合交织但未参与求解的格点。
  for (let iteration = 0; iteration < 16; iteration++) {
    for (let k = 0; k < surface.controls.length; k++) {
      const point = surface.controls[k]
      const gain = samples.reduce((sum, sample) => sum + sample.weights[k] ** 2, .55)
      for (let c = 0; c < 3; c++) {
        const response = samples.reduce((sum, sample, i) => sum + residual[i][c] * sample.weights[k], -.55 * point[c])
        const next = Math.max(-100, Math.min(100, point[c] + response / gain))
        const change = next - point[c]
        point[c] = next
        samples.forEach((sample, i) => { residual[i][c] -= change * sample.weights[k] })
      }
    }
  }
  surface.controls = surface.controls.map((row) => row.map((value) => Math.round(value)) as [number, number, number])
  parts[layer].surface = surface
}
const shaded = score()
if (shaded.holdout >= tuned.holdout) throw new Error('Surface must improve held-out cells')
const settings = Object.fromEntries(parts.flatMap((part, i) => {
  const before = baseScene.parts[i]
  const geometryChanged = JSON.stringify(part.size) !== JSON.stringify(before.size)
    || JSON.stringify(part.offset) !== JSON.stringify(before.offset ?? [0, 0])
  const setting = {
    ...(geometryChanged ? { size: part.size, offset: part.offset } : {}),
    ...(JSON.stringify(part.shape) !== JSON.stringify(before.shape) ? { shape: part.shape } : {}),
    ...(part.tint?.some((channel) => channel !== 0) ? { tint: part.tint } : {}),
    ...(part.outlineStrength !== undefined && part.outlineStrength !== 1 ? { outlineStrength: part.outlineStrength } : {}),
    ...(part.surface ? { surface: part.surface } : {})
  }
  return Object.keys(setting).length ? [[part.id, setting]] : []
}))
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 相对比例和主题色调整。由 fit-reference.ts 搜索，运行渲染时不读取参考图。\n'
  + 'export const artDirection = ' + JSON.stringify({ parts: settings, colorAdjustment: colors }, null, 2) + '\n')
console.log(JSON.stringify({ initial, tuned, shaded, adjustedParts: Object.keys(settings).length }))
