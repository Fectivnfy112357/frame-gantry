import { readFileSync, writeFileSync } from 'node:fs'
import { decodePng } from '../../../../packages/engine/raster/src/png.ts'
import { drawPixelScene, type ColorAdjustment, type Part } from './drawing.ts'
import { baseScene } from './reference-scene.ts'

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
function tune(values: number[], index: number, step: number, lower: number, upper: number) {
  const center = values[index]
  let accepted = center
  for (const delta of [-step, step]) {
    values[index] = Number(Math.max(lower, Math.min(upper, center + delta)).toFixed(4))
    if (values[index] === center) continue
    const { training } = score()
    if (training < best) {
      best = training
      accepted = values[index]
    }
  }
  values[index] = accepted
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
  })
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
const settings = Object.fromEntries(parts.flatMap((part, i) => {
  const before = baseScene.parts[i]
  const geometryChanged = JSON.stringify(part.size) !== JSON.stringify(before.size)
    || JSON.stringify(part.offset) !== JSON.stringify(before.offset ?? [0, 0])
  const setting = {
    ...(geometryChanged ? { size: part.size, offset: part.offset } : {}),
    ...(part.tint?.some((channel) => channel !== 0) ? { tint: part.tint } : {})
  }
  return Object.keys(setting).length ? [[part.id, setting]] : []
}))
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 相对比例和主题色调整。由 fit-reference.ts 搜索，运行渲染时不读取参考图。\n'
  + 'export const artDirection = ' + JSON.stringify({ parts: settings, colorAdjustment: colors }, null, 2) + '\n')
console.log(JSON.stringify({ initial, tuned, adjustedParts: Object.keys(settings).length }))
