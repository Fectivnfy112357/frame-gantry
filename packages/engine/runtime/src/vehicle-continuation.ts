import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
  type BigIntStats
} from 'node:fs'
import { join } from 'node:path'
import { encodeCheckpointJson } from '@framegantry/authoring/internal'
import {
  hasViewTraceShape,
  readViewTrace,
  vehicleChaseView,
  VEHICLE_VIEW_VERSION,
  VIEW_TRACE_MAX_BASE64,
  type ViewBasis,
  type ViewTrace
} from '@framegantry/scene3d/internal'
import { digestOf, sha256Hex, type BuildArtifact, type RenderPlan } from '@framegantry/schema'
import type { VehicleCaptureClock } from '@framegantry/compiler'
import { vehiclePrefixIdentity, type VehicleRenderCheckpoint } from './vehicle-checkpoint.ts'

type Owner = { instancePath: string; startFrame: number; endFrame: number }
const CAPSULE_FORMAT = 'framegantry-vehicle-continuation/5'
const CAPSULE_BYTES = 64_000
const TRACE_BYTES = VIEW_TRACE_MAX_BASE64 + 1_024
// Total optional world-track and view evidence per owned run directory.
const DERIVED_BYTES = 48 * 1_024 * 1_024
const TRACE_KIND = 'vehicle-root-segment/1'
const CAPSULE_NAME = /^\d{12}-[a-f0-9]{64}\.json$/
const DERIVED_FS_OPERATIONS = new Set([
  'open',
  'close',
  'lstat',
  'fstat',
  'scandir',
  'readdir',
  'read',
  'write',
  'rename',
  'unlink',
  'rmdir',
  'rm'
])
function optionalDerived(channel: 'view' | 'trace', write: () => void) {
  try {
    write()
  } catch (error) {
    // Kernel failures from this optional side effect are not delivery
    // failures. A malformed program value or an internal invariant still is.
    const io = error as NodeJS.ErrnoException | null
    if (
      !(io instanceof Error) ||
      typeof io.errno !== 'number' ||
      !io.code ||
      !io.syscall ||
      !DERIVED_FS_OPERATIONS.has(io.syscall)
    )
      throw error
    console.warn('__framegantry:vehicle-derived-cache ' + channel + ' not stored (' + io.code + ')')
  }
}

type Scope = { fps: number; instance: Owner; project: string; clock: VehicleCaptureClock | null }
type Capsule = {
  format: typeof CAPSULE_FORMAT
  scope: Scope
  checkpoint: VehicleRenderCheckpoint
  capture: { credential: string; log: string }
}

type Snapshot<T> = { fingerprint: string; entry?: T }
type Reader<T> = (path: string) => Snapshot<T> | undefined

