import { bust } from './bust.ts'
import type { Bust } from './head-form.ts'
import { compact, layout } from './face-layout.ts'
import { coverage, dots, plate, type ScreenRaster } from './screen.ts'
import { eyePitch, framing, validateView, type View } from './eyes.ts'
import { fail } from '../errors.ts'
import { portrait, submerge, tiles, type Portrait } from './portrait.ts'
import { study, pigment, type Study } from './study.ts'
import { figureIk } from './kinematics.ts'
import { brush, at, type P, type Layer } from './cel.ts'
import { face, coiffure } from './cel-head.ts'
import { arm, bell, bodice, leg, skirt } from './cel-costume.ts'

export interface Design extends View {
  width: number
  height: number
  gesture: 'sing' | 'rest'
  eyes: 'closed' | 'open'
  hair: 'loops' | 'bob'
  sleeveCut: 'bell' | 'fitted'
  tilt: number
  sway: number
  stance: number
  waist: number
  flare: number
  sleeves: number
  locks: number
  wind: number
}
export function illustration(d: Design | Study | Portrait | Bust) {
  if ('subject' in d) {
    if (d.subject !== 'bust') fail('E_AUTHORING_BUST', '/subject', 'unsupported subject')
    return bust(d)
  }
  if ('composition' in d) return portrait(d)
  if ('pose' in d) return study(d)
  validateView(d)
  const limits = {
    tilt: [-18, 18],
    sway: [-1, 1],
    stance: [-1, 1],
    waist: [0.8, 1.2],
    flare: [0.8, 1.2],
    sleeves: [0.75, 1.2],
    locks: [0.55, 1.1],
    wind: [-1, 1],
    width: [100, 1600],
    height: [100, 2000]
  } as const
  for (const k of Object.keys(limits) as (keyof typeof limits)[]) {
    const [lo, hi] = limits[k]
    if (!Number.isFinite(d[k]) || d[k] < lo || d[k] > hi)
      fail('E_AUTHORING_FIGURE_RANGE', '/' + k, 'outside supported range')
  }
  if (
    !Number.isInteger(d.width) ||
    !Number.isInteger(d.height) ||
    !['sing', 'rest'].includes(d.gesture) ||
    !['loops', 'bob'].includes(d.hair) ||
    !['bell', 'fitted'].includes(d.sleeveCut) ||
    !['closed', 'open'].includes(d.eyes)
  )
    fail('E_AUTHORING_FIGURE_INPUT', '/', 'invalid dimensions or pose')
  const layers: Layer[] = []
  // 以头高的四十分之一为造型单位。骨盆与肩带反向倾斜，前后腿允许交叉。
  const sway = d.sway
  const hip: P = [-8 * sway, 138]
  const waist = at(hip, 4 * sway, -20)
  const neck = at(waist, 2 * sway, -49)
  const head = at(neck, 18 * Math.sin((d.tilt * Math.PI) / 180), -24)
  const shoulderA = at(neck, -20, 12 + 2 * sway)
  const shoulderB = at(neck, 20, 12 - 2 * sway)
  const up = d.gesture === 'sing'
  // 收音头在腕上方约十个单位，转头时为下巴和张口留出空间。
  const chin = d.look ? layout(d.look, compact).chin : undefined
  const grip: P = chin ? [chin[0] * 0.6 - 6.8, chin[1] + 13.8] : [-5, 29]
  const wrist = up ? brush(layers, head, d.tilt).world(grip) : at(shoulderA, -19, 74)
  const reach = Math.hypot(wrist[0] - shoulderA[0], wrist[1] - shoulderA[1])
  // 二维投影的臂长随抬臂缩短。静帧避开难以到达的近端死区，不作为动画骨长约束。
  const ik = figureIk({
    root: shoulderA,
    target: wrist,
    lengths: [up ? 32 : 36, up ? 32 + Math.min(11.5, reach * 0.62) : 45],
    poleHint: at(shoulderA, up ? -4 : -40, 40)
  })
  if (!ik.reachable) fail('E_AUTHORING_FIGURE_REACH', '/gesture', 'wrist outside reach')
  const elbow: P = [ik.mid.x, ik.mid.y]
  const farElbow = at(shoulderB, -1 * sway, 40)
  const farWrist = at(farElbow, -4 - 3 * sway, 42)
  const frontKnee = at(hip, -9 + 12 * d.stance, 53)
  const backKnee = at(hip, 10 - 2 * d.stance, 53)
  const frontFoot = at(frontKnee, 7 * d.stance, 61)
  const backFoot = at(backKnee, -7 * d.stance, 61)
  leg(layers, at(hip, 9, 5), backKnee, backFoot, false)
  leg(layers, at(hip, -8, 5), frontKnee, frontFoot, true)
  const locks: Layer[] = []
  const bob = d.hair === 'bob'
  const fitted = d.sleeveCut === 'fitted'
  coiffure(layers, locks, head, d.tilt, d.locks, d.wind, bob)
  if (!up) arm(layers, elbow, wrist, false)
  bell(layers, shoulderA, elbow, -1, d.sleeves, up, fitted)
  bodice(layers, neck, waist, d.waist * 13)
  skirt(layers, hip, sway * 9, d.flare)
  arm(layers, farElbow, farWrist, false)
  bell(layers, shoulderB, farElbow, 1, d.sleeves, false, fitted)
  layers.push(...locks)
  const frame = framing(d, compact, d.tilt)
  const scale = frame?.scale ?? Math.min(d.width / 170, d.height / 241)
  face(layers, head, d.tilt, d.eyes, d.wind, bob, d.look, 9.5 * scale)
  if (up) arm(layers, elbow, wrist, true, d.tilt)
  const screen = ([x, y]: P): P =>
    frame ? at(frame.center, (x - head[0]) * scale, (y - head[1]) * scale) : [d.width / 2 + x * scale, y * scale]
  return {
    width: d.width,
    height: d.height,
    background: '#ffffff',
    inkPitch: eyePitch(d, scale),
    subsamples: scale > 1 ? (2 as const) : (4 as const),
    layers: layers.map((layer) => ({ ...layer, contour: layer.contour.map(screen) })),
    joints: { neck, head, waist, hip, shoulderA, shoulderB, wrist, elbow, frontKnee, backKnee, frontFoot, backFoot }
  }
}
type Raster = Partial<ScreenRaster> & {
  compositeMaterials: (scene: ReturnType<typeof illustration>) => { data: ArrayLike<number> }
}
// 无投影和跨层裁切的独立色块可按行带合成。整条轮廓随原点平移，保留原有渐变坐标系。
export function renderCel(scene: ReturnType<typeof illustration>, raster: Raster) {
  if ('inkPitch' in scene && scene.inkPitch) {
    if (!raster.create || !raster.halftone) fail('E_AUTHORING_EYE', '/look/print', 'requires raster screen')
    const { width, height } = scene
    const data = tiles(scene, (part) => raster.compositeMaterials(part), 64)
    const mask = tiles(
      { ...scene, background: '#000', layers: scene.layers.map(plate) },
      (part) => raster.compositeMaterials(part),
      64
    )
    const ink = dots(
      { create: raster.create, halftone: raster.halftone },
      mask,
      width,
      height,
      0,
      45,
      scene.inkPitch,
      [0, 0]
    )
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x)
        if (!mask[i + 2]) continue
        const a = (coverage(ink, (2 * y * width + x) * 8, width) * mask[i + 2]!) / 255
        data[i] = data[i]! + a * (23 - data[i]!)
        data[i + 1] = data[i + 1]! + a * (10 - data[i + 1]!)
        data[i + 2] = data[i + 2]! + a * (39 - data[i + 2]!)
      }
    return 'water' in scene ? submerge(scene, data) : data
  }
  if ('water' in scene)
    return submerge(
      scene,
      tiles(scene, (part) => raster.compositeMaterials(part))
    )
  const { width, height, layers } = scene
  const data = new Uint8ClampedArray(width * height * 4)
  const stride = Math.min(96, Math.floor(1000000 / (width * scene.subsamples ** 2)))
  for (let y = 0; y < height; y += stride) {
    const rows = Math.min(stride, height - y)
    const active = layers.filter((l) => l.contour.some((p) => p[1] >= y) && l.contour.some((p) => p[1] < y + rows))
    const part = raster.compositeMaterials({
      ...scene,
      height: rows,
      layers: active.map((l) => ({ ...l, contour: l.contour.map(([x, v]): P => [x, v - y]) }))
    })
    data.set(part.data, y * width * 4)
  }
  if ('finish' in scene && scene.finish === 'print') pigment(data, width)
  return data
}
export function illustrate(el: HTMLElement, raster: Raster, design: Design | Study | Portrait | Bust) {
  const scene = illustration(design)
  const data = renderCel(scene, raster)
  const canvas = document.createElement('canvas')
  canvas.width = scene.width
  canvas.height = scene.height
  canvas.getContext('2d')!.putImageData(new ImageData(data, scene.width, scene.height), 0, 0)
  el.appendChild(canvas)
}
