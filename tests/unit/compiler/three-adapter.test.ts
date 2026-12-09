import test from 'node:test'
import assert from 'node:assert/strict'
import { installThreeRuntime, threeConfigFor } from '@framegantry/compiler'

/**
 * 3D 通道的接缝是「组件拿到的受控入口 + 每帧一次 render」。
 * 这里用假的 THREE 命名空间驱动真实运行时源码（同一份代码会被 esbuild 打进 vendor），
 * 因此断言的是运行时行为，不是字符串里有没有某段文字。
 */

function fakeThree() {
  const calls = { render: 0, sceneRenders: 0, setRenderTarget: [] as unknown[] }
  class Vec {
    set() {
      return this
    }
  }
  class PerspectiveCamera {
    position = new Vec()
    fov: number
    aspect: number
    near: number
    far: number
    constructor(fov: number, aspect: number, near: number, far: number) {
      this.fov = fov
      this.aspect = aspect
      this.near = near
      this.far = far
    }
    lookAt() {}
  }
  class OrthographicCamera {
    constructor(..._a: number[]) {}
  }
  class Renderer {
    static last: Renderer | null = null
    shadowMap: Record<string, unknown> = {}
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    setRenderTarget(t: unknown) {
      calls.setRenderTarget.push(t)
    }
    render(scene: unknown) {
      calls.render++
      // 场景渲染与全屏合成分开计数：DET-007 关心的是「每帧场景渲染一次」
      if (
        scene &&
        (scene as { children?: unknown[] }).children &&
        (scene as { children: unknown[] }).children.length === 0
      )
        calls.sceneRenders++
    }
    dispose() {}
    constructor() {
      Renderer.last = this
    }
  }
  class Scene {
    children: unknown[] = []
    background: unknown = null
    add(o: unknown) {
      this.children.push(o)
    }
  }
  class Color {
    hex: string
    constructor(hex: string) {
      this.hex = hex
    }
  }
  class DirLight {
    position = new Vec()
    castShadow = false
    shadow: Record<string, unknown> = { mapSize: { set() {} }, camera: {} }
    color: string
    intensity: number
    constructor(color: string, intensity: number) {
      this.color = color
      this.intensity = intensity
    }
  }
  class AmbientLight {
    constructor(..._a: unknown[]) {}
  }
  class Mat {
    params: Record<string, unknown>
    constructor(params: Record<string, unknown>) {
      this.params = params
    }
  }
  class Geo {
    constructor(..._a: unknown[]) {}
  }
  class Mesh {
    geo: unknown
    mat: unknown
    castShadow = false
    receiveShadow = false
    constructor(geo: unknown, mat: unknown) {
      this.geo = geo
      this.mat = mat
    }
  }
  class Target {
    texture = { name: 'tex' }
    constructor(..._a: unknown[]) {}
    setSize() {}
    dispose() {}
  }
  class ShaderMat {
    params: Record<string, unknown>
    constructor(params: Record<string, unknown>) {
      this.params = params
    }
  }
  return {
    calls,
    WebGLRenderer: Renderer,
    Scene,
    Color,
    PerspectiveCamera,
    OrthographicCamera,
    DirectionalLight: DirLight,
    AmbientLight,
    MeshStandardMaterial: Mat,
    PlaneGeometry: Geo,
    BoxGeometry: Geo,
    Mesh,
    WebGLRenderTarget: Target,
    ShaderMaterial: ShaderMat,
    PCFShadowMap: 1,
    Vector2: class {}
  }
}

function fakeWindow() {
  const THREE = fakeThree()
  const win = {
    THREE,
    __renderSdk: { renderCounts: {} as Record<string, number>, drawCounts: {} as Record<string, number> },
    console: { info() {}, warn() {}, error() {} },
    devicePixelRatio: 1,
    document: { createElement: () => ({ getContext: () => ({}), style: {}, appendChild() {}, width: 0, height: 0 }) }
  }
  return { win, THREE }
}

function cfg() {
  return {
    instancePath: '/seg/shot/three',
    width: 640,
    height: 360,
    tokens: { 'color.surface': '#101010', 'color.accent': '#55ccff' },
    clearColor: '#101010',
    material: { roughness: 0.55, metalness: 0.2 },
    light: {
      key: { intensity: 1.4, color: '#ffffff' },
      fill: { intensity: 0.5, color: '#7fb3ff' },
      ambient: { intensity: 0.35, color: '#22303f' }
    },
    camera: {
      fov: 40,
      near: 0.1,
      far: 100,
      position: [0, 0, 6] as [number, number, number],
      lookAt: [0, 0, 0] as [number, number, number]
    },
    shadows: { enabled: true, mapSize: 512, softness: 0.5 },
    post: { enabled: true, bloom: { threshold: 0.6, strength: 0.4 }, grain: 0.05, vignette: 0.3 }
  }
}

