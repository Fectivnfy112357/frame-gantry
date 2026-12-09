import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const outDir = 'out/e2e/asset-3d'

const meanLuma = (file: string): number => {
  const png = PNG.sync.read(readFileSync(file))
  let sum = 0
  for (let i = 0; i < png.data.length; i += 4)
    sum +=
      0.2126 * (png.data[i] as number) + 0.7152 * (png.data[i + 1] as number) + 0.0722 * (png.data[i + 2] as number)
  return sum / (png.data.length / 4)
}

/**
 * E2E-3D-01：P1 的首条端到端证据——真实 .glb 模型 + 真实贴图 + 真实 HDR 环境在本仓渲出帧。
 * 判据（都是可观察量）：
 *  - 帧数等于计划帧数，且不是黑帧（均值明显 > 0）；
 *  - 资产链路四道门（G5 资产、G9 引用、G8 就绪、G14 帧）全部 pass；
 *  - 效果区按 §10.2 判成「至少一帧有内容」，不判区的理由进留痕；
 *  - 日志里没有 E_ASSET / ready-failed（缺资产不得静默降级）。
 */
test('E2E-3D-01 真实 glb + 贴图 + HDR：渲出 48 帧且资产链路四道门通过', () => {
  rmSync(join(root, outDir), { recursive: true, force: true })
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      'tests/fixtures/projects/asset-3d.json',
      '--out',
      outDir,
      '--json'
    ],
    { cwd: root, encoding: 'utf8', timeout: 900000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  const payload = JSON.parse(line)
  const verdicts = payload.verdicts as Array<{ gateId: string; ruleId: string; status: string; current?: string }>
  const statuses = (gate: string) => verdicts.filter((v) => v.gateId === gate).map((v) => v.status)
  const rule = (gate: string, id: string) => verdicts.find((v) => v.gateId === gate && v.ruleId === id)

  assert.equal(payload.frames, 48, '必须真的出 48 帧')
  assert.ok(statuses('G14').includes('pass'), JSON.stringify(statuses('G14')))
  assert.ok(statuses('G5').includes('pass'), JSON.stringify(statuses('G5')))
  assert.ok(statuses('G9').includes('pass'), JSON.stringify(statuses('G9')))
  assert.ok(statuses('G8').includes('pass'), JSON.stringify(statuses('G8')))
  assert.ok(statuses('G20').includes('pass'), JSON.stringify(statuses('G20')))
  assert.match(String(rule('G20', 'G20/COL-OK')?.current ?? ''), /not judged:/, '不判区的理由必须进留痕')

  const frames = join(root, outDir, 'frames')
  const names = readdirSync(frames)
    .filter((f) => f.startsWith('frame_'))
    .sort()
  assert.equal(names.length, 48)
  const first = meanLuma(join(frames, names[0] as string))
  const mid = meanLuma(join(frames, names[23] as string))
  assert.ok(first > 10, '首帧不得是黑帧: ' + first)
  assert.ok(mid > 5, '中段帧不得是黑帧: ' + mid)
  assert.notEqual(first, mid, '模型在转：首帧与中段帧不应逐像素同亮度（静帧说明模型没加载）')

  // 资产真的落盘在构建产物里（不是「声明了但没复制」）
  for (const rel of ['knot-metal.glb', 'weave-albedo.png', 'studio-sky.hdr']) {
    assert.ok(existsSync(join(root, outDir, 'assets/shot.asset3d/assets', rel)), rel + ' must be copied into the build')
  }
  const html = readFileSync(join(root, outDir, 'index.html'), 'utf8')
  assert.ok(html.includes('rel="preload" href="./assets/shot.asset3d/assets/knot-metal.glb"'))
  assert.ok(html.includes('__renderSdkAssets["shot.asset3d#assets/studio-sky.hdr"]'))

  const log = existsSync(join(root, outDir, 'hyperframes.log'))
    ? readFileSync(join(root, outDir, 'hyperframes.log'), 'utf8')
    : ''
  assert.ok(!/E_ASSET|ready-failed|asset-undeclared/.test(log), '日志里不得出现缺资产/就绪失败: ' + log.slice(0, 400))
  assert.ok(!JSON.stringify(verdicts).includes('E_ASSET'))
})
