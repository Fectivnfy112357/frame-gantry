import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { createDomainMount } from '../../../packages/engine/compiler/src/domain-mount.ts'
import { readFileSync } from 'node:fs'
import { domainContactSchema } from '@framegantry/schema'

const sdk = install({ THREE: T })
const root = new URL('../../../packages/sdk/api/examples/scenery/', import.meta.url)
const theme = JSON.parse(readFileSync(new URL('pool.json', root), 'utf8')).theme.overrides
theme['light.shadow.softness'] = '0.35'
const camera = {
  type: 'path',
  points: [
    [0, 2, 5],
    [1, 2, 5]
  ],
  lookAt: [0, 1, 0],
  ease: 'linear'
}
const sky = { kind: 'gradient', zenith: 'color.surface', horizon: 'color.text', sun: { elevation: 30, azimuth: 90 } }
const clockAt = (frame: number, frames = 5) => ({
  fps: 24,
  projectSeconds: (60 + frame) / 24,
  instanceStartFrame: 60,
  localFrame: frame,
  validFrames: frames
})
function host() {
  return {
    scene: new T.Scene(),
    camera: new T.PerspectiveCamera(),
    fps: 24,
    frames: 5,
    clock: clockAt(0),
    instanceSeed: 7,
    instancePath: 'shot/test'
  }
}
test('独立镜头按实例首尾和子帧求相机与水面，太阳和高光共用方向', () => {
  const o = host()
  const scene = sdk.bind(theme)
  const water = { size: [10, 10], level: 0, color: 'color.accent', segments: 256 }
  const shot = scene.direct(o, { camera, sky, water })
  const mesh = o.scene.getObjectByName('water') as InstanceType<typeof T.Mesh>
  assert.equal(mesh.geometry.attributes.position!.count, 257 * 257)
  assert.ok(mesh.material.uniforms.uSun!.value.distanceTo(new T.Vector3(Math.sqrt(0.75), 0.5, 0)) < 1e-6)
  for (const f of [4, 2.5, 0, 4]) {
    shot.setFrame(clockAt(f))
    assert.equal(o.camera.position.x, f / 4)
    assert.equal(mesh.material.uniforms.uPhase!.value, 0.06 * f)
  }
  assert.throws(() => shot.setFrame(clockAt(5)), /E_SHOT_FRAME/)
  assert.throws(() => scene.direct(host(), { camera, sky, water: { ...water, segments: 257 } }), /E_SCENE_NUMBER/)
  assert.throws(() => scene.direct(host(), { camera, sky, cast: { swimmers: [{}] } }), /E_PERFORMER_WATER/)
  assert.throws(
    () => scene.direct(host(), { camera, sky, platforms: [{ center: [0, 0, 0], size: [2, 3], base: 1 }] }),
    /E_PLATFORM/
  )
})
test('泳馆只提交可序列化的镜头配置，统一采样指尖事件、反射和人员接触', async () => {
  const component = (await import(new URL('components/shots/pool/src/index.ts', root).href)).default
  const el: any = {}
  let input: any
  component.mount(el, {
    scene3d: {
      direct: (_: unknown, s: unknown) => {
        input = structuredClone(s)
      }
    }
  })
  const groups: any[] = [],
    passes: any[] = []
  const finalView = new T.PerspectiveCamera()
  const scene = sdk.bind(theme, {
    readView: () => finalView,
    planarReflection: (spec: unknown) => passes.push(spec),
    shader: () => new T.ShaderMaterial()
  })
  const domain = createDomainMount([
    { instancePath: 'shot/test', declaredPath: 'shot/test', pointer: '/components/0/solve', solve: { level: 'L0' } }
  ])
  let preparedEvents: unknown
  domain.bind({
    instancePath: 'hud',
    name: 'label',
    ref: { instancePath: 'shot/test', objectId: 'jump', resultName: 'screen' },
    kind: 'screenProjection',
    space: 'screen',
    window: { fromSeconds: 60 / 24, toSeconds: 132 / 24 },
    required: true
  })
  const observedDomain = {
    publish: domain.publish,
    add(node: Parameters<typeof domain.add>[0], consume: Parameters<typeof domain.add>[1]) {
      domain.add(node, (value) => {
        preparedEvents = value
        consume(value)
      })
    }
  }
  const o = {
    ...host(),
    domain: observedDomain,
    composition: { width: 320, height: 180 },
    frames: 72,
    clock: clockAt(0, 72),
    entityGroup: (s: unknown) => groups.push(s),
    multisample: (n: number) => assert.equal(n, 4)
  }
  el.take = scene.direct(o, input)
  assert.throws(() => el.take.setFrame(clockAt(0, 72)), /E_DOMAIN_NOT_READY/)
  assert.equal(groups.length, 0)
  await domain.prepare()
  assert.equal(groups.length, 1)
  assert.equal(groups[0].entities.length, input.cast.swimmers.length + input.cast.dives.length)
  assert.equal(passes.length, 1)
  assert.equal(el.take.impacts.length, 1)
  const impact = el.take.impacts[0]
  const event = (preparedEvents as unknown[])
    .map((item) => domainContactSchema.parse(item))
    .find((item) => item.subjectId === impact.subjectId && item.kind === 'enter')
  assert.deepEqual(event, impact)
  assert.equal(impact.surfaceId, passes[0].id)
  const waves = passes[0].surface.material.uniforms.uImpacts.value as InstanceType<typeof T.Vector4>[]
  let verifiedPoint = false
  for (const f of [Math.ceil(impact.seconds * 24), 0, Math.ceil(impact.seconds * 24)]) {
    component.drawAt({ el, clock: clockAt(f, 72) })
    // 镜头只提出意图，宿主可锁定不同视图。投影不得读取组件的候选相机。
    finalView.copy(o.camera, false)
    finalView.position.x += 0.35
    finalView.updateMatrixWorld(true)
    const projected = domain.read('hud', 'label', (60 + f) / 24)
    assert.ok(projected && 'seconds' in projected)
    // HUD 按全片秒读取，投影与同一角色的触水事件都以来源实例首帧为零点。
    assert.equal(projected.seconds, f / 24)
    const target = groups[0].entities.find((entity: { id: string }) => entity.id === 'jump').object
    const world = target.getWorldPosition(new T.Vector3())
    const expected = world.clone().project(finalView)
    if (projected.point) {
      verifiedPoint = true
      assert.ok(Math.abs(expected.x - world.clone().project(o.camera).x) > 1e-6)
      assert.ok(Math.abs(projected.point[0] - (expected.x + 1) * 160) < 1e-6)
      assert.ok(Math.abs(projected.point[1] - (1 - expected.y) * 90) < 1e-6)
    }
    assert.equal(
      waves.some((w) => w.w > 0 && w.z >= 0 && w.x === impact.worldPoint[0] && w.y === impact.worldPoint[2]),
      f > 0
    )
  }
  assert.ok(verifiedPoint, '至少有一个样本可核验投影坐标')
})

