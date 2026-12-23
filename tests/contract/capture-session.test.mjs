import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { PNG } from 'pngjs'
import { compileAssembly } from '@framegantry/compiler'
import { ASSEMBLY_VERSION, sha256Hex } from '@framegantry/schema'
import {
  renderArtifact,
  buildHyperframesArgv,
  probePage,
  layerCapturePlanOf,
  requestDelivery,
  acceptDelivery,
  queryDelivery
} from '@framegantry/runtime'
import { gradeLayersAndComposite, postprocess } from '@framegantry/postprocess'
import { verifyDelivery, worldFrameVerdicts } from '@framegantry/gates'
import { renderLogGate } from '../../packages/engine/gates/src/mid/render-log.ts'
import { fixtureTheme, fixtureManifest } from '../helpers/engine-fixtures.ts'

const root = process.cwd()
async function fixture(mode) {
  const base = join(root, 'out/capture')
  mkdirSync(base, { recursive: true })
  const outDir = mkdtempSync(join(base, mode + '-'))
  const packagedComponentRoot = join(outDir, 'components-src')
  const component = join(packagedComponentRoot, 'effects/ruler')
  mkdirSync(join(component, 'src'), { recursive: true })
  const manifest = fixtureManifest('effect.ruler', 'dom', ['color.text', 'color.warning'])
  if (mode === 'layers') {
    const entries = []
    for (const b of [0, 255]) for (const g of [0, 255]) for (const r of [0, 255]) entries.push(g, r, b)
    const lut = Buffer.from(
      JSON.stringify({
        lutVersion: 'fglut/1.1.0',
        id: 'grade-ruler',
        version: '1.0.0',
        dim: 2,
        domain: 'srgb',
        range: 'full',
        scope: 'layers',
        layers: ['dom'],
        includesDisplayReference: true,
        entriesSha256: sha256Hex(Buffer.from(entries)),
        entries
      })
    )
    manifest.assets.push({ kind: 'other', path: 'lut.json', bytes: lut.length, required: true, sha256: sha256Hex(lut) })
    writeFileSync(join(component, 'lut.json'), lut)
  }
  const texture = new PNG({ width: 1, height: 1 })
  texture.data.set([243, 245, 250, 255])
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(component, 'src/index.ts'),
    `
  ${mode === 'cold' ? "const firstSeek=new Promise(resolve=>window.addEventListener('hf-seek',resolve,{once:true}))" : ''}
  export default {
    async mount(s,o){
      ${mode === 'failed' ? 'throw Error("late preparation failed")' : ''}
      ${mode === 'delayed' ? 'await new Promise(resolve=>setTimeout(resolve,90))' : ''}
      ${
        mode === 'cold'
          ? `await firstSeek
        console.info('ruler-texture-release '+o.instancePath)`
          : ''
      }
      const pixel=new Image()
      pixel.src='data:image/png;base64,${PNG.sync.write(texture).toString('base64')}'
      await pixel.decode()
      const canvas=new OffscreenCanvas(1,1).getContext('2d')
      canvas.drawImage(pixel,0,0)
      const color=canvas.getImageData(0,0,1,1).data
      s.mark=o.dom.box({x:0,y:o.instancePath==='near'?4:20,w:4,h:8,background:color[0]===243?'color.text':'color.warning'})
      s.ready=pixel.naturalWidth
    },
    drawAt({el,frameIndex}){
      if(el.ready!==1)throw Error("texture not ready")
      el.mark.set({x:8+${mode === 'exposure' ? 16 : 12}*${mode === 'still' ? 0 : 'frameIndex'}})
    }
  }`
  )
  const theme = fixtureTheme()
  const doc = {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'ruler', width: 128, height: 72, fps: 24, durationFrames: 4, seed: 42 },
    theme: { base: theme.id },
    components: ['near', 'far'].map((path) => ({
      path,
      component: { id: manifest.id, version: manifest.version },
      stage: 'dom'
    }))
  }
  const { artifact, plan } = await compileAssembly(doc, {
    root,
    toolchainRoot: root,
    outDir,
    packagedComponentRoot,
    subframe: mode === 'exposure',
    theme,
    themeId: theme.id
  })
  const buildArgv = (range) =>
    buildHyperframesArgv({
      compositionFile: artifact.entry,
      fps: 24,
      workers: 1,
      envDrift: false,
      compositionWidth: 128,
      compositionHeight: 72,
      outDir: join(outDir, 'frames'),
      range
    })
  const render = (start, options = {}) =>
    renderArtifact(artifact, plan, {
      root,
      outDir,
      argv: buildArgv(),
      workers: 1,
      envDrift: false,
      selfCompare: false,
      buildArgv,
      // 多次启动浏览器的分层和曝光捕获共享整个任务的默认时限。
      totalTimeoutMs: options.layerCapture || options.exposure ? undefined : 20000,
      segments: [{ index: 0, start, end: 3, frames: 4 - start }],
      ...options
    })
  return { artifact, plan, render, outDir, buildArgv }
}

