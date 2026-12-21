import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { projectScreenPoint } from '../../../packages/engine/scene3d/src/camera/projection.ts'
import { authoring } from '@framegantry/authoring'
import type { CameraDoc, CharacterDoc, TimelineDoc } from '@framegantry/schema'
import { prepareCharacter, prepareCameraTrack, preparePcmEnvelope } from '@framegantry/authoring/internal'
import { prepareSourceTime, prepareSpringResponse } from '@framegantry/det'
import { bakeBounded } from '../../../packages/engine/authoring/src/levels.ts'
import { AUTHORING_PAGE_SOURCE } from '../../../packages/engine/compiler/src/authoring-channel.ts'
import { install } from '../../../packages/engine/authoring/src/vendor-entry.ts'

function close(a: number, b: number, epsilon = 1e-11) {
  assert.ok(Math.abs(a - b) < epsilon, a + ' differs from ' + b)
}

test('关键帧先保留首尾，实际载荷与逐帧最大误差都不越界', () => {
  const values = Array.from({ length: 100 }, (_, f) => [Math.sin(f / 10), Math.cos(f / 10)])
  const options = { id: 'wave', values, onOverBudget: 'degrade' as const, maxError: 0.2 }
  const table = bakeBounded({ ...options, maxTableBytes: 400 })
  assert.equal(table.frames[0], 0)
  assert.equal(table.frames.at(-1), 99)
  assert.equal(table.bytes, table.values.length * 16)
  assert.ok(table.bytes <= 400)
  assert.equal(table.indexBytes, table.frames.length * 8)
  assert.ok(table.degraded[0]!.errorBound! <= 0.2)
  for (const limit of [0, -1, NaN, Infinity, 16, 31])
    assert.throws(() => bakeBounded({ ...options, maxTableBytes: limit }), /E_AUTHORING_BUDGET_REFUSED/)
  assert.throws(() => bakeBounded({ ...options, maxError: NaN }), /E_AUTHORING_BUDGET_REFUSED/)
  assert.throws(() => bakeBounded({ ...options, values: [[0], [1], [0]], maxTableBytes: 16 }), /keyframe error/)
  assert.throws(
    () => bakeBounded({ ...options, values: [[0], [NaN], [0]], maxTableBytes: 16 }),
    /E_AUTHORING_BAKE_SHAPE/
  )
  assert.throws(() => bakeBounded({ ...options, values: [[0], [Infinity]] }), /E_AUTHORING_BAKE_SHAPE/)
  assert.throws(() => bakeBounded({ ...options, values: [[0], [1, 2]] }), /E_AUTHORING_BAKE_SHAPE/)
  assert.equal(bakeBounded({ ...options, values: [[1]], maxTableBytes: 8 }).bytes, 8)
})

