import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('../../', import.meta.url).pathname
const outDir = 'out/e2e/mp4'

/**
 * E2E-02（Phase B）：声明式工程 → 编译 → 渲染 → 两遍 loudnorm → mux → ffprobe/解码复测 → G17/G21/G23。
 * 断言的是「媒体真的产出了、八项真的对得上、响度真的量到了」，不是自报。
 */
test('E2E-02 mp4 全链路：媒体八项、响度复测、归因报告', () => {
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/cli/src/index.ts',
      'full',
      '--project',
      'fixtures/projects/valid-mp4.json',
      '--out',
      outDir,
      '--format',
      'mp4',
      '--json'
    ],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 600000,
      env: { ...process.env, NODE_ENV: 'test' }
    }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  const payload = JSON.parse(line) as {
    exitCode: number
    status: string
    deliverable: boolean
    verdicts: Array<{ gateId: string; status: string; ruleId: string }>
  }
  const byGate = (g: string) => payload.verdicts.filter((v) => v.gateId === g).map((v) => v.status)
  assert.ok(byGate('G17').includes('pass'), 'G17: ' + JSON.stringify(byGate('G17')))
  assert.ok(byGate('G21').includes('pass'), 'G21: ' + JSON.stringify(byGate('G21')))
  assert.ok(byGate('G23').includes('pass'), 'G23: ' + JSON.stringify(byGate('G23')))
  // 「合法样片能不能交付」的口径（2026-12-08 定）：媒体八项与响度全 pass，只说明**片子合格**；
  // 交付裁决另由 PUB 段决定——回退后的 diff 基准（baseline/0.1.7）与本次里程碑提交在 packages/** 上有差异（G25⑥，
  // 工作树本身是干净的），且 G31(5) 看到非 pass 项，
  // 因此 fingerprint 必须是 unverified、deliverable=false、exit 10。把「为什么不可交付」写成断言，
  // 避免基线标签一指到 HEAD 就静默变成 exit 0（2026-12-08 Phase E 返工修的正是这一处空转）。
  assert.equal(payload.verdicts.filter((v: { gateId: string }) => v.gateId === 'G24').length, 0)
  const g25 = payload.verdicts.filter((v) => v.gateId === 'G25')
  assert.ok(
    g25.some((v) => v.ruleId === 'G25/PUB-FRAMEWORK-TOUCHED' && v.status === 'block'),
    '本轮改过 packages/** 就必须由 G25⑥ 阻断: ' + JSON.stringify(g25)
  )
  assert.equal(payload.status, 'unverified')
  assert.equal(payload.deliverable, false)
  assert.equal(payload.exitCode, 10)

  const mp4 = join(root, outDir, 'out.mp4')
  assert.ok(existsSync(mp4), 'mp4 必须真的产出')
  const probe = JSON.parse(readFileSync(join(root, outDir, 'probe.json'), 'utf8')) as {
    streams: Array<{ codecType: string }>
  }
  assert.equal(probe.streams.length, 2, 'video + audio 两条流')
  const audio = JSON.parse(readFileSync(join(root, outDir, 'audio-measure.json'), 'utf8')) as {
    source: string
    integratedLufs: number
  }
  assert.equal(audio.source, 'decoded-final')
  assert.ok(Math.abs(audio.integratedLufs + 16) <= 1, '响度应落在 -16±1: ' + audio.integratedLufs)
  const report = JSON.parse(readFileSync(join(root, outDir, 'validation-report.json'), 'utf8')) as {
    status: string
    toolVersions: Record<string, string>
    thresholdSource: Array<{ name: string; source: string }>
  }
  assert.equal(report.status, 'pass', '合法样片的校验报告应为 pass')
  assert.equal(report.toolVersions.ffmpeg, '8.0.1')
  assert.equal(report.toolVersions.ffprobe, '8.0.1')
  assert.ok(report.thresholdSource.length >= 10)
})
