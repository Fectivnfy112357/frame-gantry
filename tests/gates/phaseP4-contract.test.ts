import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
// 有界渲染池：与 Phase C/D/P2/P3/P6 的契约矩阵共用同一把渲染锁。
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const THEMES = ['dark-grid', 'light-editorial']
const ATOMS = ['halftone', 'pixelate', 'dither', 'rgbSplit', 'crt']

/**
 * P4 栅格层（设计 §8）的验收证据：
 *  ① 5 个原子 × 2 主题 × 2 题材在真实渲染下不阻断（G3/G5/G8/G9/G14/G18/G19/G20/G29）；
 *  ② 同帧两次渲染逐字节一致（确定性：关自动推进 + 参数只来自帧号）；
 *  ③ 三张对比帧 + 文字边界断言（DOM 文字不在 pixi 舞台上，滤镜不作用于它）。
 * 6–12 秒的完整样片不在这一组每次都跑的契约矩阵里。
 */

interface RunVerdict {
  gateId: string
  ruleId: string
  status: string
  current?: string
}
interface Payload {
  frames: number
  verdicts: RunVerdict[]
  outDir: string
}
interface RunRecord {
  atom: string
  theme: string
  subject: string
  passed: boolean
  verdicts: string[]
}
const runs: RunRecord[] = []

function runProject(file: string, outDir: string): Payload {
  rmSync(outDir, { recursive: true, force: true })
  const res = pooledSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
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
  return JSON.parse(line) as Payload
}

