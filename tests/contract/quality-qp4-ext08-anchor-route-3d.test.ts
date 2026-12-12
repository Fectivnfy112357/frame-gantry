import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

// CT-EXT-08-02：同一条锚点路由在**三维模态**出帧（EXT-08 的第三项出口的一半）。
// 真链路：CLI → 宿主 → 组件 → ctx.authoring.solve.anchor（authoring 的 anchor.route 成员）
// → 受控的模型描述通道（ctx.scene3d.build → ModelDoc 的 tube 节点）→ three 真帧。
// 判据刻意**不依赖相机参数**（引擎的默认机位是求解出来的，测试不重算它）：
//  ① 折线的两段都在画面上（横向与纵向跨度都非零），不是塌成一点；
//  ② 换一组容器（gap 槽位）后，路线的**长宽比**跟着变——宽容器时横向更长，
//     窄容器时纵向更长（横向跨度 = 容器间距，纵向跨度 = 两个端口的高差，两者互不依赖相机）；
//  ③ 左端（起点容器）不动——起点锚在声明的容器上。

const root = fileURLToPath(new URL('../../', import.meta.url))
const chrome = process.env.EXT08_CHROME ?? findCaptureBrowser(process.env, homedir())
const opts = {
  skip: !chrome && 'no capture browser: set EXT08_CHROME or install the hyperframes chrome-headless-shell'
}

function render(project: string, outDir: string): PNG {
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'render',
      '--project',
      project,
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
  assert.ok(files.length > 0, 'frames are required: ' + outDir)
  return PNG.sync.read(readFileSync(join(framesDir, files[0] as string)))
}

/** accent 墨色像素（主题 accent：绿通道远高于红通道）。 */
function accentSpan(png: PNG): { count: number; minX: number; maxX: number; minY: number; maxY: number } {
  let count = 0
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4
      const r = png.data[i] as number
      const g = png.data[i + 1] as number
      if (g > r + 20) {
        count++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return { count, minX, maxX, minY, maxY }
}

test('CT-EXT-08-02 锚点路由在三维模态出帧，且随声明容器变化（真 CLI + 真 Chrome）', opts, () => {
  const wide = accentSpan(
    render('tests/fixtures/projects/ext08-anchor-route-3d.json', 'out/quality-convergence/S1/ext08-route3d-wide')
  )
  const narrow = accentSpan(
    render(
      'tests/fixtures/projects/ext08-anchor-route-3d-narrow.json',
      'out/quality-convergence/S1/ext08-route3d-narrow'
    )
  )

  assert.ok(wide.count > 100, 'the 3D route must be drawn, accent pixels = ' + wide.count)
  const wideW = (wide.maxX as number) - (wide.minX as number)
  const wideH = (wide.maxY as number) - (wide.minY as number)
  const narrowW = (narrow.maxX as number) - (narrow.minX as number)
  const narrowH = (narrow.maxY as number) - (narrow.minY as number)
  // ① 两段都在画面上：横向与纵向跨度都非零
  assert.ok(wideW > 20 && wideH > 10, 'both route segments must be visible, w = ' + wideW + ', h = ' + wideH)
  assert.ok(narrowW > 5 && narrowH > 10, 'both route segments must be visible, w = ' + narrowW + ', h = ' + narrowH)
  // ② 容器间距变了，路线的长宽比跟着变（与相机无关：两个跨度只差一个比例因子）
  assert.ok(
    wideW > wideH,
    'with wide containers the route must run mostly horizontally, w = ' + wideW + ', h = ' + wideH
  )
  assert.ok(
    narrowW < narrowH,
    'with narrow containers the route must run mostly vertically, w = ' + narrowW + ', h = ' + narrowH
  )
  // ③ 起点锚在左容器上：起点位置不动
  assert.ok(
    Math.abs((wide.minX as number) - (narrow.minX as number)) <= 8,
    'the route start must stay on the declared left container, wide = ' + wide.minX + ', narrow = ' + narrow.minX
  )
})
