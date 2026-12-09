import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// 有界渲染池：与其它阶段契约矩阵共用同一把渲染锁。
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const THEMES = ['dark-grid', 'light-editorial']

/**
 * P6 的三维游戏样片（设计 §12.1「P6 三维游戏」行）：烘焙、物理、载具、地形、水面、相机、输入、AI、HUD。
 * s1 = 24 帧（定长链路 + 主题切换），s2 = 换种子后 6 帧（证明时长与种子变化下仍不阻断）。
 * 10 秒（240 帧）的完整竞速片段由阶段验收跑一次，不放进这组每次都跑的契约矩阵。
 */
const SUBJECT = { key: 'race', project: 'game-race', component: 'shot.game-race' }
const VARIANTS = ['s1', 's2']

interface Run {
  component: string
  theme: string
  subject: string
  passed: boolean
  verdicts: string[]
}
const runs: Run[] = []
const digests = new Map<string, string>()

function projectFor(theme: string, subject: string) {
  const base = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects', SUBJECT.project + '.json'), 'utf8'))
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
  const dir = join(root, 'out/gates/phaseP6/projects')
  mkdirSync(dir, { recursive: true })
  const p = join(dir, theme + '-' + SUBJECT.key + '-' + subject + '.json')
  writeFileSync(p, JSON.stringify(base, null, 2))
  return { file: p, frames: base.durationFrames }
}

/** 烘焙摘要只写在宿主日志的留痕行里（不进判据）：两次独立渲染应当得到相同摘要。 */
function bakeDigest(logPath: string): string | null {
  if (!existsSync(logPath)) return null
  const text = readFileSync(logPath, 'utf8')
  const m = text.match(/__renderSdk:scene-game (\{[^\n]*\})/)
  if (!m) return null
  return (JSON.parse(m[1] as string) as { digest: string }).digest
}

for (const theme of THEMES) {
  for (const subject of VARIANTS) {
    test(
      'CT-MANIFEST-08 ' +
        SUBJECT.component +
        ' ' +
        subject +
        ' 在 ' +
        theme +
        ' 下不阻断（G3/G4/G5/G8/G9/G14/G18/G20/G29）',
      () => {
        const dir = join(root, 'out/gates/phaseP6', theme + '-' + SUBJECT.key + '-' + subject)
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
        // 组件解析：id 必须能落到 components/**/manifest.json（game 段是场景资产的一部分）
        assert.equal(
          byGate('G4').some((v) => v.status === 'block'),
          false,
          'G4 must not block: ' + JSON.stringify(byGate('G4'))
        )
        // 资产链路：scene.json + 模型描述都落盘、哈希可重算、required 被静态引用
        for (const gate of ['G5', 'G9']) {
          assert.equal(
            byGate(gate).some((v) => v.status === 'block'),
            false,
            gate + ' must not block: ' + JSON.stringify(byGate(gate))
          )
        }
        // 就绪聚合：场景描述与模型文档必须在首帧前结算（烘焙发生在 mount 期）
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
        // 主题：字面量与数值样式都由 G29 判，游戏层的 HUD 与材质不能例外
        const g29 = byGate('G29')
        assert.ok(g29.length > 0, 'G29 must produce a verdict')
        assert.equal(
          g29.some((v) => v.status === 'block' && v.ruleId === 'G29/PUB-THEME-LITERAL'),
          false,
          'G29 must have no theme literal: ' + JSON.stringify(g29)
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
        // 烘焙摘要：真实渲染链路上确实产出了留痕（它是观测，不是判据）
        const digest = bakeDigest(join(dir, 'hyperframes.log'))
        assert.ok(digest, 'the host log must carry __renderSdk:scene-game (bake digest trace)')
        digests.set(subject + '/' + theme, digest as string)
        runs.push({
          component: SUBJECT.component,
          theme,
          subject,
          passed: true,
          verdicts: [...g3, ...g8, ...g18, ...g20, ...g29].map((v) => v.ruleId + '=' + v.status)
        })
      }
    )
  }
}

test('CT-MANIFEST-09 烘焙摘要跨主题一致（同一输入两次烘焙 = 同一个哈希）', () => {
  assert.equal(runs.length, 4, 'expect 1 component x 2 themes x 2 subjects')
  for (const subject of VARIANTS) {
    const a = digests.get(subject + '/dark-grid')
    const b = digests.get(subject + '/light-editorial')
    assert.ok(a && b, 'both themes must trace a digest for ' + subject)
    assert.equal(a, b, subject + ' 的主题不应改变烘焙摘要（物理不读 token）')
  }
})

test('CT-MANIFEST-10 把 P6 游戏组件并入 components/registry/contract-tests.json（保留既有条目）', () => {
  const path = join(root, 'components/registry/contract-tests.json')
  const existing = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Array<{ componentId: string }>) : []
  const mine = [
    {
      componentId: SUBJECT.component,
      version: '1.0.0',
      runs: runs.map((r) => ({ theme: r.theme, subject: r.subject, passed: r.passed, verdicts: r.verdicts }))
    }
  ]
  const merged = [...existing.filter((e) => e.componentId !== SUBJECT.component), ...mine].sort((a, b) =>
    a.componentId.localeCompare(b.componentId)
  )
  writeFileSync(path, JSON.stringify(merged, null, 2) + '\n')
  const entry = merged.find((e) => e.componentId === SUBJECT.component)
  assert.ok(entry && 'runs' in entry, 'the merged registry must carry the run matrix')
  const matrix = (entry as { runs: Array<{ theme: string; subject: string }> }).runs
  assert.equal(new Set(matrix.map((x) => x.theme)).size, 2, '两套主题')
  assert.equal(new Set(matrix.map((x) => x.subject)).size, 2, '两种题材')
})
