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

// 通过组件入口驱动弯曲的展板，比较投影、薄雾、粒子和主视图遮挡。
function mount(el, ctx) {
  const T = ctx.three,
    api = ctx.scene3d
  const panel = new T.Scene(),
    wall = new T.Scene(),
    air = new T.Scene()
  panel.visible = false
  ctx.scene.add(panel)
  const { geometry } = api.geom.parametric({
    segments: [16, 12],
    position: (u, v) => [(u - 0.5) * 2, (v - 0.5) * 2, 0.1 * Math.sin(u * Math.PI)]
  })
  const field = api.noise3d({ seed: 27, size: 32, cells: 3, octaves: 3, gain: 0.5 })
  const base = { color: 'color.warning', roughness: 0.6, metalness: 0 }
  const material = api.layeredSurface({
    field,
    base,
    layers: [
      {
        ...base,
        color: 'color.danger',
        period: [1, 1, 1],
        offset: [0, 0, 0],
        threshold: [0.3, 0.6],
        amount: 0.8,
        wear: 0.2
      }
    ]
  })
  const skin = api.geom.skin({
    geometry,
    material,
    parent: panel,
    joints: [
      { id: 'base', position: [0, -1, 0] },
      { id: 'tip', parent: 'base', position: [0, 1, 0] }
    ]
  })
  panel.add(new T.AmbientLight(0xffffff, Math.PI))
  const light = new T.OrthographicCamera(-5, 5, 4, -4, 0.1, 20)
  const uniforms = { mapZ: { value: null }, vp: { value: null } }
  const board = new T.Mesh(
    new T.PlaneGeometry(30, 30),
    new T.ShaderMaterial({
      uniforms,
      vertexShader:
        'varying vec3 world;void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}',
      fragmentShader:
        api.depth.glsl +
        'varying vec3 world;uniform sampler2D mapZ;uniform mat4 vp;void main(){float sun=fgShadowVisibility(mapZ,vp,world,.001);gl_FragColor=vec4(.01,.02,.12+.7*sun,1.);}'
    })
  )
  board.position.z = -2
  wall.add(board)
  const fog = api.volume({
    field,
    min: [-5, -4, -1.9],
    max: [5, 4, -0.1],
    period: [2, 2, 2],
    velocity: [1, 0, 0],
    threshold: [0.1, 0.8],
    extinction: 2,
    steps: 12,
    shadowSteps: 2,
    sun: [1, 2, 0],
    color: 'color.text',
    ambient: 0.6
  })
  air.add(fog.mesh)
  const particles = api.particles({
    maxInstances: 10000,
    maxBytes: 600000,
    emitters: [
      {
        id: 'dust',
        seed: 5,
        count: 8000,
        startSeconds: 0,
        spreadSeconds: 0,
        lifeSeconds: 3,
        origin: [0, 0.3, -1],
        extent: [2, 0.25, 0],
        velocity: [0, 0, 0],
        jitter: [0.2, 0.5, 0.2],
        gravity: 9.81,
        radius: 0.028,
        color: '#00ff00',
        opacity: 0.82
      }
    ]
  })
  const shade = { value: 0 }
  api.renderGraph({
    filter: {
      fragment: `
      uniform float shade;
      vec4 fgFilter(vec2 uv,vec4 image,vec3 ray,float distanceToSurface){
        if(shade>0. && distanceToSurface>4. && distanceToSurface<6. && ray.z<-.9)image.rgb*=shade;
        return image;
      }`,
      uniforms: { shade }
    },
    width: 160,
    height: 120,
    maxBytes: 1300000,
    output: 'combined',
    passes: [
      { id: 'combined', kind: 'composite', front: 'air', back: 'opaque', mode: 'over' },
      {
        id: 'air',
        kind: 'scene',
        scene: air,
        scale: 0.5,
        reads: { z: { pass: 'opaque', channel: 'depth' } },
        prepare({ camera, inputs }) {
          fog.setFrame({ camera, depth: inputs.z, seconds: 0 })
        }
      },
      { id: 'opaque', kind: 'composite', mode: 'depth', front: 'wall', back: 'panel' },
      {
        id: 'wall',
        kind: 'scene',
        scene: wall,
        reads: { z: { pass: 'light', channel: 'depth' }, matrix: { pass: 'light', channel: 'viewProjection' } },
        prepare({ inputs }) {
          uniforms.mapZ.value = inputs.z
          uniforms.vp.value = inputs.matrix
        }
      },
      { id: 'panel', kind: 'scene', scene: panel },
      { id: 'light', kind: 'shadow', scene: panel, camera: light }
    ]
  })
  el.seek = (frame) => {
    ctx.camera.position.set(frame === 6 ? 0.7 : 0, 0, 5)
    ctx.camera.lookAt(0, 0, 0)
    light.position.set(frame === 2 ? -4 : 4, 0, 5)
    light.lookAt(0, 0, 0)
    shade.value = frame === 7 ? 0.1 : 0
    const a = frame === 3 ? 0.6 : 0
    skin.setPose([
      [0, 0, 0, 1],
      [0, 0, Math.sin(a), Math.cos(a)]
    ])
    fog.mesh.visible = frame === 4
    particles.drawAt(frame === 5 ? 0.2 : -1)
  }
}

