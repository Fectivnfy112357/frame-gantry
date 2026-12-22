import test from 'node:test'
import * as T from 'three'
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
  class OrthographicCamera {
    constructor(..._a: number[]) {}
  }
  class Renderer {
    static last: Renderer | null = null
    shadowMap: Record<string, unknown> = {}
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    getClearColor() {
      return new T.Color()
    }
    getClearAlpha() {
      return 0
    }
    info = { render: { calls: 0, triangles: 0, lines: 0 } }
    target: unknown
    renderBufferDirect(_view: unknown, _scene: unknown, _geo: unknown, _mat: unknown, _obj: unknown, _group: unknown) {
      this.info.render.calls++
      this.info.render.triangles++
    }
    getRenderTarget() {
      return this.target
    }
    setRenderTarget(t: unknown) {
      calls.setRenderTarget.push(t)
      this.target = t
    }
    render(scene: unknown, view: unknown) {
      calls.render++
      for (const object of (scene as { children?: any[] }).children ?? [])
        if (object.isMesh === true) this.renderBufferDirect(view, scene, object.geometry, object.material, object, null)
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
    addEventListener() {}
    removeEventListener() {}
    children: unknown[] = []
    background: unknown = null
    add(o: unknown) {
      this.children.push(o)
    }
    traverse(visit: (item: unknown) => void) {
      visit(this)
      for (const child of this.children) visit(child)
    }
    traverseVisible(visit: (item: unknown) => void) {
      this.traverse(visit)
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
    PerspectiveCamera: T.PerspectiveCamera,
    Object3D: T.Object3D,
    Material: T.Material,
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
    TextureLoader: class {
      load(url: string, ready: (texture: unknown) => void) {
        ready({ name: url })
      }
    },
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

test('上下文丢失或主阶段附件不完整时明确拒绝，修复后另建实例重新检查尺寸', () => {
  for (const width of [320, 640]) {
    const { win, THREE } = fakeWindow()
    let lost = false,
      complete = false
    Object.assign(THREE.WebGLRenderer.prototype, {
      getContext: () => ({
        getExtension: () => null,
        getParameter: () => '',
        isContextLost: () => lost,
        FRAMEBUFFER_COMPLETE: 2,
        checkFramebufferStatus: () => (complete ? 2 : 1)
      })
    })
    const api = installThreeRuntime(win as never).create({ appendChild() {} }, { ...cfg(), width })
    assert.equal(THREE.calls.targets.length, 0)
    assert.throws(() => api.render(0), { code: 'E_GRAPHICS_FRAMEBUFFER' })
    assert.equal(THREE.calls.targets[0]!.w, width)
    assert.equal(THREE.calls.setRenderTarget.at(-1), null)
    complete = true
    api.render(1)
    lost = true
    assert.throws(() => api.render(2), /E_GRAPHICS_CONTEXT_LOST/)
    assert.equal(win.__renderSdk.renderCounts[cfg().instancePath], 1)
    api.dispose()
  }
})

test('vector textures reject the renderer size limit before opening a backing canvas', async () => {
  const { win, THREE } = fakeWindow()
  const maxSize = 0x0d33
  Object.assign(THREE.WebGLRenderer.prototype, {
    getContext: () => ({
      getExtension: () => null,
      MAX_TEXTURE_SIZE: maxSize,
      getParameter: (key: number) => (key === maxSize ? 8 : ''),
      isContextLost: () => false
    })
  })
  const api = installThreeRuntime(win as never).create({ appendChild() {} }, cfg())
  try {
    await assert.rejects(api.vectorLayer({ width: 4, height: 9, atoms: [] }), /E_VECTOR_SURFACE_SIZE.*4x9/)
  } finally {
    api.dispose()
  }
})

test('按效果需求分配主视角深度，景深和接触遮蔽共享一份，直渲不分配', () => {
  for (const enabled of [true, false])
    for (const occlusion of [0, 0.5])
      for (const dof of [null, { aperture: 0.1, focus: 8, range: 2 }]) {
        const { win, THREE } = fakeWindow()
        const api = installThreeRuntime(win as never).create(
          { appendChild() {} },
          { ...cfg(), post: { ...cfg().post, enabled, dof, occlusion } }
        )
        assert.equal(THREE.calls.targets.length, 0)
        api.render()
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

test('a directional studio source must have an authored world direction before drawing', () => {
  const { win, THREE } = fakeWindow()
  Object.assign(THREE, { DirectionalLight: T.DirectionalLight, Vector3: T.Vector3 })
  const api = installThreeRuntime(win as never).create({ appendChild() {} }, cfg())
  const source = api.light('key')
  assert.throws(() => api.render(), /E_DOMAIN_LIGHT_DIRECTION: \/seg\/shot\/three\/key/)
  assert.equal(THREE.calls.render, 0)
  // A valid author direction can point exactly along any nondegenerate axis.
  source.position.set(0, 1, 0)
  api.render()
  assert.ok(THREE.calls.render > 0)
  source.target.position.set(0, 1, 0)
  assert.throws(() => api.render(), /E_DOMAIN_LIGHT_DIRECTION/)
  api.dispose()
})

test('host teardown releases detached retained resources but not resources already explicitly retired', () => {
  const { win } = fakeWindow()
  const api = installThreeRuntime(win as never).create({ appendChild() {} }, cfg())
  const detached = new T.BufferGeometry()
  const retired = new T.BufferGeometry()
  let detachedReleases = 0
  let retiredReleases = 0
  detached.addEventListener('dispose', () => detachedReleases++)
  retired.addEventListener('dispose', () => retiredReleases++)
  api.retainResource(detached)
  api.retainResource(detached)
  api.retainResource(retired)
  retired.dispose()
  api.dispose()
  assert.equal(detachedReleases, 1)
  assert.equal(retiredReleases, 1)
})

// 每帧恰好一次场景 render（DET-007 的运行时根因）+ 多趟后处理
test('UT-THREE-04 无发光源时只绘制场景与合成，并且不分配泛光目标', () => {
  const { win, THREE } = fakeWindow()
  const rt = installThreeRuntime(win as never)
  const api = rt.create({ appendChild() {} } as never, cfg())
  // 传相对帧号：颗粒/帧号派生 uniform 必须由帧号决定（否则独立 seek 会与顺序渲染分叉）
  for (let f = 0; f < 5; f++) api.render(f)
  assert.equal(THREE.calls.sceneRenders, 5, 'one scene render per frame')
  assert.equal(THREE.calls.render, 10, 'two passes per frame without a radiance source')
  assert.equal(THREE.calls.targets.length, 1, 'only the main target is allocated')
  assert.equal(win.__renderSdk.renderCounts['/seg/shot/three'], 5)
  assert.equal(win.__renderSdk.drawCounts['/seg/shot/three'] ?? 0, 0, 'adapter never fabricates draw counts')
})

// post 关闭时直渲屏幕；开启时走多趟链，屏幕始终是最后一次目标
test('UT-THREE-05 post 开关决定是否走多趟链，且屏幕始终是最后一次渲染目标', () => {
  const { win, THREE } = fakeWindow()
  const rt = installThreeRuntime(win as never)
  const on = rt.create({ appendChild() {} } as never, cfg())
  on.render()
  assert.equal(THREE.calls.setRenderTarget.length, 2, 'post on without a source: main and screen')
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

test('shot gain and scene LUT share a single applied write on the existing scene composite', () => {
  for (const withLut of [false, true]) {
    const { win, THREE } = fakeWindow()
    Object.assign(THREE, {
      DataTexture: T.DataTexture,
      RGBAFormat: T.RGBAFormat,
      NearestFilter: T.NearestFilter
    })
    const api = installThreeRuntime(win as never).create(
      { appendChild() {} },
      {
        ...cfg(),
        ...(withLut ? { grade: { dim: 2, entries: new Uint8Array(24) } } : {})
      }
    )
    const installedGains: number[] = []
    const renderer = api.renderer as NonNullable<typeof THREE.WebGLRenderer.last>
    const actualRender = renderer.render.bind(renderer)
    let failSubmission = false
    renderer.render = (scene: any, view: unknown) => {
      const uniform = scene.children[0]?.mat?.params?.uniforms?.uSceneExposureGain
      if (uniform) {
        installedGains.push(uniform.value)
        if (failSubmission) throw new Error('screen draw failed')
      }
      actualRender(scene, view)
    }
    const exposure = { from: 4, end: 6, gain: 3 }
    api.lockView(undefined, false, exposure)
    assert.equal(api.sceneExposureWrite(), undefined)
    api.render(0.5, 4.5, 24)
    assert.deepEqual(installedGains, [3], 'exposure is consumed on the sole final draw, not a preliminary target')
    assert.deepEqual(api.sceneExposureWrite(), { ...exposure, frame: 4.5 })
    assert.equal(api.colorWrite()?.applied ?? false, withLut)
    if (withLut) assert.equal(api.colorWrite()!.id, cfg().instancePath + '/scene-lut')
    failSubmission = true
    assert.throws(() => api.render(1, 5, 24), /screen draw failed/)
    assert.equal(api.sceneExposureWrite(), undefined)
    assert.equal(api.colorWrite(), undefined)
    failSubmission = false
    api.lockView(undefined, false)
    api.render(2, 6, 24)
    assert.deepEqual(installedGains, [3, 3, 1])
    assert.equal(api.sceneExposureWrite(), undefined)
    assert.equal(api.colorWrite()?.applied ?? false, withLut)
    api.dispose()
  }
})

// 标准材质档的可选参数（清漆/透射/IOR/自发光/贴图槽）
test('UT-THREE-10 标准材质档：未登记可选 token 保持标准材质，登记后升级物理材质并接受受控贴图与自发光', async () => {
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
  const tex = await api.loadTexture('tex', 'albedo')
  const m = api.material('color.accent', {
    map: tex,
    emissive: 'material.glow'
  }) as { kind: string; params: Record<string, unknown> } | null
  assert.ok(m)
  assert.equal(m.kind, 'physical')
  assert.equal(m.params.clearcoat, 0.8)
  assert.equal(m.params.transmission, 0.4)
  assert.equal(m.params.ior, 1.45)
  assert.equal(m.params.map, tex)
  assert.equal(apiPlain.material('color.accent', { map: tex }), null)
  assert.equal(api.material('color.accent', { map: await api.loadTexture('n', 'normal') }), null)
  assert.throws(() => api.loadTexture('tex', 'bad' as never), /E_TEXTURE_ROLE/)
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
  paintSource(api)
  api.render(0)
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
  const plainApi = rtPlain.create({ appendChild() {} } as never, cfg())
  assert.equal(plain.THREE.calls.targets.length, 0)
  plainApi.render()
  const firstPlain = plain.THREE.calls.targets[0] as { o: unknown }
  assert.equal(firstPlain.o, undefined, 'default tier must not allocate a depth texture')

  const withDof = fakeWindow()
  const rtDof = installThreeRuntime(withDof.win as never)
  const api = rtDof.create({ appendChild() {} } as never, {
    ...cfg(),
    post: { ...cfg().post, dof: { aperture: 0.7, focus: 5, range: 2 } }
  })
  assert.equal(withDof.THREE.calls.targets.length, 0)
  api.render()
  const firstDof = withDof.THREE.calls.targets[0] as { o: { depthTexture?: unknown } }
  assert.ok(firstDof.o && firstDof.o.depthTexture, 'dof tier allocates a depth texture')
  assert.deepEqual(api.post('dof'), { aperture: 0.7, focus: 5, range: 2 })
  assert.deepEqual(api.post('pipeline'), { passes: 5, dof: 1, enabled: 1 })
})

test('关泛光时仅保留主目标和合成，深度只按实际使用分配，异常恢复屏幕目标', () => {
  for (const occlusion of [0, 0.4]) {
    const { win, THREE } = fakeWindow()
    const api = installThreeRuntime(win as never).create(
      { appendChild() {} },
      {
        ...cfg(),
        post: {
          ...cfg().post,
          bloom: { strength: 0, threshold: 1 },
          occlusion,
          dof: { aperture: 0, focus: 1, range: 1 }
        }
      }
    )
    assert.equal(THREE.calls.targets.length, 0)
    api.render(0)
    assert.equal(THREE.calls.targets.length, 1)
    assert.equal(!!(THREE.calls.targets[0]!.o as any)?.depthTexture, !!occlusion)
    assert.deepEqual(api.post('pipeline'), { passes: 2, dof: 0, enabled: 1 })
    assert.equal(THREE.calls.render, 2)
    ;(api.renderer as any).render = () => {
      throw Error('draw failed')
    }
    assert.throws(() => api.render(1), /draw failed/)
    assert.equal(THREE.calls.setRenderTarget.at(-1), null)
    assert.equal(win.__renderSdk.renderCounts[cfg().instancePath], 1)
  }
})

test('同组读取共用浮点纹理，按实体 ID 和世界变换生成，空组、隐藏、释放和跨实例引用可区分', () => {
  const { win } = fakeWindow()
  Object.assign(win.THREE, {
    Scene: T.Scene,
    Mesh: T.Mesh,
    PlaneGeometry: T.PlaneGeometry,
    DataTexture: T.DataTexture,
    FloatType: T.FloatType,
    ShaderMaterial: T.ShaderMaterial
  })
  const api = installThreeRuntime(win as never).create({ appendChild() {} }, cfg())
  const scene = api.scene as InstanceType<typeof T.Scene>
  const a = new T.Object3D(),
    b = new T.Object3D(),
    parent = new T.Group()
  scene.add(parent, b)
  parent.add(a)
  parent.position.x = 4
  a.position.set(1, 2, 3)
  api.entityGroup({
    id: 'group',
    entities: [
      { id: 'b', object: b },
      { id: 'a', object: a }
    ]
  })
  api.entityGroup({ id: 'empty', entities: [] })
  assert.throws(() => api.entityGroup({ id: 'group', entities: [] }), /duplicate group/)
  assert.throws(
    () =>
      api.entityGroup({
        id: 'repeat',
        entities: [
          { id: 'a', object: a },
          { id: 'a', object: b }
        ]
      }),
    /duplicate entity/
  )
  const shader = (group: string) =>
    api.shader({
      fragment: 'void main(){}',
      uniforms: { uActors: { source: 'entity.data', type: 'sampler2D', group } }
    }) as InstanceType<typeof T.ShaderMaterial>
  assert.throws(() => shader('missing'), /uActors.*missing/)
  const one = shader('group'),
    two = shader('group'),
    empty = shader('empty')
  assert.throws(() => one.uniforms.uActors!.value, { code: 'E_SHADER_BINDING' })
  const renderer = api.renderer as { render(scene: unknown, camera: unknown): void }
  const original = renderer.render
  let drawn: { tex: any; second: any; empty: any } | undefined
  renderer.render = function (scene, camera) {
    if (scene === api.scene && camera === api.camera) {
      drawn = {
        tex: one.uniforms.uActors!.value,
        second: two.uniforms.uActors!.value,
        empty: empty.uniforms.uActors!.value
      }
    }
    original.call(this, scene, camera)
  }
  api.render(1)
  assert.ok(drawn)
  const { tex, second, empty: emptyTex } = drawn
  assert.equal(tex, second)
  const version = tex.version
  assert.deepEqual([...tex.image.data], [5, 2, 3, 1, 0, 0, 0, 1])
  assert.deepEqual([...emptyTex.image.data], [0, 0, 0, 0])
  parent.visible = false
  a.position.x = 2
  api.render(0.5)
  assert.equal(drawn.tex, tex)
  assert.equal(tex.version, version + 1)
  assert.deepEqual([...tex.image.data], [6, 2, 3, 0, 0, 0, 0, 1])
  renderer.render = original
  a.position.x = Infinity
  assert.throws(() => api.render(1, 44), /invalid world position at frame 44/)
  let disposed = 0
  tex.addEventListener('dispose', () => disposed++)
  one.dispose()
  assert.equal(disposed, 0)
  two.dispose()
  assert.equal(disposed, 1)
  api.render(3)
  new T.Scene().add(b)
  shader('group')
  a.position.x = 0
  assert.throws(() => api.render(4, 40), /group b outside instance scene at frame 40/)
  api.dispose()
  assert.equal(disposed, 1)
  assert.throws(() => shader('empty'), /CONTEXT_LOST/)
})

test('异步上传准备失败结束就绪等待，卸载后同源的新实例独立加载', async () => {
  const { win } = fakeWindow()
  let loaded!: (tex: unknown) => void
  Object.assign(win.THREE, {
    TextureLoader: class {
      load(_url: string, fn: (t: unknown) => void) {
        loaded = fn
      }
    }
  })
  const runtime = installThreeRuntime(win as never)
  const first = runtime.create({ appendChild() {} }, cfg())
  const ready = first.loadTexture('mark')
  const reason = Error('upload failed')
  let releases = 0
  loaded({
    set needsUpdate(_value: boolean) {
      throw reason
    },
    dispose() {
      releases++
    }
  })
  await assert.rejects(ready, (error) => error instanceof Error && error.cause === reason)
  first.dispose()
  first.dispose()
  assert.equal(releases, 1)
  const next = runtime.create({ appendChild() {} }, cfg())
  const retry = next.loadTexture('mark')
  const texture = {
    dispose() {
      releases++
    }
  }
  loaded(texture)
  assert.equal(await retry, texture)
  next.dispose()
  assert.equal(releases, 2)
})

test('实例释放后晚到的贴图被回收，不能写回材质或进入后续实例', async () => {
  const { win } = fakeWindow()
  let loaded!: (tex: unknown) => void
  Object.assign(win.THREE, {
    TextureLoader: class {
      load(_url: string, fn: (t: unknown) => void) {
        loaded = fn
      }
    }
  })
  const api = installThreeRuntime(win as never).create({ appendChild() {} }, cfg())
  const pending = api.loadTexture('late', 'albedo')
  api.dispose()
  let released = 0
  loaded({
    dispose() {
      released++
    }
  })
  await assert.rejects(pending, /context disposed/)
  assert.equal(released, 1)
})

test('主画面多采样同时核对深度和颜色能力，场景共享几何只释放一次', () => {
  const { win, THREE } = fakeWindow()
  Object.assign(win.THREE, { Scene: T.Scene })
  Object.assign(THREE.WebGLRenderer.prototype, {
    getContext: () => ({
      getExtension: () => null,
      getParameter: () => '',
      isContextLost: () => false,
      RGBA16F: 1,
      DEPTH_COMPONENT24: 2,
      getInternalformatParameter: (_: number, format: number) => (format === 1 ? [2, 4] : [4])
    })
  })
  const api = installThreeRuntime(win as never).create({ appendChild() {} }, cfg())
  assert.throws(() => api.multisample(2), /E_SCENE_MSAA/)
  assert.throws(() => api.multisample(8), /E_SCENE_MSAA/)
  api.multisample(4)
  assert.throws(() => api.multisample(4), /E_SCENE_MSAA/)
  const scene = api.scene as InstanceType<typeof T.Scene>
  const g = new T.BoxGeometry(),
    m = new T.MeshStandardMaterial()
  let released = 0
  g.addEventListener('dispose', () => released++)
  m.addEventListener('dispose', () => released++)
  scene.add(new T.Mesh(g, m), new T.Mesh(g, m))
  api.dispose()
  api.dispose()
  assert.equal(released, 2)
})

function paintSource(api: ReturnType<ReturnType<typeof installThreeRuntime>['create']>) {
  // CPU-held Three material; this allocation test does not assert GPU pixels.
  ;(api.scene as InstanceType<typeof T.Scene>).add(
    new T.Mesh(new T.PlaneGeometry(), new T.MeshStandardMaterial({ emissive: 0xffffff }))
  )
}

test('后处理目标按实际帧惰性分配，尺寸独立，重复定位复用本实例目标', () => {
  const { win, THREE } = fakeWindow()
  const rt = installThreeRuntime(win as never)
  const left = rt.create({ appendChild() {} }, { ...cfg(), instancePath: '/left', width: 15, height: 11 })
  const right = rt.create({ appendChild() {} }, { ...cfg(), instancePath: '/right', width: 29, height: 17 })
  paintSource(left)
  paintSource(right)
  const dropped: unknown[] = []
  THREE.WebGLRenderTarget.prototype.dispose = function () {
    dropped.push(this)
  }
  assert.equal(THREE.calls.targets.length, 0)
  left.render(3.25, 6.25, 30)
  const [main, bloomA, bloomB] = THREE.calls.setRenderTarget
  assert.deepEqual(THREE.calls.setRenderTarget, [main, bloomA, bloomB, bloomA, null])
  assert.deepEqual(
    THREE.calls.targets.map(({ w, h }) => [w, h]),
    [
      [15, 11],
      [7, 5],
      [7, 5]
    ]
  )
  right.render(0)
  const [otherMain, otherA, otherB] = THREE.calls.setRenderTarget.slice(5)
  assert.notEqual(otherMain, main)
  assert.deepEqual(
    THREE.calls.targets.slice(3).map(({ w, h }) => [w, h]),
    [
      [29, 17],
      [14, 8],
      [14, 8]
    ]
  )
  left.dispose()
  assert.deepEqual(new Set(dropped), new Set([main, bloomA, bloomB]))
  right.render(3.25, 6.25, 30)
  right.render(3.25, 6.25, 30)
  assert.deepEqual(THREE.calls.setRenderTarget.slice(-10), [
    otherMain,
    otherA,
    otherB,
    otherA,
    null,
    otherMain,
    otherA,
    otherB,
    otherA,
    null
  ])
  assert.equal(THREE.calls.targets.length, 6)
  right.dispose()
  assert.equal(new Set(dropped).size, 6)
  assert.equal(dropped.length, 6)
})

test('a host track does not inherit crop, lens or layers from a component draft or an earlier draft-only seek', () => {
  const { win } = fakeWindow()
  const config = cfg()
  const api = installThreeRuntime(win as never).create({ appendChild() {} }, config)
  const draft = api.componentCamera as InstanceType<typeof T.PerspectiveCamera>
  const track = {
    position: [0, 0, 6] as [number, number, number],
    target: [0, 0, 0] as [number, number, number],
    fov: 51
  }
  api.lockView(track)
  const baseline = (api.camera as InstanceType<typeof T.PerspectiveCamera>).projectionMatrix.toArray()
  const baselineView = (api.camera as InstanceType<typeof T.PerspectiveCamera>).matrixWorld.toArray()
  draft.zoom = 2
  draft.near = config.camera.near * 2
  draft.layers.set(7)
  draft.up.set(1, 0, 0)
  draft.setViewOffset(640, 480, 80, 40, 480, 360)
  api.lockView()
  assert.equal(
    (api.camera as InstanceType<typeof T.PerspectiveCamera>).zoom,
    2,
    'untracked custom lens remains the live draft'
  )
  api.lockView(track)
  const final = api.camera as InstanceType<typeof T.PerspectiveCamera>
  assert.deepEqual(final.projectionMatrix.toArray(), baseline)
  assert.deepEqual(final.matrixWorld.toArray(), baselineView)
  assert.equal(final.layers.mask, 1)
  api.dispose()
})
