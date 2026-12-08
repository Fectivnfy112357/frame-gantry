import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_THRESHOLDS } from '@render-sdk/schema'
import { effectiveOrDefault, colorDecision } from '@render-sdk/gates/thresholds-policy'

const root = new URL('../../../', import.meta.url).pathname

function tsFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...tsFiles(p))
    else if (e.name.endsWith('.ts')) out.push(p)
  }
  return out
}

test('UT-SCHEMA-12 §2.6 的阈值不得以字面量散落在 gates/validator', () => {
  const literals = ['45000', '15000', '0.15', '0.02', '4800', '0.9', '2160']
  const offenders: string[] = []
  for (const dir of ['packages/gates/src', 'packages/validator/src']) {
    for (const f of tsFiles(join(root, dir))) {
      if (f.endsWith('thresholds-policy.ts')) continue
      const text = readFileSync(f, 'utf8')
      for (const lit of literals) {
        if (new RegExp('(^|[^0-9.])' + lit.replace('.', '\\.') + '([^0-9]|$)').test(text)) {
          offenders.push(f.replace(root, '') + ' ~ ' + lit)
        }
      }
    }
  }
  assert.deepEqual(offenders, [], '阈值只能来自 thresholds-policy / schema 的 DEFAULT_THRESHOLDS')
})

test('UT-SCHEMA-12b 默认值全部在表内且 D3 项保持 needs-threshold', () => {
  for (const [k, v] of Object.entries(DEFAULT_THRESHOLDS)) {
    assert.ok(v === null || typeof v === 'number' || typeof v === 'string', k)
  }
  assert.equal(effectiveOrDefault('lufs').status, 'needs-threshold', 'LUFS 无正式值')
  assert.equal(effectiveOrDefault('truePeakDbtp').status, 'needs-threshold', 'TP 无正式值')
  assert.equal(colorDecision('ramp').status, 'needs-threshold')
  assert.equal(colorDecision('palette').status, 'needs-threshold')
  assert.equal(colorDecision('effect').status, 'needs-threshold')
  assert.equal(colorDecision('solid').status, 'ok')
  assert.equal(effectiveOrDefault('stallGapMs').value, 45000)
  assert.equal(effectiveOrDefault('readinessTimeoutMs').value, 15000)
})
