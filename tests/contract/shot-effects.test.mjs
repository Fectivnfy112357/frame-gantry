import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as T from 'three'
import { compileAssembly } from '@framegantry/compiler'
import { buildHyperframesArgv, renderArtifact } from '@framegantry/runtime'
import { ASSEMBLY_VERSION } from '@framegantry/schema'
import { fixtureTheme, fixtureManifest } from '../helpers/engine-fixtures.ts'
import { cutFixture } from '../fixtures/cut-registration/source.mjs'
import { compileEffects } from '../../packages/engine/compiler/src/shot-effects.ts'
import { checkEffectCapacity, effectCapacity } from '../../packages/engine/compiler/src/shot-capacity.ts'
import { at, mountOptics } from '../../packages/engine/compiler/src/adapters/optics.ts'
import { cutRegistration } from '../../packages/engine/compiler/src/adapters/cut-registration.ts'
import { capture } from '../fixtures/world-views/project.mjs'
import { studio } from '../fixtures/world-views/optical.mjs'

const limits = { residentBytes: 16777216, scratchBytes: 16777216, vertices: 2048, indices: 8192, points: 100000 }
const tr = (a, b = a) => [
  { frame: 0, value: a, ease: 'linear' },
  { frame: 24, value: b, ease: 'linear' }
]
const ref = (id, kind = 'point') => ({ instance: 'sample', kind, id })
const cue = (move) => ({
  instance: 'sample',
  span: [0, 24],
  aim: ref('target'),
  move,
  lens: { kind: 'fov', verticalDeg: tr(45) }
})
const dolly = () => cue({ kind: 'dolly', axis: [0, 0, 1], distance: tr(4, 6) })
const compile = (views, cuts = [], extra = {}) =>
  compileEffects(
    { views, cuts, limits },
    { components: [{ path: 'sample' }] },
    {
      durationFrames: 24,
      cuts: [],
      components: [{ instancePath: 'sample', startFrame: 0, endFrame: 24, modality: 'three' }]
    },
    { camera: false, ...extra }
  )

test('摄影机拒绝缺失覆盖、越界镜头、不同挂载和同帧双写', () => {
  const shot = dolly()
  assert.equal(compile([shot]).instances.size, 1)
  for (const mutate of [
    (c) => (c.move.axis = [0, 0, 0]),
    (c) => (c.move.distance = tr(-1)),
    (c) => (c.lens.verticalDeg = tr(180)),
    (c) => (c.span = [4, 25]),
    (c) => (c.aim.instance = 'outside'),
    (c) => (c.move.distance[1].frame = 20),
    (c) => (c.move.distance[1].frame = 0),
    (c) => (c.aim.id = ' target '),
    (c) => (c.move = { kind: 'orbit', radius: tr(0), yawDeg: tr(0, 720), pitchDeg: tr(0) })
  ]) {
    const item = dolly()
    mutate(item)
    assert.throws(() => compile([item]), /E_SHOT_EFFECT/)
  }
  assert.throws(() => compile([shot, shot]), /competing views/)
  assert.throws(() => compile([shot], [], { camera: true }), /competing views/)
})

test('快门以帧中心选窗，拒绝无采样授权、重叠、常量冲突和伪硬切', () => {
  const scene = { kind: 'shutter', span: [4, 12], target: 'scene', scale: 0 }
  const part = { ...scene, target: { dom: ['sample'] }, scale: 0.25 }
  const flags = { subframe: true }
  assert.equal(compile([], [scene, { ...part, span: [12, 16] }], flags).shutters.length, 2)
  assert.throws(() => compile([], [scene]), /requires subframe/)
  assert.throws(() => compile([], [scene, part], flags), /overlapping/)
  assert.throws(() => compile([], [part], { ...flags, instanceShutter: { sample: 1 } }), /duplicate/)
  assert.throws(
    () =>
      compile(
        [],
        [
          {
            kind: 'match',
            instance: 'sample',
            mode: 'alignCut',
            layer: ref('main', 'layer'),
            span: [12, 24],
            cutFrame: 12,
            from: [ref('a'), ref('b')],
            to: [ref('c'), ref('d')],
            release: tr(0, 1)
          }
        ]
      ),
    /declared hard cut/
  )
})

function rig(shot) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(45, 1, 0.5, 100)
  const registry = mountOptics(T, scene, camera, {
    width: 128,
    height: 128,
    instancePath: 'sample',
    effects: compile([shot]).instances.get('sample')
  })
  const marker = new T.Group()
  scene.add(marker)
  registry.bindings.point('target', marker, [0, 0, 0], true)
  return { registry, scene, camera, marker }
}