function projectFor(theme: string, subject: string): { file: string; frames: number } {
  const base = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects/raster-atoms.json'), 'utf8'))
  base.theme = { base: theme }
  base.id = 'raster-atoms-' + theme + '-' + subject
  // s1：定长链路；s2：换种子 + 更短时长，证明「时长与种子变化下判据不误伤」
  const frames = subject === 's1' ? 12 : 6
  base.durationFrames = frames
  if (subject === 's2') base.seed = 11
  for (const t of base.timeline) t.durationFrames = frames
  const dir = join(root, 'out/gates/phaseP4/projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, theme + '-' + subject + '.json')
  writeFileSync(file, JSON.stringify(base, null, 2))
  return { file, frames }
}

const byGate = (p: Payload, g: string) => p.verdicts.filter((v) => v.gateId === g)
function assertClean(p: Payload, gates: string[]) {
  for (const g of gates) {
    const vs = byGate(p, g)
    assert.ok(vs.length > 0, g + ' must run')
    const bad = vs.filter((v) => v.status === 'block' || v.status === 'needs-evidence' || v.status === 'warn')
    assert.equal(bad.length, 0, g + ' must not block/warn: ' + JSON.stringify(bad))
  }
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

for (const theme of THEMES) {
  for (const subject of ['s1', 's2']) {
    test(
      'CT-RASTER-01 5 个栅格原子在 ' + theme + '/' + subject + ' 下不阻断（G3/G5/G8/G9/G14/G18/G19/G20/G29）',
      () => {
        const { file, frames } = projectFor(theme, subject)
        const outDir = join(root, 'out/gates/phaseP4', theme + '-' + subject)
        const p = runProject(file, outDir)
        assert.equal(p.frames, frames, 'frames must match durationFrames')
        assertClean(p, ['G3', 'G5', 'G8', 'G9', 'G18', 'G19', 'G20', 'G29'])
        // 4 个静态门与像素门的 pass 证据
        assert.ok(
          byGate(p, 'G14').some((v) => v.ruleId === 'G14/FRM-OK'),
          'G14 must count frames: ' + JSON.stringify(byGate(p, 'G14'))
        )
        // DET-007 只对 three 通道生效；pixi 的每帧渲染证据来自宿主日志（观测，不改判据）
        const counts = renderCounts(join(outDir, 'hyperframes.log'))
        for (const atom of ATOMS) {
          const rec = counts[atom]
          assert.ok(rec, 'render-count missing for ' + atom)
          assert.equal(rec!.renders, rec!.draws, atom + ' must render once per drawn frame')
          assert.ok(rec!.renders > 0, atom + ' must actually render')
        }
        for (const atom of ATOMS) {
          runs.push({
            atom: 'atom.' + atom,
            theme,
            subject,
            passed: true,
            verdicts: [
              ...byGate(p, 'G3'),
              ...byGate(p, 'G5'),
              ...byGate(p, 'G18'),
              ...byGate(p, 'G19'),
              ...byGate(p, 'G20'),
              ...byGate(p, 'G29')
            ].map((v) => v.ruleId + '=' + v.status)
          })
        }
      }
    )
  }
}

test('CT-RASTER-02 同一工程两次渲染逐帧 sha256 全等（同帧两次渲染一致）', () => {
  const base = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects/raster-atoms.json'), 'utf8'))
  base.id = 'raster-atoms-repro'
  base.durationFrames = 8
  for (const t of base.timeline) t.durationFrames = 8
  const dir = join(root, 'out/gates/phaseP4/projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'repro.json')
  writeFileSync(file, JSON.stringify(base, null, 2))
  const a = runProject(file, join(root, 'out/gates/phaseP4/repro-a'))
  const b = runProject(file, join(root, 'out/gates/phaseP4/repro-b'))
  assert.equal(a.frames, 8)
  assert.equal(b.frames, 8)
  for (let f = 1; f <= 8; f++) {
    const name = 'frame_' + String(f).padStart(6, '0') + '.png'
    const ha = createHash('sha256')
      .update(readFileSync(join(root, 'out/gates/phaseP4/repro-a/frames', name)))
      .digest('hex')
    const hb = createHash('sha256')
      .update(readFileSync(join(root, 'out/gates/phaseP4/repro-b/frames', name)))
      .digest('hex')
    assert.equal(ha, hb, name + ' must be byte-identical across two runs')
  }
})

function compareProject(kind: 'dom' | 'pixi' | 'both'): { file: string; outDir: string } {
  const timeline: unknown[] = []
  if (kind === 'dom' || kind === 'both')
    timeline.push({
      id: 'dom',
      component: { id: 'hud.status', version: '1.0.0' },
      startFrame: 0,
      durationFrames: 6,
      slots: { label: 'status' }
    })
  if (kind === 'pixi' || kind === 'both')
    timeline.push({
      id: 'pixi',
      component: { id: 'atom.dither', version: '1.0.0' },
      startFrame: 0,
      durationFrames: 6,
      // 面板由实例给（§4.3 C4）：这条用例要的是「pixi 层只占一块区域、其余交给铺底」，
      // 所以必须显式给面板；不给则是整帧面板，铺底在面板之外也就无从观察。
      slots: { panel: { x: 448, y: 0, w: 192, h: 180 } }
    })
  const project = {
    id: 'raster-compare-' + kind,
    fps: 24,
    width: 640,
    height: 360,
    durationFrames: 6,
    seed: 7,
    theme: { base: 'dark-grid' },
    timeline
  }
  const dir = join(root, 'out/gates/phaseP4/projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'compare-' + kind + '.json')
  writeFileSync(file, JSON.stringify(project, null, 2))
  return { file, outDir: join(root, 'out/gates/phaseP4/compare-' + kind) }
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

test('CT-RASTER-03 三张对比帧 + 文字边界：DOM 文字不被 pixi 滤镜覆盖（设计 §8.4）', () => {
  const dom = compareProject('dom')
  const pixi = compareProject('pixi')
  const both = compareProject('both')
  runProject(dom.file, dom.outDir)
  runProject(pixi.file, pixi.outDir)
  runProject(both.file, both.outDir)

  // 证据帧（只给路径，不进交付物）
  const evidenceDir = join(root, 'out/gates/phaseP4/compare')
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
  // 覆盖（设计 §8.3）：hud.status 自己的 30px 不透明状态条留在 DOM 层（z-index 3），
  // 它确实盖住下面的 pixi 中层——所以文字区与「无 pixi 层」时逐字节相同。
  assert.ok(domText.equals(bothText), '覆盖仍生效：组件自有元素盖住 pixi，文字区与无 pixi 时逐字节相同')
  assert.ok(!domText.equals(pixiText), '对照：只有 pixi 层时该区域不是 DOM 文字（否则断言没有区分力）')

  // 铺底（设计 §8.3）：ctx.fill 落在 z-index 0 的铺底容器，不遮挡 pixi 中层。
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

test('CT-RASTER-04 把 5 个栅格原子并入 components/registry/contract-tests.json（保留既有条目）', () => {
  assert.equal(runs.length, ATOMS.length * THEMES.length * 2, 'expect 5 atoms x 2 themes x 2 subjects')
  const path = join(root, 'components/registry/contract-tests.json')
  const existing = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Array<{ componentId: string }>) : []
  const byComponent = new Map<string, RunRecord[]>()
  for (const r of runs) {
    const list = byComponent.get(r.atom) ?? []
    list.push(r)
    byComponent.set(r.atom, list)
  }
  const mine = [...byComponent].map(([componentId, list]) => ({
    componentId,
    version: '1.0.0',
    runs: list.map((r) => ({ theme: r.theme, subject: r.subject, passed: r.passed, verdicts: r.verdicts }))
  }))
  const merged = [...existing.filter((e) => !byComponent.has(e.componentId)), ...mine].sort((a, b) =>
    a.componentId.localeCompare(b.componentId)
  )
  writeFileSync(path, JSON.stringify(merged, null, 2) + '\n')
  for (const r of mine) {
    assert.equal(new Set(r.runs.map((x) => x.theme)).size, 2, r.componentId + ' 应覆盖两套主题')
    assert.equal(new Set(r.runs.map((x) => x.subject)).size, 2, r.componentId + ' 应覆盖两种题材')
  }
})
