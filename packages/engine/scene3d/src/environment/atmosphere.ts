import type { Vec3 } from '@framegantry/schema'

type Fog = { kind: 'linear' | 'exp'; near?: number; far?: number; density?: number }

/**
 * A single atmospheric sun is adopted before sky, lighting and water are
 * built. An explicit primary light direction is an authored override, never a
 * reverse inference from a rendered lamp transform.
 */
export function createAtmosphere(input: { sun: { elevation: number; azimuth: number }; direction?: Vec3; fog?: Fog }) {
  const el = (input.sun.elevation * Math.PI) / 180
  const az = (input.sun.azimuth * Math.PI) / 180
  const [x, y, z] = input.direction ?? [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)]
  const length = Math.hypot(x, y, z)
  if (!Number.isFinite(length) || length <= 0) throw new Error('E_ATMOSPHERE_SUN: expected a finite nonzero direction')
  const sunDirection = Object.freeze([x / length, y / length, z / length] as const)
  const fog = input.fog && { ...input.fog }
  if (
    (fog?.kind === 'linear' &&
      (!Number.isFinite(fog.near) || !Number.isFinite(fog.far) || fog.near! < 0 || fog.far! <= fog.near!)) ||
    (fog?.kind === 'exp' && (!Number.isFinite(fog.density) || fog.density! < 0))
  )
    throw new Error('E_ATMOSPHERE_FOG: invalid extinction parameters')
  return {
    sunDirection,
    // Matches Three's Fog/FogExp2 transfer; color belongs to rendering intents.
    transmittanceAt(distance: number) {
      if (!Number.isFinite(distance) || distance < 0)
        throw new Error('E_ATMOSPHERE_DISTANCE: expected finite nonnegative distance')
      if (!fog) return 1
      if (fog.kind === 'exp') return Math.exp(-((fog.density! * distance) ** 2))
      const t = Math.max(0, Math.min(1, (distance - fog.near!) / (fog.far! - fog.near!)))
      return 1 - t * t * (3 - 2 * t)
    }
  }
}

export const SKY_VERT = [
  'varying vec3 vDir;',
  'void main(){',
  '  vDir = normalize(position);',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '}'
].join('\n')

export const SKY_FRAG = [
  'uniform vec3 uZenith;',
  'uniform vec3 uHorizon;',
  'uniform vec3 uSunColor;',
  'uniform vec3 uSunDir;',
  'uniform float uDisc;',
  'varying vec3 vDir;',
  'void main(){',
  '  vec3 d = normalize(vDir);',
  '  float t = pow(clamp(d.y, 0.0, 1.0), 0.65);',
  '  vec3 col = mix(uHorizon, uZenith, t);',
  '  float sun = smoothstep(1.0 - uDisc, 1.0 - uDisc * 0.35, dot(d, uSunDir));',
  '  col += uSunColor * sun * 1.4;',
  '  gl_FragColor = vec4(col, 1.0);',
  '}'
].join('\n')
