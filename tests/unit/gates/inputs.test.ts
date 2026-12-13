import { STAGE_GATE_IDS } from '@framegantry/gates'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 门禁卡与输入表的拥有者文档：doc/gates.md（§5 逐门规格、§2 输入表）
const dev = readFileSync(new URL('../../../doc/gates.md', import.meta.url), 'utf8')
const alias = JSON.parse(readFileSync(new URL('../../../src/tooling/data/input-alias.json', import.meta.url), 'utf8'))

function cardInputs() {
  const lines = dev.split('\n')
  const out = []
  let gate = null
  for (const line of lines) {
    const h = line.match(/^#### (G\d+)/)
    if (h) gate = h[1]
    if (gate && line.startsWith('| 输入 |')) {
      const tokens = []
      for (const m of line.matchAll(/`([^`]+)`/g)) tokens.push(m[1])
      out.push({ gate, tokens })
    }
  }
  return out
}

function tableRows() {
  const lines = dev.split('\n')
  const start = lines.findIndex((l) => l.startsWith('| 输入 | 等级 | 来源 |'))
  assert.ok(start > 0, 'doc/gates.md §2 输入表必须存在')
  let n = 0
  let i = start + 2
  while (i < lines.length && (lines[i] ?? '').startsWith('|')) {
    n++
    i++
  }
  return n
}

test('UT-GATE-07 gates §2 输入表完备性（缺行必须登记且写理由）', () => {
  const cards = cardInputs()
  assert.deepEqual(
    cards.map((c) => c.gate).sort(),
    [...new Set(Object.values(STAGE_GATE_IDS).flat())].sort(),
    '每个在役编号恰有一张门禁卡'
  )
  const rows = tableRows()
  assert.equal(rows, alias.rows, '§2.5 表行数变化必须同步别名表')

  const unresolved = []
  const usedRows = new Set()
  for (const { gate, tokens } of cards) {
    for (const t of tokens as string[]) {
      const idx = (alias.aliases as Record<string, number>)[t]
      if (typeof idx === 'number') {
        assert.ok(Number.isInteger(idx) && idx >= 0 && idx < rows, t)
        usedRows.add(idx)
        continue
      }
      if ((alias.knownGaps as Record<string, string>)[t]) continue
      unresolved.push(gate + ':' + t)
    }
  }
  assert.deepEqual(unresolved, [], '每个卡片输入要么映射到 §2.5 行，要么登记为缺行')

  for (const gap of Object.keys(alias.knownGaps)) {
    assert.ok(alias.knownGaps[gap].trim().length > 8, '缺行登记必须写清缺什么: ' + gap)
  }
  const gapCount = Object.keys(alias.knownGaps).length
  const readRows = usedRows.size
  console.log(
    '[UT-GATE-07] 卡片输入 token 已解析；gates §2 行被引用 ' +
      readRows +
      '/' +
      rows +
      '，仍缺 ' +
      gapCount +
      ' 类输入行'
  )
  assert.equal(gapCount, 0, '每个在役门禁输入都应有来源')
})
