import { rngStream } from '@framegantry/det'
import { RefuseError } from '@framegantry/schema/internal/errors'
import { TOKEN } from '../validate.ts'

type Pattern = (u: number, v: number) => number

export type SurfacePreset = Readonly<{
  roughness: number
  metalness: number
  repeat: number
  relief: number
  pattern: Pattern
  textureRevision: string
  clearcoat?: number
  transparent?: Readonly<{ opacity: number }>
}>

// These are authored defaults, not properties of geometry or of the scene builder.
const presets = {
  wood: {
    roughness: 0.68,
    metalness: 0,
    repeat: 1,
    relief: 0.035,
    textureRevision: 'grain/1',
    pattern: (u, v) => Math.sin(u * 14 + Math.sin(v * 2) + 0.7 * Math.sin(3 * u + v))
  },
  metal: {
    roughness: 0.24,
    metalness: 0.9,
    repeat: 1,
    relief: 0.01,
    textureRevision: 'striations/1',
    pattern: (_u, v) => Math.sin(v * 49)
  },
  glass: {
    roughness: 0.08,
    metalness: 0,
    repeat: 1,
    relief: 0.002,
    textureRevision: 'diffuse/1',
    pattern: () => 0,
    clearcoat: 1,
    transparent: { opacity: 0.33 }
  },
  cloth: {
    roughness: 0.94,
    metalness: 0,
    repeat: 1,
    relief: 0.045,
    textureRevision: 'weave/1',
    pattern: (u, v) => Math.sin(u * 32) * Math.sin(v * 32)
  },
  stone: {
    roughness: 0.86,
    metalness: 0,
    repeat: 0.75,
    relief: 0.07,
    textureRevision: 'ridged/1',
    pattern: (u, v) => Math.sin(3 * v + Math.cos(4 * u)) * Math.sin(7 * u + Math.sin(5 * v))
  }
} satisfies Record<string, SurfacePreset>

export type BuiltinSurfaceKind = keyof typeof presets

export type SurfaceInput = Readonly<{
  kind: string
  color: string
  id?: string
  scale?: number
  seed?: number
  wear?: number
  coat?: number
  normalStrength?: number
  roughness?: number
  metalness?: number
  coatRoughness?: number
  emissive?: Readonly<{ color: string; strength: number }>
}>

