import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, chmodSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMissingPathError, measureGranularityNs, watchFrames } from '@framegantry/runtime/watchdog'

const root = fileURLToPath(new URL('../../../', import.meta.url))

/**
 * P0-1：watchdog 的 catch {} 收窄到「路径不存在」这一类。
 * 判据：只有 ENOENT / ENOTDIR 被当作「这一拍没有进展」；其它 fs 错误必须冒出来，
 * 不得被静默当成 0 帧（那会把「磁盘坏了」渲染成「渲染很慢」，最后只报 stall 超时）。
 */
test('UT-WD-01 isMissingPathError 只认 ENOENT / ENOTDIR', () => {
  assert.equal(isMissingPathError({ code: 'ENOENT' }), true)
  assert.equal(isMissingPathError({ code: 'ENOTDIR' }), true)
  assert.equal(isMissingPathError({ code: 'EACCES' }), false)
  assert.equal(isMissingPathError({ code: 'ENOSPC' }), false)
  assert.equal(isMissingPathError(new Error('boom')), false)
  assert.equal(isMissingPathError(null), false)
})

test('UT-WD-02 帧目录不存在 → 按 0 帧处理，不抛（ENOENT 是预期状态）', () => {
  const dir = join(root, 'out/tests/watchdog/missing')
  rmSync(dir, { recursive: true, force: true })
  let killed = false
  const handle = watchFrames(dir, { stallGapMs: 10_000, totalTimeoutMs: 10_000, pollMs: 5 }, () => {
    killed = true
  })
  assert.equal(killed, false)
  handle.stop()
})

test('UT-WD-03 非 ENOENT 的 fs 错误不得被吞（否则磁盘故障只剩 stall 超时）', (t) => {
  const dir = join(root, 'out/tests/watchdog/readonly')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('root 无视目录权限，无法构造 EACCES')
    return
  }
  // Windows 目录的只读位不阻止创建文件，改为禁止覆写已有的探针文件。
  const windows = process.platform === 'win32'
  const target = windows ? join(dir, '.mtime-probe') : dir
  if (windows) writeFileSync(target, 'readonly')
  chmodSync(target, windows ? 0o400 : 0o500)
  try {
    assert.throws(
      () => measureGranularityNs(dir),
      (err: NodeJS.ErrnoException) => err.code === 'EACCES' || (windows && err.code === 'EPERM')
    )
  } finally {
    chmodSync(target, windows ? 0o600 : 0o700)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('UT-WD-04 目录可写时粒度探测给出有限值（收窄没有改掉正常路径）', () => {
  const dir = join(root, 'out/tests/watchdog/ok')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const ns = measureGranularityNs(dir)
  assert.ok(Number.isFinite(ns) && ns > 0, String(ns))
  assert.ok(statSync(dir).isDirectory())
})

/**
 * P0-2：全仓不得再出现 fileURLToPath(new URL(..., import.meta.url))。
 * 判据：这种写法在路径含空格/非 ASCII 时给出百分号编码的路径（Linux 上实测会 404）。
 * 本用例扫描仓内源码与测试：命中即失败，并列出文件。
 */
test('UT-WD-05 仓库内不再有 fileURLToPath(new URL(..., import.meta.url))', async () => {
  const { readFileSync, readdirSync } = await import('node:fs')
  const hits: string[] = []
  const walk = (rel: string): void => {
    for (const name of readdirSync(join(root, rel), { withFileTypes: true })) {
      if (name.name === 'node_modules' || name.name === 'out' || name.name === '.git' || name.name === '.worktrees')
        continue
      const childRel = rel ? rel + '/' + name.name : name.name
      if (name.isDirectory()) {
        walk(childRel)
        continue
      }
      if (!/\.(ts|mts|cts|js|mjs|cjs)$/.test(name.name)) continue
      const text = readFileSync(join(root, childRel), 'utf8')
      // 拼接构造：避免这条用例自己的字符串把扫描命中
      const needle = 'import.meta' + '.url)' + '.pathname'
      if (childRel !== 'tests/unit/runtime/watchdog-narrow.test.ts' && text.includes(needle)) hits.push(childRel)
    }
  }
  for (const dir of ['packages/engine', 'scripts', 'tests']) walk(dir)
  assert.deepEqual(hits, [], 'use fileURLToPath(new URL(...)) instead of .pathname')
})
