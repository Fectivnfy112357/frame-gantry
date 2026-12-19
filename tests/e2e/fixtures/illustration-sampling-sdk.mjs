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

// One source for each actual vector: the SVG path and the paper-cut atom
// both draw the same rings that the illustration sampler adopts.
const paperCut = {
  id: 'paper-cut',
  kind: 'outline',
  fillRule: 'evenodd',
  rings: [ring(33, 7, 30, 20), ring(42, 10, 13, 12)]
}
const domId = 'shot.visible-sampling-sources'
const domComponent = join(root, 'components/shots/visible-sampling-sources')
const vectorDesign = { ...base, sampling: { count: 76, regions: [outline, paperCut, coverage] } }
writeFileSync(
  join(component, 'src/index.ts'),
  'export default { mount(el, {authoring,pixi}) { authoring.solve.illustrate(pixi,' +
    JSON.stringify(vectorDesign) +
    ') }, drawAt() {} }'
)
mkdirSync(join(domComponent, 'src'), { recursive: true })
const domManifest = JSON.parse(readFileSync(join(component, 'manifest.json'), 'utf8'))
writeFileSync(
  join(component, 'manifest.json'),
  JSON.stringify({
    ...domManifest,
    timing: { durationFrames: 2, cutPointsDeclared: [] }
  })
)
writeFileSync(
  join(domComponent, 'manifest.json'),
  JSON.stringify({
    ...domManifest,
    id: domId,
    modality: 'dom',
    themeTokens: { consumes: ['color.accent', 'color.success', 'color.warning'], optional: [] },
    timing: { durationFrames: 2, cutPointsDeclared: [] },
    capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: true }
  })
)
const asSvgPath = (rings) => rings.map((line) => 'M' + line.map(([x, y]) => x + ',' + y).join('L') + 'Z').join(' ')
writeFileSync(
  join(domComponent, 'src/index.ts'),
  `
  export default {
    mount(el, {dom}) {
      dom.vectorLayer({
        width: ${width}, height: ${height},
        atoms:[{kind:'path',closed:true,contours:${JSON.stringify(paperCut.rings)},
          stroke:{token:'color.success',width:2}}]
      })
      dom.tree({children:[{
        id:'authored-mark', tag:'svg', attrs:{width:${width},height:${height}},
        style:{x:0,y:0}, children:[
          {tag:'path',attrs:{d:${JSON.stringify(asSvgPath(outline.rings))},fill:'none',fillRule:'evenodd',
            stroke:'color.accent',strokeWidth:2}},
          {id:'independent-letter',tag:'text',text:'H',attrs:{x:44,y:19,fontSize:10,fill:'color.warning'}}
        ]
      }]})
    },
    drawAt(ctx) { ctx.dom.get('independent-letter').set({visible:ctx.frameIndex > 0}) }
  }`
)
const vectorRecord = await runAssembly(
  await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'visible-sampling', width, height, durationFrames: 2, fps: 24, seed: 7 },
      theme: { base: themeId },
      components: [
        { path: 'sampled', component: { id, version: '1.0.0' }, stage: 'pixi' },
        { path: 'source', component: { id: domId, version: '1.0.0' }, stage: 'dom' }
      ]
    },
    { root, themeId, theme: loadTheme(root, themeId), outDir: join(root, 'out', 'visible-sampling') }
  )
)
assert.equal(vectorRecord.frames, 2)
const beforeLetter = decode(readFileSync(join(vectorRecord.framesDir, 'frame_000001.png')))
const withLetter = decode(readFileSync(join(vectorRecord.framesDir, 'frame_000002.png')))
const exact = (image, tint) => {
  const indices = []
  for (let i = 0; i < width * height; i++) {
    if (image.subarray(i * 4, i * 4 + 4).equals(tint)) indices.push(i)
  }
  return indices
}
const marksBefore = exact(beforeLetter, Buffer.from([19, 247, 75, 255]))
assert.ok(
  marksBefore.some((i) => i % width < 23),
  'native SVG-ring placement must be mounted'
)
assert.ok(
  marksBefore.some((i) => i % width >= 33 && i % width < 63),
  'native paper-cut placement must be mounted'
)
assert.deepEqual(exact(withLetter, Buffer.from([19, 247, 75, 255])), marksBefore)
assert.ok(exact(beforeLetter, Buffer.from([56, 189, 248, 255])).length > 0, 'the authored SVG outline actually painted')
assert.ok(exact(beforeLetter, Buffer.from([34, 197, 94, 255])).length > 0, 'the paper cut vector actually painted')
const letterInk = []
for (let i = 0; i < width * height; i++) {
  const [r, g, b] = withLetter.subarray(i * 4, i * 4 + 3)
  if (r > 210 && g > 140 && b < 70) letterInk.push(i)
}
assert.ok(
  letterInk.some((i) => !withLetter.subarray(i * 4, i * 4 + 4).equals(beforeLetter.subarray(i * 4, i * 4 + 4))),
  'the second frame visibly paints independently rendered title pixels'
)
assert.ok(
  letterInk.every(
    (i) => i % width >= 42 && i % width < 55 && Math.floor(i / width) >= 10 && Math.floor(i / width) < 22
  ),
  'true text is wholly inside the paper cut counter'
)
assert.ok(
  letterInk.every((i) => !marksBefore.includes(i)),
  'rendered letter never becomes a sample target'
)
