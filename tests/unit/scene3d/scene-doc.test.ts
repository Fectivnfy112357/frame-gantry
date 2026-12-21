import { WATER_VERT } from '../../../packages/engine/scene3d/src/environment/water.ts'
import { scenePreparationInputs } from '../../../packages/engine/scene3d/src/scene-doc.ts'
import { sceneInputSignature } from '../../../packages/engine/scene3d/src/scene-preparation.ts'
import { prepareTerrainMesh, terrainMeshInput } from '../../../packages/engine/scene3d/src/terrain/mesh.ts'
import type { TerrainColorBand } from '../../../packages/engine/scene3d/src/materials/terrain.ts'
import { sampleWake } from '../../../packages/engine/scene3d/src/environment/wake.ts'
import { beamPose } from '../../../packages/engine/scene3d/src/geometry/alignment.ts'
import { routeSamples, createCurveQuery } from '../../../packages/engine/scene3d/src/geometry/route.ts'
import { dropletSample } from '../../../packages/engine/scene3d/src/environment/spray.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE_CORE from 'three'
import { firstLiveWaterWave } from '../../../packages/engine/scene3d/src/environment/wave-window.ts'
import {
  raySurface,
  waterTrack,
  createModelDoc,
  createSceneDoc,
  SceneDocError,
  heightFieldOf,
  validateSceneDoc
} from '../../../packages/engine/scene3d/src/index.ts'

/**
 * 场景描述的单元判据。
 * 验收口径直接的 行：地形与物理同源、水面时间只取帧号、相机位姿可 seek。
 * 这里用真实 three（node 侧构造，不起 WebGL）；着色器只在渲染期编译，不影响构造判据。
 */
const TOKENS: Record<string, string> = {
  'color.surface': '#1f2937',
  'color.muted': '#94a3b8',
  'color.accent': '#38bdf8',
  'color.text': '#e2e8f0',
  'material.roughness': '0.55',
  'material.metalness': '0.2',
  'light.key.color': '#ffffff',
  'light.key.intensity': '1.4',
  'light.fill.color': '#7fb3ff',
  'light.fill.intensity': '0.5',
  'light.ambient.color': '#22303f',
  'light.ambient.intensity': '0.35',
  'light.shadow.softness': '0.35',
  'camera.fov': '42'
}
const resolveToken = (t: string): string | null => TOKENS[t] ?? null
const clockAt = (frame: number, fps = 24) => ({
  fps,
  projectSeconds: (60 + frame) / fps,
  instanceStartFrame: 60,
  localFrame: frame,
  validFrames: 216
})
const modelApi = createModelDoc({ THREE: THREE_CORE, resolveToken })
const sceneApi = createSceneDoc({ THREE: THREE_CORE, resolveToken, buildModel: modelApi.build })

const ROCK = {
  materials: { stone: { base: 'color.muted' } },
  nodes: [{ id: 'body', type: 'box', size: [1, 1, 1], material: 'stone' }]
}

function sceneDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    terrain: {
      size: [20, 20],
      segments: 16,
      heightScale: 3,
      seed: 7,
      colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
    },
    sky: {
      kind: 'gradient',
      zenith: 'color.surface',
      horizon: 'color.muted',
      sun: { elevation: 32, azimuth: 40 }
    },
    lights: [{ id: 'sun', type: 'sun', direction: [0.4, 0.8, 0.3], shadow: true }],
    entities: [
      {
        id: 'rock-a',
        model: 'rock',
        transform: { position: [2, 0.5, -1] },
        physics: { motion: 'static', collider: { shape: 'box', size: [1, 1, 1] } }
      }
    ],
    camera: {
      type: 'path',
      points: [
        [0, 3, 12],
        [4, 2.4, 8],
        [0, 3, 4]
      ],
      lookAt: [0, 1, 0]
    },
    timeline: { durationFrames: 216 }
  }
  return { ...base, ...over }
}

test('UT-SCENE-01 同种子同参数 → 同高度数组与同摘要；换种子必变', () => {
  const spec = {
    size: [20, 20] as [number, number],
    segments: 16,
    heightScale: 3,
    seed: 7,
    colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
  }
  const a = heightFieldOf(spec)
  const b = heightFieldOf(spec)
  assert.deepEqual(Array.from(a.heights), Array.from(b.heights), 'same params must give the same height array')
  assert.equal(a.digest, b.digest, 'digest must match')
  const c = heightFieldOf({ ...spec, seed: 8 })
  assert.notEqual(a.digest, c.digest, 'a different seed must change the height field')
  assert.ok(
    a.heights.some((h) => h !== 0),
    'terrain must not be flat'
  )
})

test('UT-SCENE-02 地形与物理同源：网格顶点就取 heights 里的那一项，heightAt 只插值同一份数组', () => {
  const doc = sceneDoc()
  const built = sceneApi.build(doc, { models: { rock: ROCK } })
  assert.ok(built.terrain, 'terrain must be built')
  const t = built.terrain!
  const pos = t.mesh.geometry.attributes.position
  const n = t.segments
  // 顶点顺序 (iy, ix) 行优先：顶点 y 必须逐项等于物理侧读的 heights 数组
  for (let i = 0; i < pos.count; i++) {
    assert.equal(pos.getY(i), t.heights[i], 'vertex ' + i + ' must equal heights[' + i + ']')
  }
  // 网格点上的 heightAt 等于数组元素：物理侧不是第二份噪声采样
  for (const [ix, iy] of [
    [0, 0],
    [3, 5],
    [n, n],
    [n, 0],
    [0, n]
  ]) {
    const x = ((ix as number) / n) * t.size[0] - t.size[0] / 2
    const z = ((iy as number) / n) * t.size[1] - t.size[1] / 2
    const want = t.heights[(iy as number) * (n + 1) + (ix as number)] as number
    assert.ok(
      Math.abs(t.heightAt(x, z) - want) < 1e-6,
      'heightAt(' + x + ',' + z + ') must equal heights[' + iy + ',' + ix + ']'
    )
  }
  // 两次构造同摘要：地形与实体都按确定规则生成
  const again = sceneApi.build(doc, { models: { rock: ROCK } })
  assert.equal(built.digest, again.digest, 'two builds of the same scene must produce the same digest')
})

test('地形射线按实际绘制三角形取有界支撑，不夹取场边缘', () => {
  const terrain = sceneApi.build(
    sceneDoc({
      terrain: {
        size: [8, 8],
        segments: 8,
        heightScale: 2,
        seed: 17,
        colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
      },
      entities: []
    })
  ).terrain!
  const mesh = terrain.mesh
  mesh.updateMatrixWorld(true)
  const [a, b, c, d] = [40, 41, 49, 50].map((i) => terrain.heights[i]!)
  const triangle = (2 * a! + b! + c!) / 4
  const bilinear = (9 * a! + 3 * b! + 3 * c! + d!) / 16
  const probe = (x: number) => terrain.raySurface([x, 5, 0.25], [0, -1, 0], 10)
  const [hit] = probe(0.25)
  assert.ok(hit)
  assert.ok(Math.abs(hit.worldPoint[1] - triangle) < 1e-12)
  assert.ok(Math.abs(hit.distance - (5 - triangle)) < 1e-12)
  const nearest = terrain.closestSurface(hit.worldPoint, 1)
  assert.ok(nearest && nearest.distance < 1e-12)
  assert.equal(nearest.faceId, hit.faceId)
  assert.ok(Math.abs(terrain.heightAt(0.25, 0.25) - bilinear) < 1e-12)
  assert.notEqual(triangle, bilinear)
  const vertical = (x: number, z: number) => terrain.raySurface([x, 5, z], [0, -1, 0], 10)[0]?.worldPoint[1]
  assert.ok(Math.abs(vertical(0.5, 0.5)! - (b! + c!) / 2) < 1e-12, 'shared diagonal uses its two vertices')
  assert.ok(Math.abs(vertical(0.75, 0.75)! - (b! + c! + 2 * d!) / 4) < 1e-12, 'other side uses its own face')
  assert.equal(vertical(5, 5), undefined)
  assert.equal(terrain.heightAt(5, 5), terrain.heightAt(4, 4), 'legacy non-contact scalar deliberately clamps')
  assert.deepEqual(probe(5), [])
  assert.ok(terrain.heightAt(5, 0.25) !== 0, '标量场保留域外夹取，不能代做支撑查询')
  mesh.geometry.setDrawRange(0, hit.faceId * 3)
  assert.deepEqual(probe(0.25), [], '移除原三角形后原地不再有支撑')
  mesh.geometry.setDrawRange(0, Infinity)
  assert.equal(probe(0.25)[0]!.faceId, hit.faceId)
  mesh.position.x = 8
  mesh.updateMatrixWorld(true)
  assert.deepEqual(probe(0.25), [])
  assert.equal(probe(8.25)[0]!.faceId, hit.faceId, '平移后读取同一局部三角形')
})

test('UT-SCENE-03 水面相位按项目时钟求值：不累加、与帧率和调用顺序无关', () => {
  const doc = sceneDoc({
    // 角速度按弧度/秒：0.07 × 24 与旧「每帧 0.07」在 24 fps 下等值
    water: { level: 0.4, size: [20, 20], color: 'color.accent', amplitude: 0.2, angularSpeed: 1.68 }
  })
  const angularSpeed = 1.68
  for (const fps of [24, 30, 60, 120]) {
    const built = sceneApi.build(doc, { models: { rock: ROCK }, clock: clockAt(0, fps) })
    assert.ok(built.water, 'water must be built')
    const water = built.water
    const at = (seconds: number) => {
      const clock = clockAt(seconds * fps, fps)
      water.setFrame(clock)
      const uniform = water.mesh.material.uniforms.uPhase.value
      assert.equal(uniform, water.phaseAt(clock))
      return uniform
    }
    for (const seconds of [5, 1 / 8, 0, 5, 2, 1 / 8]) {
      assert.equal(at(seconds), seconds * angularSpeed, `phase at ${seconds}s / ${fps}fps`)
    }
  }
})

test('水面按宿主提供的非零实例起点和分数帧时钟采样', () => {
  const doc = sceneDoc({
    terrain: null,
    entities: [],
    water: { angularSpeed: 1.44, level: 0, size: [12, 24], color: 'color.accent' }
  })
  const built = sceneApi.build(doc, { clock: clockAt(0) })
  built.water!.setFrame({
    fps: 24,
    projectSeconds: 2.5208333333333335,
    instanceStartFrame: 60,
    localFrame: 0.5,
    validFrames: 216
  })
  assert.equal(built.water!.mesh.material.uniforms.uPhase.value, 0.03)
})

test('缺少水面帧率在创建任何 Three 资源前拒绝', () => {
  let allocations = 0
  const THREE = new Proxy(THREE_CORE, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if (typeof value !== 'function') return value
      return new Proxy(value, {
        construct(constructor, args, newTarget) {
          allocations++
          return Reflect.construct(constructor, args, newTarget)
        }
      })
    }
  })
  const api = createSceneDoc({ THREE, resolveToken, buildModel: modelApi.build })
  const doc = sceneDoc({ water: { angularSpeed: 1.44, level: 0, size: [12, 24], color: 'color.accent' } })
  assert.throws(() => api.build(doc), /E_SCENE_FPS/)
  assert.equal(allocations, 0)
})

test('明确水面角速度不随项目帧率改变且拒绝默认和遗留字段', () => {
  const water = { level: 0, size: [12, 24], color: 'color.accent' }
  for (const fps of [24, 30, 60, 120]) {
    const built = sceneApi.build(sceneDoc({ terrain: null, entities: [], water: { ...water, angularSpeed: 1.44 } }), {
      clock: clockAt(0, fps)
    })
    assert.equal(built.water!.phaseAt(clockAt(fps, fps)), 1.44)
    assert.equal(built.water!.phaseAt(clockAt(fps / 2, fps)), 0.72)
    assert.equal(built.water!.phaseAt(clockAt(fps / 8, fps)), 0.18)
  }
  assert.doesNotThrow(() => validateSceneDoc(sceneDoc({ water: { ...water, angularSpeed: 100 } })))
  for (const angularSpeed of [undefined, 0, -1, Infinity, NaN])
    assert.throws(() => validateSceneDoc(sceneDoc({ water: { ...water, angularSpeed } })), /\/water\/angularSpeed/)
  for (const value of [
    { ...water, speed: 1.44 },
    { ...water, speed: 1.44, angularSpeed: 1.44 }
  ])
    assert.throws(() => validateSceneDoc(sceneDoc({ water: value })), /\/water\/speed/)
})

