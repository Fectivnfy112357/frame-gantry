import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE_CORE from 'three'
import {
  createModelDoc,
  createSceneDoc,
  SceneDocError,
  heightFieldOf,
  validateSceneDoc
} from '../../../packages/engine/scene3d/src/index.ts'

/**
 * P3 场景描述（设计 §5）的单元判据。
 * 验收口径直接对应设计 §12.1 的 P3 行：地形与物理同源、水面时间只取帧号、相机位姿可 seek。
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

test('UT-SCENE-03 水面相位只取帧号：不累加、与调用顺序无关', () => {
  const doc = sceneDoc({
    water: { level: 0.4, size: [20, 20], color: 'color.accent', amplitude: 0.2, speed: 0.07 }
  })
  const built = sceneApi.build(doc, { models: { rock: ROCK } })
  assert.ok(built.water, 'water must be built')
  const w = built.water!
  const at = (f: number) => {
    w.setFrame(f)
    return (w.mesh.material.uniforms.uPhase as { value: number }).value
  }
  const first = at(120)
  at(3)
  at(0)
  const second = at(120)
  assert.equal(first, second, 'phase must not depend on how many frames were drawn before')
  assert.equal(first, 120 * 0.07, 'phase must be frame * speed with no accumulated dt')
  assert.equal(w.phaseAt(0), 0)
  assert.equal(w.phaseAt(48), 48 * 0.07)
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
