import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareFingerprints } from '@framegantry/schema'
import { buildFingerprint, compile } from '@framegantry/sdk'

/**
 * V 集合的**真实链路**（D3/D4）：compile 入口 → `buildFingerprint`（`run()` 里 S9 的同一段）
 * → `compareFingerprints`。
 *
 * 为什么必须是这条链路而不是只测 `collectVariantSelections`：
 * 函数对了、生产者没接上，字段在真实产物里恒为 `{}`——「换变体不再判 C1」这句话就没有证据。
 * 本用例让文档经 `opts.authoring.documents` 进到指纹，并断言换一个变体判 C3、原因是
 * `variantSelections`，同变体两次判 C1。
 */
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const outDir = join(root, 'out/fp-variants')

const project = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects/valid-open.json'), 'utf8')) as unknown

/** `run()` 里传给 buildFingerprint 的 first：本用例不渲染，只给 renderEnv 与降级通道的空值。 */
const first = {
  renderEnv: {
    chromeVersion: '152.0.7977.82',
    chromeFlagsBackend: ['--use-gl=angle'],
    rasterBackend: 'chrome-swiftshader' as const,
    workers: 1,
    captureModeActual: 'unknown' as const,
    hostDerivedFlags: [],
    hostFramesVersion: '0.10.17'
  },
  authoringDegraded: null
}

const characterDoc = (season: string) => ({
  kind: 'character',
  id: 'hero',
  schemaVersion: '1.0.0',
  variants: { season: { options: ['summer', 'winter'], select: season } }
})

const optsFor = (season: string) => ({
  root,
  outDir,
  entry: 'render' as const,
  workers: 1,
  envDrift: false,
  authoring: { documents: [characterDoc(season)] }
})

let compiled: Awaited<ReturnType<typeof compile>> | null = null
async function once(): Promise<Awaited<ReturnType<typeof compile>>> {
  if (!compiled) {
    compiled = await compile(project, { root, outDir, envDrift: false, entry: 'render', gates: ['G1'] })
  }
  return compiled
}

test('CT-FPV-01 文档经 opts.authoring 进指纹：variantSelections 非空且键是 <docId>#<setName>', async () => {
  const c = await once()
  const fp = buildFingerprint(c, first, [], optsFor('summer'), 'unverified')
  assert.deepEqual(fp.variantSelections, { 'hero#season': 'summer' }, 'V 集合必须有真实生产者')
  assert.equal(fp.authoringVersion.length > 0, true, 'T 集合（求解器版本）同时落位')
  assert.deepEqual(fp.authoringDegraded, [], '没有降级时是空数组，不是缺失')
})

test('CT-FPV-02 换一个变体判 C3（原因是 variantSelections）；同变体两次判 C1', async () => {
  const c = await once()
  const summer = buildFingerprint(c, first, [], optsFor('summer'), 'unverified')
  const summerAgain = buildFingerprint(c, first, [], optsFor('summer'), 'unverified')
  const winter = buildFingerprint(c, first, [], optsFor('winter'), 'unverified')
  assert.deepEqual(compareFingerprints(summer, summerAgain), { mode: 'C1', reasons: [] })
  const compare = compareFingerprints(summer, winter)
  assert.equal(compare.mode, 'C3')
  assert.deepEqual(compare.reasons, ['variantSelections'], '差异必须归到 V 集合，而不是别的字段')
  // 其余字段完全一致，说明 C3 只可能来自变体选择
  assert.deepEqual(winter.variantSelections, { 'hero#season': 'winter' })
})

test('CT-FPV-03 不传文档时 V 集合是空表（「没有文档」与「文档没有变体」都读成 {}，不是缺字段）', async () => {
  const c = await once()
  const fp = buildFingerprint(
    c,
    first,
    [],
    { root, outDir, entry: 'render', workers: 1, envDrift: false },
    'unverified'
  )
  assert.deepEqual(fp.variantSelections, {})
})
