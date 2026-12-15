export const materialKinds = new Set(['primary', 'secondary', 'positive', 'warning', 'neutral'])

function coatWaves(raw: unknown, path: string, reject: (field: string, reason: string) => never) {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 6) return reject(path, 'expected 1–6 local waves')
  return raw.map((term, i) => {
    const field = path + '/' + i
    if (
      !term ||
      typeof term !== 'object' ||
      Array.isArray(term) ||
      Object.keys(term).some((k) => !['along', 'across', 'bow', 'phase', 'weight'].includes(k))
    )
      return reject(field, 'invalid wave')
    function value(key: string, limit: number, fallback = 0): number {
      const n = term[key] === undefined ? fallback : term[key]
      if (!Number.isFinite(n) || Math.abs(n) > limit) return reject(field + '/' + key, 'wave parameter out of range')
      return n
    }
    const along = value('along', 128),
      across = value('across', 128),
      weight = value('weight', 1, 1)
    if (weight <= 0 || (!along && !across)) return reject(field, 'expected a positive weight and nonzero frequency')
    return { along, across, bow: value('bow', 16), phase: value('phase', 360), weight }
  })
}

export function partCoats(raw: unknown, reject: (field: string, reason: string) => never) {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 6) return reject('coats', 'expected 1–6 material coats')
  return raw.map((item, index) => {
    const path = 'coats/' + index
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).some((k) => !['material', 'blend', 'opacity', 'along', 'across', 'waves'].includes(k))
    )
      return reject(path, 'expected a local material coat')
    const { material, blend = 'mix', opacity = 1 } = item
    if (!materialKinds.has(material)) return reject(path + '/material', 'unknown theme material')
    if (!['mix', 'multiply', 'screen'].includes(blend))
      return reject(path + '/blend', 'expected mix, multiply or screen')
    if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)
      return reject(path + '/opacity', 'expected opacity in [0,1]')
    function curve(key: string): number[] | undefined {
      const samples = item[key]
      if (samples === undefined) return undefined
      if (
        !Array.isArray(samples) ||
        samples.length < 2 ||
        samples.length > 8 ||
        samples.some((n) => !Number.isFinite(n) || n < 0 || n > 1)
      )
        return reject(path + '/' + key, 'expected 2–8 weights in [0,1]')
      return samples.slice()
    }
    return {
      material: material as string,
      blend: blend as 'mix' | 'multiply' | 'screen',
      opacity: opacity as number,
      waves: coatWaves(item.waves, path + '/waves', reject),
      along: curve('along'),
      across: curve('across')
    }
  })
}