// UT-THREE-01：主题 token → 场景参数（不是写死常量）
test('UT-THREE-01 threeConfigFor 从主题 token 取相机/阴影/后处理参数', () => {
  const theme = {
    tokens: {
      'color.surface': '#0b0d10',
      'camera.fov': '38',
      'camera.near': '0.5',
      'camera.far': '80',
      'light.shadow.softness': '0.35',
      'post.bloom.threshold': '0.7',
      'post.bloom.strength': '0.25',
      'post.grain.amount': '0.04',
      'post.vignette': '0.2',
      'material.roughness': '0.55',
      'material.metalness': '0.2',
      'light.key.intensity': '1.4',
      'light.key.color': '#ffffff',
      'light.fill.intensity': '0.5',
      'light.fill.color': '#7fb3ff',
      'light.ambient.intensity': '0.35',
      'light.ambient.color': '#22303f'
    }
  }
  const c = threeConfigFor(theme, { instancePath: '/a', width: 640, height: 360 })
  assert.equal(c.clearColor, '#0b0d10')
  assert.equal(c.camera.fov, 38)
  assert.equal(c.camera.near, 0.5)
  assert.equal(c.camera.far, 80)
  assert.deepEqual(c.camera.position, [0, 0, 6])
  assert.equal(c.shadows.softness, 0.35)
  assert.equal(c.post.bloom.threshold, 0.7)
  assert.equal(c.post.bloom.strength, 0.25)
  assert.equal(c.post.grain, 0.04)
  assert.equal(c.post.vignette, 0.2)
  assert.equal(c.material.roughness, 0.55)
  assert.equal(c.material.metalness, 0.2)
  assert.equal(c.light.key.intensity, 1.4)
  assert.equal(c.light.fill.color, '#7fb3ff')
})

// UT-THREE-02：缺 token 必须显式失败，不得静默用默认值（否则就是写死配色）
test('UT-THREE-02 threeConfigFor 缺必需 token 时抛 E_THREE_TOKEN_MISSING', () => {
  assert.throws(
    () => threeConfigFor({ tokens: { 'color.surface': '#000' } }, { instancePath: '/a', width: 64, height: 64 }),
    /E_THREE_TOKEN_MISSING/
  )
})

// UT-THREE-03：受控入口 material/light/post 只接受已声明 token
test('UT-THREE-03 运行时 material/light/post 由主题值构造，未知 token 不返回任何东西', () => {
  const { win } = fakeWindow()
  const rt = installThreeRuntime(win as never)
  const api = rt.create({ appendChild() {} } as never, cfg())
  // 组件不传数字：材质与灯光参数全部来自配置（主题 token）
  const mat = api.material('color.accent')
  assert.deepEqual(mat?.params, { color: '#55ccff', roughness: 0.55, metalness: 0.2 })
  const light = api.light('key')
  assert.ok(light.castShadow, 'key light must cast shadows')
  assert.equal(light.intensity, 1.4)
  assert.equal(light.color, '#ffffff')
  const post = api.post('bloom')
  assert.deepEqual(post, { threshold: 0.6, strength: 0.4 })
  assert.equal(api.material('not-a-token'), null)
})

// UT-THREE-04：每帧恰好一次 render（DET-007 的运行时根因）
test('UT-THREE-04 每次 render() 只调用一次 renderer.render，计数按实例累加', () => {
  const { win, THREE } = fakeWindow()
  const rt = installThreeRuntime(win as never)
  const api = rt.create({ appendChild() {} } as never, cfg())
  // 传相对帧号：颗粒相位必须由帧号决定（否则独立 seek 会与顺序渲染分叉）
  for (let f = 0; f < 5; f++) api.render(f)
  // 后处理开启时每帧 = 场景渲一次 + 合成一次；「帧渲染」只记一次（DET-007 的口径）
  assert.equal(THREE.calls.sceneRenders, 5, 'one scene render per frame')
  assert.equal(THREE.calls.render, 10, 'post on: scene + composite')
  assert.equal(win.__renderSdk.renderCounts['/seg/shot/three'], 5)
  assert.equal(win.__renderSdk.drawCounts['/seg/shot/three'] ?? 0, 0, 'adapter never fabricates draw counts')
})

// UT-THREE-05：post 关闭时直渲屏幕；开启时走 target + 合成
test('UT-THREE-05 post 开关决定是否走离屏合成，且屏幕始终是最后一次渲染目标', () => {
  const { win, THREE } = fakeWindow()
  const rt = installThreeRuntime(win as never)
  const on = rt.create({ appendChild() {} } as never, cfg())
  on.render()
  const targetsOn = THREE.calls.setRenderTarget.length
  assert.ok(targetsOn >= 2, 'post on: render target then screen')
  assert.equal(THREE.calls.setRenderTarget[THREE.calls.setRenderTarget.length - 1], null, 'last target is the screen')

  const off = rt.create({ appendChild() {} } as never, {
    ...cfg(),
    instancePath: '/b',
    post: { ...cfg().post, enabled: false }
  })
  const before = THREE.calls.setRenderTarget.length
  off.render()
  assert.equal(THREE.calls.setRenderTarget.length, before + 1, 'post off: only the screen target is set')
})
