import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { computeGitBaseline, resolveDiffBaseCommit } from '../../../packages/engine/gates/src/git-baseline.ts'
import { touchesLockfile, touchesPackages } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../../', import.meta.url))

function git(cwd: string, args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

/**
 * diff 基准是本地 main 的 HEAD（上一个已验收状态），临时仓一律在 main 上打出初始验收提交。
 * 2026-12-08 用户裁决移除版本基线标签机制，这里不再创建任何标签。
 */
function tempRepo(name: string, opts: { branch?: string } = {}) {
  const dir = join(root, 'out/gates/git-baseline', name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'packages'), { recursive: true })
  mkdirSync(join(dir, 'out'), { recursive: true })
  writeFileSync(join(dir, '.gitignore'), 'out/\n')
  writeFileSync(join(dir, 'packages/a.ts'), 'export const a = 1\n')
  writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3}\n')
  git(dir, ['init', '-q', '-b', opts.branch ?? 'main'])
  git(dir, ['config', 'user.name', 't'])
  git(dir, ['config', 'user.email', 't@t'])
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-q', '-m', 'init'])
  return dir
}

test('GT-G25-DIFF-01 没有 main 基准 → available=false，不得当成「0 个改动」', () => {
  const dir = tempRepo('no-main', { branch: 'trunk' })
  assert.equal(resolveDiffBaseCommit(dir), null)
  const b = computeGitBaseline(dir)
  assert.equal(b.available, false)
  assert.equal(b.ref, null)
  assert.equal(b.commit, null)
  assert.match(b.reason ?? '', /not found/)
})

test('GR-G25-DIFF-01 main HEAD 干净 → available=true 且 diffFiles 为空', () => {
  const dir = tempRepo('clean')
  const b = computeGitBaseline(dir)
  assert.equal(b.available, true)
  assert.equal(b.ref, 'main')
  assert.equal(b.commit, git(dir, ['rev-parse', 'HEAD']), '基准提交必须就是 main 的 HEAD')
  assert.deepEqual(b.diffFiles, [])
})

test('GT-G25-DIFF-02 改框架源码 → packages/** 被计入；改组件不计入', () => {
  const dir = tempRepo('mixed')
  writeFileSync(join(dir, 'packages/a.ts'), 'export const a = 2\n')
  mkdirSync(join(dir, 'components/x'), { recursive: true })
  writeFileSync(join(dir, 'components/x/index.ts'), 'export {}\n')
  const b = computeGitBaseline(dir)
  // computeGitBaseline 输出已按字典序排序：'components/' 在 'packages/' 之前
  assert.deepEqual(b.diffFiles, ['components/x/index.ts', 'packages/a.ts'])
  assert.deepEqual(touchesPackages(b.diffFiles), ['packages/a.ts'])
})

/**
 * M4 骨架搬迁的核心回归：框架源码根收敛到 packages/ 一个前缀（引擎内核与 SDK 都在它下面）。
 * 只认 packages/：把整棵 src/ 算成框架源码会把组件库与脚本也算进去（那是换判据，不是收敛前缀）；
 * 反向也守住——src/engine/** 这类搬迁中的过渡前缀不再是框架源码根，多认一个前缀就是放宽判据。
 */
