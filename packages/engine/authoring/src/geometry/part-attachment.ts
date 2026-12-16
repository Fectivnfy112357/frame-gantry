import type { sectionFrame } from './part-cross-sections.ts'
import { MAX_INSTANCES } from './part-pattern.ts'

type Attachment = ReturnType<typeof sectionFrame> & { offset: number; clips?: [number, number][][] }
export type Binding = (at: number, across: number, arc: boolean, clip: boolean) => Attachment
export const inheritedLayout = [
  'count',
  'radius',
  'distribution',
  'startAngle',
  'sweepAngle',
  'stepAngle',
  'orientation',
  'innerRadius',
  'outerScale',
  'densityBias',
  'neighborSpacing'
]

export function solveAttachments(
  raw: unknown,
  pattern: Record<string, unknown>,
  frames: ReadonlyMap<string, Binding[]>,
  path: string,
  reject: (field: string, text: string) => never
) {
  if (raw === undefined) return undefined
  const key = path + '/attach'
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => !['group', 'at', 'across', 'repeat', 'until', 'clip', 'spacing'].includes(k))
  )
    return reject(key, 'expected group, at, across and optional repeat with until')
  const a = raw as Record<string, unknown>
  const parent = typeof a.group === 'string' && frames.get(a.group)
  if (!parent) return reject(key + '/group', 'attachment requires an earlier group')
  for (const field of inheritedLayout)
    if (pattern[field] !== undefined) return reject(path + '/' + field, 'layout inherited from attached group')
  function read(name: string, fallback: number, min: number, max: number) {
    const n = a[name] === undefined ? fallback : a[name]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max)
      return reject(key + '/' + name, 'expected value within [' + min + ', ' + max + ']')
    return n
  }
  if (a.clip !== undefined && typeof a.clip !== 'boolean') return reject(key + '/clip', 'expected boolean')
  if (a.spacing !== undefined && a.spacing !== 'arc' && a.spacing !== 'section')
    return reject(key + '/spacing', 'expected section or arc')
  const repeat = read('repeat', 1, 1, MAX_INSTANCES)
  // 先检查展开规模，再建附着点。每个父件重启自己的局部变化。
  if (!Number.isInteger(repeat) || repeat * parent.length > MAX_INSTANCES)
    return reject(key + '/repeat', 'expected whole count within group budget of ' + MAX_INSTANCES)
  if (repeat === 1) {
    if (a.until !== undefined) return reject(key + '/until', 'requires repeat > 1')
    if (pattern.progression !== undefined) return reject(path + '/progression', 'requires repeat > 1')
  }
  const at = read('at', 0.5, 0, 1)
  const across = read('across', 0, -1, 1)
  const until = read('until', 1, 0, 1)
  if (repeat > 1 && until <= at) return reject(key + '/until', 'end must follow start')
  return parent.flatMap((frame) =>
    Array.from({ length: repeat }, (_, i) => {
      const progress = repeat === 1 ? 0 : i / (repeat - 1)
      return { ...frame(at + (until - at) * progress, across, a.spacing === 'arc', a.clip === true), progress }
    })
  )
}
