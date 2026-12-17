import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveDomainBindings } from '../../packages/engine/compiler/src/bindings.ts'
import {
  bindSceneObjectLifetime,
  createSceneBindings,
  bindSkeletonBone
} from '../../packages/engine/scene3d/src/bindings.ts'
import * as THREE from 'three'

const ref = { instancePath: 'shot/actor', objectId: 'actor', resultName: 'screen' }
const producer = {
  ref,
  instanceStartSeconds: 0.25,
  kind: 'screenProjection' as const,
  space: 'screen' as const,
  window: { fromSeconds: 1, toSeconds: 3 },
  dependencies: [],
  sample: (seconds: number) => ({
    objectId: 'actor',
    resultName: 'screen',
    viewId: 'main',
    seconds,
    point: [10, 20] as [number, number],
    edgeDirection: null,
    viewport: { width: 100, height: 100 },
    depth: 2,
    clip: 'inside' as const,
    visibility: { kind: 'unknown' as const, reason: 'no-occluder-set' as const }
  })
}
const consumer = {
  instancePath: 'hud',
  name: 'label',
  ref,
  kind: 'screenProjection' as const,
  space: 'screen' as const,
  window: { fromSeconds: 1, toSeconds: 3 },
  required: true
}

test('跨实例引用按三段身份读取同秒只读输出，缺失与类型不符各自拒绝', () => {
  const bindings = resolveDomainBindings([producer], [consumer])
  const value = bindings.read('hud', 'label', 1.5)
  assert.ok(value && 'seconds' in value)
  assert.equal(value.seconds, 1.25)
  assert.deepEqual(value.point, [10, 20])
  assert.throws(() => bindings.read('hud', 'label', 3), /E_DOMAIN_TIME.*hud.*shot/)
  assert.throws(() => resolveDomainBindings([], [consumer]), /E_DOMAIN_MISSING.*hud.*shot/)
  assert.throws(
    () => resolveDomainBindings([{ ...producer, kind: 'attachPoint', space: 'local' }], [consumer]),
    /E_DOMAIN_KIND.*hud.*shot/
  )
  assert.throws(() => resolveDomainBindings([producer, producer], [consumer]), /E_DOMAIN_DUPLICATE.*shot/)
})

test('同次采样共享只读投影，可选标注在来源窗口外隐藏，必需结果说明缺席时刻', () => {
  let reads = 0
  const narrow = {
    ...producer,
    window: { fromSeconds: 1.5, toSeconds: 2.5 },
    sample: (s: number) => {
      reads++
      return producer.sample(s)
    }
  }
  const overlay = { ...consumer, required: false }
  const bindings = resolveDomainBindings([narrow], [overlay, { ...overlay, name: 'second' }])
  assert.equal(bindings.read('hud', 'label', 1), null)
  assert.equal(bindings.read('hud', 'label', 1.5), bindings.read('hud', 'second', 1.5))
  assert.equal(reads, 1)
  assert.equal(bindings.read('hud', 'second', 2.5), null)
  assert.throws(() => resolveDomainBindings([narrow], [consumer]), /E_DOMAIN_TIME.*hud.*screen.*1/)
})

test('活动窗口不足、循环、未命中与资源失败不能混为一谈', () => {
  assert.throws(
    () => resolveDomainBindings([{ ...producer, window: { fromSeconds: 1.5, toSeconds: 3 } }], [consumer]),
    /E_DOMAIN_TIME.*hud.*shot/
  )
  const other = { instancePath: 'shot/other', objectId: 'other', resultName: 'screen' }
  assert.throws(
    () =>
      resolveDomainBindings(
        [
          { ...producer, dependencies: [other] },
          { ...producer, ref: other, dependencies: [ref] }
        ],
        [consumer]
      ),
    /E_DOMAIN_CYCLE.*actor.*other/
  )
  assert.throws(() => resolveDomainBindings([], [{ ...consumer, required: false }]), /E_DOMAIN_MISSING.*hud.*shot/)
  const optional = resolveDomainBindings([producer], [{ ...consumer, required: false }])
  assert.throws(() => optional.read('hud', 'label', NaN), /E_DOMAIN_TIME/)
  assert.throws(
    () => resolveDomainBindings([{ ...producer, kind: 'domainContact' as never }], [consumer]),
    /E_DOMAIN_KIND/
  )
  const failed = resolveDomainBindings(
    [
      {
        ...producer,
        sample: () => {
          throw new Error('asset failed')
        }
      }
    ],
    [consumer]
  )
  assert.throws(() => failed.read('hud', 'label', 1.5), /asset failed/)
  const value = resolveDomainBindings([producer], [consumer]).read('hud', 'label', 1.5)
  assert.ok(Object.isFrozen(value))
  assert.ok(value && 'point' in value && Object.isFrozen(value.point))
})

test('结果身份、采样秒与声明空间必须匹配，不接收旧帧或错误身份', () => {
  const stale = resolveDomainBindings([{ ...producer, sample: () => producer.sample(1) }], [consumer])
  assert.throws(() => stale.read('hud', 'label', 1.5), /E_DOMAIN_IDENTITY/)
  const wrong = resolveDomainBindings(
    [{ ...producer, sample: (s) => ({ ...producer.sample(s), objectId: 'other' }) }],
    [consumer]
  )
  assert.throws(() => wrong.read('hud', 'label', 1.5), /E_DOMAIN_IDENTITY/)
  assert.throws(
    () => resolveDomainBindings([{ ...producer, space: 'local' }], [{ ...consumer, space: 'local' }]),
    /E_DOMAIN_KIND/
  )
  assert.throws(
    () => resolveDomainBindings([{ ...producer, window: { fromSeconds: NaN, toSeconds: 3 } }], [consumer]),
    /E_DOMAIN_TIME/
  )
})

