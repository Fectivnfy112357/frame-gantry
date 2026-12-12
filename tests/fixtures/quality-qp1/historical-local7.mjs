import { createRequire } from 'node:module'
import { lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brief, drawHandCanvas, viewport } from './scene.ts'

const [install, output, delivery] = process.argv.slice(2)
if (!install || !output || !['initial', 'variant'].includes(delivery)) throw Error('usage: historical-local7.mjs <existing-install-root> <output> <initial|variant>')
const installed = createRequire(join(resolve(install), 'package.json'))
const entry = installed.resolve('@framegantry/sdk')
const packageRoot = resolve(entry, '../../../../..')
const meta = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))
if (meta.version !== '0.1.1-local.7') throw Error('wrong baseline: ' + meta.version)
const { run } = await import(pathToFileURL(entry).href)
const root = resolve(output)
const dir = join(root, 'components/shots/qp1-hand-baseline')
mkdirSync(join(dir, 'src'), { recursive: true })
if (!lstatSync(join(root,'node_modules'),{throwIfNoEntry:false})) symlinkSync(join(resolve(install),'node_modules'),join(root,'node_modules'),'dir')
const manifest = JSON.parse(readFileSync(join(packageRoot, 'components/shots/blacksilentplain/manifest.json'), 'utf8'))
const [width, height, frames] = viewport(delivery)
const id = 'shot.qp1-hand-baseline'
manifest.id = id
manifest.timing.durationFrames = frames
const roles = { background:'color.surface', paper:'color.text', blue:'color.accent', gold:'color.warning', teal:'color.success', glow:'color.muted' }
const shape = Object.fromEntries(Object.entries(brief).filter(([k])=>!Object.hasOwn(roles,k)))
const palette = Object.fromEntries(Object.entries(roles).map(([k,role])=>[role,{value:brief[k],reason:'frozen QP1 comparison palette'}]))
manifest.themeTokens = { consumes: Object.values(roles), optional: [] }
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(join(dir, 'src/index.ts'), [
  'const draw = ' + drawHandCanvas.toString(),
  'const data = ' + JSON.stringify(shape),
  'const roles = ' + JSON.stringify(roles),
  'let canvas: HTMLCanvasElement',
  'export function mount(el: HTMLElement) { canvas = document.createElement("canvas"); canvas.width = ' + width + '; canvas.height = ' + height + '; el.append(canvas) }',
  'export function drawAt(ctx: {frameIndex: number, theme: Record<string,string>}) { const colors = Object.fromEntries(Object.entries(roles).map(([key, role]) => [key, ctx.theme[role]])); draw(canvas, {...data,...colors}, ctx.frameIndex, ' + frames + ') }'
].join('\n'))
const project = { id: 'qp1-history-' + delivery, fps: brief.fps, width, height, durationFrames: frames, seed: 17, theme: { base: 'dark-grid', overrides: palette }, timeline: [{ id: 'hand', component: { id, version: manifest.version }, startFrame: 0, durationFrames: frames }] }
writeFileSync(join(root, 'project.json'), JSON.stringify(project, null, 2))
console.log(JSON.stringify({ entry, version:meta.version, delivery, width, height, frames, rangeText: process.env.QP1_RANGE ?? '0:29' }))
const result = await run(project, { root, outDir: join(root, 'out/render'), entry: 'render', workers: 1, envDrift: false, format: 'png-sequence', rangeText: process.env.QP1_RANGE ?? '0:29' })
const summary = { frames: result.framesCount, exitCode: result.exitCode, status: result.fingerprint?.status, reportPath: result.reportPath, nonPass: result.verdicts.filter(v=>v.status!=='pass').map(v=>[v.ruleId,v.status,v.current]) }
writeFileSync(join(root, 'summary.json'), JSON.stringify(summary,null,2))
console.log(JSON.stringify(summary))
process.exitCode = result.exitCode