test('GT-G25-DIFF-05 只统计 packages/ 下的框架源码，排除组件、维护脚本和测试工具', () => {
  const dir = tempRepo('relocated')
  git(dir, ['checkout', '-q', '-b', 'feat'])
  for (const p of [
    'packages/engine/schema/src/publish.ts',
    'packages/sdk/api/src/index.ts',
    'components/shots/x/src/index.ts',
    'scripts/docs/docs-check.mjs',
    'tests/helpers/seek-samples.mjs'
  ]) {
    mkdirSync(join(dir, p.split('/').slice(0, -1).join('/')), { recursive: true })
    writeFileSync(join(dir, p), 'export {}\n')
  }
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-qm', 'relocated'])
  const b = computeGitBaseline(dir)
  assert.deepEqual(
    touchesPackages(b.diffFiles),
    ['packages/engine/schema/src/publish.ts', 'packages/sdk/api/src/index.ts'],
    '新树里只有 packages/** 是框架源码'
  )
  // 更早的基准（M1 前引擎直接放在 packages/<pkg>/）：同一个前缀，同样命中
  assert.deepEqual(touchesPackages(['packages/gates/src/index.ts']), ['packages/gates/src/index.ts'])
  assert.deepEqual(touchesPackages(['components/shots/x/src/index.ts', 'scripts/schema/gen-schema.mjs']), [])
  // 反向证据：收敛后不再认搬迁中的过渡前缀，多认一个前缀 = 放宽判据
  assert.deepEqual(
    touchesPackages(['src/engine/schema/src/publish.ts', 'src/sdk/api/src/index.ts']),
    [],
    'src/engine/** 与 src/sdk/** 已不再是框架源码根'
  )
})

test('GT-G25-DIFF-03 未跟踪的新文件也要计入（新增 packages 文件不能漏）', () => {
  const dir = tempRepo('untracked')
  writeFileSync(join(dir, 'packages/b.ts'), 'export const b = 1\n')
  const b = computeGitBaseline(dir)
  assert.ok(b.diffFiles.includes('packages/b.ts'), JSON.stringify(b.diffFiles))
})

test('被 .gitignore 排除的产物不计入 diff（out/ 不污染判据）', () => {
  const dir = tempRepo('ignored')
  writeFileSync(join(dir, 'out/tmp.ts'), 'junk\n')
  const b = computeGitBaseline(dir)
  assert.deepEqual(b.diffFiles, [])
})

test('GT-G27-01 lockfile 是否变更可从同一份 diff 推出', () => {
  const dir = tempRepo('lock')
  assert.equal(touchesLockfile(computeGitBaseline(dir).diffFiles), false)
  writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3,"x":1}\n')
  assert.equal(touchesLockfile(computeGitBaseline(dir).diffFiles), true)
})

/**
 * 2026-12-08 换基准后的核心回归：基准是 main 的 HEAD，不是 HEAD。
 * 分支上已经提交（工作树里看不见）的改动必须仍然被算出来——否则「提交一次就消音」，
 * 正是旧标签机制「标签打在里程碑提交上 → diff 恒 0」那类空转。判据文本未改。
 */
test('GT-G25-DIFF-04 分支上已提交的改动仍计入（基准是 main，不是 HEAD）', () => {
  const dir = tempRepo('branch')
  git(dir, ['checkout', '-q', '-b', 'feat'])
  writeFileSync(join(dir, 'packages/a.ts'), 'export const a = 2\n')
  git(dir, ['commit', '-qam', 'framework change'])
  assert.equal(git(dir, ['rev-parse', 'HEAD']) === git(dir, ['rev-parse', 'main']), false)
  const b = computeGitBaseline(dir)
  assert.equal(b.ref, 'main')
  assert.deepEqual(b.diffFiles, ['packages/a.ts'], '已提交的改动不能因为不在工作树里就消失')
  assert.deepEqual(touchesPackages(b.diffFiles), ['packages/a.ts'])
})

test('GR-G25-DIFF-04 分支只改组件 → 有 diff 但触及 packages/** 为 0', () => {
  const dir = tempRepo('branch-component')
  git(dir, ['checkout', '-q', '-b', 'feat'])
  mkdirSync(join(dir, 'components'), { recursive: true })
  writeFileSync(join(dir, 'components/x.ts'), 'export const x = 1\n')
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-qm', 'component only'])
  const b = computeGitBaseline(dir)
  assert.deepEqual(b.diffFiles, ['components/x.ts'])
  assert.deepEqual(touchesPackages(b.diffFiles), [])
})
