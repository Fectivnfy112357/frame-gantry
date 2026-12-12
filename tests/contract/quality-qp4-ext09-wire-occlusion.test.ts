import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

// CT-EXT-09-04：**线网的遮挡正反例**（EXT-09 出口③的线网部分）。
// 同一份显式世界盒，三份只差遮挡盒位置的声明：
//   none   = 没有遮挡盒；front = 遮挡盒在盒体之前（更靠近相机）；behind = 遮挡盒在盒体之后。
// 判据：front 必须按深度遮掉一部分线网（线网像素明显变少），
//       behind 不得遮线网（线网像素与 none 基本一致）——
// 「遮挡只切体积尾长」不满足这条：线网边本身必须受前后关系约束。
// 线网色是 color.text（亮灰），遮挡盒是 color.muted（暗灰），按亮度分开统计。

const root = fileURLToPath(new URL('../../', import.meta.url))
const chrome = process.env.EXT09_CHROME ?? findCaptureBrowser(process.env, homedir())
const opts = {
  skip: !chrome && 'no capture browser: set EXT09_CHROME or install the hyperframes chrome-headless-shell'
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

/**
 * 线网墨色（color.text）出帧约 (139,170,194)（场景层过公共色彩 v1 后被映射），
 * 体积墨色（accent）约 (42,123,163)，遮挡盒（surface）接近底色。
 * 判据按通道关系分：**亮且偏蓝** = 线网；**偏蓝但暗** = 体积墨色；**接近底色** = 遮挡盒。
 */
function wirePixels(png: PNG): { wire: number; ink: number } {
  let wire = 0
  let ink = 0
  for (let i = 0; i < png.data.length; i += 4) {
    const r = png.data[i] as number
    const g = png.data[i + 1] as number
    const b = png.data[i + 2] as number
    if (b - r >= 40 && r >= 100) wire++
    else if (b - r >= 40 && g > 90) ink++
  }
  return { wire, ink }
}

test('CT-EXT-09-04 线网受遮挡前后关系约束：遮挡在前遮掉线网，遮挡在后不影响线网（真 CLI + 真 Chrome）', opts, () => {
  const none = wirePixels(
    render('tests/fixtures/projects/ext09-box-volume.json', 'out/quality-convergence/S1/ext09-wire-none')
  )
  const front = wirePixels(
    render('tests/fixtures/projects/ext09-box-occluder-front.json', 'out/quality-convergence/S1/ext09-wire-front')
  )
  const behind = wirePixels(
    render('tests/fixtures/projects/ext09-box-occluder-behind.json', 'out/quality-convergence/S1/ext09-wire-behind')
  )

  assert.ok(none.wire > 100, 'the wireframe must be drawn without an occluder, wire px = ' + none.wire)
  assert.ok(
    front.wire < none.wire - 50,
    'an occluder in front must hide part of the wireframe, front = ' + front.wire + ', none = ' + none.wire
  )
  assert.ok(
    Math.abs(behind.wire - none.wire) <= 20,
    'an occluder behind must not hide the wireframe, behind = ' + behind.wire + ', none = ' + none.wire
  )
  // 遮挡盒在前面时也压住一部分体积墨色（它在盒体之前）
  assert.ok(
    front.ink < none.ink,
    'the front occluder must also cover part of the volume ink, front = ' + front.ink + ', none = ' + none.ink
  )
})
