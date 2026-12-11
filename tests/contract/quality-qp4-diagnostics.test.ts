import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { BLACK_CREDENTIAL_CONTRACT, inspectFilm } from '../../packages/engine/postprocess/src/diagnostics.ts'
import { fileDigest } from '../../packages/engine/postprocess/src/output-summary.ts'
import { STRUCTURE_RECORD_VERSION } from '../../packages/engine/schema/src/internal/structure-record.ts'

/**
 * CT-QC-07：证据与成片不匹配不读、预设不阻断，诊断不碰成片与默认创作流程。
 *
 * 这一条盯的是「诊断开关/预设越界/错证据对成片和原运行状态无影响」：
 * 断言的是文件字节、报告结构与静态调用面三件事，不是「看起来没影响」。
 */
const root = fileURLToPath(new URL('../../', import.meta.url))
const scratch = join(root, 'out/quality-qp4/ct-qc-07')
let film: string | null = null

function ensure(): string {
  if (film && existsSync(film)) return film
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch, { recursive: true })
  const path = join(scratch, 'film.mp4')
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=96x54:r=24:d=0.5',
      '-pix_fmt',
      'yuv444p',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      path
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  )
  film = path
  return path
}

function validRecord(over: Record<string, unknown> = {}): Record<string, unknown> {
  const fact = {
    status: 'confirmed',
    source: 'declaration',
    granularity: 'entity',
    value: { entities: [], dedupCount: 1, unclaimedInstances: [], assetInternalObjectCount: null },
    reason: null
  }
  return {
    recordVersion: STRUCTURE_RECORD_VERSION,
    generatedAt: '2026-12-12T00:00:00.000Z',
    planDigest: 'plan',
    assemblyDigest: 'asm',
    outputDigest: 'out',
    entities: fact,
    camera: { status: 'not-applicable', source: null, granularity: null, value: null, reason: '无相机轨' },
    operations: { status: 'undeclared', source: null, granularity: null, value: null, reason: '未声明操作链' },
    subtitles: { status: 'undeclared', source: null, granularity: null, value: null, reason: '未声明字幕轨' },
    fonts: {
      status: 'declared-unconfirmed',
      source: 'declaration',
      granularity: 'node',
      value: [{ node: 'a', declared: { value: 48, unit: 'unspecified' }, resolved: null, projectedPx: null }],
      reason: '缺排版结果'
    },
    render: {
      status: 'confirmed',
      source: 'composition',
      granularity: 'frame',
      value: { segments: [], renderedRanges: [], captureCredentialDigest: null, fps: 24, durationFrames: 12 },
      reason: null
    },
    output: {
      status: 'confirmed',
      source: 'composition',
      granularity: 'film',
      value: {
        mediaDigest: 'd',
        mediaBytes: 1,
        fps: 24,
        decodedFrameCount: 12,
        containerFrameCount: 12,
        durationSec: 0.5,
        pts: null,
        crop: { declared: [96, 54], actual: [96, 54], status: 'match', note: null }
      },
      reason: null
    },
    conflicts: [],
    ...over
  }
}

test('CT-QC-07 诊断前后成片字节与 mtime 不变，且不返回任何判定', async () => {
  const path = ensure()
  const before = { digest: await fileDigest(path), mtime: statSync(path).mtimeMs, size: statSync(path).size }
  const report = await inspectFilm({
    mediaPath: path,
    presets: [
      {
        id: 'linger-ui',
        scope: 'UI 操作类',
        concentration: [50.52, 55.55],
        whitespace: [35.42, 48.61],
        comparability: 'established'
      },
      {
        id: 'flight',
        scope: '飞行/港城',
        concentration: [21.9, 24.38],
        whitespace: [0, 0.69],
        comparability: 'established'
      }
    ]
  })
  const after = { digest: await fileDigest(path), mtime: statSync(path).mtimeMs, size: statSync(path).size }
  assert.deepEqual(after, before, '体检只能读：成片字节、大小与 mtime 都不许变')
  // 报告里没有 pass/block/verdict/status 这类判定字段。
  for (const key of ['status', 'verdict', 'pass', 'block', 'score']) {
    assert.equal(key in (report as unknown as Record<string, unknown>), false, '报告不得携带判定字段 ' + key)
  }
  // 预设只是对照：超区间不出错、不阻断。
  assert.equal(report.presets.length, 2)
  assert.ok(report.presets.every((p) => p.compared))
  assert.ok(
    report.presets.some((p) => p.deltas.some((d) => d.outside)),
    '这段测试片应至少超一个区间，且照样出报告'
  )
})

