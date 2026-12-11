import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ASSEMBLY_VERSION } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../', import.meta.url))
const cli = join(root, 'packages/sdk/cli/src/index.ts')
const scratch = join(root, 'out/quality-qp2/cli')

function writeDoc(name: string, body: unknown): string {
  mkdirSync(scratch, { recursive: true })
  const path = join(scratch, name)
  writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body, null, 2) + '\n')
  return path
}

function runCli(args: string[]) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', cli, ...args], {
    cwd: root,
    encoding: 'utf8'
  })
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

const legal = {
  assemblyVersion: ASSEMBLY_VERSION,
  composition: { id: 'qp2-cli', width: 320, height: 180, fps: 30, durationFrames: 10, seed: 5 },
  theme: { base: 'dark-grid' },
  components: [{ path: 'pulse', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' }]
}

test('CT-QC-07 CLI 拒绝语义：图不可解释走 F3/11，旗标与外层形状走 20，合法图进入既有语义（12）', () => {
  rmSync(scratch, { recursive: true, force: true })
  const out = join(scratch, 'out')
  mkdirSync(out, { recursive: true })

  const badVersion = writeDoc('bad-version.json', { ...legal, assemblyVersion: 'qpa/0.1.0' })
  const refused = runCli(['preflight', '--assembly', badVersion, '--out', out, '--json'])
  assert.equal(refused.code, 11, '图不可解释必须走 F3（11），不是 20 也不是 13: ' + refused.stderr)
  assert.match(refused.stderr, /refused:/)
  assert.match(refused.stderr, /E_ASM_VERSION_UNSUPPORTED/)

  const wrongFlag = runCli(['preflight', '--assembly', badVersion, '--project', 'x.json'])
  assert.equal(wrongFlag.code, 20, '旗标互斥是用法错误（20）')

  const notJson = writeDoc('not-json.txt', '{ this is not json')
  const shape = runCli(['preflight', '--assembly', notJson])
  assert.equal(shape.code, 20, '外层输入形状错误是用法错误（20）')

  const ok = writeDoc('ok.json', legal)
  const accepted = runCli(['preflight', '--assembly', ok, '--out', out, '--json'])
  assert.notEqual(accepted.code, 11, accepted.stderr)
  assert.notEqual(accepted.code, 20, accepted.stderr)
  assert.equal(accepted.code, 12, '候选链路不产出发布合格结论：成功也必须是 12（不可标合格）：' + accepted.stderr)
  const payload = JSON.parse(accepted.stdout.trim().split('\n').at(-1) as string) as {
    credentialDigest: string | null
    deliverable: boolean
    exitCode: number
  }
  assert.equal(payload.deliverable, false)
  assert.equal(payload.exitCode, 12)
  assert.match(payload.credentialDigest ?? '', /^[0-9a-f]{64}$/, '合法图必须带凭据摘要')
})
