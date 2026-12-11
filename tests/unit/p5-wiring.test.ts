import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectSchema, themeSchema, manifestKey } from '@framegantry/schema'
import { resolveTheme } from '@framegantry/compiler'
import { g02 } from '../../packages/engine/gates/src/pre/g02-slot.ts'
import { g05 } from '../../packages/engine/gates/src/pre/g05-asset.ts'
import { g09 } from '../../packages/engine/gates/src/pre/g09-refs.ts'
import { g18 } from '../../packages/engine/gates/src/post/g18-black.ts'
import { scanPerFrameFullScreenGradient } from '../../packages/engine/compiler/src/lint-theme.ts'
import { parseRawCalls } from '@framegantry/runtime'
import { resolveRawCalls } from '../../packages/sdk/api/src/raw-calls.ts'

const base = () =>
  ({
    stage: 'A',
    root: '/repo',
    workDir: '/nonexistent',
    project: { id: 'p', theme: { base: 'default' }, thresholds: {} },
    plan: {
      compositionId: 'p',
      components: [],
      assets: [],
      frameAttribution: { kind: 'ranges', ranges: [] },
      expectedBlack: []
    },
    manifestSet: new Map(),
    overrides: { forced: [], waivers: [], envDrift: false }
  }) as any

const statuses = (values: Array<{ status: string }>) => values.map((value) => value.status)

test('GR-M2-G18 静止区间由调用者声明且有理由时豁免重复帧', () => {
  const ctx = base()
  ctx.stage = 'P'
  ctx.plan.durationFrames = 6
  ctx.frameStats = Array.from({ length: 6 }, (_, frame) => ({
    frame,
    width: 8,
    height: 8,
    pixelSha256: 'same',
    meanLuma: 24
  }))
  ctx.staticIntervals = [{ startFrame: 0, endFrame: 5, reason: 'title card hold' }]
  const result = g18.run(ctx) as Array<{ ruleId: string; status: string }>
  assert.ok(!result.some((item) => item.ruleId === 'G18/DFR-EXCEEDED'))
  assert.ok(result.some((item) => item.status === 'pass'))
})

test('GT-M2-G18 未声明静止区间仍阻断重复帧', () => {
  const ctx = base()
  ctx.stage = 'P'
  ctx.plan.durationFrames = 6
  ctx.frameStats = Array.from({ length: 6 }, (_, frame) => ({
    frame,
    width: 8,
    height: 8,
    pixelSha256: 'same',
    meanLuma: 24
  }))
  assert.ok(
    (g18.run(ctx) as Array<{ ruleId: string; status: string }>).some(
      (item) => item.ruleId === 'G18/DFR-EXCEEDED' && item.status === 'block'
    )
  )
})

test('GR-M7 内联 {value, reason} 可解析并只把 value 用作主题值', () => {
  const theme = { id: 't', primitives: {}, semantic: { 'color.accent': '#00f' } }
  const parsed = themeSchema.safeParse({ ...theme })
  assert.equal(parsed.success, true)
  const project = projectSchema.safeParse({
    id: 'p',
    fps: 24,
    width: 320,
    height: 240,
    durationFrames: 1,
    seed: 1,
    theme: { base: 't', overrides: { 'color.accent': { value: '#f00', reason: 'brand change' } } }
  })
  assert.equal(project.success, true)
  const resolved = resolveTheme(theme, { 'color.accent': { value: '#f00', reason: 'brand change' } })
  assert.equal(resolved.tokens['color.accent'], '#f00')
})

test('GT-M7 缺少内联 reason 被 Project schema 拒绝', () => {
  const parsed = projectSchema.safeParse({
    id: 'p',
    fps: 24,
    width: 320,
    height: 240,
    durationFrames: 1,
    seed: 1,
    theme: { base: 't', overrides: { 'color.accent': { value: '#f00' } } }
  })
  assert.equal(parsed.success, false)
})

test('GR-M10 整屏 canvas 每帧重建渐变只产生 warning finding', () => {
  const result = scanPerFrameFullScreenGradient(
    'component.ts',
    'drawAt(ctx) { const g = ctx.createLinearGradient(0, 0, canvas.width, 0); ctx.fillRect(0, 0, canvas.width, canvas.height); }'
  )
  assert.equal(result.length, 1)
  assert.equal(result[0]?.severity, 'warning')
  assert.equal(result[0]?.rule, 'M10/FULLSCREEN-PERFRAME-GRADIENT')
})

test('GT-M10 无整屏渐变时不产生 warning', () => {
  assert.deepEqual(scanPerFrameFullScreenGradient('component.ts', 'drawAt(ctx) { ctx.fillRect(0, 0, 10, 10); }'), [])
})

