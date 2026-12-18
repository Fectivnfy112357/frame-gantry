import type { Vec3 } from '@framegantry/schema'
import { fitDirectionalShadow, type LightBounds } from './exposure.ts'

type LightSource = {
  requested: boolean
  lastEnabled: boolean
  authoredSource: any
  authoredTarget: any
  adoptedSource: any | null
  adoptedTarget: any | null
}

const draws = (node: any) => node.isMesh || node.isLine || node.isPoints
const hasLightReader = (material: any) =>
  material.isMeshLambertMaterial ||
  material.isMeshPhongMaterial ||
  material.isMeshToonMaterial ||
  material.isMeshStandardMaterial ||
  material.isShadowMaterial

function materialsDrawn(object: any): any[] {
  if (!Array.isArray(object.material)) return object.material?.visible ? [object.material] : []
  return [
    ...new Set(
      object.geometry.groups.map(({ materialIndex }: { materialIndex: number }) => object.material[materialIndex])
    )
  ].filter((material: any) => material?.visible)
}

function visibleWithin(node: any, root: any) {
  let object = node
  while (object && object !== root && object.visible) object = object.parent
  return object === root && !!root.visible
}

type RangeCache = WeakMap<object, { attribute: object; revision: number; box: any }>

/** Scope the borrowed geometry to the pose already published by the host. */
function readBounds(THREE: any, object: any, materials: any[], staticRanges: RangeCache): LightBounds | undefined {
  const geometry = object.geometry
  const attribute = geometry?.attributes.position
  if (!attribute?.count) return undefined
  if (
    object.customDepthMaterial ||
    object.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow ||
    materials.some((material) => material.displacementMap)
  )
    throw new Error('E_DOMAIN_LIGHT_BOUNDS: shadow geometry has no CPU range proof')
  object.updateWorldMatrix(true, false)
  if (object.isSkinnedMesh) {
    // Only the adopted skeleton and its own ancestors enter this bound; no
    // frame-by-frame scene traversal just to fit a selected light.
    for (const bone of object.skeleton.bones) bone.updateWorldMatrix(true, false)
    object.updateMatrixWorld(true)
  }
  // Three owns the vertex/bounds semantics. Skinned/morphing meshes must
  // compute from the adopted pose, not the shared source geometry's old box.
  let box
  if (object.isInstancedMesh || object.isBatchedMesh) {
    object.computeBoundingBox()
    box = object.boundingBox.clone()
  } else if (object.isSkinnedMesh || object.morphTargetInfluences?.length) {
    box = new THREE.Box3()
    const p = new THREE.Vector3()
    for (let i = 0; i < attribute.count; i++) box.expandByPoint(object.getVertexPosition(i, p))
  } else {
    // Refit from the accepted attribute when its version changes, rather than
    // assuming mount-time data stays valid after an author edits an attribute.
    const revision = attribute.isInterleavedBufferAttribute ? attribute.data.version : attribute.version
    let stored = staticRanges.get(geometry)
    if (!stored || stored.attribute !== attribute || stored.revision !== revision) {
      geometry.computeBoundingBox()
      stored = { attribute, revision, box: geometry.boundingBox.clone() }
      staticRanges.set(geometry, stored)
    }
    box = stored.box.clone()
  }
  if (box.isEmpty()) return undefined
  box.applyMatrix4(object.matrixWorld)
  return { min: box.min.toArray(), max: box.max.toArray() }
}