test('水面高光使用首个主光的方向和强度，缺少主光时跟随天空太阳', () => {
  const doc = sceneDoc({
    water: { angularSpeed: 1.44, level: 0, size: [12, 24], color: 'color.accent', amplitude: 0 },
    terrain: null,
    entities: []
  })
  const read = (lights: unknown[]) => sceneApi.build({ ...doc, lights }, { clock: clockAt(0) })
  const built = read([
    { id: 'key', type: 'sun', direction: [0, 3, -4], shadow: true },
    { id: 'secondary', type: 'sun', direction: [0, 1, 0] }
  ])
  const direct = built.water!.mesh.material.uniforms
  const adopted = new THREE_CORE.Vector3(0, 0.6, -0.8)
  const skyDisc = built.root.getObjectByName('sky').material.uniforms.uSunDir.value
  const key = built.lights.find(({ id }) => id === 'key')!.light
  const secondary = built.lights.find(({ id }) => id === 'secondary')!.light
  assert.ok(skyDisc.distanceTo(adopted) < 1e-6)
  assert.equal(key.castShadow, true)
  built.root.updateMatrixWorld(true)
  key.shadow.updateMatrices(key)
  const towardSun = key.shadow.camera.getWorldDirection(new THREE_CORE.Vector3()).negate()
  assert.ok(towardSun.distanceTo(adopted) < 1e-6)
  assert.deepEqual(secondary.position.clone().normalize().toArray(), [0, 1, 0])
  assert.ok(direct.uSun.value.distanceTo(new THREE_CORE.Vector3(0, 0.6, -0.8)) < 1e-6)
  assert.deepEqual(direct.uSunColor.value.toArray(), [1.4, 1.4, 1.4])
  assert.equal(direct.uAmp.value, 0)
  assert.equal(direct.uImpacts, undefined)
  const withoutLights = read([])
  const sky = withoutLights.water!.mesh.material.uniforms
  assert.deepEqual(
    sky.uSun.value.toArray(),
    withoutLights.root.getObjectByName('sky').material.uniforms.uSunDir.value.toArray()
  )
  assert.ok(Math.abs(sky.uSun.value.y - Math.sin((32 * Math.PI) / 180)) < 1e-6)
  assert.ok(Math.abs(Math.atan2(sky.uSun.value.x, sky.uSun.value.z) - (40 * Math.PI) / 180) < 1e-6)
})

test('无水场景不构造水面平面几何或着色材质，合法水面各构造一次', () => {
  let planes = 0
  let shaders = 0
  const RealPlane = THREE_CORE.PlaneGeometry
  const RealShader = THREE_CORE.ShaderMaterial
  const THREE = {
    ...THREE_CORE,
    ShaderMaterial: class extends RealShader {
      constructor(...args: any[]) {
        super(...args)
        if (this.vertexShader === WATER_VERT) shaders++
      }
    },
    PlaneGeometry: class extends RealPlane {
      constructor(...args: any[]) {
        super(...args)
        planes++
      }
    }
  }
  const api = createSceneDoc({ THREE, resolveToken, buildModel: modelApi.build })
  const doc = sceneDoc({ water: null, terrain: null, entities: [] })
  const input = { clock: clockAt(0) }
  assert.equal(api.build(doc, input).water, null)
  assert.deepEqual({ planes, shaders }, { planes: 0, shaders: 0 })
  assert.throws(() => api.build(doc, { ...input, waveSources: [] }), /water interactions require a surface/)
  assert.deepEqual({ planes, shaders }, { planes: 0, shaders: 0 })
  assert.ok(
    api.build({ ...doc, water: { angularSpeed: 1.44, level: 0, size: [4, 4], color: 'color.accent' } }, input).water
  )
  assert.deepEqual({ planes, shaders }, { planes: 1, shaders: 1 })
})

test('宿主有效帧数决定相机路径端点，分数帧按线性路径采样，单帧保持起点', () => {
  const camera = {
    type: 'path',
    points: [
      [0, 1, 2],
      [8, 5, 2]
    ],
    lookAt: [
      [0, 0, 0],
      [0, 8, 0]
    ],
    ease: 'linear'
  }
  const build = (validFrames: number) =>
    sceneApi.build(sceneDoc({ camera }), {
      models: { rock: ROCK },
      clock: { fps: 24, projectSeconds: 1, instanceStartFrame: 24, localFrame: 0, validFrames }
    }).camera
  const path = build(5)
  assert.deepEqual(path.poseAt(4), { position: [8, 5, 2], lookAt: [0, 8, 0] })
  assert.deepEqual(path.poseAt(1.5), { position: [3, 2.5, 2], lookAt: [0, 3, 0] })
  assert.deepEqual(build(1).poseAt(0.5), { position: [0, 1, 2], lookAt: [0, 0, 0] })
})

test('UT-SCENE-04 相机位姿是帧号的纯函数（含 path / handheld / fixed）', () => {
  const pathScene = sceneApi.build(sceneDoc(), { models: { rock: ROCK } })
  const p1 = pathScene.camera.poseAt(120)
  pathScene.camera.poseAt(0)
  pathScene.camera.poseAt(215)
  const p2 = pathScene.camera.poseAt(120)
  assert.deepEqual(p1, p2, 'path camera must be seek-stable')
  const head = pathScene.camera.poseAt(0)
  const tail = pathScene.camera.poseAt(216)
  assert.notDeepEqual(head.position, tail.position, 'path camera must move across the shot')

  const handheldDoc = sceneDoc({ camera: { type: 'handheld', position: [0, 3, 10], lookAt: [0, 1, 0], seed: 41 } })
  const h1 = sceneApi.build(handheldDoc, { models: { rock: ROCK } })
  const q1 = h1.camera.poseAt(90)
  h1.camera.poseAt(11)
  const q2 = h1.camera.poseAt(90)
  assert.deepEqual(q1, q2, 'handheld noise must read only the frame number')
  const h2 = sceneApi.build(
    sceneDoc({ camera: { type: 'handheld', position: [0, 3, 10], lookAt: [0, 1, 0], seed: 42 } }),
    { models: { rock: ROCK } }
  )
  assert.notDeepEqual(h1.camera.poseAt(90), h2.camera.poseAt(90), 'a different seed must give a different shake')

  const fixed = sceneApi.build(sceneDoc({ camera: { type: 'fixed', position: [1, 2, 3], lookAt: [0, 0, 0] } }), {
    models: { rock: ROCK }
  })
  assert.deepEqual(fixed.camera.poseAt(0), fixed.camera.poseAt(215), 'fixed camera ignores the frame')
})

test('UT-SCENE-05 实体按 id 排序后构造：书写顺序不是结果的一部分', () => {
  const entities = [
    {
      id: 'z-rock',
      model: 'rock',
      transform: { position: [3, 0.5, 0] },
      physics: { motion: 'static', collider: { shape: 'box', size: [1, 1, 1] } }
    },
    {
      id: 'a-rock',
      model: 'rock',
      transform: { position: [-3, 0.5, 0] },
      physics: { motion: 'static', collider: { shape: 'box', size: [1, 1, 1] } }
    },
    {
      id: 'm-rock',
      model: 'rock',
      transform: { position: [0, 0.5, 2] },
      physics: { motion: 'dynamic', collider: { shape: 'box', size: [1, 1, 1] } }
    }
  ]
  const forward = sceneApi.build(sceneDoc({ entities }), { models: { rock: ROCK } })
  const reversed = sceneApi.build(sceneDoc({ entities: [...entities].reverse() }), { models: { rock: ROCK } })
  assert.deepEqual(
    forward.entities.map((e) => e.id),
    ['a-rock', 'm-rock', 'z-rock']
  )
  assert.deepEqual(
    reversed.entities.map((e) => e.id),
    ['a-rock', 'm-rock', 'z-rock']
  )
  assert.equal(forward.digest, reversed.digest, 'construction order must not change the scene digest')
})

test('UT-SCENE-06 物理形状在文档里声明并原样带出（不从网格推）', () => {
  const built = sceneApi.build(sceneDoc(), { models: { rock: ROCK } })
  const e = built.entities[0]!
  assert.equal(e.physics.motion, 'static')
  assert.deepEqual(e.physics.collider, { shape: 'box', size: [1, 1, 1] })
  assert.ok(Math.abs(e.bounds.size[0] - 1) < 1e-6, 'box model bounds are 1m on x')
})

test('follow camera uses the current world pose and cannot follow a retired object generation', () => {
  const built = sceneApi.build(sceneDoc({ camera: { type: 'follow', target: 'rock-a', distance: 4, height: 2 } }), {
    models: { rock: ROCK }
  })
  const entity = built.entities[0]!
  const stage = new THREE_CORE.Group()
  stage.position.set(10, 20, 30)
  built.root.scale.set(2, 2, 2)
  stage.add(built.root)

  assert.deepEqual(built.camera.poseAt(15.5), { position: [14, 23, 32], lookAt: [14, 21, 28] })
  entity.object.position.set(1, 3, 2)
  assert.deepEqual(built.camera.poseAt(3), { position: [12, 28, 38], lookAt: [12, 26, 34] })

  built.root.remove(entity.object)
  built.root.add(entity.object)
  assert.throws(() => built.camera.poseAt(3), /E_SCENE_BINDING_STALE: camera\/target\/rock-a/)
})

test('UT-SCENE-07 结构化校验：未知字段、范围、引用完整性、尺度匹配、时间线为正都明确拒绝', () => {
  const cases: Array<{ name: string; doc: Record<string, unknown>; code: string }> = [
    { name: 'unknown top field', doc: { ...sceneDoc(), heightmap: 1 }, code: 'E_SCENE_UNKNOWN_FIELD' },
    {
      name: 'segments out of range',
      doc: sceneDoc({ terrain: { ...(sceneDoc().terrain as Record<string, unknown>), segments: 2 } }),
      code: 'E_SCENE_NUMBER'
    },
    {
      name: 'literal colour',
      doc: sceneDoc({
        terrain: {
          ...(sceneDoc().terrain as Record<string, unknown>),
          colorBand: { low: '#123456', mid: 'color.muted', high: 'color.text' }
        }
      }),
      code: 'E_SCENE_COLOR_LITERAL'
    },
    { name: 'timeline zero', doc: sceneDoc({ timeline: { durationFrames: 0 } }), code: 'E_SCENE_NUMBER' },
    {
      name: 'follow target missing',
      doc: sceneDoc({ camera: { type: 'follow', target: 'nope', distance: 4, height: 2 } }),
      code: 'E_SCENE_REF_MISSING'
    },
    {
      name: 'duplicate entity id',
      doc: sceneDoc({
        entities: [
          { id: 'dup', model: 'rock', physics: { motion: 'static', collider: { shape: 'box', size: [1, 1, 1] } } },
          { id: 'dup', model: 'rock', physics: { motion: 'static', collider: { shape: 'box', size: [1, 1, 1] } } }
        ]
      }),
      code: 'E_SCENE_ENTITY_ID'
    }
  ]
  for (const c of cases) {
    assert.throws(
      () => validateSceneDoc(c.doc),
      (err: unknown) => (err as SceneDocError).code === c.code,
      c.name + ' must raise ' + c.code
    )
  }
  // 模型引用缺失在构造期发现（校验阶段还没有 models 表）
  assert.throws(
    () => sceneApi.build(sceneDoc(), { models: {} }),
    (err: unknown) => (err as SceneDocError).code === 'E_SCENE_REF_MISSING',
    'unknown model name must be refused'
  )
  // 物理碰撞体与模型尺度不匹配：不能是「与模型无关的另一个尺寸」
  assert.throws(
    () =>
      sceneApi.build(
        sceneDoc({
          entities: [
            { id: 'rock-a', model: 'rock', physics: { motion: 'static', collider: { shape: 'box', size: [3, 3, 3] } } }
          ]
        }),
        { models: { rock: ROCK } }
      ),
    (err: unknown) => (err as SceneDocError).code === 'E_SCENE_COLLIDER_SCALE',
    'collider must match the model scale'
  )
})

test('UT-SCENE-08 颜色位拿到数值 token 时明确报错（three 只会警告并继续画）', () => {
  const api = createSceneDoc({
    THREE: THREE_CORE,
    resolveToken: (t) => (t === 'color.surface' ? '0.55' : resolveToken(t)),
    buildModel: modelApi.build
  })
  assert.throws(
    () => api.build(sceneDoc(), { models: { rock: ROCK } }),
    (err: unknown) => (err as SceneDocError).code === 'E_SCENE_TOKEN_TYPE',
    'a numeric token must not be accepted where a colour is required'
  )
})

test('UT-SCENE-09 缺 token 明确报错，不回落默认色', () => {
  const api = createSceneDoc({
    THREE: THREE_CORE,
    resolveToken: () => null,
    buildModel: modelApi.build
  })
  assert.throws(
    () => api.build(sceneDoc(), { models: { rock: ROCK } }),
    (err: unknown) => (err as SceneDocError).code === 'E_SCENE_TOKEN_MISSING',
    'missing theme token must be an explicit error'
  )
})

