import { randomBytes } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodeCheckpointJson } from '@framegantry/authoring/internal'
import { digestOf, sha256Hex, type BuildArtifact, type RenderPlan } from '@framegantry/schema'
import type { VehicleCaptureClock } from '@framegantry/compiler'
import { vehiclePrefixIdentity, type VehicleRenderCheckpoint } from './vehicle-checkpoint.ts'

type Owner = { instancePath: string; startFrame: number; endFrame: number }
type Scope = { fps: number; instance: Owner; project: string; clock: VehicleCaptureClock | null }
type Capsule = {
  format: 'framegantry-vehicle-continuation/3'
  scope: Scope
  checkpoint: VehicleRenderCheckpoint
  capture: { credential: string; log: string }
}

const stamp = (state: VehicleRenderCheckpoint) => String(state.state.nextFrame).padStart(12, '0')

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
  const vehicleId = () => {
    // This is the declared input of the only currently eligible production adapter.
    // Do not assume the previous instance still builds the same physical owner.
    const asset = plan.assets.find(
      ({ componentId, logicalPath }) => componentId === 'shot.game-race' && logicalPath === 'assets/scene.json'
    )
    const file = asset && artifact.assetFiles.find(({ sha256 }) => sha256 === asset.sha256)
    if (!file) return undefined
    const bytes = readFileSync(file.diskPath)
    if (sha256Hex(bytes) !== asset!.sha256) return undefined
    const id: unknown = JSON.parse(bytes.toString('utf8'))?.game?.vehicle?.entity
    return typeof id === 'string' && id.length > 0 ? id : undefined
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
        const id = vehicleId()
        if (!id) return recovered
        for (const name of readdirSync(dir).sort().reverse()) {
          if (!/^\d{12}-[a-f0-9]{64}\.json$/.test(name) || Number(name.slice(0, 12)) > nextLimit) continue
          const path = join(dir, name)
          try {
            if (statSync(path).size > 64_000) continue
            const data = readFileSync(path)
            const wrapped = JSON.parse(data.toString('utf8')) as { body: string; digest: string }
            if (typeof wrapped.body !== 'string' || sha256Hex(wrapped.body) !== wrapped.digest) continue
            const entry = JSON.parse(wrapped.body) as Capsule
            const identity = vehiclePrefixIdentity(entry.checkpoint?.state)
            if (
              entry?.format === 'framegantry-vehicle-continuation/3' &&
              digestOf(entry.scope) === digestOf(scope) &&
              /^[a-f0-9]{64}$/.test(entry.capture?.credential) &&
              /^[a-f0-9]{64}$/.test(entry.capture?.log) &&
              entry.checkpoint?.owner?.instancePath === owner.instancePath &&
              entry.checkpoint.owner.objectId === id &&
              Number.isSafeInteger(entry.checkpoint.state?.nextFrame) &&
              stamp(entry.checkpoint) === name.slice(0, 12) &&
              entry.checkpoint.state.nextFrame > 0 &&
              identity &&
              !seen.has(identity) &&
              name === stamp(entry.checkpoint) + '-' + sha256Hex(identity) + '.json'
            ) {
              seen.add(identity)
              recovered.push(entry.checkpoint)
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
    seal(owner: Owner, checkpoint: VehicleRenderCheckpoint, log: string) {
      const scope = scopeFor(owner)
      const dir = folder(scope)
      const proof: Capsule = {
        format: 'framegantry-vehicle-continuation/3',
        scope,
        checkpoint: { ...checkpoint, state: Object.assign({}, checkpoint.state, { chase: null }) },
        capture: { credential, log: sha256Hex(log) }
      }
      const identity = vehiclePrefixIdentity(proof.checkpoint.state)
      if (!identity) throw new Error('E_DOMAIN_VEHICLE_CAPTURE: invalid sealed checkpoint')
      const body = encodeCheckpointJson(proof)
      const data = encodeCheckpointJson({ body, digest: sha256Hex(body) })
      mkdirSync(dir, { recursive: true })
      const part = join(dir, '.entry-' + randomBytes(12).toString('hex'))
      try {
        writeFileSync(part, data, { flag: 'wx', mode: 0o600 })
        try {
          linkSync(part, join(dir, stamp(checkpoint) + '-' + sha256Hex(identity) + '.json'))
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      } finally {
        rmSync(part, { force: true })
      }
    }
  }
}
