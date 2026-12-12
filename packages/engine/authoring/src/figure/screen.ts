import type { Layer, Tone } from './cel.ts'
interface Image {
  width: number
  height: number
  data: Uint8ClampedArray
}
export type ScreenRaster = {
  create: (width: number, height: number) => Image
  halftone: (
    image: Image,
    options: {
      angle: number
      pitch: number
      phase: [number, number]
      mapping: 'radius'
      radius: { min: number; max: number }
      ink: string
      paper: string
    }
  ) => { image: Image }
}
// 双网版与色版沿用同一套遮挡次序，RGB 分别记录细网半径、粗网半径和局部墨量。
const code = ([fine, coarse, ink]: Tone) =>
  '#' +
  [fine / 0.62, coarse / 0.62, ink]
    .map((a) =>
      Math.round(a * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')
export function plate(l: Layer) {
  const stops = l.screen ?? [0, 0, 0]
  return { ...l, colors: Array.isArray(stops[0]) ? (stops as Tone[]).map(code) : [code(stops as Tone)] }
}
export function dots(
  { create, halftone }: ScreenRaster,
  mask: Uint8ClampedArray,
  w: number,
  h: number,
  channel: number,
  angle: number,
  pitch: number,
  phase: [number, number]
) {
  const tone = create(w * 2, h * 2)
  for (let y = 0; y < h * 2; y++) {
    let k = y * w * 8
    for (let x = 0; x < w * 2; x++, k += 4) {
      const v = mask[((y >> 1) * w + (x >> 1)) * 4 + channel]!
      tone.data[k] = tone.data[k + 1] = tone.data[k + 2] = v
      tone.data[k + 3] = 255
    }
  }
  return halftone(tone, {
    angle,
    pitch: pitch * 2,
    phase: [phase[0] * 2, phase[1] * 2],
    mapping: 'radius',
    radius: { min: 0, max: 0.62 },
    ink: '#fff',
    paper: '#000'
  }).image.data
}
export function coverage(data: Uint8ClampedArray, i: number, width: number) {
  return (data[i]! + data[i + 4]! + data[i + width * 8]! + data[i + width * 8 + 4]!) / 1020
}
