import { snapshotDrawnBounds } from '@framegantry/scene3d/internal/drawn-bounds'
import {
  prepareStudioIntent,
  preservesStudioDirection,
  privateShadowLayer,
  requireStudioSourceDistance,
  solveStudioLights,
  studioRelativePosePrecision,
  type StudioIntent,
  type StudioRole
} from '@framegantry/scene3d/internal/studio'
import type { Vec3 } from '@framegantry/schema'
import type { ThreeInstanceConfig } from './three.ts'

export type StudioLightingSpec = StudioIntent & Readonly<{ subject: object }>

type Node = { parent: Node | null; visible: boolean }
type Scene = Node & {
  matrixWorld: Matrix & { determinant(): number }
  updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void
  add(...nodes: Node[]): void
  remove(...nodes: Node[]): void
}
type Matrix = { elements: readonly number[] }
type Layers = { mask: number }
type Position = Parameters<typeof snapshotDrawnBounds>[2][number]['geometry']['attributes']['position'] & {
  itemSize: number
} & ({ version: number } | { data: { version: number } })
type Index = NonNullable<Parameters<typeof snapshotDrawnBounds>[2][number]['geometry']['index']> & {
  version: number
}
type Geometry = {
  index: Index | null
  getAttribute(name: 'position'): Position | undefined
  drawRange: { start: number; count: number }
}
type Material = {
  isMeshStandardMaterial?: boolean
  isMeshPhongMaterial?: boolean
  isMeshLambertMaterial?: boolean
  isMeshToonMaterial?: boolean
  visible: boolean
  colorWrite: boolean
  opacity: number
  displacementMap?: object
  onBeforeCompile?: object
}
type Mesh = Node & {
  material: Material | Material[] | null
  geometry: Geometry
  isSkinnedMesh?: boolean
  isInstancedMesh?: boolean
  isBatchedMesh?: boolean
  morphTargetInfluences?: readonly number[]
  onBeforeRender?: object
  matrixWorld: Matrix
  updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void
  layers: Layers
}
type Camera = { matrixWorld: Matrix; layers: Layers }
type Vector = { fromArray(input: Vec3): void; toArray(): Vec3 }
type Bounds = { min: Vector; max: Vector; copy(box: Bounds): Bounds; applyMatrix4(matrix: Matrix): Bounds }
type Light = Node & {
  target: Node & { position: Vector }
  name: string
  layers: Layers
  castShadow: boolean
  shadow: { mapSize: { set(x: number, y: number): void }; radius: number }
  intensity: number
  color: { set(value: string): void }
  position: Vector
}

/** Bind component intent to an adopted subject and install only the solver's lights.
 * The renderer still owns allocation, shadow fitting, and cleanup. */
