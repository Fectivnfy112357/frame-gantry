import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareFingerprints } from '@framegantry/schema'
import { run } from '@framegantry/sdk'

/**
 * V 集合经 **`run()`**（不是手拼 buildFingerprint）。
 *
 * 上一版只测到 `compile → buildFingerprint`：那一段能证明「函数接上了」，
 * 但抓不到「`run()` 把 `opts.authoring` 传丢」这类回归——而这正是最容易发生的一种。
 * 本用例跑真渲染（entry=render，4 帧夹具），再从**落盘的 fingerprint.json** 读字段，
 * 最后用 compareFingerprints 判 C3；输出目录用系统临时目录，不写仓库 out/。
 */
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const project = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects/contract-a.json'), 'utf8')) as unknown

const characterDoc = (season: string) => ({
  kind: 'character',
  id: 'hero',
  schemaVersion: '1.0.0',
  variants: { season: { options: ['summer', 'winter'], select: season } }
})

async function renderOnce(
  season: string
): Promise<{ fingerprint: Record<string, unknown>; dir: string; exitCode: number }> {
  const dir = mkdtempSync(join(tmpdir(), 'fg-fpv-' + season + '-'))
  const outcome = await run(project, {
    root,
    outDir: dir,
    entry: 'render',
    workers: 1,
    envDrift: false,
    authoring: { documents: [characterDoc(season)] }
  })
  return {
    fingerprint: JSON.parse(readFileSync(join(dir, 'fingerprint.json'), 'utf8')) as Record<string, unknown>,
    dir,
    exitCode: outcome.exitCode
  }
}

test('E2E-FPV-01 经 run() 落盘的 fingerprint.json 带 variantSelections；换变体判 C3', async () => {
  const summer = await renderOnce('summer')
  const winter = await renderOnce('winter')
  assert.deepEqual(
    summer.fingerprint.variantSelections,
    { 'hero#season': 'summer' },
    'run() 必须把 opts.authoring.documents 带到落盘指纹里（' + summer.dir + '）'
  )
  assert.deepEqual(winter.fingerprint.variantSelections, { 'hero#season': 'winter' })
  assert.equal(typeof summer.fingerprint.authoringVersion, 'string')
  assert.deepEqual(summer.fingerprint.authoringDegraded, [])

  const compare = compareFingerprints(summer.fingerprint as never, winter.fingerprint as never)
  assert.equal(compare.mode, 'C3', '换变体必须是 C3')
  assert.ok(
    compare.reasons.includes('variantSelections'),
    '原因必须含 variantSelections，实际 ' + JSON.stringify(compare.reasons)
  )
  // 两次跑只有 V 集合不同：把该字段抹平后应回到 C1（证明 C3 不是别的字段造成的）
  const stripV = (fp: Record<string, unknown>) => ({ ...fp, variantSelections: {} })
  assert.equal(compareFingerprints(stripV(summer.fingerprint) as never, stripV(winter.fingerprint) as never).mode, 'C1')
  // 阈值未裁 → 只能 unverified；退出码 12 是 unverified，不是 0
  assert.equal(summer.fingerprint.status, 'unverified')
  assert.equal(summer.exitCode, 12)
})
