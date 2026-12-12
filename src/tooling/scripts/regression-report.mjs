import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { checkRegressionReportShape } from '../../../packages/engine/schema/src/index.ts'

export function writeRegressionReport(dir, report) {
  const bytes = readFileSync('package-lock.json')
  assert.equal(
    report.evidence.lockfile,
    createHash('sha256').update(bytes).digest('hex'),
    'lockfile changed during regression'
  )
  const locks = JSON.parse(bytes).packages
  const direct = { ...locks[''].dependencies, ...locks[''].devDependencies }
  report.newDependencies = Object.keys(direct)
    .sort()
    .map((name) => {
      const { version, license } = locks['node_modules/' + name]
      assert.ok(version && license, name)
      return { name, version, license }
    })
  for (const key of ['sequentialRerender', 'seek', 'spec', 'validator']) assert.equal(report[key]?.status, 'pass', key)
  assert.equal(report.status, 'pass')
  assert.equal(checkRegressionReportShape(report).ok, true)
  const path = join(dir, 'regression-report.json')
  writeFileSync(path, JSON.stringify(report, null, 2) + '\n')
  renameSync(path, 'components/registry/regression-report.json')
}
