import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { probePage } from '@framegantry/runtime'
import { openFrameSource, scanSequence } from '@framegantry/validator'
import { buildFixture, renderFixture } from '../helpers/assembly.ts'
import { g06 } from '../../packages/engine/gates/src/pre/g06-host.ts'
import { g07 } from '../../packages/engine/gates/src/pre/g07-lint.ts'
import { g08 } from '../../packages/engine/gates/src/probe/g08-ready.ts'
import { g12 } from '../../packages/engine/gates/src/mid/g12-exit.ts'
import { g18 } from '../../packages/engine/gates/src/post/g18-black.ts'

test('SIL-ASM-01 帧序列正常落盘但后半段变黑', async () => {
  const { plan, result } = await renderFixture('fx-silent-black')
  const frameStats = scanSequence(openFrameSource(result.finalFrames.dir).frames).frames
  assert.equal(frameStats.length, 240)
  assert.ok(frameStats[119]!.meanLuma > 0)
  assert.equal(frameStats[120]!.meanLuma, 0)
  const vs = await g18.run({ plan, frameStats, project: { thresholds: plan.thresholds } } as never)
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
    const before = await g06.run(ctx as never)
    assert.ok(
      before.every((v) => v.status === 'pass'),
      JSON.stringify(before)
    )
    const html = readFileSync(artifact.entry, 'utf8')
    writeFileSync(artifact.entry, html.replace(pattern, 'removed'))
    const vs = await g06.run(ctx as never)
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
  const vs = await g07.run({ root: process.cwd(), workDir: outDir, project: { id: plan.compositionId } } as never)
  assert.ok(
    vs.some((v) => v.ruleId === 'G7/LINT-ERROR' && v.status === 'block'),
    JSON.stringify(vs)
  )
})
test('SIL-ASM-05 字体加载完成信号不代表字体可用', async () => {
  const { artifact } = await buildFixture('contract-a')
  const html = readFileSync(artifact.entry, 'utf8')
  writeFileSync(
    artifact.entry,
    html.replace('</head>', '<style>@font-face{font-family:AbsentFont;src:url(./missing.woff2)}</style></head>')
  )
  const probe = await probePage({ indexHtml: artifact.entry, families: ['AbsentFont'], readinessTimeoutMs: 10000 })
  assert.equal(probe.fonts.readyResolved, true)
  const vs = await g08.run({ probe } as never)
  assert.ok(
    vs.some((v) => v.ruleId === 'G8/FONT-FALLBACK' && v.status === 'block'),
    JSON.stringify(vs)
  )
})
test('SIL-ASM-06 渲染成功但缺少结构化观测', async () => {
  const { result } = await renderFixture('contract-a')
  const frameStage = result.first
  assert.equal(frameStage.exitCode, 0)
  const vs = await g12.run({ frameStage, renderMeta: [], argv: ['--debug'] } as never)
  assert.ok(
    vs.some((v) => v.ruleId === 'G12/META-MISSING' && v.status === 'needs-evidence'),
    JSON.stringify(vs)
  )
})
