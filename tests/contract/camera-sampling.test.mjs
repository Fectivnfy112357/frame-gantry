import assert from 'node:assert/strict'
import { test } from 'node:test'
import { homedir } from 'node:os'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { threeConfigFor } from '@framegantry/compiler'
import { findCaptureBrowser } from '@framegantry/runtime'
import { createSceneSampler } from '../../packages/engine/compiler/src/adapters/scene-sampling.ts'

const tokens = {
  'camera.orthographic.height': '4',
  'camera.fov': '40',
  'camera.near': '0.1',
  'camera.far': '24',
  'color.surface': '#000000',
  'material.metalness': '0',
  'material.roughness': '1',
  'light.shadow.softness': '0',
  'post.bloom.threshold': '0',
  'post.bloom.strength': '0',
  'post.grain.amount': '0',
  'post.vignette': '0',
  ...Object.fromEntries(
    ['key', 'fill', 'ambient'].flatMap((k) => [
      ['light.' + k + '.color', '#ffffff'],
      ['light.' + k + '.intensity', '1']
    ])
  )
}
function config(extra = {}, width = 127, height = 95) {
  return threeConfigFor({ tokens: { ...tokens, ...extra } }, { width, height, instancePath: '/sample' })
}
const glass = {
  'post.glass.x': '12',
  'post.glass.y': '25',
  'post.glass.width': '48',
  'post.glass.height': '36',
  'post.glass.dx': '6',
  'post.glass.dy': '0',
  'post.glass.downsample': '2',
  'post.glass.radius': '8'
}

test('主相机与后期只接受具备几何、采样轴和缓存预算的配置', () => {
  for (const bad of [
    { 'camera.orthographic.height': '0' },
    { 'sampling.count': '1.5', 'sampling.pixel': '1' },
    { 'sampling.count': '2049', 'sampling.pixel': '1' },
    { 'sampling.count': '3' },
    { 'sampling.occlusion': '30', 'sampling.count': '3' },
    { 'post.occlusion.radius': '1' },
    { 'post.glass.width': '100' },
    { ...glass, 'post.glass.x': '92' },
    { ...glass, 'post.glass.downsample': '3' },
    { ...glass, 'sampling.maxScratchBytes': String(64 * 48 * 16 - 1) }
  ])
    assert.throws(() => config(bad), { code: 'E_THREE_TOKEN_MISSING' })
  assert.equal(config({ ...glass, 'sampling.maxScratchBytes': String(64 * 48 * 16) }).post.glass.radius, 8)
  const sampler = createSceneSampler(config({ 'post.occlusion.radius': '1', 'post.occlusion.strength': '1' }), {
    pass: () => ({})
  })
  assert.throws(() => sampler.render({ width: 127, height: 95, texture: {} }), /missing sample depth/)
  const lensSampler = createSceneSampler(config({ 'sampling.sun': '1', 'sampling.count': '2' }), {
    pass: () => ({}),
    lens: { near: 2, far: 3, cocScale: 1, limit: 1 }
  })
  const target = { width: 127, height: 95, texture: {} }
  assert.throws(() => lensSampler.render(target), /missing sample depth/)
  assert.throws(() => lensSampler.render({ ...target, depthTexture: {} }, {}), /projection/)
})