test('宿主帧率下正放、停顿和倒放的整帧同时对齐 PCM、换画和事件，非整帧仍按秒查询', () => {
  const mount = new Function(AUTHORING_PAGE_SOURCE + ';return __fgAuthoringMount')()
  for (const fps of [24, 30, 60]) {
    const { solve } = mount(install({}), () => {}, undefined, fps)
    const frame = (n: number) => n / fps
    const envelope = solve.pcmEnvelope({
      channels: [new Float32Array(800).fill(1, 300, 400)],
      sampleRate: 100 * fps,
      hop: 100,
      window: 100,
      alignment: 'start',
      mix: 'energy',
      normalize: 'none'
    })
    for (const duration of [frame(1), frame(5) - frame(4)]) {
      const clock = solve.sourceTime({
        source: 'pure',
        instanceStartSeconds: 0,
        segments: [
          { duration: frame(4), from: 0, to: frame(4) },
          { duration, from: frame(4), to: frame(4) },
          { duration: frame(4), from: frame(4), to: 0 }
        ],
        events: [{ id: 'pulse', seconds: frame(3) }]
      })
      assert.equal(clock.endSeconds, frame(9))
      for (const i of [5, 6, 7, 8, 0, 1, 2, 3, 4]) {
        const point = clock.at(frame(i), fps / 2)
        const source = i <= 4 ? i : 9 - i
        assert.equal(point.sourceSeconds, frame(source))
        assert.equal(point.drawing, Math.floor(source / 2))
        assert.equal(envelope.at(point.sourceSeconds), source === 3 ? 1 : 0)
        assert.equal(clock.events(frame(i), frame(i + 1)).length, source === 3 ? 1 : 0)
      }
      assert.equal(envelope.at(clock.at(frame(3) - Number.EPSILON).sourceSeconds), 0)
      assert.equal(envelope.at(clock.at(frame(6) + Number.EPSILON).sourceSeconds), 0)
      assert.equal(clock.at(frame(7) + Number.EPSILON, fps / 2).drawing, 0)
      assert.throws(() => clock.at(frame(9)), /E_SOURCE_TIME/)
    }
    const duration = frame(1) - Number.EPSILON
    const partial = solve.sourceTime({
      source: 'pure',
      instanceStartSeconds: 0,
      segments: [{ duration, from: 0, to: 1 }]
    })
    assert.equal(partial.endSeconds, duration)
  }
  const fps = 30000 / 1001
  const offset = prepareSourceTime({
    fps,
    source: 'pure',
    instanceStartSeconds: 5 / fps,
    segments: [{ duration: 4 / fps, from: 4 / fps, to: 0 }]
  })
  assert.equal(offset.at(7 / fps).sourceSeconds, 2 / fps)
  assert.equal(offset.at(7 / fps).localSeconds, 2 / fps)
  assert.throws(
    () =>
      prepareSourceTime({
        fps: NaN,
        source: 'pure',
        instanceStartSeconds: 0,
        segments: [{ duration: 1, from: 0, to: 1 }]
      }),
    /invalid frame rate/
  )
})

test('半速播放遇到非整数源帧时，事件窗口与换画在同一输出帧切换', () => {
  const fps = 30
  for (const start of [1, 6, 13]) {
    for (const reverse of [false, true]) {
      const clock = prepareSourceTime({
        fps,
        source: 'pure',
        instanceStartSeconds: start / fps,
        segments: [{ duration: 1, from: reverse ? 0.5 : 0, to: reverse ? 0 : 0.5 }],
        events: [{ id: 'beat', seconds: 1 / 12 }]
      })
      const frame = start + (reverse ? 25 : 5)
      const t = frame / fps
      assert.equal(clock.at(t, 12).sourceSeconds, 1 / 12)
      assert.equal(clock.at(t, 12).drawing, 1)
      assert.deepEqual(clock.events((frame - 1) / fps, t), [])
      assert.deepEqual(clock.events(t, (frame + 1) / fps), [
        { id: 'beat', outputSeconds: t, sourceSeconds: 1 / 12, segment: 0 }
      ])
      const bits = new BigUint64Array(new Float64Array([t]).buffer)[0]!
      const adjacent = (offset: bigint) => new Float64Array(new BigUint64Array([bits + offset]).buffer)[0]!
      assert.equal(clock.at(adjacent(-1n), 12).drawing, reverse ? 1 : 0)
      assert.equal(clock.at(adjacent(1n), 12).drawing, reverse ? 0 : 1)
      assert.deepEqual(clock.events(adjacent(-1n), t), [])
      assert.equal(clock.events(t, adjacent(1n)).length, 1)
      const offGrid = prepareSourceTime({
        fps,
        source: 'pure',
        instanceStartSeconds: start / fps,
        segments: [{ duration: 1, from: reverse ? 0.5 : 0, to: reverse ? 0 : 0.5 }],
        events: [-1, 1].map((sign) => ({ id: String(sign), seconds: 1 / 12 + sign * 2 ** -42 }))
      })
      assert.equal(offGrid.events((frame - 1) / fps, t)[0]!.id, reverse ? '1' : '-1')
      assert.equal(offGrid.events(t, (frame + 1) / fps)[0]!.id, reverse ? '-1' : '1')
      assert.ok(offGrid.events(t, (frame + 1) / fps)[0]!.outputSeconds > t)
    }
  }
})

