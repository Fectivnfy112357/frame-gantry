import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
// 有界渲染池：与 /D///的契约矩阵共用同一把渲染锁。
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
interface Payload {
  frames: number
}
function renderAssembly(file: string, outDir: string): Payload {
  rmSync(outDir, { recursive: true, force: true })
  const res = pooledSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'render',
      '--assembly',
      file,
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
  assert.equal(res.status, 12)
  return JSON.parse(line) as Payload
}

function renderCounts(logPath: string): Record<string, { draws: number; renders: number }> {
  const out: Record<string, { draws: number; renders: number }> = {}
  if (!existsSync(logPath)) return out
  for (const line of readFileSync(logPath, 'utf8').split('\n')) {
    const at = line.indexOf('__renderSdk:render-count ')
    if (at < 0) continue
    const json = line.slice(at + '__renderSdk:render-count '.length).trim()
    try {
      const rec = JSON.parse(json) as { instance: string; draws: number; renders: number }
      out[rec.instance] = { draws: rec.draws, renders: rec.renders }
    } catch {
      /* 断行不算证据 */
    }
  }
  return out
}
test('CT-RASTER-02 同一工程两次渲染逐帧 sha256 全等（同帧两次渲染一致）', () => {
  const base = JSON.parse(readFileSync(join(root, 'tests/fixtures/assemblies/raster-atoms.json'), 'utf8'))
  base.composition.id = 'raster-atoms-repro'
  base.composition.durationFrames = 8
  for (const t of base.components) t.durationFrames = 8
  const dir = join(root, 'out/gates/raster-repeatability/projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'repro.json')
  writeFileSync(file, JSON.stringify(base, null, 2))
  const a = renderAssembly(file, join(root, 'out/gates/raster-repeatability/repro-a'))
  const b = renderAssembly(file, join(root, 'out/gates/raster-repeatability/repro-b'))
  assert.equal(a.frames, 8)
  assert.equal(b.frames, 8)
  for (let f = 1; f <= 8; f++) {
    const name = 'frame_' + String(f).padStart(6, '0') + '.png'
    const ha = createHash('sha256')
      .update(readFileSync(join(root, 'out/gates/raster-repeatability/repro-a/frames', name)))
      .digest('hex')
    const hb = createHash('sha256')
      .update(readFileSync(join(root, 'out/gates/raster-repeatability/repro-b/frames', name)))
      .digest('hex')
    assert.equal(ha, hb, name + ' must be byte-identical across two runs')
  }
})

function compareAssembly(kind: 'dom' | 'pixi' | 'both'): { file: string; outDir: string } {
  const components: unknown[] = []
  if (kind === 'dom' || kind === 'both')
    components.push({
      path: 'dom',
      stage: 'dom',
      component: { id: 'hud.status', version: '1.0.0' },
      startFrame: 0,
      durationFrames: 6,
      slots: { label: 'status' }
    })
  if (kind === 'pixi' || kind === 'both')
    components.push({
      path: 'pixi',
      stage: 'pixi',
      component: { id: 'atom.dither', version: '1.0.0' },
      startFrame: 0,
      durationFrames: 6,
      // 面板由实例给（C4）：这条用例要的是「pixi 层只占一块区域、其余交给铺底」，
      // 所以必须显式给面板；不给则是整帧面板，铺底在面板之外也就无从观察。
      rect: { x: 448, y: 0, w: 192, h: 180 }
    })
  const assembly = {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: 'raster-compare-' + kind,
      fps: 24,
      width: 640,
      height: 360,
      durationFrames: 6,
      seed: 7
    },
    theme: { base: 'dark-grid' },
    components
  }
  const dir = join(root, 'out/gates/raster-repeatability/projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'compare-' + kind + '.json')
  writeFileSync(file, JSON.stringify(assembly, null, 2))
  return { file, outDir: join(root, 'out/gates/raster-repeatability/compare-' + kind) }
}

function readPng(dir: string, frame = 3): PNG {
  return PNG.sync.read(readFileSync(join(dir, 'frames', 'frame_' + String(frame).padStart(6, '0') + '.png')))
}

function rectBytes(png: PNG, rect: { x: number; y: number; width: number; height: number }): Buffer {
  const out = Buffer.alloc(rect.width * rect.height * 4)
  for (let row = 0; row < rect.height; row++) {
    const src = ((rect.y + row) * png.width + rect.x) << 2
    png.data.copy(out, row * rect.width * 4, src, src + rect.width * 4)
  }
  return out
}

function meanLuma(png: PNG, rect: { x: number; y: number; width: number; height: number }): number {
  let sum = 0
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const i = (png.width * y + x) << 2
      sum += 0.2126 * png.data[i]! + 0.7152 * png.data[i + 1]! + 0.0722 * png.data[i + 2]!
    }
  }
  return sum / (rect.width * rect.height)
}