test('组件的阴影、蒙皮、体积和粒子共用实际相机深度，跳帧后可逐像素复现', { timeout: 30000 }, async (t) => {
  const root = process.cwd()
  mkdirSync(join(root, 'out'), { recursive: true })
  const temp = mkdtempSync(join(root, 'out/scene-composition-'))
  const dir = join(temp, 'components/shots/exhibit'),
    id = 'shot.exhibit'
  mkdirSync(join(dir, 'src'), { recursive: true })
  const manifest = fixtureManifest(id, 'three', ['color.text', 'color.warning', 'color.danger'])
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(dir, 'src/index.ts'),
    'export default {mount:' + mount.toString() + ',drawAt({el,clock}){el.seek(clock.localFrame)}}'
  )
  const { artifact } = await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'proof', width: 160, height: 120, fps: 24, durationFrames: 8, seed: 7 },
      theme: { base: 'engine-fixture' },
      components: [{ path: 'exhibit', stage: 'three', component: { id, version: '1.0.0' }, slots: {} }]
    },
    {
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
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader'
    ]
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    await page.goto(pathToFileURL(artifact.entry).href)
    const result = await page.evaluate(async () => {
      await window.__ready
      function frame(f) {
        window.__timelines.proof.time(f / 24, false)
        const gl = document.querySelector('canvas').getContext('webgl2')
        const data = new Uint8Array(160 * 120 * 4)
        gl.readPixels(0, 0, 160, 120, gl.RGBA, gl.UNSIGNED_BYTE, data)
        if (gl.getError() !== gl.NO_ERROR) throw Error('read failed')
        return data
      }
      const a = frame(1)
      const compare = (f) => {
        const b = frame(f)
        let changes = 0,
          center = 0
        for (let i = 0; i < b.length; i += 4) {
          const x = (i / 4) % 160,
            y = Math.floor(i / 640)
          if (b[i] !== a[i] || b[i + 1] !== a[i + 1] || b[i + 2] !== a[i + 2]) {
            changes++
            if (Math.abs(x - 80) < 12 && Math.abs(y - 60) < 8) center++
          }
        }
        return { changes, center }
      }
      const mid = (60 * 160 + 80) * 4
      return {
        rgb: [...a.slice(mid, mid + 3)],
        light: compare(2),
        flex: compare(3),
        fog: compare(4),
        dust: compare(5),
        view: compare(6),
        filtered: compare(7),
        repeat: compare(1)
      }
    })
    assert.deepEqual(errors, [])
    const reason = JSON.stringify(result)
    t.diagnostic(reason)
    assert.ok(result.rgb[0] > result.rgb[2], reason)
    for (const key of ['light', 'flex', 'fog', 'dust', 'view']) assert.ok(result[key].changes > 80, reason)
    for (const key of ['light', 'fog', 'dust']) assert.equal(result[key].center, 0, reason)
    assert.equal(result.filtered.center, 23 * 15, reason)
    assert.ok(result.filtered.changes < 8000, reason)
    assert.equal(result.repeat.changes, 0, reason)
  } finally {
    await browser.close()
  }
})
