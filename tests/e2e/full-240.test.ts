import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('../../', import.meta.url).pathname
const outDir = 'out/e2e/sample-240'

/**
 * E2E-01：§5.3 完成判据②「240 帧 DOM 样片 render 成功且 G14 通过」。
 * 真 Chrome + 真 hyperframes，逐帧比对（G22）也一起断言。
 */
test('E2E-01 240 帧样片：G14 帧数/尺寸 pass、G22 自比对 pass', () => {
  const res = spawnSync(process.execPath, ['--experimental-strip-types', 'packages/cli/src/index.ts', 'full', '--project', 'fixtures/projects/sample-240.json', '--out', outDir, '--json'], {
    cwd: root, encoding: 'utf8', timeout: 600000, env: { ...process.env, NODE_ENV: 'test' },
  })
  const line = (res.stdout || '').trim().split('\n').find((l) => l.startsWith('{'))
  assert.ok(line, res.stdout + res.stderr)
  const payload = JSON.parse(line)
  const byGate = (g: string) => payload.verdicts.filter((v: { gateId: string }) => v.gateId === g).map((v: { status: string }) => v.status)
  assert.equal(payload.frames, 240, '必须真的出 240 帧')
  assert.ok(byGate('G14').includes('pass'), JSON.stringify(byGate('G14')))
  assert.ok(byGate('G22').includes('pass'), JSON.stringify(byGate('G22')))
  const frames = join(root, outDir, 'frames')
  assert.equal(readdirSync(frames).filter((f) => f.startsWith('frame_')).length, 240)
  const fp = join(root, outDir, 'fingerprint.json')
  assert.ok(existsSync(fp))
  const manifest = JSON.parse(readFileSync(join(root, outDir, 'run-manifest.json'), 'utf8'))
  assert.equal(manifest.entry, 'full')
  assert.ok(Array.isArray(manifest.stages) && manifest.stages.length > 0)
  assert.ok(Array.isArray(manifest.evidence) && manifest.evidence.length > 0)
})
