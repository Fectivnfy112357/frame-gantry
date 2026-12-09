import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { computeGitBaseline, touchesPackages } from '../../packages/sdk/api/src/git-baseline.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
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
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      'tests/fixtures/projects/valid-mp4.json',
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
  // 「合法样片能不能交付」的口径（2026-12-08 定，同日第二次返工改为**自洽断言**）：
  // 媒体八项与响度全 pass 只说明**片子合格**，交付裁决另由 PUB 段决定，其中 G25⑥ 的基准是
  // 「本地 main 的 HEAD」。所以这里不钉死某一道门，而是用**同一份基准自己算一遍**
  // （computeGitBaseline：git diff --name-only <main HEAD> ∪ 未跟踪文件），
  // 再断言交付裁决与之一致。耦合的是「相对 main 的 diff」，不是标签，也不是某一次提交的状态：
  // 把「必须由 G25⑥ 阻断」钉死，会让分支合进 main（diff 为空）后 test:e2e 立刻变红。
  const baseline = computeGitBaseline(root)
  assert.equal(
    baseline.available,
    true,
    'E2E 前置：本地 main 必须可用（G25⑥/G27① 的基准就是 main 的 HEAD）: ' + String(baseline.reason)
  )
  const touched = touchesPackages(baseline.diffFiles)
  const g25 = payload.verdicts.filter((v) => v.gateId === 'G25')
  const frameworkBlocked = g25.some((v) => v.ruleId === 'G25/PUB-FRAMEWORK-TOUCHED' && v.status === 'block')
  assert.equal(payload.verdicts.filter((v: { gateId: string }) => v.gateId === 'G24').length, 0)
  console.log(
    'E2E-02 分支: ' +
      (touched.length > 0 ? 'framework-touched' : 'clean') +
      '（相对 main 触及 packages/** 的文件: ' +
      (touched.join(',') || '<none>') +
      '）'
  )
  if (touched.length > 0) {
    // 相对 main 改过框架源码 → G25⑥ 必须阻断，交付不可标合格。
    assert.ok(frameworkBlocked, '相对 main 改过 packages/** → G25⑥ 必须阻断: ' + JSON.stringify(g25))
    assert.equal(payload.status, 'unverified', 'G25⑥ block 时不得标合格')
    assert.equal(payload.deliverable, false)
    assert.equal(payload.exitCode, 10)
  } else {
    // 在 main 上（或分支未触及 packages/**）时 G25⑥ 合法通过，媒体链路全 pass → 可交付。
    // 若将来出现**另外**一门阻断，下面三条会红；那时按实际裁决如实断言并在注释里写清是哪一道，
    // 不要改回「钉死某道门」。
    assert.equal(frameworkBlocked, false, '未触及 packages/** 时 G25⑥ 不得阻断: ' + JSON.stringify(g25))
    assert.equal(payload.status, 'qualified')
    assert.equal(payload.deliverable, true)
    assert.equal(payload.exitCode, 0)
  }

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