const fileFingerprint = (file: BigIntStats) => [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':')
const cacheReadFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
function hashedSnapshot<T>(
  path: string,
  limit: number,
  accept: (value: unknown) => T | undefined
): Snapshot<T> | undefined {
  let pathStat: BigIntStats
  let fd: number
  try {
    // Never follow a symlink or read a special entry. The opened descriptor
    // must still own the regular inode observed above, even on a racing path.
    pathStat = lstatSync(path, { bigint: true })
    if (!pathStat.isFile() || pathStat.size > BigInt(limit)) return { fingerprint: fileFingerprint(pathStat) }
    fd = openSync(path, cacheReadFlags)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  try {
    const file = fstatSync(fd, { bigint: true })
    if (!file.isFile() || file.dev !== pathStat.dev || file.ino !== pathStat.ino) return
    const fingerprint = fileFingerprint(file)
    if (file.size > BigInt(limit)) return { fingerprint }
    // Bound the actual descriptor read, including a corrupt file that
    // grows after the stat. A rename cannot affect this opened inode.
    const bytes = Buffer.allocUnsafe(Number(file.size) + 1)
    let count = 0
    while (count < bytes.length) {
      const n = readSync(fd, bytes, count, bytes.length - count, null)
      if (!n) break
      count += n
    }
    if (count !== bytes.length - 1) return { fingerprint }
    let body: unknown
    try {
      const wrapped = JSON.parse(bytes.toString('utf8', 0, count)) as { body?: unknown; digest?: unknown } | null
      if (typeof wrapped?.body !== 'string' || sha256Hex(wrapped.body) !== wrapped.digest) return { fingerprint }
      body = JSON.parse(wrapped.body)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      return { fingerprint }
    }
    const entry = accept(body)
    return { fingerprint, ...(entry === undefined ? {} : { entry }) }
  } finally {
    closeSync(fd)
  }
}
function envelope(value: unknown) {
  const body = encodeCheckpointJson(value)
  return Buffer.from(encodeCheckpointJson({ body, digest: sha256Hex(body) }))
}
const checkpointName = (state: VehicleRenderCheckpoint['state']) => {
  const identity = vehiclePrefixIdentity(state)
  if (identity) return String(state.nextFrame).padStart(12, '0') + '-' + sha256Hex(identity) + '.json'
}
function capsuleReader(name: string, scope: Scope, ownerId: string): Reader<Capsule> {
  return (path) =>
    hashedSnapshot(path, CAPSULE_BYTES, (raw) => {
      const entry = raw as Capsule
      if (
        entry?.format === CAPSULE_FORMAT &&
        entry.scope &&
        entry.checkpoint?.state &&
        digestOf(entry.scope) === digestOf(scope) &&
        /^[a-f0-9]{64}$/.test(entry.capture?.credential) &&
        /^[a-f0-9]{64}$/.test(entry.capture?.log) &&
        entry.checkpoint?.owner?.instancePath === scope.instance.instancePath &&
        entry.checkpoint.owner.objectId === ownerId &&
        !entry.checkpoint.state.chase &&
        !entry.checkpoint.state.viewTrace &&
        checkpointName(entry.checkpoint.state) === name
      )
        return entry
    })
}

type TraceRecord = { kind: typeof TRACE_KIND; name: string; parent: string | null; trace: ViewTrace }
function traceReader(name: string, validateRows = true): Reader<TraceRecord> {
  const nextFrame = Number(name.slice(0, 12))
  return (path) =>
    hashedSnapshot(path, TRACE_BYTES, (raw) => {
      const row = raw as TraceRecord
      if (
        row?.kind === TRACE_KIND &&
        row.name === name &&
        hasViewTraceShape(row.trace, nextFrame) &&
        (row.trace.from === 0
          ? row.parent === null
          : typeof row.parent === 'string' &&
            CAPSULE_NAME.test(row.parent) &&
            Number(row.parent.slice(0, 12)) === row.trace.from) &&
        (!validateRows || readViewTrace(row.trace, nextFrame))
      )
        return row
    })
}

const traceFile = (name: string) => name + '.trace'
const viewFile = (name: string) => name + '.view'
function roomForDerived(dir: string, bytes: number) {
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.trace') && !file.endsWith('.view')) continue
    try {
      const item = lstatSync(join(dir, file))
      if (item.isFile()) bytes += item.size
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (bytes > DERIVED_BYTES) return false
  }
  return bytes <= DERIVED_BYTES
}
function readChase(dir: string, name: string, damping: number): ViewBasis | undefined {
  const rec = hashedSnapshot(join(dir, viewFile(name)), CAPSULE_BYTES, (raw) => {
    const value = raw as { name: string; version: string; basis: ViewBasis }
    if (value?.name === name && value.version === VEHICLE_VIEW_VERSION && value.basis?.damping === damping) {
      const camera = vehicleChaseView({ damping, distance: 0, height: 0, lookAhead: 0 }, value.basis)
      if (camera.compatible) return camera.checkpoint() ?? undefined
    }
  })
  return rec?.entry
}
function rebuildView(
  dir: string,
  name: string,
  scope: Scope,
  ownerId: string,
  source: string,
  damping: number,
  memo: Map<string, ViewBasis | null>
): ViewBasis | undefined {
  const chain: Array<{ id: string; fingerprint: string }> = []
  let previous: string | null = name
  let total = 0
  // Walk decreasing frame ranges. Each link must belong to an independently
  // integrity-checked physical prefix of this same installed world's producer.
  // During the backward walk we only need chain metadata and the descriptor
  // fingerprint. Decode each unchanged payload once, in forward order.
  for (; previous && !memo.get(previous);) {
    const proof = capsuleReader(previous, scope, ownerId)(join(dir, previous))?.entry
    const snapshot: Snapshot<TraceRecord> | undefined = traceReader(previous, false)(join(dir, traceFile(previous)))
    const row: TraceRecord | undefined = snapshot?.entry
    if (
      !proof ||
      proof.checkpoint.state.source !== source ||
      !snapshot ||
      !row ||
      (total += row.trace.data.length) > DERIVED_BYTES
    )
      return undefined
    chain.push({ id: previous, fingerprint: snapshot.fingerprint })
    previous = row.parent
  }
  const chase = vehicleChaseView(
    { damping, distance: 0, height: 0, lookAhead: 0 },
    previous ? memo.get(previous) : null
  )
  for (const { id, fingerprint } of chain.reverse()) {
    const snapshot = traceReader(id, false)(join(dir, traceFile(id)))
    const row = snapshot?.entry
    if (!row || snapshot.fingerprint !== fingerprint) return undefined
    const actual = readViewTrace(row.trace, Number(id.slice(0, 12)))
    if (!actual) return undefined
    chase.append(actual)
    memo.set(id, chase.checkpoint())
  }
  return chase.checkpoint() ?? undefined
}

function linkOnce(from: string, to: string) {
  try {
    linkSync(from, to)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    return false
  }
}

function publishCapsule<T>(dir: string, name: string, part: string, snapshot: Reader<T>) {
  const target = join(dir, name)
  if (linkOnce(part, target)) return
  const existing = snapshot(target)
  if (existing?.entry) return
  if (!existing) {
    linkOnce(part, target)
    return
  }
  // Election is per damaged inode, not per attempt. All concurrent helpers
  // promote the same immutable healthy inode. A writer that stops after
  // election can be completed by the next writer; there is no stale lock.
  const elected = join(dir, '.repair-' + sha256Hex([name, existing.fingerprint].join(':')))
  linkOnce(part, elected)
  const staged = part + '.replacement'
  try {
    try {
      linkSync(elected, staged)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && snapshot(target)?.entry) return
      throw error
    }
    if (!snapshot(staged)?.entry) throw new Error('E_DOMAIN_VEHICLE_CAPTURE: invalid elected checkpoint')
    const latest = snapshot(target)
    if (latest?.entry) return
    if (!latest) {
      linkOnce(staged, target)
      return
    }
    if (latest.fingerprint === existing.fingerprint) renameSync(staged, target)
  } finally {
    rmSync(staged, { force: true })
    if (snapshot(target)?.entry) rmSync(elected, { force: true })
  }
}

