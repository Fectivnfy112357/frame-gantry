import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { prepareWorldField, type WorldFieldSpec } from '@framegantry/raster/browser'
import { mountedFields } from '../../../packages/engine/scene3d/src/environment/world-field.ts'

const plane: WorldFieldSpec = {
  id: 'slope',
  origin: [-4, 0, -2],
  basis: [
    [0, 0, 2],
    [1, 0, 0],
    [0, 1, 0]
  ],
  spacing: [2, 3, 1],
  size: [2, 2, 1],
  components: 1,
  unit: 'm',
  encoding: 'float32',
  space: 'world',
  outside: 'reject',
  interpolation: 'linear',
  location: 'vertex',
  times: [0, 2],
  values: [1, 3, 5, 7, 3, 5, 7, 9]
}
test('交换空间轴、负坐标与非均匀缩放的坡度场共用格点顺序，格心错位可观测', () => {
  const input = structuredClone(plane)
  const field = prepareWorldField(input)
  input.values = [0]
  assert.equal(field.sampleAt([-4, 8, -2], 0), 1)
  assert.equal(field.sampleAt([-2.5, 1, 0], 1), 5)
  assert.equal(field.sampleAt([-1, 0, 2], 2), 9)
  assert.throws(() => field.sampleAt([-5, 1, 0], 1))
  assert.throws(() => field.sampleAt([-4, 0, 0], 2.1))
  assert.equal(prepareWorldField({ ...plane, location: 'center' }).sampleAt([-2.5, 1, 0], 1), 2)
  assert.deepEqual([...field.textureAt(1).data], [2, 0, 0, 1, 4, 0, 0, 1, 6, 0, 0, 1, 8, 0, 0, 1])
  for (const patch of [
    { basis: undefined },
    { unit: 'm/s' },
    { values: Array(8).fill(null) },
    { values: Array(8).fill(Number.MAX_VALUE) },
    { spacing: [0, 1, 1] },
    { times: [0, 0] }
  ])
    assert.throws(() => prepareWorldField({ ...plane, ...patch } as WorldFieldSpec))
})
test('反向涡流用三分量线性采样，上传纹理禁颜色转换、复用缓冲并服从释放', () => {
  const field = mountedFields(T, () => {})({
    ...plane,
    origin: [-1, -1, 0],
    basis: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1]
    ],
    spacing: [2, 2, 1],
    components: 3,
    unit: 'm/s',
    values: [1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1, -1, 0]
  })
  assert.deepEqual(field.sampleAt([1, 0, 0], 0), [0, 1, 0])
  assert.deepEqual(field.sampleAt([1, 0, 0], 1), [0, 0, 0])
  assert.deepEqual(field.sampleAt([1, 0, 0], 2), [0, -1, 0])
  const texture = field.uploadAt(0)
  assert.ok(texture.isData3DTexture)
  assert.equal(field.uploadAt(2), texture)
  assert.equal(texture.colorSpace, T.NoColorSpace)
  assert.deepEqual([...texture.image.data.slice(0, 4)], [-1, 1, 0, 1])
  texture.colorSpace = T.SRGBColorSpace
  assert.throws(() => field.uploadAt(0))
  texture.dispose()
  texture.dispose()
  assert.throws(() => field.uploadAt(0))
})
