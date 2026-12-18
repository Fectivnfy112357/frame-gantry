import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { compileAssembly, loadTheme, runAssembly } from '@framegantry/sdk'

const root = process.cwd()
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
const options = { format: 'mp4', workers: 1, segmentFrames: 12, resume: true, totalTimeoutMs: 120000 }
const target = { lufs: -24, truePeakDbtp: -1, toleranceLu: 7 }
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const ffmpeg = (args) =>
  execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', ...args], { maxBuffer: 32 * 1024 * 1024 })
const frames = (file) =>
  ffmpeg(['-i', file, '-map', '0:v:0', '-f', 'framemd5', '-'])
    .toString()
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
const pcm = (file) => ffmpeg(['-i', file, '-map', '0:a:0', '-ar', '48000', '-ac', '1', '-f', 's16le', '-'])
const rms = (samples, start, end) => {
  let sum = 0
  for (let i = start; i < end; i++) sum += samples.readInt16LE(i * 2) ** 2
  return Math.sqrt(sum / (end - start))
}

const assembly = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'staged-media', fps: 24, width: 320, height: 240, durationFrames: 24, seed: 19 },
  theme: { base: themeId },
  components: [
    {
      path: 'card',
      stage: 'dom',
      component: { id: 'layout.title-card', version: '1.0.0' },
      slots: { title: 'Picture and sound', kicker: 'Recovery clock' }
    }
  ]
}
const source = join(root, 'continuous-bed.wav')
ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=439:sample_rate=48000:duration=1', source])
const delivery = join(root, 'out', 'staged-media')
const build = (dir, audio) => compileAssembly(assembly, { root, themeId, theme, outDir: dir, quality: { audio } })
const stage = () => JSON.parse(readFileSync(join(delivery, 'delivery-stages.json'), 'utf8'))
const soundtrack = { src: source, ...target }
let result = await runAssembly(await build(delivery, soundtrack), options)
assert.equal(result.frames, 24)
assert.ok(result.outFile)
assert.equal(stage().video.reused, false)
const firstFile = result.outFile
const successRecord = (movie = firstFile) => join(delivery, '.delivery-success', sha(movie) + '.json')
assert.equal(JSON.parse(readFileSync(successRecord(), 'utf8')).sha256, sha(firstFile))
const firstVideo = frames(firstFile)
const firstAudio = pcm(firstFile)
const cache = join(delivery, '.video-stage', 'video.mp4')
const firstCache = sha(cache)
const seg0 = join(delivery, 'frames', 'seg-0000')
const seg1 = join(delivery, 'frames', 'seg-0001')
const receipt0 = join(seg0, 'segment.meta.json')
const receipt1 = join(seg1, 'segment.meta.json')
const secondCapture = sha(receipt1)
const baselineFirst = sha(receipt0)

writeFileSync(join(seg0, 'frame_000001.png'), 'damaged prefix')
result = await runAssembly(await build(delivery, soundtrack), options)
assert.deepEqual(result.reusedSegments, [1], 'damaged prefix must be re-rendered, not mistaken for a complete prefix')
assert.equal(sha(receipt1), secondCapture, 'valid later technical segment not rewritten')
assert.equal(stage().video.reused, true, 'same verified ordered frame hashes retain the video stream')
assert.deepEqual(frames(firstFile), firstVideo)
assert.deepEqual(pcm(firstFile), firstAudio)
assert.equal(sha(cache), firstCache)

const afterRepair = sha(receipt0)
writeFileSync(join(seg0, 'frame_000013.png'), readFileSync(join(seg0, 'frame_000001.png')))
result = await runAssembly(await build(delivery, soundtrack), options)
assert.deepEqual(result.reusedSegments, [1], 'a duplicate/out-of-range numbered frame invalidates this segment')
assert.equal(existsSync(join(seg0, 'frame_000013.png')), false)
assert.deepEqual(frames(firstFile), firstVideo)

