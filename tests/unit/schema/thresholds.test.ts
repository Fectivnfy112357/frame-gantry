import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import { effectiveOrDefault, colorDecision } from '@framegantry/gates/thresholds-policy'

const root = fileURLToPath(new URL('../../../', import.meta.url))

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
  for (const dir of ['src/engine/gates/src', 'src/engine/validator/src']) {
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
  // §10.2：effect 不判色差（复用黑场亮度默认值判「区域里有没有内容」），notJudged 由作者给理由。
  // 这两条不再走 needs-threshold —— 旧口径「效果区 = 缺阈值」已随判据变更失效。
  assert.equal(colorDecision('effect').status, 'ok')
  assert.equal(colorDecision('notJudged').status, 'ok')
  assert.equal(colorDecision('solid').status, 'ok')
  assert.equal(effectiveOrDefault('stallGapMs').value, 45000)
  assert.equal(effectiveOrDefault('readinessTimeoutMs').value, 15000)
})
