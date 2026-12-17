import { localSecondsOf, progressOf, type DomainClock } from '@framegantry/det'
import { attachedRigidFrame, type RigidFrame } from './character/rigid-attachment.ts'
import type { Vec3 } from './model-doc.ts'
import type { createStaging } from './staging.ts'
import type { createScenery } from './scenery.ts'

type Kit = Pick<ReturnType<typeof createStaging>, 'structure' | 'polishedFloor'> &
  Pick<ReturnType<typeof createScenery>, 'surface'>
type Finish = Parameters<Kit['surface']>[0] | { kind: 'luminous'; color: string; power: number }
type Part = { material: string; repeat?: { count: number; step: Vec3 } } & (
  { kind: 'box'; at: Vec3; size: Vec3 } | { kind: 'beam'; from: Vec3; to: Vec3; section: [number, number] }
)

export interface SetPiecesSpec {
  materials: Record<string, Finish>
  floor?: { id: string; size: [number, number]; tint: string }
  groups: { parts: Part[]; from?: Vec3; to?: Vec3; spin?: Vec3 }[]
}

function tuple(values: number[], length = 3) {
  if (!Array.isArray(values) || values.length !== length || !values.every(Number.isFinite))
    throw Error('E_PIECE_VECTOR')
  return values
}

type Side = 'left' | 'right'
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

/** Read the authored support relative to the shot root, independent of the last displayed frame. */
export function setPieceSupportFrame(group: object, clock: DomainClock, side: Side): RigidFrame {
  return supportReader(group).read(clock, side)
}

/** The root owner must supply a rigid world sample, not infer velocity from mutable render transforms. */
export function setPieceWorldSupportFrame(
  group: object,
  clock: DomainClock,
  side: Side,
  parent: { root: object; at(clock: DomainClock, side: Side): RigidFrame }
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

export function createSetPieces(T: any, k: Kit, resolve?: (key: string) => unknown) {
  function setPieces({ materials, groups, floor }: SetPiecesSpec) {
    const root = new T.Group()
    const palette = new Map<string, any>()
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
    const tracks = groups.map(({ parts, from = [0, 0, 0], to = from, spin = [0, 0, 0] }) => {
      tuple(from)
      tuple(to)
      tuple(spin)
      const frame = k.structure()
      for (const part of parts) {
        const { count, step } = part.repeat ?? { count: 1, step: [0, 0, 0] as Vec3 }
        if (!Number.isSafeInteger(count) || count < 1) throw Error('E_PIECE_COUNT')
        tuple(step)
        const m = material(part.material)
        function offset(p: Vec3, i: number): Vec3 {
          tuple(p)
          return [p[0] + step[0] * i, p[1] + step[1] * i, p[2] + step[2] * i]
        }
        if (part.kind === 'box' && tuple(part.size).some((x) => x <= 0)) throw Error('E_PIECE_SIZE')
        for (let i = 0; i < count; i++) {
          if (part.kind === 'box') frame.box(offset(part.at, i), part.size, m)
          else if (part.kind === 'beam') frame.beam(offset(part.from, i), offset(part.to, i), part.section, m)
          else throw Error('E_PIECE_KIND')
        }
      }
      const group = frame.build()
      root.add(group)
      const start = new T.Vector3(...from),
        end = new T.Vector3(...to),
        rates = [...spin] as Vec3
      const poseAt = (clock: DomainClock) => {
        const seconds = localSecondsOf(clock)
        const progress = progressOf(clock)
        return {
          position: new T.Vector3().lerpVectors(start, end, progress),
          rotation: new T.Euler(rates[0] * seconds, rates[1] * seconds, rates[2] * seconds, 'XYZ')
        }
      }
      function supportAt(clock: DomainClock, side: Side): RigidFrame {
        const { position, rotation } = poseAt(clock)
        // At a clamped translation boundary the derivative belongs to the
        // requested side. Rotation still uses the continuous source clock.
        const frame = clock.localFrame
        const last = clock.validFrames - 1
        const moving = last > 0 && (side === 'left' ? frame > 0 && frame <= last : frame >= 0 && frame < last)
        const velocity = moving
          ? end
              .clone()
              .sub(start)
              .multiplyScalar(clock.fps / last)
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
    return { root, setFrame }
  }
  return { setPieces }
}
