import test from 'node:test'
import assert from 'node:assert/strict'
import { activeGateIds, STAGE_GATE_IDS, allRegistered } from '@framegantry/gates'
import { registerAllGates } from '@framegantry/gates/all'
test('UT-GATE-ENTRY-01 注册的执行阶段、编号和发布清单一致', () => {
  registerAllGates()
  assert.deepEqual(activeGateIds(), [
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
  for (const [stage, ids] of Object.entries(STAGE_GATE_IDS)) {
    const registered = allRegistered().filter((g) => g.stage === stage)
    assert.deepEqual([...new Set(registered.map((g) => g.id))].sort(), [...ids].sort(), stage)
  }
})
