import { z } from 'zod'

const id = z.string().trim().min(1)
const number = z.number().finite()
const frame = number.int().safe().nonnegative()
const span = z.tuple([frame, frame]).refine(([a, b]) => b > a, 'empty interval')
const point = z.tuple([number, number, number])
const track = z.array(z.object({ frame, value: number, ease: z.enum(['linear', 'smooth']) }).strict()).min(1)
const common = { instance: id, span }
const light = {
  ...common,
  id: id.optional(),
  target: z.object({ instance: id, kind: z.literal('point'), id }).strict(),
  frameOfReference: z.enum(['view', 'world', 'object']),
  tint: z.object({ key: id, as: z.literal('srgb') }).strict(),
  gain: track
}
const card = z
  .object({
    width: number.positive(),
    height: number.positive(),
    distance: number.positive(),
    yawDeg: track,
    pitchDeg: track.optional()
  })
  .strict()
const sourceRange = z
  .tuple([number.nonnegative(), number.positive()])
  .refine(([a, b]) => a <= b, 'invalid source range')
const lamp = z.discriminatedUnion('kind', [
  z
    .object({
      ...light,
      kind: z.literal('studio'),
      keyDirection: point,
      sourceRange,
      fillRatio: number.nonnegative(),
      rimRatio: number.nonnegative(),
      cards: z.array(card).optional(),
      keyShadow: z.boolean()
    })
    .strict(),
  z
    .object({
      ...light,
      kind: z.literal('rim'),
      yawDeg: track,
      pitchDeg: track,
      distance: number.positive(),
      shadow: z.literal(true)
    })
    .strict(),
  z.object({ ...light, kind: z.literal('sweep'), ...card.shape }).strict(),
  z
    .object({
      ...common,
      kind: z.literal('shaft'),
      source: z.object({ id, role: z.enum(['key', 'rim']) }).strict(),
      density: number.nonnegative(),
      bounds: z.tuple([point, point]),
      steps: frame.positive()
    })
    .strict()
])
type ReadonlyData<T> = T extends object ? { readonly [K in keyof T]: ReadonlyData<T[K]> } : T
export type LampCue = ReadonlyData<z.infer<typeof lamp>>

export function compileLamp(input: LampCue, limits: { residentBytes: number; scratchBytes: number }): LampCue {
  const parsed = lamp.safeParse(input)
  const refuse = (reason: string): never => {
    throw Error('E_SHOT_LAMP: ' + reason)
  }
  if (!parsed.success) return refuse(parsed.error.message)
  const item = parsed.data
  const [a, b] = item.span
  function keys(values: z.infer<typeof track>, positive = false) {
    if (
      values[0]!.frame > a ||
      values.at(-1)!.frame < b - 1 ||
      values.some((v, i) => (i && v.frame <= values[i - 1]!.frame) || (positive && v.value < 0))
    )
      refuse('invalid keys or coverage')
  }
  if (item.kind === 'shaft') {
    const [low, high] = item.bounds
    if (low.some((v, i) => v >= high[i]!) || !(limits.scratchBytes > 0 && limits.residentBytes > 0))
      refuse('invalid volume bounds or budget')
  } else {
    if (item.target.instance !== item.instance) refuse('foreign target')
    keys(item.gain, true)
    if (item.kind === 'studio' && !Math.hypot(...item.keyDirection)) refuse('zero direction')
    for (const c of item.kind === 'studio' ? (item.cards ?? []) : [item]) {
      keys(c.yawDeg)
      if (c.pitchDeg) keys(c.pitchDeg)
    }
  }
  return item
}

export function checkLamps(lamps: readonly LampCue[]) {
  for (const [i, lamp] of lamps.entries()) {
    const same = lamps.filter((l) => l.instance === lamp.instance)
    const [a, b] = lamp.span
    if (lamp.kind === 'shaft') {
      const source = same.find((s) => s.kind !== 'shaft' && s.id === lamp.source.id)
      if (
        !source ||
        source.kind === 'shaft' ||
        source.kind === 'sweep' ||
        source.span[0] > a ||
        source.span[1] < b ||
        (source.kind === 'studio' ? !source.keyShadow || lamp.source.role !== 'key' : lamp.source.role !== 'rim') ||
        source.gain.some((k) => !(k.value > 0))
      )
        throw Error('E_SHOT_LAMP: missing shadow source')
    } else if (lamp.id && same.filter((s) => s.kind !== 'shaft' && s.id === lamp.id).length !== 1)
      throw Error('E_SHOT_LAMP: duplicate light id')
    if (
      lamps
        .slice(0, i)
        .some((l) => l.instance === lamp.instance && l.kind === lamp.kind && l.span[0] < b && l.span[1] > a)
    )
      throw Error('E_SHOT_LAMP: competing ' + lamp.kind + ' writers')
  }
}
