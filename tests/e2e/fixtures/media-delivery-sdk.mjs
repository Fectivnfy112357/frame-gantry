import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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
      slots: { title: 'Picture and sound', kicker: 'Recovery on the same output clock' }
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

const missingOut = join(root, 'out', 'missing-soundtrack')
await assert.rejects(
  runAssembly(await build(missingOut, { ...soundtrack, src: join(root, 'does-not-exist.wav') }), options),
  /E_MEDIA_SOUNDTRACK:.*does-not-exist\.wav/
)
assert.equal(existsSync(join(missingOut, 'frames')), false, 'missing required soundtrack is refused before capture')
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
contactDoc.components[0].durationFrames = 4
const contactTheme = loadTheme(root, contactDoc.theme.base)
const contactBuild = (name) =>
  compileAssembly(contactDoc, {
    root,
    themeId: contactDoc.theme.base,
    theme: contactTheme,
    outDir: join(root, 'out', name)
  })
for (const [name, segmentFrames] of [['contact-absolute'], ['contact-seam', 24]]) {
  const compiled = await contactBuild(name)
  const movie = await runAssembly(compiled, { ...options, segmentFrames, resume: Boolean(segmentFrames) || undefined })
  assert.ok(movie.outFile && movie.frames === 28)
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
