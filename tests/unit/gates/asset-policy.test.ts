import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetIntegrityGate } from '@framegantry/gates/pre/asset-integrity'

const root = fileURLToPath(new URL('../../../', import.meta.url))

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

function caseWith(
  name: string,
  opts: { content?: string; declared?: Record<string, unknown>; license?: unknown; file?: string }
) {
  const dir = join(root, 'out/tests/assetIntegrityGate-license', name)
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/shots/asset3d')
  mkdirSync(join(comp, 'assets'), { recursive: true })
  const content = opts.content ?? 'abc'
  const file = opts.file ?? 'assets/model.glb'
  writeFileSync(join(comp, file), content)
  const declared = {
    path: file,
    sha256: sha256(content),
    bytes: Buffer.byteLength(content),
    required: true,
    kind: 'model',
    ...(opts.declared ?? {})
  }
  const manifest = {
    manifestVersion: '1.1.0',
    id: 'shot.asset3d',
    version: '1.0.0',
    assets: [declared],
    ...(opts.license === 'absent' ? {} : { license: opts.license ?? null })
  }
  const ctx = {
    stage: 'A',
    plan: { components: [{ id: 'shot.asset3d', version: '1.0.0' }] },
    project: { id: 'p' },
    manifestSet: new Map([['shot.asset3d@1.0.0', manifest]]),
    componentDirs: { 'shot.asset3d': comp },
    root: dir,
    workDir: dir,
    overrides: { forced: [], waivers: [], envDrift: false }
  } as never
  return assetIntegrityGate.run(ctx) as Array<{ ruleId: string; status: string; current?: string }>
}

/**
 *资产门禁去掉许可要求。
 * 判据：资产非空不再因为缺 license 阻断（G5/ASSET-LICENSE 整条删除）；
 * 存在性、哈希、字节数三条判据不变。
 */
test('GT-G5-LICENSE-01 有资产但无许可字段 → 不再阻断（去许可后不再误伤）', () => {
  const vs = caseWith('no-license', { license: 'absent' })
  assert.equal(vs.filter((v) => v.ruleId === 'G5/ASSET-LICENSE').length, 0, JSON.stringify(vs))
  assert.deepEqual(
    vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
    [],
    JSON.stringify(vs)
  )
})

test('GT-G5-LICENSE-02 有资产但许可为 null → 通过（语义收窄为来源溯源）', () => {
  const vs = caseWith('null-license', { license: null })
  assert.deepEqual(
    vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
    [],
    JSON.stringify(vs)
  )
})

