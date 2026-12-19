import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  compileDirectedAssembly,
  compileCameraWitness,
  DEFAULT_SHOT_AZIMUTH,
  readShotFraming,
  readCameraPlanningInput,
  type AssemblyCompileResult,
  type ObservedShotFraming
} from '@framegantry/compiler'
import { openCameraWitness, type CameraWitnessFrame, type CameraWitnessRequest } from '@framegantry/runtime'
import type { AssemblyDoc } from '@framegantry/schema'
import { ASSEMBLY_LIMITS, digestOf } from '@framegantry/schema'
import { resolveScale } from '@framegantry/authoring/internal'
import { selectMeasuredCameras, type CameraFact, type CameraFactObservation } from './camera-selection.ts'

type Shot = NonNullable<AssemblyDoc['camera']>['shots'][number]
const requiresFramingWitness = (shot: Shot) => {
  const lock = shot.view?.lock
  return (
    shot.scale?.maxCrop !== undefined ||
    (lock !== undefined && (!lock.position || !lock.direction || shot.scale?.framing !== undefined))
  )
}
type Fact = CameraFact & CameraWitnessRequest
type Candidate = {
  id: string
  azimuth: number
  penalty: number
  first: CameraWitnessFrame['position']
  last: CameraWitnessFrame['position']
  firstTarget: CameraWitnessFrame['target']
  lastTarget: CameraWitnessFrame['target']
  observations: CameraFactObservation[]
  evidence: CameraWitnessFrame[]
}

function observationState(observed: CameraWitnessFrame['observations'][number]): CameraFactObservation['state'] {
  return !observed ? 'unknown' : observed.clip !== 'inside' ? 'outside' : observed.visibility
}

function adoptedObservation(
  frame: CameraWitnessFrame | undefined,
  observation: CameraWitnessFrame['observations'][number],
  intended: { height?: number; maxCrop: number } | undefined
): CameraFactObservation['state'] {
  const state = observationState(observation)
  if (state !== 'visible' || intended === undefined) return state
  if (!frame || !observation?.subjectBounds || !observation.view) return 'unknown'
  const { height } = observation.viewport
  const projected = readShotFraming(observation.view.viewProjection, observation.subjectBounds)
  if (!projected?.depthFit || (intended.maxCrop === 0 ? !projected.fit : projected.crop > intended.maxCrop))
    return 'outside'
  if (intended.height !== undefined && Math.abs(projected.height - intended.height) > 1 / height) return 'outside'
  return 'visible'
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
  const distance = Math.max(
    Math.hypot(...a.last.map((x, i) => x - a.lastTarget[i]!)),
    Math.hypot(...b.first.map((x, i) => x - b.firstTarget[i]!))
  )
  return distance === 0 ? 0 : movement / distance
}