test('移动机位与焦面只读本次实际锚点，失败或销毁后不沿用旧姿态', () => {
  const shot = dolly()
  shot.focus = { from: ref('near'), to: ref('far'), mix: tr(0, 1), aperture: 1, range: 0.1 }
  const { registry, marker, camera } = rig(shot)
  const front = new T.Group()
  marker.add(front)
  registry.bindings.point('near', front, [1, 0, 1])
  registry.bindings.point('far', marker, [0, 0, -1])
  registry.seal((d) => d)
  assert.ok(Math.abs(registry.sample(12, camera).depthOfField.focus - 4.8) < 1e-12)
  front.position.z = 10
  assert.throws(() => registry.sample(0, camera), /outside depth/)
  front.position.z = 0
  marker.position.x = 1
  assert.throws(() => registry.sample(12, camera), /static point moved/)
  marker.position.x = 0
  assert.equal(registry.sample(0, camera).depthOfField.focus, 3)
  marker.remove(front)
  assert.throws(() => registry.sample(12, camera), /detached/)
  registry.dispose()
  assert.throws(() => registry.sample(12, camera), /not sealed/)
})

function passage(island, adjust) {
  const shot = cue({
    kind: 'pass',
    path: [
      [0, 0, 1],
      [0, 0, -1]
    ],
    progress: tr(0, 1),
    opening: ref('door', 'opening'),
    direction: 'frontToBack',
    gaze: 'tangent',
    clearance: 0.001,
    subdivisionBudget: 1
  })
  adjust?.(shot.move)
  const { registry, camera, scene } = rig(shot)
  const rectangle = (x, y, w, h) => [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h]
  ]
  const frame = rectangle(-4, -4, 8, 8),
    outer = rectangle(-1, -1, 2, 2)
  const points = (ring) => ring.map(([x, y]) => new T.Vector2(x, y))
  const shape = new T.Shape(points(frame))
  shape.holes.push(new T.Path(points(outer)))
  const islands = island ? [rectangle(...island)] : []
  const wall = new T.Mesh(
    new T.ShapeGeometry([shape, ...islands.map((r) => new T.Shape(points(r)))]),
    new T.MeshBasicMaterial({ side: T.DoubleSide })
  )
  const root = new T.Group()
  scene.add(root)
  root.add(wall)
  registry.bindings.opening('door', wall, { outer, islands })
  return { root, wall, registry, camera }
}

test('穿越检查完整近裁截面和两帧间的整段扫掠，静态孔的岛也需避开', () => {
  const { registry, camera } = passage([0.65, 0.65, 0.12, 0.12])
  registry.seal()
  assert.deepEqual(registry.sample(12, camera).position, [0, 0, 0])
  for (const island of [
    [0.11, 0.01, 0.02, 0.03],
    [0.207, 0, 0.15, 0.1],
    [-0.02, -0.02, 0.04, 0.04]
  ])
    assert.throws(() => passage(island).registry.seal(), /intersects swept near plane/)
  assert.throws(() => passage(null, (m) => m.path.splice(1, 0, [0, 0, 0.75])).registry.seal(), /budget exhausted/)
  assert.throws(() => passage(null, (m) => m.path.reverse()).registry.seal(), /wrong traversal/)
})

test('开口必须来自机位真正提交的双面静态实墙', () => {
  for (const invalidate of [
    ({ root }) => (root.visible = false),
    ({ wall }) => wall.layers.set(4),
    ({ wall }) => (wall.material.wireframe = true),
    ({ wall }) => (wall.material.colorWrite = false),
    ({ wall }) => (wall.material.onBeforeCompile = () => {}),
    ({ wall }) => (wall.onBeforeRender = () => {}),
    ({ wall }) => (wall.material.depthWrite = false),
    ({ wall }) => (wall.geometry.drawRange.count = 3),
    ({ wall }) => (wall.geometry.attributes.position.array[0] += 0.1),
    ({ wall }) => (wall.scale.x = -1)
  ]) {
    const r = passage()
    r.registry.seal()
    invalidate(r)
    assert.throws(() => r.registry.sample(12, r.camera), /E_SHOT_(PASSAGE|VIEW)/)
  }
  const { registry, camera } = passage()
  registry.seal()
  const renderer = { info: { render: { calls: 12 } }, renderBufferDirect() {} }
  const saved = renderer.renderBufferDirect
  assert.throws(() => registry.paint(12, camera, renderer, () => {}), /expected one wall submission/)
  assert.equal(renderer.renderBufferDirect, saved)
})