test('GT-G5-LICENSE-03 保留判据：哈希不符仍然阻断', () => {
  const vs = caseWith('bad-hash', { declared: { sha256: 'b'.repeat(64) } })
  assert.ok(
    vs.some((v) => v.ruleId === 'G5/ASSET-HASH' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G5-LICENSE-04 保留判据：字节数不符仍然阻断', () => {
  const vs = caseWith('bad-bytes', { declared: { bytes: 999 } })
  assert.ok(
    vs.some((v) => v.ruleId === 'G5/ASSET-BYTES' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G5-LICENSE-05 保留判据：声明的资产不在盘上仍然阻断', () => {
  const dir = join(root, 'out/tests/assetIntegrityGate-license/missing')
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/shots/asset3d')
  mkdirSync(comp, { recursive: true })
  const ctx = {
    stage: 'A',
    plan: { components: [{ id: 'shot.asset3d', version: '1.0.0' }] },
    project: { id: 'p' },
    manifestSet: new Map([
      [
        'shot.asset3d@1.0.0',
        {
          manifestVersion: '1.1.0',
          id: 'shot.asset3d',
          version: '1.0.0',
          license: null,
          assets: [{ path: 'assets/model.glb', sha256: 'a'.repeat(64), bytes: 1, required: true, kind: 'model' }]
        }
      ]
    ]),
    componentDirs: { 'shot.asset3d': comp },
    root: dir,
    workDir: dir,
    overrides: { forced: [], waivers: [], envDrift: false }
  } as never
  const vs = assetIntegrityGate.run(ctx) as Array<{ ruleId: string; status: string }>
  assert.ok(
    vs.some((v) => v.ruleId === 'G5/ASSET-MISSING' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

/** 夹具两侧：must-pass 的「无许可字段」必须放行，must-fail 的「资产缺失」必须拦。 */
test('GR/GT-G05-FIXTURES tests/fixtures/gates/asset-integrity 两侧夹具检查', async () => {
  const { readFileSync, readdirSync } = await import('node:fs')
  const { join } = await import('node:path')
  const spec = (p: string) =>
    JSON.parse(readFileSync(join(root, 'tests/fixtures/gates/asset-integrity', p), 'utf8')) as {
      content: string | null
      declared: Record<string, unknown>
      license: unknown
    }

  // 只取本设计新增的夹具（同目录的 ok.json 是 G5 早期形态，由 tests/gates/two-sided 驱动）
  const mine = (sub: string, needle: string) =>
    readdirSync(join(root, 'tests/fixtures/gates/asset-integrity', sub)).filter((n) => n.includes(needle))
  for (const name of mine('must-pass', 'no-license')) {
    const s = spec('must-pass/' + name)
    const declared = { ...s.declared, sha256: sha256(s.content ?? '') }
    const vs = caseWith('fixture-pass-' + name.replace('.json', ''), {
      content: s.content ?? '',
      declared,
      license: s.license === 'absent' ? 'absent' : s.license
    })
    assert.deepEqual(
      vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
      [],
      'must-pass ' + name
    )
  }
  for (const name of mine('must-fail', 'missing-asset')) {
    const s = spec('must-fail/' + name)
    const dirName = 'fixture-fail-' + name.replace('.json', '')
    if (s.content === null) {
      // 内容为 null = 资产根本不在盘上
      const dir = join(root, 'out/tests/assetIntegrityGate-license', dirName)
      rmSync(dir, { recursive: true, force: true })
      const comp = join(dir, 'components/shots/asset3d')
      mkdirSync(comp, { recursive: true })
      const ctx = {
        stage: 'A',
        plan: { components: [{ id: 'shot.asset3d', version: '1.0.0' }] },
        project: { id: 'p' },
        manifestSet: new Map([
          ['shot.asset3d@1.0.0', { id: 'shot.asset3d', version: '1.0.0', license: null, assets: [s.declared] }]
        ]),
        componentDirs: { 'shot.asset3d': comp },
        root: dir,
        workDir: dir,
        overrides: { forced: [], waivers: [], envDrift: false }
      } as never
      const vs = assetIntegrityGate.run(ctx) as Array<{ ruleId: string; status: string }>
      assert.ok(
        vs.some((v) => v.status === 'block'),
        'must-fail ' + name + ' 必须被拦'
      )
    } else {
      const declared = { ...s.declared, sha256: sha256(s.content) }
      const vs = caseWith(dirName, { content: s.content, declared, license: s.license })
      assert.ok(
        vs.some((v) => v.status === 'block'),
        'must-fail ' + name + ' 必须被拦'
      )
    }
  }
})

/**
 *⑤：资产类型与扩展名自洽。本块之前这条判据零测试覆盖，
 * 夹具 tests/fixtures/gates/asset-integrity/must-fail/kind-mismatch.json 声明 kind=texture 但文件是 .glb。
 */
test('GT-G05-05 kind 与扩展名不符 → G5/ASSET-KIND 阻断', () => {
  const spec = JSON.parse(
    readFileSync(join(root, 'tests/fixtures/gates/asset-integrity/must-fail/kind-mismatch.json'), 'utf8')
  ) as {
    content: string
    declared: Record<string, unknown>
  }
  const content = spec.content
  const vs = caseWith('kind-mismatch', {
    content,
    declared: { ...spec.declared, sha256: sha256(content), bytes: Buffer.byteLength(content) }
  })
  assert.ok(
    vs.some((v) => v.ruleId === 'G5/ASSET-KIND' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GR-G05-03 kind 与扩展名一致 → 不报 ASSET-KIND', () => {
  const vs = caseWith('kind-match', { declared: { kind: 'model' } })
  assert.deepEqual(
    vs.filter((v) => v.ruleId === 'G5/ASSET-KIND'),
    [],
    JSON.stringify(vs)
  )
})

/**
 * 1.2.0 的四个新 kind 是 JSON 文档资产：扩展名自洽这条判据必须把新取值纳入
 * 同一张表，否则「schema 收得下、门禁一律 block」。两侧都要有：
 * 同一个 kind 换成 .png 必须仍然阻断（否则是把映射写成通配）。
 */
test('GR-G05-07 四个新 kind 声明在 .json 上 → 不报 ASSET-KIND', () => {
  for (const kind of ['character', 'timeline', 'camera-plan', 'palette']) {
    const vs = caseWith('new-kind-' + kind, {
      file: 'assets/doc.json',
      content: JSON.stringify({ kind }),
      declared: { kind }
    })
    assert.deepEqual(
      vs.filter((v) => v.ruleId === 'G5/ASSET-KIND'),
      [],
      kind + ' → ' + JSON.stringify(vs)
    )
  }
})

test('GT-G05-06 新 kind 但文件是位图 → G5/ASSET-KIND 阻断（映射不是通配）', () => {
  for (const kind of ['character', 'timeline', 'camera-plan', 'palette']) {
    const vs = caseWith('new-kind-bad-ext-' + kind, { file: 'assets/doc.png', declared: { kind } })
    assert.ok(
      vs.some((v) => v.ruleId === 'G5/ASSET-KIND' && v.status === 'block'),
      kind + ' → ' + JSON.stringify(vs)
    )
  }
})
