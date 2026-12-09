import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import * as THREE_CORE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg'
import { resolveTheme } from '@framegantry/compiler'
import { createModelDoc } from '../../packages/engine/scene3d/src/index.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const outDir = 'out/e2e/model-doc'

const meanLuma = (file: string): number => {
  const png = PNG.sync.read(readFileSync(file))
  let sum = 0
  for (let i = 0; i < png.data.length; i += 4)
    sum +=
      0.2126 * (png.data[i] as number) + 0.7152 * (png.data[i + 1] as number) + 0.0722 * (png.data[i + 2] as number)
  return sum / (png.data.length / 4)
}

/**
 * E2E-MODELDOC-01：P2 的首条端到端证据——两个模型都由 JSON 描述在引擎内构造，真实出帧。
 * 判据：
 *  - 帧数等于计划帧数且不是黑帧（模型真的在画面里）；
 *  - 资产链路（G5/G9）与就绪/帧/主题色（G8/G14/G20）通过；
 *  - 运行期两次构造的几何摘要相等（组件自己比对，失败会让就绪失败）；
 *  - 浏览器里的摘要与 Node 侧同一份构造器算出的摘要相等（同一实现的两次独立执行）。
 */
test('E2E-MODELDOC-01 模型描述在浏览器内构造并出 48 帧，摘要与 Node 侧一致', () => {
  rmSync(join(root, outDir), { recursive: true, force: true })
  const res = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      'tests/fixtures/projects/model-doc.json',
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
  const payload = JSON.parse(line)
  const verdicts = payload.verdicts as Array<{ gateId: string; ruleId: string; status: string; current?: string }>
  const statuses = (gate: string) => verdicts.filter((v) => v.gateId === gate).map((v) => v.status)

  assert.equal(payload.frames, 48, '必须真的出 48 帧')
  for (const gate of ['G5', 'G9', 'G8', 'G14', 'G20'])
    assert.ok(statuses(gate).includes('pass'), gate + ': ' + JSON.stringify(statuses(gate)))
  assert.ok(statuses('G4').includes('pass'), 'G4: ' + JSON.stringify(statuses('G4')))

  // 契约报告缺口（G25④）：shot.modeldoc 必须已在 src/components/registry/contract-tests.json 里，
  // 否则 G25/PUB-CONTRACT-MISSING 会让 G31 报 needs-evidence（本块修掉的真实缺口）。
  assert.equal(
    verdicts.filter((v) => v.ruleId === 'G25/PUB-CONTRACT-MISSING').length,
    0,
    'G25/PUB-CONTRACT-MISSING: ' + JSON.stringify(verdicts.filter((v) => v.status === 'needs-evidence'))
  )
  assert.deepEqual(
    verdicts.filter((v) => v.status === 'needs-evidence').map((v) => v.ruleId),
    [],
    'this composition must have no needs-evidence verdicts left'
  )

  const frames = join(root, outDir, 'frames')
  const names = readdirSync(frames)
    .filter((f) => f.startsWith('frame_'))
    .sort()
  assert.equal(names.length, 48)
  const first = meanLuma(join(frames, names[0] as string))
  const mid = meanLuma(join(frames, names[23] as string))
  assert.ok(first > 10, '首帧不得是黑帧: ' + first)
  assert.ok(mid > 10, '中段帧不得是黑帧: ' + mid)
  assert.notEqual(first, mid, '模型在动：首帧与中段帧不应同亮度')

  const log = existsSync(join(root, outDir, 'hyperframes.log'))
    ? readFileSync(join(root, outDir, 'hyperframes.log'), 'utf8')
    : ''
  assert.ok(
    !/E_ASSET|ready-failed|asset-undeclared|E_MODELDOC_NONDETERMINISTIC|scene3d install failed/.test(log),
    log.slice(0, 600)
  )
  const marker = log.split('\n').find((l) => l.includes('__renderSdk:model-doc '))
  assert.ok(marker, '日志里必须有模型构造摘要: ' + log.slice(0, 600))
  const report = JSON.parse(marker.slice(marker.indexOf('{')) as string) as {
    kart: string
    kartAgain: string
    mascot: string
    mascotAgain: string
    degraded: unknown[]
  }
  assert.equal(report.kart, report.kartAgain, '同一文档两次构造的摘要必须相等')
  assert.equal(report.mascot, report.mascotAgain)
  assert.deepEqual(report.degraded, [], '卡丁车与吉祥物都不应降级')

  // Node 侧用同一份构造器重算：浏览器 bundle 与 Node 源码两次独立执行得到同一摘要
  const themeRaw = JSON.parse(readFileSync(join(root, 'src/components/themes/dark-grid/theme.json'), 'utf8'))
  const tokens = resolveTheme(themeRaw, {}).tokens
  const THREE = { ...THREE_CORE, RoundedBoxGeometry }
  const md = createModelDoc({
    THREE,
    csg: { Brush, Evaluator, ops: { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION } },
    resolveToken: (t: string) => tokens[t] ?? null
  })
  for (const [name, expected] of [
    ['kart', report.kart],
    ['mascot', report.mascot]
  ] as const) {
    const doc = JSON.parse(
      readFileSync(join(root, 'src/components/shots/modeldoc/assets/' + name + '.model.json'), 'utf8')
    )
    const built = md.build(doc)
    assert.equal(built.digest, expected, name + ': browser and node must agree')
    assert.deepEqual(built.degraded, [], name + ' must not degrade')
  }

  for (const rel of ['kart.model.json', 'mascot.model.json'])
    assert.ok(
      existsSync(join(root, outDir, 'assets/shot.modeldoc/assets', rel)),
      rel + ' must be copied into the build'
    )
  const html = readFileSync(join(root, outDir, 'index.html'), 'utf8')
  assert.ok(html.includes('rel="preload" href="./assets/shot.modeldoc/assets/kart.model.json"'))
  assert.ok(html.includes('__renderSdkAssets["shot.modeldoc#assets/mascot.model.json"]'))
  assert.ok(html.includes('./vendor/scene3d.min.js'), 'scene3d vendor must be injected')
  assert.ok(!JSON.stringify(verdicts).includes('E_MODEL'))
})
