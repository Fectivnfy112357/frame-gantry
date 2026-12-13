import test from 'node:test'
import assert from 'node:assert/strict'
import { renderFixture } from '../helpers/assembly.ts'
import { themeUsageGate } from '../../packages/engine/gates/src/mid/theme-usage.ts'
for (const [id, name, rule, status] of [
  ['GT-G03-08', 'fx-theme-rogue', 'G3/THEME-UNAUTHORIZED-READ', 'block'],
  ['GR-G03-03', 'valid-open', 'G3/THEME-GUARD-OK', 'pass']
] as const) {
  test(id + ' ' + name, async () => {
    const { plan, result } = await renderFixture(name)
    const vs = await themeUsageGate.run({ plan, themeViolations: result.first.themeViolations } as never)
    const hit = vs.find((v) => v.ruleId === rule)
    assert.equal(hit?.status, status, JSON.stringify(vs))
    if (status === 'block') assert.match(String(hit?.current), /color\.accent/)
  })
}
