import { z } from 'zod'
import { canonicalPaths, type AssemblyDoc, type RenderPlan } from '@framegantry/schema'
import { checkLamps, compileLamp, type LampCue } from './shot-lamps.ts'

const finite = z.number().finite(),
  positive = finite.positive(),
  index = finite.int().safe().nonnegative()
const id = z
  .string()
  .min(1)
  .refine((v) => v === v.trim())
const span = z.tuple([index, index])
const pair = z.tuple([finite, finite]),
  point = z.tuple([finite, finite, finite])
const ref = <K extends string>(kind: K) => z.object({ instance: id, kind: z.literal(kind), id }).strict()
const mark = ref('point')
const track = z.array(z.object({ frame: finite, value: finite, ease: z.enum(['linear', 'smooth']) }).strict()).min(2)
const tracks = z.tuple([track, track])
const move = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('orbit'), radius: track, yawDeg: track, pitchDeg: track }).strict(),
  z.object({ kind: z.literal('dolly'), distance: track, axis: point }).strict(),
  z.object({ kind: z.literal('whip'), at: point, yawDeg: track, pitchDeg: track }).strict(),
  z
    .object({
      kind: z.literal('pass'),
      path: z.array(point).min(2),
      progress: track,
      opening: ref('opening'),
      clearance: finite.nonnegative(),
      direction: z.enum(['frontToBack', 'backToFront']),
      gaze: z.enum(['tangent', 'fixedPoint']),
      subdivisionBudget: index.positive()
    })
    .strict()
])
const lens = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fov'), verticalDeg: track }).strict(),
  z
    .object({
      kind: z.literal('lockHeight'),
      points: z.tuple([mark, mark]),
      fraction: positive.max(1),
      fovRangeDeg: pair
    })
    .strict()
])
const window = { instance: id, span }
const view = z
  .object({
    ...window,
    aim: mark,
    move,
    lens,
    rollDeg: track.optional(),
    shift: tracks.optional(),
    focus: z.object({ from: mark, to: mark, mix: track, aperture: positive, range: positive }).strict().optional()
  })
  .strict()
const inputs = z.tuple([ref('image'), ref('image')])
const effects = z.union([
  z
    .object({
      ...window,
      kind: z.literal('leak'),
      layer: ref('layer'),
      mask: ref('rings').optional(),
      tint: z.object({ key: id, as: z.literal('srgb') }).strict(),
      centerUV: tracks,
      normalXY: pair,
      widthUV: positive,
      gain: track
    })
    .strict(),
  z
    .object({
      ...window,
      kind: z.literal('match'),
      mode: z.literal('alignCut'),
      layer: ref('layer'),
      cutFrame: index,
      from: z.tuple([mark, mark]),
      to: z.tuple([mark, mark]),
      release: track
    })
    .strict(),
  z
    .object({
      ...window,
      kind: z.literal('match'),
      mode: z.literal('contour'),
      from: ref('rings'),
      to: ref('rings'),
      inputs,
      pairs: z
        .array(z.object({ fromRing: id, toRing: id, hole: z.boolean(), anchor: pair.optional() }).strict())
        .min(1),
      rule: z.enum(['evenodd', 'nonzero']),
      grid: index.positive(),
      progress: track
    })
    .strict(),
  z
    .object({
      ...window,
      kind: z.literal('portal'),
      entrance: ref('opening'),
      exit: ref('opening'),
      views: z.tuple([ref('view'), ref('view')]),
      inputs
    })
    .strict(),
  z
    .object({
      kind: z.literal('shutter'),
      span,
      target: z.union([z.literal('scene'), z.object({ dom: z.array(id).min(1) }).strict()]),
      scale: finite.min(0).max(1)
    })
    .strict()
])
const limits = z
  .object({ residentBytes: index, scratchBytes: index, vertices: index, indices: index, points: index })
  .strict()
