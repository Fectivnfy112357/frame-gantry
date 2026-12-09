import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// 有界渲染池：与 Phase C/D/P2/P4/P5 的契约矩阵共用同一把渲染锁（本文件用异步版，见下方并发说明）。
import { pooledSpawn } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const THEMES = ['dark-grid', 'light-editorial']

/**
 * P5 组件库批次二至五：界面物料 / 栅格与印刷 / 三维对象与镜头 / 动效与游戏画面。
 *
 * 选件与批次划分见 design-3d-and-game.md §9.1；这里只做「每个组件跨 ≥2 主题 × ≥2 题材」的
 * 入库契约矩阵。s1 = 首套槽位与种子；s2 = 换种子 11 + 换槽位（同一组件两种题材）。
 *
 * 与批次一（phaseP5-contract.test.ts）的分工：那一份覆盖版式与叙事的 8 枚，本份覆盖另 21 枚。
 * 两批各自把自己写进 components/registry/contract-tests.json，并按 componentId 排序合并。
 */
const SUBJECTS = [
  // 批次二：界面物料（8）
  {
    key: 'window',
    component: 'layout.window',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { title: 'build log', status: 'running' },
    slots2: { title: 'deploy', status: 'queued' }
  },
  {
    key: 'device-shell',
    component: 'layout.device-shell',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { label: 'device' },
    slots2: { label: 'tablet' }
  },
  {
    key: 'chat-panel',
    component: 'layout.chat-panel',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { sender: 'guest', message: 'hello there' },
    slots2: { sender: 'host', message: 'ack now' }
  },
  {
    key: 'form-card',
    component: 'layout.form-card',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { title: 'sign up', fields: 3 },
    slots2: { title: 'checkout', fields: 2 }
  },
  {
    key: 'file-card',
    component: 'layout.file-card',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { name: 'render-sdk.tar.gz', size: '12 MB' },
    slots2: { name: 'notes.md', size: '2 kB' }
  },
  {
    key: 'cursor-type',
    component: 'effect.cursor-type',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { text: 'typing on frame index' },
    slots2: { text: 'second take' }
  },
  {
    key: 'relation-graph',
    component: 'dataviz.relation-graph',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { label: 'graph' },
    slots2: { label: 'flow' }
  },
  {
    key: 'tilted-card',
    component: 'layout.tilted-card',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { title: 'tilted', subtitle: 'perspective card' },
    slots2: { title: 'second', subtitle: 'another angle' }
  },
  // 批次三：栅格与印刷（既有 5 枚原子由 phaseP4-contract 覆盖，此处只补「颗粒与扫描」）
  { key: 'grain-scan', component: 'atom.grain-scan', width: 640, height: 360, frames: 8, slots1: {}, slots2: {} },
  // 批次四：三维对象与镜头（环绕展示复用 shot.orbit，不另造第二个）
  {
    key: 'prop',
    component: 'shot.prop',
    width: 640,
    height: 360,
    frames: 8,
    slots1: { label: 'prop' },
    slots2: { label: 'alt prop' }
  },
  { key: 'vehicle', component: 'shot.vehicle', width: 640, height: 360, frames: 8, slots1: {}, slots2: {} },
  { key: 'character', component: 'shot.character', width: 640, height: 360, frames: 8, slots1: {}, slots2: {} },
  { key: 'product-stage', component: 'shot.product-stage', width: 640, height: 360, frames: 8, slots1: {}, slots2: {} },
  {
    key: 'terrain-flyover',
    component: 'shot.terrain-flyover',
    width: 640,
    height: 360,
    frames: 8,
    slots1: {},
    slots2: {}
  },
  { key: 'water-surface', component: 'shot.water-surface', width: 640, height: 360, frames: 8, slots1: {}, slots2: {} },
  {
    key: 'sky-environment',
    component: 'shot.sky-environment',
    width: 640,
    height: 360,
    frames: 8,
    slots1: {},
    slots2: {}
  },
  // 批次五：动效与游戏画面（状态条复用 hud.status，不另造第二个）
  {
    key: 'character-action',
    component: 'shot.character-action',
    width: 640,
    height: 360,
    frames: 8,
    slots1: { label: 'run' },
    slots2: { label: 'dash' }
  },
  {
    key: 'brush-stroke',
    component: 'effect.brush-stroke',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { text: 'stroke' },
    slots2: { text: 'second stroke' }
  },
  {
    key: 'hit-impact',
    component: 'effect.hit-impact',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { intensity: 3 },
    slots2: { intensity: 5 }
  },
  {
    key: 'race-readout',
    component: 'hud.race-readout',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { unit: 'km/h' },
    slots2: { unit: 'mph' }
  },
  {
    key: 'minimap',
    component: 'hud.minimap',
    width: 320,
    height: 240,
    frames: 6,
    slots1: { label: 'track' },
    slots2: { label: 'circuit' }
  }
]
const VARIANTS = ['s1', 's2']