test('双源穿越仅允许同窗延续至实例结束，拒绝返回入口、快门叠加或跨实例图像', () => {
  const shot = cue({
    kind: 'pass',
    path: [
      [0, 0, 1],
      [0, 0, -1]
    ],
    progress: tr(0, 1),
    opening: ref('door', 'opening'),
    direction: 'frontToBack',
    gaze: 'tangent',
    clearance: 0.001,
    subdivisionBudget: 1
  })
  const portal = {
    kind: 'portal',
    instance: 'sample',
    span: [0, 24],
    entrance: ref('door', 'opening'),
    exit: ref('exit', 'opening'),
    views: ['a', 'b'].map((s) => ref(s, 'view')),
    inputs: ['a', 'b'].map((s) => ref(s, 'image'))
  }
  const group = compile([shot], [portal]).instances.get('sample')
  assert.equal(group.cuts.length, 1)
  assert.throws(() => compile([shot], [portal], { subframe: true }), /dual source/)
  assert.throws(
    () => compile([shot], [{ ...portal, inputs: [ref('a', 'image'), { ...ref('b', 'image'), instance: 'neighbor' }] }]),
    /foreign/
  )
  const shorter = structuredClone(shot)
  shorter.move.progress[1].frame = 18
  shorter.span = [0, 18]
  assert.throws(() => compile([shorter], [{ ...portal, span: shorter.span }]), /instance end/)
  assert.deepEqual(effectCapacity(group, 128, 64), {
    residentBytes: 128 * 64 * 24,
    scratchBytes: 128 * 8,
    points: 128 * 64
  })
  const item = { three: { effects: group, width: 128, height: 64 } }
  group.limits.residentBytes = 128 * 64 * 24
  checkEffectCapacity([item])
  assert.throws(() => checkEffectCapacity([item, item]), /E_SHOT_CAPACITY/)
})

test('轮廓图缺失、背面来源或绑定复用不得借上一帧输出', () => {
  const cut = {
    instance: 'sample',
    kind: 'match',
    span: [0, 24],
    mode: 'contour',
    from: ref('start', 'rings'),
    to: ref('end', 'rings'),
    inputs: ['a', 'b'].map((s) => ref(s, 'image')),
    pairs: [{ fromRing: 'outer', toRing: 'outer', hole: false }],
    grid: 1,
    rule: 'evenodd',
    progress: tr(0, 1)
  }
  const effects = compile([], [cut]).instances.get('sample')
  const scene = new T.Scene()
  const mounted = mountOptics(T, scene, new T.PerspectiveCamera(), {
    width: 128,
    height: 64,
    post: { enabled: true, bloom: { strength: 0 } },
    effects,
    instancePath: 'sample'
  })
  const b = mounted.bindings
  b.view('main', scene, 'primary')
  assert.throws(() => b.view('second', scene, 'mapped'), /invalid view/)
  b.layer('full', 'main', 'full')
  b.output('a', 'full', 'linear')
  assert.throws(() => mounted.seal(), /image not registered/)
  assert.throws(() => b.output('b', 'full', 'linear'), /late/)
})

test('在非零段首采用绝对轨道机位，与实物扫光共用已提交视图', async () => {
  const input = studio({ kind: 'sweep', shape: 'sphere', gain: 8, cardWidth: 1.25 })
  const file = join(input.root, 'components/shots/optical/src/index.ts')
  // 灯光夹具原有的手动机位是另一名写者。
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^\s*camera\..+$/gm, ''))
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      "scene3d.bindings.point('target', mesh)",
      "{scene3d.bindings.point('target', mesh);scene3d.bindings.point('front', mesh,[0,0,1]);scene3d.bindings.point('back', mesh,[0,0,-1]);}"
    )
  )
  input.shotEffects.views = [
    { ...dolly(), focus: { from: ref('front'), to: ref('back'), mix: tr(0, 1), range: 0.1, aperture: 1 } }
  ]
  const result = await capture(input, 10, 12)
  const { samples } = result.read()
  assert.equal(samples.length, 3)
  assert.equal(new Set(result.result.selection.hashes).size, 3)
  for (const sample of samples) {
    const view = sample.reads[0].view
    assert.ok(view.draws > 0)
    assert.ok(Math.abs(view.viewProjection[15] - (4 + sample.frame / 12)) < 1e-8)
  }
})