test('梁的截面保持右手系，垂直与参考轴平行都能命中端点', () => {
  for (const to of [
    [0, 3, 0],
    [0, 0, 2],
    [2, -2, 1]
  ] as [number, number, number][]) {
    const pose = beamPose(THREE_CORE, [0, 0, 0], to, [0.25, 0.5])
    assert.ok(pose.determinant() > 0)
    assert.ok(new THREE_CORE.Vector3(0, -0.5, 0).applyMatrix4(pose).length() < 1e-9)
    assert.ok(new THREE_CORE.Vector3(0, 0.5, 0).applyMatrix4(pose).distanceTo(new THREE_CORE.Vector3(...to)) < 1e-9)
  }
  assert.throws(() => beamPose(THREE_CORE, [0, 0, 0], [0, 0, 0], [1, 1]), /E_BEAM_LENGTH/)
  assert.deepEqual(
    routeSamples(
      [
        [0, 0, 0],
        [0.25, 0, 0],
        [0.25, 0.75, 0]
      ],
      0.5
    ),
    [
      [0, 0, 0],
      [0.25, 0.25, 0],
      [0.25, 0.75, 0]
    ]
  )
  assert.deepEqual(
    routeSamples(
      [
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 1],
        [0, 0, 1],
        [0, 0, 0]
      ],
      1,
      true
    ),
    [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1]
    ]
  )
  assert.throws(
    () =>
      routeSamples(
        [
          [0, 0, 0],
          [0, 0, 0]
        ],
        1
      ),
    /E_ROUTE_LENGTH/
  )
})

test('水面按来源查询排除初始浸没冲击，缺失来源拒绝', () => {
  const track = waterTrack(
    'stone',
    'body',
    'pool',
    [
      { frame: 0, position: [0, -1, 0] },
      { frame: 24, position: [0, 1, 0] },
      { frame: 48, position: [1, -1, 0] }
    ],
    0,
    24
  )
  const doc = sceneDoc({
    entities: [],
    terrain: null,
    water: { angularSpeed: 1.44, level: 0, size: [40, 40], color: 'color.accent' }
  })
  const source = track.contactSource('shot')
  const foreign = waterTrack(
    'other',
    'body',
    'pool',
    [
      { frame: 0, position: [0, -1, 0] },
      { frame: 24, position: [0, 1, 0] }
    ],
    0,
    24
  )
  assert.throws(
    () =>
      sceneApi.build(doc, { clock: clockAt(0, 24), waveSources: [{ contacts: foreign.entries, wakes: [], source }] }),
    /E_WATER_EVENT_ORIGIN/
  )
  assert.throws(
    () => sceneApi.build(doc, { clock: clockAt(0, 24), waveSources: [{ contacts: track.entries, wakes: [] }] } as any),
    /E_SCENE_SHAPE/
  )
  const water = sceneApi.build(doc, {
    clock: clockAt(0, 24),
    waveSources: [{ contacts: track.entries, wakes: [], source }]
  }).water!
  const waves = water.mesh.material.uniforms.uImpacts.value
  water.setFrame(clockAt(0, 24))
  assert.ok(waves.every((wave: any) => wave.z < 0))
  water.setFrame(clockAt(36, 24))
  assert.equal(waves.filter((wave: any) => wave.z >= 0).length, 1)
})

test('入水时刻、波源和弹道水滴同源，沉水、上岸和岸边移动不重复产生冲击', () => {
  const fps = 24
  const keys: Array<{ frame: number; position: [number, number, number] }> = [
    { frame: 0, position: [0, 1, 0] },
    { frame: 5, position: [5, 1, 0] },
    { frame: 10, position: [10, -1, 0] },
    { frame: 12, position: [12, -1, 0] },
    { frame: 120, position: [3, 1, 0] },
    { frame: 130, position: [4, 0, 2] },
    { frame: 131, position: [4, -0.1, 2] }
  ]
  const track = waterTrack('orb', 'body', 'pool', keys, 0, fps)
  assert.deepEqual(waterTrack('orb', 'body', 'pool', keys.slice(0, -1), 0, fps).entries, track.entries.slice(0, 1))
  assert.deepEqual(
    track.entries.map((e) => e.seconds * fps),
    [7.5, 130]
  )
  const hit = track.entries[0]!
  assert.deepEqual(track.at(hit.seconds * fps), [7.5, 0, 0])
  assert.deepEqual(dropletSample(hit, 2, 0)?.position ?? null, hit.worldPoint)
  assert.equal(dropletSample(hit, 2, -0.1)?.position ?? null, null)
  assert.ok(dropletSample(hit, 2, 0.1)!.position[1] > 0)
  assert.equal(dropletSample(hit, 2, 2)?.position ?? null, null)
  assert.deepEqual(
    sampleWake(track.surfaceTimeline, 2 / fps, 1, () => true).find((e) => e.seconds === 11.5 / fps)?.worldPoint,
    [11.5, 0, 0]
  )
  const doc = sceneDoc({
    entities: [],
    terrain: null,
    water: { angularSpeed: 1.44, level: 0, size: [40, 40], color: 'color.accent' }
  })
  const other = waterTrack('ball', 'body', 'pool', keys, 0, fps)
  const source = track.contactSource('shot')
  assert.throws(
    () => sceneApi.build(doc, { clock: clockAt(0, fps), impacts: { entries: [hit] } } as any),
    /E_SCENE_UNKNOWN/
  )
  assert.throws(
    () => sceneApi.build(doc, { clock: clockAt(0, fps), waveSources: { contacts: [null], wakes: [] } } as any),
    /E_SCENE_SHAPE/
  )
  const water = sceneApi.build(doc, {
    clock: clockAt(0, fps),
    waveSources: [
      { contacts: track.entries, wakes: [], source },
      { contacts: [other.entries[0]!], wakes: [], source: other.contactSource('shot') }
    ]
  }).water!
  const waves = water.mesh.material.uniforms.uImpacts.value
  assert.equal(waves.length, 2)
  water.setFrame(clockAt(8, fps))
  assert.ok(Math.abs(waves[0].z - 0.5 / fps) < Number.EPSILON)
  assert.ok(Math.abs(waves[1].z - 0.5 / fps) < Number.EPSILON)
  water.setFrame(clockAt(130, fps))
  assert.equal(waves[0].x, 4)
  assert.equal(waves[1].z, -1)
  water.setFrame(clockAt(7, fps))
  assert.equal(waves[0].z, -1)
  water.setFrame(clockAt(8, fps))
  assert.equal(waves[0].x, 7.5)
  assert.ok(Math.abs(waves[0].z - 0.5 / fps) < Number.EPSILON)
  const wakeWater = sceneApi.build(doc, {
    clock: clockAt(0, fps),
    waveSources: [{ contacts: [], wakes: sampleWake(track.surfaceTimeline, 2 / fps, 1, () => true), source }]
  }).water!
  wakeWater.setFrame(clockAt(11.5, fps))
  const activeWakes = wakeWater.mesh.material.uniforms.uImpacts.value.filter((wave: any) => wave.z >= 0)
  assert.deepEqual(
    activeWakes.map((wave: any) => wave.x),
    [9.5, 11.5]
  )
  assert.throws(
    () =>
      sceneApi.build(doc, {
        clock: clockAt(0, fps),
        waveSources: [{ contacts: [hit, { ...hit, surfaceId: 'ocean' }], wakes: [], source }]
      }),
    /E_WATER_EVENT_ORIGIN/
  )
})

test('路线按米等分时先使用段内比例，不产生尺度溢出或下溢', () => {
  const expected = [
    [0, 0, 0],
    [0, 1.75, 0],
    [0.5, 3, 0],
    [2.25, 3, 0],
    [4, 3, 0]
  ]
  for (const a of [1, 1e-180, 1e180]) {
    const origin: [number, number, number] = [0, 0, 0]
    const middle: [number, number, number] = [0, 3 * a, 0]
    const end: [number, number, number] = [4 * a, 3 * a, 0]
    const path = [origin, origin, middle, middle, end, end]
    const read = routeSamples(path, 2 * a)
    const reversed = routeSamples([...path].reverse(), 2 * a)
    assert.equal(read.length, expected.length)
    assert.deepEqual(read[0], origin)
    assert.deepEqual(read.at(-1), end)
    for (let i = 0; i < expected.length; i++) {
      for (let k = 0; k < 3; k++) {
        assert.ok(Math.abs(read[i]![k]! / a - expected[i]![k]!) < 1e-12, `scale ${a}: index ${i}, axis ${k}`)
        assert.ok(Math.abs(reversed[expected.length - 1 - i]![k]! / a - expected[i]![k]!) < 1e-12)
      }
    }
    const corners: Array<[number, number, number]> = [
      [0, 0, 0],
      [a, 0, 0],
      [a, 0, a],
      [0, 0, a]
    ]
    assert.deepEqual(routeSamples([...corners, corners[0]!], a, true), corners)
  }
  const long = Number.MAX_VALUE * 0.75
  const finite = routeSamples(
    [
      [0, 0, 0],
      [long, 0, 0]
    ],
    long / 4
  )
  assert.deepEqual(
    finite.map(([x]) => x / long),
    [0, 0.25, 0.5, 0.75, 1]
  )
})

test('路线的总弧长或输出数组数量不能表示时具名拒绝', () => {
  assert.throws(
    () =>
      routeSamples(
        [
          [-1e308, 0, 0],
          [1e308, 0, 0]
        ],
        1e308
      ),
    /E_ROUTE_LENGTH/
  )
  assert.throws(
    () =>
      routeSamples(
        [
          [0, 0, 0],
          [1, 0, 0]
        ],
        1 / 2 ** 33
      ),
    /E_ROUTE_PATH/
  )
})

test('地形绘制顶点以同一 Float32 场的最小最大值归一化', () => {
  const build = (heightScale: number) => {
    const built = sceneApi.build(
      sceneDoc({
        terrain: {
          size: [8, 8],
          segments: 8,
          heightScale,
          seed: 1,
          colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
        }
      }),
      { models: { rock: ROCK } }
    )
    assert.ok(built.terrain)
    const position = built.terrain.mesh.geometry.attributes.position
    const y = Array.from({ length: position.count }, (_, i) => position.getY(i) as number)
    assert.deepEqual(y, Array.from(built.terrain.heights))
    assert.equal(Math.min(...y), 0, 'the minimum stored source sample maps to zero')
    assert.equal(Math.max(...y), Math.fround(heightScale), 'the maximum maps to the representable amplitude')
    const lowest = y.indexOf(0)
    const colors = built.terrain.mesh.geometry.attributes.color
    const low = new THREE_CORE.Color(TOKENS['color.surface'])
    assert.deepEqual([colors.getX(lowest), colors.getY(lowest), colors.getZ(lowest)], low.toArray().map(Math.fround))
    if (heightScale === 8e-46) {
      const upper = y.indexOf(Math.fround(heightScale))
      // A representable subnormal height is still virtually flat per metre.
      const upperColor = new THREE_CORE.Color(TOKENS['color.text'])
      assert.deepEqual(
        [colors.getX(upper), colors.getY(upper), colors.getZ(upper)],
        upperColor.toArray().map(Math.fround)
      )
    }
    return y
  }
  const unit = build(2)
  assert.deepEqual(
    build(4),
    unit.map((y) => 2 * y),
    'power-of-two scale preserves the normalized terrain shape'
  )
  build(8e-46)
  assert.ok(
    build(1e-46).every((y) => y === 0),
    'sub-half-ULP height is flat'
  )
  build(0.1) // The absolute upper endpoint is quantized to Float32, not a second physical range.
})

test('真实水面只消费一次同源接触，拒绝同身份的不同版本', () => {
  const fps = 24
  const trajectory = (x: number) =>
    waterTrack(
      'orb',
      'body',
      'pool',
      [
        { frame: 0, position: [x, 1, 0] },
        { frame: 24, position: [x, -1, 0] }
      ],
      0,
      fps
    )
  const track = trajectory(0)
  const changed = trajectory(1)
  const group = (path: string) => ({ contacts: track.entries, wakes: [], source: track.contactSource(path) })
  const doc = sceneDoc({
    entities: [],
    terrain: null,
    water: { angularSpeed: 1.44, level: 0, size: [40, 40], color: 'color.accent' }
  })
  const sample = (waveSources: NonNullable<Parameters<typeof sceneApi.build>[1]>['waveSources']) => {
    const water = sceneApi.build(doc, { clock: clockAt(0, fps), waveSources }).water!
    water.setFrame(clockAt(16, fps))
    return water.mesh.material.uniforms.uImpacts.value.map((v: { toArray(): number[] }) => v.toArray())
  }
  assert.deepEqual(sample([group('shot'), group('shot')]), sample([group('shot')]))
  assert.equal(sample([group('shot-a'), group('shot-b')]).length, 2)
  assert.throws(
    () => sample([group('shot'), { contacts: changed.entries, wakes: [], source: changed.contactSource('shot') }]),
    /E_WATER_EVENT_CONFLICT/
  )
})

