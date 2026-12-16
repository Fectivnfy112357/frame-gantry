import assert from 'node:assert/strict'
import test from 'node:test'
import { sectionTemplate } from '../../../packages/engine/authoring/src/geometry/part-template.ts'
import { solvePartPattern } from '../../../packages/engine/authoring/src/geometry/part-pattern.ts'

test('改变一个截面不淘汰无关模板，尺寸、弯曲、偏置、遮罩带和端帽各自使模板失效', () => {
  const segment = {
    profile: [
      [0.46, 0.6],
      [0.9, 0.87],
      [0.34, 0.4]
    ] as [number, number][],
    profileBias: 0,
    smooth: true,
    shoulder: 25,
    bend: 0,
    widthScale: 6,
    stripe: 0,
    capExtent: 0
  }
  const bent = { ...segment, bend: -0.5 }
  const old = sectionTemplate(segment)
  const unrelated = sectionTemplate(bent)
  assert.equal(sectionTemplate(structuredClone(segment)), old)
  for (const input of [
    { ...segment, profile: [[0.56, 0.6], ...segment.profile.slice(1)] as [number, number][] },
    { ...segment, widthScale: 7 },
    { ...segment, profileBias: 0.2 },
    { ...segment, stripe: 0.15 },
    { ...segment, capExtent: 1 },
    { ...segment, shoulder: 34 },
    { ...segment, spinePoints: [0, 0.19, 0.23] }
  ]) {
    const changed = sectionTemplate(input)
    assert.notEqual(changed, old)
    assert.notDeepEqual(changed.outline, old.outline)
    assert.equal(sectionTemplate(bent), unrelated)
  }
  assert.equal(sectionTemplate(segment), old)
  assert.ok(Object.isFrozen(old.outline[0]!.contour[0]!))
  assert.ok(Object.isFrozen(old.sections[0]!))
})

test('画幅上的根位置和材质独立求值，改返回的轮廓不会污染同一模板的其他读者', () => {
  const viewport = { width: 140, height: 100, seed: 123 }
  const identity = { count: 2, finish: 'relief', profile: [0.4, 0.8, 0.5], bend: -0.3 }
  const first = solvePartPattern(identity, viewport)
  const fresh = structuredClone(first)
  first[0]!.contours[0]!.points[0]![0] = 123456
  assert.deepEqual(solvePartPattern(identity, viewport), fresh)
  const second = solvePartPattern({ ...identity, centerX: 0.75, reliefStrength: 0.7 }, viewport)
  assert.equal(second[0]!.root.x - fresh[0]!.root.x, 35)
  assert.equal(second[0]!.relief?.reliefStrength, 0.7)
  assert.deepEqual(second[0]!.relief?.sections, fresh[0]!.relief?.sections)
})
