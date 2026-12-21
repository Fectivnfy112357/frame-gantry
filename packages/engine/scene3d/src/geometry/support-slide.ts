import type { Vec3 } from '@framegantry/schema'
import { followPoint, type FollowPoint } from '../camera/follow-point.ts'
import { bindMechanism } from '../motion/mechanism.ts'
import type { WorldRayRecord } from '../motion/world-motion.ts'
import { mountedQueries } from './recorded-ray.ts'
import type { createRouteQuery } from './route.ts'

type Input = {
  mode?: 'solve' | 'read'
  reader: string
  surface: { mesh: any; surfaceId: string }
  route: ReturnType<typeof createRouteQuery>
  carriage: any
  joint: any
  axis: Vec3
  range: [number, number]
  tip: Vec3
  rayHeight: number
  maxDistance: number
  tolerance: number
  follow?: FollowPoint & { camera: any }
  archive?: boolean
}
type Scope = Parameters<typeof mountedQueries>[1] & {
  instancePath?: string
  readView?: () => unknown
  readDraft?: () => unknown
  readSupport?: (key: string, sample: object, verify?: () => void) => NonNullable<WorldRayRecord['support']>
}

/** 轨道只驱动父节点，关节的唯一写者是 mechanism。失败复原上一份已采用的局部位姿。 */
export function mountedSupport(T: any, scope: Scope) {
  const cameras = new WeakSet<object>()
  const carriages = new WeakSet<object>()
  return (input: Input) => {
    const { surface, carriage, joint, reader, route, tolerance, rayHeight, maxDistance, follow } = input
    const mode = input.mode ?? 'solve'
    if (
      !scope.recordRay ||
      !scope.retainResource ||
      !scope.instancePath ||
      !['read', 'solve'].includes(mode) ||
      (mode === 'read' && !scope.readSupport) ||
      !(carriage instanceof T.Object3D) ||
      joint?.parent !== carriage ||
      !carriage.parent ||
      carriages.has(carriage) ||
      ![rayHeight, maxDistance, tolerance].every(Number.isFinite) ||
      tolerance < 0 ||
      maxDistance <= 0 ||
      input.tip.length !== 3 ||
      !input.tip.every(Number.isFinite) ||
      (follow &&
        (!(follow.camera instanceof T.Camera) ||
          cameras.has(follow.camera) ||
          follow.camera !== scope.readDraft?.() ||
          follow.camera.parent))
    )
      throw Error('E_SUPPORT_SLIDE: missing scope or invalid driver, joint or camera')
    const { surfaceId } = surface
    let receipt: WorldRayRecord | undefined, verifySurface: (() => void) | undefined
    const query = mountedQueries(T, {
      ...scope,
      recordRay: (r, _sample, verify) => {
        receipt = r
        verifySurface = verify
      }
    })([surface], { record: reader, units: 'm', archive: input.archive })
    const drive = bindMechanism(
      T,
      scope.readScene,
      scope.instancePath
    )([
      {
        id: 'contact',
        object: joint,
        kind: 'slide',
        driver: { kind: 'local', id: 'support' },
        axis: input.axis,
        range: input.range
      }
    ])
    if (!drive.apply) throw Error('E_SUPPORT_SLIDE: invalid drive')
    const apply = drive.apply
    const axis = new T.Vector3(...input.axis).normalize()
    const tip = new T.Vector3(...input.tip)
    joint.updateMatrix()
    const zero = tip.clone().applyMatrix4(joint.matrix)
    const last = carriage.position.clone()
    const originParent = carriage.parent
    const cameraState = (camera: any = follow?.camera) =>
      follow && [...camera.position, ...camera.quaternion, ...camera.scale, ...camera.up]
    let lastCamera = cameraState()
    const verifyView = (committed = false) => {
      const changed = (camera: any) =>
        !camera || cameraState(camera)!.some((value, index) => value !== lastCamera![index])
      if (
        follow &&
        (follow.camera !== scope.readDraft?.() ||
          follow.camera.parent ||
          changed(follow.camera) ||
          (committed && changed(scope.readView?.())))
      )
        throw Error('E_SUPPORT_SLIDE: camera ownership or pose changed')
    }
    let previous = 0,
      live = true
    const lease = new T.EventDispatcher()
    if (follow) cameras.add(follow.camera)
    carriages.add(carriage)
    scope.retainResource(
      Object.assign(lease, {
        dispose() {
          if (!live) return
          live = false
          drive.release()
          if (follow) cameras.delete(follow.camera)
          carriages.delete(carriage)
          lease.dispatchEvent({ type: 'dispose' })
        }
      })
    )
    return {
      at(sample: { sourceSeconds: number; position: Vec3 }) {
        if (!live || !last.equals(carriage.position) || joint.parent !== carriage || carriage.parent !== originParent)
          throw Error('E_SUPPORT_SLIDE: stale carriage')
        verifyView()
        const local = route.at(sample.sourceSeconds).position
        const parent = carriage.parent
        parent.updateWorldMatrix(true, false)
        const anchor = new T.Vector3(...local).applyMatrix4(parent.matrixWorld)
        if (!Number.isFinite(anchor.y) || anchor.distanceTo(new T.Vector3(...sample.position)) > tolerance)
          throw Error('E_SUPPORT_SLIDE: route differs from adopted motion')
        const hits = query.ray(
          { origin: [anchor.x, rayHeight, anchor.z], direction: [0, -1, 0], maxDistance },
          surfaceId
        )
        const hit = hits[0]
        if (!hit || !receipt?.complete) throw Error('E_SUPPORT_SLIDE: missing required support ' + surfaceId)
        if (hits.some((h) => h.distance !== hit.distance))
          throw Error('E_SURFACE_AMBIGUOUS: ambiguous support ' + surfaceId)
        const record = receipt
        const checkSurface = verifySurface
        let adopted: NonNullable<WorldRayRecord['support']>
        const verify = () => {
          checkSurface?.()
          verifyView(true)
          if (
            !live ||
            carriage.parent !== originParent ||
            joint.parent !== carriage ||
            !last.equals(carriage.position) ||
            joint.localToWorld(tip.clone()).distanceTo(new T.Vector3(...adopted.tip)) > tolerance ||
            joint.getWorldPosition(new T.Vector3()).distanceTo(new T.Vector3(...adopted.center)) > tolerance
          )
            throw Error('E_SUPPORT_SLIDE: adopted pose changed')
        }
        // 只读视图复用生产者已提交的行程。本地几何只用于检查该状态在画面里确实接触同一坡面。
        const shared = mode === 'read' ? scope.readSupport!(reader, sample, verify) : null
        const world = new T.Vector3(...hit.worldPoint)
        if (
          shared &&
          (shared.surfaceId !== surfaceId ||
            world.distanceTo(new T.Vector3(...shared.tip)) > tolerance ||
            new T.Vector3(...hit.worldNormal).distanceTo(new T.Vector3(...shared.normal)) > tolerance)
        )
          throw Error('E_SUPPORT_SLIDE: local surface differs from adopted support')
        let written = false
        try {
          carriage.position.set(...local)
          carriage.updateWorldMatrix(true, false)
          if (!carriage.matrixWorld.determinant()) throw Error('E_SUPPORT_SLIDE: singular parent')
          const delta = carriage.worldToLocal(world.clone()).sub(zero)
          const request = shared?.travel ?? delta.dot(axis)
          if (delta.addScaledVector(axis, -request).length() > tolerance)
            throw Error('E_SUPPORT_SLIDE: unreachable lateral offset')
          const row = apply(new Map([['support', request]]))[0]!
          written = true
          const actual = joint.localToWorld(tip.clone())
          const center = joint.getWorldPosition(new T.Vector3())
          const residual = Math.max(Math.abs(row.residual), actual.distanceTo(world))
          if (!Number.isFinite(residual) || residual > tolerance)
            throw Error('E_SUPPORT_SLIDE: residual ' + residual + ' at ' + surfaceId)
          const camera = follow && followPoint(center, follow)
          const support = shared ?? {
            surfaceId,
            distance: hit.distance,
            normal: hit.worldNormal,
            tip: actual.toArray() as Vec3,
            center: center.toArray() as Vec3,
            travel: row.travel,
            residual
          }
          adopted = support
          if (shared && center.distanceTo(new T.Vector3(...shared.center)) > tolerance)
            throw Error('E_SUPPORT_SLIDE: local joint differs from adopted support')
          scope.recordRay!(shared ? record : { ...record, support }, sample, verify)
          if (camera && follow) {
            follow.camera.position.set(...camera.position)
            follow.camera.lookAt(...camera.lookAt)
            lastCamera = cameraState()
          }
          previous = request
          last.copy(carriage.position)
          return { hit, support, camera }
        } catch (error) {
          carriage.position.copy(last)
          if (written) apply(new Map([['support', previous]]))
          carriage.updateWorldMatrix(true, true)
          throw error
        }
      }
    }
  }
}
