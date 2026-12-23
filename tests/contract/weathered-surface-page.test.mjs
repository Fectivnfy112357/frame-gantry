import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { test } from 'node:test'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'

test('光栅和混合反射都能观察到风化层和各微表面通道，切回原材质时像素复原', { timeout: 90000 }, async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
 import * as T from 'three'
 import * as bvh from 'three-mesh-bvh'
 import {createMediumKit} from './packages/engine/scene3d/src/environment/medium.ts'
 import {mountedGraph} from './packages/engine/scene3d/src/render/graph.ts'
 window.kit={T:{...T,...bvh},createMediumKit,mountedGraph}
 `
    },
    platform: 'browser',
    bundle: true,
    write: false
  })
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: ['--no-sandbox', '--disable-dev-shm-usage', ...EXPECTED_GL_FLAGS, '--enable-gpu', '--ignore-gpu-blocklist']
  })
  try {
    const page = await browser.newPage(),
      errors = []
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addScriptTag({ content: outputFiles[0].text })
    const result = await page.evaluate(() => {
      const { T, createMediumKit, mountedGraph } = window.kit
      const renderer = new T.WebGLRenderer()
      const gl = renderer.getContext()
      const size = 48,
        target = new T.WebGLRenderTarget(size, size)
      const resources = [],
        retain = (r) => resources.push(r)
      const colors = { 'color.base': '#987a64', 'color.dust': '#eee6dc', 'color.metal': '#304b74' }
      const api = createMediumKit(T, (key) => colors[key], retain)
      const field = api.noise3d({ seed: 248, size: 32, cells: 2, octaves: 4, gain: 0.58 })
      const spec = {
        field,
        size: 64,
        base: { color: 'color.base', roughness: 0.47, metalness: 0.3 },
        wear: { color: 'color.metal', roughness: 0.26, metalness: 0.8, amount: 0 },
        dust: { color: 'color.dust', roughness: 0.95, metalness: 0, amount: 0 },
        micro: { color: 0, roughness: 0, normal: 0 }
      }
      const plain = api.weatheredSurface(spec)
      // 排除底色、基底法线的影响，分别观察清漆覆盖和水膜粗糙度。
      const film = (amount, roughness) => api.weatheredSurface({ ...spec, wet: { amount, roughness, darkening: 0 } })
      const damp = film(0.45, 0.12),
        wet = film(1, 0.12),
        matte = film(1, 0.66)
      const variants = [
        ...['wear', 'dust'].map((key) => api.weatheredSurface({ ...spec, [key]: { ...spec[key], amount: 1 } })),
        ...['color', 'roughness', 'normal'].map((key) =>
          api.weatheredSurface({ ...spec, micro: { ...spec.micro, [key]: 1 } })
        )
      ]
      field.dispose()
      const camera = new T.PerspectiveCamera(38, 1, 0.1, 12)
      camera.position.z = 3
      const scene = new T.Scene()
      const ball = new T.Mesh(new T.SphereGeometry(0.95, 32, 24), plain)
      const sun = new T.DirectionalLight(0xffffff, 2.5)
      sun.position.set(1, 1, 2)
      scene.add(ball, sun)
      function compare(options) {
        const root = new T.Scene()
        const lease = mountedGraph(
          T,
          () => root,
          retain
        )({
          width: size,
          height: size,
          maxBytes: 1000000,
          output: 'sample',
          passes: [{ id: 'sample', scene, ...options }]
        })
        function read(material) {
          ball.material = material
          renderer.setRenderTarget(target)
          renderer.render(root, camera)
          const data = new Uint8Array(4 * size * size)
          renderer.readRenderTargetPixels(target, 0, 0, size, size, data)
          if (gl.getError() !== gl.NO_ERROR) throw Error('pixel readback failed')
          return data
        }
        const reference = read(plain)
        const delta = (material) => read(material).reduce((sum, v, i) => sum + Math.abs(v - reference[i]), 0)
        const changes = variants.map(delta)
        const full = read(wet)
        const coatDifference = (m) => read(m).reduce((sum, v, i) => sum + Math.abs(v - full[i]), 0)
        changes.push(coatDifference(damp), coatDifference(matte))
        const repeat = delta(plain)
        lease.dispose()
        return { changes, repeat }
      }
      const raster = compare({ kind: 'scene' })
      const wall = new T.Mesh(new T.PlaneGeometry(4, 4), new T.MeshStandardMaterial({ emissive: 0x3366ff }))
      wall.position.z = 4
      const hybrid = compare({
        kind: 'scene',
        rayReflections: {
          staticMeshes: [wall],
          receivers: [{ mesh: ball, strength: 0.35 }],
          maxTriangles: 2,
          maxDistance: 15
        }
      })
      wall.geometry.dispose()
      wall.material.dispose()
      for (const resource of resources.reverse()) resource.dispose()
      ball.geometry.dispose()
      target.dispose()
      renderer.dispose()
      return { raster, hybrid }
    })
    assert.deepEqual(errors, [])
    const channels = ['wear', 'dust', 'color', 'roughness', 'normal', 'coverage', 'wet roughness']
    for (const [name, pass] of Object.entries(result)) {
      assert.equal(pass.repeat, 0, name)
      pass.changes.forEach((delta, i) => assert.ok(delta > 0, name + ' ' + channels[i]))
    }
  } finally {
    await browser.close()
  }
})