function checkPixels(stage, expected) {
  assert.equal(stage.frames.count, expected.length)
  for (const [i, frame] of expected.entries()) {
    const image = PNG.sync.read(
      readFileSync(join(stage.frames.dir, 'frame_' + String(i + 1).padStart(6, '0') + '.png'))
    )
    for (const y of [6, 22])
      for (let j = 0; j < 4; j++) assert.equal(image.data[4 * (image.width * y + 9 + 12 * j)], j === frame ? 243 : 0)
  }
}

test('同步与延迟挂载在真实首帧及非零段首完成，两条标尺独立验证绝对帧和文件顺序', async () => {
  const first = await fixture('normal')
  const { first: reference } = await first.render(0)
  checkPixels(reference, [0, 1, 2, 3])
  assert.throws(() => checkPixels(reference, [1, 0, 2, 3]))
  const { artifact, plan, render } = await fixture('delayed')
  const probe = await probePage({ indexHtml: artifact.entry, readinessTimeoutMs: 5000, families: [] })
  assert.equal(probe.readyPromises.length, 1)
  assert.equal(probe.readyPromises[0].resolved, true)
  const { first: stage } = await render(2)
  checkPixels(stage, [2, 3])
  assert.deepEqual(stage.frames.frameFileSha256, reference.frames.frameFileSha256.slice(2))
  for (const start of [0, 2]) {
    const cold = await fixture('cold')
    const { first: actual } = await cold.render(start)
    assert.match(actual.renderLog.text, /ruler-texture-release near/)
    assert.match(actual.renderLog.text, /ruler-texture-release far/)
    checkPixels(actual, [0, 1, 2, 3].slice(start))
    assert.deepEqual(actual.frames.frameFileSha256, reference.frames.frameFileSha256.slice(start))
  }
  const [archive] = stage.archives
  assert.deepEqual(
    archive.commits.map((c) => c.frame),
    [2, 3]
  )
  assert.match(readFileSync(archive.records.path, 'utf8'), /skip 0/)
  assert.doesNotMatch(stage.renderLog.text, /__renderSdk:commit/)
  assert.equal(
    existsSync(archive.argv.find((a) => a.startsWith('--composition=')).slice('--composition='.length)),
    false
  )
  const debugRoot = process.env.PRODUCER_RENDERS_DIR
    ? resolve(process.env.PRODUCER_RENDERS_DIR, '..')
    : resolve(dirname(realpathSync(join(root, 'node_modules/hyperframes/bin/hyperframes.mjs'))), '../..')
  rmSync(join(debugRoot, '.debug', archive.job, 'compiled/index.html'))
  const gate = () => renderLogGate.run({ root, artifact, plan, frameStage: stage })
  assert.deepEqual(
    gate().map((v) => v.status),
    ['pass']
  )
  stage.archives = reference.archives
  assert.ok(gate().some((v) => v.status === 'block'))
  stage.archives = [archive]
  writeFileSync(archive.compiled.path, 'changed')
  assert.ok(gate().some((v) => v.status === 'block'))
})

test('合法静帧逐帧提交，默认预览不重复绘制，预算超限或挂载失败不能接纳', async () => {
  const still = await fixture('still')
  const { first: stage } = await still.render(0)
  checkPixels(stage, [0, 0, 0, 0])
  assert.deepEqual(
    stage.archives[0].commits.map((c) => c.frame),
    [0, 1, 2, 3]
  )
  await assert.rejects(still.render(0, { recordBudgetBytes: 1 }), /E_CAPTURE_RECORD_BUDGET/)
  const failed = await fixture('failed')
  await assert.rejects(failed.render(0), /E_COMPONENT_MOUNT|E_PAGE_READY|E_ASSEMBLY_CAPTURE/)
})