test('接触候选冲突发生在水面资源创建之前，有效重试仅分配一份', () => {
  const allocations: string[] = []
  const isolated = createSceneDoc({
    THREE: THREE_CORE,
    resolveToken,
    buildModel: modelApi.build,
    graphics: {
      planarReflection() {
        allocations.push('reflection')
      },
      shader() {
        allocations.push('material')
        return new THREE_CORE.ShaderMaterial()
      }
    }
  })
  const track = (x: number) =>
    waterTrack(
      'actor',
      'hands',
      'pool',
      [
        { frame: 0, position: [x, 1, 0] },
        { frame: 24, position: [x, -1, 0] },
        { frame: 48, position: [x, 1, 0] },
        { frame: 72, position: [x, -1, 0] }
      ],
      0,
      24
    )
  const a = track(0)
  const b = track(1)
  const first = { contacts: a.entries.slice(0, 1), wakes: [], source: a.contactSource('owning-shot') }
  const conflicting = { contacts: b.entries.slice(1), wakes: [], source: b.contactSource('owning-shot') }
  assert.notEqual(first.contacts[0]!.crossingIndex, conflicting.contacts[0]!.crossingIndex)
  const shot = sceneDoc({
    entities: [],
    terrain: null,
    water: {
      angularSpeed: 1.44,
      level: 0,
      size: [40, 40],
      color: 'color.accent',
      reflection: { kind: 'planar', id: 'pool' }
    }
  })
  assert.throws(
    () => isolated.build(shot, { clock: clockAt(0, 24), waveSources: [first, conflicting] }),
    /E_WATER_EVENT_CONFLICT/
  )
  assert.throws(
    () => isolated.build(shot, { clock: clockAt(0, 24), waveSources: [conflicting, first] }),
    /E_WATER_EVENT_CONFLICT/
  )
  assert.deepEqual(allocations, [])
  const water = isolated.build(shot, { clock: clockAt(0, 24), waveSources: [first, first] }).water!
  assert.deepEqual(allocations, ['reflection', 'material'])
  assert.equal(water.mesh.material.uniforms.uImpacts.value.length, 1)
})

test('波源窗口右端不再活跃，冷跳到更早的时刻仍能取回该波源', () => {
  const fps = 24
  const track = waterTrack(
    'orb',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 48, position: [0, -1, 0] }
    ],
    0,
    fps
  )
  assert.equal(track.entries[0]!.seconds, 1)
  const built = sceneApi.build(
    sceneDoc({
      entities: [],
      terrain: null,
      water: { angularSpeed: 1.44, level: 0, size: [40, 40], color: 'color.accent' }
    }),
    {
      clock: clockAt(0, fps),
      waveSources: [{ contacts: track.entries, wakes: [], source: track.contactSource('shot') }]
    }
  )
  const active = (frame: number) => {
    built.water!.setFrame(clockAt(frame, fps))
    return built.water!.mesh.material.uniforms.uImpacts.value[0].z
  }
  assert.ok(active(119) >= 0)
  assert.equal(active(120), -1, 'the end of a half-open lifespan must not occupy a slot')
  assert.equal(active(24), 0)
  assert.equal(active(23), -1)
})

test('大水域事件表冷跳只需对数次查询定位活跃窗口', () => {
  const size = 16384
  let accesses = 0
  const ordered = Array.from({ length: size }, (_, i) => ({
    get seconds() {
      accesses++
      return i / 2
    }
  }))
  assert.equal(firstLiveWaterWave(ordered, 8000), 15993)
  assert.ok(accesses <= Math.ceil(Math.log2(size)) + 1)
  assert.equal(firstLiveWaterWave(ordered, 0), 0)
  assert.equal(firstLiveWaterWave(ordered, 8500), size)
})

test('地形块共享源顶点法线，卸载只释放块几何，重新载入保持边界和支撑', () => {
  const scene = sceneApi.build(sceneDoc(), { models: { rock: ROCK }, clock: clockAt(0) })
  const terrain = scene.terrain!
  const original = terrain.mesh
  scene.root.updateMatrixWorld(true)
  const support = () => raySurface(THREE_CORE, 'dune', original, [0, 6, 0], [0, -1, 0], 12)
  const before = support()
  assert.ok(before.length)
  const tiles = terrain.splitForDisplay(8)
  assert.equal(original.visible, false)
  assert.deepEqual(tiles.ids, ['0:0', '8:0', '0:8', '8:8'])
  const [near, retained] = tiles.root.children
  function border(mesh: { name: string; geometry: any }) {
    const p = mesh.geometry.attributes.position!
    const n = mesh.geometry.attributes.normal!
    return Array.from({ length: p.count }, (_, i) => i)
      .filter((i) => p.getX(i) === 0)
      .map((i) => [p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i)])
  }
  assert.deepEqual(border(near), border(retained))
  assert.equal(border(near).length, 9)
  let discarded = 0
  let materialDisposals = 0
  near.geometry.addEventListener('dispose', () => discarded++)
  near.material.addEventListener('dispose', () => materialDisposals++)
  assert.throws(() => tiles.setVisible(['8:0', 'unavailable']), /E_TERRAIN_BLOCK/)
  assert.equal(tiles.root.children.length, 4)
  tiles.setVisible(tiles.ids.slice(1))
  assert.equal(discarded, 1)
  assert.equal(materialDisposals, 0)
  assert.deepEqual(support(), before)
  tiles.setVisible(tiles.ids)
  const restored = tiles.root.children.find((mesh: { name: string; geometry: any }) => mesh.name === near.name)
  assert.notEqual(restored, near)
  assert.equal(
    tiles.root.children.find((mesh: { name: string; geometry: any }) => mesh.name === retained.name),
    retained
  )
  assert.deepEqual(border(restored), border(retained))
  assert.deepEqual(support(), before)
})

test('正式地形表面查询刷新同一场景变换，不能读取已卸载或复活的旧地表', () => {
  const built = sceneApi.build(sceneDoc(), { models: { rock: ROCK } })
  const terrain = built.terrain!
  const query = (x: number) => terrain.raySurface([x, 18, -0.7], [0, -1, 0], 20)
  const before = query(0.2)[0]!
  const blocks = terrain.splitForDisplay(8)
  built.root.position.set(20, 4, 0)
  const after = query(20.2)[0]!
  assert.equal(after.faceId, before.faceId)
  assert.ok(Math.abs(after.worldPoint[1] - before.worldPoint[1] - 4) < 1e-12)
  assert.deepEqual(query(0.2), [])
  assert.equal(terrain.closestSurface(after.worldPoint, 1)?.faceId, after.faceId)

  built.root.remove(terrain.mesh)
  built.root.add(terrain.mesh)
  assert.throws(() => query(20.2), /E_SCENE_BINDING_STALE: terrain/)
  assert.throws(() => terrain.closestSurface(after.worldPoint, 1), /E_SCENE_BINDING_STALE: terrain/)
  assert.throws(() => blocks.updateDetail({ x: 20, y: 3, z: 2 }, 30), /E_SCENE_BINDING_STALE: terrain/)
})

test('程序生成分块按规则与网格坐标持有独立代次，显隐往返不复活旧资源', () => {
  const build = () => sceneApi.build(sceneDoc(), { models: { rock: ROCK } }).terrain!.splitForDisplay(8)
  const blocks = build()
  const first = blocks.allocation('0:0')!
  const other = blocks.allocation('8:0')!
  assert.equal(first.rule, 'regular-terrain-cell')
  assert.equal(first.candidate, '0:0')
  const original = blocks.readAllocation(first)
  blocks.setVisible(['8:0'])
  assert.throws(() => blocks.readAllocation(first), /E_TERRAIN_BLOCK_STALE/)
  blocks.setVisible(['8:0', '0:0'])
  const second = blocks.allocation('0:0')!
  assert.equal(second.candidate, first.candidate)
  assert.equal(second.generation, first.generation + 1)
  assert.notEqual(blocks.readAllocation(second), original)
  assert.equal(blocks.allocation('8:0'), other)
  assert.throws(() => blocks.readAllocation({ ...second }), /E_TERRAIN_BLOCK_STALE/)
  assert.throws(() => build().readAllocation(second), /E_TERRAIN_BLOCK_STALE/)
})

test('近远地形块跨接缝使用同一组边与属性，切远再回近不改物理地表', () => {
  const built = sceneApi.build(sceneDoc(), { models: { rock: ROCK }, clock: clockAt(0) })
  const terrain = built.terrain!
  built.root.updateMatrixWorld(true)
  const support = () => raySurface(THREE_CORE, 'dune', terrain.mesh, [0.2, 6, -0.7], [0, -1, 0], 12)
  const before = support()
  assert.ok(before.length !== 0)
  const blocks = terrain.splitForDisplay(8)
  const get = (id: string) => blocks.root.getObjectByName('terrain:' + id)
  const fineSnapshot = Array.from(get('8:0').geometry.index.array)
  const levels = new Map(blocks.updateDetail({ x: -5, y: 0, z: -5 }, 6))
  assert.equal(levels.get('0:0'), 1)
  assert.equal(levels.get('8:0'), 2)
  assert.ok(get('8:0').geometry.index.count < fineSnapshot.length)
  function seam(geometry: any) {
    const position = geometry.attributes.position
    const normal = geometry.attributes.normal
    const color = geometry.attributes.color
    const edges: number[][] = []
    for (let i = 0; i < geometry.index.count; i += 3) {
      const vertices = [0, 1, 2].map((j) => geometry.index.getX(i + j))
      const [a, b, c] = vertices.map((v) => [position.getX(v), position.getZ(v)])
      assert.ok((b![1]! - a![1]!) * (c![0]! - a![0]!) - (b![0]! - a![0]!) * (c![1]! - a![1]!) > 0)
      const edge = vertices.filter((v) => position.getX(v) === 0)
      if (edge.length === 2) {
        edge.sort((u, v) => position.getZ(u) - position.getZ(v))
        edges.push(edge.flatMap((v) => [position, normal, color].flatMap((a) => [a.getZ(v), a.getX(v), a.getY(v)])))
      }
    }
    return edges.sort((a, b) => a[0]! - b[0]!)
  }
  const fineEdge = seam(get('0:0').geometry)
  assert.equal(fineEdge.length, 8)
  assert.deepEqual(seam(get('8:0').geometry), fineEdge)
  assert.deepEqual(support(), before)
  const coarse = get('8:0')
  assert.throws(() => blocks.updateDetail({ x: NaN, y: 0, z: 0 }, 6), /E_TERRAIN_BLOCK/)
  assert.equal(get('8:0'), coarse)
  blocks.updateDetail({ x: 5, y: 0, z: -5 }, 6)
  assert.notEqual(get('8:0'), coarse)
  assert.deepEqual(Array.from(get('8:0').geometry.index.array), fineSnapshot)
  assert.deepEqual(support(), before)
})

test('相机外的显示块释放，切回时恢复，辅助视角或阴影不依据主相机裁剪', () => {
  const built = sceneApi.build(sceneDoc(), { models: { rock: ROCK }, clock: clockAt(0) })
  const terrain = built.terrain!
  const blocks = terrain.splitForDisplay(8)
  const source = terrain.mesh
  built.root.position.set(2, 0, 3)
  built.root.updateMatrixWorld(true)
  const before = raySurface(THREE_CORE, 'dune', source, [2.2, 6, 2.3], [0, -1, 0], 12)
  assert.ok(before.length)
  const camera = new THREE_CORE.PerspectiveCamera(10, 1, 0.1, 100)
  camera.position.set(-4, 5, -3)
  const aim = (x: number, z: number) => {
    camera.lookAt(x, 0, z)
    camera.updateMatrixWorld(true)
    return {
      projection: camera.projectionMatrix.elements,
      inverseWorld: camera.matrixWorldInverse.elements
    }
  }
  const sw = aim(-4, -3)
  assert.deepEqual(blocks.updateDetail(camera.position, 20, sw), [['0:0', 1]])
  const first = blocks.root.getObjectByName('terrain:0:0')
  let released = 0
  first.geometry.addEventListener('dispose', () => released++)
  camera.position.set(8, 5, 9)
  const ne = aim(8, 9)
  assert.deepEqual(blocks.updateDetail(camera.position, 20, ne), [['8:8', 1]])
  assert.equal(released, 1)
  assert.deepEqual(raySurface(THREE_CORE, 'dune', source, [2.2, 6, 2.3], [0, -1, 0], 12), before)
  camera.position.set(-4, 5, -3)
  assert.deepEqual(blocks.updateDetail(camera.position, 20, aim(-4, -3)), [['0:0', 1]])
  assert.notEqual(blocks.root.getObjectByName('terrain:0:0'), first)
  const touching = aim(2, 3)
  camera.position.set(2, 5, 3)
  assert.equal(blocks.updateDetail(camera.position, 20, aim(2, 3)).length, 4)
  assert.equal(blocks.updateDetail(camera.position, 20).length, 4)
  source.castShadow = true
  assert.equal(blocks.updateDetail(camera.position, 20, ne).length, 4)
  source.castShadow = false
  assert.equal(blocks.updateDetail(camera.position, 20, { ...touching, projection: Array(16).fill(0) }).length, 4)
})

