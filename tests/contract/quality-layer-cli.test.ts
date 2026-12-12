import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, join } from 'node:path'
import test from 'node:test'
import {
  compileAssembly,
  loadTheme,
  renderArtifact,
  buildHyperframesArgv
} from '../../packages/sdk/api/src/assembly-entry.ts'
import { run } from '../../packages/sdk/api/src/run.ts'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

const chrome = findCaptureBrowser(process.env, homedir())
const fixture = 'tests/fixtures/component-roots/ext04/shots/lutfilm'
function sample(hardCut = false) {
  mkdirSync('out', { recursive: true })
  const dir = mkdtempSync(resolve('out/dev-layers-'))
  const root = join(dir, 'components')
  const shot = join(root, 'shots/lutlayer')
  mkdirSync(join(shot, 'src'), { recursive: true })
  const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
  const lut = JSON.stringify({
    ...json(fixture + '/lut.json'),
    lutVersion: 'fglut/1.1.0',
    scope: 'layers',
    layers: ['backdrop'],
    includesDisplayReference: false
  })
  writeFileSync(join(shot, 'lut.json'), lut)
  const manifest = json(fixture + '/manifest.json')
  manifest.id = 'shot.lutlayer'
  if (hardCut) {
    manifest.timing = { cutPointsDeclared: [2] }
    manifest.themeTokens.consumes.push('color.text')
  }

  manifest.assets[0].sha256 = createHash('sha256').update(lut).digest('hex')
  manifest.assets[0].bytes = Buffer.byteLength(lut)
  writeFileSync(join(shot, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(shot, 'src/index.ts'),
    `export default {
 mount(el,opts){opts.asset("lut.json");opts.dom.box({id:'ref',x:0,y:0,w:40,h:40,background:'color.surface'})},
 drawAt(ctx){ctx.fill(${hardCut ? "ctx.frameIndex>=2?'color.text':'color.accent'" : "'color.accent'"});ctx.dom.get('ref').set({x:ctx.frameIndex*40})}
 }`
  )
  const project = json('tests/fixtures/projects/ext04-film-grade.json')
  project.timeline[0].component.id = manifest.id
  writeFileSync(join(dir, 'project.json'), JSON.stringify(project))
  return { dir, root, project }
}
function pixel(file: string, x: number) {
  const png = PNG.sync.read(readFileSync(file))
  const offset = (10 * png.width + x) * 4
  return [...png.data.subarray(offset, offset + 3)]
}
test('CT-LAYER-CLI-01 真实 CLI 仅调背景，DOM 参考块不变', { skip: !chrome }, () => {
  const { dir, root } = sample()
  const out = join(dir, 'film')
  const res = spawnSync(
    process.execPath,
    [
      'packages/sdk/cli/src/index.ts',
      'render',
      '--project',
      join(dir, 'project.json'),
      '--out',
      out,
      '--format',
      'mp4',
      '--components-dir',
      root,
      '--json'
    ],
    { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } }
  )
  const details = dir + ' ' + res.stderr + ' ' + res.stdout.slice(0, 500)
  assert.ok([0, 12].includes(res.status ?? -1), details)
  const source = join(out, 'frames/frame_000001.png')
  const graded = join(out, 'frames/composited/frame_000001.png')
  assert.deepEqual(pixel(source, 160), [56, 189, 248], details)
  assert.deepEqual(pixel(graded, 160), [189, 56, 248])
  assert.deepEqual(pixel(graded, 10), [15, 23, 42])
  assert.deepEqual(pixel(graded, 10), pixel(source, 10))
  const decoded = join(dir, 'decoded.png')
  const ff = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', join(out, 'out.mp4'), '-frames:v', '1', decoded])
  assert.equal(ff.status, 0, String(ff.stderr))
  const [r, g] = pixel(decoded, 160)
  assert.ok(r! > g!)
})
test('CT-LAYER-SDK-01 分段及续渲按绝对帧合成同一序列', { skip: !chrome }, async () => {
  const { dir, project } = sample()
  const root = process.cwd()
  const outDir = join(dir, 'segmented')
  const themeId = 'dark-grid'
  const { artifact, plan } = await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'split', width: 320, height: 180, durationFrames: 4, fps: 24, seed: 1 },
      theme: { base: themeId },
      components: [{ path: 'main', component: project.timeline[0].component, stage: 'dom' }]
    },
    { root: dir, toolchainRoot: root, outDir, theme: loadTheme(root, themeId), themeId }
  )
  const argv = buildHyperframesArgv({
    compositionFile: artifact.entry,
    outDir: join(outDir, 'frames'),
    fps: 24,
    compositionWidth: 320,
    compositionHeight: 180,
    workers: 1,
    envDrift: false
  })
  const render = () =>
    renderArtifact(artifact, plan, {
      root,
      outDir,
      workers: 1,
      envDrift: false,
      argv,
      segments: [
        { index: 0, start: 0, end: 1, frames: 2 },
        { index: 1, start: 2, end: 3, frames: 2 }
      ]
    })
  const first = await render()
  for (let f = 0; f < 4; f++) {
    const file = join(first.finalFrames.dir, 'frame_00000' + (f + 1) + '.png')
    assert.deepEqual(pixel(file, 40 * f + 10), [15, 23, 42], file)
    assert.deepEqual(pixel(file, 200), [189, 56, 248])
  }
  const again = await render()
  assert.notEqual(first.finalFrames.dir, again.finalFrames.dir)
  assert.deepEqual(first.finalFrames.frameFileSha256, again.finalFrames.frameFileSha256)
  assert.equal(
    again.segments.every((s) => s.durationMs === 0),
    true
  )
})
test('CT-LAYER-CLI-03 候选装配入口读取随包字体并给出调色后帧目录', { skip: !chrome }, () => {
  const { dir, project } = sample()
  const out = join(dir, 'candidate')
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'graded', width: 320, height: 180, durationFrames: 4, fps: 24, seed: 1 },
    theme: { base: 'font-present' },
    components: [{ path: 'main', component: project.timeline[0].component, stage: 'dom' }]
  }
  writeFileSync(join(dir, 'a.json'), JSON.stringify(doc))
  const result = spawnSync(
    process.execPath,
    [resolve('packages/sdk/cli/src/assembly-entry.ts'), 'render', '--assembly', 'a.json', '--out', out, '--json'],
    { cwd: dir, encoding: 'utf8' }
  )
  assert.equal(result.status, 12, dir + ' ' + result.stderr)
  const payload = JSON.parse(result.stdout)
  assert.equal(payload.frames, 4)
  assert.match(readFileSync(join(out, 'index.html'), 'utf8'), /PresentSans/)
  assert.deepEqual(pixel(join(payload.framesDir, 'frame_000001.png'), 160), [189, 56, 248])
  assert.deepEqual(pixel(join(payload.framesDir, 'frame_000001.png'), 10), [15, 23, 42])
})
test('CT-LAYER-CLI-02 内部曝光按真实分数帧采两次，再分层调色', { skip: !chrome }, async () => {
  const { dir, root, project } = sample(true)
  const outDir = join(dir, 'blur')
  const result = await run(project, {
    entry: 'render',
    root: process.cwd(),
    outDir,
    workers: 1,
    envDrift: false,
    componentRoots: [root],
    format: 'mp4',
    motionBlur: { samples: 2, shutter: 1, authorized: true }
  })
  assert.ok([0, 12].includes(result.exitCode), dir + ' ' + result.exitCode)
  const layers = JSON.parse(readFileSync(join(outDir, 'grade-layers.json'), 'utf8'))
  const ref = layers.layers.find((l: { id: string }) => l.id === 'dom')
  const png = PNG.sync.read(readFileSync(join(ref.dir, 'frame_000001.png')))
  const alpha = (x: number) => png.data[(10 * png.width + x) * 4 + 3]
  assert.deepEqual([alpha(2), alpha(10), alpha(20), alpha(50), alpha(60)], [0, 128, 255, 128, 0], dir)
  assert.deepEqual(pixel(join(outDir, 'frames/composited/frame_000001.png'), 160), [189, 56, 248])
  const background = layers.layers.find((l: { id: string }) => l.id === 'backdrop')
  assert.deepEqual(pixel(join(background.dir, 'frame_000002.png'), 200), [56, 189, 248])
  assert.deepEqual(pixel(join(background.dir, 'frame_000003.png'), 200), [226, 232, 240])
  const logs = readdirSync(resolve(ref.dir, '../..')).filter((f) => f.endsWith('.log'))
  assert.equal(logs.length, 4 * 2 * 2)
  for (let frame = 1; frame <= 4; frame++) {
    const suffix = 'frame_00000' + frame + '.png'
    assert.deepEqual(pixel(join(outDir, 'frames', suffix), 10 + 40 * (frame - 1)), [15, 23, 42])
  }
})