type TokenReader = (key: string) => string | number | null
export function resolveSurface(
  input: SurfaceInput,
  token: TokenReader,
  table: Readonly<Record<string, SurfacePreset>> = presets
) {
  const { kind, id = kind, scale, seed = 1, wear = 0, coat, normalStrength, roughness, metalness } = input
  function reject(code: string, field: string, why: string, alternatives: string[]): never {
    throw new RefuseError(code, { what: 'material ' + id + '/' + field, why, alternatives })
  }
  if (!Object.hasOwn(table, kind))
    reject('E_DOMAIN_MATERIAL_KIND', 'kind', 'unknown preset ' + kind, Object.keys(table).sort())
  const preset = table[kind]!
  function within(value: number | undefined, field: string, max = 1) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > max))
      reject('E_DOMAIN_MATERIAL_RANGE', field, 'expected a value in [0,' + max + ']', ['use an in-range value'])
  }
  if (!preset.textureRevision?.trim() || typeof preset.pattern !== 'function')
    reject('E_DOMAIN_MATERIAL_KIND', 'kind', 'preset has no versioned texture source', [
      'register a procedural texture source'
    ])
  within(preset.roughness, 'preset/roughness')
  within(preset.metalness, 'preset/metalness')
  within(preset.relief, 'preset/relief')
  within(preset.clearcoat, 'preset/coat')
  within(preset.transparent?.opacity, 'preset/opacity')
  within(wear, 'wear')
  within(coat, 'coat')
  within(normalStrength, 'normalStrength')
  within(roughness, 'roughness')
  within(metalness, 'metalness')
  within(input.coatRoughness, 'coatRoughness')
  const repeat = scale ?? preset.repeat
  if (!Number.isFinite(repeat) || repeat <= 0)
    reject('E_DOMAIN_MATERIAL_RANGE', 'scale', 'texture repeat must be finite and positive', ['use a positive scale'])
  if (!id || typeof id !== 'string' || !Number.isSafeInteger(seed))
    reject('E_DOMAIN_MATERIAL_IDENTITY', 'seed/id', 'expected a stable name and integer seed', [
      'set a named material and integer seed'
    ])
  function color(key: string, field: string) {
    if (typeof key !== 'string' || !TOKEN.test(key))
      return reject('E_DOMAIN_MATERIAL_TOKEN', field, 'expected a semantic color token, got ' + key, [
        'use a theme token'
      ])
    const value = token(key)
    if (typeof value !== 'string' || !value)
      return reject('E_MODEL_TOKEN_MISSING', field, 'theme does not resolve color token ' + key, [
        'define the color token'
      ])
    return value
  }
  const base = color(input.color, 'color')
  const clearcoat = coat ?? preset.clearcoat
  let emissive: { color: string; strength: number } | undefined
  if (input.emissive) {
    const { strength } = input.emissive
    if (!Number.isFinite(strength) || strength < 0)
      reject('E_DOMAIN_MATERIAL_RANGE', 'emissive/strength', 'expected nonnegative strength', [
        'declare a finite strength'
      ])
    emissive = { color: color(input.emissive.color, 'emissive/color'), strength }
  }
  // Appearance tokens and scalar response terms are excluded from the texture identity.
  const size = 128
  const inputKey = JSON.stringify([id, kind, preset.textureRevision, seed, wear])
  const seedStream = rngStream(seed, 'surface:' + JSON.stringify([id, kind]))
  const pattern = preset.pattern
  const texture = {
    key: inputKey,
    size,
    repeat,
    bytes: () => {
      const bytes = new Uint8Array(size * size * 4)
      for (let p = 0; p < size * size; p++) {
        const u = ((p % size) * Math.PI * 2) / size
        const v = (Math.floor(p / size) * Math.PI * 2) / size
        const scratch = seedStream.at(p * 2) < wear * 0.12
        const grain = pattern(u, v)
        if (!Number.isFinite(grain) || Math.abs(grain) > 1)
          return reject('E_DOMAIN_MATERIAL_RANGE', 'texture', 'pattern must produce a finite value in [-1,1]', [
            'correct the material pattern'
          ])
        const h = 0.5 + 0.25 * grain + 0.4 * (seedStream.at(p * 2 + 1) - 0.5)
        bytes[p * 4] = Math.round(255 * (scratch ? 0.1 : h))
        bytes[p * 4 + 1] = Math.round(255 * (scratch ? 1 : 0.76 + 0.24 * h))
        bytes[p * 4 + 2] = Math.round(255 * (scratch ? 0.15 : 1))
        bytes[p * 4 + 3] = 255
      }
      return bytes
    }
  }
  return {
    params: {
      base,
      roughness: roughness ?? preset.roughness,
      metalness: metalness ?? preset.metalness,
      normalScale: normalStrength ?? preset.relief,
      ...(clearcoat === undefined ? {} : { clearcoat }),
      ...(input.coatRoughness === undefined ? {} : { coatRoughness: input.coatRoughness }),
      ...(preset.transparent ? { transparent: preset.transparent } : {}),
      ...(emissive ? { emissive } : {})
    },
    texture
  }
}

export function createSurface(T: any, token: TokenReader) {
  return function surface(input: SurfaceInput) {
    const { params, texture } = resolveSurface(input, token)
    const map = new T.DataTexture(texture.bytes(), texture.size, texture.size)
    let material: any
    try {
      map.wrapS = map.wrapT = T.RepeatWrapping
      map.repeat.set(texture.repeat, texture.repeat)
      map.magFilter = T.LinearFilter
      map.minFilter = T.LinearMipmapLinearFilter
      map.generateMipmaps = true
      map.needsUpdate = true
      material = new T.MeshPhysicalMaterial({
        color: params.base,
        roughness: params.roughness,
        metalness: params.metalness,
        bumpScale: params.normalScale,
        bumpMap: map,
        roughnessMap: map,
        metalnessMap: map,
        ...(params.clearcoat === undefined ? {} : { clearcoat: params.clearcoat }),
        ...(params.coatRoughness === undefined ? {} : { clearcoatRoughness: params.coatRoughness }),
        ...(params.emissive ? { emissive: params.emissive.color, emissiveIntensity: params.emissive.strength } : {}),
        ...(params.transparent ? { transparent: true, opacity: params.transparent.opacity, depthWrite: false } : {})
      })
    } catch (error) {
      map.dispose()
      throw error
    }
    function dispose() {
      material.removeEventListener('dispose', dispose)
      map.dispose()
    }
    material.addEventListener('dispose', dispose)
    return material
  }
}
