import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

// CT-EXT-09-02：三维盒体附件的**生产接线**（EXT-09 的第二项出口）。
// 真链路：CLI → 宿主（ctx.boxEffects 受控入口）→ three 运行时 → 盒体线网/体积/遮挡。
// 判据：组件给的**显式世界盒**在真帧上生效——盒内被体积切片与线网点亮，
// 盒外（四角）保持背景暗色（显式世界盒是唯一介质/遮挡模型，不解读未声明物体）。
// 体积是密度切片绘制，不以泛光冒充（线网另有实线边缘）。
// 注意：渲染底色经后处理暗角，比 surface token 更暗，故判据用**相对**比较而非绝对色值。

const root = fileURLToPath(new URL('../../', import.meta.url))
const chrome = process.env.EXT09_CHROME ?? findCaptureBrowser(process.env, homedir())
const opts = {
  skip: !chrome && 'no capture browser: set EXT09_CHROME or install the hyperframes chrome-headless-shell'
}

test('CT-EXT-09-02 显式世界盒的体积/线网在真帧上生效（真 CLI + 真 Chrome）', opts, () => {
  const outDir = 'out/quality-convergence/S1/ext09-box'
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'render',
      '--project',
      'tests/fixtures/projects/ext09-box-volume.json',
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
  const at = (x: number, y: number) => {
    const i = (y * png.width + x) * 4
    return [png.data[i] as number, png.data[i + 1] as number, png.data[i + 2] as number]
  }
  const center = at(160, 90)
  const corner = at(4, 4)
  // 盒内：体积切片的墨色是主题 accent（绿通道远高于红通道）→ 不是背景色
  assert.ok(
    (center[1] as number) > (center[0] as number) + 20,
    'the volume slice must be tinted with the accent ink, got ' + JSON.stringify(center)
  )
  // 盒外：没有 accent 墨色（显式世界盒是唯一模型，不解读未声明物体）
  assert.ok(
    (corner[1] as number) + 40 < (center[1] as number),
    'outside the declared box must stay free of the accent ink, got ' + JSON.stringify(corner)
  )
  // 线网 + 体积在帧上占住可观测面积（不是只染了一个像素点）
  let inked = 0
  for (let i = 0; i < png.data.length; i += 4) {
    const r = png.data[i] as number
    const g = png.data[i + 1] as number
    if (g > r + 20) inked++
  }
  assert.ok(inked > 1000, 'the declared box must cover a visible area, inked pixels = ' + inked)
})

// CT-EXT-09-03：遮挡关系**只作用于声明区域**（EXT-09「受遮挡关系约束」的正例与反例）。
// 同一场景两份声明（只差一个遮挡盒槽位）：加了遮挡盒之后，遮挡足迹内的介质墨色被切断，
// 足迹外逐像素不变——遮挡不是整场景压暗，也不是没有遮挡盒时的另一种画法。

function render(project: string, outDir: string): string {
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
  return join(framesDir, files[0] as string)
}

test('CT-EXT-09-03 遮挡盒只切断遮挡足迹内的介质，足迹外逐像素不变（真 CLI + 真 Chrome）', opts, () => {
  const plain = PNG.sync.read(
    readFileSync(render('tests/fixtures/projects/ext09-box-volume.json', 'out/quality-convergence/S1/ext09-box-plain'))
  )
  const blocked = PNG.sync.read(
    readFileSync(
      render('tests/fixtures/projects/ext09-box-occluder.json', 'out/quality-convergence/S1/ext09-box-blocked')
    )
  )
  assert.equal(plain.width, blocked.width)
  assert.equal(plain.height, blocked.height)
  const at = (png: PNG, x: number, y: number) => {
    const i = (y * png.width + x) * 4
    return [png.data[i] as number, png.data[i + 1] as number, png.data[i + 2] as number]
  }
  let changed = 0
  for (let i = 0; i < plain.data.length; i += 4) {
    if (
      plain.data[i] !== blocked.data[i] ||
      plain.data[i + 1] !== blocked.data[i + 1] ||
      plain.data[i + 2] !== blocked.data[i + 2]
    )
      changed++
  }
  assert.ok(changed > 1000, 'the declared occluder must change the frame, changed pixels = ' + changed)
  // 遮挡足迹内：没有遮挡盒时是 accent 墨色（绿远高于红），加遮挡后墨色被切断
  const insidePlain = at(plain, 120, 90)
  const insideBlocked = at(blocked, 120, 90)
  assert.ok(
    (insidePlain[1] as number) > (insidePlain[0] as number) + 20,
    'without the occluder the volume ink must be present, got ' + JSON.stringify(insidePlain)
  )
  assert.ok(
    (insideBlocked[1] as number) - (insideBlocked[0] as number) < 20,
    'the occluder must cut the volume ink inside its footprint, got ' + JSON.stringify(insideBlocked)
  )
  // 遮挡足迹外：逐像素不变（遮挡只作用于声明区域）
  for (const [x, y] of [
    [190, 90],
    [200, 60],
    [170, 90]
  ] as const) {
    assert.deepEqual(
      at(blocked, x, y),
      at(plain, x, y),
      'outside the occluder footprint the frame must not change at ' + x + ',' + y
    )
  }
})
