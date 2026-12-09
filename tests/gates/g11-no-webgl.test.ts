import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
// 有界渲染池（4 槽位）：只断言探针读数与裁决，不依赖渲染时序。
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))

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
  const res = pooledSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'probe',
      '--project',
      'tests/fixtures/projects/three-24.json',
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

/**
 * GT-G11-07b（2026-12-08 收紧）：requiresThree 的工程，webglContextCreated 只认 WebGL2。
 * 依据是实测：--disable-webgl2 后探针仍能拿到 WebGL1 上下文（旧读数 true），
 * 但同一份 3D 页面里 three 直接抛 "Error creating WebGL context"、renderCounts 为空。
 * 环境：捕获浏览器 158.0.8127.88 + SwiftShader；WebGL2 环境读数仍为 true（同一用例的对照组）。
 */
test('GT-G11-07b 只有 WebGL1 时，requiresThree 工程判 ENV-WEBGL-FAIL block（探针不再给假阳性）', () => {
  const outDir = join(root, 'out/gates/g11-webgl1-only')
  rmSync(outDir, { recursive: true, force: true })
  const res = pooledSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'probe',
      '--project',
      'tests/fixtures/projects/three-24.json',
      '--out',
      outDir,
      '--probe-webgl1-only',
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
  const report = JSON.parse(readFileSync(join(outDir, 'probe/report.json'), 'utf8')) as {
    webglContextCreated: boolean
  }
  assert.equal(report.webglContextCreated, false, 'three 工程必须要求 WebGL2')
  const hit = payload.verdicts.find((v) => v.ruleId === 'G11/ENV-WEBGL-FAIL')
  assert.ok(hit, JSON.stringify(payload.verdicts.filter((v) => v.gateId === 'G11')))
  assert.equal(hit!.status, 'block')
  assert.equal(payload.exitCode, 10)
})

/**
 * GR-G11-07（同一条收紧的反向保护）：非 3D 工程在只有 WebGL1 的环境里读数仍为 true。
 * 收紧只作用于 requiresThree，不能把 DOM/Pixi 工程的读数一起改坏。
 */
test('GR-G11-07 非 3D 工程在只有 WebGL1 时读数仍为 true（收紧只作用于 requiresThree）', () => {
  const outDir = join(root, 'out/gates/g11-webgl1-only-dom')
  rmSync(outDir, { recursive: true, force: true })
  const res = pooledSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'probe',
      '--project',
      'tests/fixtures/projects/contract-a.json',
      '--out',
      outDir,
      '--probe-webgl1-only',
      '--json'
    ],
    { cwd: root, encoding: 'utf8', timeout: 300000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  const payload = JSON.parse(line) as { verdicts: Array<{ gateId: string; ruleId: string; status: string }> }
  const report = JSON.parse(readFileSync(join(outDir, 'probe/report.json'), 'utf8')) as {
    webglContextCreated: boolean
  }
  assert.equal(report.webglContextCreated, true, '非 3D 工程保持「任一 WebGL 上下文」口径')
  assert.equal(
    payload.verdicts.some((v) => v.ruleId === 'G11/ENV-WEBGL-FAIL'),
    false,
    JSON.stringify(payload.verdicts.filter((v) => v.gateId === 'G11'))
  )
})