const split = [
  { index: 0, start: 1, end: 1, frames: 1 },
  { index: 1, start: 2, end: 2, frames: 1 }
]
async function silentDelivery(job, result, composite) {
  const { plan, outDir } = job
  const { runId } = result
  const settings = { runId, encodeSpec: plan.encodeSpec, target: { lufs: null, truePeakDbtp: null } }
  if (composite) {
    assert.throws(() => requestDelivery(outDir, settings), /E_SELECTION_COMPOSITE/)
    assert.throws(() => requestDelivery(outDir, { ...settings, composite: { ...composite } }), /E_SELECTION_COMPOSITE/)
  }
  const request = requestDelivery(outDir, { ...settings, composite })
  assert.equal(request.framesDir, composite?.outDir ?? result.exposure.dir)
  const { receipt } = await postprocess(request)
  const checks = await verifyDelivery(request, receipt)
  assert.ok(
    checks.verdicts.every((v) => v.status === 'pass'),
    JSON.stringify(checks.verdicts)
  )
  acceptDelivery(outDir, { runId, receipt, checks })
  assert.equal(queryDelivery(outDir, { runId })[0].status, 'accepted')
}
test('曝光交付只取子样本累积帧，分数帧绑定损坏仅重抓该段', async () => {
  const job = await fixture('exposure')
  const options = {
    resume: true,
    segments: split,
    exposure: { samples: 2, shutter: 0.5, authorized: true, shot: { start: 0, end: 3 } }
  }
  const captured = await job.render(1, options)
  assert.equal(captured.selection.kind, 'exposure')
  assert.deepEqual(
    captured.selection.archives.map((a) => a.binding.sample),
    captured.exposure.plans.flatMap((p) => p.times)
  )
  assert.ok(captured.selection.archives.every((a) => a.commits[0].seconds === 0))
  await silentDelivery(job, captured)
  const meta = join(captured.segments[0].dir, 'shutter.meta.json')
  const body = JSON.parse(readFileSync(meta))
  body.archives[0].commits.pop()
  writeFileSync(meta, JSON.stringify(body))
  const next = await job.render(1, options)
  assert.deepEqual(
    next.segments.map((s) => !!s.reused),
    [false, true]
  )
})
test('分层交付只取实测调色合成序列，分层回执缺项后不得复用', async () => {
  const job = await fixture('layers')
  const plan = layerCapturePlanOf(job.artifact)
  const buildLayerArgv = (id, range) =>
    job
      .buildArgv(range)
      .map((a) => (a.startsWith('--composition=') ? '--composition=' + plan.binding.entries[id].file : a))
  const options = { resume: true, segments: split, layerCapture: true, buildLayerArgv }
  const captured = await job.render(1, options)
  assert.equal(captured.selection.kind, 'layers')
  const result = await gradeLayersAndComposite(captured.selection.input)
  const layers = [1, 2].map((frame) => ({
    frame,
    x: 9 + 12 * frame,
    y: 5,
    front: 'dom',
    back: 'backdrop',
    expectedFront: [243, 245, 250, 255],
    expectedBack: [0, 0, 0, 255],
    expectedComposite: [245, 243, 250, 255]
  }))
  const check = (extra = {}, stage = captured.first) =>
    worldFrameVerdicts(
      { runId: captured.runId, outDir: job.outDir, layers, composite: result, ...extra },
      undefined,
      stage
    )
  assert.deepEqual(
    check().map((v) => v.status),
    ['pass', 'pass'],
    JSON.stringify(check())
  )
  assert.equal(check({ layers: [{ ...layers[0], front: 'backdrop', back: 'dom' }] })[0].status, 'block')
  assert.equal(check({ layers: [{ ...layers[0], frame: 2 }] })[0].status, 'block')
  assert.notEqual(check({ runId: '0'.repeat(64) })[0].status, 'pass')
  assert.notEqual(check({ composite: { ...result } })[0].status, 'pass')
  assert.notEqual(check({}, { ...captured.first, archives: [] })[0].status, 'pass')
  await silentDelivery(job, captured, result)
  const meta = join(captured.segments[0].dir, 'segment.meta.json')
  const body = JSON.parse(readFileSync(meta))
  body.layer.dom.archive.commits.pop()
  writeFileSync(meta, JSON.stringify(body))
  const next = await job.render(1, options)
  assert.deepEqual(
    next.segments.map((s) => !!s.reused),
    [false, true]
  )
})
