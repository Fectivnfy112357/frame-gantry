import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import test from 'node:test'
import { compileAssembly } from '@framegantry/compiler'
import { findCaptureBrowser } from '@framegantry/runtime'
import { engineComponentRoot, fixtureManifest, fixtureTheme } from '../helpers/engine-fixtures.ts'
import puppeteer from 'puppeteer-core'

function mount(el, ctx) {
  const T = ctx.three,
    scene = new T.Scene()
  scene.background = new T.Color(0x273343)
  ctx.camera.position.set(0, 0, 5)
  ctx.camera.lookAt(0, 0, 0)
  const wall = new T.Mesh(new T.BoxGeometry(8, 5, 0.1), new T.MeshStandardMaterial({ color: 0xbbbbbb }))
  wall.position.z = -1
  const glass = new T.MeshPhysicalMaterial({ color: 0xffffff, transmission: 1, roughness: 0, ior: 1.46, thickness: 1 })
  const sphere = new T.Mesh(new T.SphereGeometry(0.78, 24, 16), glass)
  const area = new T.RectAreaLight(0xffcc99, 8, 2, 2)
  area.position.set(-1.5, 2, 2)
  area.lookAt(0, 0, -1)
  const red = new T.Mesh(
    new T.BoxGeometry(0.7, 4, 0.2),
    new T.MeshStandardMaterial({ color: 0xee0000, emissive: 0xee0000 })
  )
  red.position.z = -0.85
  scene.add(wall, sphere, area, red)
  const spot = new T.SpotLight(0xffcc88, 18, 0, 0.22, 0.4, 2)
  spot.position.set(0, 0, 1)
  const pixel = (2 * 5.8 * Math.tan(T.MathUtils.degToRad(ctx.camera.fov) * 0.5)) / 64
  const lamp = new T.Mesh(
    new T.PlaneGeometry(pixel, pixel),
    new T.MeshStandardMaterial({ color: 0, emissive: 0xff4000, emissiveIntensity: 8 })
  )
  lamp.position.set(pixel * 0.5, pixel * 0.5, -0.8)
  scene.add(spot, spot.target, lamp)
  // 蓝色发光面在相机后方。画面内白墙只可能由二次射线照亮。
  const panel = new T.InstancedMesh(
    new T.BoxGeometry(9, 9, 0.1),
    new T.MeshStandardMaterial({ color: 0, emissive: 0x2b95eb, emissiveIntensity: 3 }),
    1
  )
  panel.setMatrixAt(0, new T.Matrix4().makeTranslation(0, 0, 6))
  scene.add(panel)
  const pattern = new T.DataTexture(new Uint8Array(4), 1, 1)
  pattern.matrixAutoUpdate = false
  pattern.matrix.setUvTransform(0.1, 0.2, 2, 2, 0, 0, 0)
  const mapped = new T.MeshStandardMaterial({
    color: 0,
    emissive: 0xffffff,
    emissiveMap: pattern,
    emissiveIntensity: 2
  })
  const original = panel.material
  const sky = new T.DataTexture(new Float32Array([0, 1, 0, 1, 0, 1, 0, 1]), 2, 1, T.RGBAFormat, T.FloatType)
  sky.mapping = T.EquirectangularReflectionMapping
  sky.needsUpdate = true
  const depth = { value: 0 }
  const base = {
    id: 'room',
    kind: 'pathTrace',
    scene,
    samples: 8,
    bounces: 4,
    seed: 58,
    maxTriangles: 3000,
    textureSize: 64,
    maxTextures: 3
  }
  const define = (pass, highlights) =>
    ctx.scene3d.renderGraph({
      width: 96,
      height: 64,
      maxBytes: 1000000,
      output: 'room',
      highlights,
      passes: [pass],
      filter: {
        uniforms: { displayDepth: depth },
        fragment:
          'uniform float displayDepth;vec4 fgFilter(vec2 uv,vec4 c,vec3 ray,float surface){return displayDepth>0.?vec4(vec3(float(surface>4.1&&surface<4.4)),1.):c;}'
      }
    })
  let graph = define(base),
    mode = 0
  el.seek = (frame) => {
    // 第 18、19 帧复用第 1 帧同一光学输入，仅改变提交批次。
    const f = frame === 18 || frame === 19 ? 1 : frame
    const next =
      frame >= 20 && frame <= 22 ? 20 : frame >= 18 ? frame : f < 8 ? 0 : f === 8 ? 1 : f === 10 ? 2 : f === 11 ? 3 : 4
    if (next !== mode) {
      graph.dispose()
      graph = define(
        {
          ...base,
          bounces: next === 1 ? 1 : 4,
          samples: next && next < 18 ? 24 : 8,
          maxBatchWork: next === 18 ? 96 * 13 * 8 : next === 19 ? 96 * 64 * 8 * 3 : undefined,
          denoise: next === 2 || next === 23,
          lens: next === 3 ? { focusDistance: 1, apertureMm: 140, blades: 5 } : undefined
        },
        f >= 24
          ? { threshold: 0.1, shoulder: f === 25 ? 1e35 : f === 26 ? 1e-35 : 2, scatter: f === 24 ? 0.3 : 0, radius: 3 }
          : undefined
      )
      mode = next
    }
    depth.value = f === 7 ? 1 : 0
    if (pattern.matrixAutoUpdate || pattern.matrix.elements[6] !== 0.1) throw Error('mutated UV transform')
    panel.visible = f >= 8 && f < 16
    panel.material = f === 14 || f === 15 ? mapped : original
    pattern.image.data.set(f === 14 ? [255, 0, 0, 255] : [0, 255, 0, 255])
    pattern.needsUpdate = true
    original.emissiveIntensity = f === 13 ? 0 : 3
    scene.environment = f === 16 ? sky : null
    sphere.visible = f < 8 || (f >= 12 && f < 18)
    spot.visible = f === 20 || f === 21
    spot.target.position.set(f === 20 ? -1.3 : 1.3, 0, -1)
    lamp.visible = f >= 22
    red.visible = f < 8
    area.visible = f < 8
    sphere.position.x = f === 2 ? 1 : 0
    glass.transmission = f === 3 || f >= 12 ? 0 : 1
    glass.metalness = f === 4 || f >= 12 ? 1 : 0
    area.intensity = f === 5 ? 0 : 8
    ctx.camera.position.x = f === 6 ? 0.8 : 0
  }
}

