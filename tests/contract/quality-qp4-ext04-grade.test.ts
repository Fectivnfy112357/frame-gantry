import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

// CT-EXT-04-01：全片作用域 LUT 在**单段**出片里真的生效（EXT-04 的接线断线）。
// 这一条走真链路：CLI → run() → postprocess → ffmpeg lut3d → mp4，判据是解码后的
// 逐通道均值：源帧是主题色 #38bdf8（R=56 G=189），swap-rg LUT 之后 R/G 必须互换。
// 上一轮只到 muxArgs 单测：run.ts 的**单段**分支没把 grade 传给 postprocess，
// 「声明了全片 LUT」在单段出片时不生效——同一个声明两种结果。

const root = fileURLToPath(new URL('../../', import.meta.url))
const chrome = process.env.EXT04_CHROME ?? findCaptureBrowser(process.env, homedir())
const opts = {
  skip: !chrome && 'no capture browser: set EXT04_CHROME or install the hyperframes chrome-headless-shell'
}

function means(file: string): { r: number; g: number; b: number } {
  const png = PNG.sync.read(readFileSync(file))
  let r = 0
  let g = 0
  let b = 0
  const n = png.data.length / 4
  for (let p = 0; p < png.data.length; p += 4) {
    r += png.data[p] as number
    g += png.data[p + 1] as number
    b += png.data[p + 2] as number
  }
  return { r: r / n, g: g / n, b: b / n }
}

function decodeFirst(mp4: string, dir: string): string {
  mkdirSync(dir, { recursive: true })
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      mp4,
      '-pix_fmt',
      'rgb24',
      '-start_number',
      '1',
      join(dir, 'f_%06d.png')
    ],
    { stdio: 'ignore' }
  )
  const first = readdirSync(dir)
    .filter((n) => n.endsWith('.png'))
    .sort()[0]
  assert.ok(first, 'decoded frame from ' + mp4)
  return join(dir, first)
}

function cli(args: string[]) {
  return spawnSync(process.execPath, ['--experimental-strip-types', 'packages/sdk/cli/src/index.ts', ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 600000,
    env: { ...process.env, NODE_ENV: 'test' }
  })
}

test('CT-EXT-04-01 全片 LUT 在单段出片里真的生效（真 CLI + 真 Chrome + 真 ffmpeg）', opts, () => {
  const outDir = 'out/quality-convergence/S1/ext04-film'
  const res = cli([
    'render',
    '--project',
    'tests/fixtures/projects/ext04-film-grade.json',
    '--out',
    outDir,
    '--format',
    'mp4',
    '--components-dir',
    'tests/fixtures/component-roots/ext04',
    '--json'
  ])
  const mp4 = join(root, outDir, 'out.mp4')
  assert.ok(existsSync(mp4), 'single-segment run must produce an mp4: ' + (res.stderr || '') + (res.stdout || ''))
  const srcFrame = join(root, outDir, 'frames', 'frame_000001.png')
  assert.ok(existsSync(srcFrame), 'source frame must exist')
  const src = means(srcFrame)
  const graded = means(decodeFirst(mp4, join(root, outDir, 'decoded')))
  assert.ok(src.g > src.r + 60, 'source frame is the accent color, got ' + JSON.stringify(src))
  assert.ok(
    graded.r > graded.g + 60,
    'the declared film-scope lut must swap R/G in the encoded film, got ' + JSON.stringify(graded)
  )
  assert.ok(Math.abs(graded.r - src.g) < 40, 'graded R must be the source G, got ' + JSON.stringify({ src, graded }))
})

test('CT-EXT-04-02 场景作用域 LUT 在没有 three 实例的工程里编译期就拒（不静默忽略）', opts, () => {
  const outDir = 'out/quality-convergence/S1/ext04-scene'
  const res = cli([
    'render',
    '--project',
    'tests/fixtures/projects/ext04-scene-grade.json',
    '--out',
    outDir,
    '--format',
    'mp4',
    '--components-dir',
    'tests/fixtures/component-roots/ext04',
    '--json'
  ])
  assert.notEqual(res.status, 0, 'a scene-scope lut without a three instance must not silently succeed')
  assert.match(String(res.stderr), /E_GRADE_SCENE_NO_THREE/, 'the refusal must name the reason')
  assert.ok(!existsSync(join(root, outDir, 'out.mp4')), 'no film may be produced for a rejected declaration')
})
