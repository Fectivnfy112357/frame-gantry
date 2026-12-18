import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly, loadTheme, runAssembly } from '@framegantry/sdk'

const root = process.cwd()
const packageRoot = join(root, 'node_modules/@framegantry/sdk')
assert.ok(existsSync(join(packageRoot, 'SDK.md')), 'verify an installed package')
const component = join(root, 'components/layouts/media-window')
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
const id = 'layout.media-window'
const fps = 4
const width = 320
const height = 240
const timing = { format: 'mp4', workers: 1, totalTimeoutMs: 90000 }
const video = join(component, 'assets/window.mp4')
const mask = join(component, 'assets/window.png')
const soundtrack = join(root, 'narration.wav')
const expectedRGB = [
  [220, 220, 50],
  [20, 210, 200],
  [220, 20, 30],
  [20, 210, 40],
  [20, 35, 225],
  [220, 80, 190],
  [160, 75, 10],
  [85, 125, 215]
]
const ffmpeg = (args, input) =>
  execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', ...args], {
    input,
    maxBuffer: 32 * 1024 * 1024
  })
const asset = (path, kind) => ({
  path,
  kind,
  required: true,
  bytes: statSync(join(component, path)).size,
  sha256: createHash('sha256')
    .update(readFileSync(join(component, path)))
    .digest('hex')
})
mkdirSync(join(component, 'assets'), { recursive: true })
mkdirSync(join(component, 'src'), { recursive: true })
ffmpeg(
  [
    '-f',
    'rawvideo',
    '-pixel_format',
    'rgb24',
    '-video_size',
    '64x32',
    '-framerate',
    String(fps),
    '-i',
    'pipe:0',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=241:duration=2:sample_rate=48000',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    '-vf',
    'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-color_range',
    'tv',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-x264-params',
    'colorprim=bt709:transfer=bt709:colormatrix=bt709',
    '-frames:v',
    String(expectedRGB.length),
    video
  ],
  Buffer.concat(
    expectedRGB.map((rgb) => {
      const data = Buffer.alloc(64 * 32 * 3)
      for (let i = 0; i < data.length; i++) data[i] = rgb[i % 3]
      return data
    })
  )
)
const alpha = Buffer.alloc(64 * 32 * 4, 255)
for (let i = 0; i < 64 * 32; i++) alpha[i * 4 + 3] = i % 64 < 32 ? 255 : 0
ffmpeg(
  [
    '-f',
    'rawvideo',
    '-pixel_format',
    'rgba',
    '-video_size',
    '64x32',
    '-i',
    'pipe:0',
    '-frames:v',
    '1',
    '-threads',
    '1',
    mask
  ],
  alpha
)
ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=997:duration=1.5:sample_rate=48000', soundtrack])
const template = JSON.parse(readFileSync(join(packageRoot, 'components/layouts/title-card/manifest.json'), 'utf8'))
writeFileSync(
  join(component, 'manifest.json'),
  JSON.stringify({
    ...template,
    id,
    inputs: [],
    assets: [asset('assets/window.mp4', 'other'), asset('assets/window.png', 'texture')]
  })
)
// Mount only the declared background, never construct a video DOM element in a custom component.
writeFileSync(join(component, 'src/index.ts'), "export default { mount(_, ctx) { ctx.fill('color.surface') } };\n")
const doc = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'masked-footage', fps, width, height, durationFrames: 6, seed: 7 },
  theme: { base: themeId },
  components: [
    {
      path: 'background',
      stage: 'dom',
      component: { id: 'layout.title-card', version: '1.0.0' },
      slots: { title: 'Bound local media', kicker: 'Masked trim' }
    },
    {
      path: 'window',
      stage: 'dom',
      component: { id, version: '1.0.0' },
      startFrame: 1,
      durationFrames: 4
    }
  ]
}
const mediaLayer = {
  instancePath: 'window',
  video: 'assets/window.mp4',
  mask: 'assets/window.png',
  sourceStartFrame: 2,
  rect: { x: 20, y: 25, w: 128, h: 64 }
}
const build = (name, extra = {}) =>
  compileAssembly(doc, {
    root,
    outDir: join(root, 'out', 'local-media', name),
    themeId,
    theme,
    mediaLayer,
    quality: { audio: { src: soundtrack, lufs: -24, truePeakDbtp: -1, toleranceLu: 8 } },
    ...extra
  })
