import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkInputs } from '../../packages/engine/registry/src/validate-manifest.ts'
import type { ComponentManifest } from '../../packages/engine/schema/src/manifest.ts'
// 有界渲染池：与 Phase C/D/P2 的契约矩阵共用同一把渲染锁。
import { pooledSpawn, pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const THEMES = ['dark-grid', 'light-editorial']

/**
 * P5 组件库批次一（版式与叙事）：标题卡、逐字解码、竖排句、字幕条、终端日志、读数面板、折线、章节卡。
 * 柱状序列（dataviz.bar-series）已在 Phase C 覆盖，本批不重复造第二个柱状组件。
 * s1 = 夹具原样（6 帧）；s2 = 换种子 11 + 换槽位（同一组件两种题材）。
 */
const SUBJECTS = [
  {
    key: 'title-card',
    project: 'p5-title-card',
    component: 'layout.title-card',
    slots2: { title: 'Second Card', kicker: 'alt' }
  },
  {
    key: 'kinetic-type',
    project: 'p5-kinetic-type',
    component: 'layout.kinetic-type',
    slots2: { text: 'REVEAL MODE', mode: 'reveal', speed: 4 }
  },
  {
    key: 'vertical-copy',
    project: 'p5-vertical-copy',
    component: 'layout.vertical-copy',
    slots2: { text: '竖排句', side: 'left' }
  },
  {
    key: 'chapter-card',
    project: 'p5-chapter-card',
    component: 'layout.chapter-card',
    slots2: { index: 7, title: 'release' }
  },
  {
    key: 'subtitle-bar',
    project: 'p5-subtitle-bar',
    component: 'hud.subtitle-bar',
    slots2: { text: 'another line', speaker: 'host' }
  },
  {
    key: 'terminal-log',
    project: 'p5-terminal-log',
    component: 'hud.terminal-log',
    slots2: { title: 'trace', lines: ['a', 'b', 'c'] }
  },
  {
    key: 'readout-panel',
    project: 'p5-readout-panel',
    component: 'hud.readout-panel',
    slots2: { label: 'ms', value: 42 }
  },
  {
    key: 'line-series',
    project: 'p5-line-series',
    component: 'dataviz.line-series',
    slots2: { series: [0.9, 0.1, 0.5] }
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
  const base = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects', s.project + '.json'), 'utf8')) as {
    id: string
    seed: number
    durationFrames: number
    theme: { base: string }
    timeline: Array<{ durationFrames: number; slots: Record<string, unknown> }>
  }
  base.theme = { base: theme }
  if (subject === 's2') {
    base.id = base.id + '-s2'
    base.seed = 11
    base.durationFrames = 6
    base.timeline[0]!.durationFrames = 6
    base.timeline[0]!.slots = s.slots2
  }
  const dir = join(root, 'out/gates/phaseP5/projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, theme + '-' + s.key + '-' + subject + '.json')
  writeFileSync(file, JSON.stringify(base, null, 2))
  return { file, frames: base.durationFrames }
}

/**
 * 渲染并发（R6）：整组是 32 次真渲染（8 组件 × 2 主题 × 2 题材）。
 * node:test 的顶层用例恒串行、`concurrency` 只作用于子用例，所以把整组包进一个父用例：
 * 父用例开并发、子用例全部注册后统一等待，并发上限仍由 render-lock 的有界池压到 4 路。
 * 用例名、断言与 --out 目录逐字不变。
 */
test('CT-MANIFEST-06 批次一契约矩阵（8 组件 × 2 主题 × 2 题材，真渲染）', { concurrency: true }, async (t) => {
  const pending: Array<Promise<unknown>> = []
  for (const theme of THEMES) {
    for (const s of SUBJECTS) {
      for (const subject of VARIANTS) {
        pending.push(
          t.test(
            'CT-MANIFEST-06 ' + s.component + ' ' + subject + ' 在 ' + theme + ' 下不阻断（G3/G20/G29）',
            async () => {
              const dir = join(root, 'out/gates/phaseP5', theme + '-' + s.key + '-' + subject)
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
              const g3 = byGate('G3')
              assert.ok(g3.length > 0, 'G3 must run')
              assert.equal(
                g3.some((v) => v.status === 'block'),
                false,
                'G3 must not block: ' + JSON.stringify(g3)
              )
              const g5 = byGate('G5')
              assert.equal(
                g5.some((v) => v.status === 'block'),
                false,
                'G5 must not block: ' + JSON.stringify(g5)
              )
              const g9 = byGate('G9')
              assert.equal(
                g9.some((v) => v.status === 'block'),
                false,
                'G9 must not block: ' + JSON.stringify(g9)
              )
              const g18 = byGate('G18')
              assert.equal(
                g18.some((v) => v.status === 'block'),
                false,
                'G18 must not block: ' + JSON.stringify(g18)
              )
              const g20 = byGate('G20')
              assert.ok(g20.length > 0, 'G20 must run')
              assert.equal(
                g20.some((v) => v.status === 'block'),
                false,
                'G20 must not block: ' + JSON.stringify(g20)
              )
              assert.ok(
                g20.some((v) => v.status === 'pass'),
                'G20 solid must pass under ' + theme + ': ' + JSON.stringify(g20)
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
                verdicts: [...g3, ...g18, ...g20, ...g29].map((v) => v.ruleId + '=' + v.status)
              })
            }
          )
        )
      }
    }
  }
  await Promise.all(pending)
})

test('CT-MANIFEST-06b 把批次一的 8 个组件并入 components/registry/contract-tests.json（保留既有条目）', () => {
  assert.equal(runs.length, 32, 'expect 8 components x 2 themes x 2 subjects')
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
})

test('CT-SLOT-MAXLEN-01 批次一各组件的 text 槽位超过 maxLength 必被判错（码点计）', () => {
  const ids = SUBJECTS.map((s) => s.component)
  assert.equal(ids.length, 8)
  const dirs = {
    'layout.title-card': 'layouts/title-card',
    'layout.kinetic-type': 'layouts/kinetic-type',
    'layout.vertical-copy': 'layouts/vertical-copy',
    'layout.chapter-card': 'layouts/chapter-card',
    'hud.subtitle-bar': 'hud/subtitle-bar',
    'hud.terminal-log': 'hud/terminal-log',
    'hud.readout-panel': 'hud/readout-panel',
    'dataviz.line-series': 'dataviz/line-series'
  } as Record<string, string>
  let checked = 0
  for (const id of ids) {
    const m = JSON.parse(
      readFileSync(join(root, 'components', dirs[id]!, 'manifest.json'), 'utf8')
    ) as ComponentManifest
    for (const spec of m.inputs.filter((i) => i.type === 'text')) {
      assert.equal(typeof spec.maxLength, 'number', id + '.' + spec.name + ' 必须声明 maxLength')
      const ok = checkInputs([spec], { [spec.name]: 'x'.repeat(spec.maxLength as number) }, 'main')
      assert.deepEqual(ok, [], id + '.' + spec.name + ' 恰好 maxLength 时不得判错')
      const over = checkInputs([spec], { [spec.name]: 'x'.repeat((spec.maxLength as number) + 1) }, 'main')
      assert.equal(over.length, 1, id + '.' + spec.name + ' 超一格必须判错')
      assert.equal(over[0]!.ruleId, 'G2/SLOT-MAXLEN')
      checked++
    }
  }
  // 8 个组件里 text 输入共 9 项（字幕条与标题卡各两项），至少覆盖每组件一项。
  assert.ok(checked >= 8, '批次一的 text 输入都要覆盖（实测 ' + checked + ' 项）')
})

test('CT-SLOT-MAXLEN-02 超长标题被 G2 阻断：可构造候选照常出片且记 unverified', () => {
  const dir = join(root, 'out/gates/phaseP5/maxlen')
  rmSync(dir, { recursive: true, force: true })
  const project = {
    id: 'p5-maxlen',
    fps: 24,
    width: 320,
    height: 240,
    durationFrames: 4,
    seed: 7,
    theme: { base: 'dark-grid' },
    timeline: [
      {
        id: 'main',
        component: { id: 'layout.title-card', version: '1.0.0' },
        startFrame: 0,
        durationFrames: 4,
        slots: { title: 'this title is definitely longer than twenty-eight code points' }
      }
    ]
  }
  const dirProject = join(root, 'out/gates/phaseP5/maxlen-project')
  mkdirSync(dirProject, { recursive: true })
  const file = join(dirProject, 'project.json')
  writeFileSync(file, JSON.stringify(project, null, 2))
  const res = pooledSpawnSync(
    process.execPath,
    ['--experimental-strip-types', 'packages/sdk/cli/src/index.ts', 'full', '--project', file, '--out', dir, '--json'],
    { cwd: root, encoding: 'utf8', timeout: 300000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  const payload = JSON.parse(line) as {
    exitCode: number
    frames?: number
    status?: string | null
    verdicts: Array<{ gateId: string; ruleId: string; status: string; current?: string }>
  }
  assert.equal(payload.exitCode, 10, '超长槽位必须是阻断裁决（exit 10）')
  const maxlen = payload.verdicts.filter((v) => v.ruleId === 'G2/SLOT-MAXLEN')
  assert.equal(maxlen.length, 1, 'G2/SLOT-MAXLEN must fire: ' + JSON.stringify(payload.verdicts))
  assert.equal(maxlen[0]!.status, 'block')
  // B3（P2）把 block 分成两类：G2 属「可构造候选」——画面仍构造得出来，因此照常出片，
  // 但 status 必须记 unverified（可以拿去评，不能拿去发）。「溢出不得截断后继续」由
  // block 裁决 + unverified 承载，不再由「不出帧」承载；硬错误不出帧由下一条用例对照。
  assert.equal(payload.frames, 4, '可构造候选照常出片：durationFrames=4')
  assert.equal(payload.status, 'unverified', '阻断未 force → 不得标 qualified')
  const framesDir = join(dir, 'frames')
  const written = existsSync(framesDir) ? readdirSync(framesDir).filter((f) => f.endsWith('.png')).length : 0
  assert.equal(written, 4, '可构造候选出片：frames/ 里应有 4 张 PNG（实测 ' + written + '）')
})

/**
 * B3 的另一半：硬错误（输入构造不出来）一律不出帧。
 * 与 CT-SLOT-MAXLEN-02 成对——只判「出片」会把硬错误退化成假产物，
 * 只判「不出帧」会把可构造候选写成什么都拦。
 */
test('CT-BLOCK-HARD-01 缺组件（硬错误）不出帧且退出 10', () => {
  const dir = join(root, 'out/gates/phaseP5/hard-block')
  rmSync(dir, { recursive: true, force: true })
  const res = pooledSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      'tests/fixtures/projects/p2-missing-component.json',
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
    exitCode: number
    frames?: number
    status?: string | null
    verdicts: Array<{ gateId: string; ruleId: string; status: string }>
  }
  assert.equal(payload.exitCode, 10, '缺组件是硬错误 → 阻断（exit 10）')
  assert.ok(
    payload.verdicts.some((v) => v.status === 'block' && (v.gateId === 'G4' || v.gateId === 'G5')),
    '硬错误必须来自 G4/G5：' + JSON.stringify(payload.verdicts)
  )
  assert.equal(payload.frames, undefined, '硬错误：payload 不应带 frames')
  const framesDir = join(dir, 'frames')
  const written = existsSync(framesDir) ? readdirSync(framesDir).filter((f) => f.endsWith('.png')).length : 0
  assert.equal(written, 0, '硬错误不出帧：frames/ 里不应有 PNG（实测 ' + written + '）')
})