export function bindStudioLighting(
  THREE: typeof import('three'),
  inputScene: unknown,
  config: Pick<ThreeInstanceConfig, 'instancePath' | 'light' | 'shadows'>,
  own: (light: Light) => void,
  certifiesTerrainDiffuse: (subject: unknown) => boolean = () => false
) {
  if (!(inputScene instanceof THREE.Scene))
    throw Object.assign(new Error('E_DOMAIN_STUDIO_SUBJECT: studio lighting requires a native scene'), {
      code: 'E_DOMAIN_STUDIO_SUBJECT'
    })
  const scene = inputScene as Scene
  let binding: { subject: Mesh; intent: StudioIntent } | undefined
  const lights = new Map<StudioRole, Light>()
  let record:
    | {
        geometry: Geometry
        position: object
        positionRevision: number
        index: object | null
        indexRevision: number | undefined
        start: number
        count: number
        localBounds: Bounds
      }
    | undefined
  const identity = new THREE.Matrix4()
  const inverse = new THREE.Matrix4()
  const world: Bounds = new THREE.Box3()

  function refuse(code: string, detail: string): never {
    throw Object.assign(new Error(code + ': ' + config.instancePath + ': ' + detail), { code })
  }

  function prepare(spec: StudioLightingSpec) {
    if (binding) refuse('E_DOMAIN_STUDIO_INTENT', 'only one studio rig can own this mount')
    if (!spec || typeof spec !== 'object' || Array.isArray(spec))
      refuse('E_DOMAIN_STUDIO_INTENT', 'expected a studio lighting declaration')
    const { subject, ...intent } = spec
    if (!(subject instanceof THREE.Mesh)) refuse('E_DOMAIN_STUDIO_SUBJECT', 'subject must be a native mesh')
    binding = { subject: subject as Mesh, intent: prepareStudioIntent(intent) }
  }

  function adoptedBounds(mesh: Mesh, visibleLayers: number) {
    const { material: lit, geometry } = mesh
    const seen = new Set<Node>()
    let ancestor: Node | null = mesh
    while (ancestor && ancestor !== scene && ancestor.visible && !seen.has(ancestor)) {
      seen.add(ancestor)
      ancestor = ancestor.parent
    }
    if (ancestor !== scene || !scene.visible || (visibleLayers & mesh.layers.mask) === 0)
      refuse('E_DOMAIN_STUDIO_SUBJECT', 'subject is not a visible draw owned by the adopted scene')
    if (
      !(geometry instanceof THREE.BufferGeometry) ||
      !lit ||
      Array.isArray(lit) ||
      !(lit.isMeshStandardMaterial || lit.isMeshPhongMaterial || lit.isMeshLambertMaterial || lit.isMeshToonMaterial) ||
      !lit.visible ||
      !lit.colorWrite ||
      lit.opacity === 0 ||
      lit.displacementMap ||
      (lit.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile && !certifiesTerrainDiffuse(mesh)) ||
      mesh.isSkinnedMesh ||
      mesh.isInstancedMesh ||
      mesh.isBatchedMesh ||
      mesh.morphTargetInfluences?.length ||
      mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender
    )
      refuse('E_DOMAIN_STUDIO_SUBJECT', 'subject needs a native rigid drawable and CPU bounds')
    const index = geometry.index
    const position = geometry.getAttribute('position')
    if (!position || position.itemSize !== 3) refuse('E_DOMAIN_STUDIO_SUBJECT', 'subject has no drawn vertices')
    const version = 'data' in position ? position.data.version : position.version
    const { start, count } = geometry.drawRange
    if (
      !record ||
      record.geometry !== geometry ||
      record.position !== position ||
      record.positionRevision !== version ||
      record.index !== index ||
      record.indexRevision !== index?.version ||
      record.start !== start ||
      record.count !== count
    ) {
      const bounds = snapshotDrawnBounds('studio-subject', 0, [
        { geometry: { index, attributes: { position }, drawRange: { start, count } }, matrixWorld: identity }
      ])
      if (!bounds) refuse('E_DOMAIN_STUDIO_SUBJECT', 'subject draw range is empty or cannot be read')
      record = {
        geometry,
        position,
        positionRevision: version,
        index,
        indexRevision: index?.version,
        start,
        count,
        localBounds: new THREE.Box3(new THREE.Vector3(...bounds.min), new THREE.Vector3(...bounds.max))
      }
    }
    mesh.updateWorldMatrix(true, false)
    const m = mesh.matrixWorld.elements
    if (!m.every(Number.isFinite) || m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1)
      refuse('E_DOMAIN_STUDIO_SUBJECT', 'subject has an invalid adopted world transform')
    // A transformed local draw range conservatively covers the same vertices.
    // Geometry enrolment is reused on moving frames, not rescanned on every sample.
    world.copy(record.localBounds).applyMatrix4(mesh.matrixWorld)
    return { min: world.min.toArray(), max: world.max.toArray() }
  }

  function update(camera: Camera) {
    if (!binding) return
    const { subject, intent } = binding
    // Mirrors inherit the committed main camera mask. Adopt the same public
    // visibility without modifying the shadow camera or its private layers.
    const visibleLayers = camera.layers.mask & ~privateShadowLayer
    const [right, up, back] = [0, 1, 2].map((axis) => new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, axis))
    // Light and target are scene children. The plan is in world space, not
    // in that parent's coordinate system, including when the scene is moved.
    scene.updateWorldMatrix(true, false)
    const sceneWorld = scene.matrixWorld
    const determinant = sceneWorld.determinant()
    const m = sceneWorld.elements
    if (
      !m.every(Number.isFinite) ||
      m[3] !== 0 ||
      m[7] !== 0 ||
      m[11] !== 0 ||
      m[15] !== 1 ||
      !Number.isFinite(determinant) ||
      determinant === 0
    )
      refuse('E_DOMAIN_STUDIO_TRANSFORM', 'studio scene needs a finite invertible world transform')
    inverse.copy(sceneWorld).invert()
    const plan = solveStudioLights(
      THREE,
      intent,
      adoptedBounds(subject, visibleLayers),
      { right: right!.toArray(), up: up!.toArray(), back: back!.toArray() },
      config.light.key.intensity,
      { key: config.light.key.color, fill: config.light.fill.color, rim: config.light.key.color },
      config.shadows.enabled
    )
    const local = plan.map((next) => {
      const position = new THREE.Vector3(...next.position).applyMatrix4(inverse)
      const target = new THREE.Vector3(...next.target).applyMatrix4(inverse)
      const actualPosition = position.clone().applyMatrix4(sceneWorld)
      const actualTarget = target.clone().applyMatrix4(sceneWorld)
      const delta = actualPosition.sub(actualTarget)
      const length = Math.hypot(delta.x, delta.y, delta.z)
      requireStudioSourceDistance(next.role, intent.sourceRange, length)
      // Check the direction against the authored world direction, not a
      // previously rounded direction. Relative pose precision depends on
      // the light spacing, not the absolute coordinates of the scene root.
      const localPrecision = studioRelativePosePrecision * length
      if (
        !preservesStudioDirection([delta.x / length, delta.y / length, delta.z / length], next.direction) ||
        actualTarget.distanceTo(new THREE.Vector3(...next.target)) > localPrecision ||
        delta.distanceTo(new THREE.Vector3(...next.position).sub(new THREE.Vector3(...next.target))) > localPrecision
      )
        refuse('E_DOMAIN_STUDIO_TRANSFORM', next.role + ' cannot preserve its solved pose in this scene')
      return { next, position: position.toArray() as Vec3, target: target.toArray() as Vec3 }
    })
    for (const { next, position, target } of local) {
      let light = lights.get(next.role)
      if (!light) {
        const created: Light = new THREE.DirectionalLight(next.color, next.intensity)
        light = created
        light.name = 'studio:' + next.role
        light.castShadow = next.castShadow
        if (next.castShadow) {
          light.shadow.mapSize.set(config.shadows.mapSize, config.shadows.mapSize)
          light.shadow.radius = config.shadows.softness * 4
        }
        own(light)
        lights.set(next.role, light)
        scene.add(light.target, light)
      }
      if (light.parent !== scene || light.target.parent !== scene)
        refuse('E_DOMAIN_STUDIO_INTENT', 'a renderer-owned light was detached')
      light.layers.mask = visibleLayers
      light.intensity = next.intensity
      light.color.set(next.color)
      light.position.fromArray(position)
      light.target.position.fromArray(target)
    }
  }

  return {
    active: () => binding !== undefined,
    prepare,
    update,
    release() {
      for (const light of lights.values()) scene.remove(light, light.target)
      lights.clear()
      binding = undefined
      record = undefined
    }
  }
}