async function withPage(check) {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
     import * as T from 'three'
     import {FullScreenQuad} from 'three/examples/jsm/postprocessing/Pass.js'
     import {installThreeRuntime} from './packages/engine/compiler/src/adapters/three-page.ts'
     import {projectScreenPoint} from './packages/engine/scene3d/src/camera/projection.ts'
     import {mountedParticles} from './packages/engine/scene3d/src/environment/ballistic.ts'
     import {cameraDof} from './packages/engine/authoring/src/motion/camera.ts'
     window.testHost={T,FullScreenQuad,projectScreenPoint,mountedParticles,cameraDof,runtime:installThreeRuntime({document,console,THREE:T})}
   `
    },
    bundle: true,
    write: false,
    platform: 'browser'
  })
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    await page.addScriptTag({ content: outputFiles[0].text })
    await check(page)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

test('空间遮蔽与主题或轨道景深逐样本结合，颜色不依赖最后一次深度', async () => {
  const ao = { 'post.occlusion.strength': '1', 'post.occlusion.radius': '1.25' }
  const lens = { 'post.dof.aperture': '1', 'post.dof.focus': '4', 'post.dof.range': '0.1' }
  const sun = { 'sampling.sun': '10', 'sampling.count': '2' }
  const bytes = String(127 * 95 * 8 * 3)
  assert.throws(
    () => config({ ...ao, ...lens, ...sun, 'sampling.maxScratchBytes': String(Number(bytes) - 1) }),
    /maxScratchBytes/
  )
  const cfg = (opts) => {
    const c = config(opts)
    delete c.camera.orthographicHeight
    return c
  }
  const configs = {
    both: cfg({ ...ao, ...lens, ...sun, 'sampling.maxScratchBytes': bytes }),
    ao: cfg({ ...ao, ...sun }),
    lens: cfg({ ...sun, ...lens }),
    one: cfg({ ...ao, ...lens }),
    glass: cfg({ ...glass, ...lens }),
    legacy: cfg({ ...lens, ...sun, 'post.occlusion.strength': '1' }),
    ortho: config({ ...lens, ...sun })
  }
  await withPage(async (page) => {
    const r = await page.evaluate((configs) => {
      const { T, runtime, cameraDof } = window.testHost
      const tr = (start, end = start) => [
        { frame: 0, value: start, ease: 'linear' },
        { frame: 2, value: end, ease: 'linear' }
      ]
      const ref = (id) => ({ id, instance: '/sample', kind: 'point' })
      const effects = {
        limits: { residentBytes: 1048576, scratchBytes: 1048576, indices: 100, vertices: 100, points: 20 },
        lamps: [],
        cuts: [],
        views: [
          {
            instance: '/sample',
            span: [0, 2],
            aim: ref('back'),
            move: { kind: 'dolly', axis: [0, 0, 1], distance: tr(6) },
            lens: { kind: 'fov', verticalDeg: tr(40) },
            focus: { from: ref('center'), to: ref('back'), mix: tr(0, 1), range: 0.2, aperture: 40 }
          }
        ]
      }
      const track = {
        position: [0, 0, 6],
        target: [0, 0, 0],
        fov: 40,
        depthOfField: { near: 3.9, far: 4.1, cocScale: 10 }
      }
      function frame(cfg, tracked = false) {
        const api = runtime.create(document.body, cfg, tracked ? [track] : null)
        api.light('key').position.set(1, 1, 4)
        const back = new T.Mesh(new T.PlaneGeometry(10, 10), new T.MeshBasicMaterial({ color: 0xffffff }))
        const front = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ color: 0x0000ff }))
        api.scene.add(back, front)
        back.visible = !cfg.captureAlpha
        if (cfg.effects) {
          api.optics.bindings.point('center', back, [0, 0, 2])
          api.optics.bindings.point('back', back)
          api.optics.seal(cameraDof)
        }
        const paint = api.renderer.render.bind(api.renderer)
        let count, reverse
        api.renderer.render = (s, v) => {
          // 模拟两个子视图看到不同深度。同一组输入交换顺序，误读末次深度会改变边界。
          if (s === api.scene) front.position.z = (count++ + reverse) % 2 === 0 ? 2 : 0.44
          paint(s, v)
        }
        function read(order, absolute = 0) {
          count = 0
          reverse = order
          api.lockView(tracked ? track : undefined, false, undefined, absolute)
          api.render(absolute, absolute, 30)
          const gl = api.renderer.getContext(),
            pixels = new Uint8Array(127 * 95 * 4)
          gl.readPixels(0, 0, 127, 95, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
          if (gl.getError() !== gl.NO_ERROR) throw Error('webgl')
          return pixels
        }
        const a = read(0),
          draws = count,
          b = cfg.effects ? read(0, 1) : read(1),
          c = read(0)
        api.dispose()
        return {
          draws,
          a,
          order: a.reduce((s, v, i) => Math.max(s, Math.abs(v - b[i])), 0),
          seek: a.every((v, i) => v === c[i])
        }
      }
      const both = frame(configs.both),
        ao = frame(configs.ao),
        lens = frame(configs.lens),
        one = frame(configs.one),
        tracked = frame(configs.ao, true),
        transparent = frame({ ...configs.both, captureAlpha: true }),
        shot = frame({ ...configs.ao, effects })
      const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0)
      function rejection(cfg, poses, reader) {
        try {
          runtime.create(document.body, cfg, poses, reader).dispose()
          return ''
        } catch (e) {
          return e.message
        }
      }
      return {
        draws: both.draws,
        order: both.order,
        seek: both.seek,
        one: one.draws === 1 && one.a.some((x, i) => i % 4 === 0 && x > 0),
        // 蓝色前景在透明背景上的离焦边缘应有分数覆盖率，编码后仍保持预乘。
        edge:
          transparent.a.some((v, i) => i % 4 === 3 && v > 0 && v < 255 && transparent.a[i - 1] > 0) &&
          transparent.a.every(
            (v, i) =>
              i % 4 !== 3 || (transparent.a[i - 1] <= v && transparent.a[i - 2] === 0 && transparent.a[i - 3] === 0)
          ),
        track: diff(both.a, tracked.a),
        shot: diff(both.a, shot.a),
        shifted: shot.order,
        repeated: shot.seek,
        legacy: rejection(configs.legacy),
        ortho: rejection(configs.ortho),
        lens: diff(both.a, ao.a),
        ao: diff(both.a, lens.a),
        glass: rejection(configs.glass),
        reader: rejection(configs.ao, null, {}),
        budget: rejection(
          { ...configs.ao, tokens: { ...configs.ao.tokens, 'sampling.maxScratchBytes': String(127 * 95 * 8 * 2) } },
          [track]
        )
      }
    }, configs)
    assert.equal(r.draws, 2)
    // 先积累的一个样本多经历一次半浮点量化，换序只允许相邻码值。相同顺序逐字节一致。
    assert.equal(r.order <= 1 && r.seek && r.one && r.edge, true, JSON.stringify(r))
    assert.equal(r.track, 0)
    assert.equal(r.shot, 0)
    assert.ok(r.shifted > 1 && r.repeated)
    assert.match(r.ortho, /E_ORTHOGRAPHIC_CAMERA/)
    assert.ok(r.ao > 0 && r.lens > 0, JSON.stringify(r))
    for (const e of [r.glass, r.reader, r.budget, r.legacy]) assert.match(e, /E_SCENE_SAMPLING/)
  })
})

test('GPU 碎屑在平面反弹并产生火星，显色受遮挡和水平风影响且乱序可复算', async () => {
  await withPage(async (page) => {
    const value = await page.evaluate((cfg) => {
      const { T, runtime, mountedParticles } = window.testHost
      const api = runtime.create(document.body, cfg)
      const e = {
        id: 'drop',
        seed: 11,
        count: 1,
        startSeconds: 0,
        spreadSeconds: 0,
        lifeSeconds: 4,
        origin: [0, 1, 0],
        extent: [0, 0, 0],
        velocity: [0, 0, 0],
        jitter: [0, 0, 0],
        gravity: 2,
        radius: 0.1,
        color: '#ff0000',
        opacity: 1,
        groundY: 0,
        restitution: 0.75,
        impact: { count: 10, speed: 2, radius: 0.08, color: '#00ff00', lifeSeconds: 1 }
      }
      const mount = mountedParticles(
        T,
        () => api.scene,
        (r) => api.retainResource(r)
      )
      const p = mount({ emitters: [e], maxBytes: 1000, maxInstances: 11 })
      const cover = new T.Mesh(new T.PlaneGeometry(10, 10), new T.MeshBasicMaterial({ color: 0 }))
      cover.position.z = 1
      api.scene.add(cover)
      const read = (s, x = 0, hide = false) => {
        p.drawAt(s, [x, 0, 0])
        cover.visible = hide
        api.lockView()
        api.render(0, 0, 30)
        const gl = api.renderer.getContext(),
          d = new Uint8Array(127 * 95 * 4)
        gl.readPixels(0, 0, 127, 95, gl.RGBA, gl.UNSIGNED_BYTE, d)
        const red = [],
          green = []
        for (let i = 0; i < d.length; i += 4) {
          if (d[i]) red.push(i / 4)
          if (d[i + 1]) green.push(i / 4)
        }
        return { red, green }
      }
      const before = read(-1),
        a = read(0.5),
        b = read(1.5),
        c = read(1.5, 1),
        d = read(3),
        hidden = read(0.5, 0, true),
        again = read(0.5)
      p.dispose()
      const large = mount({
        maxInstances: 34100,
        maxBytes: 1400000,
        emitters: [{ ...e, count: 34100, impact: undefined, extent: [1, 0.2, 0.1], radius: 0.01 }]
      })
      let triangles
      const paint = api.renderer.render.bind(api.renderer)
      api.renderer.render = (s, v) => {
        paint(s, v)
        if (s === api.scene) triangles = api.renderer.info.render.triangles
      }
      large.drawAt(0)
      api.lockView()
      api.render(0, 0, 30)
      const gl = api.renderer.getContext()
      const instanced = gl.getError() === gl.NO_ERROR && triangles
      api.dispose()
      return { before, a, b, c, d, hidden, again, instanced }
    }, config())
    assert.deepEqual(value.a, value.again)
    for (const f of [value.hidden, value.d, value.before]) assert.deepEqual(f, { red: [], green: [] })
    assert.ok(value.a.red.length && !value.a.green.length && value.b.red.length && value.b.green.length)
    assert.ok(value.c.red[0] % 127 > value.b.red[0] % 127)
    assert.equal(value.instanced, 34100 * 2)
  })
})

test('真实主视图投影、分维积累、视空间遮蔽和局部折射在乱序绘制与释放后保持一致', async () => {
  await withPage(async (page) => {
    const base = config()
    const perspective = structuredClone(base)
    delete perspective.camera.orthographicHeight
    const ao = { 'post.occlusion.radius': '1.25', 'post.occlusion.strength': '1' }
    const result = await page.evaluate(
      (configs) => {
        const { T, runtime, FullScreenQuad, projectScreenPoint } = window.testHost
        // 候选的几何归属必须按挂载隔离。这里直接监听另一实例收到的释放。
        const q1 = new FullScreenQuad(),
          q2 = new FullScreenQuad()
        const renderer = new T.WebGLRenderer({ alpha: true, preserveDrawingBuffer: true })
        renderer.setSize(51, 31)
        const marker = new T.ShaderMaterial({
          vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
          fragmentShader:
            'varying vec2 vUv; void main(){ vec2 p=floor(vUv*vec2(51.,31.)); gl_FragColor = p.x==0.0&&p.y==30.0 ? vec4(1.,0.,0.,1.) : vec4(0.,p.x/100.,p.y/60.,0.5); }'
        })
        const plane = new T.PlaneGeometry(2, 2)
        const reference = new T.Scene()
        reference.add(new T.Mesh(plane, marker))
        const raster = () => {
          const ctx = renderer.getContext()
          const data = new Uint8Array(51 * 31 * 4)
          ctx.readPixels(0, 0, 51, 31, ctx.RGBA, ctx.UNSIGNED_BYTE, data)
          return data
        }
        renderer.render(reference, new T.OrthographicCamera(-1, 1, 1, -1, 0, 1))
        const expected = raster()
        q2.material = marker
        q2.render(renderer)
        const equivalent =
          expected[51 * 30 * 4] === 255 &&
          expected[0] === 0 &&
          expected[3] === 128 &&
          raster().every((v, i) => v === expected[i])
        let shared = 0
        const disposed = () => shared++
        q2._mesh.geometry.addEventListener('dispose', disposed)
        q1.dispose()
        q2._mesh.geometry.removeEventListener('dispose', disposed)
        q2.dispose()
        marker.dispose()
        plane.dispose()
        renderer.dispose()
        function actor(cfg) {
          const api = runtime.create(document.body, cfg, null, undefined, !!cfg.captureAlpha)
          const bar = (x, z, color) => {
            const m = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ color }))
            m.position.set(x, 0, z)
            api.scene.add(m)
            return m
          }
          const left = bar(-1, 1, 0xff0000),
            right = bar(1, -1, 0x00ff00)
          const key = api.light('key')
          key.position.set(1, 3, 4)
          const ctx = api.renderer.getContext()
          const { width: w, height: h } = cfg
          const pixels = new Uint8Array(w * h * 4)
          const calls = []
          const render = api.renderer.render.bind(api.renderer)
          let fail = false
          api.renderer.render = (scene, view) => {
            if (scene === api.scene) calls.push([view.projectionMatrix.elements.slice(), key.position.toArray()])
            else if (fail) throw Error('test-render-failure')
            render(scene, view)
          }
          function read(frame = 0) {
            calls.length = 0
            api.lockView()
            api.render(frame, frame, 24)
            ctx.readPixels(0, 0, w, h, ctx.RGBA, ctx.UNSIGNED_BYTE, pixels)
            if (ctx.getError() !== ctx.NO_ERROR) throw Error('WebGL error')
            const line = Array.from({ length: w }, (_, x) => pixels[(Math.floor(h / 2) * w + x) * 4])
            return { line, calls: structuredClone(calls), bytes: Array.from(pixels) }
          }
          function shape() {
            const { line, bytes } = read()
            const red = line.filter((v) => v > 0).length
            const green = line.filter((_, x) => bytes[(Math.floor(h / 2) * w + x) * 4 + 1] > 0).length
            const { point } = projectScreenPoint(
              T,
              api.camera,
              left.position.toArray(),
              { width: w, height: h },
              { objectId: 'left', resultName: 'marker', viewId: 'main', seconds: 0 }
            )
            return { red, green, center: line.findIndex((v) => v > 0) + red / 2, expected: point[0] }
          }
          return {
            api,
            left,
            right,
            key,
            shape,
            read,
            fail(v) {
              fail = v
            }
          }
        }
        const ordinary = actor(configs.base)
        const tinted = actor(configs.glass)
        const initial = ordinary.read(),
          filtered = tinted.read()
        const trace = [ordinary.shape()]
        ordinary.api.componentCamera.position.x = 0.2
        trace.push(ordinary.shape())
        const guard = (fn) => {
          try {
            fn()
            return ''
          } catch (e) {
            return e.message
          }
        }
        const track = guard(() => ordinary.api.lockView({ fov: 45 }))
        const mirror = guard(() => ordinary.api.planarReflection({}))
        ordinary.api.dispose()
        const after = tinted.read()
        tinted.left.position.x += 0.25
        const moved = tinted.read(4)
        tinted.left.position.x -= 0.25
        tinted.fail(true)
        const forced = guard(() => tinted.read(8))
        tinted.fail(false)
        const recovered = tinted.read()
        const same = (a, b) => a.bytes.every((v, i) => v === b.bytes[i])
        let changes = 0,
          leaks = 0
        for (let i = 0; i < initial.bytes.length; i++) {
          const x = (i >> 2) % 127,
            y = 94 - Math.floor((i >> 2) / 127)
          if (initial.bytes[i] !== filtered.bytes[i]) {
            changes++
            if (x < 12 || x >= 60 || y < 25 || y >= 61) leaks++
          }
        }
        tinted.api.dispose()
        const rebuilt = actor(configs.glass)
        const repeat = same(filtered, rebuilt.read())
        rebuilt.api.dispose()
        // 正交深度应与近远裁面间的线性比例一致，投影变更须使旧证据失效。
        const witness = actor({ ...configs.base, captureAlpha: true })
        witness.api.lockView()
        witness.api.renderCameraWitness(0, 0, 24)
        const observed = witness.api.cameraPaintDepthMaximum(0, [39, 47, 1, 1], { width: 127, height: 95 })
        witness.api.componentCamera.position.z = 8
        witness.api.lockView()
        const expired = witness.api.cameraPaintView(0)
        witness.api.dispose()
        const transparent = actor({ ...configs.glass, captureAlpha: true })
        const alpha = transparent.read()
        transparent.api.dispose()
        const edge = alpha.bytes.some(
          (v, i) =>
            i % 4 === 3 &&
            v > 0 &&
            v < 255 &&
            alpha.bytes[i - 3] > 0 &&
            alpha.bytes[i - 1] === 0 &&
            alpha.bytes[i - 2] === 0
        )
        for (const cfg of [configs.perspective, configs.portrait]) {
          const a = actor(cfg)
          trace.push(a.shape())
          a.api.dispose()
        }
        function sample(cfg) {
          const a = actor(cfg)
          const r = a.read()
          const actual = a.key.position.toArray()
          const seek = same(r, a.read())
          a.api.dispose()
          return { calls: r.calls, line: r.line, seek, actual }
        }
        const pixel = sample(configs.pixel),
          sun = sample(configs.sun)
        function depth(cfg) {
          const a = actor(cfg)
          a.left.scale.set(10, 10, 1)
          a.left.position.set(0, 0, 0)
          a.right.position.set(0, 0, 0.4)
          a.right.visible = false
          const plane = a.read()
          a.right.visible = true
          const wall = a.read()
          a.right.position.x = 0.5
          const translated = a.read(1)
          a.right.position.x = 0
          const seek = same(wall, a.read())
          a.api.dispose()
          return { plane: plane.line, wall: wall.line, translated: translated.line, seek }
        }
        function shadow(cfg) {
          const a = actor(cfg)
          a.left.position.set(0, 0, 0)
          a.left.scale.set(8, 8, 1)
          a.left.material.dispose()
          a.left.material = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1 })
          a.left.receiveShadow = true
          a.right.position.set(0, 0, 0.8)
          a.right.geometry.dispose()
          a.right.geometry = new T.BoxGeometry(1, 1, 0.25)
          a.right.castShadow = true
          a.key.position.set(3, 0, 4)
          const lit = a.read()
          a.right.castShadow = false
          const unshadowed = a.read()
          a.right.castShadow = true
          const again = a.read()
          a.api.dispose()
          return {
            diff: Math.max(...lit.line.map((v, i) => unshadowed.line[i] - v)),
            seek: same(lit, again),
            line: lit.line,
            calls: lit.calls
          }
        }
        const lamp = shadow(configs.sun),
          turn = shadow(configs.depth),
          both = shadow(configs.both)
        return {
          shared,
          equivalent,
          observed,
          expired,
          edge,
          lamp,
          turn,
          both,
          trace,
          track,
          mirror,
          changes,
          leaks,
          repeat,
          forced,
          recovered: same(recovered, filtered),
          after: same(after, filtered),
          moved: !same(filtered, moved),
          pixel,
          sun,
          depth: depth(configs.depth),
          plain: depth(configs.base)
        }
      },
      {
        base,
        perspective,
        portrait: config({}, 89, 111),
        glass: config(glass),
        pixel: config({ 'sampling.count': '4', 'sampling.pixel': '1' }),
        sun: config({ 'sampling.count': '4', 'sampling.sun': '5' }),
        both: config({ ...ao, 'sampling.count': '4', 'sampling.occlusion': '180', 'sampling.sun': '5' }),
        depth: config({ ...ao, 'sampling.count': '4', 'sampling.occlusion': '180' })
      }
    )
    assert.equal(result.shared, 1)
    assert.ok(result.equivalent)
    assert.equal(result.observed, Math.floor((65535 * (5 - 0.1)) / (24 - 0.1)))
    assert.equal(result.expired, null)
    assert.ok(result.edge)
    for (const lighting of [result.lamp, result.turn, result.both])
      assert.ok(lighting.diff > 5 && lighting.seek, JSON.stringify([lighting.diff, lighting.seek, lighting.line]))
    assert.deepEqual(result.both.calls, result.lamp.calls)
    assert.ok(result.turn.calls.every(([, p]) => p.join(',') === '3,0,4'))
    assert.notDeepEqual(result.turn.line, result.both.line)
    const [first, shift, perspectiveSize, portrait] = result.trace
    assert.equal(first.red, first.green)
    assert.ok(perspectiveSize.red > perspectiveSize.green)
    assert.equal(portrait.red, portrait.green)
    assert.ok(first.center > shift.center)
    for (const p of result.trace) assert.ok(Math.abs(p.center - p.expected) <= 0.6)
    assert.match(result.track, /E_ORTHOGRAPHIC_CAMERA/)
    assert.match(result.mirror, /E_ORTHOGRAPHIC_CAMERA/)
    assert.match(result.forced, /test-render-failure/)
    assert.ok(result.recovered && result.repeat && result.after && result.moved)
    assert.ok(result.changes > 0)
    assert.equal(result.leaks, 0)
    for (const [sample, axis] of [
      [result.pixel, 0],
      [result.sun, 1]
    ]) {
      assert.equal(sample.calls.length, 4)
      assert.equal(new Set(sample.calls.map((v) => JSON.stringify(v[axis]))).size, 4)
      assert.equal(new Set(sample.calls.map((v) => JSON.stringify(v[1 - axis]))).size, 1)
      assert.ok(sample.seek)
      assert.deepEqual(sample.actual, [1, 3, 4])
    }
    assert.notDeepEqual(result.pixel.line, result.sun.line)
    assert.equal(result.depth.seek, true)
    assert.deepEqual(result.depth.plane, result.plain.plane)
    assert.ok(result.depth.wall.some((v, i) => v < result.plain.wall[i]))
    assert.ok(result.depth.translated.some((v, i) => v < result.plain.translated[i]))
  })
})

test('正交投影的裁面、边缘法线与联动采样符合独立几何和照度参考', async (t) => {
  await withPage(async (page) => {
    const ao = { 'post.occlusion.radius': '1', 'post.occlusion.strength': '1' }
    const sun = { 'sampling.count': '4', 'sampling.sun': '20' }
    const pixel = { 'sampling.count': '4', 'sampling.pixel': '1' }
    const result = await page.evaluate(
      (configs) => {
        const { T, runtime, projectScreenPoint } = window.testHost
        function plane(cfg, lit = false) {
          const { width: w, height: h } = cfg
          const api = runtime.create(document.body, cfg)
          const mesh = new T.Mesh(
            new T.PlaneGeometry(16, 16),
            lit ? new T.MeshLambertMaterial() : new T.MeshBasicMaterial()
          )
          api.scene.add(mesh)
          const key = api.light('key')
          key.position.set(1, 0, 0)
          const gl = api.renderer.getContext()
          const rgba = new Uint8Array(w * h * 4)
          function render() {
            api.lockView()
            api.render(0, 0, 24)
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
            if (gl.getError()) throw Error('WebGL read failed')
            return rgba[(Math.floor(h / 2) * w + Math.floor(w / 2)) * 4]
          }
          return { api, mesh, key, rgba, render }
        }
        const edges = []
        for (const cfg of configs.slopes) {
          const { api, mesh, render, rgba } = plane(cfg)
          for (const [x, y] of [
            [0.5, 0],
            [-0.5, 0],
            [0, 0.5],
            [0, -0.5]
          ]) {
            mesh.rotation.set(Math.atan(y), -Math.atan(x), 0)
            const center = render()
            edges.push({ center, dark: rgba.filter((v, i) => i % 4 === 0 && v !== center).length })
          }
          api.dispose()
        }
        const z = plane(configs.zero)
        z.api.componentCamera.position.set(0, 0, 0)
        const atZero = z.render()
        const near = [0, 0.01, -0.01].map((depth) =>
          projectScreenPoint(
            T,
            z.api.camera,
            [0, 0, -depth],
            { width: 65, height: 65 },
            { objectId: 'panel', resultName: 'loc', viewId: 'main', seconds: 0 }
          )
        )
        z.api.dispose()
        const s = plane(configs.sun, true)
        const attempt = () => {
          try {
            return s.render()
          } catch (e) {
            return e.message
          }
        }
        s.key.layers.set(2)
        const hidden = attempt()
        s.api.componentCamera.layers.set(2)
        s.mesh.layers.set(2)
        const aligned = attempt()
        s.api.scene.visible = false
        const concealed = attempt()
        s.api.scene.visible = true
        new T.Scene().add(s.key)
        const foreign = attempt()
        s.api.scene.add(s.key)
        const restored = attempt()
        s.api.dispose()
        function edge(cfg, side) {
          const { api, mesh, key, render } = plane(cfg, true)
          const calls = []
          const draw = api.renderer.render.bind(api.renderer)
          api.renderer.render = (scene, view) => {
            if (scene === api.scene) {
              const m = view.projectionMatrix.elements
              calls.push([[m[12], m[13]], key.position.toArray()])
            }
            draw(scene, view)
          }
          mesh.rotation.z = -1
          mesh.position.set(-8 * side * Math.cos(1), 8 * side * Math.sin(1), 0)
          const value = render()
          api.dispose()
          return { calls, value }
        }
        return {
          edges,
          near,
          atZero,
          hidden,
          aligned,
          foreign,
          restored,
          concealed,
          pixel: edge(configs.pixel, 1),
          sun: edge(configs.sun, 1),
          sides: [edge(configs.joint, 1), edge(configs.joint, -1)]
        }
      },
      {
        slopes: [
          [64, 64],
          [1, 64],
          [64, 1]
        ].map(([w, h]) => config({ ...ao, 'camera.orthographic.height': String(h / 16) }, w, h)),
        zero: config({ 'camera.near': '0', 'camera.far': '8', 'post.occlusion.strength': '1' }, 65, 65),
        ...Object.fromEntries(
          Object.entries({ sun, pixel, joint: { ...sun, ...pixel } }).map(([name, tokens]) => {
            const cfg = config(tokens, 65, 65)
            cfg.shadows.enabled = false
            return [name, cfg]
          })
        )
      }
    )
    await t.test('倾斜平面的四条边及单像素轴不应出现虚假遮蔽', () => {
      for (const e of result.edges) assert.ok(e.center > 0 && e.dark === 0, JSON.stringify(result.edges))
    })
    await t.test('零近裁面点有真实颜色与中心标注，保留旧接触遮蔽时不除零', () => {
      assert.equal(result.atZero, 188)
      assert.deepEqual(
        result.near.map((p) => p.clip),
        ['inside', 'inside', 'behind']
      )
      assert.deepEqual(result.near[0].point, [32.5, 32.5])
    })
    await t.test('太阳采样需要同场景同机位可见灯，恢复后可重新绘制', () => {
      assert.match(String(result.hidden), /E_SCENE_SAMPLING/)
      assert.match(String(result.foreign), /E_SCENE_SAMPLING/)
      assert.match(String(result.concealed), /E_SCENE_SAMPLING/)
      assert.ok(result.aligned > 0)
      assert.equal(result.restored, result.aligned)
    })
    await t.test('像素和太阳联合采样保留单轴轨迹，亮边两侧接近枚举的线性积分', () => {
      const shifts = result.pixel.calls.map((c) => c[0]),
        lights = result.sun.calls.map((c) => c[1])
      for (const [i, { calls, value }] of result.sides.entries()) {
        assert.deepEqual(
          calls.map((c) => c[0]),
          shifts
        )
        assert.deepEqual(
          calls.map((c) => c[1]),
          lights
        )
        let sum = 0
        for (const [x, y] of shifts)
          for (const light of lights) {
            if ((i ? -1 : 1) * (-Math.cos(1) * x + Math.sin(1) * y) < 0)
              sum += Math.max(0, light[2]) / Math.hypot(...light) / Math.PI
          }
        const linear = sum / (shifts.length * lights.length)
        const expected = 255 * (1.055 * (linear / (1 + linear)) ** (1 / 2.4) - 0.055)
        assert.ok(expected > 0 && Math.abs(value - expected) < 2, JSON.stringify({ expected, sides: result.sides }))
      }
    })
  })
})
