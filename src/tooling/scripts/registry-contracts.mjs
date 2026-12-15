import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--components' || !args[1]))
  throw new Error('E_CONTRACT_SELECTION: expected --components id,id')
const selected = args.length ? args[1].split(',') : null
const registry = JSON.parse(readFileSync('components/registry/index.json', 'utf8')).entries
const identities = new Map(registry.map((entry) => [entry.id, entry.version]))
if (selected && (new Set(selected).size !== selected.length || selected.some((id) => !identities.has(id))))
  throw new Error('E_CONTRACT_SELECTION: unknown or duplicate component')
const existing = selected ? JSON.parse(readFileSync('components/registry/contract-tests.json', 'utf8')) : null
if (
  existing &&
  (existing.length !== registry.length ||
    new Set(existing.map((entry) => entry.componentId)).size !== registry.length ||
    existing.some((entry) => identities.get(entry.componentId) !== entry.version))
)
  throw new Error('E_CONTRACT_SELECTION: existing report does not cover the current registry')
mkdirSync('out', { recursive: true })
const dir = mkdtempSync('out/component-contracts-')
const report = join(dir, 'contract-tests.json')
try {
  execFileSync(process.execPath, ['--test', 'tests/gates/assembly-matrix.test.ts'], {
    stdio: 'inherit',
    env: { ...process.env, FG_CONTRACT_REPORT: report, FG_CONTRACT_ONLY: selected ? selected.join(',') : '' }
  })
  if (selected) {
    const fresh = JSON.parse(readFileSync(report, 'utf8'))
    if (
      fresh.length !== selected.length ||
      new Set(fresh.map((entry) => entry.componentId)).size !== selected.length ||
      fresh.some(
        (entry) => !selected.includes(entry.componentId) || identities.get(entry.componentId) !== entry.version
      )
    )
      throw new Error('E_CONTRACT_SELECTION: incomplete replacement report')
    const replacements = new Map(fresh.map((entry) => [entry.componentId, entry]))
    const merged = existing.map((entry) => replacements.get(entry.componentId) ?? entry)
    writeFileSync(report, JSON.stringify(merged, null, 2) + '\n')
  }
  renameSync(report, 'components/registry/contract-tests.json')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