test('一条源接触在半速剪切、停格和倒放中驱动真实水面与喷溅', async () => {
  const { bindSourcePlayback, createSourcePlayback } =
    await import('../../../packages/engine/scene3d/src/source-playback.ts')
  const frames = 192
  const fps = 24
  const shotSpec = {
    camera,
    sky,
    water: { size: [10, 10], level: 0, color: 'color.accent', segments: 8 },
    cast: { dives: [{ id: 'diver', launch: [0, 2, 0], velocity: [1, 2, 0], takeoff: 24 }] },
    spray: { count: 8, radius: 0.04 }
  }
  const open = async (start: number, playback?: ReturnType<typeof createSourcePlayback>, cameraSpec = camera) => {
    const startFrame = start * fps
    const clock = (t: number) => ({
      fps,
      projectSeconds: t,
      instanceStartFrame: startFrame,
      localFrame: (t - start) * fps,
      validFrames: frames
    })
    const domain = createDomainMount([
      { instancePath: 'shot/test', declaredPath: 'shot/test', pointer: '/components/0/solve', solve: { level: 'L0' } }
    ])
    const o = {
      ...host(),
      frames,
      clock: clock(start),
      domain,
      composition: { width: 320, height: 180 },
      entityGroup() {}
    }
    if (playback) bindSourcePlayback(o, playback)
    const result = sdk
      .bind(theme, { shader: () => new T.ShaderMaterial(), planarReflection() {} })
      .direct(o, { ...shotSpec, camera: cameraSpec })
    await domain.prepare()
    const water = o.scene.getObjectByName('water') as any
    const spray = o.scene.children.find((child: any) => child.geometry?.parameters?.radius === 0.04) as any
    assert.ok(spray)
    return {
      impact: result.impacts[0],
      sample(t: number) {
        result.setFrame(clock(t))
        return { wave: water.material.uniforms.uImpacts.value[0].z, drops: spray.count, view: o.camera.position.x }
      }
    }
  }
  const original = await open(0)
  const event = original.impact
  assert.equal(event.kind, 'enter')
  const clip = createSourcePlayback({
    outputStart: 10,
    outputEnd: 14,
    anchorOutput: 12,
    anchorSource: event.seconds,
    rate: 0.5
  })
  // Start at the exactly represented source contact on the right of the cut.
  const left = await open(10, clip)
  const right = await open(12, clip, {
    ...camera,
    points: [
      [4, 2, 5],
      [5, 2, 5]
    ]
  })
  assert.deepEqual(left.impact, event)
  assert.deepEqual(right.impact, event)
  assert.deepEqual(clip.eventOccurrences([event], 10, 12), [])
  assert.deepEqual(clip.eventOccurrences([event], 12, 14), [{ event, t: 12 }])
  assert.equal(left.sample(11.75).drops, 0)
  assert.equal(left.sample(11.75).wave, -1)
  const r = right.sample(12)
  const l = left.sample(12)
  assert.deepEqual([r.wave, r.drops, l.wave, l.drops], [0, 8, 0, 8])
  assert.equal(r.view, 4, 'camera uses right shot local time, not the retimed performance')
  assert.ok(l.view > 0 && l.view < 1)
  assert.equal(right.sample(12.25).wave, 0.125)
  assert.deepEqual(right.sample(12), r)

  const frozen = createSourcePlayback({
    outputStart: 12,
    outputEnd: 13,
    anchorOutput: 12,
    anchorSource: event.seconds,
    rate: 0
  })
  const still = await open(12, frozen)
  assert.deepEqual(frozen.eventOccurrences([event], 12, 13), [])
  assert.equal(still.sample(12.5).wave, 0)
  assert.equal(still.sample(12.5).drops, 8)
  const backward = createSourcePlayback({
    outputStart: 12,
    outputEnd: 14,
    anchorOutput: 13,
    anchorSource: event.seconds,
    rate: -0.5
  })
  const reverse = await open(12, backward)
  assert.deepEqual(backward.eventOccurrences([event], 12, 14), [{ event, t: 13 }])
  assert.equal(reverse.sample(13.25).drops, 0)
  assert.equal(reverse.sample(13).wave, 0)
  assert.equal(reverse.sample(13).drops, 8)
  assert.equal(reverse.sample(12.75).wave, 0.125)
})

test('源事件按输出半开边界归属，倒放保留源起点并排除源末点', async () => {
  const { createSourcePlayback } = await import('../../../packages/engine/scene3d/src/source-playback.ts')
  const playback = createSourcePlayback({
    outputStart: 0,
    outputEnd: 1,
    anchorOutput: 0,
    anchorSource: 5,
    rate: -1
  })
  const first = { seconds: 5 },
    mid = { seconds: 4.5 },
    end = { seconds: 4 }
  assert.deepEqual(playback.eventOccurrences([end, mid, first], 0, 0.5), [{ event: first, t: 0 }])
  assert.deepEqual(playback.eventOccurrences([end, mid, first], 0.5, 1), [{ event: mid, t: 0.5 }])
  assert.throws(() => playback.sample({ ...clockAt(0), projectSeconds: 1 }), /sample outside clip/)
})