function observedProposal(
  frames: CameraWitnessFrame[],
  requests: ReturnType<typeof frameRequests>
): (Omit<ObservedShotFraming[number], 'from' | 'to'> & { angles: number[] }) | null {
  const bounds = new Map<string, { frame: number; center: CameraWitnessFrame['target'] }[]>()
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  let aspect = Infinity
  let referenceUp: CameraWitnessFrame['target'] | undefined
  for (const [i, frame] of frames.entries()) {
    for (const [k, observation] of frame.observations.entries()) {
      const geometry = observation?.subjectBounds
      const fact = requests[i]?.requests[k]
      if (!geometry || !fact || !observation.view || frame.frame !== requests[i]?.frame) continue
      const up = observation.view.referenceUp
      if (
        !up.every(Number.isFinite) ||
        !Math.hypot(...up) ||
        (referenceUp && up.some((value, axis) => value !== referenceUp![axis]))
      )
        return null
      referenceUp = up
      aspect = Math.min(aspect, observation.viewport.width / observation.viewport.height)
      const center: CameraWitnessFrame['target'] = [0, 0, 0]
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis]!, geometry.min[axis]!)
        max[axis] = Math.max(max[axis]!, geometry.max[axis]!)
        center[axis] = (geometry.min[axis]! + geometry.max[axis]!) / 2
      }
      const key = JSON.stringify(fact.ref)
      const samples = bounds.get(key) ?? []
      samples.push({ frame: frame.frame, center })
      bounds.set(key, samples)
    }
  }
  if (![...min, ...max, aspect].every(Number.isFinite) || aspect <= 0 || !referenceUp) return null
  // Choose the strongest observed horizontal travel. For a still subject,
  // prefer looking at its wider supported face rather than world origin.
  let dx = 0,
    dz = 0
  for (const samples of bounds.values()) {
    const first = samples[0]!,
      last = samples.at(-1)!
    const span = last.frame - first.frame
    if (!span) continue
    const x = (last.center[0] - first.center[0]) / span
    const z = (last.center[2] - first.center[2]) / span
    if (Math.hypot(x, z) > Math.hypot(dx, dz)) [dx, dz] = [x, z]
  }
  const width = max[0]! - min[0]!
  const length = max[2]! - min[2]!
  const center: CameraWitnessFrame['target'] = [
    (min[0]! + max[0]!) / 2,
    (min[1]! + max[1]!) / 2,
    (min[2]! + max[2]!) / 2
  ]
  const pilot = frames.find(({ frame }) => frame === requests.find(({ requests }) => requests.length)?.frame)
  if (!pilot) return null

  // Motion supplies the transverse view; otherwise use the widest supported
  // horizontal face. Keep the authored viewing hemisphere rather than using
  // the back of the subject as a loophole around a foreground obstacle.
  let nx = 0
  let nz = 0
  const speed = Math.hypot(dx, dz)
  if (speed > Math.max(width, length) * 1e-9) {
    nx = dz / speed
    nz = -dx / speed
  } else if (width >= length) nz = 1
  else nx = 1
  const px = pilot.position[0] - pilot.target[0]
  const pz = pilot.position[2] - pilot.target[2]
  const distance = Math.hypot(px, pz)
  if (!distance) return null
  if (px * nx + pz * nz < 0) {
    nx = -nx
    nz = -nz
  }
  const heading = Math.atan2(nx, nz)
  const crossExtent = Math.abs(nz) * width + Math.abs(nx) * length
  const standingHeight = max[1]! - min[1]!
  // A probe's baseline varies with real subject size and the authored
  // standoff; a small/flat subject is not promoted to a hard-coded angle.
  const extent = Math.max(crossExtent, standingHeight)
  if (extent <= 0) return null
  const opening = Math.atan2(2 * extent, distance)
  const degrees = (n: number) => (((n * 180) / Math.PI + 540) % 360) - 180
  return {
    center,
    halfExtents: [(max[0]! - min[0]!) / 2, (max[1]! - min[1]!) / 2, (max[2]! - min[2]!) / 2],
    aspect,
    referenceUp,
    angles: [heading - opening, heading + opening, heading].map(degrees)
  }
}

