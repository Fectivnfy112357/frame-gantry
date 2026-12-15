import test from 'node:test'
import assert from 'node:assert/strict'
import { createMaskRegistry } from '@framegantry/scene3d'

test('静态遮罩仅改变声明表面，缺失和跨实例访问不静默回退', () => {
  const masks = createMaskRegistry('shotA')
  const owner = { instancePath: 'shotA', objectId: 'deck', resultName: 'rain' }
  const frame = {
    origin: [0, 0, 0] as [number, number, number],
    space: 'world-xz' as const,
    axis: 'y-up' as const,
    units: 'm' as const,
    transformOwner: 'surface' as const
  }
  masks.registerStatic({ owner, surfaceId: 'deck-top', key: 'wear', frame }, (world) => (world[0] < 2 ? 1 : 0))
  assert.equal(masks.apply('deck', 'deck-top', 'wear', [1, 0, 1], 1, 0.8, 0.2), 0.2)
  assert.equal(masks.apply('deck', 'deck-top', 'wear', [3, 0, 1], 1, 0.8, 0.2), 0.8)
  assert.throws(() => masks.apply('other', 'deck-top', 'wear', [1, 0, 1], 1, 0.8, 0.2), /E_MASK_MISSING/)
  assert.throws(
    () =>
      masks.registerStatic(
        { owner: { ...owner, instancePath: 'shotB' }, surfaceId: 'deck-top', key: 'wear', frame },
        () => 1
      ),
    /E_MASK_SCOPE/
  )
})
