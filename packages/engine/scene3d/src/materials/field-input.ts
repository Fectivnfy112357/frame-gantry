import { TOKEN } from '../validate.ts'
import type { Point3 } from '../environment/periodic-noise.ts'

export type TokenResolver = (name: string) => number | string | null
export const gpuNumber = (n: number) => Number.isFinite(n) && Number.isFinite(Math.fround(n))
export const unit = (n: number) => gpuNumber(n) && n >= 0 && n <= 1

export function fieldInput(T: any, resolve: TokenResolver | undefined, code: string) {
  function fail(reason: string): never {
    throw Error(code + ': ' + reason)
  }
  function vector(value: Point3, label: string, positive = false) {
    if (
      !Array.isArray(value) ||
      value.length !== 3 ||
      ![...value].every((n) => gpuNumber(n) && (!positive || Math.fround(n) > 0))
    )
      fail('invalid ' + label)
    return new T.Vector3(...value)
  }
  function threshold(value: readonly [number, number]) {
    if (
      !Array.isArray(value) ||
      value.length !== 2 ||
      !unit(value[0]) ||
      !unit(value[1]) ||
      Math.fround(value[0]) >= Math.fround(value[1])
    )
      fail('invalid density thresholds')
    return new T.Vector2(...value)
  }
  function tint(name: string) {
    const hex = typeof name === 'string' && TOKEN.test(name) && resolve?.(name)
    if (typeof hex !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) fail('expected a declared color token')
    return new T.Color(hex)
  }
  return { fail, vector, threshold, tint }
}
