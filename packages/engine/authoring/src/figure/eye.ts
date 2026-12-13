import { rngStream } from '@framegantry/det'
import { Brush, curve, oval, offset, samples, rad, type Point } from './brush.ts'
import type { Head } from './cranium.ts'
import type { Colors, Design } from './design.ts'
type Eye = Head['eyes'][number]
export const focalEye = (head: Head) => head.eyes[head.s > 0 ? 0 : 1]!
export function solveEye(d: Design, eye: Eye, head: Head) {
  if (eye.width < 0.3 || !eye.alpha) return null
  const closed = d.mood === 'rest' || (d.mood === 'wink' && eye === focalEye(head))
  const joy = d.mood === 'joy',
    low = d.mood === 'thoughtful'
  const upper = (t: number) => 1 - 2 * t + (closed ? 3 : low ? -5 : joy ? -6.8 : -8.7) * Math.sin(Math.PI * t) ** 0.74
  const lower = (t: number) => 1 - 2 * t + (low ? 5 : joy ? 4.4 : 6.4) * Math.sin(Math.PI * t) ** 0.8
  const lid = (fn: (t: number) => number) => samples(54, (t) => [26 * t - 13, fn(t)])
  const top = lid(upper)
  const bottom = lid(lower)
  const center: Point = [-1.2 + eye.sign * (d.gaze * 3 + head.s * 2.2), low ? -0.4 : -1.25]
  const iris = closed
    ? null
    : {
        socket: top.concat(bottom.slice().reverse()),
        center,
        disc: oval(0, 0, 8.35, 9.1),
        pupil: oval(0, 0, d.pupil * 3.6, d.pupil * 4.9)
      }
  return { upper, lower, top, bottom, low, iris }
}

function crystal(g: Brush, d: Design, p: Colors, sign: number) {
  const stream = rngStream(d.seed, 'iris/' + sign)
  const n = 48 + Math.round(110 * d.detail)
  g.glow(p.iris, [0, 4], 8, 5, 0.85)
  for (let i = 0; i < n; i++) {
    const angle = i * 2.399963
    const point = (radius: number): Point => [radius * Math.cos(angle), 1.08 * radius * Math.sin(angle)]
    const end = point(6.3 + stream.at(2 * i) * 1.7)
    g.stroke(
      i % 3 === 0 ? p.ink : '#edffff',
      [point(3.1), point(5.2), end],
      [0, 0.06 + 0.21 * stream.at(2 * i + 1), 0],
      0.46
    )
    if (i % 5 === 0) g.fill('#f2ffff', oval(...end, 0.055 + 0.09 * stream.at(i), 0.12), 0.83)
  }
  g.glow('#d7ffff', [sign * 3.6, 5], 3.4, 2.2, 0.8)
  g.glow('#efffff', [-sign * 4, -4.4], 3.2, 3.2, 0.92)
}

export function drawEye(brush: Brush, d: Design, p: Colors, eye: Eye, head: Head) {
  const structure = solveEye(d, eye, head)
  if (!structure) return
  const { top, bottom, low, upper, lower, iris } = structure
  const { alpha, center, width, sign, slope } = eye
  const start = brush.layers.length
  const q = brush.local(center, Math.atan(slope * 0.63) / rad, (sign * width) / 26, 1 - 0.17 * Math.abs(head.h))
  q.line(p.shadow, curve([-12, low ? -20 : -17], [-4, low ? -14 : -24, 5, -24, 12, -18]), [0.05, 1.3, 0.65, 0.05])
  q.line(
    '#be7568',
    top.slice(7, 49).map((pt) => offset(pt, 0, -3)),
    [0.05, 0.42, 0.02],
    0.75
  )
  const ink = '#2a172e'
  if (iris) {
    const { socket, disc, pupil } = iris
    q.fill(['#a285a0', '#fffcfa', '#fffaec'], socket)
    const g = q.clip(socket).local(iris.center)
    if (d.iris === 'crystal') g.fill([ink, p.dark, p.shadow], oval(0, 0, 8.88, 9.63))
    else {
      g.fill([ink, p.shadow, p.iris, '#fff7ba'], disc)
      g.line(ink, disc, 1.05)
    }
    g.fill([ink, p.shadow, p.iris, '#fff8d1'], oval(0, 0, 7.65, 8.35))
    const detail = 24 + Math.round(d.detail * 80)
    if (d.iris === 'crystal') crystal(g.clip(disc), d, p, sign)
    else
      for (let i = 0; i < detail; i++) {
        const a = i * 2.39996,
          r = 5.6 + 2 * Math.sin(2.89 * i) ** 2
        g.line(
          i % 3 ? '#fff3c2' : ink,
          [
            [3 * Math.cos(a), 3.4 * Math.sin(a)],
            [r * Math.cos(a), r * 1.08 * Math.sin(a)]
          ],
          [0.02, 0.23, 0.01],
          0.34
        )
      }
    if (d.iris === 'crystal') {
      const rim = g.clip(disc)
      rim.fill([p.dark, p.iris, '#ffffff'], oval(0, 0, d.pupil * 3.82, d.pupil * 5.08), 0.87)
      rim.fill([p.ink, p.dark, '#152139'], pupil)
      rim.glow(p.iris, [0, 3.9], 2.6, 1.55, 0.36)
    } else g.fill([ink, '#461b3d', ink], pupil)
    g.line('#fff4b5', curve([-4, 4], [-3, 6.4, 2, 7, 4, 4.8]), [0.05, 0.78, 0.02], 0.66)
    q.clip(socket).fill(
      ink,
      top.concat(
        top
          .slice()
          .reverse()
          .map(([x, y]) => [x, y + 2.4] as Point)
      ),
      0.26
    )
    for (const [x, y, r] of [
      [-4, -4.4, 1.7],
      [-2, -2.4, 0.55],
      [4.6, 2.85, 0.79],
      [3.15, 4, 0.33]
    ] as const)
      g.fill('#fffef7', oval(x * sign, y, r, r))
    q.line(ink, bottom.slice(6), [0.05, 0.32, 0.48, 0.13])
    for (let i = 0; i < 4; i++) {
      const t = 0.56 + 0.1 * i,
        x = 26 * t - 13,
        y = lower(t)
      q.line(ink, curve([x, y], [x + 0.9, y + 0.2, x + 1.3, y + 1.45]), [0.4, 0.02])
    }
  }
  q.line(ink, top, [0.07, 1.32, 1.8, 2.9, 1.55])
  for (const t of [0.53, 0.74, 0.84, 0.92, 1]) {
    const x = 26 * t - 13,
      y = upper(t),
      reach = t ** 4 * 5
    q.fill(
      ink,
      curve(
        [x - 2, y - 0.65],
        [x + 0.8, y - 0.5, x + 1 + reach, y - 2.3 - reach * 0.24],
        [x + 1.7, y + 0.62, x - 0.25, y + 0.8]
      )
    )
  }
  for (const layer of brush.layers.slice(start)) layer.opacity *= alpha
}
