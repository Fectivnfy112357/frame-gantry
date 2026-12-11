import type { PathCmd } from '../../../../packages/engine/authoring/src/geometry/path.ts'

type Stroke = {
  bow: number
  taper: number
  rake?: number
  teeth?: number
  carry?: number
}
type Lens = {
  lift: number
  belly: number
  tilt?: number
  squareness?: number
}
type Arc = {
  curvature: number
  thickness: number
  turn?: number
  taper?: number
}
type Capsule = {
  lean: number
  taper: number
  roundness: number
  bend?: number
}
type Flare = { opening: number; hem: number; lean?: number; slant?: number }
export type ConstructedShape =
  | { kind: 'stroke'; spec: Stroke }
  | { kind: 'lens'; spec: Lens }
  | { kind: 'arc'; spec: Arc }
  | { kind: 'capsule'; spec: Capsule }
  | { kind: 'flare'; spec: Flare }

export const pixelShapes = {
  stroke: (spec: Stroke): ConstructedShape => ({ kind: 'stroke', spec }),
  lens: (spec: Lens): ConstructedShape => ({ kind: 'lens', spec }),
  arc: (spec: Arc): ConstructedShape => ({ kind: 'arc', spec }),
  capsule: (spec: Capsule): ConstructedShape => ({ kind: 'capsule', spec }),
  flare: (spec: Flare): ConstructedShape => ({ kind: 'flare', spec })
}

type Point = [number, number]
const samples = Array.from({ length: 33 }, (_, i) => i / 32)
const contour = (first: Point[], second: Point[]): Point[] => [...first, ...second.reverse()]

function strokeOutline({ bow, taper, rake = 0, teeth = 0, carry = 0 }: Stroke): Point[] {
  const side = (sign: number) => samples.map((t): Point => {
    const rise = Math.sin(Math.PI * t)
    const center = .47 + bow * Math.sin(Math.PI * 1.35 * t) + rake * t
    const volume = .10 + .37 * Math.sin(Math.PI * (.09 + .69 * t)) * (1 - taper * t ** 3)
    const teethProfile = t > .55 ? .075 * (t - .55) / .45 * Math.sin(t * teeth * Math.PI * 2) : 0
    const x = center + sign * (volume + teethProfile)
    const y = t + sign * carry * Math.sin(Math.PI * t)
    return [x, y]
  })
  return contour(side(1), side(-1))
}

function lensOutline({ lift, belly, tilt = 0, squareness = 0 }: Lens): Point[] {
  const side = (bulge: number) => samples.map((t): Point => {
    const arch = Math.sin(Math.PI * t) ** (1 - .78 * squareness)
    return [t, tilt * (t - .5) + bulge * arch]
  })
  return contour(side(-lift), side(belly))
}

function arcOutline({ curvature, thickness, turn = 0, taper = 0 }: Arc): Point[] {
  const side = (sign: number) => samples.map((t): Point => {
    const center = curvature * Math.sin(Math.PI * t) + turn * t
    return [t, center + sign * thickness * (1 - taper * t) / 2]
  })
  return contour(side(1), side(-1))
}

function capsuleOutline({ lean, taper, roundness, bend = 0 }: Capsule): Point[] {
  const side = (sign: number) => samples.map((t): Point => {
    const center = .5 + lean * (t - .5) + bend * Math.sin(t * Math.PI)
    const width = .5 * Math.sin(Math.PI * t) ** roundness * (1 + taper * (t - .5))
    return [center + sign * width, t]
  })
  return contour(side(-1), side(1))
}

function flareOutline({ opening, hem, lean = 0, slant = 0 }: Flare): Point[] {
  if (![opening, hem].every((value) => value > 0 && value <= 1)
    || ![lean, slant].every((value) => Number.isFinite(value) && Math.abs(value) <= .5)) {
    throw new Error('Flare requires opening and hem within (0, 1] and lean and slant within [-.5, .5]')
  }
  const side = (sign: number) => samples.map((t): Point => [
    lean * (t - .5) + sign * (opening + (hem - opening) * t) / 2,
    t + sign * slant * t / 2
  ])
  return contour(side(-1), side(1))
}

export function buildOutline(shape: ConstructedShape): PathCmd[] {
  const data = shape.kind === 'stroke' ? strokeOutline(shape.spec)
    : shape.kind === 'lens' ? lensOutline(shape.spec)
      : shape.kind === 'capsule' ? capsuleOutline(shape.spec)
        : shape.kind === 'flare' ? flareOutline(shape.spec) : arcOutline(shape.spec)
  const left = Math.min(...data.map(([x]) => x))
  const right = Math.max(...data.map(([x]) => x))
  const top = Math.min(...data.map(([, y]) => y))
  const bottom = Math.max(...data.map(([, y]) => y))
  const normalized: PathCmd[] = data.map(([x, y], index) => [
    index === 0 ? 'M' : 'L', (x - left) / Math.max(1e-6, right - left), (y - top) / Math.max(1e-6, bottom - top)
  ])
  normalized.push(['Z'])
  return normalized
}
