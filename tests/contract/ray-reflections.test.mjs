import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import test from 'node:test'
import { compileAssembly } from '@framegantry/compiler'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'
import { engineComponentRoot, fixtureManifest, fixtureTheme } from '../helpers/engine-fixtures.ts'
import puppeteer from 'puppeteer-core'

function mount(el, ctx) {
  const T = ctx.three,
    scene = new T.Scene()
  ctx.camera.position.set(0, 0, 5)
  ctx.camera.lookAt(0, 0, 0)
  const mirror = new T.Mesh(new T.PlaneGeometry(4, 4), new T.MeshBasicMaterial({ color: 0x151515 }))
  // 光源在相机背后，只有反射射线能命中它。
  const panel = new T.InstancedMesh(
    new T.BoxGeometry(3, 3, 0.1),
    new T.MeshStandardMaterial({ emissive: 0x2266ff, emissiveIntensity: 2 }),
    1
  )
  panel.setMatrixAt(0, new T.Matrix4().makeTranslation(0, 0, 6))
  const cover = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ color: 0xff0000 }))
  cover.position.z = 1
  scene.add(mirror, panel, cover)
  el.graph = ctx.scene3d.renderGraph({
    width: 96,
    height: 64,
    output: 'room',
    maxBytes: 1000000,
    passes: [
      {
        id: 'room',
        kind: 'scene',
        scene,
        rayReflections: {
          staticMeshes: [panel],
          receivers: [{ mesh: mirror, strength: 1 }],
          maxTriangles: 12,
          maxDistance: 30
        }
      }
    ]
  })
  el.seek = (frame) => {
    mirror.rotation.y = frame === 2 ? 0.42 : 0
    cover.visible = frame === 3
    mirror.visible = frame !== 4
  }
}
test('反射能命中机位后方的发光实例，响应镜面旋转、隐藏与遮挡，跳帧和重载可复现', { timeout: 90000 }, async () => {
  const root = process.cwd()
  mkdirSync('out', { recursive: true })
  const temp = mkdtempSync(join(root, 'out/ray-reflections-'))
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
      rayReflections: true,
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
      ...EXPECTED_GL_FLAGS,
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
        const p = 4 * (32 * 96 + 48)
        return [...data.slice(p, p + 3)]
      }, f)
    const a = await read(1)
    assert.ok(a[2] > a[0] + 40, JSON.stringify(a))
    const miss = await read(2)
    assert.ok(miss[2] < a[2] && Math.abs(miss[2] - miss[0]) <= 2)
    const front = await read(3)
    assert.ok(front[0] > front[2] + 40)
    const hidden = await read(4)
    assert.ok(hidden[2] < a[2])
    assert.deepEqual(await read(1), a)
    await page.reload()
    assert.deepEqual(await read(1), a)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