interface Run {
  component: string
  theme: string
  subject: string
  passed: boolean
  verdicts: string[]
}
const runs: Run[] = []

function projectFor(s: (typeof SUBJECTS)[number], theme: string, subject: string): { file: string; frames: number } {
  const base = {
    id: 'p5b-' + s.key + '-' + theme + '-' + subject,
    fps: 24,
    width: s.width,
    height: s.height,
    durationFrames: s.frames,
    seed: subject === 's2' ? 11 : 7,
    theme: { base: theme },
    timeline: [
      {
        id: 'main',
        component: { id: s.component, version: '1.0.0' },
        startFrame: 0,
        durationFrames: s.frames,
        slots: subject === 's2' ? s.slots2 : s.slots1
      }
    ]
  }
  const dir = join(root, 'out/gates/phaseP5b/projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, theme + '-' + s.key + '-' + subject + '.json')
  writeFileSync(file, JSON.stringify(base, null, 2))
  return { file, frames: base.durationFrames }
}

/**
 * 渲染并发（R6）：整组是 84 次真渲染（21 组件 × 2 主题 × 2 题材）。
 * node:test 的顶层用例恒串行，`concurrency` 只作用于子用例，所以把整组包进一个父用例：
 * 父用例开并发、子用例全部注册后统一等待；渲染并发仍由 render-lock 的有界池压到 4 路。
 * 用例名、断言与 --out 目录逐字不变，改的只是「谁在等谁」。
 */
test('CT-MANIFEST-07 批次二至五契约矩阵（21 组件 × 2 主题 × 2 题材，真渲染）', { concurrency: true }, async (t) => {
  const pending: Array<Promise<unknown>> = []
  for (const theme of THEMES) {
    for (const s of SUBJECTS) {
      for (const subject of VARIANTS) {
        pending.push(
          t.test(
            'CT-MANIFEST-07 ' + s.component + ' ' + subject + ' 在 ' + theme + ' 下不阻断（G3/G5/G9/G18/G20/G29）',
            async () => {
              const dir = join(root, 'out/gates/phaseP5b', theme + '-' + s.key + '-' + subject)
              rmSync(dir, { recursive: true, force: true })
              const { file, frames } = projectFor(s, theme, subject)
              const res = await pooledSpawn(
                process.execPath,
                [
                  '--experimental-strip-types',
                  'packages/sdk/cli/src/index.ts',
                  'full',
                  '--project',
                  file,
                  '--out',
                  dir,
                  '--json'
                ],
                { cwd: root, encoding: 'utf8', timeout: 300000, env: { ...process.env, NODE_ENV: 'test' } }
              )
              const line = (res.stdout || '')
                .trim()
                .split('\n')
                .find((l) => l.startsWith('{'))
              assert.ok(line, (res.stdout || '') + (res.stderr || ''))
              const payload = JSON.parse(line) as {
                frames: number
                verdicts: Array<{ gateId: string; ruleId: string; status: string; current?: string }>
              }
              assert.equal(payload.frames, frames, 'frames must match durationFrames')
              const byGate = (g: string) => payload.verdicts.filter((v) => v.gateId === g)
              const mustNotBlock = ['G3', 'G5', 'G9', 'G18']
              for (const g of mustNotBlock) {
                const list = byGate(g)
                assert.equal(
                  list.some((v) => v.status === 'block'),
                  false,
                  g + ' must not block: ' + JSON.stringify(list)
                )
              }
              const g20 = byGate('G20')
              assert.ok(g20.length > 0, 'G20 must run')
              assert.equal(
                g20.some((v) => v.status === 'block'),
                false,
                'G20 must not block: ' + JSON.stringify(g20)
              )
              assert.ok(
                g20.some((v) => v.status === 'pass'),
                'G20 must judge at least one region under ' + theme + ': ' + JSON.stringify(g20)
              )
              // 主题纪律：只排除 block 会被「无裁决」空过，因此要求 G29 真的产出裁决且不是 block/needs-evidence
              const g29 = byGate('G29')
              assert.ok(g29.length > 0, 'G29 must produce a verdict under ' + theme)
              assert.equal(
                g29.some((v) => v.status === 'block' || v.status === 'needs-evidence'),
                false,
                'G29 must be pass under ' + theme + ': ' + JSON.stringify(g29)
              )
              runs.push({
                component: s.component,
                theme,
                subject,
                passed: true,
                verdicts: [...byGate('G3'), ...byGate('G18'), ...byGate('G20'), ...byGate('G29')].map(
                  (v) => v.ruleId + '=' + v.status
                )
              })
            }
          )
        )
      }
    }
  }
  await Promise.all(pending)
})

test('CT-MANIFEST-08 把批次二至五的 21 个组件并入 components/registry/contract-tests.json（按 componentId 有序，保留既有条目）', () => {
  assert.equal(runs.length, SUBJECTS.length * THEMES.length * VARIANTS.length, '每个组件 2 主题 x 2 题材')
  const path = join(root, 'components/registry/contract-tests.json')
  const existing = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as Array<{ componentId: string; version: string; runs: unknown[] }>)
    : []
  const byComponent = new Map<string, Run[]>()
  for (const r of runs) {
    const list = byComponent.get(r.component) ?? []
    list.push(r)
    byComponent.set(r.component, list)
  }
  const mine = [...byComponent.entries()].map(([componentId, list]) => ({
    componentId,
    version: '1.0.0',
    // 并发跑完后完成顺序不定：按 (theme, subject) 排序，让报告与串行时的逐字节内容一致
    runs: [...list]
      .sort((a, b) => a.theme.localeCompare(b.theme) || a.subject.localeCompare(b.subject))
      .map((r) => ({ theme: r.theme, subject: r.subject, passed: r.passed, verdicts: r.verdicts }))
  }))
  const mineIds = new Set(mine.map((m) => m.componentId))
  const merged = [...existing.filter((e) => !mineIds.has(e.componentId)), ...mine].sort((a, b) =>
    a.componentId.localeCompare(b.componentId)
  )
  for (const m of mine) {
    assert.equal(new Set(m.runs.map((x) => x.theme)).size, 2, m.componentId + ' 应覆盖两套主题')
    assert.equal(new Set(m.runs.map((x) => x.subject)).size, 2, m.componentId + ' 应覆盖两种题材')
  }
  writeFileSync(path, JSON.stringify(merged, null, 2) + '\n')
  assert.equal(merged.length, new Set(merged.map((e) => e.componentId)).size, '每个组件只保留一条条目')
  // 批次二至五的每个组件都必须在报告里出现，且条目顺序与 componentId 排序一致
  for (const s of SUBJECTS) assert.ok(mineIds.has(s.component), s.component + ' 缺失报告条目')
  const ids = merged.map((e) => e.componentId)
  assert.deepEqual(
    ids,
    [...ids].sort((a, b) => a.localeCompare(b))
  )
})