test('显示地块只替换真的读取被编辑顶点的块，母网格移动同步更新视图与物理范围', () => {
  const built = sceneApi.build(sceneDoc(), { models: { rock: ROCK }, clock: clockAt(0) })
  const terrain = built.terrain!
  const tiles = terrain.splitForDisplay(8)
  const tile = (id: string) => tiles.root.getObjectByName('terrain:' + id)
  const old = tile('0:0')
  const unchanged = tile('8:0')
  const source = terrain.mesh
  let released = 0
  old.geometry.addEventListener('dispose', () => released++)
  const p = source.geometry.getAttribute('position')
  const before = p.getY(18)
  p.setY(18, before + 2)
  p.needsUpdate = true
  source.position.set(5, 0, -4)
  tiles.updateDetail({ x: 0, y: 2, z: 0 }, 1e3)
  built.root.updateMatrixWorld(true)
  assert.equal(released, 1)
  assert.notEqual(tile('0:0'), old)
  assert.equal(tile('8:0'), unchanged)
  assert.deepEqual(tiles.root.matrix.elements, source.matrix.elements)
  const vertex = new THREE_CORE.Vector3().fromBufferAttribute(p, 18).applyMatrix4(source.matrixWorld)
  const found = terrain.raySurface([vertex.x, vertex.y + 2, vertex.z], [0, -1, 0], 3)
  assert.ok(found.length)
  assert.ok(Math.abs(found[0]!.worldPoint[1] - vertex.y) < 1e-10)
  assert.ok(Math.abs(tile('0:0').geometry.getAttribute('position').getY(10) - vertex.y) < 1e-10)
})

test('拓扑换版后不沿用规则网格粗模，跨块索引选择不能替换已提交视图', () => {
  const built = sceneApi.build(sceneDoc(), { models: { rock: ROCK } })
  const terrain = built.terrain!
  const source = terrain.mesh
  const tiles = terrain.splitForDisplay(8)
  const view = { x: -5, y: 0, z: -5 }
  const coarse = new Map(tiles.updateDetail(view, 5))
  assert.equal(coarse.get('8:0'), 2)
  const index = source.geometry.index
  const [a, b, c] = [index.getX(0), index.getX(1), index.getX(2)]
  index.setX(0, b)
  index.setX(1, c)
  index.setX(2, a)
  index.needsUpdate = true
  const changedView = new Map(tiles.updateDetail(view, 5))
  assert.ok([...changedView.values()].every((step) => step === 1))
  const old = [...tiles.root.children]
  index.setX(0, 16 * 17 + 16)
  index.needsUpdate = true
  assert.throws(() => tiles.updateDetail(view, 5), /source triangle crosses a declared tile/)
  assert.deepEqual(tiles.root.children, old)
})

test('建树、顶点新版与热查询分别计时，逐三角形全扫描核对真实地表', (t) => {
  const built = sceneApi.build(
    sceneDoc({
      terrain: {
        size: [32, 24],
        segments: 48,
        heightScale: 3,
        seed: 17,
        colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
      },
      entities: []
    })
  )
  const terrain = built.terrain!
  const mesh = terrain.mesh
  mesh.scale.set(-1.1, 1.35, 0.75)
  mesh.position.set(2, 0.4, -3)
  built.root.updateMatrixWorld(true)
  const geo = mesh.geometry
  const points = Array.from(
    { length: 24 },
    (_, i) => new THREE_CORE.Vector3(-7.77 + 0.63 * i, 6.5, -1.27 + Math.sin(1.7 * i) * 6)
  )
  const direction = new THREE_CORE.Vector3(0, -1, 0)
  const vector = () => new THREE_CORE.Vector3()
  const from = vector(),
    closest = vector(),
    hit = vector()
  const ray = new THREE_CORE.Ray(from, direction)
  const tri = new THREE_CORE.Triangle()
  function exact(point: typeof from) {
    from.copy(point)
    let nearest = Infinity
    let first = Infinity
    const pos = geo.getAttribute('position')
    const ix = geo.index
    for (let i = 0; i < ix.count; i += 3) {
      for (const [j, v] of [tri.a, tri.b, tri.c].entries())
        v.fromBufferAttribute(pos, ix.getX(i + j)).applyMatrix4(mesh.matrixWorld)
      if (ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) first = Math.min(first, from.distanceTo(hit))
      nearest = Math.min(nearest, from.distanceTo(tri.closestPointToPoint(from, closest)))
    }
    return [first, nearest]
  }
  const pointOf = (p: typeof from): [number, number, number] => [p.x, p.y, p.z]
  function fast(p: typeof from) {
    return [
      terrain.raySurface(pointOf(p), [0, -1, 0], 15)[0]!.distance,
      terrain.closestSurface(pointOf(p), 15)!.distance
    ]
  }
  const tick = (f: () => unknown) => {
    const start = performance.now()
    const result = f()
    return { result, ms: performance.now() - start }
  }
  const build = tick(() => fast(points[0]!))
  const batch = tick(() => points.map(fast))
  const brute = tick(() => points.map(exact))
  function compare(actual: unknown, expected: unknown) {
    ;(actual as number[][]).forEach((row, i) =>
      row.forEach((v, j) =>
        assert.ok(Math.abs(v - (expected as number[][])[i]![j]!) < 1e-6, 'world-space hit/distance mismatch')
      )
    )
  }
  compare(batch.result, brute.result)
  const p = geo.getAttribute('position')
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + 0.1)
  p.needsUpdate = true
  const update = tick(() => fast(points[0]!))
  compare([update.result], [exact(points[0]!)])
  t.diagnostic(
    JSON.stringify({
      faces: geo.index.count / 3,
      queries: points.length * 2,
      firstQueryMs: build.ms,
      hotQueryBatchMs: batch.ms,
      scanBatchMs: brute.ms,
      firstQueryAfterUpdateMs: update.ms
    })
  )
})

test('prepared terrain holds geometry only; different adopted palettes never rewrite its heights or query', () => {
  const doc = sceneDoc({ entities: [], water: null })
  const initial = sceneApi.validate(doc)
  assert.ok(initial.terrain)
  const input = terrainMeshInput(initial.terrain)
  const value = prepareTerrainMesh(THREE_CORE, input)
  const original = structuredClone(value)
  assert.deepEqual(Object.keys(value).sort(), ['data', 'heights'])
  const adopted = createSceneDoc({
    THREE: THREE_CORE,
    resolveToken: (name) => (name.startsWith('color.') ? '#000000' : resolveToken(name)),
    buildModel: modelApi.build,
    prepared: (kind, key) => {
      if (kind !== 'terrain') return undefined
      assert.equal(key, sceneInputSignature(input))
      return { kind, value }
    }
  })
  const cold = sceneApi.build(doc).terrain!
  const dark = adopted.build(doc).terrain!
  assert.deepEqual(dark.heights, cold.heights)
  assert.equal(dark.heightAt(0.7, -1.2), cold.heightAt(0.7, -1.2))
  assert.notDeepEqual(dark.mesh.geometry.getAttribute('color').array, cold.mesh.geometry.getAttribute('color').array)
  assert.deepEqual(value, original)
})

test('scene refuses sealed terrain when a visible vertex disagrees with the physical height field', () => {
  const doc = sceneDoc({ entities: [], water: null })
  const terrain = sceneApi.validate(doc).terrain!
  const value = prepareTerrainMesh(THREE_CORE, terrainMeshInput(terrain))
  const geometry = new THREE_CORE.BufferGeometryLoader().parse({ data: value.data })
  const position = geometry.getAttribute('position')
  position.setY(1, position.getY(1) + 0.25)
  const forged = { heights: value.heights, data: geometry.toJSON().data }
  geometry.dispose()
  const prepared = createSceneDoc({
    THREE: THREE_CORE,
    resolveToken,
    buildModel: modelApi.build,
    prepared: (kind) => (kind === 'terrain' ? { kind, value: forged } : undefined)
  })
  assert.throws(() => prepared.build(doc), /E_DOMAIN_TERRAIN_SHADING.*positions\/1.*physical height sample/)
  assert.doesNotThrow(() => sceneApi.build(doc))
})

test('terrain coloring reads the adopted geometric slope once across blocks; palette cannot change support', () => {
  function build(width: number, tint = 'color.text') {
    const segments = 8
    const doc = sceneDoc({
      terrain: {
        size: [width, 8],
        segments,
        heightScale: 1,
        seed: 1,
        colorBand: { low: 'color.surface', mid: tint, high: tint }
      }
    })
    const api = createSceneDoc({
      THREE: THREE_CORE,
      resolveToken: (name) => TOKENS[name] ?? null,
      buildModel: modelApi.build,
      prepared(kind) {
        if (kind !== 'terrain') return undefined
        // A real indexed plane, inclined only in X; production builds its
        // original query mesh and visual tiles from the same sealed samples.
        const canonical = prepareTerrainMesh(THREE_CORE, { size: [width, 8], segments, heightScale: 1, seed: 1 })
        const geo = new THREE_CORE.BufferGeometryLoader().parse({ data: canonical.data })
        const position = geo.getAttribute('position')
        const heights = Array.from({ length: position.count }, (_, i) => Math.fround((i % 9) / 8))
        heights.forEach((y, i) => position.setY(i, y))
        geo.computeVertexNormals()
        const data = geo.toJSON().data
        geo.dispose()
        return { kind: 'terrain', value: { heights, data } }
      }
    })
    const terrain = api.build(doc, { models: { rock: ROCK } }).terrain!
    function hit(x: number, z: number) {
      return terrain.raySurface([x, 2, z], [0, -1, 0], 3)[0]!
    }
    const interior = hit(width * 0.032, -0.17)
    assert.equal(interior.surfaceId, 'terrain')
    assert.ok(Math.abs(interior.worldPoint[1] - 0.532) < 1e-6)
    const slope = 1 / Math.hypot(width, 1)
    assert.ok(Math.abs(Math.abs(interior.worldNormal[0]) - slope) < 1e-7)
    const expected = new THREE_CORE.Color(TOKENS[tint]).lerp(
      new THREE_CORE.Color(TOKENS['color.surface']),
      0.45 * slope
    )
    const tiles = terrain.splitForDisplay(4)
    const [west, east] = tiles.root.children
    const seam = (mesh: typeof east) => {
      const p = mesh.geometry.getAttribute('position')
      const c = mesh.geometry.getAttribute('color')
      return Array.from({ length: p.count }, (_, i) => i)
        .filter((i) => p.getX(i) === 0)
        .map((i) => [c.getX(i), c.getY(i), c.getZ(i)])
    }
    const adopted = seam(east)
    assert.equal(adopted.length, 5)
    assert.deepEqual(seam(west), adopted)
    assert.deepEqual(adopted[0], expected.toArray().map(Math.fround))
    assert.deepEqual(hit(width * 0.032, -0.17), interior)
    return { color: adopted[0], interior, support: terrain.heightAt(width * 0.032, -0.17) }
  }
  const narrow = build(0.5)
  const wide = build(2)
  assert.notDeepEqual(wide.color, narrow.color)
  const recolored = build(0.5, 'color.muted')
  assert.notDeepEqual(recolored.color, narrow.color)
  assert.deepEqual(recolored.interior, narrow.interior)
  assert.equal(recolored.support, narrow.support)
})

test('terrain rail consumes the mounted nonflat surface and 03 arc metric without frame history', () => {
  const rail = {
    curve: [
      [-8, -100, 0],
      [0, -100, 0],
      [0, -100, 8]
    ],
    ground: 'terrain',
    metric: 'local',
    clearance: 1.25,
    roll: 30
  }
  const input = (fps: number) => ({ clock: { ...clockAt(0, fps), validFrames: fps + 1 }, models: { rock: ROCK } })
  const make = (fps: number, overrides: Record<string, unknown> = {}) =>
    sceneApi.build(sceneDoc({ camera: { type: 'path', ease: 'linear', rail: { ...rail, ...overrides } } }), input(fps))
  for (const fps of [24, 60]) {
    const built = make(fps)
    const a = built.camera.poseAt(0.25 * fps)
    assert.equal(a.position[0], -4)
    const [hit] = built.terrain!.raySurface([a.position[0], 100, 0], [0, -1, 0], 200)
    assert.ok(Math.abs(a.position[1] - hit!.worldPoint[1] - 1.25) < 1e-12)
    assert.deepEqual(a.lookAt, [-3, a.position[1], 0])
    assert.equal(a.roll, 30)
    const b = built.camera.poseAt(0.75 * fps)
    assert.notEqual(a.position[1], b.position[1])
    assert.deepEqual(built.camera.poseAt(fps / 4), a)
  }
  const local = make(24)
  const world = make(24, { metric: 'world' })
  for (const scene of [local, world]) scene.root.scale.set(2, 1, 1)
  assert.deepEqual(
    local.camera.poseAt(12).position.filter((_, i) => i !== 1),
    [0, 0]
  )
  assert.deepEqual(
    world.camera.poseAt(12).position.filter((_, i) => i !== 1),
    [-4, 0]
  )
  assert.throws(
    () =>
      make(24, {
        curve: [
          [50, -3, 0],
          [52, -3, 0]
        ]
      }).camera.poseAt(0),
    /E_DOMAIN_CAMERA_PATH_GROUND/
  )
  assert.throws(
    () =>
      make(24, {
        curve: [
          [0, 0, 0],
          [0, 2, 0]
        ]
      }).camera.poseAt(0),
    /E_DOMAIN_CAMERA_PATH_DEGENERATE/
  )
  assert.throws(
    () => validateSceneDoc(sceneDoc({ terrain: null, camera: { type: 'path', rail } })),
    /E_DOMAIN_CAMERA_PATH_GROUND/
  )
})