test('路径积分读取透射、光源、几何与相机，跳帧和页面重载可复现', { timeout: 180000 }, async (t) => {
  const root = process.cwd()
  mkdirSync('out', { recursive: true })
  const temp = mkdtempSync(join(root, 'out/path-tracing-'))
  const dir = join(temp, 'components/shots/room'),
    id = 'shot.room'
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(fixtureManifest(id, 'three')))
  writeFileSync(
    join(dir, 'src/index.ts'),
    'export default {mount:' + mount.toString() + ',drawAt({el,clock}){el.seek(clock.localFrame)}}'
  )
  const { artifact } = await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'proof', width: 96, height: 64, fps: 24, durationFrames: 27, seed: 7 },
      theme: { base: 'engine-fixture' },
      components: [{ path: 'room', stage: 'three', component: { id, version: '1.0.0' }, slots: {} }]
    },
    {
      pathTracing: true,
      root: temp,
      outDir: join(temp, 'proof'),
      toolchainRoot: root,
      packagedComponentRoot: engineComponentRoot,
      theme: fixtureTheme(),
      themeId: 'engine-fixture'
    }
  )
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--allow-file-access-from-files',
      '--use-gl=angle',
      '--use-angle=gl-egl',
      '--enable-gpu',
      '--ignore-gpu-blocklist'
    ]
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.goto(pathToFileURL(artifact.entry).href)
    const read = (f) =>
      page.evaluate(async (frame) => {
        await window.__ready
        window.__timelines.proof.time(frame / 24, false)
        const gl = document.querySelector('canvas').getContext('webgl2')
        const data = new Uint8Array(96 * 64 * 4)
        gl.readPixels(0, 0, 96, 64, gl.RGBA, gl.UNSIGNED_BYTE, data)
        if (gl.getError() !== gl.NO_ERROR) throw Error('read failed')
        let red = 0,
          green = 0,
          blue = 0,
          brightness = 0,
          variation = 0
        let left = 0,
          right = 0
        for (let i = 0; i < data.length; i += 4) {
          const x = (i / 4) % 96,
            y = Math.floor(i / 384)
          if (Math.abs(x - 48) < 5 && Math.abs(y - 32) < 5) {
            red += data[i]
            green += data[i + 1]
            blue += data[i + 2]
          }
          if (x >= 16 && x < 80 && y >= 16 && y < 48) variation += Math.abs(data[i + 2] - data[i + 6])
          brightness += data[i] + data[i + 1] + data[i + 2]
          if (x < 48) left += data[i]
          else right += data[i]
        }
        const center = data[4 * (32 * 96 + 48)]
        return {
          red,
          green,
          blue,
          brightness,
          variation,
          left,
          right,
          center,
          image: document.querySelector('canvas').toDataURL()
        }
      }, f)
    const a = await read(1)
    const b = await read(2),
      c = await read(3),
      d = await read(4),
      e = await read(5),
      f = await read(6)
    assert.deepEqual(errors, [])
    assert.ok(a.red > a.green * 2)
    assert.ok(c.green > a.green)
    assert.ok(e.brightness < a.brightness)
    for (const other of [b, c, d, e, f]) assert.notEqual(other.image, a.image)
    const depth = await read(7)
    assert.ok(depth.red > 0 && depth.red === depth.green && depth.red === depth.blue)
    const direct = await read(8),
      indirect = await read(9),
      clean = await read(10),
      aperture = await read(11)
    const reflection = await read(12),
      dark = await read(13)
    t.diagnostic(
      '中心蓝色总量 ' +
        [direct.blue, indirect.blue, reflection.blue, dark.blue].join('/') +
        '，墙面蓝通道邻差 ' +
        indirect.variation +
        ' → ' +
        clean.variation
    )
    assert.equal(direct.blue, 0)
    assert.ok(indirect.blue > indirect.red * 1.5 && indirect.blue > 0)
    assert.ok(clean.variation < indirect.variation && clean.blue > 0)
    assert.notEqual(aperture.image, indirect.image)
    assert.ok(reflection.blue > dark.blue && reflection.blue > reflection.red)
    const paint = await read(14),
      updated = await read(15),
      sky = await read(16),
      black = await read(17)
    assert.ok(paint.red > paint.green && updated.green > updated.red)
    assert.ok(sky.green > black.green && sky.green > sky.blue)
    assert.equal((await read(14)).image, paint.image)
    assert.equal((await read(12)).image, reflection.image)
    assert.equal((await read(10)).image, clean.image)
    assert.deepEqual(await read(1), a)
    assert.deepEqual(await read(18), a)
    assert.deepEqual(await read(19), a)
    const left = await read(20),
      right = await read(21)
    t.diagnostic('聚光目标左右移位前后红色总量 ' + [left.left, left.right, right.left, right.right].join('/'))
    assert.ok(left.left > left.right && right.right > right.left)
    const lamp = await read(22),
      denoised = await read(23),
      glow = await read(24),
      wide = await read(25),
      narrow = await read(26)
    t.diagnostic(
      '单像素发光点直出、降噪、扩散和两种极端肩宽 ' +
        [lamp, denoised, glow, wide, narrow].map((x) => x.center).join('/')
    )
    assert.ok(lamp.center > 0 && lamp.center === denoised.center)
    assert.ok(glow.red - glow.center > lamp.red - lamp.center)
    assert.equal(wide.center, lamp.center)
    assert.ok(narrow.center > 0 && narrow.center < wide.center)
    await page.reload()
    assert.deepEqual(await read(1), a)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
