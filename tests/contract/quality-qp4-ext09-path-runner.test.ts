import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

// CT-EXT-09-01：沿路径运动的**生产消费**（EXT-09 的第一项出口）。
// 真链路：CLI → 宿主 → authoring 页侧 L1 查询通道（ctx.authoring.query.path）→ 组件 drawAt。
// 判据：解码每一帧，找主题色块（color.accent = #38bdf8）的质心——它必须沿路径移动：
// 前三帧沿 x 走（y 不变），第四帧起折向 y（x 到头）。非弧长参数化不会给出这个折点。

const root = fileURLToPath(new URL('../../', import.meta.url))
const chrome = process.env.EXT09_CHROME ?? findCaptureBrowser(process.env, homedir())
const opts = {
  skip: !chrome && 'no capture browser: set EXT09_CHROME or install the hyperframes chrome-headless-shell'
}

function accentCentroid(file: string): { x: number; y: number; n: number } {
  const png = PNG.sync.read(readFileSync(file))
  let sx = 0
  let sy = 0
  let n = 0
  for (let p = 0; p < png.data.length; p += 4) {
    const r = png.data[p] as number
    const g = png.data[p + 1] as number
    const b = png.data[p + 2] as number
    // 主题 accent #38bdf8：蓝绿通道显著高于红通道
    if (g > 120 && b > 120 && r < 120) {
      const idx = p / 4
      sx += idx % png.width
      sy += Math.floor(idx / png.width)
      n++
    }
  }
  return n > 0 ? { x: sx / n, y: sy / n, n } : { x: -1, y: -1, n: 0 }
}

test('CT-EXT-09-01 组件沿弧长路径移动：真 CLI + 真 Chrome 的逐帧质心沿路径折行', opts, () => {
  const outDir = 'out/quality-convergence/S1/ext09-path'
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'render',
      '--project',
      'tests/fixtures/projects/ext09-path-runner.json',
      '--out',
      outDir,
      '--components-dir',
      'tests/fixtures/component-roots/ext04',
      '--json'
    ],
    { cwd: root, encoding: 'utf8', timeout: 600000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const framesDir = join(root, outDir, 'frames')
  assert.ok(existsSync(framesDir), 'the render must produce frames: ' + (res.stderr || ''))
  const files = readdirSync(framesDir)
    .filter((f) => f.endsWith('.png'))
    .sort()
  assert.ok(files.length >= 5, 'five frames are needed, got ' + files.length)
  const centers = files.slice(0, 5).map((f) => accentCentroid(join(framesDir, f)))
  for (const c of centers) assert.ok(c.n > 0, 'the accent marker must be visible in every frame')
  // 前三帧：沿 x 走，y 基本不动（路径第一段是水平的）
  for (let i = 1; i <= 2; i++) {
    assert.ok(centers[i]!.x > centers[i - 1]!.x, 'frame ' + i + ' must move along x')
    assert.ok(Math.abs(centers[i]!.y - centers[0]!.y) < 3, 'the first path leg is horizontal')
  }
  // 第四、五帧：折向 y（x 到头）
  assert.ok(centers[4]!.y > centers[2]!.y + 5, 'the path must turn to y after the first leg')
  assert.ok(Math.abs(centers[4]!.x - centers[3]!.x) < 3, 'the second path leg is vertical')
})
