import { localSecondsOf, type DomainClock } from '@framegantry/det'
import { attachedRigidFrame, type RigidFrame } from './character/rigid-attachment.ts'
import type { Vec3 } from './model-doc.ts'
import type { AttachPoint, ResultRef } from '@framegantry/schema'
import { bindSceneObjectLifetime } from './bindings.ts'
import { placeStructureBox, type createStaging } from './staging.ts'
import { raySurface } from './geometry/intersections.ts'
import { prepareMovingBoxContact } from './motion/moving-box-contact.ts'
import { pinLandingGeometry, type LandingRay } from './character/landing-surface.ts'
import type { BuiltinSurfaceKind, createSurface, SurfaceInput } from './materials/surface.ts'
import type { createPlanarSurface } from './materials/planar-surface.ts'

type Kit = Pick<ReturnType<typeof createStaging>, 'structure'> &
  ReturnType<typeof createPlanarSurface> & { surface: ReturnType<typeof createSurface> }
type Finish =
  | (Omit<SurfaceInput, 'kind' | 'color'> & { kind: BuiltinSurfaceKind; color: string })
  | { kind: 'luminous'; color: string; power: number }
type Part = { material: string; repeat?: { count: number; step: Vec3 } } & (
  | { kind: 'box'; at: Vec3; size: Vec3; topAnchors?: Record<string, [number, number]> }
  | { kind: 'beam'; from: Vec3; to: Vec3; section: [number, number] }
)

export interface SetPiecesSpec {
  materials: Record<string, Finish>
  floor?: { id: string; size: [number, number]; tint: string }
  groups: { id?: string; parts: Part[]; from?: Vec3; to?: Vec3; spin?: Vec3 }[]
}

function tuple(values: number[], length = 3) {
  if (!Array.isArray(values) || values.length !== length || !values.every(Number.isFinite))
    throw Error('E_PIECE_VECTOR')
  return values
}

type Side = 'left' | 'right'
export type GraspAnchorPath =
  | Readonly<{ kind: 'segment' }>
  | Readonly<{ kind: 'circle'; pivot: Vec3; localPoint: Vec3; axis: 0 | 1 | 2; rate: number }>
type BoxProbe = Pick<Parameters<typeof prepareMovingBoxContact>[1], 'source' | 'point' | 'maxRoots'> & {
  subjectId: string
  partId: string
}
type SupportReader = {
  T: any
  root: object
  read(clock: DomainClock, side: Side): RigidFrame
}
const supportReaders = new WeakMap<object, SupportReader>()

function supportReader(group: object) {
  const reader = supportReaders.get(group)
  if (!reader || !('parent' in group) || group.parent !== reader.root)
    throw Error('E_PIECE_SUPPORT: unknown or reparented support group')
  return reader
}

/** The root owner must supply a rigid world sample, not infer velocity from mutable render transforms. */
export function setPieceWorldSupportFrame(
  group: object,
  clock: DomainClock,
  side: Side,
  parent: { root: object; at(clock: DomainClock, side: Side, exactSeconds?: number): RigidFrame }
): RigidFrame {
  const reader = supportReader(group)
  if (parent.root !== reader.root) throw Error('E_PIECE_SUPPORT: wrong root owner')
  const relative = reader.read(clock, side)
  return attachedRigidFrame(reader.T, parent.at(clock, side), {
    position: relative.position,
    quaternion: relative.quaternion,
    velocity: relative.worldVelocity,
    angularVelocity: relative.worldAngularVelocity
  })
}

