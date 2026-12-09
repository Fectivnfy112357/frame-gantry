#!/usr/bin/env node
/**
 * 文档用例编号审计（只读）。
 *
 * 为什么需要它：门禁卡的「用例」列长期混着两种东西——已经落地的测试编号，
 * 和只写在卡上的规格编号。二者长得一样，于是「docs 说 GT-G05-KIND，tests 里没有」
 * 这类幻影编号可以长期存在而不被发现（本块返工就是被它咬到）。
 *
 * 规则（三条，都是机械判定）：
 *   1) 文档里的 GT-/GR-/GN-/E2E- 编号必须能在 tests/ 或 tests/fixtures/ 里查到；
 *   2) 查不到的必须在 src/tooling/data/docs-case-gaps.json 登记并写理由（欠账清单，不是放行）；
 *   3) 登记项一旦有了测试（过期登记）、或文档不再引用（孤儿登记），一律失败。
 *
 * 用法：node src/tooling/scripts/docs-case-audit.mjs [--json]
 * 退出码：0 全部可解释；1 有未登记编号 / 过期登记 / 孤儿登记。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const DOCS = ['doc/gates.md', 'doc/development.md']
const GAPS_FILE = 'src/tooling/data/docs-case-gaps.json'
const RETIRED = ['GT-G22', 'GR-G22', 'GN-G22', 'GT-G24', 'GR-G24', 'GT-G26', 'GR-G26']

const canon = (id) =>
  id
    .split('-')
    .map((s) => (/^[0-9]+$/.test(s) ? String(Number(s)) : s))
    .join('-')

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'out' || n === '.git') continue
    const p = join(dir, n)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

/** 文档与语料两侧都展开 `..` 区间与 `a/b/c` 分支，否则会把写法差异误判成缺失。 */
export function idsIn(text) {
  const out = new Set()
  for (const m of text.matchAll(/(?:GT|GR|GN|E2E)-[A-Za-z0-9][A-Za-z0-9-]*[A-Za-z0-9]/g)) out.add(m[0])
  for (const m of text.matchAll(/((?:GT|GR|GN|E2E)-[A-Za-z0-9-]*?)(\d+)\.\.(\d+)/g)) {
    const base = m[1]
    const a = Number(m[2])
    const z = Number(m[3])
    const w = m[2].length
    for (let i = a; i <= z; i++) out.add(base + String(i).padStart(w, '0'))
  }
  for (const m of text.matchAll(/((?:GT|GR|GN|E2E)-[A-Za-z0-9-]*?\d)((?:\/[a-z])+)/g))
    for (const s of m[2].split('/').filter(Boolean)) out.add(m[1] + s)
  for (const m of text.matchAll(/(?:GT|GR)\/(?:GT|GR)-[A-Za-z0-9-]+/g)) for (const p of m[0].split('/')) out.add(p)
  return [...out].filter((id) => id.split('-').length > 2)
}

function main() {
  const json = process.argv.includes('--json')
  // --ignore-ledger：只看「有多少编号查不到测试」，用于改前改后对比，不改变判定口径
  const ignoreLedger = process.argv.includes('--ignore-ledger')
  const corpus = new Set()
  for (const f of [...walk(join(root, 'tests')), ...walk(join(root, 'tests', 'fixtures'))]) {
    for (const id of idsIn(readFileSync(f, 'utf8'))) corpus.add(canon(id))
  }

  const ledgerPath = join(root, GAPS_FILE)
  const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, 'utf8')) : { gaps: [] }
  const registered = new Map()
  const errors = []
  if (ignoreLedger) ledger.gaps = []
  for (const g of ledger.gaps ?? []) {
    const key = canon(g.id)
    if (registered.has(key)) errors.push({ kind: 'duplicate-registration', id: g.id })
    if (!String(g.why ?? '').trim()) errors.push({ kind: 'no-reason', id: g.id })
    registered.set(key, g)
  }

  const seen = new Set()
  let docIds = 0
  let implemented = 0
  for (const doc of DOCS) {
    if (!existsSync(join(root, doc))) continue
    readFileSync(join(root, doc), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        for (const id of idsIn(line)) {
          if (RETIRED.some((p) => id.startsWith(p))) continue
          docIds++
          seen.add(canon(id))
          if (corpus.has(canon(id))) {
            implemented++
            if (registered.has(canon(id))) errors.push({ kind: 'stale-registration', id, where: doc + ':' + (i + 1) })
            continue
          }
          if (!registered.has(canon(id))) errors.push({ kind: 'unregistered-id', id, where: doc + ':' + (i + 1) })
        }
      })
  }
  for (const [key, g] of registered) {
    if (!seen.has(key)) errors.push({ kind: 'orphan-registration', id: g.id })
  }

  const report = { docIds, implemented, registered: registered.size, errors }
  if (json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(
      '[docs:cases] 文档用例编号 ' + docIds + ' 处，已落地 ' + implemented + '，登记为规格项 ' + registered.size
    )
    for (const e of errors) console.log('[docs:cases] ' + e.kind + ' ' + e.id + (e.where ? ' @ ' + e.where : ''))
    if (errors.length === 0)
      console.log('[docs:cases] 通过：每个编号要么有测试，要么在 ' + GAPS_FILE + ' 里写清为什么没有')
  }
  process.exit(errors.length === 0 ? 0 : 1)
}

main()
