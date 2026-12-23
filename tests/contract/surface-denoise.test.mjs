import assert from 'node:assert/strict'
import { test } from 'node:test'
import { homedir } from 'node:os'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { findCaptureBrowser } from '@framegantry/runtime'

test('受控浮点输入中过滤孤立双点，保留同亮度细线、微灯和半透明图层覆盖率', async (t) => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
    import * as T from 'three'
    import {DenoiseMaterial} from 'three-gpu-pathtracer'
    import {pathDenoiser} from './packages/engine/scene3d/src/render/path-denoise.ts'
    import {mountedGraph} from './packages/engine/scene3d/src/render/graph.ts'
    window.optics={T,DenoiseMaterial,pathDenoiser,mountedGraph}
   `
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
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const r = await page.evaluate(() => {
      const { T, DenoiseMaterial, pathDenoiser, mountedGraph } = window.optics
      const renderer = new T.WebGLRenderer({ alpha: true })
      const size = 23,
        center = 11
      const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 20)
      camera.position.z = 1
      const frame = () => new T.WebGLRenderTarget(size, size, { type: T.FloatType, depthBuffer: true })
      const accumulated = frame(),
        output = frame()
      function texture(fill) {
        const data = new Float32Array(size * size * 4)
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data.set(fill(x, y), 4 * (y * size + x))
        const map = new T.DataTexture(data, size, size, T.RGBAFormat, T.FloatType)
        map.needsUpdate = true
        return map
      }
      const data = new Float32Array(size * size * 4)
      const read = (x, y) => Array.from(data.slice(4 * (y * size + x), 4 * (y * size + x + 1)))
      const result = () => renderer.readRenderTargetPixels(output, 0, 0, size, size, data)
      const plane = new T.PlaneGeometry(2, 2)
      plane.setAttribute('materialIndex', new T.Uint8BufferAttribute([0, 0, 0, 0], 1))
      const mesh = new T.Mesh(plane, new T.MeshBasicMaterial())
      const display = (target, material) => {
        renderer.setRenderTarget(target)
        mesh.material = material
        renderer.render(mesh, camera)
      }
      // 以相同辐射值构造相邻双点、竖线与发光点。另设近景窗格和底色差，不使用时间历史。
      const source = texture((x, y) => {
        const on = x === 3 || (y === center && [7, 10, 11, 15, 19].includes(x)) || x === 21
        const v = on ? 0.2 : 0.04
        return [v, v, v, 1]
      })
      const guides = texture((x, y) => (x === 19 ? [1, 1, 1, 0] : [0, 0, 0, Number(x === 15 && y === center)]))
      const depth = texture((x) => [x === 21 ? 0.45 : 0.95, 0, 0, 1])
      display(accumulated, new T.MeshBasicMaterial({ map: source }))
      const filter = pathDenoiser({ ...T, DenoiseMaterial }, true, accumulated)
      filter.prepare(camera, { texture: guides, depthTexture: depth }, plane, [new T.MeshStandardMaterial()])
      display(filter.target, filter.reject)
      display(accumulated, filter.material)
      display(output, filter.restore)
      result()
      const peaks = [3, 7, 10, 11, 15, 19, 21].map((x) => read(x, center)[0])
      const root = new T.Scene(),
        scene = new T.Scene()
      // 中央为高亮半透明像素。右侧相邻像素有部分覆盖，左侧完全透明。
      const rgba = texture((x, y) =>
        x === center && y === center ? [2, 0.5, 0.125, 0.5] : [0, 0, 0, x > center ? 0.25 : 0]
      )
      scene.add(new T.Mesh(plane, new T.MeshBasicMaterial({ map: rgba, transparent: true })))
      const graph = mountedGraph(
        T,
        () => root,
        () => {}
      )({
        width: size,
        height: size,
        maxBytes: 10000,
        output: 'light',
        passes: [{ kind: 'scene', id: 'light', scene }],
        highlights: { threshold: 0.5, shoulder: 0.9, scatter: 0.25, radius: 2 }
      })
      renderer.setRenderTarget(output)
      renderer.render(root, camera)
      result()
      const samples = [-1, 0, 1].map((dx) => read(center + dx, center))
      graph.dispose()
      renderer.dispose()
      return { peaks, samples }
    })
    assert.deepEqual(errors, [])
    t.diagnostic(JSON.stringify(r))
    const [line, one, left, right, lamp, window, near] = r.peaks
    for (const peak of [line, lamp, window, near]) assert.ok(Math.abs(peak - 0.2) < 0.001)
    for (const peak of [one, left, right]) assert.ok(Math.abs(peak - 0.04) < 0.001)
    const [empty, bright, spill] = r.samples
    assert.deepEqual(empty, [0, 0, 0, 0])
    assert.ok(bright[0] > 0 && bright[0] < 1 && bright[3] === 0.5)
    assert.ok(spill[0] > 0 && spill[3] === 0.25)
  } finally {
    await browser.close()
  }
})
