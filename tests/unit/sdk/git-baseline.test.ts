import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { computeGitBaseline, expectedBaselineTag, touchesLockfile, touchesPackages } from '../../../packages/sdk/src/git-baseline.ts'

const root = new URL('../../../', import.meta.url).pathname

function git(cwd: string, args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

function tempRepo(name: string, opts: { tag?: string | null } = {}) {
  const dir = join(root, 'out/gates/git-baseline', name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'packages'), { recursive: true })
  mkdirSync(join(dir, 'out'), { recursive: true })
  writeFileSync(join(dir, '.gitignore'), 'out/\n')
  writeFileSync(join(dir, 'packages/a.ts'), 'export const a = 1\n')
  writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3}\n')
  git(dir, ['init', '-q', '-b', 'main'])
  git(dir, ['config', 'user.name', 't'])
  git(dir, ['config', 'user.email', 't@t'])
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-q', '-m', 'init'])
  if (opts.tag !== null) git(dir, ['tag', '-a', opts.tag ?? expectedBaselineTag(), '-m', 'baseline'])
  return dir
}

test('expectedBaselineTag 按文档形式 baseline/<major>.<minor>', () => {
  assert.equal(expectedBaselineTag('0.1.0'), 'baseline/0.1')
  assert.equal(expectedBaselineTag('1.4.9'), 'baseline/1.4')
})

test('GT-G25-DIFF-01 没有基线标签 → available=false，不得当成「0 个改动」', () => {
  const dir = tempRepo('no-tag', { tag: null })
  const b = computeGitBaseline(dir)
  assert.equal(b.available, false)
  assert.match(b.reason ?? '', /not found/)
})

test('GR-G25-DIFF-01 基线后无改动 → available=true 且 diffFiles 为空', () => {
  const dir = tempRepo('clean')
  const b = computeGitBaseline(dir)
  assert.equal(b.available, true)
  assert.equal(b.tag, 'baseline/0.1')
  assert.deepEqual(b.diffFiles, [])
})

test('GT-G25-DIFF-02 改框架源码 → packages/** 被计入；改组件不计入', () => {
  const dir = tempRepo('mixed')
  writeFileSync(join(dir, 'packages/a.ts'), 'export const a = 2\n')
  mkdirSync(join(dir, 'components/x'), { recursive: true })
  writeFileSync(join(dir, 'components/x/index.ts'), 'export {}\n')
  const b = computeGitBaseline(dir)
  assert.deepEqual(b.diffFiles, ['components/x/index.ts', 'packages/a.ts'])
  assert.deepEqual(touchesPackages(b.diffFiles), ['packages/a.ts'])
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
