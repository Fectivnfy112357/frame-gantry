import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { installThreeRuntime } from '@framegantry/compiler'
import { createSceneDoc } from '@framegantry/scene3d'

function runtime() {
  const calls = { renderers: 0, planes: 0, targets: 0, freed: 0, draws: 0, mirrors: 0 }
  const shared = [new T.BoxGeometry(), new T.MeshBasicMaterial({ map: new T.Texture() })]
  const three = {
    ...T,
    GLTFLoader: class {
      load(_url: string, ready: (model: unknown) => void) {
        ready({ scene: new T.Mesh(...shared) })
      }
    },
    PlaneGeometry: class extends T.PlaneGeometry {
      constructor(...args: number[]) {
        super(...args)
        calls.planes++
      }
    },
    WebGLRenderTarget: class extends T.WebGLRenderTarget {
      constructor(...args: any[]) {
        super(...args)
        calls.targets++
      }
      dispose() {
        calls.freed++
        super.dispose()
      }
    },
    WebGLRenderer: class {
      shadowMap = {}
      target: unknown
      constructor() {
        calls.renderers++
      }
      setPixelRatio() {}
      setSize() {}
      setRenderTarget(target: unknown) {
        this.target = target
      }
      getRenderTarget() {
        return this.target
      }
      render() {
        calls.draws++
        if (this.target) calls.mirrors++
      }
      dispose() {
        calls.renderers--
      }
    }
  }
  const host = installThreeRuntime({
    THREE: three,
    document: { createElement: () => ({}) },
    console: { info() {}, error: console.error }
  } as any)
  function mount(instancePath: string, post = false) {
    return host.create({ appendChild() {} }, {
      instancePath,
      width: 144,
      height: 120,
      material: {},
      camera: { position: [0, 3, 7], lookAt: [0, 0, 0], fov: 50, near: 0.1, far: 100 },
      shadows: { enabled: false },
      clearColor: '#000000',
      post: { enabled: post, bloom: { threshold: 1, strength: 0 }, vignette: 0, grain: 0, dof: null }
    } as any)
  }
  return { mount, three, calls, shared }
}

test('同一模型资源由最后一个实例释放一次，先卸载不影响另一实例绘制', async () => {
  const { mount, shared, calls } = runtime()
  const disposed = [0, 0, 0]
  ;[...shared, shared[1].map].forEach((r, i) =>
    r.addEventListener('dispose', () => {
      disposed[i]!++
    })
  )
  const a = mount('a'),
    b = mount('b')
  for (const api of [a, b]) {
    const model = (await api.loadModel('shared.glb')) as any
    ;(api.scene as { add(object: unknown): void }).add(model.scene)
    api.render(0)
  }
  a.dispose()
  assert.deepEqual(disposed, [0, 0, 0])
  b.render(1)
  assert.equal(calls.draws, 3)
  b.dispose()
  b.dispose()
  assert.deepEqual(disposed, [1, 1, 1])
  assert.equal(calls.renderers, 0)
})

test('无水不建水面，无读者不建镜像，释放最后读者即停止镜像绘制，重复挂载回到基线', () => {
  const { mount, three, calls } = runtime()
  for (let round = 0; round < 2; round++) {
    const api = mount('dry')
    const model = createSceneDoc({
      THREE: three,
      buildModel() {
        throw new Error('unexpected model')
      },
      graphics: {
        planarReflection: api.planarReflection,
        shader: (spec) => api.shader(spec as Parameters<typeof api.shader>[0])
      },
      resolveToken: (k) => (k.includes('intensity') ? 0 : '#000000')
    })
    const doc = {
      terrain: null,
      camera: { type: 'fixed', position: [0, 3, 7], lookAt: [0, 0, 0], fov: 50 },
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 30, azimuth: 20 } },
      entities: [],
      lights: [],
      timeline: { durationFrames: 5 }
    }
    const dry = model.build(doc)
    ;(api.scene as { add(object: unknown): void }).add(dry.root)
    api.planarReflection({ id: 'unused', surface: dry.root, normal: [0, 1, 0] })
    api.render(0)
    assert.equal(calls.planes, round)
    assert.equal(calls.targets, round)
    assert.equal(calls.mirrors, round * 2)
    const wet = model.build(
      {
        ...doc,
        water: {
          angularSpeed: 1.44,
          level: 0,
          size: [18, 18],
          segments: 8,
          color: 'color.accent',
          reflection: { kind: 'planar', id: 'water' }
        }
      },
      { clock: { fps: 24, projectSeconds: 0, instanceStartFrame: 0, localFrame: 0, validFrames: 5 } }
    )
    ;(api.scene as { add(object: unknown): void }).add(wet.root)
    api.render(0)
    api.render(1)
    assert.equal(calls.planes, round + 1)
    assert.equal(calls.targets, round + 1)
    assert.equal(calls.mirrors, (round + 1) * 2)
    let disposed = 0
    wet.water!.mesh.material.addEventListener('dispose', () => disposed++)
    wet.water!.mesh.material.dispose()
    wet.water!.mesh.visible = false
    api.render(2)
    assert.equal(calls.mirrors, (round + 1) * 2)
    assert.equal(calls.freed, round + 1)
    api.dispose()
    assert.equal(calls.renderers, 0)
    assert.equal(calls.freed, calls.targets)
    assert.equal(disposed, 1)
  }
})

