import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareParts, type PartNode } from '../../../packages/engine/authoring/src/figure/parts.ts'

const pivot = { x: 0, y: 0 }
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9)
const wing: PartNode = {
  id: 'wing',
  parent: null,
  pivot,
  restAngle: 0,
  length: 2,
  surfaceSamples: 12,
  hinge: (t) => Math.PI * Math.sin(2 * Math.PI * t),
  bend: (_s, t) => (Math.PI / 4) * Math.sin(2 * Math.PI * t),
  delaySeconds: 0.25
}

test('rigid local hinges hold length and drive a child without depending on declaration order', () => {
  const base: PartNode = { ...wing, bend: undefined, hinge: () => Math.PI / 2 }
  const tip: PartNode = { id: 'tip', parent: 'wing', pivot: { x: 2, y: 0 }, restAngle: 0, length: 1 }
  const [a, b] = [prepareParts([base, tip]), prepareParts([tip, base])]
  const sample = a(0.3).get('tip')!
  const independent = b(0.3).get('tip')!
  assert.deepEqual(sample.transform, independent.transform)
  near(sample.transform[4], 0)
  near(sample.transform[5], 2)
  const p = sample.point(1, 0)
  near(p.x, 0)
  near(p.y, 3)
  near(Math.hypot(p.x - sample.transform[4], p.y - sample.transform[5]), 1)
})

test('a bend-only flexible strip carries a delayed moving attachment with stable local coordinates', () => {
  const root: PartNode = { ...wing, hinge: undefined }
  const carry: PartNode = {
    id: 'mark',
    parent: root.id,
    attachAt: 0.8,
    pivot: { x: 0, y: 0.11 },
    restAngle: 0,
    length: 0.1
  }
  const at = prepareParts([carry, root])
  const noDelay = prepareParts([{ ...root, delaySeconds: 0 }, carry])
  const n = at(0.25)
  const rootPart = n.get('wing')!
  const mark = n.get('mark')!
  const p = rootPart.point(0.8, 0.11)
  near(mark.transform[4], p.x)
  near(mark.transform[5], p.y)
  assert.ok(rootPart.point(1, 0).y < noDelay(0.25).get('wing')!.point(1, 0).y)
  const again = at(1.25).get('mark')!.transform
  mark.transform.forEach((value, i) => near(value, again[i]!))
  const a = at(6 / 24)
    .get('wing')!
    .point(0.7, 0.15)
  const b = at(15 / 60)
    .get('wing')!
    .point(0.7, 0.15)
  assert.deepEqual(a, b)
  assert.deepEqual(Object.keys(rootPart).sort(), ['point', 'transform'])
})

test('invalid structure and true flips are refused rather than reinterpreted as planar transforms', () => {
  assert.throws(() => prepareParts([{ ...wing, parent: wing.id }]), /wing.*cycle/)
  assert.throws(() => prepareParts([wing, wing]), /wing.*duplicate/)
  assert.throws(() => prepareParts([{ ...wing, parent: 'missing' }]), /wing.*missing/)
  assert.throws(() => prepareParts([{ ...wing, pivot: { x: Infinity, y: 0 } }]), /wing.*invalid/)
  assert.throws(() => prepareParts([{ ...wing, representation: 'two-sided' }]), /wing.*thin surface/)
})

test('off-axis outlines and child attachments stay continuous at a bend segment boundary', () => {
  const parent: PartNode = {
    ...wing,
    hinge: undefined,
    length: 2,
    surfaceSamples: 4,
    delaySeconds: 0,
    bend: (s) => (Math.PI * s) / 2
  }
  const read = (s: number) => {
    const child: PartNode = {
      id: 'offset',
      parent: parent.id,
      pivot: { x: 0, y: 0.4 },
      restAngle: 0,
      length: 1,
      attachAt: s
    }
    const output = prepareParts([child, parent])(0)
    const p = output.get(parent.id)!.point(s, 0.4)
    const c = output.get(child.id)!.transform
    near(p.x, c[4])
    near(p.y, c[5])
    return { p, angle: Math.atan2(c[1], c[0]) }
  }
  for (const seam of [0.25, 0.5, 0.75]) {
    const left = read(seam - 1e-7)
    const right = read(seam + 1e-7)
    const at = read(seam)
    for (const side of [left, right]) {
      assert.ok(Math.hypot(side.p.x - at.p.x, side.p.y - at.p.y) < 1e-6)
      assert.ok(Math.abs(side.angle - at.angle) < 1e-6)
    }
  }
})

test('joint children ignore parent bend unless explicitly attached to the deformed strip', () => {
  const parent: PartNode = { ...wing, hinge: () => Math.PI / 2, bend: () => Math.PI / 2 }
  const child: PartNode = {
    id: 'joint-child',
    parent: parent.id,
    pivot: { x: 1, y: 0 },
    restAngle: 0,
    length: 1
  }
  const stripChild: PartNode = { ...child, id: 'strip-child', pivot: { x: 0, y: 0.4 }, attachAt: 0 }
  const at = prepareParts([stripChild, child, parent])(0.5)
  const joint = at.get(child.id)!
  near(joint.transform[4], 0)
  near(joint.transform[5], 1)
  near(joint.point(1, 0).y, 2)
  const strip = at.get(stripChild.id)!
  const expected = at.get(parent.id)!.point(0, 0.4)
  near(strip.transform[4], expected.x)
  near(strip.transform[5], expected.y)
  near(strip.point(1, 0).x, expected.x - 1)
})
