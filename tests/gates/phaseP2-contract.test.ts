import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// 有界渲染池：与 Phase C/D 的契约矩阵共用同一把渲染锁。
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const THEMES = ['dark-grid', 'light-editorial']
const COMPONENT = 'shot.modeldoc'
const PROJECT = 'model-doc'
const VARIANTS = ['s1', 's2']

interface Run {
  component: string
  theme: string
  subject: string
  passed: boolean
  verdicts: string[]
}
const runs: Run[] = []

/**
 * P2 组件的跨主题契约测试：与 Phase C/D 的报告同形，补上 shot.modeldoc 的条目。
 * 缺这一条时 G25④ 报 PUB-CONTRACT-MISSING（needs-evidence），G31 随之 block（实测 out/e2e/model-doc/verdicts.json）。
 * s1 = 项目原样（48 帧）；s2 = 换种子、6 帧，证明时长与种子变化下仍不阻断。
 */
function projectFor(theme: string, subject: string): { file: string; frames: number } {
  const base = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects', PROJECT + '.json'), 'utf8')) as {
    id: string
    seed: number
    durationFrames: number
    timeline: Array<{ durationFrames: number; slots: Record<string, unknown> }>
  }
  base.id = base.id + '-' + theme + '-' + subject
  if (subject === 's2') {
    base.seed = 11
    base.durationFrames = 6
    base.timeline[0]!.durationFrames = 6
    base.timeline[0]!.slots = {}
  }
  const dir = join(root, 'out/gates/phaseP2/projects')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, theme + '-' + subject + '.json')
  writeFileSync(file, JSON.stringify(base, null, 2))
  return { file, frames: base.durationFrames }
}

for (const theme of THEMES) {
  for (const subject of VARIANTS) {
    test('CT-MANIFEST-05 ' + COMPONENT + ' ' + subject + ' 在 ' + theme + ' 下不阻断（G3/G18/G20/G29）', () => {
      const dir = join(root, 'out/gates/phaseP2', theme + '-' + subject)
      rmSync(dir, { recursive: true, force: true })
      const { file, frames } = projectFor(theme, subject)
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
      assert.equal(
        g29.some((v) => v.status === 'block' || v.status === 'needs-evidence'),
        false,
        'G29 must be clean: ' + JSON.stringify(g29)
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
      runs.push({
        component: COMPONENT,
        theme,
        subject,
        passed: true,
        verdicts: [...g3, ...g18, ...g20, ...g29].map((v) => v.ruleId + '=' + v.status)
      })
    })
  }
}

test('CT-MANIFEST-05b 把 shot.modeldoc 并入 src/components/registry/contract-tests.json（保留既有条目）', () => {
  assert.equal(runs.length, 4, 'expect 1 component x 2 themes x 2 subjects')
  const path = join(root, 'src/components/registry/contract-tests.json')
  const existing = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as Array<{ componentId: string; version: string; runs: unknown[] }>)
    : []
  const mine = {
    componentId: COMPONENT,
    version: '1.0.0',
    runs: runs.map((r) => ({ theme: r.theme, subject: r.subject, passed: r.passed, verdicts: r.verdicts }))
  }
  const merged = [...existing.filter((e) => e.componentId !== COMPONENT), mine].sort((a, b) =>
    a.componentId.localeCompare(b.componentId)
  )
  writeFileSync(path, JSON.stringify(merged, null, 2) + '\n')
  assert.equal(new Set(mine.runs.map((x) => x.theme)).size, 2, '应覆盖两套主题')
  assert.equal(new Set(mine.runs.map((x) => x.subject)).size, 2, '应覆盖两种题材')
  assert.ok(merged.some((e) => e.componentId === COMPONENT))
})
