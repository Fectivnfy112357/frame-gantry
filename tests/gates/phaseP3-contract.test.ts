import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
// 有界渲染池：与 Phase C/D/P2 的契约矩阵共用同一把渲染锁。
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const THEMES = ['dark-grid', 'light-editorial']

/**
 * P3 的两个场景样片（设计 §12.1 「P3 场景」行）：地形、水面、天空、灯光、实体、相机。
 * s1 = 24 帧（定长链路 + 主题切换），s2 = 换种子、6 帧（证明时长与种子变化下仍不阻断）。
 * 8–12 秒的完整样片（216 帧）由阶段验收跑一次，不放进这组每次都跑的契约矩阵。
 */
const SUBJECTS = [
  { key: 'gorge', project: 'scene-gorge', component: 'shot.scene-gorge' },
  { key: 'dunes', project: 'scene-dunes', component: 'shot.scene-dunes' }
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
  base.id = base.id + '-' + theme + '-' + subject
  if (subject === 's1') {
    base.durationFrames = 24
    base.timeline[0].durationFrames = 24
  } else {
    base.seed = 11
    base.durationFrames = 6
    base.timeline[0].durationFrames = 6
  }
  const dir = join(root, 'out/gates/phaseP3/projects')
  mkdirSync(dir, { recursive: true })
  const p = join(dir, theme + '-' + s.key + '-' + subject + '.json')
  writeFileSync(p, JSON.stringify(base, null, 2))
  return { file: p, frames: base.durationFrames }
}

for (const theme of THEMES) {
  for (const s of SUBJECTS) {
    for (const subject of VARIANTS) {
      test(
        'CT-MANIFEST-06 ' + s.component + ' ' + subject + ' 在 ' + theme + ' 下不阻断（G3/G5/G8/G9/G18/G20/G29）',
        () => {
          const dir = join(root, 'out/gates/phaseP3', theme + '-' + s.key + '-' + subject)
          rmSync(dir, { recursive: true, force: true })
          const { file, frames } = projectFor(s, theme, subject)
          const res = pooledSpawnSync(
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
          assert.equal(payload.frames, frames, 'frames must match durationFrames')
          const byGate = (g: string) => payload.verdicts.filter((v) => v.gateId === g)
          // 组件解析：id 必须能落到 components/**/manifest.json（scene doc 是组件资产，不是项目字段）
          assert.equal(
            byGate('G4').some((v) => v.status === 'block'),
            false,
            'G4 must not block: ' + JSON.stringify(byGate('G4'))
          )
          // 资产链路：scene.json + 模型描述都落盘、哈希可重算、required 被静态引用
          assert.equal(
            byGate('G5').some((v) => v.status === 'block'),
            false,
            'G5 must not block: ' + JSON.stringify(byGate('G5'))
          )
          assert.equal(
            byGate('G9').some((v) => v.status === 'block'),
            false,
            'G9 must not block: ' + JSON.stringify(byGate('G9'))
          )
          // 就绪聚合：场景描述与模型文档必须在首帧前结算
          const g8 = byGate('G8')
          assert.ok(g8.length > 0, 'G8 must run')
          assert.equal(
            g8.some((v) => v.status !== 'pass'),
            false,
            'G8 must pass: ' + JSON.stringify(g8)
          )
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
          assert.ok(
            g14.some((v) => v.ruleId === 'G14/FRM-OK'),
            'frames must be counted cleanly: ' + JSON.stringify(g14)
          )
          runs.push({
            component: s.component,
            theme,
            subject,
            passed: true,
            verdicts: [...g3, ...g8, ...g18, ...g20, ...g29].map((v) => v.ruleId + '=' + v.status)
          })
        }
      )
    }
  }
}

test('CT-MANIFEST-07 把 P3 场景组件并入 components/registry/contract-tests.json（保留既有条目）', () => {
  assert.equal(runs.length, 8, 'expect 2 components x 2 themes x 2 subjects')
  const path = join(root, 'components/registry/contract-tests.json')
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