function readDuringMainDraw<R>(api: ReturnType<ReturnType<typeof runtime>['mount']>, frame: number, read: () => R) {
  const renderer = api.renderer as { render(scene: unknown, camera: unknown): void }
  const previous = renderer.render
  let observed: R | undefined
  let seen = false
  renderer.render = function (scene, camera) {
    if (scene === api.scene && camera === api.camera) {
      observed = read()
      seen = true
    }
    previous.call(this, scene, camera)
  }
  try {
    api.render(frame)
    assert.ok(seen, 'read must be made in the actual main draw')
    return observed!
  } finally {
    renderer.render = previous
  }
}

test('只读反射机位矩阵不分配栅格资源，颜色的最后读者退出后仍可读机位', () => {
  const { mount, three, calls } = runtime()
  const api = mount('reflector')
  try {
    const surface = new three.Object3D()
    ;(api.scene as { add(object: unknown): void }).add(surface)
    api.planarReflection({ id: 'mirror', surface, normal: [0, 1, 0] })
    const fragment = 'void main(){gl_FragColor=vec4(1.0);}'
    const matrixReader = api.shader({
      fragment,
      uniforms: { uView: { source: 'pass.viewProjection', pass: 'mirror', type: 'mat4' } }
    }) as { uniforms: Record<string, { value: { toArray(): number[] } }>; dispose(): void }
    assert.throws(() => matrixReader.uniforms.uView!.value, { code: 'E_SHADER_BINDING' })
    const first = readDuringMainDraw(api, 0, () => matrixReader.uniforms.uView!.value.toArray())
    assert.equal(calls.targets, 0)
    assert.equal(calls.mirrors, 0)
    const colorReader = api.shader({
      fragment,
      uniforms: { uColor: { source: 'pass.color', pass: 'mirror', type: 'sampler2D' } }
    }) as { dispose(): void }
    api.render(1)
    assert.equal(calls.targets, 1)
    assert.equal(calls.mirrors, 1)
    colorReader.dispose()
    api.lockView({ position: [2, 4, 7], target: [0, 0, 0], fov: 50 })
    const changed = readDuringMainDraw(api, 2, () => matrixReader.uniforms.uView!.value.toArray())
    assert.equal(calls.freed, 1)
    assert.equal(calls.mirrors, 1)
    assert.notDeepEqual(first, changed)
    matrixReader.dispose()
  } finally {
    api.dispose()
  }
})

