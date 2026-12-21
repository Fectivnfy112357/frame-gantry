import type { Vec3 } from '@framegantry/schema'
import { createWindField } from './wind.ts'
import { createFlowEmitter } from './flow.ts'
import { unitDirection } from '../geometry/unit-direction.ts'

interface WeatherMatrix {
  clone(): WeatherMatrix
  equals(value: WeatherMatrix): boolean
}

interface MountedAnchor {
  readonly isObject3D?: boolean
  readonly parent: MountedAnchor | null
  readonly matrixWorld: WeatherMatrix
  updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void
}

export type WeatherWind = Parameters<typeof createWindField>[0]
export type WeatherNozzle = { anchor: MountedAnchor; direction: Readonly<Vec3> }

export function bindMountedWeather(THREE: any, readScene?: () => unknown, instancePath?: string) {
  function scope() {
    const scene = readScene?.()
    if (!scene || !instancePath) throw new Error('E_WEATHER_SCOPE: no adopted mount')
    return scene
  }

  function requireAnchor(anchor: MountedAnchor, scene: unknown) {
    let root = anchor
    while (root?.parent) root = root.parent
    if (!anchor?.isObject3D || root !== scene || scene !== readScene?.())
      throw new Error('E_WEATHER_SCOPE: anchor is outside the bound scene')
    anchor.updateWorldMatrix(true, false)
  }

  function asPoint(v: { x: number; y: number; z: number }): Vec3 {
    const point: Vec3 = [v.x, v.y, v.z]
    if (!point.every(Number.isFinite)) throw new Error('E_WEATHER_ANCHOR: nonfinite world transform')
    return point
  }

  function bindNozzle(input: WeatherNozzle) {
    const scene = scope()
    const anchor = input.anchor
    requireAnchor(anchor, scene)
    const local = input.direction
    const localUnit = local.length === 3 ? unitDirection(new THREE.Vector3(...local)) : null
    if (!localUnit) throw new Error('E_WEATHER_ANCHOR: invalid nozzle-local direction')
    const matrix = anchor.matrixWorld.clone()
    // Direction uses the adopted linear transform, not the translation or a second world pose.
    const transformed = localUnit.applyMatrix3(new THREE.Matrix3().setFromMatrix4(matrix))
    const worldUnit = unitDirection(transformed)
    if (!worldUnit) throw new Error('E_WEATHER_ANCHOR: nozzle world direction collapsed')
    const direction = asPoint(worldUnit)
    return {
      origin: asPoint(new THREE.Vector3().setFromMatrixPosition(matrix)),
      direction,
      verify() {
        requireAnchor(anchor, scene)
        if (!anchor.matrixWorld.equals(matrix))
          throw new Error('E_WEATHER_ANCHOR: nozzle changed after stationary adoption')
      }
    }
  }

  return {
    bindNozzle,
    flow(input: Omit<Parameters<typeof createFlowEmitter>[0], 'mouth' | 'direction'>, nozzle: WeatherNozzle) {
      const source = bindNozzle(nozzle)
      const emitter = createFlowEmitter({ ...input, mouth: source.origin, direction: source.direction })
      return {
        sampleAt(seconds: number) {
          source.verify()
          return emitter.sampleAt(seconds)
        }
      }
    },
    canopy(input: { root: MountedAnchor; crown: MountedAnchor; wind: WeatherWind }) {
      const scene = scope()
      const { root, crown } = input
      const wind = createWindField(input.wind)
      function verify() {
        requireAnchor(root, scene)
        requireAnchor(crown, scene)
        let parent = crown.parent
        while (parent && parent !== root) parent = parent.parent
        if (!parent) throw new Error('E_WEATHER_ANCHOR: crown is not a descendant of the bound root')
      }
      verify()
      return {
        sampleAt(seconds: number) {
          verify()
          const rootPoint = asPoint(new THREE.Vector3().setFromMatrixPosition(root.matrixWorld))
          const crownPoint = asPoint(new THREE.Vector3().setFromMatrixPosition(crown.matrixWorld))
          return { root: rootPoint, crown: crownPoint, bend: wind.bendAt(crownPoint, seconds) }
        }
      }
    }
  }
}
