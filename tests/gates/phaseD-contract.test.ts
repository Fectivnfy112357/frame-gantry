import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
// 有界渲染池（4 槽位）：契约矩阵：只断言像素与裁决，不依赖渲染时序。
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const THEMES = ['dark-grid', 'light-editorial']

/** Phase D 的三个新组件：3D 场景 + 两个游戏组件（精灵表/瓦片/碰撞、粒子/确定性模拟）。 */
const SUBJECTS = [
  { key: 'orbit', project: 'three-24', component: 'shot.orbit', slots2: { label: 'orbit2' } },
  { key: 'runner', project: 'game-24', component: 'shot.sprite-runner', slots2: { label: 'run2' } },
  { key: 'storm', project: 'game-particles-24', component: 'shot.particle-storm', slots2: { label: 'storm2' } }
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
  const dir = join(root, 'out/gates/phaseD/projects')
  mkdirSync(dir, { recursive: true })
  const p = join(dir, theme + '-' + s.key + '-' + subject + '.json')
  writeFileSync(p, JSON.stringify(base, null, 2))
  return p
}

for (const theme of THEMES) {
  for (const s of SUBJECTS) {
    for (const subject of VARIANTS) {
      test('CT-MANIFEST-03 ' + s.component + ' ' + subject + ' 在 ' + theme + ' 下不阻断（G3/G18/G20/G29）', () => {
        const dir = join(root, 'out/gates/phaseD', theme + '-' + s.key + '-' + subject)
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
          { cwd: root, encoding: 'utf8', timeout: 600000, env: { ...process.env, NODE_ENV: 'test' } }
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
        assert.equal(payload.frames, subject === 's2' ? 6 : 24, 'frames must match durationFrames')
        const byGate = (g: string) => payload.verdicts.filter((v) => v.gateId === g)
        const g3 = byGate('G3')
        assert.ok(g3.length > 0, 'G3 must run')
        assert.equal(
          g3.some((v) => v.status === 'block'),
          false,
          'G3 must not block: ' + JSON.stringify(g3)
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
        const g29 = byGate('G29')
        assert.ok(g29.length > 0, 'G29 must produce a verdict')
        assert.equal(
          g29.some((v) => v.status === 'block' || v.status === 'needs-evidence'),
          false,
          'G29 must be clean: ' + JSON.stringify(g29)
        )
        // 3D 组件必须真的每帧各渲染一次（DET-007 在真实渲染链路上的证据）
        const g14 = byGate('G14')
        assert.equal(
          g14.some((v) => v.ruleId === 'G14/DET-007-PER-FRAME-RENDER'),
          false,
          JSON.stringify(g14)
        )
        if (s.key === 'orbit') {
          assert.ok(
            g14.some((v) => v.ruleId === 'G14/FRM-OK'),
            '3D frames must be counted cleanly: ' + JSON.stringify(g14)
          )
        }
        runs.push({
          component: s.component,
          theme,
          subject,
          passed: true,
          verdicts: [...g3, ...g18, ...g20, ...g29].map((v) => v.ruleId + '=' + v.status)
        })
      })
    }
  }
}

test('CT-MANIFEST-04 把 Phase D 组件并入 src/components/registry/contract-tests.json（与 Phase C 的报告合并，不覆盖）', () => {
  assert.equal(runs.length, 12, 'expect 3 components x 2 themes x 2 subjects')
  const path = join(root, 'src/components/registry/contract-tests.json')
  const existing = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Array<{ componentId: string }>) : []
  const byComponent = new Map<string, Run[]>()
  for (const r of runs) {
    const list = byComponent.get(r.component) ?? []
    list.push(r)
    byComponent.set(r.component, list)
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