/** Additional seams can only separate already declared operations inside unlocked authored windows. */
function operationWindows(shots: readonly Shot[], operations: NonNullable<AssemblyDoc['operations']>) {
  let additional = ASSEMBLY_LIMITS.maxCameraShots - shots.length
  return shots.flatMap((shot) => {
    const eligible = operations
      .filter(({ trigger, state }) => trigger.frame >= shot.from && state.frame <= shot.to)
      .sort((a, b) => a.trigger.frame - b.trigger.frame || a.state.frame - b.state.frame)
    if (shot.view?.azimuth !== undefined || shot.view?.lock || shot.response || eligible.length < 2) return [shot]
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
export async function prepareDirectedAssembly(
  compiled: AssemblyCompileResult,
  revision?: { doc: AssemblyDoc; seams: readonly number[]; outputDir: string; carryFraming?: ObservedShotFraming }
): Promise<AssemblyCompileResult> {
  const original = readCameraPlanningInput(compiled)
  const doc = revision?.doc ?? original?.doc
  const camera = doc?.camera
  if (!original || !doc || !camera) {
    if (revision) throw new Error('E_NARRATION_EDIT: cannot recover the original admitted camera inputs')
    return compiled
  }
  const { options, resultInputs } = original
  const operations = doc.operations ?? []
  const framingRequested = camera.shots.some(requiresFramingWitness)
  if (!revision && !framingRequested && !operations.some(({ visible }) => visible.length > 0)) return compiled
  const { durationFrames, width, height } = doc.composition
  const authored = camera.shots
  const dir = join(compiled.outDir, 'director')
  mkdirSync(dir, { recursive: true })
  const run = mkdtempSync(join(dir, 'views-'))
  const receipt = (data: unknown) =>
    writeFileSync(join(run, 'camera-selection.json'), JSON.stringify(data, null, 2) + '\n')
  const refuse = (reason: string, detail: object): never => {
    receipt({ status: 'blocked', reason, ...detail })
    throw new Error('E_CAMERA_SELECTION: ' + reason + '; evidence ' + run)
  }

  const declaredBindings: CameraWitnessRequest[] = compiled.resolved.instances.flatMap((instance) =>
    Object.entries(instance.resultRefs ?? {}).flatMap(([name, ref]) =>
      resultInputs[instance.instancePath]?.[name]?.kind === 'screenProjection'
        ? [{ consumer: instance.instancePath, name, ref }]
        : []
    )
  )
  function subjectAt(shot: Shot, frame: number) {
    const source = new Set(
      compiled.interpretation.components
        .filter(({ instancePath, declaredPath }) => instancePath === shot.subject || declaredPath === shot.subject)
        .map(({ instancePath }) => instancePath)
    )
    if (source.size !== 1) return
    const available = (path: string) =>
      compiled.resolved.instances.some(
        (row) => row.instancePath === path && frame >= row.startFrame && frame < row.endFrame
      )
    const unique = new Map<string, CameraWitnessRequest>()
    for (const binding of declaredBindings)
      if (source.has(binding.ref.instancePath) && available(binding.ref.instancePath) && available(binding.consumer))
        unique.set(JSON.stringify(binding.ref), binding)
    if (unique.size === 1) return unique.values().next().value
  }
  const sameRef = (a: CameraWitnessRequest, b: CameraWitnessRequest) =>
    a.ref.instancePath === b.ref.instancePath &&
    a.ref.objectId === b.ref.objectId &&
    a.ref.resultName === b.ref.resultName
  function framingAt(shot: Shot | undefined, fact: Fact, observations: ObservedShotFraming | undefined) {
    if (!shot?.scale) return
    const surveyed = observations?.some(({ from, to }) => fact.frame >= from && fact.frame <= to)
    // A direction lock does not waive an explicitly required screen proportion.
    // The implicit scale default remains a distance estimate on unsurveyed views.
    if (!surveyed && shot.scale.framing === undefined && shot.scale.maxCrop === undefined) return
    const subject = subjectAt(shot, fact.frame)
    if (!subject || !sameRef(fact, subject)) return
    return {
      ...((surveyed && !shot.view?.lock?.position) || shot.scale.framing !== undefined
        ? { height: resolveScale(shot.scale, { fov: shot.view?.fov ?? 35, frameHeightPx: height }).framing }
        : {}),
      maxCrop: shot.scale.maxCrop ?? 0
    }
  }
  function constraintConflict(
    shot: Shot | undefined,
    fact: Fact,
    frame: CameraWitnessFrame | undefined,
    observation: CameraWitnessFrame['observations'][number],
    framing: ObservedShotFraming | undefined
  ) {
    if (!shot || (!shot.view?.lock && shot.scale?.maxCrop === undefined)) return
    const originalIndex = authored.findIndex(({ from, to }) => fact.frame >= from && fact.frame <= to)
    const pointer = '/camera/shots/' + originalIndex
    const expected = framingAt(shot, fact, framing)
    const projected =
      observation?.view && observation.subjectBounds
        ? readShotFraming(observation.view.viewProjection, observation.subjectBounds)
        : undefined
    return {
      frame: fact.frame,
      cameraSource: shot.view?.lock ? pointer + '/view/lock' : pointer + '/view',
      expectationSources: [
        ...(shot.scale?.framing === undefined ? [] : [pointer + '/scale/framing']),
        ...(shot.scale?.maxCrop === undefined ? [] : [pointer + '/scale/maxCrop']),
        { factId: fact.id, subject: fact.ref, consumer: fact.consumer }
      ],
      requested: {
        ...(shot.view?.lock ? { lock: shot.view.lock } : {}),
        ...(expected
          ? { maxCrop: expected.maxCrop, ...(expected.height === undefined ? {} : { framing: expected.height }) }
          : {}),
        visibility: 'visible'
      },
      measured: {
        position: frame?.position ?? null,
        target: frame?.target ?? null,
        framing: projected?.height ?? null,
        crop: projected?.crop ?? null,
        depthFit: projected?.depthFit ?? null,
        anchorClip: observation?.clip ?? null,
        visibility: observation?.visibility ?? 'unknown'
      }
    }
  }
  const facts: Fact[] = []
  const missing: Array<CameraFact & { reason: string }> = []
  for (const operation of operations) {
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
  // Partial locks must solve their free axis; locked proportion and crop need evidence.
  for (const shot of authored) {
    if (!requiresFramingWitness(shot)) continue
    const frame = Math.floor((shot.from + shot.to) / 2)
    const binding = subjectAt(shot, frame)
    if (!binding)
      return refuse('no unique certified draw geometry binding for required framing', { subject: shot.subject, frame })
    if (!facts.some((fact) => fact.frame === frame && sameRef(fact, binding)))
      facts.push({ ...binding, id: JSON.stringify(['declared-framing', shot.subject, frame]), frame })
  }
  if (missing.length || (!revision && !facts.length))
    refuse('required operation facts have no unique adopted-view binding', { missing })
  const fixedView = (shot: Shot) =>
    shot.view?.lock ? !!(shot.view.lock.position && shot.view.lock.direction) : shot.view?.azimuth !== undefined
  const lockedTrack = camera.plan || authored.every(fixedView)
  if (lockedTrack) {
    // The author controls the trajectory or chose each direction. Measure the
    // locked track itself, and never unlock a view to overcome a missing fact.
    const host = await openCameraWitness()
    try {
      const witness = await compileCameraWitness(
        doc,
        {
          ...options,
          outDir: join(run, 'locked-witness'),
          localPreviewInstance: undefined
        },
        revision?.carryFraming
      )
      const frames = frameRequests(
        revision?.seams[0] ?? facts[0]!.frame,
        revision?.seams.at(-1) ?? facts.at(-1)!.frame,
        facts
      )
      const missingSeams = (revision?.seams ?? []).filter((frame) => !frames.some((row) => row.frame === frame))
      const requests = [...frames, ...missingSeams.map((frame) => ({ frame, requests: [] }))].sort(
        (a, b) => a.frame - b.frame
      )
      const measured = await host.read(
        witness.artifact.entry,
        width,
        height,
        compiled.plan.thresholds.readinessTimeoutMs,
        requests
      )
      const rejected = requests.flatMap(({ frame, requests }, i) =>
        requests.flatMap((fact, j) => {
          const selected = measured[i]?.frame === frame ? measured[i] : undefined
          const shot = authored.find(({ from, to }) => frame >= from && frame <= to)
          const observation = selected?.observations[j] ?? null
          const state = adoptedObservation(selected, observation, framingAt(shot, fact, revision?.carryFraming))
          if (state === 'visible') return []
          const conflict = constraintConflict(shot, fact, selected, observation, revision?.carryFraming)
          return [{ ...fact, reason: state, ...(conflict ? { conflict } : {}) }]
        })
      )
      if (rejected.length)
        refuse('required operation facts conflict with the author-locked views', { rejected, measured })
      if (revision) {
        for (const frame of revision.seams) {
          const row = measured.find((row) => row.frame === frame)
          if (!row || !Number.isFinite(row.fov) || !row.position.every(Number.isFinite))
            refuse('cannot prove narration seam at frame ' + frame, { frame })
        }
        const adopted = await compileDirectedAssembly(
          doc,
          {
            ...options,
            outDir: revision.outputDir,
            localPreviewInstance: undefined
          },
          revision.carryFraming
        )
        receipt({ status: 'verified-narration-views', seams: revision.seams, measured })
        return adopted
      }
      receipt({ status: 'verified-author-lock', measured })
      return compiled
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('E_CAMERA_SELECTION:')) throw error
      return refuse('cannot observe required facts in the author-locked track', { detail: String(error) })
    } finally {
      await host.close()
    }
  }
  if (
    authored.some((shot, i) => !shot.scale || shot.from !== (i === 0 ? 0 : authored[i - 1]!.to + 1)) ||
    authored.at(-1)?.to !== durationFrames - 1
  )
    refuse('required operation facts need a complete, observable authored track', { facts })
  const shots = operationWindows(authored, operations)
  const windows = shots.map((shot) => {
    const required = facts.filter(({ frame }) => frame >= shot.from && frame <= shot.to)
    const center = Math.floor((shot.from + shot.to) / 2)
    const times = [...new Set(required.length ? required.map(({ frame }) => frame) : [center])]
    const subject = fixedView(shot)
      ? []
      : times.map((frame): Fact => {
          const binding = subjectAt(shot, frame)
          if (!binding)
            return refuse('no unique certified draw geometry binding for shot subject', {
              subject: shot.subject,
              frame
            })
          return { ...binding, id: JSON.stringify(['framing-only', shot.subject, frame]), frame }
        })
    const proof = [
      ...required,
      ...subject.filter((target) => !required.some((fact) => target.frame === fact.frame && sameRef(target, fact)))
    ]
    return {
      subject,
      required: proof,
      requests: frameRequests(shot.from, shot.to, proof),
      azimuths: [shot.view?.azimuth ?? DEFAULT_SHOT_AZIMUTH]
    }
  })
  const allFacts = windows.flatMap(({ required }) => required)
  const candidates = windows.map((): Candidate[] => [])
  const allRequests = windows.flatMap(({ requests }) => requests)
  const withCamera = (angles: readonly number[]): AssemblyDoc => ({
    ...doc,
    camera: { ...camera, shots: shots.map((s, i) => ({ ...s, view: { ...s.view, azimuth: angles[i] } })) }
  })
  const timeout = compiled.plan.thresholds.readinessTimeoutMs
  const host = await openCameraWitness()
  try {
    const generated: Array<ObservedShotFraming[number]> = []
    const geometryRequests = shots.map((shot, i) => {
      if (fixedView(shot)) return []
      const subject = windows[i]!.subject
      const samples = subject.flatMap((fact) =>
        [fact.frame - 1, fact.frame, fact.frame + 1]
          .filter((frame) => frame >= shot.from && frame <= shot.to)
          .flatMap((frame) => {
            const at = subjectAt(shot, frame)
            return at && sameRef(at, fact) ? [{ ...fact, ...at, frame }] : []
          })
      )
      return frameRequests(shot.from, shot.to, samples)
    })
    if (geometryRequests.some((rows) => rows.length)) {
      // A baseline witness locates the real registered draw geometry and is
      // never a selectable fallback when the geometry cannot be observed.
      const survey = await compileCameraWitness(
        doc,
        {
          ...options,
          outDir: join(run, 'subject-geometry'),
          localPreviewInstance: undefined
        },
        revision?.carryFraming
      )
      const measured = await host.read(survey.artifact.entry, width, height, timeout, geometryRequests.flat())
      let cursor = 0
      for (const [i, requests] of geometryRequests.entries()) {
        if (!requests.length) continue
        const proposal = observedProposal(measured.slice(cursor, cursor + requests.length), requests)
        cursor += requests.length
        if (!proposal)
          return refuse('no certified draw geometry for a required subject', {
            span: [shots[i]!.from, shots[i]!.to],
            required: windows[i]!.required
          })
        if (!shots[i]!.view?.lock) windows[i]!.azimuths = proposal.angles
        const { angles: _, ...range } = proposal
        generated.push({ from: shots[i]!.from, to: shots[i]!.to, ...range })
      }
    }
    const framing = [...generated, ...(revision?.carryFraming ?? [])]
    const count = Math.max(...windows.map((w) => w.azimuths.length))
    const conflicts: NonNullable<ReturnType<typeof constraintConflict>>[] = []
    for (let variant = 0; variant < count; variant++) {
      const angles = windows.map(({ azimuths }) => azimuths[variant] ?? azimuths[0]!)
      const witness = await compileCameraWitness(
        withCamera(angles),
        {
          ...options,
          outDir: join(run, 'candidate-' + variant),
          localPreviewInstance: undefined
        },
        framing
      )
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
          for (const [k, fact] of requested.requests.entries()) {
            const sample = row.observations[k]!
            const state = adoptedObservation(row, sample, framingAt(shots[i], fact, framing))
            observations.push({ id: fact.id, frame: fact.frame, state })
            if (state !== 'visible') {
              const conflict = constraintConflict(shots[i], fact, row, sample, framing)
              if (conflict) conflicts.push(conflict)
            }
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
          last: evidence.at(-1)!.position,
          firstTarget: evidence[0]!.target,
          lastTarget: evidence.at(-1)!.target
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
    if (!chosen.ok)
      return refuse('required operation facts conflict at frame ' + chosen.from, {
        ...chosen,
        ...(conflicts.length ? { conflicts } : {})
      })
    const adopted = chosen.best.candidates
    let expected = adopted.flatMap((candidate) => candidate.evidence)
    let verifyRequests = allRequests
    let selectedFraming = framing
    const durationAlternatives: Array<{ cut: readonly number[]; result: string; cost?: number }> = [
      { cut: shots.slice(1).map(({ from }) => from), result: 'operation boundaries', cost: chosen.best.penalty }
    ]
    const finalDoc = withCamera(adopted.map(({ azimuth }) => azimuth))
    const originalStarts = new Set(authored.map((s) => s.from))
    const final: Shot[] = []
    for (const step of finalDoc.camera!.shots) {
      const previous = final.at(-1)
      const frameGeometry = (frame: number) => {
        const sample = framing.find(({ from, to }) => frame >= from && frame <= to)
        return sample && [sample.center, sample.halfExtents, sample.aspect, sample.referenceUp]
      }
      const sameTarget = isDeepStrictEqual(frameGeometry(step.from), previous && frameGeometry(previous.to))
      if (!originalStarts.has(step.from) && previous?.view?.azimuth === step.view?.azimuth && sameTarget) {
        previous!.to = step.to
      } else final.push(step)
    }
    finalDoc.camera!.shots = final
    // In a gap between distinct authored operations, compare additional
    // feasible cut times in actual views. Hard author cuts and narration
    // seams are immutable. Equal measured costs keep the operation boundary.
    if (!revision && final.some(({ from }) => !originalStarts.has(from))) {
      const alternative = structuredClone(final)
      const mappedFraming = framing.map((row) => ({ ...row }))
      let changed = false
      for (let i = 1; i < alternative.length; i++) {
        const right = alternative[i]!,
          left = alternative[i - 1]!
        const originalCut = right.from
        if (originalStarts.has(originalCut) || left.view?.azimuth === undefined || right.view?.azimuth === undefined)
          continue
        const predecessor = operations
          .filter(({ state }) => state.frame >= left.from && state.frame < originalCut)
          .reduce((latest, { state }) => Math.max(latest, state.frame), left.from)
        const earliest = Math.max(predecessor + 1, left.from + 2)
        const middle = Math.floor((earliest + originalCut) / 2)
        if (middle >= originalCut) continue
        const earlierRange = mappedFraming.find(({ to }) => to === originalCut - 1)
        const laterRange = mappedFraming.find(({ from }) => from === originalCut)
        if (earlierRange) earlierRange.to = middle - 1
        if (laterRange) laterRange.from = middle
        left.to = middle - 1
        right.from = middle
        changed = true
      }
      if (changed) {
        const alternativeDoc = { ...finalDoc, camera: { ...finalDoc.camera!, shots: alternative } }
        const requests = alternative.flatMap(({ from, to }) =>
          frameRequests(
            from,
            to,
            allFacts.filter(({ frame }) => frame >= from && frame <= to)
          )
        )
        const witness = await compileCameraWitness(
          alternativeDoc,
          {
            ...options,
            localPreviewInstance: undefined,
            outDir: join(run, 'candidate-cut-window')
          },
          mappedFraming
        )
        const sampled = await host.read(witness.artifact.entry, width, height, timeout, requests)
        const of = (frames: CameraWitnessFrame[]) =>
          frames.map((frame) => ({
            penalty: frame.observations.reduce(
              (sum, item) =>
                item?.point
                  ? sum +
                    (item.point[0] / item.viewport.width - 0.5) ** 2 +
                    (item.point[1] / item.viewport.height - 0.5) ** 2
                  : sum,
              0
            ),
            position: frame.position,
            target: frame.target
          }))
        const measure = (frames: CameraWitnessFrame[], sequence: readonly Shot[]) => {
          const points = of(frames)
          let cost = points.reduce((sum, p) => sum + p.penalty, 0)
          for (const { from } of sequence.slice(1)) {
            const a = frames.findIndex(({ frame }) => frame === from - 1)
            const b = frames.findIndex(({ frame }) => frame === from)
            if (a < 0 || b < 0) return Infinity
            const before = points[a]!,
              after = points[b]!
            // Same relative-camera continuity choice used to select actual views.
            const previousFact = Math.max(
              -Infinity,
              ...facts.filter(({ frame }) => frame < from).map(({ frame }) => frame)
            )
            const nextFact = Math.min(Infinity, ...facts.filter(({ frame }) => frame >= from).map(({ frame }) => frame))
            const room = Math.max(1, Math.min(from - previousFact, nextFact - from + 1))
            const distance = Math.max(
              Math.hypot(...before.position.map((value, i) => value - before.target[i]!)),
              Math.hypot(...after.position.map((value, i) => value - after.target[i]!)),
              1
            )
            const transition = Math.hypot(...before.position.map((value, i) => value - after.position[i]!)) / distance
            cost += transition / room
          }
          return cost
        }
        const visible = requests.every(
          ({ frame, requests }, i) =>
            sampled[i]?.frame === frame &&
            requests.every(
              (fact, j) =>
                adoptedObservation(
                  sampled[i],
                  sampled[i]?.observations[j] ?? null,
                  framingAt(
                    alternative.find(({ from, to }) => frame >= from && frame <= to),
                    fact,
                    mappedFraming
                  )
                ) === 'visible'
            )
        )
        const candidateCost = visible ? measure(sampled, alternative) : Infinity
        const originalCost = measure(expected, final)
        durationAlternatives[0]!.cost = originalCost
        const wins = candidateCost < originalCost - 1e-12
        durationAlternatives.push({
          cut: alternative.slice(1).map(({ from }) => from),
          result: wins ? 'adopted' : visible ? 'greater or equal cost' : 'required fact not visible',
          ...(Number.isFinite(candidateCost) ? { cost: candidateCost } : {})
        })
        if (wins) {
          finalDoc.camera!.shots = alternative
          verifyRequests = requests
          expected = sampled
          selectedFraming = mappedFraming
        }
      }
    }
    const proof = await compileCameraWitness(
      finalDoc,
      {
        ...options,
        outDir: join(run, 'final-witness'),
        localPreviewInstance: undefined
      },
      selectedFraming
    )
    const finalEvidence = await host.read(proof.artifact.entry, width, height, timeout, verifyRequests)
    if (!isDeepStrictEqual(expected, finalEvidence))
      refuse('merged path did not reproduce the observed candidate views', { expected, finalEvidence })
    receipt({
      status: 'adopted',
      choices: finalDoc.camera!.shots.map(({ from, to, view }) => ({
        from,
        to,
        azimuth: view?.azimuth,
        locked: authored.some((s) => s.from === from && fixedView(s)),
        ...(view?.lock ? { lock: view.lock } : {})
      })),
      rejections: chosen.rejections,
      durationAlternatives,
      measured: finalEvidence
    })
    // The proof page is never captured: re-enter the existing SDK renderer with a normal sealed assembly.
    return await compileDirectedAssembly(
      finalDoc,
      {
        ...options,
        outDir:
          revision?.outputDir ??
          join(dir, 'adopted-' + digestOf([compiled.credentialDigest, finalDoc.camera, selectedFraming])),
        localPreviewInstance: undefined
      },
      selectedFraming
    )
  } finally {
    await host.close()
  }
}
