import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  compileDirectedAssembly,
  compileCameraWitness,
  DEFAULT_SHOT_AZIMUTH,
  readCameraPlanningInput,
  type AssemblyCompileResult
} from '@framegantry/compiler'
import { openCameraWitness, type CameraWitnessFrame, type CameraWitnessRequest } from '@framegantry/runtime'
import type { AssemblyDoc } from '@framegantry/schema'
import { ASSEMBLY_LIMITS, digestOf } from '@framegantry/schema'
import { selectMeasuredCameras, type CameraFact, type CameraFactObservation } from './camera-selection.ts'

type Shot = NonNullable<AssemblyDoc['camera']>['shots'][number]
type Fact = CameraFact & CameraWitnessRequest
type Candidate = {
  id: string
  azimuth: number
  penalty: number
  first: CameraWitnessFrame['position']
  last: CameraWitnessFrame['position']
  observations: CameraFactObservation[]
  evidence: CameraWitnessFrame[]
}

function observationState(observed: CameraWitnessFrame['observations'][number]): CameraFactObservation['state'] {
  return !observed ? 'unknown' : observed.clip !== 'inside' ? 'outside' : observed.visibility
}

function frameRequests(from: number, to: number, facts: readonly Fact[]) {
  const rows = new Map<number, Fact[]>([
    [from, []],
    [to, []]
  ])
  for (const fact of facts) {
    const list = rows.get(fact.frame) ?? []
    list.push(fact)
    rows.set(fact.frame, list)
  }
  return [...rows].sort(([a], [b]) => a - b).map(([frame, requests]) => ({ frame, requests }))
}

function positionCost(a: Candidate, b: Candidate): number {
  const movement = Math.hypot(...a.last.map((x, i) => x - b.first[i]!))
  const distance = Math.max(Math.hypot(...a.last), Math.hypot(...b.first))
  return distance === 0 ? 0 : movement / distance
}

function candidatesFor(shot: Shot, hasFacts: boolean) {
  if (shot.view?.azimuth !== undefined) return [shot.view.azimuth]
  // Use the same authored scale/elevation and the established viewing azimuth;
  // its mirror and the neutral axis are comparison views, not new camera locks.
  return hasFacts ? [DEFAULT_SHOT_AZIMUTH, -DEFAULT_SHOT_AZIMUTH, 0] : [DEFAULT_SHOT_AZIMUTH]
}

/** Additional seams can only separate already declared operations inside unlocked authored windows. */
function operationWindows(shots: readonly Shot[], operations: NonNullable<AssemblyDoc['operations']>) {
  let additional = ASSEMBLY_LIMITS.maxCameraShots - shots.length
  return shots.flatMap((shot) => {
    const eligible = operations
      .filter(({ trigger, state }) => trigger.frame >= shot.from && state.frame <= shot.to)
      .sort((a, b) => a.trigger.frame - b.trigger.frame || a.state.frame - b.state.frame)
    if (shot.view?.azimuth !== undefined || shot.response || eligible.length < 2) return [shot]
    const spans: Shot[] = []
    let from = shot.from
    let priorEnd = eligible[0]!.state.frame
    for (const operation of eligible.slice(1)) {
      const cut = operation.trigger.frame
      if (additional > 0 && cut > priorEnd && cut - from >= 2 && shot.to - cut >= 1) {
        spans.push({ ...shot, from, to: cut - 1 })
        from = cut
        additional--
      }
      priorEnd = Math.max(priorEnd, operation.state.frame)
    }
    spans.push({ ...shot, from })
    return spans
  })
}