writeFileSync(cache, 'corrupt encoded video')
result = await runAssembly(await build(delivery, soundtrack), options)
assert.deepEqual(result.reusedSegments, [0, 1], 'corrupt coded video must not force view regeneration')
assert.equal(stage().video.reused, false)
assert.deepEqual(frames(firstFile), firstVideo)

result = await runAssembly(await build(delivery, { ...soundtrack, lufs: -28 }), options)
assert.deepEqual(result.reusedSegments, [0, 1], 'audio-only target does not change a visual capture credential')
assert.equal(stage().video.reused, true)
assert.equal(stage().audio.masterSha256, sha(source))
assert.deepEqual(frames(firstFile), firstVideo)
assert.notDeepEqual(pcm(firstFile), firstAudio, 'actual gain in the decoded file changes')
assert.ok(rms(firstAudio, 10000, 30000) > rms(pcm(firstFile), 10000, 30000))
assert.equal(sha(receipt1), secondCapture)

// A legal WAV with a short real tone and a long undeclared silent tail:
// the mux can decode it, but G21 must preserve the last good film.
const successfulMovie = sha(firstFile)
const successfulRecord = sha(successRecord())
const successfulStage = sha(join(delivery, 'delivery-stages.json'))
const publishedReceipts = readdirSync(join(delivery, '.delivery-success'))
const keepLastFilm = () => {
  assert.equal(sha(firstFile), successfulMovie)
  assert.equal(sha(successRecord()), successfulRecord)
  assert.equal(sha(join(delivery, 'delivery-stages.json')), successfulStage)
  assert.deepEqual(readdirSync(join(delivery, '.delivery-success')), publishedReceipts)
}
const badAudio = join(root, 'decodable-with-silent-tail.wav')
ffmpeg([
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=541:sample_rate=48000:duration=0.4',
  '-af',
  'apad=whole_len=48000',
  badAudio
])
const failed = await runAssembly(await build(delivery, { ...soundtrack, src: badAudio }), options)
assert.equal(failed.status, 'blocked')
assert.equal(failed.outFile, undefined)
assert.equal(failed.audio?.source, 'decoded-final')
assert.ok(failed.verdicts.some(({ ruleId, status }) => ruleId === 'G21/AUD-SILENCE' && status === 'block'))
keepLastFilm()