test('时间线和骨骼命中中间关键帧时保留小量，跨大幅度骨骼插值仍有限', () => {
  const keys = [
    { t: 0, value: 1 },
    { t: 1, value: 1e-18 },
    { t: 2, value: 0 }
  ]
  const clip = { from: 0, to: 3, keys, ease: 'linear' }
  const doc: TimelineDoc = {
    id: 'gain',
    kind: 'timeline',
    schemaVersion: '1.0.0',
    variants: {},
    durationFrames: 3,
    tracks: [{ id: 'gain', bind: 'speaker', kind: 'audio', clips: [clip] }]
  }
  assert.equal(authoring['doc.timeline'](doc).at(1).gain, keys[1]!.value)
  clip.ease = 'unknown'
  assert.throws(() => authoring['doc.timeline'](doc), /E_EASE_UNKNOWN/)

  const rig: CharacterDoc = {
    id: 'hand',
    kind: 'character',
    schemaVersion: '1.0.0',
    variants: {},
    atlas: { image: 'hand.png', regions: [{ name: 'pen', x: 0, y: 0, w: 1, h: 1 }] },
    bones: [{ id: 'hand', length: 2 }],
    slots: [{ id: 'pen', bone: 'hand', order: 0 }],
    animations: {
      trace: {
        durationFrames: 4,
        bones: {
          hand: [
            { t: 0, x: 1e16 },
            { t: 1, x: 1, y: Number.MAX_VALUE },
            { t: 3, x: 3, y: -Number.MAX_VALUE }
          ]
        }
      }
    }
  }
  const track = prepareCharacter(rig, { durationFrames: 4 })
  assert.equal(track.at(1).bones[0]!.x, 1)
  assert.equal(track.at(2).bones[0]!.y, 0)
})

test('稀疏时间线按原帧查询，保留不等长的尾段，遇到突变拒绝越界近似', () => {
  const doc: TimelineDoc = {
    id: 't',
    kind: 'timeline',
    schemaVersion: '1.0.0',
    variants: {},
    durationFrames: 8,
    tracks: [
      {
        id: 'x',
        bind: 'slot',
        kind: 'value',
        clips: [
          {
            from: 0,
            to: 8,
            keys: [
              { t: 7, value: 1 },
              { t: 0, value: 0 }
            ]
          }
        ]
      }
    ]
  }
  const query = { onOverBudget: 'degrade' as const, maxTableBytes: 24, maxError: 1e-12 }
  const sparse = authoring['doc.timeline'](doc, query)
  const dense = authoring['doc.timeline'](doc)
  assert.deepEqual(sparse.frames, [0, 4, 7])
  assert.equal(sparse.values.x!.length, 3)
  assert.deepEqual(structuredClone(sparse).frames, [0, 4, 7])
  assert.equal(sparse.bytes, 24)
  assert.equal(dense.values.x!.length, 8)
  for (const f of [7, 3, 4, 5, 0, 1, 2, 6, 7]) close(sparse.at(f).x!, dense.values.x![f]!)
  assert.throws(() => sparse.at(8), /E_AUTHORING_TIMELINE_FRAME/)
  doc.tracks[0]!.clips.push({ from: 5, to: 6, keys: [{ t: 5, value: 0 }] })
  assert.throws(() => authoring['doc.timeline'](doc, query), /keyframe error/)
  close(sparse.at(5).x!, 5 / 7)
  assert.throws(() => authoring['doc.timeline'](doc, { durationFrames: 1e12 }), /E_AUTHORING_BUDGET_REFUSED/)
})