export type ViewCue = z.infer<typeof view>
export type TransitionCue = z.infer<typeof effects>
export type LensTrack = z.infer<typeof track>
export type ShutterCue = Extract<TransitionCue, { kind: 'shutter' }>
type ReadonlyData<T> = T extends object ? { readonly [K in keyof T]: ReadonlyData<T[K]> } : T
export type ShotEffects = ReadonlyData<{
  views?: readonly ViewCue[]
  cuts?: readonly TransitionCue[]
  lamps?: readonly LampCue[]
  limits: z.infer<typeof limits>
}>
export type InstanceEffects = {
  views: ViewCue[]
  cuts: Exclude<TransitionCue, ShutterCue>[]
  lamps: LampCue[]
  limits: z.infer<typeof limits>
}
export const compiledEffects = Symbol('compiled-effects')
function invalid(field: string): never {
  throw Error('E_SHOT_EFFECT: ' + field)
}
function overlaps(a: number[], b: number[]) {
  return a[0]! < b[1]! && b[0]! < a[1]!
}
export function compileEffects(
  input: ShotEffects,
  doc: AssemblyDoc,
  plan: RenderPlan,
  options: { camera: boolean; subframe?: boolean; instanceShutter?: Readonly<Record<string, number>> }
) {
  if (!input || Object.keys(input).some((key) => !['views', 'cuts', 'lamps', 'limits'].includes(key)))
    invalid('invalid declaration')
  const parsed = z
    .object({ views: z.array(view).optional(), cuts: z.array(effects).optional(), limits })
    .safeParse(input)
  if (!parsed.success) invalid(parsed.error.message)
  const paths = canonicalPaths(doc)
  const { views = [], cuts = [], limits: budget } = parsed.data
  const instances = new Map<string, InstanceEffects>()
  const shutters: ShutterCue[] = []
  const resolve = (name: string) => paths.get(name) ?? invalid('unbound instance ' + name)
  function owner(name: string, range: readonly number[], three: boolean) {
    const key = resolve(name)
    const host = plan.components.find((c) => c.instancePath === key)
    const [a, b] = range
    if (
      !host ||
      a === undefined ||
      b === undefined ||
      a < host.startFrame ||
      a >= b ||
      b > host.endFrame ||
      (three && host.modality !== 'three')
    )
      invalid('instance window ' + name)
    if (!instances.has(key)) instances.set(key, { views: [], cuts: [], lamps: [], limits: budget })
    return instances.get(key)!
  }
  function validate(value: unknown, key: string, name: string, range: number[]) {
    if (!value || typeof value !== 'object') return
    if ('instance' in value && value.instance !== name) invalid('foreign ' + name + '/' + key)
    if (Array.isArray(value) && value[0]?.ease) {
      if (value[0].frame > range[0]! || value.at(-1).frame < range[1]! - 1) invalid('uncovered ' + name + '/' + key)
      for (const [i, k] of value.entries()) {
        const v = k.value
        if (
          (i && k.frame <= value[i - 1].frame) ||
          (['radius', 'distance'].includes(key) && v <= 0) ||
          (key === 'verticalDeg' && (v <= 0 || v >= 180)) ||
          (key === 'pitchDeg' && Math.abs(v) >= 90) ||
          (['mix', 'progress', 'release'].includes(key) && (v < 0 || v > 1)) ||
          (key === 'gain' && v < 0)
        )
          invalid('key ' + name + '/' + key)
      }
    } else for (const [field, child] of Object.entries(value)) validate(child, field, name, range)
  }
  for (const cue of views) {
    const { instance, span: range, lens, move } = cue
    const group = owner(instance, range, true)
    if (options.camera || group.views.some((v) => overlaps(v.span, range))) invalid('competing views ' + instance)
    validate(cue, 'view', instance, range)
    if (move.kind === 'dolly' && Math.hypot(...move.axis) === 0) invalid('zero axis ' + instance)
    if (lens.kind === 'lockHeight') {
      const [lo, hi] = lens.fovRangeDeg
      if (move.kind !== 'dolly' || lo <= 0 || hi >= 180 || lo >= hi) invalid('height control ' + instance)
    }
    if (
      move.kind === 'pass' &&
      (move.progress[0]!.frame !== range[0] ||
        move.progress.at(-1)!.frame > range[1] ||
        move.progress[0]!.value !== 0 ||
        move.progress.at(-1)!.value !== 1 ||
        move.progress.some((k, i) => i && k.value < move.progress[i - 1]!.value))
    )
      invalid('non-monotonic passage ' + instance)
    group.views.push(cue)
  }
  for (const cue of cuts) {
    const { span: range } = cue
    if (cue.kind === 'shutter') {
      if (!options.subframe || range[0] >= range[1] || range[1] > plan.durationFrames)
        invalid('shutter requires subframe and a valid window')
      if (cue.target !== 'scene') {
        const seen = new Set<string>()
        cue.target.dom = cue.target.dom.map((name) => {
          owner(name, range, false)
          const path = resolve(name)
          if (seen.has(path) || Object.hasOwn(options.instanceShutter ?? {}, path)) invalid('duplicate shutter ' + path)
          seen.add(path)
          return path
        })
      } else if (Object.keys(options.instanceShutter ?? {}).length) invalid('scene overlaps constant DOM shutter')
      const target = cue.target
      if (
        shutters.some(
          (c) =>
            overlaps(c.span, range) &&
            (target === 'scene' || c.target === 'scene' || c.target.dom.some((name) => target.dom.includes(name)))
        )
      )
        invalid('overlapping shutter')
      shutters.push(cue)
    } else {
      const group = owner(cue.instance, range, true)
      validate(cue, 'cut', cue.instance, range)
      if ('inputs' in cue && options.subframe) invalid('dual source disallows subframe capture')
      if (group.cuts.some((c) => overlaps(c.span, range))) invalid('overlapping output ' + cue.instance)
      if (cue.kind === 'leak' && !Math.hypot(...cue.normalXY)) invalid('zero band normal')
      if (
        cue.kind === 'match' &&
        cue.mode === 'alignCut' &&
        (!plan.cuts.some((c) => c.kind === 'hard' && c.frame === cue.cutFrame) || cue.cutFrame !== range[0])
      )
        invalid('missing declared hard cut')
      if (cue.kind === 'match' && cue.mode === 'alignCut') {
        owner(cue.instance, [range[0] - 1, range[1]], true)
        if (
          options.camera ||
          group.views.length ||
          options.subframe ||
          cue.release[0]!.frame !== range[0] ||
          cue.release[0]!.value !== 0 ||
          cue.release.at(-1)!.frame !== range[1] - 1 ||
          cue.release.at(-1)!.value !== 1
        )
          invalid('alignment requires static view and full release')
      }
      if (
        cue.kind === 'portal' &&
        (options.subframe ||
          range[1] !== plan.components.find((c) => c.instancePath === resolve(cue.instance))?.endFrame ||
          !group.views.some(
            (v) =>
              v.move.kind === 'pass' &&
              v.move.direction === 'frontToBack' &&
              v.move.opening.id === cue.entrance.id &&
              v.span[0] === range[0] &&
              v.span[1] === range[1] &&
              !v.focus
          ))
      )
        invalid('portal requires an unexposed passage continuing through instance end')
      group.cuts.push(cue)
    }
  }
  if (input.lamps !== undefined && !Array.isArray(input.lamps)) invalid('lamps')
  const lamps = (input.lamps ?? []).map((source) => compileLamp(source, budget))
  checkLamps(lamps)
  for (const lamp of lamps) {
    owner(lamp.instance, lamp.span, true).lamps.push(lamp)
  }
  for (const host of plan.components) {
    if (host.modality === 'three' && !instances.has(host.instancePath))
      instances.set(host.instancePath, { views: [], lamps: [], cuts: [], limits: budget })
  }
  return { instances, shutters }
}