/** A sealed current-format physical result is separate from captured PNGs and
 * views. It can seed a new capture but never admits an old image or event tail. */
export function vehicleContinuation(
  outDir: string,
  plan: RenderPlan,
  artifact: BuildArtifact,
  credential: string,
  clock?: VehicleCaptureClock
) {
  const scopeFor = (owner: Owner): Scope => ({
    project: plan.compositionId,
    fps: plan.fps,
    instance: { instancePath: owner.instancePath, startFrame: owner.startFrame, endFrame: owner.endFrame },
    clock: clock?.instancePath === owner.instancePath ? clock : null
  })
  const folder = (scope: Scope) => join(outDir, '.vehicle-continuation', digestOf(scope))
  const vehicleView = () => {
    // This is the declared input of the only currently eligible production adapter.
    // Do not assume the previous instance still builds the same physical owner.
    const asset = plan.assets.find(
      ({ componentId, logicalPath }) => componentId === 'shot.game-race' && logicalPath === 'assets/scene.json'
    )
    const file = asset && artifact.assetFiles.find(({ sha256 }) => sha256 === asset.sha256)
    if (!file) return undefined
    const bytes = readFileSync(file.diskPath)
    if (sha256Hex(bytes) !== asset!.sha256) return undefined
    const game = JSON.parse(bytes.toString('utf8'))?.game
    const id: unknown = game?.vehicle?.entity
    const damping: unknown = game?.camera?.damping
    if (typeof id === 'string' && id.length > 0)
      return { id, damping: typeof damping === 'number' && damping >= 0 && damping <= 1 ? damping : null }
  }
  return {
    before(owner: Owner, absoluteFrame: number) {
      const nextLimit = absoluteFrame - owner.startFrame
      const recovered: VehicleRenderCheckpoint[] = []
      const seen = new Set<string>()
      if (nextLimit < 1) return recovered
      const scope = scopeFor(owner)
      const dir = folder(scope)
      try {
        const view = vehicleView()
        if (!view) return recovered
        const { id, damping } = view
        const bases = new Map<string, ViewBasis | null>()
        for (const name of readdirSync(dir).sort().reverse()) {
          if (!CAPSULE_NAME.test(name) || Number(name.slice(0, 12)) > nextLimit) continue
          try {
            const entry = capsuleReader(name, scope, id)(join(dir, name))?.entry
            const identity = vehiclePrefixIdentity(entry?.checkpoint.state)
            if (entry && identity && !seen.has(identity)) {
              let chase: ViewBasis | undefined
              if (damping !== null && damping > 0) {
                try {
                  chase =
                    readChase(dir, name, damping) ??
                    rebuildView(dir, name, scope, id, entry.checkpoint.state.source, damping, bases)
                } catch {
                  // View evidence never invalidates the actual physical capsule.
                }
                if (!chase) continue
              }
              seen.add(identity)
              recovered.push({ ...entry.checkpoint, state: { ...entry.checkpoint.state, chase: chase ?? null } })
            }
            if (recovered.length >= 20) break
          } catch {
            // Damage invalidates only this capsule; a prior checkpoint or cold solve is valid.
          }
        }
      } catch {
        // No current proof is available. The scene solver must reconstruct from the beginning.
      }
      return recovered
    },
    seal(
      owner: Owner,
      checkpoint: VehicleRenderCheckpoint,
      log: string,
      adopted?: VehicleRenderCheckpoint['state'] | null
    ) {
      const scope = scopeFor(owner)
      const dir = folder(scope)
      const name = checkpointName(checkpoint.state)
      if (!name) throw new Error('E_DOMAIN_VEHICLE_CAPTURE: invalid sealed checkpoint')
      const { chase, viewTrace: trace, ...physical } = checkpoint.state
      const proof: Capsule = {
        format: CAPSULE_FORMAT,
        scope,
        checkpoint: { ...checkpoint, state: physical },
        capture: { credential, log: sha256Hex(log) }
      }
      const data = envelope(proof)
      if (data.byteLength > CAPSULE_BYTES) return
      mkdirSync(dir, { recursive: true })
      function publish<T>(filename: string, bytes: Buffer, reader: Reader<T>) {
        const part = join(dir, '.entry-' + randomBytes(12).toString('hex'))
        try {
          writeFileSync(part, bytes, { flag: 'wx', mode: 0o600 })
          publishCapsule(dir, filename, part, reader)
        } finally {
          rmSync(part, { force: true })
        }
      }
      const current = capsuleReader(name, scope, checkpoint.owner.objectId)
      const path = join(dir, name)
      let elected = current(path)?.entry
      if (!elected) {
        publish(name, data, current)
        elected = current(path)?.entry
      }
      // The filename identifies the physical input/event prefix, not its
      // computed state. A co-writer cannot silently pair its view/trace with a
      // different physical result that won the same name.
      if (elected) {
        const prior = elected.checkpoint.state.motion
        const next = physical.motion
        const keys = Object.keys(prior ?? {})
        if (
          (prior === undefined) !== (next === undefined) ||
          keys.length !== Object.keys(next ?? {}).length ||
          keys.some((key) => !Object.hasOwn(next!, key) || !Object.is(prior![key], next![key]))
        )
          throw new Error('E_GAME_WINDOW_CHECKPOINT_CONFLICT: disagreeing physical results at ' + physical.nextFrame)
      }

      // The mutable latest chase seed is a separate, bounded cache entry;
      // replacing it cannot overwrite the physical state or root samples.
      function replaceDerived(file: string, bytes: Buffer) {
        const part = file + '-' + randomBytes(12).toString('hex')
        try {
          writeFileSync(part, bytes, { flag: 'wx', mode: 0o600 })
          renameSync(part, file)
        } finally {
          rmSync(part, { force: true })
        }
      }
      optionalDerived('view', () => {
        if (
          chase &&
          vehicleChaseView({ damping: chase.damping, distance: 0, height: 0, lookAhead: 0 }, chase).checkpoint()
        ) {
          const bytes = envelope({ name, version: VEHICLE_VIEW_VERSION, basis: chase })
          const file = join(dir, viewFile(name))
          if (
            bytes.length <= CAPSULE_BYTES &&
            (readChase(dir, name, chase.damping) || roomForDerived(dir, bytes.length))
          ) {
            replaceDerived(file, bytes)
          }
        }
      })
      optionalDerived('trace', () => {
        const parent = adopted ? checkpointName(adopted) : null
        if (
          trace &&
          trace.from === (adopted?.nextFrame ?? 0) &&
          parent !== undefined &&
          readViewTrace(trace, physical.nextFrame)
        ) {
          const bytes = envelope({ kind: TRACE_KIND, name, parent, trace } satisfies TraceRecord)
          const filename = traceFile(name)
          if (bytes.length <= TRACE_BYTES) {
            const reader = traceReader(name)
            const existing = reader(join(dir, filename))?.entry
            // Use the same atomic replace as the view seed. Derived data
            // is dispensable, not a participant in physical repair election.
            if ((!existing || trace.from < existing.trace.from) && roomForDerived(dir, bytes.length))
              replaceDerived(join(dir, filename), bytes)
          }
        }
      })
    }
  }
}
