import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const label = process.argv[2] ?? 'reference'
if (!['reference', 'alternate', 'attached-return', 'courier', 'fabric-study', 'courier-fabric',
  'color-study', 'courier-color'].includes(label)) {
  throw new Error('Unknown figure demo: ' + label)
}
const root = 'out/pixel-figure/' + label
const component = root + '/input/hud/local-badge'
mkdirSync(component + '/src', { recursive: true })
const source = label.startsWith('courier') ? 'courier' : 'portrait'
cpSync('src/tooling/demo/pixel-figure/' + source + '.ts', component + '/src/index.ts')
cpSync('tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json', component + '/manifest.json')
const project = JSON.parse(readFileSync('tests/fixtures/projects/custom-root.json', 'utf8'))
Object.assign(project, { width: 540, height: 780, id: 'pixel-figure-' + label })
project.timeline[0].slots.label = label
const file = root + '/project.json'
writeFileSync(file, JSON.stringify(project, null, 2))
const run = spawnSync(process.execPath, [
  'packages/sdk/cli/src/index.ts', 'render', '--project', file, '--components-dir', root + '/input',
  '--range', '0', '--format', 'png-sequence', '--out', root + '/render'
], { stdio: 'inherit' })
console.log(JSON.stringify({ label, exit: run.status }))
if (![0, 12].includes(run.status)) process.exitCode = run.status ?? 1
