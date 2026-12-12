import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const outDir = 'out/e2e/assembly-asset-3d'

const meanLuma = (file: string): number => {
  const png = PNG.sync.read(readFileSync(file))
  let sum = 0
  for (let i = 0; i < png.data.length; i += 4)
    sum +=
      0.2126 * (png.data[i] as number) + 0.7152 * (png.data[i + 1] as number) + 0.0722 * (png.data[i + 2] as number)
  return sum / (png.data.length / 4)
}

test('E2E-ASM-3D-01 装配真实 glb、贴图与 HDR 并检查 48 帧的像素和资产', () => {
  rmSync(join(root, outDir), { recursive: true, force: true })
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'render',
      '--assembly',
      'tests/fixtures/assemblies/asset-3d.json',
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
  assert.equal(res.status, 12, res.stderr)
  assert.equal(payload.frames, 48)
  assert.equal(payload.deliverable, false)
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
})
