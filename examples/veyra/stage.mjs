import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { scene, gate } from './src/score.mjs'

// 线性光棚景。长条柔光箱给圆柱曲面留下纵向高光，背面保留黑旗。
export function environment(dir) {
  const w = 512,
    h = 256,
    pixels = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = (2 * Math.PI * (x + 0.5)) / w - Math.PI,
        b = Math.PI * (0.5 - (y + 0.5) / h)
      const box = (angle, s, t, dx, dy) =>
        Math.exp(-(((Math.sin((a - angle) / 2) * 2) / dx) ** 6) - ((b - t) / dy) ** 6) * s
      const l =
        0.009 +
        0.025 * (1 + Math.sin(b)) +
        box(0.34, 5.75, 0.22, 0.27, 1.19) +
        box(0.82, 2.26, 0.18, 0.06, 1.1) +
        box(2.59, 5.9, 0.23, 0.24, 1.17) +
        box(-1.27, 1.53, 0.83, 0.76, 0.38) +
        box(-2.61, 1.8, 0.32, 0.41, 0.97) +
        box(1.33, 0.21, -0.85, 1.35, 0.13) +
        0.48 * Math.exp(-(((b - 1.43) / 0.31) ** 2))
      const e = Math.ceil(Math.log2(l * 1.03)),
        v = (255 * l) / 2 ** e
      pixels.set([0.985 * v, v, 1.025 * v, e + 128], (y * w + x) * 4)
    }
  const hdr = Buffer.concat([Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 256 +X 512\n'), pixels])
  writeFileSync(join(dir, 'softbox.hdr'), hdr)
  return {
    path: 'softbox.hdr',
    kind: 'environment',
    bytes: hdr.length,
    required: true,
    sha256: createHash('sha256').update(hdr).digest('hex')
  }
}
export function finishes() {
  const recipes = {
    knurl: ['#5b5d65', 0.34, 0.83],
    satin: ['#424348', 0.36, 0.74],
    groove: ['#16171b', 0.44, 0.76],
    graphite: ['#51555b', 0.237, 0.96],
    silver: ['#e7e5e0', 0.252, 0.84],
    chamfer: ['#a1a6ae', 0.21, 0.94],
    frame: ['#1c1e23', 0.37, 0.54],
    rubber: ['#07080a', 0.64, 0.33],
    suspension: ['#0a0b0d', 0.59, 0.21],
    core: ['#55575c', 0.34, 0.81],
    copper: ['#e87a39', 0.28, 0.92],
    amber: ['#ff6312', 0.29, 0.61],
    ink: ['#edeee9', 0.46, 0.16]
  }
  const theme = { 'material.coat': '.09', 'material.polish': '.24', 'material.brush': '.39', 'material.angle': '0' }
  for (const [key, [color, r, m]] of Object.entries(recipes)) {
    theme['color.' + key] = color
    theme['material.' + key + 'R'] = String(r)
    theme['material.' + key + 'M'] = String(m)
  }
  return theme
}
export function lamps(times, views) {
  const out = []
  for (const { span } of views) {
    const [f, end] = span,
      i = scene(times[f]).i
    if (i === 6) continue
    const track = (fn) =>
      times.slice(f, end).map((t, k) => ({ frame: f + k, ease: 'linear', value: fn(t, scene(t).x) }))
    const base = {
      span,
      instance: 'stage',
      target: { instance: 'stage', kind: 'point', id: 'shell' },
      frameOfReference: 'view',
      tint: { key: 'light.key.color', as: 'srgb' }
    }
    out.push({
      ...base,
      kind: 'studio',
      gain: track((t) => (i === 0 ? 0.15 + 1.32 * gate(t, 0, 1.8) : i >= 7 ? 1.02 : i === 3 || i === 4 ? 0.77 : 1.29)),
      keyDirection: [-0.89, 0.92, 0.63],
      sourceRange: [7, 15],
      fillRatio: 0.41,
      rimRatio: 1.06,
      keyShadow: false
    })
    out.push({
      ...base,
      kind: 'sweep',
      gain: track((t) => (i === 0 ? 0.028 + 0.76 * gate(t, 0.1, 0.84) : 0.52)),
      distance: 6,
      height: 10.4,
      width: 3.4,
      yawDeg: track((t, x) => (i === 0 ? -114 + 218 * x : i === 7 ? 103 - 175 * x : -94 + 105 * x)),
      pitchDeg: track(() => -23)
    })
  }
  return out
}