test('CT-QC-07 口径未证明等价时结构上不允许套区间', async () => {
  const path = ensure()
  const report = await inspectFilm({
    mediaPath: path,
    presets: [{ id: 'm-linger', scope: 'UI', concentration: [50.52, 55.55], comparability: 'not-established' }]
  })
  assert.equal(report.presets.length, 1)
  assert.equal(report.presets[0]?.compared, false)
  assert.ok((report.presets[0]?.reason ?? '').includes('未证明等价'))
  assert.deepEqual(report.presets[0]?.deltas, [], '不可比时不得给差值')
})

test('CT-QC-07 结构记录：版本不符不读；合法记录给四栏计数与冲突数', async () => {
  const path = ensure()
  const bad = join(scratch, 'bad-record.json')
  writeFileSync(bad, JSON.stringify({ ...validRecord(), recordVersion: 'qps/0.9.0' }) + '\n')
  const badReport = await inspectFilm({ mediaPath: path, structureRecordPath: bad })
  assert.equal(badReport.structure.present, false, '版本不符的记录不读，不做「按旧版本尽力解析」')
  assert.ok(badReport.warnings.some((w) => w.includes('version unsupported')))

  const good = join(scratch, 'good-record.json')
  writeFileSync(good, JSON.stringify(validRecord()) + '\n')
  const goodReport = await inspectFilm({ mediaPath: path, structureRecordPath: good })
  assert.equal(goodReport.structure.present, true)
  assert.equal(goodReport.structure.recordVersion, STRUCTURE_RECORD_VERSION)
  assert.deepEqual(goodReport.structure.fourFacet, {
    confirmed: 3,
    'declared-unconfirmed': 1,
    undeclared: 2,
    'not-applicable': 1
  })
  assert.equal(goodReport.structure.conflicts, 0)
})

test('CT-QC-07 诊断入口不在渲染/创作路径上（静态调用面）', () => {
  const files = ['packages/sdk/api/src/run.ts', 'packages/sdk/api/src/encode.ts', 'packages/sdk/api/src/compile.ts']
  for (const rel of files) {
    const text = readFileSync(join(root, rel), 'utf8')
    assert.equal(/from '\.\/inspect\.ts'|inspectFilm\s*\(/.test(text), false, rel + ' 不得把诊断接进渲染/创作路径')
  }
})

test('CT-QC-07 用 CLI 入口跑一遍：JSON 报告可解析，退出码 0', () => {
  const path = ensure()
  const out = execFileSync(
    process.execPath,
    ['--experimental-strip-types', 'packages/sdk/cli/src/index.ts', 'inspect', '--media', path, '--json'],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  )
  const report = JSON.parse(out.trim()) as {
    coverage: { pct: number }
    diagnosticsVersion: string
    deviations: unknown[]
  }
  assert.ok(report.diagnosticsVersion.length > 0)
  assert.ok(report.coverage.pct >= 0)
  assert.ok(Array.isArray(report.deviations))
})

test('CT-QC-07 黑场凭证契约常量与文档一致（不是随手写的字符串）', () => {
  assert.equal(BLACK_CREDENTIAL_CONTRACT, 'qpb/1.0.0')
})