test('terrain rail rebuilds a vertical heading from the nearest usable arc side without history', () => {
  const input = { clock: { ...clockAt(0), validFrames: 25 }, models: { rock: ROCK } }
  const build = (curve: [number, number, number][]) =>
    sceneApi.build(
      sceneDoc({
        camera: {
          type: 'path',
          ease: 'linear',
          rail: {
            curve,
            ground: 'terrain',
            metric: 'world',
            clearance: 1,
            roll: 15
          }
        }
      }),
      input
    )
  // Equal 2m horizontal runs separated by vertical 2m. Midpoint ties; outgoing runs along +Z.
  const fixture = build([
    [-2, 0, 0],
    [0, 0, 0],
    [0, 2, 0],
    [0, 2, 2]
  ])
  const cold = fixture.camera.poseAt(12)
  assert.deepEqual(cold.lookAt, [0, cold.position[1], 1])
  const inbound = fixture.camera.poseAt(10)
  assert.deepEqual(inbound.lookAt, [1, inbound.position[1], 0])
  fixture.camera.poseAt(22)
  assert.deepEqual(fixture.camera.poseAt(12), cold)
  assert.throws(
    () =>
      build([
        [0, 0, 0],
        [0, 2, 0]
      ]).camera.poseAt(12),
    /no same-rail direction/
  )
})

test('03 world arc transforms control points only when the linear transform changes', () => {
  let transformed = 0
  class WitnessVector extends THREE_CORE.Vector3 {
    applyMatrix3(matrix: InstanceType<typeof THREE_CORE.Matrix3>) {
      transformed++
      return super.applyMatrix3(matrix)
    }
  }
  const matrix = new THREE_CORE.Matrix4()
  const curve = createCurveQuery(
    { ...THREE_CORE, Vector3: WitnessVector },
    [
      [0, 0, 0],
      [2, 0, 0],
      [2, 0, 2]
    ],
    () => matrix
  )
  assert.deepEqual(curve.sampleAt(0.5, 1, 'world').worldPoint, [2, 0, 0])
  assert.equal(transformed, 3)
  matrix.setPosition(0, 0, 5)
  assert.deepEqual(curve.sampleAt(0.5, 2, 'world').worldPoint, [2, 0, 5])
  assert.equal(transformed, 3)
  matrix.makeScale(2, 1, 1).setPosition(0, 0, 5)
  assert.deepEqual(curve.sampleAt(0.5, 3, 'world').worldPoint, [3, 0, 5])
  assert.equal(transformed, 6)
})

test('plain and reflected SceneDoc water adopt only the scene-declared atmosphere', () => {
  const api = createSceneDoc({
    THREE: THREE_CORE,
    resolveToken,
    buildModel: modelApi.build,
    graphics: {
      planarReflection() {},
      shader(spec) {
        const { vertex, fragment } = spec as { vertex: string; fragment: string }
        return new THREE_CORE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment })
      }
    }
  })
  for (const reflection of [undefined, { kind: 'planar', id: 'water-mirror' }]) {
    for (const fog of [
      undefined,
      { kind: 'linear', color: 'color.muted', near: 1, far: 7 },
      { kind: 'exp', color: 'color.muted', density: 0.5 }
    ]) {
      const base = sceneDoc()
      const built = api.build(
        sceneDoc({
          terrain: null,
          entities: [],
          sky: { ...(base.sky as object), ...(fog ? { fog } : {}) },
          water: {
            angularSpeed: 1.44,
            level: 0,
            size: [40, 40],
            color: 'color.accent',
            ...(reflection ? { reflection } : {})
          }
        }),
        { clock: clockAt(0) }
      )
      const material = built.water!.mesh.material
      assert.equal(material.fog, !!fog)
      if (fog) {
        assert.equal(material.uniforms.uDirectFogColor.value, built.root.userData.fog.color)
        for (const field of ['fogColor', 'fogNear', 'fogFar', 'fogDensity']) assert.ok(material.uniforms[field])
        assert.match(material.fragmentShader, /uDirectFogColor\*\(1.0-reflectedWeight\)/)
      } else {
        assert.equal(material.uniforms.uDirectFogColor, undefined)
      }
    }
  }
})

test('SceneDoc adopts a named curve and range without changing static world ownership', () => {
  const clone = (overrides: Record<string, unknown>, curves: unknown) =>
    sceneDoc({
      curves,
      camera: {
        type: 'path',
        ease: 'linear',
        rail: { curveId: 'ridge', metric: 'local', ground: 'terrain', roll: 30, clearance: 1.25, ...overrides }
      }
    })
  const points = [
    [-4, -100, 0],
    [0, -100, 0],
    [0, -100, 3]
  ]
  const rail = [{ id: 'ridge', points, closed: true }]
  const input = { clock: { ...clockAt(0), validFrames: 25 }, models: { rock: ROCK } }
  const use = (a: Record<string, unknown>, b = rail) => sceneApi.build(clone(a, b), input)
  const full = use({})
  const crop = use({ from: 0.25, to: 0.75 })
  assert.deepEqual(crop.camera.poseAt(0), full.camera.poseAt(6))
  assert.deepEqual(crop.camera.poseAt(24), full.camera.poseAt(18))
  assert.deepEqual(full.camera.poseAt(0), full.camera.poseAt(24))
  assert.equal(full.digest, crop.digest)
  assert.deepEqual(
    scenePreparationInputs(fullDoc()).world,
    scenePreparationInputs(clone({ from: 0.25 }, [{ id: 'other', points }, ...rail])).world
  )
  function fullDoc() {
    return clone({}, rail)
  }
  assert.throws(() => validateSceneDoc(clone({ curve: points }, rail)), { pointer: '/camera/rail/curveId' })
  assert.throws(() => validateSceneDoc(clone({ tension: 0.5 }, rail)), { pointer: '/camera/rail/curveId' })
  assert.throws(() => validateSceneDoc(clone({ curveId: 'missing' }, rail)), { pointer: '/camera/rail/curveId' })
  assert.throws(() => validateSceneDoc(clone({}, [...rail, ...rail])), { pointer: '/curves/1/id' })
  assert.throws(() => validateSceneDoc(clone({}, [{ ...rail[0], tension: 2 }])), { pointer: '/curves/0/tension' })
  assert.throws(() => validateSceneDoc(clone({}, [{ ...rail[0], closed: 'true' }])), { pointer: '/curves/0/closed' })
  assert.throws(() => validateSceneDoc(clone({ from: 0.8, to: 0.2 }, rail)), { pointer: '/camera/rail/to' })
  assert.throws(
    () =>
      use({}, [
        {
          id: 'ridge',
          points: [
            [0, 0, 0],
            [0, 0, 0]
          ],
          closed: true
        }
      ]),
    /E_DOMAIN_CAMERA_PATH_DEGENERATE:.*\/curves\/0/
  )
})

test('an invalid named rail allocates no reflection before the same mount retries a valid curve', () => {
  const reflections = new Set<string>()
  let shaders = 0
  const api = createSceneDoc({
    THREE: THREE_CORE,
    resolveToken,
    buildModel: modelApi.build,
    graphics: {
      planarReflection(declaration) {
        assert.ok(!reflections.has(declaration.id), 'must not hold a failed mount registration')
        reflections.add(declaration.id)
      },
      shader() {
        shaders++
        return new THREE_CORE.ShaderMaterial()
      }
    }
  })
  const build = (points: [number, number, number][]) =>
    api.build(
      sceneDoc({
        entities: [],
        water: {
          angularSpeed: 1.44,
          level: 0,
          size: [4, 4],
          color: 'color.accent',
          reflection: { kind: 'planar', id: 'water-mirror' }
        },
        curves: [{ id: 'ridge', points, closed: true, tension: 0.5 }],
        camera: { type: 'path', rail: { curveId: 'ridge', metric: 'local', ground: 'terrain', roll: 0, clearance: 1 } }
      }),
      { clock: clockAt(0) }
    )
  assert.throws(
    () =>
      build([
        [0, 0, 0],
        [0, 0, 0]
      ]),
    /E_DOMAIN_CAMERA_PATH_DEGENERATE/
  )
  assert.equal(reflections.size, 0)
  assert.equal(shaders, 0)
  const valid = build([
    [-1, -10, 0],
    [1, -10, 0],
    [1, -10, 1]
  ])
  assert.deepEqual([...reflections], ['water-mirror'])
  assert.equal(shaders, 1)
  assert.ok(valid.camera.poseAt(0).position.every(Number.isFinite))
})

test('terrain material binds each adopted surface without moving its physical samples', () => {
  const declaration = {
    surfaceId: 'terrain',
    frame: { origin: [0, -1, 0], axis: 'y-up', units: 'm', transformOwner: 'surface' },
    scale: 4
  }
  const base = sceneDoc({ entities: [] })
  const geometry = base.terrain as Record<string, unknown>
  const build = (scale: number) =>
    sceneApi.build({ ...base, terrain: { ...geometry, material: { ...declaration, scale } } }).terrain!
  const a = build(0.5),
    b = build(2)
  const old = sceneApi.build(base).terrain!
  const get = (t: typeof a, name: string) => Array.from(t.mesh.geometry.getAttribute(name).array)
  // The corner belongs to one triangle. Derive its slope from three
  // positions, and compute the expected high-bin color independently.
  const xyz = a.mesh.geometry.getAttribute('position')
  const point = (i: number) => new THREE_CORE.Vector3().fromBufferAttribute(xyz, i)
  const p0 = point(0)
  const side = point(1).sub(p0)
  const raised = point(17).sub(p0)
  const normal = raised.cross(side).normalize()
  const t = 0.45 * Math.hypot(normal.x, normal.z)
  const c0: number[] = new THREE_CORE.Color(TOKENS['color.surface']).toArray()
  const c1: number[] = new THREE_CORE.Color(TOKENS['color.text']).toArray()
  const expected = c1.map((v, i) => Math.fround((1 - t) * v + t * c0[i]!))
  assert.deepEqual(get(a, 'color').slice(0, 3), expected)
  assert.notDeepEqual(get(a, 'color'), get(b, 'color'))
  assert.deepEqual(get(a, 'position'), get(b, 'position'))
  assert.deepEqual(get(a, 'position'), get(old, 'position'))
  assert.deepEqual(a.raySurface([0, 10, 0], [0, -1, 0], 20), b.raySurface([0, 10, 0], [0, -1, 0], 20))
  b.mesh.parent.position.y = 6
  const upper = b.raySurface([0, 20, 0], [0, -1, 0], 25)[0]!
  const lower = a.raySurface([0, 20, 0], [0, -1, 0], 25)[0]!
  assert.equal(upper.surfaceId, 'terrain')
  assert.equal(lower.surfaceId, 'terrain')
  assert.ok(Math.abs(upper.worldPoint[1] - lower.worldPoint[1] - 6) < 1e-12)
  assert.throws(
    () => sceneApi.build({ ...base, terrain: { ...geometry, material: { ...declaration, surfaceId: 'upper' } } }),
    /material\/surfaceId/
  )
  assert.throws(
    () => sceneApi.build({ ...base, terrain: { ...geometry, material: { ...declaration, frame: undefined } } }),
    /material\/frame/
  )
})

