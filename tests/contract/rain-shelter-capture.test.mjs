import test from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { mkdtempSync, mkdirSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('真实雨棚组件的材质从世界覆盖读取干湿，冷启动和反序跳帧一致', { timeout: 45000 }, async () => {
  const root = process.cwd()
  mkdirSync('out', { recursive: true })
  const outDir = mkdtempSync(resolve('out/rain-shelter-'))
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'rain', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 8 },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'yard',
        stage: 'three',
        component: { id: 'shot.rain-shelter', version: '1.0.0' }
      }
    ]
  }
  const compile = (descriptor, dir) =>
    compileAssembly(descriptor, {
      root,
      outDir: dir,
      packagedComponentRoot: join(root, 'components'),
      toolchainRoot: root,
      theme: loadTheme(root, doc.theme.base, root),
      themeId: doc.theme.base
    })
  const { artifact } = await compile(doc, outDir)
  const emptyDoc = {
    ...doc,
    components: [{ ...doc.components[0], slots: { label: '{"shelterRects":[]}' } }]
  }
  const { artifact: emptyYard } = await compile(emptyDoc, join(outDir, 'empty'))
  const pbr = async (wet) => {
    const tuned = {
      ...doc,
      components: [
        { ...doc.components[0], slots: { label: JSON.stringify({ equalTint: true, roughness: { dry: 0.8, wet } }) } }
      ]
    }
    return (await compile(tuned, join(outDir, 'pbr-' + wet))).artifact
  }
  const sharp = await pbr(0.22)
  const flat = await pbr(0.8)
  const motion = async (label, name) => {
    const entry = { ...doc, components: [{ ...doc.components[0], slots: { label: JSON.stringify(label) } }] }
    return (await compile(entry, join(outDir, name))).artifact
  }
  const movingYard = await motion({ shelterVelocities: [[8, 0]] }, 'moving')
  const movedYard = await motion({ shelterRects: [{ min: [-1, -2], max: [1, 1] }] }, 'moved')
  const wideRain = { rainRect: { min: [-4, -3], max: [4, 3] } }
  const vertical = [{ min: [-1, -2], max: [1, 2] }]
  const horizontal = [{ min: [-2, -1], max: [2, 1] }]
  const swivel = await motion({ ...wideRain, shelterRects: vertical, shelterYaw: [[0, Math.PI * 2]] }, 'turning')
  const swapped = await motion({ ...wideRain, shelterRects: horizontal }, 'horizontal')
  const upright = await motion({ ...wideRain, shelterRects: vertical }, 'vertical')
  const dryFloor = await motion({ ...wideRain, shelterRects: [] }, 'no-roof')
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  })
  try {
    const open = async (entry = artifact.entry) => {
      const page = await browser.newPage()
      await page.setViewport({ width: 320, height: 180 })
      await page.goto(pathToFileURL(entry).href)
      await page.evaluate(() =>
        Promise.race([window.__ready, new Promise((_, rej) => setTimeout(() => rej(new Error('not ready')), 5000))])
      )
      return page
    }
    const sample = async (page, frame) => {
      await page.evaluate((f) => {
        window.__timelines.rain.time(f / 24)
      }, frame)
      return Buffer.from(await page.screenshot())
    }
    const warm = await open()
    const before = await sample(warm, 5)
    const active = await sample(warm, 6)
    const after = await sample(warm, 18)
    const point = (png, x, y) => [...png.data.subarray((y * 320 + x) * 4, (y * 320 + x) * 4 + 4)]
    const dry = PNG.sync.read(before),
      wet = PNG.sync.read(active)
    // Independently projected interior samples: wet unsheltered, under shelter,
    // outside rainfall, and the opposite Z edge (asymmetric in the layout).
    const delta = (a, b, x, y) => Math.max(...point(a, x, y).map((v, i) => Math.abs(v - point(b, x, y)[i])))
    const expired = PNG.sync.read(after)
    assert.ok(delta(dry, wet, 160, 90) > 20)
    assert.ok(delta(dry, wet, 120, 90) < 8)
    assert.ok(delta(dry, wet, 220, 90) < 8)
    assert.ok(delta(dry, wet, 160, 40) > 20)
    assert.ok(delta(dry, wet, 160, 140) < 8)
    assert.ok(delta(dry, expired, 160, 90) < 8)
    assert.equal(Buffer.compare(await sample(warm, 6), active), 0, 'reverse seek')
    const cold = await open()
    assert.equal(Buffer.compare(await sample(cold, 6), active), 0, 'cold replacement')
    await cold.close()
    await warm.close()
    const openYard = await open(emptyYard.entry)
    const emptyBefore = PNG.sync.read(await sample(openYard, 5))
    const emptyWet = PNG.sync.read(await sample(openYard, 6))
    assert.ok(delta(emptyBefore, emptyWet, 120, 90) > 20, 'removing shelter wets its prior footprint')
    assert.ok(delta(emptyBefore, emptyWet, 220, 90) < 8, 'no-shelter yard remains dry outside rain')
    await openYard.close()
    const movingPage = await open(movingYard.entry)
    const movedPage = await open(movedYard.entry)
    const movingStart = await sample(movingPage, 6)
    const movingMid = await sample(movingPage, 12)
    assert.deepEqual(movingStart, active)
    assert.deepEqual(movingMid, await sample(movedPage, 12), '位移两米后等同同一坐标下的静态雨棚')
    const translated = PNG.sync.read(movingMid)
    assert.ok(delta(wet, translated, 120, 90) > 20, '旧棚下重新淋湿')
    assert.ok(delta(wet, translated, 160, 90) > 20, '新棚下停止淋湿')
    await sample(movingPage, 18)
    assert.deepEqual(await sample(movingPage, 6), movingStart, '反序跳回有效窗起点')
    const coldMoving = await open(movingYard.entry)
    assert.deepEqual(await sample(coldMoving, 12), movingMid, '独立页面直接跳到中点')
    await Promise.all([movingPage.close(), movedPage.close(), coldMoving.close()])
    const rotated = await open(swivel.entry)
    const independent = await open(swapped.entry)
    const unturned = await open(upright.entry)
    const noRoof = await open(dryFloor.entry)
    const start = await sample(rotated, 6)
    const turn = await sample(rotated, 12)
    const steady = await sample(independent, 12)
    const prior = await sample(unturned, 12)
    const empty = await sample(noRoof, 12)
    assert.deepEqual(start, await sample(unturned, 6))
    assert.deepEqual(turn, steady, '90 degree rotation and independent axis-swapped roof must render identically')
    const turned = PNG.sync.read(turn)
    assert.ok(delta(turned, PNG.sync.read(prior), 187, 90) > 20, 'rotation actually changed the former wet region')
    assert.ok(delta(turned, PNG.sync.read(empty), 187, 90) > 20, 'new sheltered region does not match open rain')
    await sample(rotated, 18)
    assert.deepEqual(await sample(rotated, 6), start)
    const coldTurn = await open(swivel.entry)
    assert.deepEqual(await sample(coldTurn, 12), turn)
    await Promise.all([rotated.close(), independent.close(), unturned.close(), noRoof.close(), coldTurn.close()])
    const specular = await open(sharp.entry)
    const uniform = await open(flat.entry)
    const at = async (page, n) => PNG.sync.read(await sample(page, n))
    const focus = (a, b) => {
      let sum = 0
      for (let y = 86; y < 94; y++) for (let x = 156; x < 164; x++) sum += delta(a, b, x, y)
      return sum / 64
    }
    assert.ok(focus(await at(specular, 5), await at(uniform, 5)) < 2, 'before coverage, equal materials match')
    assert.ok(
      focus(await at(specular, 6), await at(uniform, 6)) > 10,
      'different roughness at equal tint changes actual reflection'
    )
    assert.ok(focus(await at(specular, 18), await at(uniform, 18)) < 2, 'after coverage, equal materials match')
  } finally {
    await browser.close()
  }
})
