import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const DOCS = walk(join(root, 'doc'))
  .filter((p) => p.endsWith('.md'))
  .map((p) => relative(root, p))
DOCS.push(
  'AGENTS.md',
  ...walk(join(root, 'tests/fixtures'))
    .filter((p) => p.endsWith('.md'))
    .map((p) => relative(root, p)),
  ...walk(join(root, 'packages/sdk/api/docs'))
    .filter((p) => p.endsWith('.md'))
    .map((p) => relative(root, p))
)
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
  for (const f of walk(join(root, 'tests')).filter((f) => /\.(?:ts|mjs|json)$/.test(f))) {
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

  // 迁移到业务目录后仍逐项保护既有回归场景，避免删掉用例时丢失覆盖。
  const scenarios = JSON.parse(readFileSync(join(root, 'src/tooling/data/regression-cases.json'), 'utf8'))
  for (const [topic, ids] of Object.entries(scenarios)) {
    if (!ids.length) errors.push({ kind: 'empty-topic', id: topic })
    for (const id of ids) if (!corpus.has(canon(id))) errors.push({ kind: 'missing-regression', id, where: topic })
  }
  if (!json)
    console.log(
      '[docs:cases] 回归场景 ' +
        Object.values(scenarios).flat().length +
        ' 项，主题 ' +
        Object.keys(scenarios).length +
        ' 个'
    )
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
      '[docs:cases] 正文中的额外测试引用 ' + docIds + ' 处，已落地 ' + implemented + '，登记为规格项 ' + registered.size
    )
    for (const e of errors) console.log('[docs:cases] ' + e.kind + ' ' + e.id + (e.where ? ' @ ' + e.where : ''))
    if (errors.length === 0)
      console.log('[docs:cases] 通过：每个编号要么有测试，要么在 ' + GAPS_FILE + ' 里写清为什么没有')
  }
  process.exit(errors.length === 0 ? 0 : 1)
}

main()