/** Resolve author-selected group names without creating any scene objects or resources. */
export function validateLandingGroups(pieces: SetPiecesSpec | undefined, selected: readonly string[] | undefined) {
  if (!selected?.length) return
  if (!Array.isArray(pieces?.groups)) throw Error('E_TERRAIN_GAIT_SUPPORT: missing local box groups')
  const remaining = new Set(selected)
  const resolved = new Set<string>()
  for (const group of pieces.groups) {
    const id = group?.id
    if (!id || (!remaining.has(id) && !resolved.has(id))) continue
    if (resolved.has(id)) throw Error('E_TERRAIN_GAIT_SUPPORT: duplicate local box group ' + id)
    if (!Array.isArray(group.parts) || !group.parts.length || group.parts.some((part) => part?.kind !== 'box'))
      throw Error('E_TERRAIN_GAIT_SUPPORT: expected an existing named box group ' + id)
    remaining.delete(id)
    resolved.add(id)
  }
  if (remaining.size) throw Error('E_TERRAIN_GAIT_SUPPORT: unresolved local box group ' + [...remaining][0])
}

export function createSetPieces(T: any, k: Kit, resolve?: (key: string) => unknown) {
  function setPieces({ materials, groups, floor }: SetPiecesSpec, landingIds: readonly string[] = []) {
    const landing = new Set(landingIds)
    const landingOwners = new Map<string, (clock: DomainClock) => LandingRay>()
    const movingBoxes = new Map<
      string,
      (clock: DomainClock, box: number, probe: BoxProbe) => ReturnType<typeof prepareMovingBoxContact>
    >()
    const landingGeometry = landing.size ? new T.BoxGeometry() : undefined
    const root = new T.Group()
    const palette = new Map<string, any>()
    const owners = new Set<string>()
    const anchors = new Map<
      string,
      {
        point: AttachPoint
        graspPath: GraspAnchorPath | null
        checkLifetime: () => void
        at(clock: DomainClock, side: Side, exactSeconds?: number): RigidFrame
      }
    >()
    function material(name: string) {
      if (!Object.hasOwn(materials, name)) throw Error('E_PIECE_MATERIAL: ' + name)
      if (!palette.has(name)) {
        const m = materials[name]!
        if (m.kind === 'luminous') {
          const color = resolve?.(m.color)
          if (typeof color !== 'string') throw Error('E_MODEL_TOKEN_MISSING: ' + m.color)
          if (!Number.isFinite(m.power) || m.power < 0) throw Error('E_PIECE_POWER')
          palette.set(name, new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(m.power) }))
        } else palette.set(name, k.surface(m))
      }
      return palette.get(name)
    }
    // 每个活动组独立合批。帧采样只改组变换，不重建实例矩阵。
    const tracks = groups.map(({ id, parts, from = [0, 0, 0], to = from, spin = [0, 0, 0] }) => {
      if (id !== undefined && (typeof id !== 'string' || !id || owners.has(id)))
        throw Error('E_PIECE_SUPPORT: duplicate or invalid owner ' + id)
      if (id) owners.add(id)
      const points = new Map<string, Vec3>()
      tuple(from)
      tuple(to)
      tuple(spin)
      const isLanding = id !== undefined && landing.has(id)
      const frame = isLanding ? null : k.structure()
      // The opted-in boxes themselves are drawn, not an invisible query surrogate.
      const landingGroup = isLanding ? new T.Group() : null
      for (const part of parts) {
        const { count, step } = part.repeat ?? { count: 1, step: [0, 0, 0] as Vec3 }
        if (!Number.isSafeInteger(count) || count < 1) throw Error('E_PIECE_COUNT')
        tuple(step)
        const m = material(part.material)
        function offset(p: Vec3, i: number): Vec3 {
          tuple(p)
          return [p[0] + step[0] * i, p[1] + step[1] * i, p[2] + step[2] * i]
        }
        if (part.kind === 'box') {
          if (tuple(part.size).some((x) => x <= 0)) throw Error('E_PIECE_SIZE')
          if (part.topAnchors !== undefined) {
            if (
              !id ||
              count !== 1 ||
              !part.topAnchors ||
              typeof part.topAnchors !== 'object' ||
              Array.isArray(part.topAnchors)
            )
              throw Error('E_PIECE_SUPPORT: a top anchor needs a named group and one explicit box')
            for (const [name, point] of Object.entries(part.topAnchors)) {
              if (
                !name ||
                points.has(name) ||
                !Array.isArray(point) ||
                point.length !== 2 ||
                !point.every(Number.isFinite) ||
                Math.abs(point[0]) > part.size[0] / 2 ||
                Math.abs(point[1]) > part.size[2] / 2
              )
                throw Error('E_PIECE_SUPPORT: invalid or duplicate finite top anchor ' + name)
              const [x, y, z] = tuple(part.at)
              const local: Vec3 = [x! + point[0], y! + part.size[1] / 2, z! + point[1]]
              if (!local.every(Number.isFinite)) throw Error('E_PIECE_SUPPORT: unrepresentable anchor')
              points.set(name, local)
            }
          }
        } else if ('topAnchors' in part) throw Error('E_PIECE_SUPPORT: only explicit box tops are supported')
        for (let i = 0; i < count; i++) {
          if (part.kind === 'box') {
            const at = offset(part.at, i)
            if (landingGroup) landingGroup.add(placeStructureBox(T, landingGeometry, at, part.size, m))
            else frame!.box(at, part.size, m)
          } else if (part.kind === 'beam') frame!.beam(offset(part.from, i), offset(part.to, i), part.section, m)
          else throw Error('E_PIECE_KIND')
        }
      }
      const group = landingGroup ?? frame!.build()
      root.add(group)
      const start = new T.Vector3(...from),
        end = new T.Vector3(...to),
        rates = [...spin] as Vec3
      const poseAt = (clock: DomainClock, seconds = localSecondsOf(clock)) => {
        const endSeconds = (clock.validFrames - 1) / clock.fps
        const progress = endSeconds > 0 ? Math.min(1, Math.max(0, seconds / endSeconds)) : 0
        return {
          position: new T.Vector3().lerpVectors(start, end, progress),
          rotation: new T.Euler(rates[0] * seconds, rates[1] * seconds, rates[2] * seconds, 'XYZ')
        }
      }
      function supportAt(clock: DomainClock, side: Side, seconds = localSecondsOf(clock)): RigidFrame {
        const { position, rotation } = poseAt(clock, seconds)
        // At a clamped translation boundary the derivative belongs to the
        // requested side. Rotation still uses the continuous source clock.
        const last = (clock.validFrames - 1) / clock.fps
        const moving = last > 0 && (side === 'left' ? seconds > 0 && seconds <= last : seconds >= 0 && seconds < last)
        const velocity = moving
          ? end
              .clone()
              .sub(start)
              .multiplyScalar(1 / last)
          : new T.Vector3()
        // Three's XYZ Euler is Rx * Ry * Rz; accumulate each rate around
        // its world axis after the preceding rotations.
        const { x, y } = rotation
        const angular: Vec3 = [
          rates[0] + rates[2] * Math.sin(y),
          rates[1] * Math.cos(x) - rates[2] * Math.sin(x) * Math.cos(y),
          rates[1] * Math.sin(x) + rates[2] * Math.cos(x) * Math.cos(y)
        ]
        const result: RigidFrame = {
          position: position.toArray(),
          quaternion: new T.Quaternion().setFromEuler(rotation).toArray(),
          worldVelocity: velocity.toArray(),
          worldAngularVelocity: angular
        }
        if (![...result.position, ...result.quaternion, ...result.worldVelocity, ...angular].every(Number.isFinite))
          throw Error('E_PIECE_SUPPORT: unrepresentable support frame')
        return result
      }
      supportReaders.set(group, { T, root, read: supportAt })
      if (landingGroup) {
        const objectId = id!
        group.name = 'landing-surface:' + objectId
        const read = bindSceneObjectLifetime(group, root, objectId)
        const boxes = group.children.map((mesh: any, index: number) => {
          const surfaceId = JSON.stringify([objectId, index])
          const readBox = bindSceneObjectLifetime(mesh, group, surfaceId)
          const pinGeometry = pinLandingGeometry(mesh, surfaceId, readBox, () => root.visible && read().visible)
          return { surfaceId, readBox, pinGeometry }
        })
        function frameAt(clock: DomainClock, seconds: number, side: Side) {
          read()
          root.updateWorldMatrix(true, false)
          if (!root.matrixWorld.equals(new T.Matrix4()))
            throw Error('E_PIECE_SUPPORT: moving shot root needs its own declared motion')
          return supportAt(clock, side, seconds)
        }
        movingBoxes.set(objectId, (clock, index, probe) => {
          const selected = boxes[index]
          if (!Number.isSafeInteger(index) || index < 0 || !selected)
            throw Error('E_CONTACT_BOUNDS: unknown adopted box ' + JSON.stringify([objectId, index]))
          const { surfaceId, readBox, pinGeometry } = selected
          const fail = (detail: string): never => {
            throw Error('E_CONTACT_MOTION: ' + surfaceId + ': ' + detail)
          }
          const { source } = probe
          const last = (clock.validFrames - 1) / clock.fps
          if (source.from < 0 || source.to > clock.validFrames / clock.fps)
            fail('query is outside the declared instance interval')
          const spinning = ([0, 1, 2] as const).filter((axis) => rates[axis] !== 0)
          const translating = !start.equals(end) && last > 0
          if (spinning.length > 1 || (spinning.length && translating))
            fail('only single-axis rotation or constant translation has declared swept bounds')
          if (translating && source.from < last && source.to > last)
            fail('translation window straddles a change of velocity')
          pinGeometry()
          const box = readBox()
          if (box.matrixAutoUpdate) box.updateMatrix()
          const local = box.matrix.clone()
          const e: number[] = local.elements
          if (
            ![0, 5, 10].every((axis) => Number.isFinite(e[axis]) && e[axis]! > 0) ||
            ![1, 2, 3, 4, 6, 7, 8, 9, 11].every((axis) => e[axis] === 0) ||
            e[15] !== 1
          )
            fail('box does not have its positive local axis-aligned geometry')
          // Exactly the vertices of the currently adopted render geometry,
          // transformed through its box-local matrix, not author-sized proxies.
          box.geometry.computeBoundingBox()
          const bounds = box.geometry.boundingBox.clone().applyMatrix4(local)
          const rootMatrix = new T.Matrix4()
          const verify = () => {
            pinGeometry()
            const same = readBox()
            if (same.matrixAutoUpdate) same.updateMatrix()
            root.updateWorldMatrix(true, false)
            if (!local.equals(same.matrix) || !root.matrixWorld.equals(rootMatrix))
              throw Error('E_PIECE_SUPPORT: moving contact geometry changed: ' + surfaceId)
          }
          const axis = spinning[0]
          return prepareMovingBoxContact(T, {
            ...probe,
            identity: { subjectId: probe.subjectId, partId: probe.partId, surfaceId },
            min: bounds.min.toArray(),
            max: bounds.max.toArray(),
            motion: axis === undefined ? { kind: 'translate' } : { kind: 'rotate', axis, rate: rates[axis] },
            verify,
            frameAt: (seconds) => frameAt(clock, seconds, 'right')
          })
        })
        landingOwners.set(objectId, (clock) => {
          return (origin, maxDistance, seconds) => {
            const frame = frameAt(clock, seconds, 'right')
            const matrix = new T.Matrix4().compose(
              new T.Vector3(...frame.position),
              new T.Quaternion(...frame.quaternion),
              new T.Vector3(1, 1, 1)
            )
            return boxes.flatMap(({ surfaceId, readBox, pinGeometry }: (typeof boxes)[number]) => {
              const box = readBox()
              if (!box.visible || !root.visible || !group.visible || !box.material?.visible) return []
              pinGeometry()
              if (box.matrixAutoUpdate) box.updateMatrix()
              const local = box.matrix.clone()
              const geometry = box.geometry
              // Query the visible box's actual triangles in the source-second
              // frame, without changing the currently adopted display frame.
              const hits = raySurface(
                T,
                surfaceId,
                {
                  isMesh: box.isMesh,
                  geometry,
                  material: box.material,
                  matrixWorld: matrix.clone().multiply(local)
                },
                origin,
                [0, -1, 0],
                maxDistance
              )
              return hits.map((hit) => ({
                hit,
                frameAt(at: number, side: Side) {
                  pinGeometry()
                  const same = readBox()
                  if (same.matrixAutoUpdate) same.updateMatrix()
                  if (!same.matrix.equals(local))
                    throw Error('E_PIECE_SUPPORT: box changed outside its adopted group motion: ' + surfaceId)
                  return frameAt(clock, at, side)
                }
              }))
            })
          }
        })
      }
      const turningAxes = ([0, 1, 2] as const).filter((axis) => rates[axis] !== 0)
      const turningAxis = turningAxes[0]
      for (const [pointId, position] of points) {
        const point: AttachPoint = {
          objectId: id!,
          pointId,
          localPosition: position,
          localNormal: [0, 1, 0],
          localForward: [0, 0, 1]
        }
        const read = bindSceneObjectLifetime(group, root, id + '/' + pointId)
        anchors.set(JSON.stringify([id, pointId]), {
          point,
          graspPath:
            turningAxis === undefined
              ? { kind: 'segment' }
              : turningAxes.length === 1 && start.equals(end)
                ? {
                    kind: 'circle',
                    pivot: start.toArray(),
                    localPoint: [...position],
                    axis: turningAxis,
                    rate: rates[turningAxis]
                  }
                : null,
          checkLifetime() {
            read()
          },
          at(clock, side, seconds) {
            read()
            root.updateWorldMatrix(true, false)
            if (!root.matrixWorld.equals(new T.Matrix4()))
              throw Error('E_PIECE_SUPPORT: moving shot root needs its own declared motion')
            return attachedRigidFrame(T, supportAt(clock, side, seconds), {
              position,
              quaternion: [0, 0, 0, 1],
              velocity: [0, 0, 0],
              angularVelocity: [0, 0, 0]
            })
          }
        })
      }
      return { group, start, poseAt }
    })
    if (floor) {
      if (tuple(floor.size, 2).some((x) => x <= 0)) throw Error('E_PIECE_SIZE')
      root.add(k.polishedFloor(floor.id, floor.size, floor.tint))
    }
    /** 进度取有效帧数，角速度取项目时钟（弧度/秒）；spin 不再按帧累加。 */
    function setFrame(clock: DomainClock) {
      for (const { group, poseAt } of tracks) {
        const { position, rotation } = poseAt(clock)
        group.position.copy(position)
        group.rotation.copy(rotation)
      }
    }
    for (const { group, start } of tracks) {
      group.position.copy(start)
      group.rotation.set(0, 0, 0)
    }
    function anchor(ref: ResultRef, owner: string) {
      const value =
        ref?.instancePath === owner ? anchors.get(JSON.stringify([ref.objectId, ref.resultName])) : undefined
      if (!value) throw Error('E_PIECE_SUPPORT: unresolved local shot anchor ' + JSON.stringify(ref))
      return value
    }
    function landingRay(clock: DomainClock): LandingRay {
      const readers = [...landingOwners.values()].map((bind) => bind(clock))
      return (origin, maxDistance, seconds) => readers.flatMap((ray) => ray(origin, maxDistance, seconds))
    }
    function movingBoxContact(clock: DomainClock, groupId: string, box: number, probe: BoxProbe) {
      const owner = movingBoxes.get(groupId)
      if (!owner) throw Error('E_CONTACT_BOUNDS: no adopted named box group ' + groupId)
      return owner(clock, box, probe)
    }
    return { root, setFrame, anchor, landingRay, movingBoxContact, outputs: [...anchors.values()] }
  }
  return { setPieces }
}