test('配准预取即使绘制失败也恢复原目标，释放临时资源且不调用原物体的事件处理器', () => {
  const scene = new T.Scene(),
    root = new T.Group(),
    mesh = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial())
  scene.add(root)
  root.add(mesh)
  const camera = new T.PerspectiveCamera(45, 1, 0.5, 100)
  camera.position.z = 4
  const before = { id: 1 }
  let current = before,
    disposed = 0,
    touched = 0
  mesh.addEventListener('removed', () => touched++)
  mesh.geometry.addEventListener('dispose', () => touched++)
  mesh.material.addEventListener('dispose', () => touched++)
  const renderer = {
    getRenderTarget: () => current,
    setRenderTarget(target) {
      current = target
    },
    renderBufferDirect() {},
    info: { render: { calls: 0 } },
    render(world) {
      const detached = world.children[0].children[0]
      detached.geometry.addEventListener('dispose', () => disposed++)
      detached.material.addEventListener('dispose', () => disposed++)
      throw Error('lost target')
    }
  }
  const oldDraw = renderer.renderBufferDirect
  const registration = cutRegistration(
    T,
    scene,
    128,
    128,
    {
      at,
      add() {},
      check() {},
      mark() {
        return { object: root, local: [0, 0, 0], fixed: false }
      }
    },
    {
      renderer,
      select(target) {
        target.addEventListener('dispose', () => disposed++)
        current = target
      }
    }
  )
  registration.pose('dynamic', root, { span: [0, 12], position: [tr(0, 1), tr(0), tr(0)] })
  assert.throws(() => registration.prefetch([ref('a'), ref('b')], 6, camera), /lost target/)
  assert.equal(renderer.renderBufferDirect, oldDraw)
  assert.equal(current, before)
  assert.equal(disposed, 3)
  assert.equal(touched, 0)
  assert.equal(root.position.x, 0)
  registration.sample(6)
  assert.equal(root.position.x, 0.25)
  root.position.x = 1
  assert.throws(() => registration.sample(7), /competing pose/)
})

test('动态硬切从两个独立时刻预取，直接抓入镜与顺播一致，预取不重发组件事件', async () => {
  const toolchainRoot = process.cwd()
  const base = join(toolchainRoot, 'out/capture')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'moving-cut-'))
  const folder = join(root, 'components/shots/marker')
  mkdirSync(join(folder, 'src'), { recursive: true })
  const theme = fixtureTheme()
  const manifest = fixtureManifest('shot.marker', 'three', Object.keys(theme.semantic))
  manifest.timing.cutPointsDeclared = [6]
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest))
  const { source, cut, width, height } = cutFixture(192, 128, 12, 6)
  const doc = {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'marker', width, height, fps: 24, durationFrames: 12, seed: 41 },
    theme: { base: theme.id },
    components: [{ path: 'sample', component: { id: manifest.id, version: manifest.version }, stage: 'three' }]
  }
  async function take(start, end, code = source) {
    writeFileSync(join(folder, 'src/index.ts'), code)
    const outDir = mkdtempSync(join(root, 'build-'))
    const { artifact, plan } = await compileAssembly(doc, {
      root,
      toolchainRoot,
      theme,
      themeId: theme.id,
      shotEffects: { cuts: [cut], limits },
      outDir
    })
    const buildArgv = (range) =>
      buildHyperframesArgv({
        compositionFile: artifact.entry,
        workers: 1,
        envDrift: false,
        fps: 24,
        compositionWidth: width,
        compositionHeight: height,
        outDir: join(outDir, 'frames'),
        range
      })
    const result = await renderArtifact(artifact, plan, {
      root: toolchainRoot,
      outDir,
      workers: 1,
      envDrift: false,
      selfCompare: false,
      argv: buildArgv(),
      buildArgv,
      segments: [{ index: 0, start, end, frames: end - start + 1 }]
    })
    const text = result.first.renderLog.text
    assert.deepEqual(
      [...text.matchAll(/cut-consumer (\d+)/g)].map((m) => Number(m[1])),
      Array.from({ length: end - start + 1 }, (_, i) => start + i)
    )
    const row = JSON.parse(text.match(/__renderSdk:alignment (.+)/)[1])
    assert.deepEqual([row.before.frame, row.after.frame], [5, 6])
    assert.ok(Math.abs(row.before.a.x - 72) < 1e-9)
    assert.ok(Math.abs(row.after.a.x - 104) < 1e-9)
    return result.selection.hashes
  }
  const full = await take(0, 11)
  assert.notEqual(full[4], full[5])
  assert.equal(full[5], full[6])
  assert.notEqual(full[6], full[7])
  assert.deepEqual(await take(6, 7), full.slice(6, 8))
  await assert.rejects(
    () => take(6, 6, source.replace('b.pose(', 'if(n===1)b.pose(')),
    /expected a fixed or pose-driven root/
  )
})
