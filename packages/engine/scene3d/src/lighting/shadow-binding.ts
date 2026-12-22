import { boundsCorners, fitDirectionalShadow, type LightBounds } from './exposure.ts'
import { bindDaylightReceiverProof, daylightProof, daylightShadowMask } from './daylight.ts'

type LightSource = {
  requested: boolean
  lastEnabled: boolean
  fit: { matrixWorld: any; target: { matrixWorld: any } }
  originalUpdate: (light: any) => void
  ownUpdate: PropertyDescriptor | undefined
  fitted: boolean
  originalLayers: number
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
  const provesReceiver = bindDaylightReceiverProof(THREE)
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
      restoreUpdate(node, source)
      if (node[daylightProof]) node.shadow.camera.layers.mask = source.originalLayers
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
        fit: { matrixWorld: new THREE.Matrix4(), target: { matrixWorld: new THREE.Matrix4() } },
        originalUpdate: node.shadow.updateMatrices,
        ownUpdate: Object.getOwnPropertyDescriptor(node.shadow, 'updateMatrices'),
        fitted: false,
        originalLayers: node.shadow.camera.layers.mask
      })
    for (const child of node.children) added(child)
  }
  function onAdd(event: { child: object }) {
    added(event.child)
  }
  function onRemove(event: { child: object }) {
    removed(event.child)
  }

  function restoreUpdate(light: any, source: LightSource) {
    if (!source.fitted) return
    if (source.ownUpdate) Object.defineProperty(light.shadow, 'updateMatrices', source.ownUpdate)
    else delete light.shadow.updateMatrices
    source.fitted = false
  }

  function update(
    camera: any,
    enabled: boolean,
    requirements?: ReadonlyMap<object, { target: object; volume?: LightBounds }>
  ) {
    if (disposed) throw new Error('E_DOMAIN_LIGHT_BOUNDS: coverage binding is disposed')
    const active = []
    for (const [light, source] of lights) {
      if (light.castShadow !== source.lastEnabled) source.requested = light.castShadow
      if (!visibleWithin(light, root) || !light.layers.test(camera.layers)) continue
      if (light[daylightProof] && (!enabled || !source.requested || (camera.layers.mask & daylightShadowMask) !== 0))
        throw new Error('E_DOMAIN_DAYLIGHT_SHADOW: aperture requires shadows and an available private capture layer')
      if (!enabled || !source.requested) continue
      active.push([light, source] as const)
    }
    const apertureLights = active.filter(([light]) => !!light[daylightProof])
    if (apertureLights.length > 1)
      throw new Error('E_DOMAIN_DAYLIGHT_SOURCE: only one aperture sun is supported per Three scene')
    if (apertureLights.length) {
      const [sun] = apertureLights[0]!
      const blocker = sun[daylightProof].blocker
      for (const node of watched) {
        // Shadow collection uses its own camera mask rather than the main
        // view. Only this light's adopted blocker may occupy its layer.
        if (node !== blocker && draws(node) && (node.layers.mask & daylightShadowMask) !== 0)
          throw new Error(
            'E_DOMAIN_DAYLIGHT_SHADOW: ' + sun[daylightProof].id + ' private capture layer has a foreign draw'
          )
        if (node !== sun && !node[daylightProof] && (node.shadow?.camera?.layers.mask & daylightShadowMask) !== 0)
          throw new Error('E_DOMAIN_DAYLIGHT_SHADOW: the private aperture layer conflicts with another shadow camera')
      }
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

    const bounds = new Map<any, LightBounds | undefined>()
    const adopt = ({ object, materials }: { object: any; materials: any[] }) => {
      if (!bounds.has(object)) bounds.set(object, readBounds(THREE, object, materials, staticRanges))
      return bounds.get(object)
    }
    const containsBounds = (a: LightBounds, b: LightBounds) =>
      a.min.every((min, axis) => min <= b.min[axis]! && a.max[axis]! >= b.max[axis]!)
    const overlap = (a: LightBounds, b: LightBounds) =>
      a.min.every((min, axis) => min <= b.max[axis]! && a.max[axis]! >= b.min[axis]!)
    const wantsAperture = apertureLights.length > 0
    const casterBounds =
      receivers.length && (casters.length || wantsAperture)
        ? casters.map(adopt).filter((bound): bound is LightBounds => !!bound)
        : []
    const receiverBounds =
      casters.length || wantsAperture ? receivers.map(adopt).filter((bound): bound is LightBounds => !!bound) : []
    const plans = new Map<any, ReturnType<typeof fitDirectionalShadow>>()
    for (const [light, { target }] of requirements ?? []) {
      const works = (row: { object: any; materials: any[] }) =>
        row.object === target && row.object.layers.test((light as any).shadow.camera.layers) && !!adopt(row)
      if (!active.some(([source]) => source === light) || !casters.some(works) || !receivers.some(works))
        throw Error('E_SHOT_LAMP: missing effective caster, receiver or shadow layer')
    }
    // Resolve all range queries first, so failure cannot half-apply a new set.
    for (const [light] of active) {
      const aperture = light[daylightProof]
      if (!aperture && (!casterBounds.length || !receiverBounds.length)) continue
      const direction = light
        .getWorldPosition(new THREE.Vector3())
        .sub(light.target.getWorldPosition(new THREE.Vector3()))
      let shadows = casterBounds
      let readers = receiverBounds
      // 体积内任一点都可能成为受光点，必须与可见接收面一起拟合投影和深度范围。
      const volume = requirements?.get(light)?.volume
      if (volume) readers = [...receiverBounds, volume]
      if (aperture) {
        // Range belongs to the same adopted scene as the light and occluder.
        light.parent.updateWorldMatrix(true, false)
        const expected = new THREE.Vector3(...aperture.direction).transformDirection(light.parent.matrixWorld)
        if (!(direction.clone().normalize().distanceTo(expected) <= 64 * Number.EPSILON))
          throw new Error('E_DOMAIN_DAYLIGHT_SOURCE: ' + aperture.id + ' moved apart from its atmospheric direction')
        const range = new THREE.Box3().setFromPoints(
          boundsCorners(aperture.receiver).map((point) =>
            new THREE.Vector3(...point).applyMatrix4(light.parent.matrixWorld)
          )
        )
        const receiver = { min: range.min.toArray(), max: range.max.toArray() } as LightBounds
        const basis = light.parent.matrixWorld
        const determinant = basis.determinant()
        if (!(Number.isFinite(determinant) && determinant !== 0))
          throw new Error('E_DOMAIN_DAYLIGHT_RECEIVER: ' + aperture.id + ' has a degenerate scene transform')
        const inverse = basis.clone().invert()
        const reading = receivers.some((row) => {
          const bound = adopt(row)
          return (
            bound && overlap(bound, receiver) && provesReceiver(row.object, inverse, aperture.receiver, aperture.lit)
          )
        })
        if (!reading)
          throw new Error(
            'E_DOMAIN_DAYLIGHT_RECEIVER: ' +
              aperture.id +
              ' has no mounted coplanar receiving triangles in the projected footprint'
          )
        if (aperture.blocker) {
          const materials = materialsDrawn(aperture.blocker)
          if (
            !visibleWithin(aperture.blocker, root) ||
            !aperture.blocker.castShadow ||
            aperture.blocker.layers.mask !== daylightShadowMask ||
            !materials.length
          )
            throw new Error('E_DOMAIN_DAYLIGHT_SHADOW: ' + aperture.id + ' has no mounted aperture blocker')
          const block = adopt({ object: aperture.blocker, materials })
          if (!block) throw new Error('E_DOMAIN_DAYLIGHT_SHADOW: ' + aperture.id + ' has no aperture geometry')
          shadows = [...casterBounds, block]
        }
        // Use the explicit range, and don't leave an ordinary draw that
        // overlaps it outside the fitted envelope.
        readers = [
          receiver,
          ...receiverBounds.filter((bound) => overlap(bound, receiver) && !containsBounds(receiver, bound))
        ]
      }
      if (!shadows.length || !readers.length) continue
      plans.set(
        light,
        fitDirectionalShadow(THREE, {
          direction: direction.toArray(),
          casters: shadows,
          receivers: readers,
          mapSize: [light.shadow.mapSize.x, light.shadow.mapSize.y],
          filterRadiusPx: light.shadow.radius
        })
      )
    }
    for (const [light, source] of lights) {
      const plan = plans.get(light)
      if (light[daylightProof])
        light.shadow.camera.layers.mask = plan ? camera.layers.mask | daylightShadowMask : source.originalLayers
      light.castShadow = source.lastEnabled = !!plan
      if (!plan) {
        restoreUpdate(light, source)
        releaseMap(light)
        continue
      }
      source.fit.matrixWorld.makeTranslation(...plan.position)
      source.fit.target.matrixWorld.makeTranslation(...plan.target)
      if (!source.fitted) {
        // Three's directional shadow update reads only the two matrices.
        // Substitute shadow-space sources only here; direct lighting always
        // observes the real authored light and target.
        light.shadow.updateMatrices = function (owner: any) {
          source.originalUpdate.call(this, owner === light ? source.fit : owner)
        }
        source.fitted = true
      }
      const { left, right, bottom, top, near, far, up } = plan
      Object.assign(light.shadow.camera, { left, right, bottom, top, near, far })
      light.shadow.camera.up.set(...up)
      light.shadow.camera.updateProjectionMatrix()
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