test('programmatic terrain bands blend actual vertex colors, scale independently and preserve physical support', () => {
  const input = sceneDoc({ entities: [], water: null })
  const { colorBand, ...geometry } = input.terrain as Record<string, unknown>
  const bands = [
    { id: 'soil', fromHeight: -3, toHeight: 7, color: 'color.surface' },
    { id: 'stone', fromHeight: -2, toHeight: 14, color: 'color.text' }
  ]
  const make = (scale: number, boundary = 'joint', profile: readonly TerrainColorBand[] = bands) => ({
    ...input,
    terrain: {
      ...geometry,
      material: {
        surfaceId: 'terrain',
        frame: { origin: [0, -1, 0], axis: 'y-up', units: 'm', transformOwner: 'surface' },
        scale,
        boundaries: { east: boundary },
        bands: profile
      }
    }
  })
  const a = sceneApi.build(make(1))
  const b = sceneApi.build(make(2))
  const peer = sceneApi.build(make(1))
  const wrongKey = sceneApi.build(make(1, 'other'))
  const ordinary = sceneApi.build(input)
  const ground = a.terrain!
  const positions = ground.mesh.geometry.getAttribute('position')
  const vertex = 0
  const height = positions.getY(vertex) + 1
  const weights = bands.map(
    ({ fromHeight, toHeight }) => 1 - Math.abs((2 * (height - fromHeight)) / (toHeight - fromHeight) - 1)
  )
  const low: number[] = new THREE_CORE.Color(TOKENS['color.surface']).toArray()
  const high: number[] = new THREE_CORE.Color(TOKENS['color.text']).toArray()
  const rgb = (terrain: typeof ground) => {
    const attr = terrain.mesh.geometry.getAttribute('color')
    return [attr.getX(vertex), attr.getY(vertex), attr.getZ(vertex)]
  }
  assert.deepEqual(
    rgb(ground),
    low.map((c, i) =>
      Math.fround(
        c * (weights[0]! / (weights[0]! + weights[1]!)) + high[i]! * (weights[1]! / (weights[0]! + weights[1]!))
      )
    )
  )
  const noStoneOnSlopes = sceneApi.build(make(1, 'joint', [bands[0]!, { ...bands[1]!, maxSlope: 0 }]))
  assert.deepEqual(rgb(noStoneOnSlopes.terrain!), low.map(Math.fround))
  assert.notDeepEqual(rgb(ground), rgb(b.terrain!))
  assert.notDeepEqual(rgb(ground), rgb(ordinary.terrain!))
  for (const terrain of [b.terrain!, ordinary.terrain!]) {
    assert.equal(terrain.digest, ground.digest)
    assert.equal(terrain.heightAt(0.4, -0.7), ground.heightAt(0.4, -0.7))
    assert.deepEqual(
      terrain.raySurface([0.4, 8, -0.7], [0, -1, 0], 10),
      ground.raySurface([0.4, 8, -0.7], [0, -1, 0], 10)
    )
  }
  const scene = new THREE_CORE.Scene()
  scene.add(a.root)
  for (const other of [peer, b, wrongKey]) {
    other.root.scale.x = -1
    other.root.position.x = ground.size[0]
    scene.add(other.root)
  }
  assert.doesNotThrow(() => ground.verifyMaterialBoundary!('east', peer.terrain!, 'east'))
  assert.throws(() => ground.verifyMaterialBoundary!('east', b.terrain!, 'east'), /blended colors disagree/)
  assert.throws(() => ground.verifyMaterialBoundary!('east', wrongKey.terrain!, 'east'), /joint and other/)
  const dual = make(1)
  assert.throws(
    () => sceneApi.build({ ...dual, terrain: { ...dual.terrain, colorBand } }),
    /choose colorBand or material.bands/
  )
  assert.throws(() => sceneApi.build(make(1, 'joint', [bands[0]!, bands[0]!])), /unique band id/)
  assert.throws(
    () => sceneApi.build(make(1, 'joint', [{ ...bands[0]!, fromHeight: 90, toHeight: 91 }])),
    /no positive weight/
  )
  assert.throws(() => sceneApi.build(make(1, 'joint', [{ ...bands[0]!, color: 'color.unknown' }])), /color.unknown/)
})

test('independent authored terrain edges must match their key, adopted positions and blended colors', () => {
  const base = sceneDoc({ entities: [] })
  const geometry = base.terrain as Record<string, unknown>
  const build = (key: string, scale = 4) =>
    sceneApi.build({
      ...base,
      terrain: {
        ...geometry,
        material: {
          surfaceId: 'terrain',
          frame: { origin: [0, -1, 0], axis: 'y-up', units: 'm', transformOwner: 'surface' },
          scale,
          boundaries: { east: key }
        }
      }
    })
  const scene = new THREE_CORE.Scene()
  const a = build('joint'),
    b = build('joint'),
    wrong = build('other'),
    wrongColor = build('joint', 25)
  scene.add(a.root)
  for (const item of [b, wrong, wrongColor]) {
    item.root.scale.x = -1
    item.root.position.x = 20
    scene.add(item.root)
  }
  a.terrain!.verifyMaterialBoundary!('east', b.terrain!, 'east')
  assert.throws(() => a.terrain!.verifyMaterialBoundary!('east', wrong.terrain!, 'east'), /joint and other/)
  assert.throws(
    () => a.terrain!.verifyMaterialBoundary!('east', wrongColor.terrain!, 'east'),
    /blended colors disagree/
  )
  b.root.position.x += 0.125
  assert.throws(
    () => a.terrain!.verifyMaterialBoundary!('east', b.terrain!, 'east'),
    /positions or blended colors disagree/
  )
})

function terrainSeamPair(peerTokens?: Record<string, string>) {
  const base = sceneDoc({ entities: [] })
  const terrain = {
    ...(base.terrain as object),
    size: [4, 4],
    material: {
      surfaceId: 'terrain',
      frame: { origin: [0, 0, 0], axis: 'y-up', units: 'm', transformOwner: 'surface' },
      scale: 4,
      boundaries: { east: 'seam' }
    }
  }
  const peerApi = peerTokens
    ? createSceneDoc({
        THREE: THREE_CORE,
        resolveToken: (token) => peerTokens[token] ?? resolveToken(token),
        buildModel: modelApi.build
      })
    : sceneApi
  const a = sceneApi.build({ ...base, terrain }),
    b = peerApi.build({ ...base, terrain })
  const scene = new THREE_CORE.Scene()
  scene.add(a.root, b.root)
  b.root.scale.x = -1
  b.root.position.x = 4
  return { a, b, scene, verify: () => a.terrain!.verifyMaterialBoundary!('east', b.terrain!, 'east') }
}

test('matching terrain geometry and palette do not hide different adopted roughness or metalness', () => {
  const { a, b, verify } = terrainSeamPair({ 'material.roughness': '0.1', 'material.metalness': '0.8' })
  const left = a.terrain!.mesh.material
  const right = b.terrain!.mesh.material
  for (const field of ['roughness', 'metalness'] as const) {
    assert.throws(verify, new RegExp('east/east/' + field + '.*seam'))
    left[field] = right[field]
  }
  assert.doesNotThrow(verify)
  right.vertexColors = false
  assert.throws(verify, /adopted material channels disagree/)
})

test('a hidden ancestor on either terrain disqualifies its edge', () => {
  const { a, b, scene, verify } = terrainSeamPair()
  assert.doesNotThrow(verify)
  b.root.visible = false
  assert.throws(verify, /visible ancestry/)
  b.root.visible = true
  a.root.visible = false
  assert.throws(verify, /visible ancestry/)
  a.root.visible = true
  scene.visible = false
  assert.throws(verify, /visible ancestry/)
})

test('a real one-metre gap is not hidden by a large scene origin', () => {
  const { a, b, verify } = terrainSeamPair()
  const origin = 2 ** 50
  a.root.position.x = origin
  b.root.position.x = origin + 4
  assert.doesNotThrow(verify)
  b.root.position.x = origin + 5
  assert.equal(b.root.position.x - (a.root.position.x + 4), 1)
  assert.throws(verify, /positions or blended colors disagree/)
})

test('shear along a verified shared edge does not make same-side interiors opposite', () => {
  const { a, b, verify } = terrainSeamPair()
  const set = (root: any, west: number, shear: number) => {
    root.matrixAutoUpdate = false
    root.matrix.set(west, 0, 0, 2 - 2 * west, 0, 1, 0, 0, shear, 0, 1, -2 * shear, 0, 0, 0, 1)
    root.matrixWorldNeedsUpdate = true
  }
  set(a.root, 1, 10)
  set(b.root, 1, -10)
  assert.throws(verify, /interiors on opposite sides/)
  set(b.root, -1, 10)
  assert.doesNotThrow(verify)
})

test('unequal terrain grids compare every shared-edge breakpoint, including fine-only height and color bends', () => {
  const base = sceneDoc({ entities: [] })
  const spec = base.terrain as Record<string, unknown>
  const build = (segments: number) =>
    sceneApi.build({
      ...base,
      terrain: {
        ...spec,
        size: [4, 4],
        segments,
        material: {
          surfaceId: 'terrain',
          frame: { origin: [0, 0, 0], axis: 'y-up', units: 'm', transformOwner: 'surface' },
          scale: 4,
          boundaries: { east: 'density' }
        }
      }
    })
  const a = build(8),
    b = build(16)
  const scene = new THREE_CORE.Scene()
  scene.add(a.root, b.root)
  b.root.position.set(4, 0, 0)
  b.root.scale.x = -1
  function bindLinearEdge(built: typeof a, n: number) {
    const geometry = built.terrain!.mesh.geometry
    const point = geometry.getAttribute('position')
    const color = geometry.getAttribute('color')
    // These controlled attributes belong to the actual adopted meshes, not a
    // fake query. Both line profiles are exact dyadics at every sample.
    for (let i = 0; i <= n; i++) {
      const j = i * (n + 1) + n
      point.setY(j, i / n)
      color.setXYZ(j, i / n, 0.25, 1 - i / n)
    }
    return { point, color, fineOnly: 33 }
  }
  bindLinearEdge(a, 8)
  const { point, color, fineOnly } = bindLinearEdge(b, 16)
  const verify = () => a.terrain!.verifyMaterialBoundary!('east', b.terrain!, 'east')
  assert.doesNotThrow(verify)
  assert.doesNotThrow(() => b.terrain!.verifyMaterialBoundary!('east', a.terrain!, 'east'))
  const y = point.getY(fineOnly)
  point.setY(fineOnly, y + 0.125)
  assert.throws(verify, /positions or blended colors disagree/)
  point.setY(fineOnly, y)
  color.setX(fineOnly, 0.75)
  assert.throws(verify, /positions or blended colors disagree/)
  b.root.scale.z = -1
  for (let i = 0; i <= 16; i++) {
    const j = i * 17 + 16
    const fraction = 1 - i / 16
    point.setY(j, fraction)
    color.setXYZ(j, fraction, 0.25, 1 - fraction)
  }
  assert.doesNotThrow(verify)
})

test('rotating water adopts the motion receipts and anchors waves at the same source-time crossing', () => {
  const spec = {
    angularSpeed: 1.44,
    level: 0,
    size: [6, 2],
    color: 'color.accent',
    rotation: {
      initialYaw: Math.PI / 2,
      radiansPerSecond: -1,
      stationaryPoints: [
        { id: 'initial-overlap', point: [0.5, -0.5, 0], maxRoots: 0 },
        { id: 'stationary', point: [2, -0.5, 0], maxRoots: 16 },
        { id: 'above-plane', point: [2, 0.5, 0], maxRoots: 0 }
      ]
    }
  }
  const input = sceneDoc({ entities: [], terrain: null, water: spec })
  const waterClock = (seconds: number, fps: number) => ({ ...clockAt(seconds * fps, fps), validFrames: fps * 9 })
  const mount = (fps: number, source = 0) => sceneApi.build(input, { clock: waterClock(source, fps) })
  const built = mount(24)
  const { water } = built
  assert.ok(water?.rotationContacts)
  const subject = water.rotationContacts.filter((row) => row.event.subjectId === 'stationary')
  assert.deepEqual(
    subject.slice(0, 4).map((row) => row.event.kind),
    ['enter', 'exit', 'enter', 'exit']
  )
  const expectedSeconds = [Math.PI / 3, (2 * Math.PI) / 3, (4 * Math.PI) / 3, (5 * Math.PI) / 3]
  subject.slice(0, 4).forEach(({ event, isInitialOverlap }, i) => {
    assert.ok(Math.abs(event.seconds - expectedSeconds[i]!) < 1e-14)
    assert.deepEqual(event.worldPoint, [2, -0.5, 0])
    assert.deepEqual(event.relativeVelocity, [0, 0, -2])
    assert.equal(isInitialOverlap, false)
  })
  assert.deepEqual(
    water.rotationContacts
      .filter((row) => row.event.subjectId !== 'stationary')
      .map((row) => [row.event.subjectId, row.isInitialOverlap]),
    [['initial-overlap', true]]
  )
  const probe = [2, 0] as const
  // This query takes the requested pose even when the visible water is still at source zero.
  assert.equal(water.mesh.rotation.y, Math.PI / 2)
  assert.equal(water.surface.heightAt(probe, 0.5), null)
  assert.equal(water.surface.heightAt(probe, 1.5), 0)
  assert.equal(water.surface.heightAt(probe, 2.5), null)
  const sample = (sc: typeof built, fps: number, seconds: number) => {
    sc.water!.setFrame(waterClock(seconds, fps))
    return sc
      .water!.mesh.material.uniforms.uImpacts.value.filter((wave: { z: number }) => wave.z >= 0)
      .map((wave: { toArray(): number[] }) => wave.toArray())
  }
  assert.deepEqual(sample(built, 24, 0.5), [])
  const first = sample(built, 24, 1.5)
  assert.equal(first.length, 1)
  assert.ok(Math.abs(first[0][0] - Math.sqrt(3)) < 1e-14)
  assert.ok(Math.abs(first[0][1] - 1) < 1e-14)
  assert.ok(Math.abs(first[0][2] - (1.5 - Math.PI / 3)) < 1e-14)
  assert.ok(first[0][3] > 0)
  assert.equal(water.mesh.rotation.y, Math.PI / 2 - 1.5)
  assert.equal(sample(built, 24, 2.5).length, 1, 'exit does not erase an already propagating wave')
  const later = sample(built, 24, 4.5)
  assert.equal(later.length, 2, 'a new crossing has a different identity')
  assert.deepEqual(sample(built, 24, 4.5), later)
  assert.deepEqual(sample(mount(60, 4.5), 60, 4.5), later)
  assert.deepEqual(sample(built, 24, 1.5), first)
  built.root.position.x = 1
  assert.throws(() => water.surface.heightAt(probe, 1.5), /E_DOMAIN_WATER_MOTION/)
  assert.throws(() => water.setFrame(waterClock(1.5, 24)), /E_DOMAIN_WATER_MOTION/)

  const still = sceneApi.build(
    sceneDoc({
      entities: [],
      terrain: null,
      water: { ...spec, rotation: { ...spec.rotation, radiansPerSecond: 0 } }
    }),
    { clock: clockAt(0, 24) }
  ).water!
  assert.equal(still.mesh.rotation.y, Math.PI / 2)
  assert.equal(still.rotationContacts?.length, 1)
  assert.equal(still.rotationContacts?.[0]?.isInitialOverlap, true)
  assert.equal(still.mesh.material.uniforms.uImpacts, undefined)
  assert.throws(
    () => sceneApi.build(input, { clock: clockAt(0, 24), interactionGroup: 'unsupported' }),
    /E_DOMAIN_WATER_MOTION/
  )
  assert.throws(
    () =>
      sceneApi.build(
        sceneDoc({
          entities: [],
          terrain: null,
          water: {
            ...spec,
            rotation: { ...spec.rotation, stationaryPoints: [{ id: 'stationary', point: [2, -0.5, 0], maxRoots: 0 }] }
          }
        }),
        { clock: clockAt(0, 24) }
      ),
    /E_CONTACT_MOTION_BUDGET/
  )
})

