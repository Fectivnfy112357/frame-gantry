import { type P, at, brush, path } from './cel.ts'
import { figureIk } from './kinematics.ts'
import { fail } from '../errors.ts'

export interface Study {
  width: number
  height: number
  pose: 'dash' | 'balance' | 'stroll'
  clothes: 'track' | 'coat' | 'silk'
  setting: 'sunset' | 'rain' | 'garden' | 'paper'
  hair: 'tail' | 'knot' | 'crop'
  tone: 'umber' | 'honey' | 'peach'
  palette: 'saffron' | 'lagoon' | 'plum'
  build: number
  stature: number
  wind: number
  energy: number
  finish: 'print' | 'flat'
}
export const palettes = {
  saffron: ['#fff2aa', '#f3a12e', '#cb472e', '#78293c'],
  lagoon: ['#dbfff1', '#7ddbcf', '#188e94', '#16405b'],
  plum: ['#ffe6cc', '#e67a88', '#b13258', '#5c274a']
} as const
export const tones = {
  umber: ['#f5ac70', '#ba6041', '#763648', '#432638'],
  honey: ['#ffda9b', '#f4a06a', '#bd6156', '#813b48'],
  peach: ['#ffefcc', '#ffc3a0', '#ea8d86', '#a64c59']
} as const
export function validate(d: Study) {
  const options = {
    pose: ['dash', 'balance', 'stroll'],
    clothes: ['track', 'coat', 'silk'],
    setting: ['sunset', 'rain', 'garden', 'paper'],
    hair: ['tail', 'knot', 'crop'],
    tone: Object.keys(tones),
    palette: Object.keys(palettes),
    finish: ['flat', 'print']
  }
  for (const k of Object.keys(options) as (keyof typeof options)[])
    if (!options[k].includes(d[k])) fail('E_AUTHORING_STUDY', '/' + k, 'unknown selection')
  const limits = {
    energy: [0, 1],
    stature: [0.84, 1.14],
    build: [0.75, 1.4],
    wind: [-1, 1],
    width: [100, 1600],
    height: [100, 2000]
  } as const
  for (const k of Object.keys(limits) as (keyof typeof limits)[]) {
    const [lo, hi] = limits[k]
    if (
      !Number.isFinite(d[k]) ||
      d[k] < lo ||
      d[k] > hi ||
      ((k === 'width' || k === 'height') && !Number.isInteger(d[k]))
    )
      fail('E_AUTHORING_STUDY', '/' + k, 'outside supported range')
  }
}
export function offset(p: P, length: number, angle: number): P {
  const r = (angle * Math.PI) / 180
  return at(p, length * Math.sin(r), length * Math.cos(r))
}
export const lerp = ([x, y]: P, [u, v]: P, t: number): P => [x + (u - x) * t, y + (v - y) * t]
export const dist = ([x, y]: P, [u, v]: P) => Math.hypot(x - u, y - v)
export type Chain = [P, P, P]
export function shoeProfile(d: Study, near: boolean) {
  const angle = d.pose === 'dash' ? (near ? -8 : -57) : near ? -35 : 0
  const outline = path([-5, -2], [-9, 3, -18, 3, -18, 7], [-20, 12, 3, 10, 5, 9], [6, 5, 4, -3], [0, -0.4, -5, -2])
  const size = d.build ** 0.32
  const world = brush([], [0, 0], angle, size).world
  return { angle, size, outline, drop: Math.max(...outline.map((p) => world(p)[1])) }
}
function chain(root: P, l1: number, l2: number, a: number, b: number): Chain {
  const middle = offset(root, l1, a)
  return [root, middle, offset(middle, l2, b)]
}
export function rig(d: Study) {
  validate(d)
  const run = d.pose === 'dash',
    dance = d.pose === 'balance'
  const h = d.stature,
    w = d.build
  const e = d.energy
  const lean = run ? -6 - 10 * e : dance ? 6 * e : -3 - 3 * e
  const hip: P = [0, 0]
  const torso = brush([], hip, lean, w, 0.5 + 0.5 * h)
  const neck = torso.world([0, -70])
  const head = at(neck, run ? -7 : -3, -19)
  const pitch = run ? -6 * e : dance ? 14 * e : -4 - 5 * e
  const shoulder = (s: number) => torso.world([s * (dance ? 16 : 10), -62 + s * (dance ? -3 : 2)])
  const arm = 37 * h,
    fore = 34 * h,
    thigh = 57 * h,
    shin = 56 * h
  const farArm = run
    ? chain(shoulder(-1), arm, fore, -12 - 30 * e, -82 - 36 * e)
    : dance
      ? chain(shoulder(-1), arm, fore, -45 - 44 * e, -68 - 29 * e)
      : chain(shoulder(-1), arm, fore, 15, 8)
  let nearArm: Chain
  if (d.pose === 'stroll') {
    const root = shoulder(1)
    const target = at(neck, -32 * h, 15 * h)
    const bend = figureIk({ root, target, lengths: [arm, fore], poleHint: at(root, 0, 60) })
    if (!bend.reachable) fail('E_AUTHORING_STUDY', '/pose', 'unreachable grip')
    nearArm = [root, [bend.mid.x, bend.mid.y], target]
  } else
    nearArm = run
      ? chain(shoulder(1), arm, fore, 38 + 29 * e, -19 + 29 * e)
      : chain(shoulder(1), arm, fore, 92 + 60 * e, 135 + 84 * e)
  const left: P = [-6 * w, 0],
    right: P = [6 * w, 0]
  const farLeg = run
    ? chain(right, thigh, shin, 12 + 16 * e, 44 + 39 * e)
    : dance
      ? chain(left, thigh, shin, -24 - 75 * e, -18 - 75 * e)
      : chain(left, thigh, shin, -10 - 13 * e, -4 - 11 * e)
  // 落脚平面取自鞋底轮廓，后跟提起时反求后膝，不拉长小腿。
  let nearLeg: Chain
  if (run) nearLeg = chain(left, thigh, shin, -23 - 21 * e, -4 - 19 * e)
  else if (dance) nearLeg = chain(right, thigh, shin, -5, 1)
  else {
    const target = at(right, (20 + 23 * e) * h, farLeg[2][1] + shoeProfile(d, false).drop - shoeProfile(d, true).drop)
    const bend = figureIk({ root: right, target, lengths: [thigh, shin], poleHint: at(right, -20, 40) })
    if (!bend.reachable) fail('E_AUTHORING_STUDY', '/pose', 'unreachable step')
    nearLeg = [right, [bend.mid.x, bend.mid.y], target]
  }
  const grip = at(nearArm[2], -4, -2)
  const canopy = at(grip, -16 - 6 * d.wind, -98 - (d.hair === 'knot' ? 6 : 0))
  return { hip, head, neck, lean, pitch, nearArm, farArm, nearLeg, farLeg, canopy, grip, arm, fore, thigh, shin }
}
export type Rig = ReturnType<typeof rig>
