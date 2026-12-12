import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

// CT-EXT-08-03：**已建原子在另一模态出帧**（EXT-08 第三项出口的跨模态部分）。
// 真链路：CLI → 宿主 → 组件（只写声明）→ 引擎受控原子（同一套 VectorAtom 定义）
// → 受控栅格表面（SVG 光栅化）→ 可信纹理 → three 合成 → 真帧像素。
// 逐类覆盖：实心路径 / 带洞路径（evenodd）/ 矩形裁剪 / 圆环弧 / 宽虚线 / 线性渐变 / 径向渐变。
// 判据按**颜色分类**做（不依赖相机参数）：每类纯色像素存在；洞看「同一行出现两段分离的红」；
// 裁剪看「裁剪后的绿明显少于未裁剪的白参照」；虚线看「同一片里出现多段分离的灰」；
// 渐变看「出现既不是底色也不是任一纯 token 色的混合像素，且混合像素的通道跨度很大」。

const root = fileURLToPath(new URL('../../', import.meta.url))
const chrome = process.env.EXT08_CHROME ?? findCaptureBrowser(process.env, homedir())
const opts = {
  skip: !chrome && 'no capture browser: set EXT08_CHROME or install the hyperframes chrome-headless-shell'
}

/**
 * 分类按**通道关系**做，不按 token 绝对色值：场景层过公共色彩 v1 后颜色会被映射
 * （实测 accent #38bdf8 出帧约 (54,161,210)），所以判据用相对关系而不是绝对 hex。
 */
function classify(png: PNG) {
  const counts: Record<string, number> = {}
  const mixed: Array<[number, number, number]> = []
  const rows: Record<string, number[][]> = {}
  const names = ['accent', 'danger', 'success', 'warning', 'bright', 'dim', 'mixed']
  for (const key of names) {
    counts[key] = 0
    rows[key] = []
  }
  const kind = (r: number, g: number, b: number): string | null => {
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    if (b > g + 25 && g > r + 25) return 'accent'
    if (r > g + 80 && r > b + 80) return 'danger'
    if (g > r + 50 && g > b + 50) return 'success'
    if (r > 120 && g > 90 && r - b > 70 && g - b > 50) return 'warning'
    if (max - min < 35 && max >= 168) return 'bright'
    if (max - min < 35 && max >= 90) return 'dim'
    return null
  }
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4
      const rgb: [number, number, number] = [
        png.data[i] as number,
        png.data[i + 1] as number,
        png.data[i + 2] as number
      ]
      const key = kind(rgb[0], rgb[1], rgb[2])
      if (key) {
        counts[key] = (counts[key] as number) + 1
        ;(rows[key] as number[][]).push([x, y])
      } else if (Math.max(rgb[0], rgb[1], rgb[2]) >= 90) {
        mixed.push(rgb)
      }
    }
  }
  return { counts, rows, mixed }
}

/** 同一行里像素的连续段数（>=2 段说明中间有洞/有间隙）。 */
function runsInRow(points: number[][], y: number): number {
  const xs = points
    .filter((p) => p[1] === y)
    .map((p) => p[0])
    .sort((a, b) => (a as number) - (b as number))
  if (xs.length === 0) return 0
  let runs = 1
  for (let i = 1; i < xs.length; i++) if ((xs[i] as number) > (xs[i - 1] as number) + 1) runs++
  return runs
}

test('CT-EXT-08-03 五类受控原子在 three 模态出帧（真 CLI + 真 Chrome）', opts, () => {
  const outDir = 'out/quality-convergence/S1/ext08-atoms'
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'render',
      '--project',
      'tests/fixtures/projects/ext08-atom-layer.json',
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
  assert.ok(files.length > 0, 'frames are required')
  const png = PNG.sync.read(readFileSync(join(framesDir, files[0] as string)))
  const { counts, rows, mixed } = classify(png)

  // ① 实心路径 / ② 带洞路径 / ③ 裁剪 / ④ 圆环弧 / ⑤ 宽虚线：每类像素都要在
  assert.ok((counts.accent as number) > 100, 'solid path atom must be drawn, accent px = ' + counts.accent)
  assert.ok((counts.danger as number) > 100, 'hole atom must be drawn, danger px = ' + counts.danger)
  assert.ok((counts.success as number) > 50, 'clipped atom must be drawn, success px = ' + counts.success)
  assert.ok((counts.warning as number) > 50, 'arc atom must be drawn, warning px = ' + counts.warning)
  assert.ok((counts.dim as number) > 50, 'dashed atom must be drawn, dim px = ' + counts.dim)

  // ② 洞：环的每一行都是两段分离的红（实心块只会有一段）
  const holeRows = Array.from({ length: png.height }, (_, y) => runsInRow(rows.danger as number[][], y))
  assert.ok(
    holeRows.filter((n) => n >= 2).length >= 5,
    'the hole must split the filled ring into two runs per row, rows with >=2 runs = ' +
      holeRows.filter((n) => n >= 2).length
  )

  // ③ 裁剪：裁剪后的绿必须明显少于同形状未裁剪的亮色参照
  assert.ok(
    (counts.success as number) < (counts.bright as number) * 0.8,
    'the clipped atom must cover less than the unclipped reference, green = ' +
      counts.success +
      ', reference = ' +
      counts.bright
  )

  // ⑤ 宽虚线：同一行里出现多段分离的暗灰（实线只会有一段）
  const dashRows = Array.from({ length: png.height }, (_, y) => runsInRow(rows.dim as number[][], y))
  assert.ok(
    dashRows.filter((n) => n >= 2).length >= 2,
    'the wide dashed stroke must be broken into segments, rows with >=2 runs = ' + dashRows.filter((n) => n >= 2).length
  )

  // ⑥⑦ 两类渐变：出现既不是底色也不是任一纯 token 色的混合像素，且通道跨度大
  assert.ok(mixed.length > 200, 'the gradient atoms must produce interpolated pixels, mixed px = ' + mixed.length)
  const spread = mixed.reduce((acc, c) => ({ min: Math.min(acc.min, ...c), max: Math.max(acc.max, ...c) }), {
    min: 255,
    max: 0
  })
  assert.ok(
    spread.max - spread.min > 90,
    'the gradient pixels must span a wide colour range, spread = ' + (spread.max - spread.min)
  )
})