test('最后深度读者释放独立纹理；剩余颜色读者继续沿用一份目标并可重新分配深度', () => {
  const { mount, three, calls } = runtime()
  const api = mount('split-reflector')
  try {
    const surface = new three.Object3D()
    ;(api.scene as { add(object: unknown): void }).add(surface)
    api.planarReflection({ id: 'mirror', surface, normal: [0, 1, 0] })
    const fragment = 'void main(){gl_FragColor=vec4(1.0);}'
    const read = (source: 'pass.color' | 'pass.depth') =>
      api.shader({
        fragment,
        uniforms: { uBuffer: { source, pass: 'mirror', type: 'sampler2D' } }
      }) as {
        uniforms: { uBuffer: { value: { addEventListener(type: string, listener: () => void): void } } }
        dispose(): void
      }
    const color = read('pass.color'),
      a = read('pass.depth'),
      b = read('pass.depth')
    const [originalColor, originalDepth, otherDepth] = readDuringMainDraw(api, 0, () => [
      color.uniforms.uBuffer.value,
      a.uniforms.uBuffer.value,
      b.uniforms.uBuffer.value
    ])
    assert.equal(otherDepth, originalDepth)
    let depthFreed = 0
    originalDepth!.addEventListener('dispose', () => depthFreed++)
    a.dispose()
    assert.equal(depthFreed, 0)
    b.dispose()
    assert.equal(depthFreed, 1)
    assert.equal(calls.freed, 0)
    assert.equal(
      readDuringMainDraw(api, 1, () => color.uniforms.uBuffer.value),
      originalColor
    )
    assert.equal(calls.mirrors, 2)
    const newDepth = read('pass.depth')
    assert.notEqual(
      readDuringMainDraw(api, 2, () => newDepth.uniforms.uBuffer.value),
      originalDepth
    )
    assert.equal(calls.targets, 1)
    newDepth.dispose()
    color.dispose()
    assert.equal(calls.freed, 1)
    assert.equal(depthFreed, 1)
  } finally {
    api.dispose()
  }
})

test('真实适配器先完成镜像再采用反射颜色绘制主画面，失败与重复帧不共享旧证明', () => {
  const { mount, calls } = runtime()
  const api = mount('reflect-and-composite', true)
  try {
    const surface = new T.Object3D()
    ;(api.scene as InstanceType<typeof T.Scene>).add(surface)
    api.planarReflection({ id: 'floor', surface, normal: [0, 1, 0], scale: 0.5 })
    const spec = {
      fragment: 'void main(){gl_FragColor=vec4(1.0);}',
      uniforms: { uColor: { source: 'pass.color', pass: 'floor', type: 'sampler2D' } }
    } as const
    const a = api.shader(spec) as InstanceType<typeof T.ShaderMaterial>
    const b = api.shader(spec) as InstanceType<typeof T.ShaderMaterial>
    assert.equal(calls.targets, 0)
    let failMirror = true
    const event: string[] = []
    let texture: InstanceType<typeof T.Texture> | undefined
    const renderer = api.renderer as {
      render(scene: unknown, camera: InstanceType<typeof T.Camera>): void
      getRenderTarget(): InstanceType<typeof T.WebGLRenderTarget> | null
    }
    const draw = renderer.render.bind(renderer)
    renderer.render = (scene, camera) => {
      const output = renderer.getRenderTarget()
      if (scene === api.scene && camera !== api.camera) {
        event.push('mirror')
        assert.deepEqual([output?.width, output?.height], [72, 60])
        assert.throws(() => a.uniforms.uColor!.value, /not ready in this draw/)
        texture = output!.texture
        if (failMirror) throw new Error('interrupted mirror')
      } else if (scene === api.scene) {
        event.push('main')
        assert.deepEqual([output?.width, output?.height], [144, 120])
        if (surface.visible === true) {
          assert.equal(a.uniforms.uColor!.value, texture)
          assert.equal(b.uniforms.uColor!.value, texture)
        }
      } else {
        event.push('composite')
        assert.equal(output, null)
      }
      draw(scene, camera)
    }
    assert.throws(() => api.render(0.25), /interrupted mirror/)
    assert.equal(calls.targets, 1)
    assert.equal(surface.visible, true)
    assert.throws(() => a.uniforms.uColor!.value, /not ready in this draw/)
    failMirror = false
    for (let n = 0; n < 2; n++) api.render(0.25)
    assert.deepEqual(event, ['mirror', 'mirror', 'main', 'composite', 'mirror', 'main', 'composite'])
    assert.equal(calls.targets, 2)
    a.dispose()
    assert.equal(calls.freed, 0)
    b.dispose()
    assert.equal(calls.freed, 1)
    surface.visible = false
    api.render(0.25)
    assert.deepEqual(event.slice(-2), ['main', 'composite'])
    assert.equal(calls.targets, 2)
  } finally {
    api.dispose()
    assert.equal(calls.freed, calls.targets)
  }
})