test('translated native water shares one source clock for adopted draw, finite queries, crossings and waves', () => {
  const water = {
    angularSpeed: 1,
    level: 2,
    size: [2, 2],
    color: 'color.accent',
    translation: {
      offset: [-2, 1, 0],
      velocity: [1, 0.5, 0],
      stationaryPoints: [
        { id: 'fixed', point: [0, 3, 0], maxRoots: 2 },
        { id: 'outside', point: [0, 3, 2], maxRoots: 0 }
      ]
    }
  }
  const clock = (t: number, fps: number) => ({ ...clockAt(t * fps, fps), validFrames: fps * 5 })
  const build = (fps: number, t = 0) => sceneApi.build(sceneDoc({ entities: [], water }), { clock: clock(t, fps) })
  const built = build(24)
  const surface = built.water!
  assert.deepEqual(surface.mesh.position.toArray(), [-2, 3, 0])
  assert.equal(surface.surface.heightAt([0, 0], 0.5), null)
  assert.equal(surface.surface.heightAt([0, 0], 2), 4)
  assert.equal(surface.surface.heightAt([0, 0], 3.5), null)
  assert.deepEqual(surface.mesh.position.toArray(), [-2, 3, 0], 'querying source time does not move the display')
  assert.deepEqual(
    surface.translationContacts?.map(({ event }) => [
      event.subjectId,
      event.kind,
      event.seconds,
      event.worldPoint,
      event.relativeVelocity
    ]),
    [
      ['fixed', 'enter', 1, [0, 3, 0], [-1, -0.5, 0]],
      ['fixed', 'exit', 3, [0, 3, 0], [-1, -0.5, 0]]
    ]
  )
  const sample = (result: typeof surface, fps: number, t: number) => {
    result.setFrame(clock(t, fps))
    return result.mesh.material.uniforms.uImpacts.value
      .filter((wave: { z: number }) => wave.z >= 0)
      .map((wave: { toArray(): number[] }) => wave.toArray())
  }
  assert.deepEqual(sample(surface, 24, 0.5), [])
  const waves = sample(surface, 24, 2)
  assert.equal(waves.length, 1)
  assert.deepEqual(waves[0].slice(0, 3), [1, 0, 1])
  assert.deepEqual(surface.mesh.position.toArray(), [0, 4, 0])
  assert.deepEqual(sample(build(60, 2).water!, 60, 2), waves)
  assert.equal(sample(surface, 24, 3.5).length, 1, 'exit does not erase a wave')
  assert.deepEqual(sample(surface, 24, 2), waves)
  assert.throws(() => surface.setFrame(clock(5, 24)), /E_DOMAIN_WATER_MOTION/)
  assert.throws(
    () =>
      sceneApi.build(
        sceneDoc({
          entities: [],
          water: {
            ...water,
            translation: { ...water.translation, stationaryPoints: [{ id: 'fixed', point: [0, 3, 0], maxRoots: 1 }] }
          }
        }),
        { clock: clock(0, 24) }
      ),
    /crossings exceed the declared root budget/
  )
  surface.mesh.position.x += 1
  assert.throws(() => surface.surface.heightAt([0, 0], 2), /E_DOMAIN_WATER_MOTION/)
})

test('adopted terrain closes the finite water column before fixed-point contacts and wave publication', () => {
  const terrain = {
    size: [20, 20],
    segments: 16,
    heightScale: 3,
    seed: 7,
    colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
  }
  const clock = (t: number) => ({ ...clockAt(t * 24, 24), validFrames: 24 * 5 })
  const groundScene = sceneApi.build(sceneDoc({ entities: [], terrain, water: null }), { clock: clock(0) })
  const ground = groundScene.terrain!.raySurface([0, 10, 0], [0, -1, 0], 20)[0]!.worldPoint[1]
  const construct = (level: number, witnessY: number, withGround: boolean) =>
    sceneApi.build(
      sceneDoc({
        entities: [],
        terrain: withGround ? terrain : null,
        water: {
          color: 'color.accent',
          angularSpeed: 1,
          level,
          size: [2, 2],
          translation: {
            offset: [-2, 0, 0],
            velocity: [1, 0, 0],
            stationaryPoints: [{ id: 'fixed', point: [0, witnessY, 0], maxRoots: 2 }]
          }
        }
      }),
      { clock: clock(0) }
    ).water!
  const hidden = construct(-10, -11, true)
  const open = construct(-10, -11, false)
  const wet = construct(ground + 2, ground + 1, true)
  const onGround = construct(ground + 2, ground, true)
  for (const water of [hidden, open, wet, onGround]) water.setFrame(clock(1.5))
  assert.equal(hidden.surface.depthAt([0, 0], 1.5), 0)
  assert.equal(open.surface.depthAt([0, 0], 1.5), null)
  assert.equal(wet.surface.depthAt([0, 0], 1.5), 2)
  assert.deepEqual(hidden.translationContacts, [])
  assert.deepEqual(onGround.translationContacts, [])
  assert.equal(hidden.mesh.material.uniforms.uImpacts, undefined)
  assert.equal(onGround.mesh.material.uniforms.uImpacts, undefined)
  for (const water of [open, wet]) {
    assert.deepEqual(
      water.translationContacts?.map(({ event }) => [event.kind, event.seconds]),
      [
        ['enter', 1],
        ['exit', 3]
      ]
    )
    assert.equal(water.mesh.material.uniforms.uImpacts.value[0].z, 0.5)
  }
})

test('the same solid boundary excludes submerged fixed rotation witnesses and known static wave emissions', () => {
  const terrain = {
    size: [20, 20],
    segments: 16,
    heightScale: 3,
    seed: 7,
    colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
  }
  const clock = { ...clockAt(0, 24), validFrames: 24 * 5 }
  const pool = { size: [6, 2], level: -10, angularSpeed: 1, color: 'color.accent' }
  const rotation = {
    initialYaw: Math.PI / 2,
    radiansPerSecond: -1,
    stationaryPoints: [{ id: 'fixed', point: [2, -11, 0], maxRoots: 8 }]
  }
  const track = waterTrack(
    'orb',
    'body',
    'pool',
    [
      { frame: 0, position: [0, -9, 0] },
      { frame: 24, position: [0, -11, 0] }
    ],
    -10,
    24
  )
  for (const solid of [terrain, null]) {
    const rotatingScene = sceneApi.build(sceneDoc({ entities: [], terrain: solid, water: { ...pool, rotation } }), {
      clock
    })
    const rotating = rotatingScene.water!
    const still = sceneApi.build(sceneDoc({ entities: [], terrain: solid, water: pool }), {
      clock,
      waveSources: [{ contacts: track.entries, wakes: [], source: track.contactSource('shot') }]
    }).water!
    assert.equal(rotating.rotationContacts!.length > 0, solid === null)
    assert.equal(rotating.mesh.material.uniforms.uImpacts !== undefined, solid === null)
    assert.equal(still.mesh.material.uniforms.uImpacts !== undefined, solid === null)
    if (rotatingScene.terrain) {
      rotatingScene.terrain.mesh.position.y = -20
      assert.throws(() => rotating.rotationContacts, /terrain changed/)
      assert.throws(() => rotating.setFrame(clock), /terrain changed/)
    }
  }
})

test('prepared water seals the effective Three triangle selection, not palette or equivalent groups', () => {
  const terrain = {
    size: [20, 20],
    segments: 16,
    heightScale: 3,
    seed: 7,
    colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
  }
  const clock = { ...clockAt(36, 24), validFrames: 24 * 5 }
  const track = waterTrack(
    'orb',
    'body',
    'pool',
    [
      { frame: 0, position: [0, -9, 0] },
      { frame: 24, position: [0, -11, 0] }
    ],
    -10,
    24
  )
  for (const kind of ['moving', 'static', 'no-consumer'] as const) {
    const scene = sceneApi.build(
      sceneDoc({
        entities: [],
        terrain,
        water: {
          color: 'color.accent',
          angularSpeed: 1,
          level: -10,
          size: [2, 2],
          ...(kind === 'moving'
            ? {
                translation: {
                  offset: [-2, 0, 0],
                  velocity: [1, 0, 0],
                  stationaryPoints: [{ id: 'fixed', point: [0, -11, 0], maxRoots: 2 }]
                }
              }
            : {})
        }
      }),
      {
        clock,
        ...(kind === 'static'
          ? { waveSources: [{ contacts: track.entries, wakes: [], source: track.contactSource('shot') }] }
          : {})
      }
    )
    const water = scene.water!
    const mesh = scene.terrain!.mesh
    const geometry = mesh.geometry
    const material = mesh.material
    const replacement = material.clone()
    replacement.color.set('#123456')
    mesh.material = replacement
    assert.doesNotThrow(() => water.setFrame(clock))
    const hitsAtWitness = () => scene.terrain!.raySurface([0, -10, 0], [0, 1, 0], 20).length
    const hits = hitsAtWitness()
    assert.ok(hits > 0)
    const count = geometry.index.count
    geometry.clearGroups()
    geometry.addGroup(count / 2, count / 2, 0)
    geometry.addGroup(0, count / 2, 0)
    geometry.addGroup(0, count, 0)
    mesh.material = [replacement]
    assert.equal(hitsAtWitness(), hits)
    assert.doesNotThrow(() => water.setFrame(clock))

    const expectStale = () => {
      assert.equal(hitsAtWitness(), 0)
      if (kind === 'no-consumer') {
        assert.doesNotThrow(() => water.setFrame(clock))
        assert.equal(water.surface.depthAt([0, 0], 1.5), null)
      } else {
        assert.throws(() => water.setFrame(clock), /terrain changed/)
        assert.throws(() => water.surface.depthAt([0, 0], 1.5), /terrain changed/)
        if (kind === 'moving') assert.throws(() => water.translationContacts, /terrain changed/)
      }
    }
    replacement.visible = false
    expectStale()
    replacement.visible = true
    geometry.setDrawRange(0, 0)
    expectStale()
    geometry.setDrawRange(0, Infinity)
    geometry.clearGroups()
    expectStale()
    mesh.material = material
    assert.equal(hitsAtWitness(), hits)
    assert.doesNotThrow(() => water.setFrame(clock))
    assert.equal(water.surface.depthAt([0, 0], 1.5), 0)
    assert.equal(water.mesh.material.uniforms.uImpacts, undefined)
  }
})

test('static wave already admitted above the adopted ground expires when that ground moves', () => {
  const clock = { ...clockAt(36, 24), validFrames: 24 * 5 }
  const track = waterTrack(
    'orb',
    'body',
    'pool',
    [
      { frame: 0, position: [0, 6, 0] },
      { frame: 24, position: [0, 4, 0] }
    ],
    5,
    24
  )
  const scene = sceneApi.build(
    sceneDoc({
      entities: [],
      terrain: {
        size: [20, 20],
        segments: 16,
        heightScale: 3,
        seed: 7,
        colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
      },
      water: { color: 'color.accent', angularSpeed: 1, level: 5, size: [2, 2] }
    }),
    { clock, waveSources: [{ contacts: track.entries, wakes: [], source: track.contactSource('shot') }] }
  )
  const water = scene.water!
  water.setFrame(clock)
  assert.ok(water.surface.depthAt([0, 0], 1.5)! > 3)
  assert.equal(water.mesh.material.uniforms.uImpacts.value[0].z, 1)
  scene.terrain!.mesh.position.y = 15
  assert.throws(() => water.surface.depthAt([0, 0], 1.5), /terrain changed/)
  assert.throws(() => water.setFrame(clock), /terrain changed/)
  scene.terrain!.mesh.position.y = 0
  water.setFrame(clock)
  assert.equal(water.mesh.material.uniforms.uImpacts.value[0].z, 1)
})
