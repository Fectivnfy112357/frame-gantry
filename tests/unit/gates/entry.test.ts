import test from 'node:test'
import assert from 'node:assert/strict'
import { gatesForEntry } from '@framegantry/gates'

test('UT-GATE-ENTRY-01 entry 映射保持既定 gate 集合与顺序', () => {
  assert.deepEqual(gatesForEntry('declare'), ['G1', 'G2', 'G3'])
  assert.deepEqual(gatesForEntry('preflight'), ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G9', 'G10', 'G11'])
  assert.deepEqual(gatesForEntry('probe'), ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G9', 'G10', 'G11'])
  assert.deepEqual(gatesForEntry('render'), [
    'G1',
    'G2',
    'G3',
    'G4',
    'G5',
    'G6',
    'G7',
    'G8',
    'G9',
    'G10',
    'G11',
    'G12',
    'G14',
    'G15'
  ])
  assert.deepEqual(gatesForEntry('full'), [
    'G1',
    'G2',
    'G3',
    'G4',
    'G5',
    'G6',
    'G7',
    'G8',
    'G9',
    'G10',
    'G11',
    'G12',
    'G14',
    'G15',
    'G17',
    'G18',
    'G19',
    'G20',
    'G21',
    'G23',
    'G25',
    'G27',
    'G28',
    'G29',
    'G30',
    'G31'
  ])
  for (const entry of ['declare', 'preflight', 'probe', 'render', 'full'] as const) {
    const ids = gatesForEntry(entry)
    assert.equal(new Set(ids).size, ids.length)
    assert.ok(!ids.some((id) => id === 'G22' || id === 'G24' || id === 'G26'))
  }
})
