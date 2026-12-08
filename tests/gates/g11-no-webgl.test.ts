import test from 'node:test'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { lockedSpawnSync } from '../helpers/render-lock.ts'

const root = new URL('../../', import.meta.url).pathname

/**
 * GT-G11-07（Phase D 完成判据⑤）：WebGL 创建失败 → F3。
 * 复现手段是 --probe-no-webgl（测试专用开关，生产入口拒绝），它让探针以
 * --disable-webgl/--disable-webgl2/--disable-3d-apis 启动捕获浏览器。
 * 判据必须是「探针实测 webglContextCreated=false 且 requiresWebGL 的工程被 G11b 阻断」，
 * 不是「参数发出去了」。
 */
test('GT-G11-07 禁 WebGL 环境 → G11/ENV-WEBGL-FAIL block（F3），exit 10', () => {
  const outDir = join(root, 'out/gates/g11-no-webgl')
  rmSync(outDir, { recursive: true, force: true })
  const res = lockedSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/cli/src/index.ts',
      'probe',
      '--project',
      'fixtures/projects/three-24.json',
      '--out',
      outDir,
      '--probe-no-webgl',
      '--json'
    ],
    { cwd: root, encoding: 'utf8', timeout: 300000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  const payload = JSON.parse(line) as {
    exitCode: number
    verdicts: Array<{ gateId: string; ruleId: string; status: string; current?: string }>
  }
  const hit = payload.verdicts.find((v) => v.ruleId === 'G11/ENV-WEBGL-FAIL')
  assert.ok(hit, JSON.stringify(payload.verdicts.filter((v) => v.gateId === 'G11')))
  assert.equal(hit!.status, 'block')
  assert.equal(hit!.current, 'false', 'current must be the observed value, not the requested flag')
  assert.equal(payload.exitCode, 10)
})