// Interrupt a real fresh SDK process at the actual clock check. The encoded
// stream must already be independently readable. The pause exists only in
// the outside test shell; the SDK neither knows about nor trusts that marker.
const interruptedSource = join(root, 'interrupted-bed.wav')
ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=659:sample_rate=48000:duration=1', interruptedSource])
const childSetup = join(root, 'run-interrupted.json')
writeFileSync(
  childSetup,
  JSON.stringify({ assembly, quality: { audio: { ...soundtrack, src: interruptedSource } }, options })
)
const childEntry = join(root, 'run-interrupted.mjs')
writeFileSync(
  childEntry,
  `
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly, loadTheme, runAssembly } from '@framegantry/sdk'
const root = process.cwd()
const { assembly, quality, options } = JSON.parse(readFileSync(${JSON.stringify(childSetup)}, 'utf8'))
const themeId = assembly.theme.base
const compiled = await compileAssembly(assembly, {
  root, themeId, theme: loadTheme(root, themeId), outDir: join(root, 'out/staged-media'), quality
})
const result = await runAssembly(compiled, options)
if (!result.outFile) process.exitCode = 1
`
)
const wrapper = join(root, 'interrupt-bin')
const marker = join(root, 'final-probe-paused.txt')
mkdirSync(wrapper)
const realProbe = execFileSync('sh', ['-c', 'command -v ffprobe'], { encoding: 'utf8' }).trim()
writeFileSync(
  join(wrapper, 'ffprobe'),
  [
    '#!/usr/bin/env bash',
    'set -eu',
    'for arg in "$@"; do',
    '  if [[ "$arg" == *"/.delivery-"*"/.encode-"*"/out.mp4" && " $* " == *" -show_packets "* ]]; then',
    '    printf "%s\n" "$arg" >"$FG_INTERRUPTION_MARKER.tmp"',
    '    mv "$FG_INTERRUPTION_MARKER.tmp" "$FG_INTERRUPTION_MARKER"',
    '    while kill -0 "$PPID" 2>/dev/null; do sleep 0.08; done',
    '    exit 74',
    '  fi',
    'done',
    'exec "$FG_REAL_PROBE" "$@"',
    ''
  ].join('\n'),
  { mode: 0o755 }
)
const child = spawn(process.execPath, [childEntry], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env,
    PATH: wrapper + delimiter + process.env.PATH,
    FG_INTERRUPTION_MARKER: marker,
    FG_REAL_PROBE: realProbe
  }
})
let childOutput = ''
child.stdout.on('data', (chunk) => (childOutput += chunk))
child.stderr.on('data', (chunk) => (childOutput += chunk))
const childExit = new Promise((resolve, reject) => {
  child.once('exit', (code, signal) => resolve({ code, signal }))
  child.once('error', reject)
})
try {
  for (let i = 0; i < 300 && !existsSync(marker) && child.exitCode === null; i++) await delay(100)
  assert.ok(existsSync(marker), 'must pause at an actual staged encoded candidate: ' + childOutput)
  const stagedCandidate = readFileSync(marker, 'utf8').trim()
  assert.deepEqual(frames(stagedCandidate), firstVideo)
  assert.notEqual(sha(stagedCandidate), successfulMovie, 'use different audio to reveal accidental publication')
  keepLastFilm()
} finally {
  child.kill('SIGKILL')
  assert.deepEqual(await childExit, { code: null, signal: 'SIGKILL' })
}
keepLastFilm()
result = await runAssembly(await build(delivery, { ...soundtrack, src: interruptedSource }), options)
assert.deepEqual(result.reusedSegments, [0, 1])
assert.equal(stage().video.reused, true)
assert.notEqual(sha(firstFile), successfulMovie, 'recovery after the real interruption publishes the verified new film')
assert.equal(stage().movieSha256, sha(firstFile))
assert.equal(JSON.parse(readFileSync(successRecord(), 'utf8')).sha256, sha(firstFile))
assert.deepEqual(frames(firstFile), firstVideo)
console.log(
  JSON.stringify({
    protection: 'G21 and SIGKILL retained the same film/receipt; recovered capture and video',
    successfulMovie,
    after: sha(firstFile)
  })
)

const missingOut = join(root, 'out', 'missing-soundtrack')
await assert.rejects(
  runAssembly(await build(missingOut, { ...soundtrack, src: join(root, 'does-not-exist.wav') }), options),
  /E_MEDIA_SOUNDTRACK:.*does-not-exist\.wav/
)
assert.equal(
  existsSync(join(missingOut, 'frames/frame_000001.png')),
  false,
  'missing soundtrack is refused before any captured frame'
)
assert.equal(existsSync(join(missingOut, 'hyperframes.log')), false, 'no capture process produced a log')
assert.equal(existsSync(join(missingOut, 'out.mp4')), false)
console.log(
  JSON.stringify({
    stagedMovie: firstFile,
    frames: firstVideo.length,
    firstCapture: baselineFirst,
    repaired: afterRepair
  })
)

