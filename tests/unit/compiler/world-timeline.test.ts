import test from 'node:test'
import assert from 'node:assert/strict'
import {
  prepareWorldTimeline,
  prepareWorldRecords,
  type CompiledWorld,
  type WorldMotionInput
} from '@framegantry/compiler'
import { mountWorld } from '../../../packages/engine/compiler/src/world-mount.ts'

function scene(): CompiledWorld {
  const objects = ['a', 'b']
  return {
    id: 'lab',
    sources: objects.map((object) => ({
      object,
      stepsPerSecond: 120,
      sourceSeconds: [0, 3],
      surfaceIds: ['tank'],
      requireReplay: ['time', 'state', 'events'],
      producer: { instancePath: 'wide', key: object },
      readers: [
        { instancePath: 'wide', key: object },
        { instancePath: 'close', key: object, playbackId: 'again' }
      ]
    })),
    surfaces: [{ id: 'tank', min: [0, -1, -1], max: [1, 1, 1], velocity: [0, 0, 0] }],
    sounds: objects.map((object) => ({ track: 'hit', object, surfaceId: 'tank', asset: 'hit.wav', gain: 1 })),
    plays: objects.flatMap((object) =>
      ['first', 'again'].map((playbackId, i) => ({
        object,
        playbackId,
        clip: 'cross',
        segments: [
          {
            outputFrames: [282 + 78 * i, 426 + 78 * i] as [number, number],
            sourceStartSeconds: 0,
            rate: 0.5
          }
        ]
      }))
    )
  }
}
function inputs(world: CompiledWorld): WorldMotionInput[] {
  return world.sources.map(({ object, stepsPerSecond, sourceSeconds }) => ({
    object,
    seed: 123,
    stepsPerSecond,
    sourceSeconds,
    surfaces: world.surfaces,
    partId: 'tip',
    keys: [
      { frame: 0, position: [-8, 0, 0] },
      { frame: 360, position: [4, 0, 0] }
    ],
    spray: { lifeSeconds: 1 / 8, windowSeconds: 1 / 16, ratePerSecond: 1, acceleration: [0, -9.81, 0] }
  }))
}
test('同一视图独立读取两个对象及各自重播，源时刻连续，重叠和相接各按播放顺序', () => {
  const world = scene()
  const clock = prepareWorldTimeline(world, inputs(world), 24, 123)
  assert.deepEqual(
    clock.statesAt(378).map((s) => [s.object, s.sourceSeconds]),
    [
      ['a', 2],
      ['a', 0.375],
      ['b', 2],
      ['b', 0.375]
    ]
  )
  assert.deepEqual(
    clock.manifest.cues.map((c) => [c.object, c.outputSeconds * 24]),
    [
      ['a', 378],
      ['b', 378],
      ['a', 456],
      ['b', 456]
    ]
  )
  assert.deepEqual(
    clock.outputsAt('a', 2).map((o) => o.outputSeconds! * 24),
    [378, 456]
  )
  assert.deepEqual(clock.statesAt(378)[0]!.events, [0])
  assert.equal(clock.statesAt(379)[0]!.particles.length, 1)
  assert.equal(clock.statesAt(381)[0]!.particles.length, 1)
  assert.deepEqual(clock.statesAt(34), [])
  assert.ok(Math.abs(clock.statesAt(376)[0]!.position[0] + 1 / 6) < 1e-14)
  world.plays[1]!.segments[0]!.outputFrames = [426, 570]
  assert.equal(clock.statesAt(378).length, 4)
  const adjacent = prepareWorldTimeline(world, inputs(world), 24, 123)
  assert.equal(adjacent.statesAt(378).filter((s) => s.object === 'a').length, 1)
  assert.equal(adjacent.statesAt(426)[0]!.sourceSeconds, 0)
  assert.equal(adjacent.manifest.records[0]!.version, clock.manifest.records[0]!.version)
})
test('改动输入只影响采用此值的结果。源记录拒绝错序、换种子和未申报的父变换', () => {
  const world = scene()
  const build = () => prepareWorldRecords(world, inputs(world), 24, 123)
  const a = build().records[0]!
  world.sources.reverse()
  world.sources[1]!.readers.pop()
  world.sounds[0]!.gain = 0.3
  assert.deepEqual(a, build().records[1])
  world.surfaces[0]!.min[0] = 0.01
  const changed = build().records[1]!
  assert.equal(a.versions.trajectory, changed.versions.trajectory)
  assert.notEqual(a.versions.events, changed.versions.events)
  const input = inputs(world)
  input[1]!.spray!.ratePerSecond = 2
  const flow = prepareWorldRecords(world, input, 24, 123).records[1]!
  assert.equal(flow.versions.events, changed.versions.events)
  assert.notEqual(flow.versions.particles, changed.versions.particles)
  assert.throws(() => prepareWorldRecords(world, [...input].reverse(), 24, 123), /E_WORLD_PREPARE/)
  assert.throws(() => prepareWorldRecords(world, input, 24, 122), /E_WORLD_PREPARE/)
  assert.throws(
    () =>
      prepareWorldRecords(
        world,
        input.map((i) => ({ ...i, parent: [0, 1, 0] })),
        24,
        123
      ),
    /E_WORLD_PREPARE/
  )
})
test('挂载后封存。跨播放和跨视图复用只读结果，失败取消提交，旧上下文、越权和双写均拒绝', () => {
  const world = scene()
  const host = mountWorld(world, 24, 123)
  const wide = host.mount('wide'),
    close = host.mount('close')
  assert.throws(() => close.motion('a', {}), /unknown writer/)
  assert.throws(() => wide.bind('c'), /unknown reader/)
  for (const { object, partId, keys, spray } of inputs(world)) {
    wide.motion(object, { partId, keys, spray })
    assert.throws(() => wide.motion(object, { partId, keys }), /duplicate writer/)
    wide.bind(object)
    close.bind(object)
    assert.throws(() => close.bind(object), /duplicate reader/)
  }
  host.prepare(new Map())
  assert.throws(() => wide.bind('a'), /late registration/)
  host.sample(378)
  const reader = host.reader('wide')
  const all = reader.read('a')
  assert.ok(Object.isFrozen(all[0]!.surfaces[0]!.min))
  assert.throws(() => (all[0]!.position[0] = 100), TypeError)
  assert.equal(reader.read('b').length, 2)
  assert.throws(() => reader.read('c'), /undeclared read/)
  host.closeRead()
  const crop = host.reader('close').read('a')
  assert.strictEqual(all[1], crop[0])
  assert.throws(() => reader.read('a'), /stale read/)
  host.closeRead()
  host.finish(true)
  const observation = host.collect()
  assert.ok(observation.manifest)
  assert.deepEqual(
    observation.reads.map((r) => r.indices),
    [[0, 1], [2, 3], [1]]
  )
  assert.throws(() => host.collect(), /no completed sample/)
  host.sample(371)
  host.finish(false)
  assert.throws(() => host.collect(), /no completed sample/)
  host.sample(378)
  host.finish(true)
  assert.equal(host.collect().manifest, undefined)
  host.dispose()
  assert.throws(() => host.sample(376), /invalid/)
  assert.throws(() => reader.read('a'), /stale read/)
  const empty = mountWorld(scene(), 24, 123)
  assert.throws(() => empty.prepare(new Map()), /missing writer/)
  const unbound = mountWorld(scene(), 24, 123)
  const writer = unbound.mount('wide')
  for (const { object, partId, keys } of inputs(scene())) writer.motion(object, { partId, keys })
  unbound.closeMount('wide')
  assert.throws(() => writer.bind('a'), /late registration/)
  assert.throws(() => unbound.prepare(new Map()), /missing reader/)
})