test('CT-RASTER-03 三张对比帧 + 文字边界：DOM 文字不被 pixi 滤镜覆盖', () => {
  const dom = compareAssembly('dom')
  const pixi = compareAssembly('pixi')
  const both = compareAssembly('both')
  renderAssembly(dom.file, dom.outDir)
  renderAssembly(pixi.file, pixi.outDir)
  renderAssembly(both.file, both.outDir)

  // 证据帧（只给路径，不进交付物）
  const evidenceDir = join(root, 'out/gates/raster-repeatability/compare')
  mkdirSync(evidenceDir, { recursive: true })
  for (const [name, dir] of [
    ['dom.png', dom.outDir],
    ['pixi.png', pixi.outDir],
    ['both.png', both.outDir]
  ] as const) {
    writeFileSync(join(evidenceDir, name), readFileSync(join(dir, 'frames', 'frame_000003.png')))
  }

  const domPng = readPng(dom.outDir)
  const pixiPng = readPng(pixi.outDir)
  const bothPng = readPng(both.outDir)

  // 文字区：hud.status 的 30px 顶栏右侧（label 用默认 'status'）
  const textRect = { x: 500, y: 2, width: 136, height: 26 }
  // 栅格区：dither 的面板（448..640 × 0..180）内部，避开文字区
  const rasterRect = { x: 470, y: 40, width: 150, height: 120 }

  const domText = rectBytes(domPng, textRect)
  const bothText = rectBytes(bothPng, textRect)
  const pixiText = rectBytes(pixiPng, textRect)
  // 覆盖：hud.status 自己的 30px 不透明状态条留在 DOM 层（z-index 3），
  // 它确实盖住下面的 pixi 中层——所以文字区与「无 pixi 层」时逐字节相同。
  assert.ok(domText.equals(bothText), '覆盖仍生效：组件自有元素盖住 pixi，文字区与无 pixi 时逐字节相同')
  assert.ok(!domText.equals(pixiText), '对照：只有 pixi 层时该区域不是 DOM 文字（否则断言没有区分力）')

  // 铺底：ctx.fill 落在 z-index 0 的铺底容器，不遮挡 pixi 中层。
  // 这一条是「铺底」与「覆盖」的分界——修复前 hud.status 的 fill 写整帧实例 div（z-index 3），
  // both 与 dom 整帧逐字节相同（830682f6…），pixi 层在这张对比帧里根本没有出现过。
  assert.ok(meanLuma(pixiPng, rasterRect) > 8, 'pixi 层必须真的画出非黑内容')
  assert.ok(
    rectBytes(pixiPng, rasterRect).equals(rectBytes(domPng, rasterRect)) === false,
    'pixi 与 dom 的栅格区必须不同'
  )
  assert.ok(
    rectBytes(bothPng, rasterRect).equals(rectBytes(pixiPng, rasterRect)),
    '铺底不遮挡：both 的栅格区与「只有 pixi」时逐字节相同（DOM 的 ctx.fill 在最底层）'
  )
  // 铺底本身必须仍然生效：pixi 面板之外（y>180）没有上层内容，both 与 dom 同为铺底色，
  // 而 pixi-only 工程该处是舞台黑底——两条一起才能区分「铺底生效」与「铺底被写没了」。
  const backdropRect = { x: 40, y: 220, width: 120, height: 80 }
  assert.ok(
    rectBytes(bothPng, backdropRect).equals(rectBytes(domPng, backdropRect)),
    '铺底仍生效：无上层内容处 both 与 dom 同为铺底色'
  )
  assert.ok(
    rectBytes(domPng, backdropRect).equals(rectBytes(pixiPng, backdropRect)) === false,
    '对照：pixi-only 工程该处是舞台黑底（否则铺底断言没有区分力）'
  )

  // both 工程里 pixi 实例确实渲染过（不是「因为没加载所以看不到」）
  const counts = renderCounts(join(both.outDir, 'hyperframes.log'))
  assert.ok(counts['pixi'] && counts['pixi']!.renders > 0, 'pixi instance must render in the both project')
})