// Author an actual moving support over a plane so its released object lands
// exactly 1 source second after the instance starts; the host starts it at 11 s.
const examples = join(root, 'node_modules/@framegantry/sdk/examples/scenery')
const supportComponent = join(root, 'components/shots/support-study')
cpSync(join(examples, 'components/shots/support-study'), supportComponent, { recursive: true })
const supportEntry = join(supportComponent, 'src/index.ts')
writeFileSync(
  supportEntry,
  readFileSync(supportEntry, 'utf8').replace('releaseSeconds: 0.51', 'releaseSeconds: 1 - Math.sqrt(2 * 1.46 / 9.81)')
)
const pulsePath = join(supportComponent, 'assets/contact.wav')
ffmpeg(['-y', '-f', 'lavfi', '-i', 'aevalsrc=if(eq(n\\,0)\\,0.9\\,0):s=48000:d=0.16', pulsePath])
const manifestPath = join(supportComponent, 'manifest.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const cueAsset = manifest.assets.find(({ path }) => path === 'assets/contact.wav')
cueAsset.sha256 = sha(pulsePath)
cueAsset.bytes = statSync(pulsePath).size
writeFileSync(manifestPath, JSON.stringify(manifest))
const contactDoc = JSON.parse(readFileSync(join(examples, 'support-study.json'), 'utf8'))
contactDoc.composition.fps = 2
contactDoc.composition.durationFrames = 28
contactDoc.components[0].slots = { impact: 'floor' }
contactDoc.components[0].startFrame = 22
contactDoc.components[0].durationFrames = 6
contactDoc.components.unshift({ ...assembly.components[0], startFrame: 0, durationFrames: 22 })
const contactTheme = loadTheme(root, contactDoc.theme.base)
const contactBuild = (name, audio) =>
  compileAssembly(contactDoc, {
    root,
    themeId: contactDoc.theme.base,
    theme: contactTheme,
    outDir: join(root, 'out', name),
    ...(audio ? { quality: { audio } } : {})
  })
for (const [name, segmentFrames] of [['contact-absolute'], ['contact-seam', 24]]) {
  const compiled = await contactBuild(name)
  const movie = await runAssembly(compiled, { ...options, segmentFrames, resume: Boolean(segmentFrames) || undefined })
  assert.ok(movie.outFile && movie.frames === 28, JSON.stringify(movie.verdicts.filter((v) => v.status === 'block')))
  const log = readFileSync(join(compiled.outDir, 'hyperframes.log'), 'utf8')
  const entries = [...log.matchAll(/__renderSdk:contact-audio-event (\{[^\n]+\})/g)].map(([, row]) => JSON.parse(row))
  const events = new Set(entries.map((row) => row.event.time))
  assert.equal(events.size, 1, 'one authored operation produces one sound across all technical segments')
  const time = [...events][0]
  assert.equal(Math.round(time * 48000), 576000)
  const wave = pcm(movie.outFile)
  let marker = 575900
  for (let i = marker + 1; i < 576100; i++)
    if (Math.abs(wave.readInt16LE(i * 2)) > Math.abs(wave.readInt16LE(marker * 2))) marker = i
  assert.equal(marker, 576000, 'decoded AAC priming leaves the strongest contact sample at the intended instant')
  assert.ok(Math.abs(wave.readInt16LE(marker * 2)) > 5000)
  assert.ok(rms(wave, 550000, 560000) < 2)
  console.log(JSON.stringify({ contact: name, time, sample: marker, decodedSamples: wave.length / 2 }))
}

// A real browser producer supplies one adopted contact to the full 48 kHz
// mix before capture, then the production capture must prove the same event.
const projectMaster = join(root, 'contact-with-bed.wav')
ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=719:sample_rate=48000:duration=14', projectMaster])
const masterGoal = { src: projectMaster, lufs: -26, truePeakDbtp: -1, toleranceLu: 5 }
const mixedBuild = await contactBuild('contact-with-target', masterGoal)
const mixedFilm = await runAssembly(mixedBuild, { ...options, segmentFrames: 24 })
assert.ok(mixedFilm.outFile, JSON.stringify(mixedFilm.verdicts.filter(({ status }) => status === 'block')))
assert.ok(mixedFilm.verdicts.some(({ ruleId, status }) => ruleId === 'G21/AUD-OK' && status === 'pass'))
const mixedAnalysis = JSON.parse(readFileSync(join(mixedBuild.outDir, 'audio-preanalysis.json'), 'utf8'))
assert.equal(mixedAnalysis.eventCount, 1)
assert.equal(mixedAnalysis.samples, 672000)
assert.equal(mixedAnalysis.stage, 'before-capture')
const mixedWave = pcm(mixedFilm.outFile)
assert.ok(Math.abs(mixedWave.readInt16LE(576000 * 2)) > 5 * rms(mixedWave, 550000, 560000))
console.log(
  JSON.stringify({ mixWithRealContact: mixedAnalysis, decodedSample576000: mixedWave.readInt16LE(576000 * 2) })
)

const impossible = join(root, 'high-crest-bed.wav')
ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.007*sin(2*PI*437*t)+if(eq(n,24000),0.92,0)':s=48000:d=1", impossible])
const impossibleOut = join(root, 'out', 'infeasible-target')
const rejectedTarget = await runAssembly(
  await build(impossibleOut, { ...target, src: impossible, lufs: -6, truePeakDbtp: -4, toleranceLu: 1 }),
  options
)
assert.equal(rejectedTarget.status, 'blocked')
assert.equal(rejectedTarget.frames, 0)
assert.ok(
  rejectedTarget.verdicts.some(
    (row) =>
      row.ruleId === 'G21/AUD-PREANALYSIS-UNREACHABLE' &&
      /keeping dynamics and AAC headroom allows at most/.test(row.current)
  )
)
assert.equal(existsSync(join(impossibleOut, 'hyperframes.log')), false)
assert.equal(existsSync(join(impossibleOut, 'frames/frame_000001.png')), false)
assert.equal(existsSync(join(impossibleOut, 'out.mp4')), false)

// Delaying a supported sound registration into draw makes the prepared set
// incomplete. Legal source assets do not authorize introducing a late cue.
const preparedSupport = readFileSync(supportEntry, 'utf8')
// Same source file, event time and gain, different physical object identity.
// Both are real host settlements; their identical decoded audio must not
// collapse the immutable before/after event evidence across candidate works.
writeFileSync(supportEntry, preparedSupport.replace("id: 'sample'", "id: 'same-sounding-twin'"))
try {
  const twin = await contactBuild('contact-with-distinct-identity', masterGoal)
  const twinFilm = await runAssembly(twin, { ...options, segmentFrames: 24 })
  assert.ok(twinFilm.outFile)
  assert.deepEqual(pcm(twinFilm.outFile), mixedWave)
  const twinAnalysis = JSON.parse(readFileSync(join(twin.outDir, 'audio-preanalysis.json'), 'utf8'))
  assert.equal(twinAnalysis.eventCount, 1)
  assert.notEqual(twinAnalysis.eventsDigest, mixedAnalysis.eventsDigest)
  console.log(
    JSON.stringify({ sameDecodedSoundDifferentEventIdentity: [mixedAnalysis.eventsDigest, twinAnalysis.eventsDigest] })
  )
} finally {
  writeFileSync(supportEntry, preparedSupport)
}
writeFileSync(
  supportEntry,
  preparedSupport.replace('export default {', 'const base = {').concat(`
export default {
  mount(el, ctx) { el.startAfterPreparation = () => base.mount(el, ctx); },
  drawAt(draw) {
    if (draw.clock.localFrame >= 1 && draw.el.startAfterPreparation) draw.el.startAfterPreparation();
    if (draw.el.take) base.drawAt(draw);
  }
}
`)
)
try {
  const late = await contactBuild('late-contact', masterGoal)
  await assert.rejects(runAssembly(late, { ...options, segmentFrames: 24 }), /E_DOMAIN_CONTACT_AUDIO|E_COMPONENT_DRAW/)
  assert.equal(existsSync(join(late.outDir, 'out.mp4')), false)
} finally {
  writeFileSync(supportEntry, preparedSupport)
}

// A conventional declared author asset is also consumed by this actual
// visual component. Its sample RMS changes the real painted meter width.
const visualRoot = join(root, 'components/layouts/sound-picture')
mkdirSync(join(visualRoot, 'assets'), { recursive: true })
mkdirSync(join(visualRoot, 'src'), { recursive: true })
const monitored = join(visualRoot, 'assets/monitor.wav')
const template = JSON.parse(
  readFileSync(join(root, 'node_modules/@framegantry/sdk/components/layouts/title-card/manifest.json'), 'utf8')
)
const visualId = 'layout.sound-picture'
const arrangeVisual = (firstAmplitude) => {
  ffmpeg([
    '-y',
    '-f',
    'lavfi',
    '-i',
    "aevalsrc='if(lt(n,48000)," + firstAmplitude + ",0.12)*sin(2*PI*521*t)':s=48000:d=2",
    monitored
  ])
  writeFileSync(
    join(visualRoot, 'manifest.json'),
    JSON.stringify({
      ...template,
      id: visualId,
      inputs: [],
      assets: [
        {
          path: 'assets/monitor.wav',
          kind: 'audio',
          required: true,
          sha256: sha(monitored),
          bytes: statSync(monitored).size
        }
      ]
    })
  )
}
writeFileSync(
  join(visualRoot, 'src/index.ts'),
  `
export default {
  async mount(el, ctx) {
    const source = await fetch(ctx.asset('assets/monitor.wav'))
    if (!source.ok) throw Error('missing audio reader source')
    const audio = new OfflineAudioContext(1, 48000, 48000)
    const decoded = await audio.decodeAudioData(await source.arrayBuffer())
    el.samples = decoded.getChannelData(0)
    ctx.dom.tree({ children: [
      { id: 'bg', style: { inset: true, background: 'color.surface' } },
      { id: 'level', style: { x: 0, y: 0, h: 240, w: 0, background: 'color.accent' } }
    ] })
  },
  drawAt({ el, clock, dom }) {
    const start = Math.round(clock.localFrame * el.samples.length / 24)
    const slice = el.samples.subarray(start, start + 4000)
    const level = slice.length ? Math.sqrt(slice.reduce((sum,value) => sum+value*value, 0)/slice.length) : 0
    dom.get('level').set({w: Math.min(320,Math.round(level*1200))})
  }
};
`
)
const soundFrames = { ...assembly, composition: { ...assembly.composition, fps: 12, id: 'audio-driven' } }
soundFrames.components = [{ path: 'visual-audio', stage: 'dom', component: { id: visualId, version: '1.0.0' } }]
const visualOut = join(root, 'out', 'audio-driven')
const visualBuild = () =>
  compileAssembly(soundFrames, {
    root,
    themeId,
    theme,
    outDir: visualOut,
    quality: { audio: { ...target, src: monitored } }
  })
const visualPixels = (movie) => ffmpeg(['-i', movie, '-map', '0:v:0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
const center = (picture, frame) => {
  const at = (frame * 320 * 240 + 120 * 320 + 160) * 3
  return Array.from(picture.subarray(at, at + 3))
}
arrangeVisual(0.055)
const quiet = await runAssembly(await visualBuild(), options)
assert.ok(quiet.outFile, JSON.stringify(quiet.verdicts.filter(({ status }) => status === 'block')))
const quietPicture = visualPixels(quiet.outFile)
arrangeVisual(0.26)
const loud = await runAssembly(await visualBuild(), options)
assert.ok(loud.outFile, JSON.stringify(loud.verdicts.filter(({ status }) => status === 'block')))
assert.deepEqual(loud.reusedSegments, [], 'changed registered source must invalidate capture, unlike master-only gain')
const loudPicture = visualPixels(loud.outFile)
const shade = [
  [center(quietPicture, 3), center(loudPicture, 3)],
  [center(quietPicture, 19), center(loudPicture, 19)]
]
assert.ok(
  shade[0][1].some((c, i) => Math.abs(c - shade[0][0][i]) > 60),
  JSON.stringify(shade)
)
assert.deepEqual(shade[1][0], shade[1][1], 'unchanged real sample window preserves the displayed pixel')
console.log(JSON.stringify({ audioDrivenPicture: shade, reuse: loud.reusedSegments }))