test('GT-M10 drawAt 外的渐变不与 drawAt 整屏填充拼接误报', () => {
  const source =
    'mount(ctx) { const g = ctx.createLinearGradient(0, 0, 1, 0); } drawAt(ctx) { ctx.fillRect(0, 0, canvas.width, canvas.height); }'
  assert.deepEqual(scanPerFrameFullScreenGradient('component.ts', source), [])
})

test('GR-L4 raw-calls 通道标记与样本可解析并产生非空记录', () => {
  const samples = parseRawCalls(
    '__renderSdk:raw-calls-channel\n__renderSdk:raw-call {"instance":"shot.x#0","why":"custom","at":"components/x.js:12:3"}\n__renderSdk:raw-call {"instance":"shot.x#1","why":"custom","at":"components/x.js:12:3"}'
  )
  assert.ok(samples && samples.length === 2)
  const records = resolveRawCalls(samples!, {}, '/repo')
  assert.equal(records.length, 2)
  assert.deepEqual(
    records.map((record) => record.instancePath),
    ['shot.x#0', 'shot.x#1']
  )
  assert.deepEqual(
    records.map((record) => record.count),
    [1, 1]
  )
})

test('GT-L4 缺少 raw-calls 通道标记保持 null，不能伪报零次调用', () => {
  assert.equal(parseRawCalls('__renderSdk:raw-call {"instance":"shot.x#0","why":"custom"}'), null)
})

test('GR-L5 G5/G9 对零资产工程分别产 pass 且记录 assetCount=0', () => {
  const ctx = base()
  ctx.plan.components = [{ id: 'shot.x', version: '1.0.0' }]
  ctx.manifestSet = new Map([[manifestKey('shot.x', '1.0.0'), { assets: [] }]])
  const five = g05.run(ctx) as Array<{ status: string; current?: string }>
  const nine = g09.run(ctx) as Array<{ status: string; current?: string }>
  assert.equal(five[0]?.status, 'pass')
  assert.match(five[0]?.current ?? '', /assetCount=0/)
  assert.equal(nine[0]?.status, 'pass')
  assert.match(nine[0]?.current ?? '', /assetCount=0/)
})

test('GT-L5 声明了不存在资产时 G5/G9 不得产 pass', () => {
  const workDir = mkdtempSync(join(tmpdir(), 'framegantry-p5-l5-'))
  try {
    writeFileSync(join(workDir, 'index.html'), '<img src="./assets/missing.png">')
    const ctx = base()
    ctx.workDir = workDir
    ctx.plan.components = [{ id: 'shot.x', version: '1.0.0' }]
    ctx.plan.assets = [{ componentId: 'shot.x', logicalPath: 'assets/missing.png', required: true }]
    ctx.manifestSet = new Map([
      [
        manifestKey('shot.x', '1.0.0'),
        { assets: [{ kind: 'texture', path: 'assets/missing.png', sha256: '0'.repeat(64), bytes: 1 }] }
      ]
    ])
    const five = g05.run(ctx) as Array<{ status: string }>
    const nine = g09.run(ctx) as Array<{ status: string }>
    assert.ok(five.some((item) => item.status === 'block'))
    assert.ok(nine.some((item) => item.status !== 'pass'))
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
})

test('GR-L6 G2 合法长度通过', () => {
  const ctx = base()
  ctx.plan.components = [{ id: 'shot.x', version: '1.0.0', instancePath: 'shot.x#0' }]
  ctx.manifestSet = new Map([
    [manifestKey('shot.x', '1.0.0'), { inputs: [{ name: 'title', type: 'text', required: true, maxLength: 2 }] }]
  ])
  ctx.slotsByPath = { 'shot.x#0': { title: '🙂a' } }
  assert.deepEqual(statuses(g02.run(ctx) as Array<{ status: string }>), ['pass'])
})

test('GT-L6 SLOT-MAXLEN 反例错误 remediation 带实际 maxLength', () => {
  const ctx = base()
  ctx.plan.components = [{ id: 'shot.x', version: '1.0.0', instancePath: 'shot.x#0' }]
  ctx.manifestSet = new Map([
    [manifestKey('shot.x', '1.0.0'), { inputs: [{ name: 'title', type: 'text', required: true, maxLength: 2 }] }]
  ])
  ctx.slotsByPath = { 'shot.x#0': { title: '🙂ab' } }
  const result = g02.run(ctx) as Array<{ ruleId: string; status: string; remediation?: string }>
  const error = result.find((item) => item.ruleId === 'G2/SLOT-MAXLEN')
  assert.equal(error?.status, 'block')
  assert.match(error?.remediation ?? '', /at most 2 Unicode code points/)
})
