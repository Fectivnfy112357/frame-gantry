import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { inspectFilm, BLACK_CREDENTIAL_CONTRACT } from '../../../packages/engine/postprocess/src/diagnostics.ts'
import { fileDigest } from '../../../packages/engine/postprocess/src/output-summary.ts'

/**
 * UT-QC-02：覆盖率偏离与黑场时码豁免（QP4-03）。
 *
 * 只测「凭证匹配才豁免、分母不变、作者自标不算凭证」这三条，
 * 不测审美判断，也不把读数接进任何优化环。
 */
const root = fileURLToPath(new URL('../../../', import.meta.url))
const scratch = join(root, 'out/quality-qp4/ut-qc-02')
let cache: { film: string; digest: string; fps: number } | null = null

function ensureDir(): void {
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch, { recursive: true })
}

/** 24 帧、24fps：前 8 帧棋盘，后 16 帧全黑。后段就是「未检出时码」。 */
function buildFilm(path: string): void {
  const frames = 24
  const w = 64
  const h = 36
  const raw = Buffer.alloc(frames * w * h * 3)
  for (let f = 0; f < frames; f++) {
    const base = f * w * h * 3
    for (let i = 0; i < w * h; i++) {
      const x = i % w
      const y = Math.floor(i / w)
      if (f < 8) {
        const checker = x >= 16 && x < 48 && y >= 8 && y < 28 && (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0
        const v = checker ? 0 : 255
        raw[base + i * 3] = v
        raw[base + i * 3 + 1] = v
        raw[base + i * 3 + 2] = v
      }
    }
  }
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-s',
      w + 'x' + h,
      '-r',
      '24',
      '-i',
      'pipe:0',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv444p',
      '-preset',
      'ultrafast',
      path
    ],
    { input: raw, stdio: ['pipe', 'ignore', 'pipe'] }
  )
}

async function fixture(): Promise<{ film: string; digest: string; fps: number }> {
  if (cache) return cache
  ensureDir()
  const film = join(scratch, 'half-black.mp4')
  buildFilm(film)
  const digest = await fileDigest(film)
  assert.ok(digest)
  cache = { film, digest: digest as string, fps: 24 }
  return cache
}

test('UT-QC-02 无凭证：未检出时码原样列，作者自标只标注不豁免', async () => {
  const f = await fixture()
  const report = await inspectFilm({
    mediaPath: f.film,
    expectedBlack: [{ startFrame: 8, endFrame: 23, reason: '片尾黑场' }]
  })
  assert.equal(report.coverage.denominator, 'full-film-duration')
  assert.ok(report.coverage.pct > 25 && report.coverage.pct < 40)
  const run = report.deviations.find((d) => d.startFrame >= 8)
  assert.ok(run, '后半段应作为未检出时码出现：' + JSON.stringify(report.deviations))
  if (run) {
    assert.equal(run.exempted, false, '作者自标不足以豁免')
    assert.equal(run.declared, 'expectedBlack', '自标不豁免，但要把「已声明」这一事实标出来')
  }
  assert.equal(report.exemptions.length, 0)
})

test('UT-QC-02 有凭证：只豁免匹配区间，覆盖率分母与数值都不变', async () => {
  const f = await fixture()
  const without = await inspectFilm({ mediaPath: f.film })
  const withCredential = await inspectFilm({
    mediaPath: f.film,
    credentials: [
      {
        contract: BLACK_CREDENTIAL_CONTRACT,
        kind: 'composition-witness',
        producer: 'engine/composition@qp4-fixture',
        mediaDigest: f.digest,
        fps: f.fps,
        startFrame: 8,
        endFrame: 23,
        fullFrameBlack: true
      }
    ]
  })
  assert.equal(withCredential.coverage.pct, without.coverage.pct, '豁免不改变覆盖率：分母仍是全片时长')
  const run = withCredential.deviations.find((d) => d.startFrame >= 8)
  assert.ok(run)
  assert.equal(run?.exempted, true)
  assert.equal(run?.exemption?.kind, 'composition-witness')
  assert.equal(withCredential.exemptions.length, 1)
  // 有凭证只列被豁免区间与绝对时长，不另报「去黑场覆盖率」。
  assert.ok(withCredential.exemptions[0]!.durationSec > 0)
  assert.equal('blackCoverage' in withCredential, false)
  assert.equal('exemptedCoverageRatio' in withCredential, false)
})

test('UT-QC-02 凭证不匹配：摘要/fps/区间/来源 四类都不豁免，并写明原因', async () => {
  const f = await fixture()
  const base = {
    contract: BLACK_CREDENTIAL_CONTRACT,
    kind: 'composition-witness' as const,
    producer: 'engine/composition@qp4-fixture',
    mediaDigest: f.digest,
    fps: f.fps,
    startFrame: 8,
    endFrame: 23,
    fullFrameBlack: true
  }
  const cases: Array<[string, Record<string, unknown>]> = [
    ['别的成片', { mediaDigest: 'deadbeef' }],
    ['时基不符', { fps: f.fps + 1 }],
    ['未声明整帧黑', { fullFrameBlack: false }],
    ['契约版本不符', { contract: 'qpb/0.9.0' }],
    ['区间为空', { startFrame: 12, endFrame: 11 }]
  ]
  for (const [label, over] of cases) {
    const report = await inspectFilm({ mediaPath: f.film, credentials: [{ ...base, ...over } as never] })
    assert.equal(report.exemptions.length, 0, label + ' 不得豁免')
    assert.equal(report.credentialIssues.length, 1, label + ' 必须写明哪一条不成立')
    assert.ok(
      report.deviations.some((d) => !d.exempted && d.startFrame >= 8),
      label + ' 告警仍在'
    )
  }
  // external-record 缺独立来源同样不成立。
  const external = await inspectFilm({
    mediaPath: f.film,
    credentials: [{ ...base, kind: 'external-record', fullFrameBlack: undefined } as never]
  })
  assert.equal(external.exemptions.length, 0)
  assert.ok(external.credentialIssues.some((i) => i.reason.includes('source.ref')))
})

test('UT-QC-02 部分覆盖不豁免：区间要整段被凭证覆盖', async () => {
  const f = await fixture()
  const report = await inspectFilm({
    mediaPath: f.film,
    credentials: [
      {
        contract: BLACK_CREDENTIAL_CONTRACT,
        kind: 'composition-witness',
        producer: 'engine/composition@qp4-fixture',
        mediaDigest: f.digest,
        fps: f.fps,
        startFrame: 8,
        endFrame: 15,
        fullFrameBlack: true
      }
    ]
  })
  assert.equal(report.exemptions.length, 0, '只覆盖一半的凭证不能把整段标成已核实')
  assert.ok(report.deviations.some((d) => d.startFrame >= 8 && !d.exempted))
})