/** Offline selection inside the existing SDK run. Never moves authored cut/response times. */
export async function prepareDirectedAssembly(compiled: AssemblyCompileResult): Promise<AssemblyCompileResult> {
  const original = readCameraPlanningInput(compiled)
  const camera = original?.doc.camera
  if (!original || !camera || camera.plan || !camera.shots.some((shot) => shot.view?.azimuth === undefined))
    return compiled
  const { doc, options, resultInputs } = original
  const { durationFrames, width, height } = doc.composition
  const authored = camera.shots
  const dir = join(compiled.outDir, 'director')
  mkdirSync(dir, { recursive: true })
  const run = mkdtempSync(join(dir, 'views-'))
  const receipt = (data: unknown) =>
    writeFileSync(join(run, 'camera-selection.json'), JSON.stringify(data, null, 2) + '\n')
  if (
    authored.some((shot, i) => !shot.scale || shot.from !== (i === 0 ? 0 : authored[i - 1]!.to + 1)) ||
    authored.at(-1)?.to !== durationFrames - 1
  ) {
    receipt({ status: 'unavailable', reason: 'requires a complete authored shot track and scale references' })
    return compiled
  }

  const declaredBindings: CameraWitnessRequest[] = compiled.resolved.instances.flatMap((instance) =>
    Object.entries(instance.resultRefs ?? {}).flatMap(([name, ref]) =>
      resultInputs[instance.instancePath]?.[name]?.kind === 'screenProjection'
        ? [{ consumer: instance.instancePath, name, ref }]
        : []
    )
  )
  const facts: Fact[] = []
  const missing: Array<CameraFact & { reason: string }> = []
  for (const operation of doc.operations ?? []) {
    for (const visible of new Set(operation.visible)) {
      const id = JSON.stringify([operation.id, visible])
      const frame = operation.state.frame
      const paths = new Set(
        compiled.interpretation.components
          .filter(({ instancePath, declaredPath }) => instancePath === visible || declaredPath === visible)
          .map(({ instancePath }) => instancePath)
      )
      const matches = declaredBindings.filter(
        ({ ref, consumer }) =>
          paths.size === 1 &&
          paths.has(ref.instancePath) &&
          compiled.resolved.instances.some(
            (instance) =>
              instance.instancePath === consumer && frame >= instance.startFrame && frame < instance.endFrame
          )
      )
      if (matches.length !== 1) {
        missing.push({
          id,
          frame,
          reason: matches.length ? 'ambiguous adopted-view binding' : 'missing adopted-view binding'
        })
        continue
      }
      facts.push({ id, frame, ...matches[0]! })
    }
  }
  if (missing.length || !facts.length) {
    receipt({ status: 'unavailable', reason: 'not all required operation facts have one observable source', missing })
    return compiled
  }
  const shots = operationWindows(authored, doc.operations ?? [])
  const windows = shots.map((shot) => {
    const required = facts.filter(({ frame }) => frame >= shot.from && frame <= shot.to)
    return {
      required,
      requests: frameRequests(shot.from, shot.to, required),
      azimuths: candidatesFor(shot, required.length > 0)
    }
  })
  const candidates = windows.map((): Candidate[] => [])
  const allRequests = windows.flatMap(({ requests }) => requests)
  const withCamera = (angles: readonly number[]): AssemblyDoc => ({
    ...doc,
    camera: { ...camera, shots: shots.map((s, i) => ({ ...s, view: { ...s.view, azimuth: angles[i] } })) }
  })
  const timeout = compiled.plan.thresholds.readinessTimeoutMs
  const host = await openCameraWitness()
  try {
    const count = Math.max(...windows.map((w) => w.azimuths.length))
    for (let variant = 0; variant < count; variant++) {
      const angles = windows.map(({ azimuths }) => azimuths[variant] ?? azimuths[0]!)
      const witness = await compileCameraWitness(withCamera(angles), {
        ...options,
        outDir: join(run, 'candidate-' + variant),
        localPreviewInstance: undefined
      })
      const frames = await host.read(witness.artifact.entry, width, height, timeout, allRequests)
      let cursor = 0
      for (const [i, { requests, azimuths }] of windows.entries()) {
        const evidence = frames.slice(cursor, cursor + requests.length)
        cursor += requests.length
        const azimuth = azimuths[variant]
        if (azimuth === undefined) continue
        let penalty = 0
        const observations: CameraFactObservation[] = []
        for (const [j, row] of evidence.entries()) {
          const requested = requests[j]!
          if (row.frame !== requested.frame || row.observations.length !== requested.requests.length)
            throw new Error('E_CAMERA_WITNESS: source frame or request changed during observation')
          for (const [k, { id, frame }] of requested.requests.entries()) {
            const sample = row.observations[k]!
            const state = observationState(sample)
            observations.push({ id, frame, state })
            if (state === 'visible' && sample?.point) {
              const x = sample.point[0] / sample.viewport.width - 0.5
              const y = sample.point[1] / sample.viewport.height - 0.5
              penalty += x * x + y * y
            }
          }
        }
        candidates[i]!.push({
          id: String(azimuth),
          azimuth,
          penalty,
          observations,
          evidence,
          first: evidence[0]!.position,
          last: evidence.at(-1)!.position
        })
      }
    }
    const chosen = selectMeasuredCameras(
      shots.map((shot, i) => ({
        span: [shot.from, shot.to + 1],
        required: windows[i]!.required,
        candidates: candidates[i]!,
        ...(shot.view?.azimuth === undefined ? {} : { lockedId: String(shot.view.azimuth) })
      })),
      positionCost
    )
    if (!chosen.ok) {
      receipt({ status: 'blocked', ...chosen })
      throw new Error(
        'E_CAMERA_SELECTION: required operation facts conflict at frame ' + chosen.from + '; evidence ' + run
      )
    }
    const adopted = chosen.best.candidates
    const expected = adopted.flatMap((candidate) => candidate.evidence)
    const finalDoc = withCamera(adopted.map(({ azimuth }) => azimuth))
    const originalStarts = new Set(authored.map((s) => s.from))
    const final: Shot[] = []
    for (const step of finalDoc.camera!.shots) {
      const previous = final.at(-1)
      if (!originalStarts.has(step.from) && previous?.view?.azimuth === step.view?.azimuth) {
        previous!.to = step.to
      } else final.push(step)
    }
    finalDoc.camera!.shots = final
    const proof = await compileCameraWitness(finalDoc, {
      ...options,
      outDir: join(run, 'final-witness'),
      localPreviewInstance: undefined
    })
    const finalEvidence = await host.read(proof.artifact.entry, width, height, timeout, allRequests)
    if (!isDeepStrictEqual(expected, finalEvidence)) {
      receipt({ status: 'blocked', reason: 'merged path changed an adopted view', expected, finalEvidence })
      throw new Error('E_CAMERA_SELECTION: merged path did not reproduce the observed candidate views')
    }
    receipt({
      status: 'adopted',
      choices: final.map(({ from, to, view }) => ({
        from,
        to,
        azimuth: view?.azimuth,
        locked: authored.some((s) => s.from === from && s.view?.azimuth !== undefined)
      })),
      rejections: chosen.rejections,
      measured: finalEvidence
    })
    // The proof page is never captured: re-enter the existing SDK renderer with a normal sealed assembly.
    return await compileDirectedAssembly(finalDoc, {
      ...options,
      outDir: join(dir, 'adopted-' + digestOf([compiled.credentialDigest, finalDoc.camera])),
      localPreviewInstance: undefined
    })
  } finally {
    await host.close()
  }
}
