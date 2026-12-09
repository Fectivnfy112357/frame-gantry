import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const outDir = 'out/e2e/deliver'

function runFull(args: string[]) {
  rmSync(join(root, outDir), { recursive: true, force: true })
  const res = spawnSync(
    process.execPath,
    ['--experimental-strip-types', 'packages/sdk/cli/src/index.ts', 'full', ...args, '--out', outDir, '--json'],
    { cwd: root, encoding: 'utf8', timeout: 600000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  return {
    status: res.status,
    payload: JSON.parse(line) as {
      exitCode: number
      status: string | null
      delivery: string | null
      verdicts: Array<{ gateId: string; ruleId: string; status: string }>
    }
  }
}

/**
 * E2E-03（Phase E）：S10 交付包结构 + L9 证据层 + G30 在真实全链路上跑通。
 * 真 Chrome + 真 hyperframes + 真 ffmpeg（png-sequence 不需要 ffmpeg）。
 */
test('E2E-03 full 入口产出可追溯的交付包（结构、自洽、只读 plan、证据索引）', () => {
  const { status, payload } = runFull(['--project', 'tests/fixtures/projects/valid-open.json'])
  const byGate = (g: string) => payload.verdicts.filter((v) => v.gateId === g).map((v) => v.status)

  // G30 在真实链路上必须给出 pass（快照/版本号/文档/schema 四处一致）
  assert.ok(byGate('G30').includes('pass'), 'G30: ' + JSON.stringify(byGate('G30')))
  assert.equal(
    byGate('G30').includes('block'),
    false,
    JSON.stringify(payload.verdicts.filter((v) => v.gateId === 'G30'))
  )
  assert.equal(status, 10, '仍不可交付：G25⑥ 框架 diff + needs-evidence 被 G31 阻断')

  const pkgPath = join(root, outDir, 'deliver/package.json')
  assert.ok(existsSync(pkgPath), '交付包必须真的落盘')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    entry: string
    status: string
    deliverable: boolean
    files: Array<{ role: string; path: string; digest: string }>
    checks: {
      artifactsResolved: boolean
      digestsMatch: boolean
      planReadOnly: boolean
      evidenceIndexWritten: boolean
      digestsVerified: string[]
      unresolvedArtifacts: string[]
    }
  }
  const roles = new Set(pkg.files.map((f) => f.role))
  for (const role of ['plan', 'fingerprint', 'manifest', 'license', 'evidence', 'media']) {
    assert.ok(roles.has(role), '交付包缺 ' + role + '：' + JSON.stringify([...roles]))
  }
  assert.equal(pkg.entry, 'full')
  assert.equal(pkg.status, 'unverified')
  assert.equal(pkg.deliverable, false, 'unverified 的包不得标 deliverable')
  assert.equal(pkg.checks.artifactsResolved, true, JSON.stringify(pkg.checks.unresolvedArtifacts))
  assert.equal(pkg.checks.digestsMatch, true)
  assert.equal(pkg.checks.planReadOnly, true)
  assert.equal(pkg.checks.evidenceIndexWritten, true)
  assert.ok(pkg.checks.digestsVerified.includes('plan.json'), 'plan 的 digest 必须复算过')
  assert.equal(payload.delivery, join(root, outDir, 'deliver'), 'CLI 结果要指出交付包目录')

  // plan 只读副本：内容与 plan.json 一致，且真的只读
  const planCopy = join(root, outDir, 'deliver/render-plan.json')
  assert.equal(statSync(planCopy).mode & 0o222, 0, 'plan 副本必须去掉写权限')
  const planOriginal = JSON.parse(readFileSync(join(root, outDir, 'plan.json'), 'utf8'))
  assert.deepEqual(JSON.parse(readFileSync(planCopy, 'utf8')), planOriginal)

  // 许可清单：从 registry 索引汇总，不新增资产元数据
  const license = JSON.parse(readFileSync(join(root, outDir, 'deliver/license-manifest.json'), 'utf8')) as {
    source: string
    entries: Array<{ id: string; version: string; redistribute?: boolean; kinds: string[] }>
    missing: string[]
    complete: boolean
  }
  assert.equal(license.source, 'src/components/registry/index.json')
  assert.deepEqual(license.missing, [])
  assert.equal(license.complete, true)
  assert.ok(
    license.entries.some((e) => e.id === 'shot.open' && e.version === '1.0.0'),
    JSON.stringify(license.entries)
  )

  // 证据索引：每条裁决的 evidence 都进索引；文件类引用必须解析得到
  const evidence = JSON.parse(readFileSync(join(root, outDir, 'deliver/evidence/index.json'), 'utf8')) as {
    items: Array<{ ref: string; kind: string; resolved: boolean; resolvable: boolean }>
    unresolved: Array<{ ref: string }>
  }
  assert.ok(evidence.items.length > 0)
  assert.ok(evidence.items.every((i) => typeof i.kind === 'string' && i.kind.length > 0))
  assert.deepEqual(evidence.unresolved, [], '干净样片的证据引用必须全部可回放')
  const manifestRef = evidence.items.find((i) => i.ref === 'run-manifest.json#/verdicts')
  assert.equal(manifestRef?.resolved, true, 'run-manifest.json#/verdicts 必须可解析')
  const inputRef = evidence.items.find((i) => i.ref === 'project.json')
  assert.equal(inputRef?.resolved, true, 'project.json（补齐默认值的输入副本）必须可解析')
  assert.ok(existsSync(join(root, outDir, 'evidence/index.json')), 'outDir 侧也要有证据索引')

  // UT-EV-01b：冻结的 fingerprint 字段快照必须全部出现在真实指纹里
  const snap = JSON.parse(readFileSync(join(root, 'packages/engine/schema/contracts/fingerprint.json'), 'utf8')) as {
    fields: string[]
  }
  const fp = JSON.parse(readFileSync(join(root, outDir, 'fingerprint.json'), 'utf8')) as Record<string, unknown>
  assert.deepEqual(
    snap.fields.filter((f) => !(f in fp)),
    []
  )

  // 帧清单与真实帧数一致（240 帧样片在 E2E-01 覆盖，这里只验清单载体）
  const frames = readdirSync(join(root, outDir, 'frames')).filter((f) => f.startsWith('frame_'))
  const framesIndex = JSON.parse(readFileSync(join(root, outDir, 'deliver/frames-index.json'), 'utf8')) as {
    count: number
    frames: Array<{ sha256: string }>
  }
  assert.equal(framesIndex.count, frames.length)
  assert.equal(framesIndex.frames.length, frames.length)
})

test('E2E-03b 同一 outDir 再跑一次 full 仍然成功（0444 的 plan 副本不得让交付包不可再生成）', () => {
  // 不 rm：复用 E2E-03 留下的 out/e2e/deliver（里面已有 0444 的 deliver/render-plan.json）
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      'tests/fixtures/projects/valid-open.json',
      '--out',
      outDir,
      '--json'
    ],
    { cwd: root, encoding: 'utf8', timeout: 600000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  assert.equal(res.status, 10, (res.stdout || '') + (res.stderr || ''))
  const pkg = JSON.parse(readFileSync(join(root, outDir, 'deliver/package.json'), 'utf8')) as {
    checks: { digestsMatch: boolean; planReadOnly: boolean; artifactsResolved: boolean }
  }
  assert.equal(pkg.checks.digestsMatch, true)
  assert.equal(pkg.checks.planReadOnly, true)
  assert.equal(pkg.checks.artifactsResolved, true)
})
