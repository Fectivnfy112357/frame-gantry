/**
 * 颜色解析（栅格包自持，不 import authoring）。
 *
 * 只认 #rgb / #rrggbb / #rrggbbaa 三种：主题 token 与调色板用的就是这三种，
 * 其余写法（rgb()/hsl()/命名色）在编译期就该被 主题 拦下，不在这一层做兼容。
 */
import { RasterError } from './image.ts'

export interface Rgb {
  r: number
  g: number
  b: number
  a: number
}

export function parseHex(input: string): Rgb {
  if (typeof input !== 'string') {
    throw new RasterError('E_RASTER_COLOR', 'color must be a string, got ' + typeof input)
  }
  const s = input.trim().replace(/^#/, '')
  const expand = s.length === 3 ? s.replace(/(.)/g, '$1$1') : s
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(expand)) {
    throw new RasterError('E_RASTER_COLOR', 'expected #rgb/#rrggbb/#rrggbbaa, got "' + input + '"')
  }
  const n = (i: number) => Number.parseInt(expand.slice(i, i + 2), 16)
  return { r: n(0), g: n(2), b: n(4), a: expand.length === 8 ? n(6) : 255 }
}
