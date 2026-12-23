import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly } from '@framegantry/compiler'
import { buildHyperframesArgv, renderArtifact } from '@framegantry/runtime'
import { postprocess } from '@framegantry/postprocess'

const toolchainRoot = process.cwd()
mkdirSync('out', { recursive: true })
const root = mkdtempSync(join(toolchainRoot, 'out/dot-'))
const outDir = join(root, 'output')
const component = join(root, 'components/effects/dot')
mkdirSync(join(component, 'src'), { recursive: true })
const theme = {
  id: 'night',
  primitives: {},
  semantic: {
    'color.surface': '#142036',
    'color.accent': '#ffb642'
  }
}
const manifest = {
  manifestVersion: '1.2.0',
  id: 'effect.dot',
  version: '1.0.0',
  modality: 'dom',
  granularity: 'effect',
  inputs: [],
  children: null,
  assets: [],
  timing: {},
  acceptance: {},
  failureHints: {},
  license: { source: 'local drawing', license: 'MIT', redistributable: true },
  randomness: { usesSeed: false },
  themeTokens: { consumes: ['color.surface', 'color.accent'], optional: [] },
  capabilities: { requiresThree: false, requiresWebGL: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: false, awaitReady: true, deterministic: true }
}
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(
  join(component, 'src/index.ts'),
  `
export default {
  mount(state, ctx) {
    ctx.dom.box({ x: 0, y: 0, w: 320, h: 180, background: 'color.surface' })
    state.dot = ctx.dom.box({ x: 12, y: 82, w: 16, h: 16, background: 'color.accent' })
  },
  drawAt({ el, clock, frames }) {
    el.dot.set({ x: 12 + 280 * clock.localFrame / Math.max(1, frames - 1) })
  }
}
`
)
const composition = { id: 'moving-dot', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 7 }
const assembly = {
  assemblyVersion: 'qpa/1.1.0',
  composition,
  theme: { base: theme.id },
  components: [{ path: 'marker', stage: 'dom', component: { id: manifest.id, version: manifest.version } }]
}
writeFileSync(join(root, 'input.json'), JSON.stringify({ assembly, theme }))
const compiled = await compileAssembly(assembly, { root, toolchainRoot, outDir, theme, themeId: theme.id })
const { artifact, plan } = compiled
const capture = { workers: 1, envDrift: false }
const buildArgv = (range) =>
  buildHyperframesArgv({
    ...capture,
    range,
    compositionFile: artifact.entry,
    outDir: join(outDir, 'frames'),
    compositionWidth: plan.compositionWidth,
    compositionHeight: plan.compositionHeight,
    fps: plan.fps
  })
const result = await renderArtifact(artifact, plan, {
  ...capture,
  root: toolchainRoot,
  outDir,
  argv: buildArgv(),
  buildArgv,
  selfCompare: false
})
const { first, runId, audioTracks } = result
if (!runId || first.frames.count !== composition.durationFrames || first.frames.naming.gaps.length)
  throw Error('incomplete capture')
const movie = await postprocess({
  framesDir: first.frames.dir,
  fps: plan.fps,
  audio: null,
  audioTracks,
  encodeSpec: { ...plan.encodeSpec, streamLayout: 'video' },
  target: { lufs: null, truePeakDbtp: null },
  outFile: join(outDir, 'dot.mp4')
})
console.log({ runId, count: first.frames.count, file: movie.mediaPath, audioError: movie.audioError })
