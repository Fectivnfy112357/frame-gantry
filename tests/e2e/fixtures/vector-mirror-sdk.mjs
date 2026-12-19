import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly, loadTheme, runAssembly } from '@framegantry/sdk'

const root = process.cwd()
const width = 192
const height = 112
const id = 'shot.compound-vector'
const component = join(root, 'components/shots/compound-vector')
const inks = {
  surface: [15, 23, 42],
  accent: [56, 189, 248],
  success: [34, 197, 94],
  warning: [251, 191, 36],
  text: [226, 232, 240]
}
mkdirSync(join(component, 'src'), { recursive: true })
writeFileSync(
  join(component, 'manifest.json'),
  JSON.stringify({
    manifestVersion: '1.2.0',
    id,
    version: '1.0.0',
    granularity: 'shot',
    modality: 'dom',
    inputs: [],
    children: null,
    themeTokens: { consumes: Object.keys(inks).map((token) => 'color.' + token), optional: [] },
    assets: [],
    license: { source: 'self', license: 'MIT', redistributable: true },
    timing: { durationFrames: 1, cutPointsDeclared: [] },
    randomness: { usesSeed: false },
    acceptance: {},
    capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: true },
    drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
    failureHints: {}
  })
)
writeFileSync(
  join(component, 'src/index.ts'),
  `
function panel(id, x, s) {
  return {
    id, style: { x, y: 12, w: 64, h: 72, transform: 'scale(' + s + ', ' + Math.abs(s) + ')', transformOrigin: '0 0' },
    children: [{
      id: id + '-svg', tag: 'svg', attrs: { width: 64, height: 72 },
      children: [
        { tag: 'rect', attrs: { x: 4, y: 12, width: 41, height: 35, fill: 'color.success' } },
        { tag: 'path', attrs: { d: 'M8 8H52V64H8Z M20 20H35V40H20Z', fillRule: 'evenodd',
          fill: 'color.accent', stroke: 'color.text', strokeWidth: 4 } },
        { tag: 'rect', attrs: { x: 40, y: 28, width: 20, height: 23, fill: 'color.warning' } }
      ]
    }]
  }
}
export default {
  mount(_el, {dom}) {
    dom.tree({children:[
      {id:'paper',style:{inset:true,background:'color.surface'}},
      panel('normal',12,1), panel('mirrored',178,-1.25)
    ]})
  },
  drawAt() {}
}
`
)
const themeId = 'dark-grid'
const output = await runAssembly(
  await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'compound-vector', width, height, durationFrames: 1, fps: 24, seed: 7 },
      theme: { base: themeId },
      components: [{ path: 'art', component: { id, version: '1.0.0' }, stage: 'dom' }]
    },
    { root, themeId, theme: loadTheme(root, themeId), outDir: join(root, 'out', 'compound-vector') }
  )
)
assert.equal(output.frames, 1)
const rgba = spawnSync(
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
  { input: readFileSync(join(output.framesDir, 'frame_000001.png')) }
)
assert.equal(rgba.status, 0, rgba.stderr.toString())
assert.equal(rgba.stdout.length, width * height * 4)
const pixel = (x, y) => [...rgba.stdout.subarray((width * y + x) * 4, (width * y + x) * 4 + 4)]
const witnesses = [
  // Underlying rectangle paints through the counter but not through the surrounding ink.
  [38, 39, 'success', 145, 46],
  [24, 28, 'accent', 163, 32],
  [32, 44, 'text', 153, 52], // counter stroke
  [20, 64, 'text', 168, 77], // outer stroke
  [60, 46, 'warning', 118, 54], // foreground covers fill
  [64, 51, 'warning', 113, 61], // foreground also covers outer stroke
  // Outer edge is at local x=8, so its 4 px stroke begins at local x=6.
  // Both pixel centres below map strictly inside the backdrop-only strip [4,6).
  [17, 51, 'success', 171, 61],
  [16, 16, 'surface', 173, 17]
]
for (const [x, y, ink, mx, my] of witnesses) {
  assert.deepEqual(pixel(x, y), [...inks[ink], 255], `normal ${ink} at ${x},${y}`)
  assert.deepEqual(pixel(mx, my), [...inks[ink], 255], `mirrored ${ink} at ${mx},${my}`)
}
const rowStroke = (y, from, to) => {
  let exact = 0
  for (let x = from; x < to; x++) {
    if (pixel(x, y).join() === [...inks.text, 255].join()) exact++
  }
  return exact
}
assert.equal(rowStroke(64, 15, 25), 4, 'normal stroke width')
assert.equal(rowStroke(77, 163, 175), 4, 'mirrored 5 px stroke has four full pixels and two half pixels')
assert.notDeepEqual(pixel(165, 77), [...inks.accent, 255], 'half-coverage stroke changes adjacent ink')
console.log(JSON.stringify({ witnesses: witnesses.length * 2, normalStroke: 4, mirroredStroke: 5 }))