test('准备后的角色按帧还原全部骨骼与附件，不再访问原始关键帧，更换皮肤和动画重新准备', () => {
  let reads = 0
  const rig: CharacterDoc = {
    id: 'arm',
    kind: 'character',
    schemaVersion: '1.0.0',
    variants: {},
    atlas: { image: 'props.png', regions: [{ name: 'object', x: 0, y: 0, w: 1, h: 1 }] },
    bones: [
      { id: 'root', length: 1 },
      { id: 'hand', parent: 'root', length: 3 },
      { id: 'support', length: 2 }
    ],
    slots: [{ id: 'prop', bone: 'hand', order: 0 }],
    skins: { first: { prop: 'a' }, second: { prop: 'b' } },
    attachments: { a: { region: 'object' }, b: { region: 'object' } },
    animations: {
      wave: {
        durationFrames: 3,
        bones: {
          root: [
            {
              t: 0,
              get rotation() {
                reads++
                return 0
              }
            },
            { t: 2, rotation: 90 }
          ]
        },
        slots: { prop: [{ t: 2, attachment: '' }] }
      },
      rest: { durationFrames: 3 }
    }
  }
  const query = { durationFrames: 3, animation: 'wave', skin: 'first' }
  const track = prepareCharacter(rig, query)
  assert.equal(track.bytes, 3 * (5 * 3 + 1) * 8)
  assert.equal(track.attachmentBytes, 24)
  const original = reads
  assert.ok(reads > 0)
  for (const f of [2, 0, 1, 0, 1]) {
    assert.equal(track.at(f).slots[0]!.attachment, f === 2 ? '' : 'a')
    assert.equal(track.at(f).bones[0]!.rotation, 45 * f)
    assert.equal(track.at(f).bones[2]!.endX, 2)
    assert.equal(track.at(f).bones[1]!.rotation, 45 * f)
  }
  assert.equal(reads, original)
  const sample = track.at(1)
  sample.bones[0]!.rotation = 33
  sample.slots[0]!.attachment = 'b'
  assert.equal(track.at(1).bones[0]!.rotation, 45)
  assert.equal(track.at(1).slots[0]!.attachment, 'a')
  assert.deepEqual(track.at(1), authoring['doc.character'](rig, { ...query, frame: 1 }))
  const other = prepareCharacter(rig, { ...query, animation: 'rest', skin: 'second' })
  assert.equal(other.at(1).bones[0]!.rotation, 0)
  assert.equal(other.at(1).slots[0]!.attachment, 'b')
  assert.throws(() => track.at(3), /E_AUTHORING_CHARACTER_FRAME/)
  const before = reads
  assert.throws(() => prepareCharacter(rig, { ...query, maxTableBytes: track.bytes - 1 }), /E_AUTHORING_BUDGET_REFUSED/)
  assert.equal(reads, before)
})

const camera: CameraDoc = {
  id: 'lens',
  kind: 'camera-plan',
  schemaVersion: '1.0.0',
  variants: {},
  rig: { kind: 'static', position: [6, 0, 0] },
  target: { kind: 'point', at: [0, 0, 0] },
  fov: [40, 60],
  span: [0, 60]
}
const solve = authoring['doc.camera']

