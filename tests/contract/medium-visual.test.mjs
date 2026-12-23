import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { findCaptureBrowser } from '@framegantry/runtime'
import { test } from 'node:test'

test('实体挡板、光线积分、空间材质与错序取样共享噪声纹理', async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
 import * as T from 'three'
 import {createMediumKit} from './packages/engine/scene3d/src/environment/medium.ts'
 window.sceneKit={T,createMediumKit}`
    },
    platform: 'browser',
    bundle: true,
    write: false
  })
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  })
  try {
    const page = await browser.newPage(),
      errors = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    page.on('pageerror', (err) => errors.push(err.message))
    await page.addScriptTag({ content: outputFiles[0].text })
    const result = await page.evaluate(() => {
      const { T, createMediumKit } = window.sceneKit
      const tokens = {
        'color.text': '#ffffff',
        'color.red': '#ff0000',
        'color.blue': '#0000ff',
        'color.black': '#000000'
      }
      const resources = []
      const api = createMediumKit(
        T,
        (name) => tokens[name],
        (res) => resources.push(res)
      )
      const renderer = new T.WebGLRenderer({ alpha: true, antialias: false }),
        w = 41,
        h = 41
      renderer.setSize(w, h)
      renderer.setClearColor(0, 0)
      const field = api.noise3d({ seed: 27, size: 32, cells: 3, octaves: 3, gain: 0.5 })
      const opaque = new T.WebGLRenderTarget(w, h, { depthTexture: new T.DepthTexture(w, h) })
      const output = new T.WebGLRenderTarget(w, h)
      const subject = new T.Mesh(new T.PlaneGeometry(0.58, 0.58), new T.MeshBasicMaterial())
      subject.position.z = -0.5
      const a = new T.Scene(),
        b = new T.Scene()
      a.add(subject)
      const p = new T.PerspectiveCamera(78, 1, 0.1, 12),
        o = new T.OrthographicCamera(-1, 1, 1, -1, 0, 12)
      function draw(scene, camera) {
        renderer.setRenderTarget(output)
        renderer.render(scene, camera)
        const bytes = new Uint8Array(w * h * 4)
        renderer.readRenderTargetPixels(output, 0, 0, w, h, bytes)
        return bytes
      }
      const center = 4 * (20 + 20 * w),
        edge = 4 * (3 + 20 * w)
      const opts = {
        field,
        min: [-5, -5, -4],
        max: [5, 5, -1],
        sun: [0, 1, 0],
        ambient: 0.1,
        color: 'color.text',
        period: [2, 3, 4],
        threshold: [0.2, 0.8],
        velocity: [0.3, 0, 0],
        extinction: 1,
        steps: 24,
        shadowSteps: 6
      }
      const fog = api.volume(opts)
      const exposed = api.volume({ ...opts, shadowSteps: 0 })
      const clear = api.volume({ ...opts, extinction: 0 })
      function render(camera, medium, t = 1) {
        renderer.setRenderTarget(opaque)
        renderer.render(a, camera)
        medium.setFrame({ camera, depth: opaque.depthTexture, seconds: t })
        b.clear().add(medium.mesh)
        return draw(b, camera)
      }
      // 低矮薄雾的中心仍被近板挡住，上下边界完全消隐。零起伏时可按高度独立复核。
      const band = api.volume({
        ...opts,
        min: [-2, -1, -4],
        max: [2, 1, -1],
        layer: { thickness: 0.5, variation: 0, detail: 0, shadowDistance: 0.2 }
      })
      const broken = api.volume({
        ...opts,
        min: [-2, -1, -4],
        max: [2, 1, -1],
        layer: { thickness: 0.5, variation: 1, detail: 1, shadowDistance: 1 }
      })
      const low = render(o, band),
        rolling = render(o, broken)
      const approx = render(o, fog)
      const unlit = render(o, exposed)
      const changed = render(o, fog, 2)
      const repeat = render(o, fog)
      const perspective = render(p, fog)
      const transparent = render(o, clear)
      const again = render(o, broken)
      p.position.z = -2
      const inside = render(p, fog)
      const farView = new T.PerspectiveCamera(78, 1, 0.01, 1e7)
      subject.position.z = -2
      // 视线穿过 1 米均匀介质后碰到挡板，其余 2 米必须完全截去。
      const slab = api.volume({ ...opts, threshold: [0, 0.001], shadowSteps: 0 })
      const cutoff = render(o, slab)
      const far = render(farView, slab)
      const diff = (x, y) => x.reduce((s, v, i) => s + Math.abs(v - y[i]), 0)
      const base = { color: 'color.black', metalness: 0, roughness: 0.6 }
      const layer = {
        ...base,
        color: 'color.red',
        amount: 1,
        period: [1, 2, 3],
        offset: [0.1, 0.2, 0.5],
        threshold: [0, 0.001],
        wear: 0
      }
      const blue = { ...layer, color: 'color.blue' }
      const board = new T.Mesh(new T.SphereGeometry(0.92, 32, 24))
      board.geometry.deleteAttribute('uv')
      board.position.z = -1
      function coats(layers) {
        board.material = api.layeredSurface({ field, base, layers })
        b.clear().add(board, new T.AmbientLight(0xffffff, Math.PI))
        return draw(b, o)
      }
      const rb = coats([layer, blue]),
        br = coats([blue, layer]),
        worn = coats([{ ...layer, wear: 1 }]),
        bare = coats([{ ...layer, amount: 0 }])
      // 图案在球体静止坐标上取色，偏移由世界坐标给出。非零位移时中心让出，原材质释放与此无关。
      const shift = { value: 0 }
      board.material = api.layeredSurface({
        field,
        base,
        layers: [layer],
        pattern: {
          uniforms: { shift },
          offset: 'uniform float shift; vec3 fgOffset(){return vec3(shift,0.,0.);}',
          fragment:
            'void fgPaint(inout vec3 rgb,inout vec3 n,inout vec3 glow,inout float lit){lit=0.;glow=vec3(0.,fgRest.z,0.);}'
        }
      })
      const green = draw(b, o)
      shift.value = 1.2
      const moved = draw(b, o)
      const probe = new T.Mesh(
        new T.PlaneGeometry(2, 2),
        new T.ShaderMaterial({
          uniforms: { noise: { value: field.texture } },
          vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
          fragmentShader:
            'uniform highp sampler3D noise; void main(){gl_FragColor=vec4(vec3(texture(noise,vec3(-.23,.412,1.715)).r),1.);}'
        })
      )
      const sampled = draw(b.clear().add(probe), o)
      const results = {
        paint: [green[center + 1], moved[center + 1]],
        sampleError: Math.abs(255 * field.sampleAt([-0.23, 0.412, 1.715]) - sampled[0]),
        occluded: approx[center + 3],
        edge: approx[edge + 3],
        light: unlit[edge],
        shadow: approx[edge],
        perspective: perspective[center + 3],
        inside: inside[center + 3],
        cutoff: cutoff[center + 3],
        far: far[edge + 3],
        transparent: transparent.some((v) => v !== 0),
        layer: [low[center + 3], low[edge + 3], low[4 * 3 + 3], diff(low, rolling), diff(rolling, again)],
        changed: diff(approx, changed),
        repeat: diff(approx, repeat),
        blue: rb[center + 2] - br[center + 2],
        red: br[center] - rb[center],
        worn: worn[center],
        bare: bare[center]
      }
      for (const resource of resources.reverse()) resource.dispose()
      opaque.dispose()
      output.dispose()
      renderer.dispose()
      return results
    })
    assert.deepEqual(errors, [])
    assert.ok(result.paint[0] > 200 && result.paint[1] === 0)
    assert.ok(result.sampleError <= 2)
    assert.equal(result.occluded, 0)
    const [hidden, middle, outer, variation, drift] = result.layer
    assert.deepEqual([hidden, outer, drift], [0, 0, 0])
    assert.ok(middle > 0 && variation > 0)
    assert.equal(result.perspective, 0)
    assert.ok(result.inside > 0 && result.edge > 0)
    assert.ok(Math.abs(result.cutoff - (1 - Math.exp(-1)) * 255) < 2)
    assert.ok(result.far > result.cutoff)
    assert.ok(result.light > result.shadow && result.shadow > 0)
    assert.ok(!result.transparent && result.changed > 0 && result.repeat === 0)
    assert.ok(result.blue > 230 && result.red > 230 && result.worn > result.bare && result.worn < result.red)
  } finally {
    await browser.close()
  }
})
