import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
mkdirSync('out', { recursive: true })
const dir = mkdtempSync('out/component-contracts-')
const report = join(dir, 'contract-tests.json')
try {
  execFileSync(process.execPath, ['--test', 'tests/gates/assembly-matrix.test.ts'], {
    stdio: 'inherit',
    env: { ...process.env, FG_CONTRACT_REPORT: report }
  })
  renameSync(report, 'components/registry/contract-tests.json')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
