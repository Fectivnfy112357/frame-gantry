import test from 'node:test'
import assert from 'node:assert/strict'
import { installThreeRuntime, threeConfigFor } from '@framegantry/compiler'

/**
 * 3D 通道的接缝是「组件拿到的受控入口 + 每帧一次场景 render」。
 * 这里用假的 THREE 命名空间驱动真实运行时源码（同一份代码会被 esbuild 打进 vendor），
 * 因此断言的是运行时行为，不是字符串里有没有某段文字。
 */

function fakeThree() {
  const calls = {
    render: 0,
    sceneRenders: 0,
    setRenderTarget: [] as unknown[],
    targets: [] as Array<{ w: unknown; h: unknown; o: unknown }>
  }
  class Vec {
    set() {
      return this
    }
  }
  class Vector2 {
    x: number
    y: number
    constructor(x = 0, y = 0) {
      this.x = x
      this.y = y
    }
    set(x: number, y: number) {
      this.x = x
      this.y = y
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
      // 场景渲染与全屏后处理趟分开计数：DET-007 关心的是「每帧场景渲染一次」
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
    kind = 'standard'
    params: Record<string, unknown>
    constructor(params: Record<string, unknown>) {
      this.params = params
    }
  }
  class PhysicalMat extends Mat {
    kind = 'physical'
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
  class DepthTexture {
    w: number
    h: number
    constructor(w: number, h: number) {
      this.w = w
      this.h = h
    }
  }
  class Target {
    texture = { name: 'tex' }
    depthTexture: unknown = null
    constructor(w?: unknown, h?: unknown, o?: Record<string, unknown>) {
      calls.targets.push({ w, h, o })
      if (o && 'depthTexture' in o) this.depthTexture = o.depthTexture
    }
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
    MeshPhysicalMaterial: PhysicalMat,
    PlaneGeometry: Geo,
    BoxGeometry: Geo,
    Mesh,
    WebGLRenderTarget: Target,
    DepthTexture,
    ShaderMaterial: ShaderMat,
    PCFShadowMap: 1,
    Vector2
  }
}

function fakeWindow() {
  const THREE = fakeThree()
  const errors: string[] = []
  const win = {
    THREE,
    __renderSdk: { renderCounts: {} as Record<string, number>, drawCounts: {} as Record<string, number> },
    console: {
      info() {},
      warn() {},
      error(...a: unknown[]) {
        errors.push(a.map((x) => String(x)).join(' '))
      }
    },
    devicePixelRatio: 1,
    document: { createElement: () => ({ getContext: () => ({}), style: {}, appendChild() {}, width: 0, height: 0 }) }
  }
  return { win, THREE, errors }
}

function cfg() {
  return {
    instancePath: '/seg/shot/three',
    width: 640,
    height: 360,
    tokens: { 'color.surface': '#101010', 'color.accent': '#55ccff', 'material.roughness': '0.55' },
    clearColor: '#101010',
    material: { roughness: 0.55, metalness: 0.2, clearcoat: null, transmission: null, ior: null },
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
    grade: null,
    post: { enabled: true, bloom: { threshold: 0.6, strength: 0.4 }, grain: 0.05, vignette: 0.3, dof: null }
  }
}

/** 主题 token 表：threeConfigFor 的必需项 + 可选的 post.dof.* 三项。 */
function themeTokens(extra: Record<string, string> = {}) {
  return {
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
      'light.ambient.color': '#22303f',
      ...extra
    }
  }
}

// 主题 token → 场景参数（不是写死常量）
test('UT-THREE-01 threeConfigFor 从主题 token 取相机/阴影/后处理参数', () => {
  const c = threeConfigFor(themeTokens(), { instancePath: '/a', width: 640, height: 360 })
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
  assert.equal(c.post.dof, null, '主题没有 post.dof.* → 景深档关闭（不是默认值冒充主题参数）')
  assert.equal(c.material.roughness, 0.55)
  assert.equal(c.material.metalness, 0.2)
  assert.equal(c.material.clearcoat, null, 'optional material tiers stay null when the theme does not register them')
  assert.equal(c.material.transmission, null)
  assert.equal(c.material.ior, null)
  assert.equal(c.light.key.intensity, 1.4)
  assert.equal(c.light.fill.color, '#7fb3ff')
})

test('按效果需求分配主视角深度，景深和接触遮蔽共享一份，直渲不分配', () => {
  for (const enabled of [true, false])
    for (const occlusion of [0, 0.5])
      for (const dof of [null, { aperture: 0.1, focus: 8, range: 2 }]) {
        const { win, THREE } = fakeWindow()
        installThreeRuntime(win as never).create(
          { appendChild() {} },
          { ...cfg(), post: { ...cfg().post, enabled, dof, occlusion } }
        )
        const depths = THREE.calls.targets.filter((t) => (t.o as { depthTexture?: unknown })?.depthTexture)
        assert.equal(depths.length, enabled && (occlusion > 0 || !!dof) ? 1 : 0)
        if (!enabled) assert.equal(THREE.calls.targets.length, 0)
      }
  assert.throws(
    () =>
      threeConfigFor(themeTokens({ 'post.occlusion.strength': '2' }), { instancePath: '/p', width: 20, height: 20 }),
    /post.occlusion/
  )
})

// 缺 token 必须显式失败，不得静默用默认值（否则就是写死配色）
test('UT-THREE-02 threeConfigFor 缺必需 token 时抛 E_THREE_TOKEN_MISSING', () => {
  assert.throws(
    () => threeConfigFor({ tokens: { 'color.surface': '#000' } }, { instancePath: '/a', width: 64, height: 64 }),
    /E_THREE_TOKEN_MISSING/
  )
})

// 受控入口 material/light/post 只接受已声明 token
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

// 每帧恰好一次场景 render（DET-007 的运行时根因）+ 多趟后处理
test('UT-THREE-04 每次 render() 只做一次场景渲染，后处理趟数固定为多趟链', () => {
  const { win, THREE } = fakeWindow()
  const rt = installThreeRuntime(win as never)
  const api = rt.create({ appendChild() {} } as never, cfg())
  // 传相对帧号：颗粒/帧号派生 uniform 必须由帧号决定（否则独立 seek 会与顺序渲染分叉）
  for (let f = 0; f < 5; f++) api.render(f)
  assert.equal(THREE.calls.sceneRenders, 5, 'one scene render per frame')
  // 后处理开启：场景 + 亮度提取 + 横向模糊 + 纵向模糊 + 合成 = 5 趟
  assert.equal(THREE.calls.render, 25, 'post on: five passes per frame')
  assert.equal(win.__renderSdk.renderCounts['/seg/shot/three'], 5)
  assert.equal(win.__renderSdk.drawCounts['/seg/shot/three'] ?? 0, 0, 'adapter never fabricates draw counts')
})

// post 关闭时直渲屏幕；开启时走多趟链，屏幕始终是最后一次目标
test('UT-THREE-05 post 开关决定是否走多趟链，且屏幕始终是最后一次渲染目标', () => {
  const { win, THREE } = fakeWindow()
  const rt = installThreeRuntime(win as never)
  const on = rt.create({ appendChild() {} } as never, cfg())
  on.render()
  assert.equal(THREE.calls.setRenderTarget.length, 5, 'post on: five target switches')
  assert.equal(THREE.calls.setRenderTarget[THREE.calls.setRenderTarget.length - 1], null, 'last target is the screen')
  assert.deepEqual(on.post('pipeline'), { passes: 5, dof: 0, enabled: 1 })

  const off = rt.create({ appendChild() {} } as never, {
    ...cfg(),
    instancePath: '/b',
    post: { ...cfg().post, enabled: false }
  })
  const before = THREE.calls.setRenderTarget.length
  off.render()
  assert.equal(THREE.calls.setRenderTarget.length, before + 1, 'post off: only the screen target is set')
  assert.deepEqual(off.post('pipeline'), { passes: 1, dof: 0, enabled: 0 })
})

// 标准材质档的可选参数（清漆/透射/IOR/自发光/贴图槽）
test('UT-THREE-10 标准材质档：未登记可选 token 保持标准材质，登记后升级物理材质并接受受控贴图与自发光', () => {
  const plain = fakeWindow()
  const apiPlain = installThreeRuntime(plain.win as never).create({ appendChild() {} } as never, cfg())
  const base = apiPlain.material('color.accent') as { kind: string; params: Record<string, unknown> } | null
  assert.ok(base)
  assert.equal(base.kind, 'standard')
  assert.deepEqual(base.params, { color: '#55ccff', roughness: 0.55, metalness: 0.2 })

  const phys = fakeWindow()
  const api = installThreeRuntime(phys.win as never).create({ appendChild() {} } as never, {
    ...cfg(),
    tokens: { ...cfg().tokens, 'material.glow': '#ff8800' },
    material: { ...cfg().material, clearcoat: 0.8, transmission: 0.4, ior: 1.45 }
  })
  const m = api.material('color.accent', {
    map: { name: 'tex' },
    emissive: 'material.glow'
  }) as { kind: string; params: Record<string, unknown> } | null
  assert.ok(m)
  assert.equal(m.kind, 'physical')
  assert.equal(m.params.clearcoat, 0.8)
  assert.equal(m.params.transmission, 0.4)
  assert.equal(m.params.ior, 1.45)
  assert.deepEqual(m.params.map, { name: 'tex' })
  assert.equal((m.params.emissive as { hex: string }).hex, '#ff8800')
  // 未知自发光 token / 非受控贴图：拒绝，不回落
  assert.equal(api.material('color.accent', { emissive: 'color.nope' }), null)
  assert.equal(api.material('color.accent', { map: 'not-a-texture' as never }), null)
})

// 景深档整体可选、部分登记即失败
test('UT-THREE-06 threeConfigFor 景深档：三项全登记才生效，缺一项即 E_THREE_TOKEN_MISSING', () => {
  const full = threeConfigFor(
    themeTokens({ 'post.dof.aperture': '0.8', 'post.dof.focus': '6', 'post.dof.range': '3' }),
    { instancePath: '/a', width: 320, height: 240 }
  )
  assert.deepEqual(full.post.dof, { aperture: 0.8, focus: 6, range: 3 })
  assert.throws(
    () =>
      threeConfigFor(themeTokens({ 'post.dof.aperture': '0.8', 'post.dof.focus': '6' }), {
        instancePath: '/a',
        width: 320,
        height: 240
      }),
    /E_THREE_TOKEN_MISSING/
  )
})

test('受控着色按来源、类型、实例和时钟绑定，拒绝非法声明', () => {
  const { win } = fakeWindow()
  const api = installThreeRuntime(win as never).create({ appendChild() {} }, cfg())
  const shader = api.shader({
    fragment: 'void main(){gl_FragColor=vec4(1.0);}',
    uniforms: {
      uTint: { source: 'theme.token', key: 'color.accent', type: 'vec3' },
      uPhase: { source: 'clock.localFrame', scale: 0.5, type: 'float' },
      uLocal: { source: 'clock.localSeconds', type: 'float' },
      uFilm: { source: 'clock.filmSeconds', type: 'float' },
      uEye: { source: 'camera.position', type: 'vec3' }
    }
  }) as { params: { uniforms: Record<string, { value: unknown }> } }
  const u = shader.params.uniforms
  assert.equal((u.uTint!.value as { hex: string }).hex, '#55ccff')
  assert.equal(u.uEye!.value, (api.camera as { position: unknown }).position)
  for (const frame of [4.5, 0, 4.5]) {
    api.render(frame, frame + 12, 24)
    assert.deepEqual([u.uPhase!.value, u.uLocal!.value, u.uFilm!.value], [frame / 2, frame / 24, (frame + 12) / 24])
  }
  for (const source of [
    { token: 'color.accent' },
    { frame: 1 },
    3,
    { source: 'clock.localSeconds', type: 'float', scale: NaN },
    { source: 'theme.token', type: 'vec3', key: 'missing' },
    { source: 'theme.token', type: 'float', key: 'color.accent' },
    { source: 'pass.color', type: 'sampler2D', pass: 'missing' },
    { source: 'asset.texture', type: 'sampler2D', texture: {} }
  ])
    assert.throws(() => api.shader({ fragment: 'x', uniforms: { uInput: source as never } }), {
      code: 'E_SHADER_BINDING',
      message: /uInput/
    })
  assert.throws(
    () => api.shader({ fragment: 'x', uniforms: { tint: { source: 'clock.localFrame', type: 'float' } } }),
    /tint/
  )
  assert.throws(() => api.shader({ fragment: '' }), /fragment/)
  assert.throws(() => api.shader(null as never), /fragment/)
})

test('资源释放失败继续销毁其它目标，释放后不能重新绘制', () => {
  const { win, THREE, errors } = fakeWindow()
  let released = 0
  THREE.WebGLRenderTarget.prototype.dispose = () => {
    if (++released === 1) throw Error('dispose')
  }
  const api = installThreeRuntime(win as never).create({ appendChild() {} }, cfg())
  api.dispose()
  api.dispose()
  assert.equal(released, 3)
  assert.equal(errors.length, 1)
  assert.throws(() => api.render(1), /E_GRAPHICS_CONTEXT_LOST/)
})

// 景深档只在主题登记后创建深度纹理并生效
test('UT-THREE-09 景深档：未登记不建深度纹理，登记后建深度纹理且 post(dof) 返回登记值', () => {
  const plain = fakeWindow()
  const rtPlain = installThreeRuntime(plain.win as never)
  rtPlain.create({ appendChild() {} } as never, cfg())
  const firstPlain = plain.THREE.calls.targets[0] as { o: unknown }
  assert.equal(firstPlain.o, undefined, 'default tier must not allocate a depth texture')

  const withDof = fakeWindow()
  const rtDof = installThreeRuntime(withDof.win as never)
  const api = rtDof.create({ appendChild() {} } as never, {
    ...cfg(),
    post: { ...cfg().post, dof: { aperture: 0.7, focus: 5, range: 2 } }
  })
  const firstDof = withDof.THREE.calls.targets[0] as { o: { depthTexture?: unknown } }
  assert.ok(firstDof.o && firstDof.o.depthTexture, 'dof tier allocates a depth texture')
  assert.deepEqual(api.post('dof'), { aperture: 0.7, focus: 5, range: 2 })
  assert.deepEqual(api.post('pipeline'), { passes: 5, dof: 1, enabled: 1 })
})
