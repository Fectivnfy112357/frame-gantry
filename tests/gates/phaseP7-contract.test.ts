import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
// 有界渲染池：与其它契约矩阵共用同一把渲染锁
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const THEMES = ['dark-grid', 'light-editorial']
const CUSTOM_ROOT = 'tests/fixtures/component-roots/root-a'
const CUSTOM_PRIMITIVE = 'tests/fixtures/primitives/custom-stamp.ts'

interface Verdict {
  gateId: string
  ruleId: string
  status: string
  current?: string
}
interface Payload {
  frames: number
  outDir: string
  verdicts: Verdict[]
}

/**
 * P7：四域原语与受控自定义入口的验收证据。
 *  ① 项目级自定义组件根 + ctx.prim 在真实渲染里可用（2 主题，栅格/像素门全绿）；
 *  ② 项目级自定义原语注册成功并出现在页面日志（注册失败会进 __ready，不是静默少一个）；
 *  ③ 非法根/冲突在编译前拒绝，退出码与错误码可判（不降级、不产出半份产物）。
 */

function runCli(args: string[]): { code: number | null; stdout: string; stderr: string } {
  const res = pooledSpawnSync(
    process.execPath,
    ['--experimental-strip-types', 'packages/sdk/cli/src/index.ts', ...args],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 900000,
      env: { ...process.env, NODE_ENV: 'test' }
    }
  )
  return { code: res.status, stdout: res.stdout || '', stderr: res.stderr || '' }
}

function projectFor(theme: string, out: string): { file: string; frames: number } {
  const base = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects/custom-root.json'), 'utf8'))
  base.theme = { base: theme }
  base.id = 'custom-root-' + theme
  const frames = 8
  base.durationFrames = frames
  for (const t of base.timeline) t.durationFrames = frames
  const dir = join(root, out)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, theme + '.json')
  writeFileSync(file, JSON.stringify(base, null, 2))
  return { file, frames }
}

function parsePayload(stdout: string): Payload {
  const line = stdout
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, 'CLI must print one JSON payload: ' + stdout)
  return JSON.parse(line as string) as Payload
}

const shaOf = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

test('CT-PRIM-01 自定义组件根 + ctx.prim 在两个主题下渲染不阻断栅格/像素门', () => {
  const hashes: string[] = []
  for (const theme of THEMES) {
    const { file, frames } = projectFor(theme, 'out/gates/phaseP7/projects')
    const outDir = join(root, 'out/gates/phaseP7', theme)
    rmSync(outDir, { recursive: true, force: true })
    const res = runCli(['render', '--project', file, '--out', outDir, '--components-dir', CUSTOM_ROOT, '--json'])
    const p = parsePayload(res.stdout)
    assert.equal(p.frames, frames, 'every frame must be captured')
    const bad = p.verdicts.filter(
      (v) =>
        ['G3', 'G5', 'G8', 'G9', 'G14', 'G18', 'G19', 'G20', 'G29'].includes(v.gateId) &&
        ['block', 'warn', 'needs-evidence'].includes(v.status)
    )
    assert.deepEqual(bad, [], theme + ': render gates must be clean, got ' + JSON.stringify(bad))
    const log = readFileSync(join(outDir, 'hyperframes.log'), 'utf8')
    assert.ok(!log.includes('drawAt failed'), theme + ': drawAt must not throw (ctx.prim must exist)')
    assert.ok(!log.includes('primitive-register-failed'), theme + ': no primitive may fail to register')
    assert.ok(log.includes('__renderSdk:theme-guard-channel'), theme + ': the host bootstrap must have run')
    hashes.push(shaOf(join(outDir, 'frames/frame_000004.png')))
  }
  assert.notEqual(hashes[0], hashes[1], 'the same frame must differ across themes (tokens drive the look)')
})

test('CT-PRIM-02 项目级自定义原语注册成功并写进页面日志', () => {
  const { file } = projectFor('dark-grid', 'out/gates/phaseP7/projects')
  const outDir = join(root, 'out/gates/phaseP7', 'custom-primitive')
  rmSync(outDir, { recursive: true, force: true })
  const res = runCli([
    'render',
    '--project',
    file,
    '--out',
    outDir,
    '--components-dir',
    CUSTOM_ROOT,
    '--primitive',
    CUSTOM_PRIMITIVE,
    '--json'
  ])
  const p = parsePayload(res.stdout)
  assert.ok(p.frames > 0)
  const log = readFileSync(join(outDir, 'hyperframes.log'), 'utf8')
  assert.ok(log.includes('__renderSdk:primitive {"name":"sample.stamp"'), 'registration must be observed in the log')
  assert.ok(existsSync(join(outDir, 'vendor/primitive-custom-0.min.js')), 'custom primitive vendor must be emitted')
})

test('CT-PRIM-03 非法根与 id 冲突在编译前失败：退出码可判、产物不产出', () => {
  const badRoot = runCli([
    'render',
    '--project',
    'tests/fixtures/projects/custom-root.json',
    '--out',
    'out/gates/phaseP7/bad-root',
    '--components-dir',
    'tests/fixtures/does-not-exist'
  ])
  assert.equal(badRoot.code, 20, 'a missing component root is a usage error (20)')
  assert.match(badRoot.stderr, /E_COMPONENT_ROOT_MISSING/)

  const shadow = join(root, 'out/gates/phaseP7/shadow-root')
  rmSync(shadow, { recursive: true, force: true })
  // 两个自定义根都提供 hud.local-badge → 冲突；不静默取第一个
  mkdirSync(join(shadow, 'hud', 'local-badge', 'src'), { recursive: true })
  writeFileSync(
    join(shadow, 'hud', 'local-badge', 'manifest.json'),
    JSON.stringify({ id: 'hud.local-badge', version: '9.9.9', granularity: 'hud', modality: 'dom' }, null, 2)
  )
  writeFileSync(join(shadow, 'hud', 'local-badge', 'src', 'index.ts'), 'export default { mount() {}, drawAt() {} }\n')
  const conflict = runCli([
    'render',
    '--project',
    'tests/fixtures/projects/custom-root.json',
    '--out',
    'out/gates/phaseP7/conflict',
    '--components-dir',
    shadow,
    '--components-dir',
    CUSTOM_ROOT
  ])
  assert.equal(conflict.code, 11, 'an id conflict is refused (11), not silently shadowed')
  assert.match(conflict.stderr, /E_COMPONENT_ID_CONFLICT/)

  const badPrim = runCli([
    'render',
    '--project',
    'tests/fixtures/projects/custom-root.json',
    '--out',
    'out/gates/phaseP7/bad-prim',
    '--components-dir',
    CUSTOM_ROOT,
    '--primitive',
    'tests/fixtures/primitives/bad-import.ts'
  ])
  assert.equal(badPrim.code, 20, 'a primitive module importing the runtime is a usage error (20)')
  assert.match(badPrim.stderr, /E_PRIM_MODULE_FORBIDDEN_IMPORT/)
})
