import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openFrameSource, scanSequence } from '@framegantry/validator'

// 有界渲染池（4 槽位）：契约矩阵：只断言像素与裁决，不依赖渲染时序。
import { pooledSpawnSync } from '../helpers/render-lock.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))
const THEMES = ['dark-grid', 'light-editorial']
const SUBJECTS = [
  { key: 'a', project: 'contract-a', component: 'layout.two-column', slots2: {} },
  { key: 'b', project: 'contract-b', component: 'dataviz.bar-series', slots2: { series: [0.9, 0.2, 0.7] } },
  { key: 'c', project: 'contract-c', component: 'layout.grid-cards', slots2: {} },
  { key: 'd', project: 'contract-d', component: 'hud.status', slots2: { label: 'alt' } },
  { key: 'e', project: 'contract-e', component: 'effect.pulse', slots2: {} },
  { key: 'f', project: 'contract-f', component: 'segment.intro', slots2: { title: 'alt' } },
  // 真实全链路（valid-mp4 / valid-open / fx-cut-missing）实际用的就是这个组件，必须纳入契约覆盖
  { key: 'g', project: 'contract-g', component: 'shot.open', slots2: { label: 'g2' } }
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

/** s1 = 仓库里的 4 帧工程；s2 = 派生工程（seed 11 / 6 帧 / 另一组槽位），同一组件两种题材。 */
function projectFor(s: (typeof SUBJECTS)[number], theme: string, subject: string) {
  const base = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects', s.project + '.json'), 'utf8'))
  base.theme = { base: theme }
  if (subject === 's2') {
    base.id = base.id + '-s2'
    base.seed = 11
    base.durationFrames = 6
    base.timeline[0].durationFrames = 6
    base.timeline[0].slots = s.slots2
  }
  const dir = join(root, 'out/gates/phaseC/projects')
  mkdirSync(dir, { recursive: true })
  const p = join(dir, theme + '-' + s.key + '-' + subject + '.json')
  writeFileSync(p, JSON.stringify(base, null, 2))
  return p
}

for (const theme of THEMES) {
  for (const s of SUBJECTS) {
    for (const subject of VARIANTS) {
      test('CT-MANIFEST-01 ' + s.component + ' ' + subject + ' 在 ' + theme + ' 下过 G3a 与 G20(solid)', () => {
        const dir = join(root, 'out/gates/phaseC', theme + '-' + s.key + '-' + subject)
        rmSync(dir, { recursive: true, force: true })
        const projectFile = projectFor(s, theme, subject)
        const res = pooledSpawnSync(
          process.execPath,
          [
            '--experimental-strip-types',
            'packages/sdk/cli/src/index.ts',
            'full',
            '--project',
            projectFile,
            '--out',
            dir,
            '--json'
          ],
          {
            cwd: root,
            encoding: 'utf8',
            timeout: 300000,
            env: { ...process.env, NODE_ENV: 'test' }
          }
        )
        const line = (res.stdout || '')
          .trim()
          .split('\n')
          .find((l) => l.startsWith('{'))
        assert.ok(line, (res.stdout || '') + (res.stderr || ''))
        const payload = JSON.parse(line) as { verdicts: Array<{ gateId: string; ruleId: string; status: string }> }
        const g3 = payload.verdicts.filter((v) => v.gateId === 'G3')
        const g20 = payload.verdicts.filter((v) => v.gateId === 'G20')
        assert.ok(g3.length > 0, 'G3 must run')
        assert.ok(!g3.some((v) => v.status === 'block'), 'G3a must not block: ' + JSON.stringify(g3))
        assert.ok(g20.length > 0, 'G20 must run')
        assert.ok(!g20.some((v) => v.status === 'block'), 'G20 must not block: ' + JSON.stringify(g20))
        assert.ok(
          g20.some((v) => v.status === 'pass'),
          'G20 solid must pass under ' + theme + ': ' + JSON.stringify(g20)
        )
        // 主题纪律也必须在两套主题下成立：写死字面量的组件在 light-editorial 下会被 G29 拦住
        const g29 = payload.verdicts.filter((v) => v.gateId === 'G29')
        // 必须真的拿到 G29 裁决，且不得是 block 或 needs-evidence：只排除 block 会被「无裁决」空过。
        assert.ok(g29.length > 0, 'G29 must produce a verdict under ' + theme)
        assert.ok(
          !g29.some((v) => v.status === 'block' || v.status === 'needs-evidence'),
          'G29 must be pass under ' + theme + ': ' + JSON.stringify(g29)
        )
        runs.push({
          component: s.component,
          theme,
          subject,
          passed: true,
          verdicts: [...g3, ...g20].map((v) => v.ruleId + '=' + v.status)
        })
      })
    }
  }
}

test('CT-THEME-01 同一素材在两套主题下出帧像素不同（换主题外观确实变）', () => {
  for (const s of SUBJECTS) {
    for (const subject of VARIANTS) {
      const dark = scanSequence(
        openFrameSource(join(root, 'out/gates/phaseC', 'dark-grid-' + s.key + '-' + subject, 'frames')).consume()
      )
      const light = scanSequence(
        openFrameSource(join(root, 'out/gates/phaseC', 'light-editorial-' + s.key + '-' + subject, 'frames')).consume()
      )
      assert.equal(dark.frames.length, light.frames.length, s.key + '/' + subject + ': 帧数应相同')
      assert.ok(dark.frames.length > 0, s.key + '/' + subject + ': 应有帧')
      assert.notEqual(
        dark.frames[0]!.pixelSha256,
        light.frames[0]!.pixelSha256,
        s.key + '/' + subject + ': 首帧像素必须不同'
      )
    }
  }
})

test('CT-MANIFEST-02 写出跨主题契约报告（7 组件 × 2 主题 × 2 题材）并落到 src/components/registry/contract-tests.json', () => {
  assert.equal(runs.length, 28, 'expect 7 components x 2 themes x 2 subjects')
  const byComponent = new Map<string, Run[]>()
  for (const r of runs) {
    const list = byComponent.get(r.component) ?? []
    list.push(r)
    byComponent.set(r.component, list)
  }
  const report = [...byComponent].map(([componentId, list]) => ({
    componentId,
    version: '1.0.0',
    runs: list.map((r) => ({ theme: r.theme, subject: r.subject, passed: r.passed, verdicts: r.verdicts }))
  }))
  assert.equal(report.length, 7)
  for (const r of report) {
    assert.equal(new Set(r.runs.map((x) => x.theme)).size, 2, r.componentId + ' 应覆盖两套主题')
    assert.equal(new Set(r.runs.map((x) => x.subject)).size, 2, r.componentId + ' 应覆盖两种题材')
  }
  writeFileSync(join(root, 'out/gates/phaseC/contract-tests.json'), JSON.stringify(report, null, 2) + '\n')
  // 产品约定路径：G25④ 在没传 --contract-tests 时读它。
  // 合并而不是覆盖：Phase D 的组件契约报告也写这个文件，node --test 并行时覆盖会丢组件。
  const path = join(root, 'src/components/registry/contract-tests.json')
  const existing = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Array<{ componentId: string }>) : []
  const mine = new Set(report.map((r) => r.componentId))
  const merged = [...existing.filter((e) => !mine.has(e.componentId)), ...report].sort((a, b) =>
    a.componentId.localeCompare(b.componentId)
  )
  writeFileSync(path, JSON.stringify(merged, null, 2) + '\n')
})