const complete = await runAssembly(await build('whole'), timing)
assert.equal(complete.frames, 6)
assert.ok(complete.outFile)
const sliced = await runAssembly(await build('sliced'), { ...timing, segmentFrames: 3, resume: true })
assert.equal(sliced.frames, 6)
assert.ok(sliced.outFile)
const pixels = (file) => ffmpeg(['-i', file, '-map', '0:v:0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
const completeRGB = pixels(complete.outFile)
const slicedRGB = pixels(sliced.outFile)
assert.equal(completeRGB.length, 6 * width * height * 3)
const point = (source, frame, x, y) => {
  const i = ((frame * height + y) * width + x) * 3
  return [...source.subarray(i, i + 3)]
}
const close = (a, b, tolerance, note) =>
  assert.ok(
    a.every((channel, i) => Math.abs(channel - b[i]) < tolerance),
    note + ': ' + a + ' != ' + b
  )
const observed = []
for (let i = 0; i < 6; i++) {
  const inside = point(completeRGB, i, 42, 52)
  const masked = point(completeRGB, i, 125, 52)
  const outside = point(completeRGB, i, 14, 52)
  close(point(slicedRGB, i, 42, 52), inside, 4, 'same output after a technical split')
  close(masked, point(completeRGB, 0, 125, 52), 5, 'alpha-cut region preserves background')
  close(outside, point(completeRGB, 0, 14, 52), 5, 'pixels outside declared rectangle remain unchanged')
  close(
    inside,
    i > 0 && i < 5 ? expectedRGB[i + 1] : point(completeRGB, 0, 42, 52),
    23,
    'exact source frame / absent window'
  )
  observed.push({ outputFrame: i, inside, masked, outside })
}
const pcm = (file) => ffmpeg(['-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'])
const sound = pcm(complete.outFile)
const amplitude = (frequency) => {
  let cos = 0
  let sin = 0
  for (let i = 4800; i < 14400; i++) {
    const value = sound.readInt16LE(i * 2)
    const phase = (i * 2 * Math.PI * frequency) / 48000
    cos += value * Math.cos(phase)
    sin += value * Math.sin(phase)
  }
  return Math.hypot(cos, sin) / 9600
}
assert.ok(amplitude(997) > 1000 && amplitude(241) < amplitude(997) / 50, 'declared narration, not embedded video audio')
assert.deepEqual(sound, pcm(sliced.outFile), 'noninterrupted soundtrack uses the same sample sequence on both paths')

await assert.rejects(
  build('missing-source-time', { mediaLayer: { ...mediaLayer, sourceStartFrame: 7 } }),
  /E_MEDIA_LAYER:.*half-open/
)
await assert.rejects(
  build('foreign-url', { mediaLayer: { ...mediaLayer, video: 'https://outside.invalid/footage.mp4' } }),
  /E_MEDIA_LAYER/
)
await assert.rejects(
  build('unbound-mask', { mediaLayer: { ...mediaLayer, mask: 'assets/other.png' } }),
  /E_MEDIA_LAYER:.*other\.png/
)
await assert.rejects(
  build('unknown-instance', { mediaLayer: { ...mediaLayer, instancePath: 'not-a-panel' } }),
  /E_MEDIA_LAYER/
)
renameSync(mask, mask + '.backup')
try {
  await assert.rejects(build('missing-mask'), /window\.png/)
} finally {
  renameSync(mask + '.backup', mask)
}
const damaged = await build('damaged-copy')
const copy = damaged.artifact.assetFiles.find((entry) => entry.logicalPath === 'assets/window.mp4')
assert.ok(copy)
writeFileSync(copy.diskPath, 'not the declared video')
await assert.rejects(runAssembly(damaged, timing), /E_CAPTURE_CREDENTIAL_MISMATCH.*window\.mp4/)
assert.equal(existsSync(join(damaged.outDir, 'out.mp4')), false)
console.log(JSON.stringify({ observed, soundtrack: { narration997: amplitude(997), embedded241: amplitude(241) } }))