test('绝对机位、环绕中心和注视目标分别参与求解，抖动只改变角度', () => {
  assert.deepEqual(solve(camera, { frame: 0 }).position, [6, 0, 0])
  const other = solve({ ...camera, rig: { kind: 'crane', position: [2, 3, 4], height: 9, distance: 5 } }, { frame: 0 })
  assert.deepEqual(other.position, [2, 3, 4])
  const around = solve({ ...camera, rig: { kind: 'orbit', center: [9, 8, 7], distance: 5 } }, { frame: 0 })
  close(Math.hypot(around.position[0] - 9, around.position[1] - 8, around.position[2] - 7), 5)
  assert.deepEqual(around.target, [0, 0, 0])
  const shake = { amplitude: 3, frequency: 2.5, seed: 17 }
  const at = (fps: number, distance: number) =>
    solve({ ...camera, shake, rig: { kind: 'dolly', distance } }, { frame: fps / 6, fps })
  const reference = at(24, 3)
  for (const fps of [24, 30, 60]) {
    const state = at(fps, 12)
    assert.deepEqual(state.shakeOffset, reference.shakeOffset)
    assert.deepEqual(state.position, [0, 0, 12])
    for (let i = 0; i < 3; i++) close(state.target[i]!, reference.target[i]! * 4)
    close((Math.atan2(state.target[0], 12 - state.target[2]) * 180) / Math.PI, state.shakeOffset[0])
  }
  assert.throws(() => at(0, 5), /E_AUTHORING_CAMERA_FRAME/)
  assert.throws(() => solve(camera, { frame: 0, target: [6, 0, 0] }), /E_AUTHORING_CAMERA_TARGET/)
})

test('主轴与斜上方机位按实际投影落在视口中心，静态机位只随目标旋转', () => {
  for (const position of [
    [6, 0, 0],
    [2, 3, 4]
  ] as [number, number, number][]) {
    const state = solve({ ...camera, rig: { kind: 'static', position } }, { frame: 0, fps: 30 })
    const view = new THREE.PerspectiveCamera(state.fov, 2, 0.1, 20)
    view.position.set(...state.position)
    view.up.set(...state.up)
    view.lookAt(...state.target)
    view.updateMatrixWorld()
    const result = projectScreenPoint(
      THREE,
      view,
      [0, 0, 0],
      { width: 640, height: 320 },
      { objectId: 'point', resultName: 'screen', viewId: 'main', seconds: 0 }
    )
    assert.equal(result.clip, 'inside')
    close(result.depth, Math.hypot(...position))
    close(result.point![0], 320)
    close(result.point![1], 160)
  }
  const staticTrack = prepareCameraTrack(
    { ...camera, rig: { kind: 'static' } },
    {
      fps: 30,
      firstFrame: 0,
      targets: [
        [0, 0, 0],
        [3, 4, 0]
      ]
    }
  )
  assert.deepEqual(staticTrack.at(0).position, staticTrack.at(1).position)
  assert.deepEqual(staticTrack.at(1).target, [3, 4, 0])
})

test('镜头阻尼分别作用于机位与朝向，切点重置，乱序与整段一致，无前缀拒绝', () => {
  const doc: CameraDoc = { ...camera, rig: { kind: 'dolly', distance: 6 }, damping: { position: 0.5, rotation: 0.5 } }
  const targets: [number, number, number][] = [
    [0, 0, 0],
    [12, 0, 0],
    [18, 0, 0],
    [20, 0, 0]
  ]
  const q = { firstFrame: 0, fps: 30, targets, cuts: [2] }
  const track = prepareCameraTrack(doc, q)
  const x = track.at(1)
  close(x.position[0], 6)
  close(Math.atan2(x.target[0] - 6, 6 - x.target[2]), Math.PI / 8)
  assert.deepEqual(track.at(0).position, [0, 0, 6])
  assert.deepEqual(track.at(2).position, [18, 0, 6])
  const tail = prepareCameraTrack(doc, { ...q, firstFrame: 2, targets: targets.slice(2) })
  assert.deepEqual(tail.at(3), track.at(3))
  assert.deepEqual(track.at(1), x)
  assert.throws(() => solve(doc, { frame: 1, target: targets[1] }), /E_AUTHORING_CAMERA_HISTORY/)
  assert.throws(() => prepareCameraTrack(doc, { ...q, firstFrame: 1 }), /E_AUTHORING_CAMERA_HISTORY/)
  targets[1]![0] = 91
  assert.deepEqual(track.at(1), x)
  const hard = prepareCameraTrack({ ...doc, damping: { position: 0, rotation: 0 } }, q)
  assert.deepEqual(hard.at(1).position, [91, 0, 6])
  assert.throws(() => track.at(-1), /E_AUTHORING_CAMERA_FRAME/)
})

