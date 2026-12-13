import { samplePublish } from '../../helpers/contract-runs.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lintSource } from '@framegantry/compiler'
import { themeIsolationGate } from '@framegantry/gates/publish/theme-isolation'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const fx = (p: string) =>
  JSON.parse(readFileSync(join(root, 'tests/fixtures/gates/theme-isolation', p), 'utf8')) as { src: string }
const find = (src: string) =>
  lintSource(
    { file: 'components/shots/x/src/index.ts', source: src, consumes: ['color.surface', 'color.accent'] },
    { 'color.surface': '#111111', 'color.accent': '#38bdf8' }
  )

/**
 * 「主题审计新增一条静态规则」：
 * 只判外观参数（颜色、自发光、强度、粗糙度、金属度、不透明度、透射）出现数值或十六进制色值；
 * 着色器源码、几何尺寸、uniform 初值豁免。规则必须是封闭白名单，不能写成「参数含数值即阻断」。
 */
test('GT-G29-3D-01 单行裸色构造材质 → LINT-THEME-007', () => {
  const hits = find(fx('must-fail/material-literal.json').src)
  assert.ok(
    hits.some((h) => h.ruleId === 'LINT-THEME-007'),
    JSON.stringify(hits)
  )
})

test('GT-G29-3D-02 跨行构造的外观数值 → 仍被抓到（逐行扫描扫不到这一类）', () => {
  const hits = find(fx('must-fail/material-multiline.json').src)
  assert.ok(
    hits.some((h) => h.ruleId === 'LINT-THEME-007'),
    JSON.stringify(hits)
  )
})

test('GR-G29-3D-03 自定义着色器源码含数值、uniform 初值 0、几何尺寸 → 不误伤', () => {
  const hits = find(fx('must-pass/shader-numbers.json').src)
  assert.deepEqual(
    hits.filter((h) => h.ruleId === 'LINT-THEME-007'),
    [],
    JSON.stringify(hits)
  )
})

test('GR-G29-3D-04 受控入口 opts.material(token) → 不误伤', () => {
  const hits = find(fx('must-pass/controlled-entry.json').src)
  assert.deepEqual(hits, [], JSON.stringify(hits))
})

function g29Run(name: string, source: string) {
  const dir = join(root, 'out/gates/themeIsolationGate-3d', name)
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/shots/x')
  mkdirSync(join(comp, 'src'), { recursive: true })
  writeFileSync(
    join(comp, 'manifest.json'),
    JSON.stringify({
      manifestVersion: '1.1.0',
      id: 'shot.x',
      version: '1.0.0',
      granularity: 'shot',
      modality: 'three',
      inputs: [],
      children: null,
      themeTokens: { consumes: ['color.surface'], optional: [] },
      assets: [],
      license: null,
      timing: {},
      randomness: { usesSeed: false },
      acceptance: {},
      capabilities: { requiresWebGL: true, requiresThree: true, requiresPixi: false, perFrameRender: true },
      drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
      failureHints: {}
    })
  )
  writeFileSync(join(comp, 'src/index.ts'), source)
  const tokens = { 'color.surface': '#111111' }
  const vs = themeIsolationGate.run({
    stage: 'PUB',
    plan: { sdkVersion: '0.1.1', compositionId: 'x' },
    project: { id: 'x', theme: { base: 'dark-grid', overrides: {} } },
    manifestSet: new Map(),
    root: dir,
    workDir: dir,
    overrides: { forced: [], waivers: [], envDrift: false },
    artifact: { themeResolved: { id: 'dark-grid', tokens } },
    publish: samplePublish(dir)
  } as never) as Array<{ ruleId: string; status: string; objectId: string }>
  return vs
}

test('GT-G29-3D-05 门禁层面把裸色构造记成 G29/PUB-THEME-LITERAL', () => {
  const vs = g29Run('literal', fx('must-fail/material-literal.json').src)
  assert.ok(
    vs.some((v) => v.ruleId === 'G29/PUB-THEME-LITERAL' && v.status === 'block'),
    JSON.stringify(vs)
  )
  assert.ok(vs.some((v) => String(v.objectId).includes('components/shots/x/src/index.ts')))
})

test('GR-G29-3D-06 受控材质 + 着色器数值的全库 → pass（不误伤）', () => {
  const vs = g29Run('controlled', fx('must-pass/shader-numbers.json').src)
  assert.deepEqual(
    vs.filter((v) => v.status === 'block' || v.status === 'needs-evidence').map((v) => v.ruleId),
    [],
    JSON.stringify(vs)
  )
})
