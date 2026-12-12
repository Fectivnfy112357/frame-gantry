import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

// CT-EXT-08-01：通用锚点路由的**生产消费**（EXT-08 的第一项出口）。
// 真链路：CLI → 宿主 → 组件 → ctx.authoring.query.anchor（authoring 的 anchor.route 成员）
// → 受控 SVG 路径闭集（ctx.dom.tree 的 svg/path）→ 真帧像素。
// 判据：
//  ① 路线画在**声明的容器之间**（左容器东口 ↔ 右容器西口），不是左上角固定位置；
//  ② 换一组容器 rect（gap 槽位），路线的横向跨度跟着变——锚点随容器变化；
//  ③ 负例在单测侧（UT-EXT-08-02 / UT-EXT-08-06）：端口朝向错误、容器缺失、SVG 层被绝对定位层盖住。

const root = fileURLToPath(new URL('../../', import.meta.url))
const chrome = process.env.EXT08_CHROME ?? findCaptureBrowser(process.env, homedir())
const opts = {
  skip: !chrome && 'no capture browser: set EXT08_CHROME or install the hyperframes chrome-headless-shell'
}

// 组件声明的容器：左面板 x=20 w=80（东口在 100），右面板 x=20+gap（西口在 20+gap）
const LEFT_EAST = 100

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

/** accent 墨色像素（主题 accent：绿通道远高于红通道）；面板描边是 muted，不算在内。 */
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

test('CT-EXT-08-01 锚点路由画在声明的两个容器之间，且随容器 rect 变化（真 CLI + 真 Chrome）', opts, () => {
  const wide = accentSpan(
    render('tests/fixtures/projects/ext08-anchor-route.json', 'out/quality-convergence/S1/ext08-route-wide')
  )
  const narrow = accentSpan(
    render('tests/fixtures/projects/ext08-anchor-route-narrow.json', 'out/quality-convergence/S1/ext08-route-narrow')
  )

  assert.ok(wide.count > 100, 'the route must be drawn, accent pixels = ' + wide.count)
  // 起点贴左容器东口（x=100），终点贴右容器西口（x=20+gap）
  assert.ok(
    Math.abs(wide.minX - LEFT_EAST) <= 4,
    'the route must start at the left container east port, minX = ' + wide.minX
  )
  assert.ok(
    Math.abs(wide.maxX - 200) <= 4,
    'the route must end at the right container west port (gap=180), maxX = ' + wide.maxX
  )
  // 竖直段落在两个容器的高度之间（不是贴左上角）
  assert.ok(
    wide.minY >= 20 && wide.maxY <= 140,
    'the route must stay between the declared containers, y = ' + wide.minY + '..' + wide.maxY
  )

  // 换一组容器（gap 120）：跨度跟着变——锚点不是固定位置
  assert.ok(
    Math.abs(narrow.minX - LEFT_EAST) <= 4,
    'the narrow route must start at the same left port, minX = ' + narrow.minX
  )
  assert.ok(
    Math.abs(narrow.maxX - 140) <= 4,
    'the narrow route must end at the right container west port (gap=120), maxX = ' + narrow.maxX
  )
  assert.ok(
    (wide.maxX as number) - (narrow.maxX as number) >= 40,
    'the route span must follow the declared containers, wide = ' + wide.maxX + ', narrow = ' + narrow.maxX
  )
})
