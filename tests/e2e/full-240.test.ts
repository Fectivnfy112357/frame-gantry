import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const outDir = 'out/e2e/sample-240'

/**
 * E2E-01：原 Phase A 完成判据②「240 帧 DOM 样片 render 成功且 G14 通过」（阶段计划已移出事项目录，此处只标出处）。
 * 真 Chrome + 真 hyperframes。
 * 〔2026-12-08 裁决〕复现性逐位比对不再是交付判据：默认只渲一次，G22 退出链路。
 */
test('E2E-01 240 帧样片：G14 帧数/尺寸 pass（复现比对默认关闭，只渲一次）', () => {
  rmSync(join(root, outDir), { recursive: true, force: true })
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      'tests/fixtures/projects/sample-240.json',
      '--out',
      outDir,
      '--json'
    ],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 600000,
      env: { ...process.env, NODE_ENV: 'test' }
    }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, res.stdout + res.stderr)
  const payload = JSON.parse(line)
  const byGate = (g: string) =>
    payload.verdicts.filter((v: { gateId: string }) => v.gateId === g).map((v: { status: string }) => v.status)
  assert.equal(payload.frames, 240, '必须真的出 240 帧')
  assert.ok(byGate('G14').includes('pass'), JSON.stringify(byGate('G14')))
  assert.equal(byGate('G22').length, 0, 'G22 已退出交付链路，不应产生裁决')
  assert.equal(existsSync(join(root, outDir, 'run-b')), false, '默认不再渲染第二遍（复现比对成本翻倍已取消）')
  const frames = join(root, outDir, 'frames')
  assert.equal(readdirSync(frames).filter((f) => f.startsWith('frame_')).length, 240)
  const fp = join(root, outDir, 'fingerprint.json')
  assert.ok(existsSync(fp))
  const manifest = JSON.parse(readFileSync(join(root, outDir, 'run-manifest.json'), 'utf8'))
  assert.equal(manifest.entry, 'full')
  assert.ok(Array.isArray(manifest.stages) && manifest.stages.length > 0)
  assert.ok(Array.isArray(manifest.evidence) && manifest.evidence.length > 0)
})