test('正放停顿倒放按输出时间归属事件，半开端点不重复，查询无派发副作用', () => {
  const input = {
    instanceStartSeconds: 10,
    source: 'pure' as const,
    segments: [
      { duration: 1, from: 0, to: 1 },
      { duration: 0.5, from: 1, to: 1 },
      { duration: 0.5, from: 1, to: 1 },
      { duration: 1, from: 1, to: 0 }
    ],
    events: [
      { id: 'start', seconds: 0 },
      { id: 'beat', seconds: 0.25 },
      { id: 'turn', seconds: 1 }
    ]
  }
  const clock = prepareSourceTime(input)
  assert.deepEqual(clock.at(12.25), {
    outputSeconds: 12.25,
    localSeconds: 2.25,
    sourceSeconds: 0.75,
    heldSeconds: 0.75,
    drawing: null
  })
  assert.equal(clock.at(11.5, 6).heldSeconds, 1)
  const all = clock.events(10, 13)
  assert.deepEqual(
    all.map((e) => e.outputSeconds),
    [10, 10.25, 11, 12.75]
  )
  for (let i = 0; i < 32; i++) clock.at(10 + i / 64, 6)
  assert.deepEqual([...clock.events(10, 11), ...clock.events(11, 12), ...clock.events(12, 13)], all)
  assert.equal(clock.at(10.125, 12).drawing, 1)
  assert.equal(clock.at(10.125, 6).drawing, 0)
  for (const fps of [24, 30, 60]) assert.equal(clock.at(10 + fps / 6 / fps, 6).drawing, 1)
  assert.equal(clock.at(10 + 1 / 6 - 2e-15, 6).drawing, 0)
  assert.equal(clock.at(12 + 5 / 6, 6).drawing, 1)
  assert.equal(clock.at(12 + 5 / 6 + 2e-15, 6).drawing, 0)
  assert.throws(() => clock.at(13), /E_SOURCE_TIME/)
  assert.throws(() => clock.at(10, 0), /E_SOURCE_TIME/)
  assert.throws(() => prepareSourceTime({ ...input, source: 'recorded', recordedRange: [0, 0.9] }), /E_SOURCE_TIME/)
  const limited = prepareSourceTime({
    ...input,
    source: 'recorded',
    recordedRange: [0.25, 1],
    segments: [{ duration: 1, from: 0.25, to: 1 }]
  })
  assert.throws(() => limited.at(10, 6), /held sample/)
  const reverse = prepareSourceTime({
    ...input,
    source: 'recorded',
    recordedRange: [0, 1],
    segments: [{ duration: 1, from: 1, to: 0 }]
  })
  assert.deepEqual(
    reverse.events(10, 11).map((e) => e.id),
    ['turn', 'beat']
  )
})

test('PCM 能量区分反相、中心窗、尾窗、样本边界与静音，拒绝不合法输入', () => {
  const input = {
    sampleRate: 10,
    hop: 2,
    window: 2,
    channels: [new Float32Array([1, 1, 0, 0, 0.5]), new Float32Array([-1, -1, 0, 0, -0.5])],
    alignment: 'start' as const,
    normalize: 'none' as const,
    mix: 'energy' as const
  }
  const e = preparePcmEnvelope(input)
  assert.equal(e.peak, 1)
  assert.equal(e.at(0.19999), 1)
  assert.equal(e.at(0.2), 0)
  assert.equal(e.at(0.4), 0.5)
  assert.equal(e.at(0.5), 0)
  assert.equal(preparePcmEnvelope({ ...input, mix: 'mono', normalize: 'peak' }).at(0), 0)
  close(preparePcmEnvelope({ ...input, alignment: 'center' }).at(0.2), Math.SQRT1_2)
  const pulse = preparePcmEnvelope({ ...input, channels: [[0, 0, 0.1, 0, 0]], normalize: 'peak' })
  close(pulse.peak, 0.1 / Math.SQRT2)
  assert.equal(pulse.at(0.2), 1)
  input.channels[0]!.fill(0)
  assert.equal(e.at(0), 1)
  assert.throws(() => preparePcmEnvelope({ ...input, channels: [[0], [0, 0]] }), /E_AUTHORING_PCM_INPUT/)
  assert.throws(() => preparePcmEnvelope({ ...input, channels: [[NaN]] }), /E_AUTHORING_PCM_INPUT/)
  assert.throws(() => preparePcmEnvelope({ ...input, hop: 0 }), /E_AUTHORING_PCM_INPUT/)
})

