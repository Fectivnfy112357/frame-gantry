import { createHash } from 'node:crypto'
import {
  createReadStream,
  constants,
  copyFileSync,
  mkdirSync,
  readSync,
  writeSync,
  closeSync,
  openSync,
  statSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdtempSync,
  rmSync
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import {
  compileAssembly,
  DEFAULT_SHOT_AZIMUTH,
  compileDirectedAssembly,
  readCameraPlanningInput,
  readAdoptedFraming,
  type ObservedShotFraming,
  type AssemblyCompileResult
} from '@framegantry/compiler'
import { scanFrames } from '@framegantry/runtime'
import {
  encodeFrames,
  prepareFixedAudio,
  mustRun,
  probeMedia,
  frameBoundary,
  frameAtOrAfterBoundary,
  mediaRate,
  type MixTrackInput
} from '@framegantry/postprocess'
import {
  ASSEMBLY_LIMITS,
  digestOf,
  OUTPUT_SAMPLE_RATE,
  readCaptureCredential,
  type AssemblyDoc
} from '@framegantry/schema'

type Camera = NonNullable<AssemblyDoc['camera']>

/** A single edit against an SDK render receipt. Cue starts are project frame numbers. */
export interface NarrationEdit {
  previous: string
  before: { readonly at: number; readonly asset: string }
  after: { readonly at: number; readonly asset: string }
  released?: 'silence'
}

type Baseline = {
  format: 'framegantry-narration-base/2'
  movieSha256: string
  decodedStreams: string
  contactTracks: Array<{ track: MixTrackInput; digest: string }>
  directed: boolean
  framesDir: string
  docDigest: string
  qualityDigest: string
  credentialDigest: string
  admittedDigest: string
  masterDigest: string
  camera: Camera
  framing?: ObservedShotFraming
  frameHashes: readonly string[]
}

const bytesPerSample = 4 // two channels of signed PCM16

export function refuseNarration(reason: string): never {
  throw new Error('E_NARRATION_EDIT: ' + reason)
}

export async function hashNarrationSource(path: string) {
  if (!statSync(path).isFile()) refuseNarration('cue or soundtrack is not a local file')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function admittedDigest(compiled: AssemblyCompileResult) {
  const sealed = readCaptureCredential(compiled.artifact)?.sealed
  if (!sealed) return undefined
  // Different output folders do not change the admitted project closure.
  const { hostHtmlDigest: _, ...inputs } = sealed
  return digestOf(inputs)
}

function localRelative(root: string, path: string) {
  const rel = relative(root, path)
  return rel && !rel.split('/').includes('..') ? rel : undefined
}

async function decodedFilmIdentity(path: string, plan: AssemblyCompileResult['plan'], timeoutMs: number) {
  const probe = await probeMedia(path)
  const picture = probe.streams.find((s) => s.codecType === 'video')
  const audio = probe.streams.find((s) => s.codecType === 'audio')
  const rate = picture?.avgFrameRate?.split('/').map(Number)
  if (
    probe.streams.length !== 2 ||
    !picture ||
    !rate ||
    rate.length !== 2 ||
    !rate.every(Number.isSafeInteger) ||
    rate[1]! <= 0 ||
    rate[0] !== plan.fps * rate[1]! ||
    picture.width !== plan.compositionWidth ||
    picture.height !== plan.compositionHeight ||
    picture.nbFrames !== plan.durationFrames ||
    !audio ||
    audio.channels !== 2 ||
    audio.sampleRate !== OUTPUT_SAMPLE_RATE
  )
    refuseNarration('previous decoded film does not match the plan and stereo audio')
  const hash = await mustRun(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-i',
      path,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0',
      '-c:v',
      'rawvideo',
      '-threads:v',
      '1',
      '-c:a',
      'pcm_s16le',
      '-f',
      'streamhash',
      '-hash',
      'sha256',
      'pipe:1'
    ],
    { timeoutMs }
  )
  const streams = hash.stdout.trim().split('\n')
  if (
    streams.length !== 2 ||
    !/^0,v,SHA256=[0-9a-f]{64}$/.test(streams[0]!) ||
    !/^1,a,SHA256=[0-9a-f]{64}$/.test(streams[1]!)
  )
    refuseNarration('previous movie did not produce complete decoded stream evidence')
  return streams.join('\n')
}

function preservedLock(authored: Camera['shots'][number], adopted: Camera['shots'][number]) {
  if (digestOf(authored) === digestOf(adopted)) return true
  // The regular director can solve an omitted azimuth on an otherwise locked
  // response window. That already-observed direction must survive this edit,
  // but it isn't a change to the authored lock or its response fields.
  if (!authored.response || authored.view?.azimuth !== undefined || !Number.isFinite(adopted.view?.azimuth))
    return false
  const { azimuth: _, ...view } = adopted.view!
  const authoredView = authored.view !== undefined || Object.keys(view).length > 0 ? view : undefined
  return digestOf({ ...adopted, view: authoredView }) === digestOf(authored)
}

export function hasNarrationLocks(compiled: AssemblyCompileResult) {
  const shots = compiled.doc.camera?.shots
  if (!shots || compiled.doc.camera?.plan) return false
  const locked = (shot: Camera['shots'][number]) => shot.view?.azimuth !== undefined || !!shot.response
  const first = shots.findIndex(locked)
  let last = shots.length - 1
  while (last > first && !locked(shots[last]!)) last--
  return first >= 0 && last > first + 1 && shots.slice(first + 1, last).some((shot) => !locked(shot))
}

export async function rememberNarrationBaseline(
  original: AssemblyCompileResult,
  selected: AssemblyCompileResult,
  masterDigest: string,
  frameHashes: readonly string[],
  framesDir: string,
  movie: string,
  contactTracks: readonly MixTrackInput[]
) {
  const admission = admittedDigest(original)
  if (!admission || !selected.doc.camera || frameHashes.length !== original.plan.durationFrames) return
  const out = original.outDir
  const movieSha256 = await hashNarrationSource(movie)
  const staging = mkdtempSync(join(out, '.narration-baseline-'))
  const sourceStore = join(staging, 'inputs')
  mkdirSync(sourceStore)
  const storedFrames = join(sourceStore, 'frames')
  mkdirSync(storedFrames)
  try {
    for (let k = 0; k < frameHashes.length; k++) {
      const name = 'frame_' + String(k + 1).padStart(6, '0') + '.png'
      // A failed future recapture may rewrite the working PNG in place.
      // Copy/reflink rather than hardlink so it cannot affect this proof.
      copyFileSync(join(framesDir, name), join(storedFrames, name), constants.COPYFILE_FICLONE)
    }
    if (digestOf(scanFrames(storedFrames).frameFileSha256) !== digestOf(frameHashes))
      refuseNarration('captured frames changed while preserving the successful baseline')
    const snapshot = join(
      out,
      '.narration-inputs-' + digestOf({ movieSha256, frameHashes, credential: selected.credentialDigest })
    )
    const retainedTracks = []
    for (const [index, track] of contactTracks.entries()) {
      const name = 'contact-' + index + '-' + track.src.split(/[\\/]/).at(-1)!
      const digest = await hashNarrationSource(track.src)
      copyFileSync(track.src, join(sourceStore, name), constants.COPYFILE_FICLONE)
      if ((await hashNarrationSource(join(sourceStore, name))) !== digest)
        refuseNarration('contact asset changed while preserving the successful baseline')
      retainedTracks.push({ track: { ...track, src: join(snapshot, name) }, digest })
    }
    try {
      renameSync(sourceStore, snapshot)
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      for (const { track, digest } of retainedTracks) {
        if ((await hashNarrationSource(track.src)) !== digest) refuseNarration('retained contact evidence changed')
      }
      if (digestOf(scanFrames(join(snapshot, 'frames')).frameFileSha256) !== digestOf(frameHashes))
        refuseNarration('retained frame input changed')
    }
    const record: Baseline = {
      format: 'framegantry-narration-base/2',
      docDigest: digestOf(original.doc),
      qualityDigest: digestOf(original.quality),
      credentialDigest: selected.credentialDigest,
      admittedDigest: admission,
      masterDigest,
      movieSha256,
      decodedStreams: await decodedFilmIdentity(
        movie,
        original.plan,
        original.plan.thresholds.totalTimeoutMs ?? 300000
      ),
      contactTracks: retainedTracks,
      directed: selected !== original,
      framesDir: relative(out, join(snapshot, 'frames')),
      camera: structuredClone(selected.doc.camera),
      framing: readAdoptedFraming(selected),
      frameHashes: [...frameHashes]
    }
    const pending = join(staging, 'receipt.json')
    writeFileSync(pending, JSON.stringify(record, null, 2) + '\n')
    renameSync(pending, join(out, 'narration-baseline.json'))
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

function safeSample(frame: number, fps: number) {
  return frameBoundary(frame, mediaRate(fps), OUTPUT_SAMPLE_RATE)
}

async function decode(path: string, destination: string, maximumSamples: number, timeoutMs: number) {
  if (!statSync(path).isFile()) refuseNarration('cue or soundtrack is not a local file')
  // An extra sample distinguishes exact coverage from truncation. Decode to disk, not an
  // unbounded stdout buffer, and never interpret container duration or trailing text as samples.
  await mustRun(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-i',
      path,
      '-map',
      '0:a:0',
      '-vn',
      '-af',
      'aresample=' + OUTPUT_SAMPLE_RATE + ',atrim=end_sample=' + (maximumSamples + 1),
      '-ac',
      '2',
      '-c:a',
      'pcm_s16le',
      '-f',
      's16le',
      destination
    ],
    { timeoutMs }
  )
  const samples = statSync(destination).size / bytesPerSample
  if (!Number.isSafeInteger(samples) || samples <= 0 || samples > maximumSamples)
    refuseNarration('invalid decoded sample count or audio longer than the allowed timeline')
  return samples
}

function transfer(
  master: string,
  oldCue: string,
  newCue: string,
  destination: string,
  start: number,
  end: number,
  newEnd: number,
  length: number
) {
  const files: number[] = []
  const open = (name: string, flags: string) => {
    const fd = openSync(name, flags)
    files.push(fd)
    return fd
  }
  try {
    const src = open(master, 'r')
    const old = open(oldCue, 'r')
    const next = open(newCue, 'r')
    const out = open(destination, 'wx')
    const a = Buffer.alloc(65536)
    const b = Buffer.alloc(65536)
    const read = (fd: number, target: Buffer, count: number, offset: number) => {
      if (readSync(fd, target, 0, count, offset) !== count) refuseNarration('decoded audio is incomplete')
    }
    const write = (buf: Buffer, count: number) => {
      if (writeSync(out, buf, 0, count) !== count) refuseNarration('cannot write the edited audio')
    }
    for (let p = start; p < end;) {
      const n = Math.min(a.length, end - p)
      read(src, a, n, p)
      read(old, b, n, p - start)
      if (!a.subarray(0, n).equals(b.subarray(0, n)))
        refuseNarration('old cue does not match isolated samples at the declared start in the verified soundtrack')
      p += n
    }
    for (const [lo, hi, fd, offset] of [
      [0, start, src, 0],
      [start, newEnd, next, start],
      [newEnd, end, -1, 0],
      [end, length, src, 0]
    ] as const) {
      for (let p = lo; p < hi;) {
        const n = Math.min(a.length, hi - p)
        if (fd === -1) a.fill(0, 0, n)
        else read(fd, a, n, p - offset)
        write(a, n)
        p += n
      }
    }
  } finally {
    for (const fd of files) closeSync(fd)
  }
}

export async function planNarrationEdit(
  compiled: AssemblyCompileResult,
  edit: NarrationEdit,
  staging: string,
  timeoutMs: number
) {
  const authored = compiled.doc.camera
  const source = compiled.quality.audio?.src
  const admitted = readCameraPlanningInput(compiled)
  if (typeof edit?.previous !== 'string' || !edit.previous)
    refuseNarration('previous must name a verified SDK narration-baseline receipt')
  const receiptPath = resolve(compiled.root, edit.previous)
  let prior: Baseline
  try {
    if (!statSync(receiptPath).isFile()) refuseNarration('previous receipt must be a local regular file')
    prior = JSON.parse(readFileSync(receiptPath, 'utf8')) as Baseline
  } catch {
    return refuseNarration('cannot read the previous SDK narration-baseline receipt')
  }
  const oldDir = dirname(receiptPath)
  if (resolve(compiled.outDir) === oldDir)
    refuseNarration('use a separate output directory so the old film remains available')
  if (
    !prior ||
    prior.format !== 'framegantry-narration-base/2' ||
    !source ||
    !authored ||
    !admitted ||
    authored.plan ||
    !Array.isArray(prior.camera?.shots) ||
    prior.camera.plan ||
    prior.admittedDigest !== admittedDigest(compiled) ||
    prior.docDigest !== digestOf(compiled.doc) ||
    prior.qualityDigest !== digestOf(compiled.quality) ||
    typeof prior.framesDir !== 'string' ||
    !localRelative(oldDir, resolve(oldDir, prior.framesDir)) ||
    typeof prior.decodedStreams !== 'string' ||
    typeof prior.directed !== 'boolean' ||
    !Array.isArray(prior.contactTracks) ||
    !Array.isArray(prior.frameHashes) ||
    prior.frameHashes.length !== compiled.plan.durationFrames ||
    prior.camera.shots.length > ASSEMBLY_LIMITS.maxCameraShots
  )
    refuseNarration('previous receipt must bind the same completed authored work and soundtrack')
  const frames = scanFrames(resolve(oldDir, prior.framesDir))
  if (
    frames.naming.first !== 1 ||
    frames.naming.last !== compiled.plan.durationFrames ||
    frames.naming.gaps.length ||
    digestOf(frames.frameFileSha256) !== digestOf(prior.frameHashes) ||
    (await hashNarrationSource(join(oldDir, 'out.mp4'))) !== prior.movieSha256
  )
    refuseNarration('previous film or frame evidence no longer matches the receipt')
  const previousMovie = join(oldDir, 'out.mp4')
  if (
    (await decodedFilmIdentity(previousMovie, compiled.plan, timeoutMs)) !== prior.decodedStreams ||
    (await hashNarrationSource(previousMovie)) !== prior.movieSha256
  )
    refuseNarration('previous decoded image or audio differs from the completed render')
  const reconstruction = { ...admitted.doc, camera: prior.camera }
  const options = {
    ...admitted.options,
    outDir: join(staging, 'verify-prior-plan'),
    localPreviewInstance: undefined
  }
  const priorPlan = prior.directed
    ? await compileDirectedAssembly(reconstruction, options, prior.framing)
    : await compileAssembly(reconstruction, options)
  if (priorPlan.credentialDigest !== prior.credentialDigest)
    refuseNarration('previous camera plan cannot reproduce its capture credential')
  if (
    !edit.before ||
    !edit.after ||
    !Number.isSafeInteger(edit.before.at) ||
    edit.before.at < 0 ||
    edit.before.at !== edit.after.at ||
    typeof edit.before.asset !== 'string' ||
    !edit.before.asset ||
    typeof edit.after.asset !== 'string' ||
    !edit.after.asset ||
    edit.before.asset === edit.after.asset ||
    (edit.released !== undefined && edit.released !== 'silence')
  )
    refuseNarration('provide distinct old and new assets for the same cue at one project frame')

  const master = resolve(source)
  const oldAsset = resolve(compiled.root, edit.before.asset)
  const newAsset = resolve(compiled.root, edit.after.asset)
  if (oldAsset === newAsset || master === oldAsset || master === newAsset)
    refuseNarration('the master soundtrack and the two cue assets must be distinct')
  const fps = compiled.plan.fps
  const n = compiled.plan.durationFrames
  const at = edit.before.at
  const current = authored.shots.findIndex(({ from, to }) => at >= from && at <= to)
  const isLock = (shot: Camera['shots'][number] | undefined) => shot?.view?.azimuth !== undefined || !!shot?.response
  let left = current - 1
  let right = current + 1
  while (left >= 0 && !isLock(authored.shots[left])) left--
  while (right < authored.shots.length && !isLock(authored.shots[right])) right++
  if (current < 0 || isLock(authored.shots[current]) || left < 0 || right >= authored.shots.length)
    refuseNarration('cue must be in an authored unlocked window between two explicit camera locks')
  const l = authored.shots[left]!.to + 1
  const r = authored.shots[right]!.from
  if (at < l || at >= r) refuseNarration('cue does not belong to the editable interval')
  for (const shot of authored.shots.filter(isLock)) {
    if (!prior.camera.shots.some((other) => preservedLock(shot, other)))
      refuseNarration('previous plan did not preserve an authored camera lock')
  }
  const start = safeSample(at, fps)
  const length = safeSample(n, fps)
  if ((await hashNarrationSource(master)) !== prior.masterDigest) refuseNarration('verified soundtrack bytes changed')
  const contact: MixTrackInput[] = []
  for (const recorded of prior.contactTracks) {
    if (
      !recorded?.track ||
      typeof recorded.track.src !== 'string' ||
      (await hashNarrationSource(recorded.track.src)) !== recorded.digest
    )
      refuseNarration('a source mixed into the old film cannot be verified')
    contact.push(recorded.track)
  }
  // Link the assertions in the receipt to independent physical inputs: decode
  // both the old film and a fresh encode from the verified original PNGs and
  // original audio. Comparing only two hashes copied from the same receipt
  // would accept a substitute movie of the same dimensions and duration.
  const reference = join(staging, 'reference.mp4')
  const referenceMix = await prepareFixedAudio(
    [{ src: master }, ...contact],
    { frames: n, fps },
    compiled.quality.audio!,
    staging
  )
  await encodeFrames({
    framesDir: frames.dir,
    outFile: reference,
    fps,
    durationFrames: n,
    encodeSpec: { ...compiled.plan.encodeSpec, streamLayout: 'video+audio' },
    audio: referenceMix.prepared
  })
  if ((await decodedFilmIdentity(reference, compiled.plan, timeoutMs)) !== prior.decodedStreams)
    refuseNarration('old movie cannot be reproduced from the verified project frames and soundtrack')
  rmSync(reference)
  const masterPcm = join(staging, 'master.pcm')
  const oldPcm = join(staging, 'before.pcm')
  const newPcm = join(staging, 'after.pcm')
  const mixedPcm = join(staging, 'soundtrack.pcm')
  const audio = join(staging, 'soundtrack.wav')
  if ((await hashNarrationSource(master)) !== prior.masterDigest) refuseNarration('verified soundtrack bytes changed')
  const masterLength = await decode(master, masterPcm, length, timeoutMs)
  if ((await hashNarrationSource(master)) !== prior.masterDigest) refuseNarration('soundtrack changed while decoding')
  if (masterLength !== length) refuseNarration('verified soundtrack must cover exactly the authored project duration')
  const maxCue = safeSample(r, fps) - start
  const before = await decode(oldAsset, oldPcm, length, timeoutMs)
  const after = await decode(newAsset, newPcm, length, timeoutMs)
  if (before >= maxCue || after >= maxCue)
    refuseNarration(
      'cue reaches the right lock; missing ' + (Math.max(before, after) - maxCue + 1) + ' samples of space'
    )
  if (after >= before) refuseNarration('replacement did not shorten the decoded cue')
  const frameAtOrAfter = (samples: number) => frameAtOrAfterBoundary(samples, mediaRate(fps), OUTPUT_SAMPLE_RATE)
  const oldCut = frameAtOrAfter(start + before)
  const newCut = frameAtOrAfter(start + after)
  if (newCut <= l + 1 || oldCut >= r - 1 || oldCut <= newCut)
    refuseNarration('cue needs distinct frame boundaries with both lock seams intact')
  const boundaries = new Set([
    ...authored.shots.map(({ from }) => from),
    ...compiled.plan.cuts.map(({ frame }) => frame)
  ])
  const facts = compiled.doc.operations ?? []
  const safe = (frame: number) =>
    frame > l + 1 &&
    frame < r - 1 &&
    !boundaries.has(frame) &&
    !facts.some(
      ({ trigger, state }) => trigger.frame < frame && Math.max(state.frame, trigger.untilFrame ?? 0) >= frame
    )
  const moments = [
    ...new Set([
      newCut,
      newCut - 1,
      newCut + 1,
      ...facts.flatMap(({ trigger, state }) => [trigger.frame, Math.max(state.frame, trigger.untilFrame ?? 0) + 1])
    ])
  ]
    .filter(safe)
    .sort((a, b) => Math.abs(a - newCut) - Math.abs(b - newCut) || a - b)
  const priorShots = prior.camera.shots
  const alternatives: Array<{ frame: number; replaced?: number; score: number; doc: AssemblyDoc }> = []
  function propose(shots: Camera['shots'], frame: number, replaced?: number, chooseInterior = false) {
    const score = Math.abs(frame - newCut) + (replaced === undefined ? 1 : Math.abs(replaced - oldCut))
    alternatives.push({
      frame,
      ...(replaced !== undefined ? { replaced } : {}),
      score,
      doc: {
        ...admitted!.doc,
        camera: {
          shots: shots.map((shot) => ({
            ...shot,
            view: {
              ...shot.view,
              azimuth: chooseInterior && shot.from === frame ? undefined : (shot.view?.azimuth ?? DEFAULT_SHOT_AZIMUTH)
            }
          }))
        }
      }
    })
  }
  for (const frame of moments) {
    for (let k = 1; k < priorShots.length; k++) {
      const a = priorShots[k - 1]!,
        b = priorShots[k]!
      if (
        a.from < l ||
        b.to >= r ||
        a.response ||
        b.response ||
        b.from === frame ||
        frame < a.from + 2 ||
        frame > b.to - 1 ||
        boundaries.has(b.from) ||
        [...boundaries].some((fixed) => fixed >= Math.min(b.from, frame) && fixed <= Math.max(b.from, frame))
      )
        continue
      const shots = structuredClone(priorShots)
      shots[k - 1]!.to = frame - 1
      shots[k]!.from = frame
      propose(shots, frame, b.from)
    }
    const k = priorShots.findIndex((shot) => frame > shot.from + 1 && frame < shot.to - 2)
    const current = priorShots[k]
    if (
      current &&
      current.from >= l &&
      current.to < r &&
      !current.response &&
      priorShots.length + 2 <= ASSEMBLY_LIMITS.maxCameraShots
    ) {
      const next = moments.find((end) => end >= frame + 2 && end <= current.to - 1)
      if (next !== undefined) {
        const shots = structuredClone(priorShots)
        shots.splice(
          k,
          1,
          { ...current, to: frame - 1 },
          { ...current, from: frame, to: next - 1 },
          { ...current, from: next }
        )
        propose(shots, frame, undefined, true)
      }
    }
  }
  const candidates = alternatives.sort((a, b) => a.score - b.score || a.frame - b.frame).slice(0, 8)
  if (!candidates.length)
    refuseNarration('no bounded shot sequence can follow the shortened cue without crossing locks and required actions')

  transfer(
    masterPcm,
    oldPcm,
    newPcm,
    mixedPcm,
    start * bytesPerSample,
    (start + before) * bytesPerSample,
    (start + after) * bytesPerSample,
    length * bytesPerSample
  )
  await mustRun(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-f',
      's16le',
      '-ar',
      String(OUTPUT_SAMPLE_RATE),
      '-ac',
      '2',
      '-i',
      mixedPcm,
      '-c:a',
      'pcm_s16le',
      audio
    ],
    { timeoutMs }
  )
  for (const pcm of [masterPcm, oldPcm, newPcm, mixedPcm]) rmSync(pcm)
  const soundtrackDigest = await hashNarrationSource(audio)
  const seams = [l - 1, l, r - 1, r]
  return {
    audio,
    candidates,
    seams,
    ...(edit.released === 'silence'
      ? {
          declaredSilence: {
            startSeconds: (start + after) / OUTPUT_SAMPLE_RATE,
            endSeconds: (start + before) / OUTPUT_SAMPLE_RATE
          }
        }
      : {}),
    priorCredential: prior.credentialDigest,
    range: [l, r] as const,
    cues: { at, startSample: start, beforeSamples: before, afterSamples: after, oldCut, newCut },
    carryFraming: prior.framing,
    async attestFilm(path: string) {
      if ((await hashNarrationSource(audio)) !== soundtrackDigest)
        refuseNarration('the verified replacement soundtrack changed during encoding')
      const decoded = await decodedFilmIdentity(path, compiled.plan, timeoutMs)
      return { beforeStreams: prior.decodedStreams, afterStreams: decoded, soundtrackDigest }
    },
    verifyFrameHashes(actual: readonly string[]) {
      verifyNarrationSeams(prior.frameHashes, actual, l, r)
    }
  }
}

/** The two adjacent seam pairs and all frames outside the editable interval must be physically unchanged. */
export function verifyNarrationSeams(expected: readonly string[], actual: readonly string[], l: number, r: number) {
  if (actual.length !== expected.length) refuseNarration('frame inventory changed')
  const mismatch = actual.findIndex((hash, i) => (i <= l || i >= r - 1) && hash !== expected[i])
  if (mismatch >= 0) refuseNarration((mismatch <= l ? 'left' : 'right') + ' lock or seam changed at frame ' + mismatch)
}