/** Renderer-side ownership: fitting borrows root objects, never creates a map. */
export function bindDirectionalShadows(THREE: any, root: any) {
  const objects = new Set<any>()
  const lights = new Map<any, LightSource>()
  const watched = new Set<any>()
  const staticRanges: RangeCache = new WeakMap()
  let disposed = false

  function releaseMap(light: any) {
    if (!light.shadow.map && !light.shadow.mapPass) return
    light.shadow.dispose()
    // Three LightShadow.dispose does not clear these references. A later real
    // reader must get a fresh target, not a disposed texture.
    light.shadow.map = null
    light.shadow.mapPass = null
  }

  function removed(node: any) {
    for (const child of node.children) removed(child)
    if (!watched.delete(node)) return
    node.removeEventListener('childadded', onAdd)
    node.removeEventListener('childremoved', onRemove)
    objects.delete(node)
    const source = lights.get(node)
    if (source) {
      lights.delete(node)
      releaseMap(node)
      node.castShadow = source.requested
      // Preserve any authorized change applied after the last fitted sample.
      if (source.adoptedSource?.equals(node.position)) node.position.copy(source.authoredSource)
      if (source.adoptedTarget?.equals(node.target.position)) node.target.position.copy(source.authoredTarget)
    }
  }
  function added(node: any) {
    if (watched.has(node)) return
    watched.add(node)
    node.addEventListener('childadded', onAdd)
    node.addEventListener('childremoved', onRemove)
    if (draws(node)) objects.add(node)
    if (node.isDirectionalLight && node.shadow?.camera.isOrthographicCamera)
      lights.set(node, {
        requested: node.castShadow,
        lastEnabled: node.castShadow,
        authoredSource: node.position.clone(),
        authoredTarget: node.target.position.clone(),
        adoptedSource: null,
        adoptedTarget: null
      })
    for (const child of node.children) added(child)
  }
  function onAdd(event: { child: object }) {
    added(event.child)
  }
  function onRemove(event: { child: object }) {
    removed(event.child)
  }

  function update(camera: any, enabled: boolean) {
    if (disposed) throw new Error('E_DOMAIN_LIGHT_BOUNDS: coverage binding is disposed')
    const active = []
    for (const [light, source] of lights) {
      if (light.castShadow !== source.lastEnabled) source.requested = light.castShadow
      if (!enabled || !source.requested || !visibleWithin(light, root) || !light.layers.test(camera.layers)) continue
      active.push([light, source] as const)
    }
    const casters = []
    const receivers = []
    if (active.length)
      for (const object of objects) {
        if (
          !(object.castShadow || object.receiveShadow) ||
          !visibleWithin(object, root) ||
          !object.layers.test(camera.layers)
        )
          continue
        const materials = materialsDrawn(object)
        const receiver = object.receiveShadow && materials.some(hasLightReader)
        if (!materials.length || !(object.castShadow || receiver)) continue
        if (object.castShadow) casters.push({ object, materials })
        if (receiver) receivers.push({ object, materials })
      }

    if (!casters.length || !receivers.length) {
      for (const [light, source] of lights) {
        light.castShadow = source.lastEnabled = false
        releaseMap(light)
      }
      return
    }

    const bounds = new Map<any, LightBounds | undefined>()
    const adopt = ({ object, materials }: { object: any; materials: any[] }) => {
      if (!bounds.has(object)) bounds.set(object, readBounds(THREE, object, materials, staticRanges))
      return bounds.get(object)
    }
    const casterBounds = casters.map(adopt).filter((bound): bound is LightBounds => !!bound)
    const receiverBounds = receivers.map(adopt).filter((bound): bound is LightBounds => !!bound)
    const toWorld = (object: any, v: any) => (object.parent ? object.parent.localToWorld(v.clone()) : v.clone())
    const toParent = (object: any, v: Vec3) => {
      const p = new THREE.Vector3(...v)
      return object.parent ? object.parent.worldToLocal(p) : p
    }
    const plans = new Map<any, ReturnType<typeof fitDirectionalShadow>>()
    // Resolve all range queries first, so failure cannot half-apply a new set.
    for (const [light, source] of active) {
      if (!casterBounds.length || !receiverBounds.length) break
      if (!source.adoptedSource?.equals(light.position)) source.authoredSource.copy(light.position)
      if (!source.adoptedTarget?.equals(light.target.position)) source.authoredTarget.copy(light.target.position)
      const direction = toWorld(light, source.authoredSource).sub(toWorld(light.target, source.authoredTarget))
      plans.set(
        light,
        fitDirectionalShadow(THREE, {
          direction: direction.toArray(),
          casters: casterBounds,
          receivers: receiverBounds,
          mapSize: [light.shadow.mapSize.x, light.shadow.mapSize.y],
          filterRadiusPx: light.shadow.radius
        })
      )
    }
    for (const [light, source] of lights) {
      const plan = plans.get(light)
      light.castShadow = source.lastEnabled = !!plan
      if (!plan) {
        releaseMap(light)
        continue
      }
      light.position.copy(toParent(light, plan.position))
      light.target.position.copy(toParent(light.target, plan.target))
      source.adoptedSource = light.position.clone()
      source.adoptedTarget = light.target.position.clone()
      const { left, right, bottom, top, near, far, up } = plan
      Object.assign(light.shadow.camera, { left, right, bottom, top, near, far })
      light.shadow.camera.up.set(...up)
      light.shadow.camera.updateProjectionMatrix()
      light.updateWorldMatrix(true, false)
      light.target.updateWorldMatrix(true, false)
      light.shadow.needsUpdate = true
    }
  }

  added(root)
  return {
    update,
    dispose() {
      if (disposed) return
      disposed = true
      removed(root)
    }
  }
}