test('二阶响应连续传递速度，临界与过阻尼无过冲，质量改变周期', () => {
  const params = {
    position: 0,
    velocity: 0,
    stiffness: 4 * Math.PI ** 2,
    mass: 1,
    damping: 0,
    targets: [{ seconds: 0, value: 1 }]
  }
  const unit = prepareSpringResponse(params)
  const heavy = prepareSpringResponse({ ...params, mass: 4 })
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    close(unit.at(t).position, 1 - Math.cos(t * 2 * Math.PI))
    close(unit.at(t).position, heavy.at(t * 2).position)
  }
  for (const damping of [4 * Math.PI, 8 * Math.PI, 1e4]) {
    const curve = prepareSpringResponse({ ...params, damping })
    let x = 0
    for (const t of [0, 0.1, 0.2, 0.5, 1, 2, 10]) {
      const sample = curve.at(t)
      assert.ok(sample.position >= x && sample.position <= 1)
      x = sample.position
    }
  }
  const switched = prepareSpringResponse({ ...params, targets: [...params.targets, { seconds: 0.25, value: 2 }] })
  assert.deepEqual(switched.at(0.25), unit.at(0.25))
  close(switched.at(0.25 + 1e-8).velocity, unit.at(0.25).velocity, 1e-6)
  for (const fps of [24, 30, 60]) close(switched.at(fps / 3 / fps).position, switched.at(1 / 3).position)
  assert.throws(() => prepareSpringResponse({ ...params, mass: 0 }), /E_SPRING_RESPONSE/)
  assert.throws(
    () => prepareSpringResponse({ ...params, targets: [...params.targets, ...params.targets] }),
    /E_SPRING_RESPONSE/
  )
})

test('挂载求解暴露实际可读的准备对象，绘制查询不负责重建', () => {
  const vendor = install({})
  const { query } = vendor
  const mount = new Function(AUTHORING_PAGE_SOURCE + ';return __fgAuthoringMount')()
  const { solve } = mount(vendor, () => {}, undefined, 60)
  const shaken = { ...camera, shake: { amplitude: 5, frequency: 2, seed: 0 } }
  const expected = authoring['doc.camera'](shaken, { frame: 1, fps: 60 })
  assert.deepEqual(solve.camera(shaken, { frame: 1, fps: 24 }), expected)
  assert.deepEqual(
    solve
      .cameraTrack(shaken, {
        firstFrame: 0,
        targets: [
          [0, 0, 0],
          [0, 0, 0]
        ]
      })
      .at(1),
    expected
  )
  for (const name of [
    'timeline',
    'characterTrack',
    'cameraTrack',
    'sourceTime',
    'springResponse',
    'pcmEnvelope',
    'preparePath'
  ]) {
    assert.equal(typeof solve[name], 'function')
    assert.equal(query[name], undefined)
  }
  const time = solve.sourceTime({
    instanceStartSeconds: 0,
    source: 'pure',
    segments: [{ duration: 1, from: 0, to: 2 }]
  })
  const rms = solve.pcmEnvelope({
    channels: [[0, 1, 0]],
    sampleRate: 2,
    hop: 1,
    window: 1,
    alignment: 'start',
    mix: 'mono',
    normalize: 'none'
  })
  assert.equal(rms.at(time.at(0.25).sourceSeconds), 1)
})
