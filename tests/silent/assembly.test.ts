import { join } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { probePage } from '@framegantry/runtime'
import { openFrameSource, scanSequence } from '@framegantry/validator'
import { buildFixture, renderFixture } from '../helpers/assembly.ts'
import { hostStructureGate } from '../../packages/engine/gates/src/pre/host-structure.ts'
import { hostLintGate } from '../../packages/engine/gates/src/pre/host-lint.ts'
import { resourceReadinessGate } from '../../packages/engine/gates/src/probe/resource-readiness.ts'
import { renderLogGate } from '../../packages/engine/gates/src/mid/render-log.ts'
import { sceneCutsGate } from '../../packages/engine/gates/src/post/scene-cuts.ts'
import { regionColorsGate } from '../../packages/engine/gates/src/post/region-colors.ts'
import { tokenToRgb } from '@framegantry/validator'
import { frameContinuityGate } from '../../packages/engine/gates/src/post/frame-continuity.ts'

test('SIL-ASM-01 帧序列正常落盘但后半段变黑', async () => {
  const { plan, result, artifact, resolved } = await renderFixture('fx-silent-black')
  const expectRgb = tokenToRgb(artifact.themeResolved.tokens, 'color.surface')
  assert.ok(expectRgb)
  const stats = scanSequence(openFrameSource(result.finalFrames.dir).frames, {
    regions: [
      {
        key: JSON.stringify([plan.components[0]!.instancePath, 'field']),
        rect: { x: 0, y: 0, width: 320, height: 140 },
        expectRgb,
        maxDelta: 6,
        startFrame: 0,
        endFrame: 240
      }
    ]
  })
  const frameStats = stats.frames
  const colors = await regionColorsGate.run({
    plan,
    root: process.cwd(),
    manifestSet: resolved.manifests,
    project: { id: plan.compositionId, theme: { base: 'dark-grid' }, thresholds: plan.thresholds },
    frameStats,
    regionStats: stats.regions
  } as never)
  assert.ok(
    colors.some((v) => v.ruleId === 'G20/COL-SOLID' && v.status === 'block'),
    JSON.stringify(colors)
  )
  assert.equal(frameStats.length, 240)
  assert.ok(frameStats[119]!.meanLuma > 0)
  assert.equal(frameStats[120]!.meanLuma, 0)
  const vs = await frameContinuityGate.run({ plan, frameStats, project: { thresholds: plan.thresholds } } as never)
  assert.ok(
    vs.some((v) => v.ruleId === 'G18/BLK-UNDECLARED' && v.status === 'block'),
    JSON.stringify(vs)
  )
})
for (const [id, pattern, rule] of [
  ['02', /data-composition-id=/g, 'G6/HOST-ROOT-COUNT'],
  ['03', /window\.__timelines|data-no-timeline/g, 'G6/HOST-NO-TIMELINE']
] as const) {
  test('SIL-ASM-' + id + ' ' + rule, async () => {
    const { artifact, outDir, plan } = await buildFixture('contract-a')
    const ctx = { plan, artifact, workDir: outDir }
    const before = await hostStructureGate.run(ctx as never)
    assert.ok(
      before.every((v) => v.status === 'pass'),
      JSON.stringify(before)
    )
    const html = readFileSync(artifact.entry, 'utf8')
    writeFileSync(artifact.entry, html.replace(pattern, 'removed'))
    const vs = await hostStructureGate.run(ctx as never)
    assert.ok(
      vs.some((v) => v.ruleId === rule && v.status === 'block'),
      JSON.stringify(vs)
    )
  })
}
test('SIL-ASM-04 宿主 lint 拒绝缺标识的媒体', async () => {
  const { artifact, outDir, plan } = await buildFixture('contract-a')
  const html = readFileSync(artifact.entry, 'utf8')
  writeFileSync(artifact.entry, html.replace('</body>', '<audio src="./a.wav"></audio></body>'))
  const vs = await hostLintGate.run({
    root: process.cwd(),
    workDir: outDir,
    project: { id: plan.compositionId }
  } as never)
  assert.ok(
    vs.some((v) => v.ruleId === 'G7/LINT-ERROR' && v.status === 'block'),
    JSON.stringify(vs)
  )
})
test('SIL-ASM-05 字体加载完成信号不代表字体可用', async () => {
  const { artifact, outDir } = await buildFixture('contract-a')
  const html = readFileSync(artifact.entry, 'utf8')
  writeFileSync(
    artifact.entry,
    html.replace('</head>', '<style>@font-face{font-family:AbsentFont;src:url(./missing.woff2)}</style></head>')
  )
  const probe = await probePage({ indexHtml: artifact.entry, families: ['AbsentFont'], readinessTimeoutMs: 10000 })
  assert.equal(probe.fonts.readyResolved, true)
  const report = join(outDir, 'probe.json')
  writeFileSync(report, JSON.stringify(probe))
  const vs = await resourceReadinessGate.run({ probe, workDir: outDir } as never)
  assert.equal(vs.find((v) => v.ruleId === 'G8/FONT-FALLBACK')?.evidence, report + '#/fonts/families')
  assert.ok(
    vs.some((v) => v.ruleId === 'G8/FONT-FALLBACK' && v.status === 'block'),
    JSON.stringify(vs)
  )
})
test('SIL-ASM-06 渲染成功但缺少结构化观测', async () => {
  const { result, artifact } = await renderFixture('contract-a')
  const frameStage = result.first
  assert.equal(frameStage.exitCode, 0)
  const context = { root: process.cwd(), artifact, frameStage, argv: ['--debug'] }
  const clean = await renderLogGate.run(context as never)
  assert.ok(
    clean.every((v) => v.status === 'pass'),
    JSON.stringify(clean)
  )
  await testHashMismatch(context, frameStage.metaEvents)
  const duplicate = await renderLogGate.run({
    ...context,
    frameStage: { ...frameStage, segmentEventCounts: [frameStage.metaEvents.length, frameStage.metaEvents.length] },
    renderMeta: [...frameStage.metaEvents, ...frameStage.metaEvents]
  } as never)
  assert.ok(duplicate.some((v) => v.ruleId === 'G12/META-COMPOSITION-MISMATCH' && v.status === 'block'))
  const missingSegment = await renderLogGate.run({
    ...context,
    frameStage: { ...frameStage, segmentEventCounts: [frameStage.metaEvents.length, 0] }
  } as never)
  assert.ok(missingSegment.some((v) => v.ruleId === 'G12/META-MISSING' && v.status === 'needs-evidence'))
  const missing = await renderLogGate.run({
    ...context,
    renderMeta: frameStage.metaEvents.map((e) => ({ ...e, compositionHash: undefined }))
  } as never)
  assert.ok(missing.some((v) => v.ruleId === 'G12/META-MISSING' && v.status === 'needs-evidence'))
  const vs = await renderLogGate.run({ frameStage, renderMeta: [], argv: ['--debug'] } as never)
  assert.ok(
    vs.some((v) => v.ruleId === 'G12/META-MISSING' && v.status === 'needs-evidence'),
    JSON.stringify(vs)
  )
})

