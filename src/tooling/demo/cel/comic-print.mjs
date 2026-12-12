import { brush, band, path } from '../../../../packages/engine/authoring/src/figure/cel.ts'
import { tiles } from '../../../../packages/engine/authoring/src/figure/portrait.ts'
import { compositeMaterials, halftone, grain, createImage } from '../../../../packages/engine/raster/src/browser.ts'

// 与色稿共享同一组轮廓和叠放次序，版面记录两种网点的半径比例与总墨量。
export function separation() {
  const layers = []
  const pen = (origin = [0, 0], angle = 0, sx = 1, sy = sx) => {
    const q = brush(layers, origin, angle, sx, sy)
    const fill = (colors, points, screen, alpha = 1) => {
      q.fill(colors, points, alpha)
      layers.at(-1).screen = screen
    }
    const stroke = (color, w, points, screen, alpha) =>
      fill(color, band(points, typeof w === 'number' ? [w / 2] : w.map((v) => v / 2)), screen, alpha)
    const ring = (color, w, points, screen, alpha) => fill(color, band(points, [w / 2], [w / 2], true), screen, alpha)
    const rect = (color, x, y, w, h, screen) =>
      fill(color, path([x, y], [x + w, y], [x + w, y + h], [x, y + h]), screen)
    return { fill, stroke, ring, rect, world: q.world }
  }
  return { layers, pen }
}
const code = ([fine, coarse, ink]) =>
  '#' +
  [fine / 0.62, coarse / 0.62, ink]
    .map((a) =>
      Math.round(a * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')
function plate(l) {
  const stops = l.screen ?? [0, 0, 0]
  return { ...l, colors: Array.isArray(stops[0]) ? stops.map(code) : [code(stops)] }
}
function dots(mask, w, h, channel, angle, pitch, phase) {
  const tone = createImage(w * 2, h * 2)
  for (let y = 0; y < h * 2; y++) {
    let k = y * w * 8
    for (let x = 0; x < w * 2; x++, k += 4) {
      const v = mask[((y >> 1) * w + (x >> 1)) * 4 + channel]
      tone.data[k] = tone.data[k + 1] = tone.data[k + 2] = v
      tone.data[k + 3] = 255
    }
  }
  return halftone(tone, {
    angle,
    pitch: pitch * 2,
    phase: phase.map((v) => v * 2),
    mapping: 'radius',
    radius: { min: 0, max: 0.62 },
    ink: '#fff',
    paper: '#000'
  }).image.data
}
function coverage(data, i, width) {
  return (data[i] + data[i + 4] + data[i + width * 8] + data[i + width * 8 + 4]) / 1020
}
// 以纸张为原点，避免眼球移动时网点跟随滑动。
export function print(layers, width, height, scale, screen, step = 96) {
  const scene = { width, height, subsamples: 2, background: '#000', layers }
  const data = tiles(scene, compositeMaterials, step)
  if (screen) {
    const map = tiles({ ...scene, subsamples: 1, layers: layers.map(plate) }, compositeMaterials, step)
    const diagonal = dots(map, width, height, 0, 45, 7.38 * scale, [0, 0])
    const straight = dots(map, width, height, 1, 0, 13.31 * scale, [5 * scale, 3 * scale])
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const k = (y * width + x) * 4,
          i = (2 * y * width + x) * 8
        if (!map[k + 2]) continue
        const a = coverage(diagonal, i, width),
          b = coverage(straight, i, width)
        const t = ((a + b - a * b) * map[k + 2]) / 255
        if (data[k] === data[k + 1] && data[k] < 28) {
          data[k] = data[k + 1] = data[k + 2] = data[k] * (1 - t)
          continue
        }
        const light = data[k] > 125
        data[k] += t * ((light ? 52 : 9) - data[k])
        data[k + 1] += t * (3 - data[k + 1])
        data[k + 2] += t * ((light ? 43 : 15) - data[k + 2])
      }
  }
  // 少量油墨扩散，保持最细的线条和网点可分辨。
  const src = data.slice()
  // 印刷边缘的微小错位随纸面固定。只让浓墨扩散，保留细字和准星。
  if (screen) {
    let seed = 17
    for (let y = 1; y < height - 1; y++)
      for (let x = 1; x < width - 1; x++) {
        const k = (y * width + x) * 4
        seed = (Math.imul(1664525, seed) + 1013904223) | 0
        const j = k + 4 * (((seed >> 27) % 2) + width * ((seed >> 19) % 2))
        if (data[j] < 26 && data[j + 1] < 14 && data[k] > 65) {
          const t = ((seed >>> 0) / 4294967296) * 0.94
          for (let c = 0; c < 3; c++) src[k + c] += t * (data[j + c] - data[k + c])
        }
      }
  }
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4
      for (let k = i; k < i + 3; k++) {
        const v =
          4 * src[k] +
          2 * (src[k + 4] + src[k - 4] + src[k + width * 4] + src[k - width * 4]) +
          src[k + width * 4 + 4] +
          src[k + width * 4 - 4] +
          src[k - width * 4 + 4] +
          src[k - width * 4 - 4]
        data[k] = v / 16
      }
    }
  return grain({ data, width, height }, { amount: 0.023, seed: 17 })
}
