import { STAGE_GATE_IDS } from '@framegantry/gates'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const root = new URL('../../../doc/quality/', import.meta.url)
const read = (file: string) => readFileSync(new URL(file, root), 'utf8')

test('UT-GATE-07 每个在役检查都有独立说明、实现链接与可定位的证据来源', () => {
  const table = read('evidence.md').split('| 证据 | 取值来源 | 复核方式 |')[1]
  assert.ok(table, '缺少证据来源表')
  const sources = new Set<string>()
  for (const line of table.split('\n').filter((l) => l.startsWith('| '))) {
    const [name, origin, method] = line
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim())
    assert.ok(name && origin && method, line)
    assert.ok(!sources.has(name), name)
    sources.add(name)
  }
  const used = new Set<string>()
  const documented: string[] = []
  const actual: string[] = []
  for (const file of readdirSync(root).filter((f) => f.endsWith('.md') && f !== 'evidence.md')) {
    for (const card of read(file).split(/^## /m).slice(1)) {
      const inputs = card.match(/^依据为(.+)。$/m)?.[1]
      assert.ok(inputs, card)
      for (const name of inputs.split('、')) {
        assert.ok(sources.has(name), name)
        used.add(name)
      }
      const rules = new Set<string>()
      for (const link of card.matchAll(/\]\((\.\.\/\.\.\/packages\/engine\/gates\/src\/[^)]+\.ts)\)/g)) {
        const path = link[1]!
        const code = read(path)
        const id = code.match(/\bid: '(G\d+)'/)?.[1]
        assert.ok(id, path)
        rules.add(id)
        actual.push(path.split('/src/')[1]!)
      }
      assert.equal(rules.size, 1, card)
      documented.push(...rules)
    }
  }
  const modules = Array.from(
    read('../../packages/engine/gates/src/all.ts').matchAll(/from '\.\/([^']+\/[^']+\.ts)'/g),
    (m) => m[1]!
  )
  assert.deepEqual(actual.sort(), modules.sort())
  assert.deepEqual(documented.sort(), [...new Set(Object.values(STAGE_GATE_IDS).flat())].sort())
  assert.deepEqual(used, sources)
})