async function testHashMismatch(context: object, events: { compositionHash?: string }[]) {
  const renderMeta = events.map((e) => (e.compositionHash ? { ...e, compositionHash: '0000000000000000' } : e))
  const bad = await renderLogGate.run({ ...context, renderMeta } as never)
  assert.ok(
    bad.some((v) => v.ruleId === 'G12/META-COMPOSITION-MISMATCH' && v.status === 'block'),
    'GT-G12-06 ' + JSON.stringify(bad)
  )
}

test('SIL-ASM-07 无颜色采样区仍拦截后半段黑场', async () => {
  const { plan, result, resolved } = await renderFixture('fx-silent-black-nosample')
  assert.equal(resolved.manifests.get('shot.blacksilentplain@1.0.0')?.acceptance.colorDeviation, undefined)
  const frameStats = scanSequence(openFrameSource(result.finalFrames.dir).frames).frames
  assert.equal(frameStats.length, 24)
  assert.ok(frameStats[11]!.meanLuma > 0)
  assert.equal(frameStats[12]!.meanLuma, 0)
  const vs = await frameContinuityGate.run({ plan, frameStats, project: { thresholds: plan.thresholds } } as never)
  assert.ok(vs.some((v) => v.ruleId === 'G18/BLK-UNDECLARED' && v.status === 'block'))
})
test('SIL-ASM-08 声明切点而实际无切换', async () => {
  const { plan, result, artifact } = await renderFixture('fx-cut-missing')
  const scan = join(artifact.workDir, 'validate-scan.ndjson')
  const frameStats = scanSequence(openFrameSource(result.finalFrames.dir).frames, scan).frames
  assert.equal(frameStats.length, 24)
  const vs = await sceneCutsGate.run({
    workDir: artifact.workDir,
    plan: { ...plan, cuts: [{ kind: 'hard', frame: 12 }] },
    frameStats,
    project: { thresholds: plan.thresholds }
  } as never)
  assert.equal(vs.find((v) => v.ruleId === 'G19/CUT-MISSING')?.evidence, scan + '#L13')
  assert.equal(JSON.parse(readFileSync(scan, 'utf8').split('\n')[12]!).frame, 12)
  assert.ok(
    vs.some((v) => v.ruleId === 'G19/CUT-MISSING' && v.status === 'block'),
    JSON.stringify(vs)
  )
})
