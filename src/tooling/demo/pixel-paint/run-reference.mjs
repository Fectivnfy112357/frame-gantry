import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const fine = process.argv[2] === 'fine'
const output = 'out/pixel-paint-mvp/' + (fine ? 'fine' : 'render')
const input = 'out/pixel-paint-mvp/input-' + (fine ? 'fine' : 'standard')
const component = input + '/root/hud/local-badge'
mkdirSync(component + '/src', { recursive: true })
cpSync('src/tooling/demo/pixel-paint/reference-scene.ts', component + '/src/index.ts')
cpSync('src/tooling/demo/pixel-paint/art-direction.ts', component + '/src/art-direction.ts')
const manifest = JSON.parse(readFileSync('tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json', 'utf8'))
manifest.themeTokens.consumes = []
manifest.acceptance.colorDeviation.sampleRegions = []
writeFileSync(component + '/manifest.json', JSON.stringify(manifest))

const project = JSON.parse(readFileSync('tests/fixtures/projects/custom-root.json', 'utf8'))
const size = fine ? 1536 : 768
Object.assign(project, { width: size, height: size, id: 'pixel-paint-mvp' })
project.timeline[0].slots.label = fine ? 'fine' : 'standard'
const file = input + '/project.json'
writeFileSync(file, JSON.stringify(project, null, 2))

const start = performance.now()
const run = spawnSync(process.execPath, [
  'packages/sdk/cli/src/index.ts', 'render', '--project', file, '--components-dir', input + '/root',
  '--range', '0', '--format', 'png-sequence', '--out', output
], { stdio: 'inherit' })
console.log(JSON.stringify({ exit: run.status, elapsedMs: Math.round(performance.now() - start) }))
if (![0, 12].includes(run.status)) throw new Error('Render refused or failed')
