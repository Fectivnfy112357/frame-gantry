import { linkageIk, linkageFk } from '../linkage/kinematics.ts'
import { AuthoringError } from '../errors.ts'
import { rad } from '../types.ts'
import { inheritedLayout } from './part-attachment.ts'

type Pair = [number, number]
type Segment = { root: { x: number; y: number }; angle: number; length: number }
type Reject = (field: string, message: string) => never

// 在承托面坐标系求解。多条链只共享接触点，末段朝向和关节弯曲侧各自独立。
export function partLinkages(raw: unknown, viewport: { width: number; height: number }, reject: Reject) {
  const chains = new Map<string, Map<string, Segment>>()
  if (raw === undefined) return chains
  if (!Array.isArray(raw) || !raw.length || raw.length > 6) return reject('linkages', 'expected 1–6 contact targets')
  const { width, height } = viewport
  const size = Math.min(width, height)
  function fields(value: unknown, allowed: string[], path: string) {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).some((k) => !allowed.includes(k))
    )
      return reject(path, 'expected object with ' + allowed.join(', '))
    return value as Record<string, unknown>
  }
  function point(v: unknown, path: string): Pair {
    if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => Number.isFinite(n) && n >= 0 && n <= 1))
      return reject(path, 'expected [x, y] in [0,1]')
    return [v[0] * width, v[1] * height]
  }
  function length(v: unknown, path: string) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0.002 || v > 0.46)
      return reject(path, 'expected length in [0.002,0.46]')
    return v
  }
  // 仅引用之前已求解的链。两条共享目标的链不能依赖同一组内的声明顺序。
  function anchor(value: unknown, path: string, previous: Set<string>): Pair {
    if (Array.isArray(value)) return point(value, path)
    const { chain, segment, at = 1 } = fields(value, ['chain', 'segment', 'at'], path)
    if (typeof chain !== 'string' || !previous.has(chain))
      return reject(path + '/chain', 'expected a chain from an earlier linkage')
    const source = typeof segment === 'string' && chains.get(chain)?.get(segment)
    if (!source) return reject(path + '/segment', 'unknown segment')
    if (typeof at !== 'number' || !(at >= 0 && at <= 1)) return reject(path + '/at', 'expected position in [0,1]')
    const distance = source.length * size * at
    return [source.root.x + Math.cos(source.angle) * distance, source.root.y + Math.sin(source.angle) * distance]
  }
  for (const [i, item] of raw.entries()) {
    const previous = new Set(chains.keys())
    const key = 'linkages/' + i
    if (item && typeof item === 'object' && 'segments' in item) {
      const { id, root, segments } = fields(item, ['id', 'root', 'segments'], key)
      if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(id) || chains.has(id))
        return reject(key + '/id', 'expected a unique chain name')
      const origin = anchor(root, key + '/root', previous)
      if (!Array.isArray(segments) || segments.length > 128) return reject(key + '/segments', 'expected 1–128 segments')
      const links = new Map<string, Segment>()
      let frames: ReturnType<typeof linkageFk>
      try {
        frames = linkageFk({ rig: { segments } })
      } catch (e) {
        if (e instanceof AuthoringError) return reject(key + e.path, e.reason)
        throw e
      }
      for (const [index, segment] of segments.entries()) {
        const frame = frames[segment.id]!
        const span = length(frame.length, key + '/segments/' + index + '/length')
        links.set(segment.id, {
          root: { x: origin[0] + size * frame.root.x, y: origin[1] + size * frame.root.y },
          angle: rad(frame.angle),
          length: span
        })
      }
      chains.set(id, links)
      continue
    }
    const contact = fields(item, ['target', 'chains'], key)
    const target = anchor(contact.target, key + '/target', previous)
    if (!Array.isArray(contact.chains) || !contact.chains.length || contact.chains.length > 2)
      return reject(key + '/chains', 'expected one or two chains')
    for (const [j, entry] of contact.chains.entries()) {
      const path = key + '/chains/' + j
      const { id, root, lengths, side, tip } = fields(entry, ['id', 'root', 'lengths', 'side', 'tip'], path)
      if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(id) || chains.has(id))
        return reject(path + '/id', 'expected a unique lowercase chain name')
      const a = anchor(root, path + '/root', previous)
      if (!Array.isArray(lengths) || lengths.length !== 2) return reject(path + '/lengths', 'expected two lengths')
      const first = length(lengths[0], path + '/lengths/0'),
        second = length(lengths[1], path + '/lengths/1')
      if (side !== 1 && side !== -1) return reject(path + '/side', 'expected 1 or -1')
      const segments = new Map<string, Segment>()
      // 从接触点扣除有朝向的末段，再求两段 IK。接触点与倒数第二段端点不同。
      let end = target
      if (tip !== undefined) {
        const t = fields(tip, ['length', 'angle'], path + '/tip')
        const span = length(t.length, path + '/tip/length')
        if (typeof t.angle !== 'number' || !Number.isFinite(t.angle) || Math.abs(t.angle) > 360)
          return reject(path + '/tip/angle', 'expected angle in [-360,360] degrees')
        const angle = rad(t.angle)
        end = [target[0] - size * span * Math.cos(angle), target[1] - size * span * Math.sin(angle)]
        segments.set('tip', { root: { x: end[0], y: end[1] }, angle, length: span })
      }
      const dx = end[0] - a[0],
        dy = end[1] - a[1]
      if (Math.hypot(dx, dy) < 1e-9) return reject(path, 'coincident root and end have no bend direction')
      const { mid, reachable, residual } = linkageIk({
        root: a,
        target: end,
        lengths: [size * first, size * second],
        poleHint: [a[0] - side * dy, a[1] + side * dx]
      })
      if (!reachable)
        return reject(path, 'target outside two-link reach after tip offset, residual=' + residual + ' px')
      segments.set('first', {
        root: { x: a[0], y: a[1] },
        angle: Math.atan2(mid.y - a[1], mid.x - a[0]),
        length: first
      })
      segments.set('second', { root: mid, angle: Math.atan2(end[1] - mid.y, end[0] - mid.x), length: second })
      chains.set(id, segments)
    }
  }
  return chains
}

export function bindLink(
  raw: unknown,
  chains: ReturnType<typeof partLinkages>,
  group: Record<string, unknown>,
  path: string,
  reject: Reject
) {
  if (raw === undefined) return undefined
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => k !== 'chain' && k !== 'segment' && k !== 'join')
  )
    return reject(path + '/link', 'expected chain and segment')
  const { chain, segment, join } = raw as Record<string, unknown>
  if (join !== undefined && join !== 'round') return reject(path + '/link/join', 'expected round')
  const parts = typeof chain === 'string' && chains.get(chain)
  if (!parts) return reject(path + '/link/chain', 'unknown chain')
  const part = typeof segment === 'string' && parts.get(segment)
  if (!part) return reject(path + '/link/segment', 'unknown or missing segment')
  // 绑定组只有一个定长实例。装饰、偏转和额外深度交给 attach 子组。
  for (const key of [
    'attach',
    ...inheritedLayout,
    'length',
    'bend',
    'spine',
    'partTurn',
    'variation',
    'progression',
    'lift',
    'rise'
  ]) {
    if (group[key] !== undefined) return reject(path + '/' + key, 'layout fixed by linked segment')
  }
  return { ...part, round: join === 'round' }
}
