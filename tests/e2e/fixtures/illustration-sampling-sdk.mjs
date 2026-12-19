import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly, loadTheme, runAssembly } from '@framegantry/sdk'
import { illustrate, prepareIllustration } from '@framegantry/sdk/illustrate'

const root = process.cwd()
const width = 96
const height = 64
const id = 'shot.sampled-illustration'
const ring = (x, y, w, h) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h]
]
const base = { width, height, background: '#101010', colors: { highlight: '#13f74b' }, slots: { count: 4 } }
const outline = { id: 'cutout', kind: 'outline', fillRule: 'evenodd', rings: [ring(1, 1, 22, 30), ring(6, 6, 11, 20)] }
const coverage = {
  id: 'stamp',
  kind: 'coverage',
  origin: [76, 0],
  width: 20,
  height: 20,
  scale: 1,
  source: 'measured',
  errorNote: 'Pixel grid quantized to byte coverage; subpixel boundaries unknown',
  samples: Array.from({ length: 400 }, (_, i) => (i % 20 >= 10 ? 255 : 0))
}
const sampling = { count: 57, regions: [outline, coverage] }
const design = { ...base, sampling }
const png = illustrate(design)
assert.deepEqual(illustrate({ ...base, sampling: { ...sampling, regions: [...sampling.regions].reverse() } }), png)
assert.deepEqual(illustrate({ ...base, sampling: { ...sampling, count: 0 } }), illustrate(base))
assert.deepEqual(prepareIllustration(design).paint(), png)
assert.throws(
  () => illustrate({ ...base, sampling: { count: 1, regions: [{ ...coverage, errorNote: '' }] } }),
  /errorNote/
)
assert.throws(() => illustrate({ ...base, sampling: { count: 1, regions: [{ ...outline, rings: [] }] } }), /rings/)
assert.throws(() => illustrate({ ...base, sampling: { density: 1e6, regions: [outline] } }), /consumer budget/)
const subpixel = [
  { ...outline, id: 'thin-outline', rings: [ring(1.75, 1.75, 0.2, 0.2)] },
  {
    ...coverage,
    id: 'thin-coverage',
    origin: [1, 1],
    width: 4,
    height: 4,
    scale: 4,
    samples: Array.from({ length: 16 }, (_, i) => (i === 15 ? 255 : 0))
  }
]
for (const region of subpixel) {
  assert.throws(
    () => illustrate({ ...base, sampling: { count: 1, regions: [region] } }),
    new RegExp(region.id + '.*covered pixel center')
  )
}
const duplicate = { ...outline, rings: [outline.rings[0], outline.rings[0]] }
assert.throws(() => illustrate({ ...base, sampling: { count: 1, regions: [duplicate] } }), /placed 0/)
assert.notDeepEqual(
  illustrate({ ...base, sampling: { count: 1, regions: [{ ...duplicate, fillRule: 'nonzero' }] } }),
  illustrate(base)
)
assert.deepEqual(illustrate({ ...base, sampling: { density: 57 / 640, regions: sampling.regions } }), png)
function decode(buffer) {
  const decoded = spawnSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-threads',
      '1',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-threads',
      '1',
      '-pix_fmt',
      'rgba',
      '-f',
      'rawvideo',
      'pipe:1'
    ],
    { input: buffer }
  )
  assert.equal(decoded.status, 0, decoded.stderr.toString())
  assert.equal(decoded.stdout.length, width * height * 4)
  return decoded.stdout
}
const expected = decode(png)
const unmarked = decode(illustrate(base))
const changes = { outline: 0, coverage: 0 }
for (let j = 0; j < width * height; j++) {
  const pixel = expected.subarray(j * 4, j * 4 + 4)
  if (pixel.equals(unmarked.subarray(j * 4, j * 4 + 4))) continue
  assert.deepEqual([...pixel], [19, 247, 75, 255])
  const x = j % width
  const y = Math.floor(j / width)
  if (x >= 1 && x < 23 && y >= 1 && y < 31) {
    assert.ok(!(x >= 6 && x < 17 && y >= 6 && y < 26), 'no points inside cutout')
    changes.outline++
  } else {
    assert.ok(x >= 86 && x < 96 && y < 20, 'only measured positive coverage accepts points')
    changes.coverage++
  }
}
assert.ok(changes.outline > 0 && changes.coverage > 0)

// The foreground marker must not be part of the ripple input. At (19, 2)
// this ripple reads (20, 2), exactly where the selected marker belongs.
for (const finish of ['cel', 'print', 'comic']) {
  const ripple = { mask: ring(17, 0, 4, 6), direction: [1, 0], strength: 1 }
  const withRipple = { ...base, finish, ripple }
  const background = decode(illustrate(withRipple))
  const result = decode(
    illustrate({
      ...withRipple,
      sampling: { count: 1, regions: [{ ...outline, id: 'one-pixel', rings: [ring(20, 2, 1, 1)] }] }
    })
  )
  const markerByte = (2 * width + 20) * 4
  assert.deepEqual([...result.subarray(markerByte, markerByte + 4)], [19, 247, 75, 255])
  assert.deepEqual(result.subarray(0, markerByte), background.subarray(0, markerByte))
  assert.deepEqual(result.subarray(markerByte + 4), background.subarray(markerByte + 4))
}

const component = join(root, 'components/shots/sampled-illustration')
mkdirSync(join(component, 'src'), { recursive: true })
writeFileSync(
  join(component, 'manifest.json'),
  JSON.stringify({
    manifestVersion: '1.2.0',
    id,
    version: '1.0.0',
    granularity: 'shot',
    modality: 'pixi',
    inputs: [],
    children: null,
    themeTokens: { consumes: [], optional: [] },
    assets: [],
    license: { source: 'self', license: 'MIT', redistributable: true },
    timing: { durationFrames: 1, cutPointsDeclared: [] },
    randomness: { usesSeed: false },
    acceptance: {},
    capabilities: { requiresWebGL: true, requiresThree: false, requiresPixi: true, perFrameRender: true },
    drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
    failureHints: {}
  })
)
writeFileSync(
  join(component, 'src/index.ts'),
  'export default { mount(el, {authoring,pixi}) { authoring.solve.illustrate(pixi,' +
    JSON.stringify(design) +
    ') }, drawAt() {} }'
)
const themeId = 'dark-grid'
const record = await runAssembly(
  await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'sampled-illustration', width, height, durationFrames: 1, fps: 24, seed: 7 },
      theme: { base: themeId },
      components: [{ path: 'sampled', component: { id, version: '1.0.0' }, stage: 'pixi' }]
    },
    { root, themeId, theme: loadTheme(root, themeId), outDir: join(root, 'out', 'sampled-illustration') }
  )
)
assert.equal(record.frames, 1)
assert.deepEqual(decode(readFileSync(join(record.framesDir, 'frame_000001.png'))), expected)
console.log(JSON.stringify(changes))
