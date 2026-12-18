import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { accessSync, constants, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly, loadTheme, runAssembly } from '@framegantry/sdk'

const project = process.cwd()
// runAssembly uses the npm consumer root to find its installed render launcher.
const root = project
const output = join(root, 'out', 'illustration-static-parity')
const dir = join(root, 'components/hud/illustration-parity')
accessSync(join(root, 'node_modules/.bin/hyperframes'), constants.X_OK)
mkdirSync(output, { recursive: true })
mkdirSync(join(dir, 'src'), { recursive: true })
const design = {
  width: 272,
  height: 340,
  background: '#e4e9ec',
  slots: { count: 14, band: 0.2, material: 'warning' }
}
const manifest = {
  manifestVersion: '1.2.0',
  id: 'hud.illustration-parity',
  version: '1.0.0',
  granularity: 'hud',
  modality: 'pixi',
  inputs: [],
  children: null,
  themeTokens: { consumes: [], optional: [] },
  assets: [],
  license: null,
  timing: {},
  randomness: { usesSeed: false },
  acceptance: { maxStillFrames: 0 },
  capabilities: { requiresWebGL: true, requiresThree: false, requiresPixi: true, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: { G29: 'colors are declared by the illustration input' }
}
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(
  join(dir, 'src/index.ts'),
  'export default { mount(_, {authoring,pixi}) { authoring.solve.illustrate(pixi, ' +
    JSON.stringify(design) +
    ') },drawAt(){} }'
)

const expected = join(output, 'standalone.png')
const staticRun = spawnSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `
      import { registerHooks } from 'node:module'
      import { writeFileSync } from 'node:fs'
      registerHooks({ resolve(specifier, ctx, next) {
        if (/(three|compiler|puppeteer|hyperframes)/i.test(specifier))
          throw new Error('unexpected standalone engine dependency: ' + specifier)
        return next(specifier, ctx)
      } })
      const { illustrate } = await import('@framegantry/sdk/illustrate')
      const { design, expected } = JSON.parse(process.argv[1])
      writeFileSync(expected, illustrate(design))
    `,
    JSON.stringify({ design, expected })
  ],
  { cwd: project, encoding: 'utf8', timeout: 20_000 }
)
assert.ifError(staticRun.error)
assert.equal(staticRun.status, 0, staticRun.stderr)

const themeId = 'dark-grid'
const compiled = await compileAssembly(
  {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: 'illustration-parity',
      width: design.width,
      height: design.height,
      durationFrames: 1,
      fps: 24,
      seed: 1
    },
    theme: { base: themeId },
    components: [{ path: 'art', stage: 'pixi', component: { id: manifest.id, version: manifest.version } }]
  },
  { root, outDir: join(output, 'capture'), themeId, theme: loadTheme(root, themeId) }
)
let result
try {
  result = await runAssembly(compiled, { format: 'png-sequence', workers: 1 })
} catch (cause) {
  if (cause?.code !== 'E_ASSEMBLY_CAPTURE') throw cause
  // The installed test harness deletes its temporary root even on failure.
  // Save only known startup error categories, not full log text or env values.
  let log
  try {
    log = readFileSync(join(output, 'capture', 'hyperframes.log'), 'utf8')
  } catch {
    throw new Error('Installed Pixi capture failed; producer log unavailable', { cause })
  }
  const spawnFailure = log.match(/^spawn error: .*? (ENOENT|EACCES|EPERM|ENOTDIR|ENOEXEC)$/m)?.[1]
  const diagnostics = [
    spawnFailure && 'launcher spawn: ' + spawnFailure,
    /Cannot find (?:module|package)|ERR_MODULE_NOT_FOUND/.test(log) && 'module resolution failed',
    /Failed to launch|browser process|No usable sandbox/i.test(log) && 'browser launch failed'
  ].filter(Boolean)
  throw new Error('Installed Pixi capture failed; ' + (diagnostics.join('; ') || 'no recognized startup diagnostic'), {
    cause
  })
}
assert.equal(result.frames, 1)
assert.ok(result.framesDir)
const actual = join(result.framesDir, 'frame_000001.png')

function decode(file) {
  const png = readFileSync(file)
  assert.equal(png.readUInt32BE(16), design.width)
  assert.equal(png.readUInt32BE(20), design.height)
  const child = spawnSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    file,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-threads',
    '1',
    'pipe:1'
  ])
  assert.ifError(child.error)
  assert.equal(child.status, 0, child.stderr.toString())
  assert.equal(child.stdout.length, design.width * design.height * 4)
  return child.stdout
}
const standalone = decode(expected)
const assembled = decode(actual)
let colored = 0
for (let i = 0; i < standalone.length; i += 4) {
  if (standalone[i] !== 228 || standalone[i + 1] !== 233 || standalone[i + 2] !== 236) colored++
}
assert.ok(colored > 100, 'the matched image must have actual artwork')
assert.equal(assembled.compare(standalone), 0, 'every RGBA pixel must match across the two installed SDK entrypoints')