test('实例声明顺序不影响生产者先于消费者，跨实例循环报告路径', () => {
  const bindings = resolveDomainBindings([producer], [consumer])
  assert.deepEqual(bindings.order(['hud', 'shot/actor']), ['shot/actor', 'hud'])
  assert.deepEqual(bindings.order(['shot/actor', 'hud']), ['shot/actor', 'hud'])
  const hudRef = { instancePath: 'hud', objectId: 'label', resultName: 'screen' }
  const hudProducer = { ...producer, ref: hudRef }
  const reverse = { ...consumer, instancePath: 'shot/actor', name: 'return', ref: hudRef }
  const cycle = resolveDomainBindings([producer, hudProducer], [consumer, reverse])
  assert.throws(() => cycle.order(['hud', 'shot/actor']), /E_DOMAIN_CYCLE.*hud.*shot/)
})

test('镜头局部对象支持先引用后声明，缺失与重复对象在采样前拒绝', () => {
  const bindings = createSceneBindings<{ x: number }>('shot')
  bindings.require('hand')
  const handle = { x: 1 }
  bindings.declare('hand', handle)
  bindings.seal()
  assert.equal(bindings.read('hand'), handle)
  assert.throws(() => bindings.declare('other', { x: 2 }), /E_SCENE_BINDING_CLOSED/)
  const missing = createSceneBindings('shot')
  missing.require('hand')
  assert.throws(() => missing.seal(), /E_SCENE_BINDING_MISSING.*shot.*hand/)
  const duplicate = createSceneBindings('shot')
  duplicate.declare('hand', {})
  assert.throws(() => duplicate.declare('hand', {}), /E_SCENE_BINDING_DUPLICATE.*shot.*hand/)
})

test('资产骨骼按显式名称绑定，缺失和同名歧义分别拒绝', () => {
  const hand = new THREE.Bone()
  hand.name = 'right-hand'
  const skeleton = new THREE.Skeleton([hand])
  assert.equal(bindSkeletonBone('shot', 'handAnchor', skeleton, 'right-hand', 'actor.gltf'), hand)
  assert.throws(
    () => bindSkeletonBone('shot', 'handAnchor', new THREE.Skeleton([]), 'right-hand', 'actor.gltf'),
    /E_SCENE_BONE_MISSING.*shot.*handAnchor.*right-hand/
  )
  const duplicate = new THREE.Bone()
  duplicate.name = 'right-hand'
  assert.throws(
    () => bindSkeletonBone('shot', 'handAnchor', new THREE.Skeleton([hand, duplicate]), 'right-hand', 'actor.gltf'),
    /E_SCENE_BONE_DUPLICATE/
  )
})

test('合法不可投影返回结果对象，资源失败保留错误而非返回缺席', () => {
  const clipped = resolveDomainBindings(
    [{ ...producer, sample: (seconds) => ({ ...producer.sample(seconds), point: null, clip: 'behind' }) }],
    [consumer]
  )
  const value = clipped.read('hud', 'label', 1.5)
  assert.ok(value && 'clip' in value)
  assert.equal(value.clip, 'behind')
  assert.equal(value.point, null)
  const failed = resolveDomainBindings(
    [
      {
        ...producer,
        sample: () => {
          throw new Error('E_ASSET_LOAD: model')
        }
      }
    ],
    [consumer]
  )
  assert.throws(() => failed.read('hud', 'label', 1.5), /E_ASSET_LOAD/)
})

test('命名对象的旧绑定在脱离和重新进入相同槽位后均不得复活', () => {
  const world = new THREE.Scene()
  const owner = new THREE.Group()
  const hand = new THREE.Object3D()
  const replacement = new THREE.Object3D()
  hand.name = replacement.name = 'hand'
  world.add(owner)
  owner.add(hand)
  const old = bindSceneObjectLifetime(hand, owner, 'hand')
  assert.equal(old(), hand)
  owner.remove(hand)
  owner.add(replacement)
  assert.throws(old, /E_SCENE_BINDING_STALE/)
  const current = bindSceneObjectLifetime(replacement, owner, 'hand')
  assert.equal(current(), replacement)
  world.remove(owner)
  world.add(owner)
  assert.throws(current, /E_SCENE_BINDING_STALE/)
})

test('缓存的跨实例结果仍依赖有效的上游代次与时间窗口', () => {
  const base = { ...producer.ref, resultName: 'anchor' }
  let live = true
  let sampled = 0
  const root = {
    ...producer,
    ref: base,
    checkLifetime: () => {
      if (!live) throw new Error('retired anchor')
    }
  }
  const view = {
    ...producer,
    dependencies: [base],
    sample(s: number) {
      sampled++
      return producer.sample(s)
    }
  }
  const bound = resolveDomainBindings([view, root], [consumer])
  const first = bound.read('hud', 'label', 1.5)
  assert.equal(bound.read('hud', 'label', 1.5), first)
  assert.equal(sampled, 1)
  live = false
  assert.throws(() => bound.read('hud', 'label', 1.5), /E_DOMAIN_SAMPLE.*retired anchor/)
  assert.equal(sampled, 1)
  assert.throws(
    () =>
      resolveDomainBindings(
        [
          view,
          {
            ...root,
            window: { fromSeconds: 1.25, toSeconds: 3 }
          }
        ],
        [consumer]
      ),
    /E_DOMAIN_TIME.*dependency.*anchor/
  )
})
