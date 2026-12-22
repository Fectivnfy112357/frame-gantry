import { build } from './world.mjs'
import shader from './shaders.ts'
import movement from './movement.ts'
const W = 1080,
  H = 1920
export default {
  async mount(el, ctx) {
    const T = ctx.three
    ctx.world.motion('swim', { partId: 'body', keys: movement.keys })
    ctx.world.bind('rider')
    el.aim = new T.Group()
    ctx.scene.add(el.aim)
    ctx.scene3d.bindings.point('look', el.aim)
    const world = build(ctx)
    const wind = ctx.scene3d.environment.wind({
      id: 'drift',
      seed: 417,
      min: [-800, -500, -500],
      max: [800, 500, 500],
      velocity: [0.78, 0, 0.23],
      wavelength: 70,
      periodSeconds: 5.2,
      bendPerSpeed: 0.01
    })
    const data = new Uint8Array(128 ** 3)
    let seed = 524
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      data[i] = seed >>> 24
    }
    const noise = new T.Data3DTexture(data, 128, 128, 128)
    noise.format = T.RedFormat
    noise.wrapS = noise.wrapT = noise.wrapR = T.RepeatWrapping
    noise.minFilter = noise.magFilter = T.LinearFilter
    noise.needsUpdate = true
    const target = (w, h, options = {}) =>
      new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, depthBuffer: false, ...options })
    const shadow = target(3072, 3072, { depthBuffer: true })
    const surface = target(W, H, { depthBuffer: true })
    const clouds = target(W / 2, H / 2)
    const lit = target(W, H)
    const uniforms = {
      planes: { value: new T.Vector2() },
      grain: { value: noise },
      moonMap: { value: shadow.texture },
      scene: { value: surface.texture },
      air: { value: clouds.texture },
      composite: { value: lit.texture },
      res: { value: new T.Vector2(W, H) },
      offsetPx: { value: new T.Vector2() },
      bones: { value: movement.samples[0].bones.map(() => new T.Matrix4()) }
    }
    for (const name of ['eye', 'fw', 'rt', 'up', 'breath', 'drift', 'gust']) uniforms[name] = { value: new T.Vector3() }
    for (const name of ['lens', 'tm', 'age', 'clockSec', 'travel', 'heave', 'blow', 'veil'])
      uniforms[name] = { value: 0 }
    const pre =
      'precision highp float;precision highp int;precision highp sampler2D;precision highp sampler3D;\n' +
      shader['common.glsl'] +
      '\n'
    const dummy = (n) =>
      new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array(3 * n), 3))
    const triangle = dummy(3)
    function pass(v, f, g = triangle, scene = new T.Scene()) {
      const dust = v === 'dust'
      const material = new T.RawShaderMaterial({
        vertexShader: pre + shader[v + '.vert'],
        fragmentShader: pre + shader[f + '.frag'],
        uniforms,
        glslVersion: T.GLSL3,
        side: T.DoubleSide,
        depthTest: f === 'grade',
        depthWrite: f === 'grade',
        transparent: dust
      })
      const mesh = dust ? new T.Points(g, material) : new T.Mesh(g, material)
      mesh.frustumCulled = false
      scene.add(mesh)
      return { mesh, scene }
    }
    const moon = new T.ShaderMaterial({
      vertexShader: pre + shader['shadow.vert'],
      fragmentShader: pre + shader['shadow.frag'],
      side: T.DoubleSide,
      uniforms,
      glslVersion: T.GLSL3
    })
    const key = new T.DirectionalLight(new T.Color(0.69, 0.86, 1), 3.12)
    key.position.set(0.414, 0.342, -0.843)
    world.scene.add(
      key,
      new T.HemisphereLight(new T.Color(0.142, 0.255, 0.454), new T.Color(0.009, 0.026, 0.048), 2.63)
    )
    // 保留引擎物理材质的直接光、间接光和 BRDF。实例颜色通道携带纹理参数。
    for (const { mesh, m, fallback } of world.batches) {
      const metal = m === 3 || m === 12
      const { material } = await ctx.scene3d.finish(mesh, 0, {
        base: {
          kind: 'metal',
          color: { key: 'color.text', as: 'srgb' },
          roughness: { key: metal || m >= 20 || m === 11 ? 'material.roughness' : 'material.matte', as: 'number' },
          metalness: { key: metal ? 'material.metalness' : 'material.dielectric', as: 'number' }
        }
      })
      material.side = T.DoubleSide
      material.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, uniforms, { surfaceId: { value: m }, instanceData: { value: fallback } })
        s.vertexShader =
          pre +
          shader['world.vert'] +
          '\n' +
          s.vertexShader.replace(
            '#include <project_vertex>',
            `
          vec4 placed=vec4(transformed,1.);
          #ifdef USE_BATCHING
            placed=batchingMatrix*placed;
          #endif
          #ifdef USE_INSTANCING
            placed=instanceMatrix*placed;
          #endif
          #if defined(USE_INSTANCING_COLOR) || defined(USE_BATCHING_COLOR)
            info=vec4(surfaceId,vColor.rgb);
          #else
            info=vec4(surfaceId,instanceData);
          #endif
          local=(modelMatrix*placed).xyz;
          world=local;
          N=normalize(transformedNormal*mat3(viewMatrix));
          deform(world,N,local,info);
          vNormal=mat3(viewMatrix)*N;
          vec4 mvPosition=viewMatrix*vec4(world+vec3(travel,heave,0.),1.);
          gl_Position=projectionMatrix*mvPosition;`
          )
        s.fragmentShader =
          pre +
          shader['surface.frag'] +
          '\n' +
          s.fragmentShader
            .replace(
              '#include <color_fragment>',
              `
            vec3 tint,surfaceNormal;float shade;
            vec4 painted=paintSurface(tint,shade,surfaceNormal);
            diffuseColor.rgb*=tint;`
            )
            .replace('#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*surfaceNormal);')
            .split('#include <opaque_fragment>')[0] +
          'gl_FragColor=vec4(outgoingLight*shade+painted.rgb,painted.a);}'
      }
    }
    const air = pass('screen', 'cloud'),
      light = pass('screen', 'light'),
      dust = pass('dust', 'dust', dummy(34100))
    const finish = pass('screen', 'grade', triangle, ctx.scene)
    let cached = false
    finish.mesh.onBeforeRender = (renderer, scene, camera) => {
      const u = uniforms,
        t = u.tm.value
      u.planes.value.set(camera.near, camera.far)
      u.eye.value.copy(camera.position)
      u.eye.value.x -= u.travel.value
      u.rt.value.setFromMatrixColumn(camera.matrixWorld, 0)
      u.up.value.setFromMatrixColumn(camera.matrixWorld, 1)
      u.fw.value.setFromMatrixColumn(camera.matrixWorld, 2).negate()
      u.lens.value = 1 / camera.projectionMatrix.elements[5]
      const saved = renderer.getRenderTarget(),
        auto = renderer.autoClear,
        color = renderer.getClearColor(new T.Color()),
        alpha = renderer.getClearAlpha()
      renderer.autoClear = false
      function draw(layer, target, clear = true) {
        renderer.setRenderTarget(target)
        if (clear) renderer.clear()
        renderer.render(layer.scene, camera)
      }
      try {
        world.scene.visible = true
        if (!cached) {
          world.body.visible = false
          world.scene.overrideMaterial = moon
          renderer.setClearColor(0xffffff, 1)
          draw(world, shadow)
          world.scene.overrideMaterial = null
          cached = true
        }
        renderer.setClearColor(0, 0)
        world.body.visible = t >= 4.7
        draw(world, surface)
        draw(air, clouds)
        draw(light, lit)
        if (t < 6.25 && u.veil.value < 0.4) {
          dust.mesh.geometry.setDrawRange(0, t > 1.72 && t < 5.05 ? 34100 : 3000)
          draw(dust, lit, false)
        }
      } finally {
        world.scene.visible = false
        renderer.setRenderTarget(saved)
        renderer.autoClear = auto
        renderer.setClearColor(color, alpha)
      }
    }
    el.update = (clock, position) => {
      const m = movement.samples[clock.localFrame]
      const [travel, heave] = position
      el.aim.position.set(m.pan + travel, m.look + heave, 0)
      const root = new T.Matrix4().makeTranslation(...position)
      const source = ctx.scene3d.geom.attachAt(
        { localPosition: [-118, -62, 0], localNormal: [0, 1, 0], localForward: [-1, 0, 0] },
        () => root.elements,
        m.time
      )
      uniforms.breath.value.fromArray(source.position)
      uniforms.breath.value.x -= travel
      for (const [k, value] of Object.entries({
        tm: m.t,
        travel,
        heave,
        age: m.age,
        blow: m.blow,
        veil: m.veil,
        clockSec: m.time
      }))
        uniforms[k].value = value
      uniforms.drift.value.fromArray(wind.exposureAt([0, 5, 6], -1, m.t))
      uniforms.gust.value.fromArray(wind.sampleAt(source.position, m.time))
      m.bones.forEach((a, i) => uniforms.bones.value[i].fromArray(a))
    }
  },
  drawAt({ el, clock, world }) {
    el.update(clock, world.read('rider')[0].position)
  }
}
