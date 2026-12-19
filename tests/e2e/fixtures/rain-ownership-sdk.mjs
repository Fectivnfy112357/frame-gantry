import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const themeId = 'dark-grid'
const outDir = join(root, 'out/rain-owner')
mkdirSync(outDir, { recursive: true })
const width = 320
const height = 180
const fps = 24
const component = (path, startFrame, durationFrames, x, label) => ({
  path,
  startFrame,
  durationFrames,
  rect: { x, y: 0, w: width / 2, h: height },
  stage: 'three',
  component: { id: 'shot.rain-shelter', version: '1.0.0' },
  slots: { label: JSON.stringify(label) }
})
const rainRect = { min: [-2, -1], max: [0, 1] }
const rain = { rainRect, shelterRects: [], activeSeconds: [0.25, 0.5] }
const dry = { rainRect: null, shelterRects: [], activeSeconds: [0, 0.5] }
const layers = [
  component('wet-yard', 0, 12, 0, rain),
  component('new-yard', 12, 12, 0, dry),
  component('other-yard', 0, 24, width / 2, dry)
]
const build = (name, layers) =>
  compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'rain-owner', width, height, fps, durationFrames: 24, seed: 8 },
      theme: { base: themeId, overrides: { 'post.grain.amount': '0' } },
      components: layers
    },
    { root, outDir: join(outDir, name), themeId, theme: loadTheme(root, themeId) }
  )
const ordinary = await build('ordinary', layers)
const reversed = await build('reversed', [...layers].reverse())

const executablePath = process.env.FRAMEGANTRY_CONTACT_CHROME
assert.ok(executablePath)
const browser = await puppeteer.launch({
  executablePath,
  protocolTimeout: 16_000,
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--allow-file-access-from-files',
    '--use-gl=angle',
    '--use-angle=gl-egl'
  ]
})
try {
  const errors = []
  const open = async (entry) => {
    const page = await browser.newPage()
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.setViewport({ width, height })
    await page.evaluateOnNewDocument(() => {
      // Observe the installed runtime's actual cameras and CSS canvases without
      // changing scene inputs, the view, frame, materials or render path.
      const mounts = new Map()
      let adapter
      Object.defineProperty(window, '__renderSdkThreeAdapter', {
        get: () => adapter,
        set(source) {
          adapter = {
            ...source,
            installThreeRuntime(win) {
              const runtime = source.installThreeRuntime(win)
              return {
                ...runtime,
                create(el, config, track) {
                  const api = runtime.create(el, config, track)
                  mounts.set(config.instancePath, api)
                  return api
                }
              }
            }
          }
        }
      })
      window.__rainOwnerProbe = mounts
    })
    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load', timeout: 15_000 })
    await page.evaluate(async () => {
      await window.__ready
    })
    return page
  }
  const sample = async (page, frame) => {
    await page.evaluate(
      (frame, fps) => {
        window.__timelines['rain-owner'].time(frame / fps)
      },
      frame,
      fps
    )
    return Buffer.from(await page.screenshot())
  }
  function retain(name, image) {
    writeFileSync(join(outDir, name + '.png'), image)
    return image
  }
  // Each half-width host panel clips a full-size Three canvas. Both probes
  // must land in its left half; -3 is outside the rain but still on the yard.
  const world = { wet: [-1, 0, 0], outside: [-3, 0, 0], separate: [-1, 0, 0], separateOutside: [-3, 0, 0] }
  function project(page, left) {
    return page.evaluate(
      ({ left, world, rainRect }) => {
        const mounts = window.__rainOwnerProbe
        const T = window.THREE
        const rainAt = ([x, , z]) =>
          x >= rainRect.min[0] && x < rainRect.max[0] && z >= rainRect.min[1] && z < rainRect.max[1]
        return Object.fromEntries(
          Object.entries(world).map(([name, coordinates]) => {
            const owner = name.startsWith('separate') ? 'other-yard' : left
            const api = mounts.get(owner)
            if (!api) throw new Error('missing actual mount ' + owner)
            const canvas = api.renderer.domElement
            const rect = canvas.getBoundingClientRect()
            const camera = api.camera
            const p = new T.Vector3(...coordinates).project(camera)
            const pixel = [
              Math.floor(rect.left + ((p.x + 1) * rect.width) / 2),
              Math.floor(rect.top + ((1 - p.y) * rect.height) / 2)
            ]
            const ray = new T.Raycaster()
            ray.setFromCamera(
              new T.Vector2(
                (2 * (pixel[0] + 0.5 - rect.left)) / rect.width - 1,
                1 - (2 * (pixel[1] + 0.5 - rect.top)) / rect.height
              ),
              camera
            )
            const meshes = []
            api.scene.traverseVisible((object) => {
              if (object.isMesh) meshes.push(object)
            })
            const hit = meshes.length === 1 ? ray.intersectObject(meshes[0], false)[0]?.point.toArray() : undefined
            return [
              name,
              {
                owner,
                pixel,
                intendedWorld: coordinates,
                groundHit: hit ?? null,
                meshCount: meshes.length,
                inRainRect: hit ? rainAt(hit) : null,
                canvas: [rect.left, rect.top, rect.width, rect.height],
                ndc: p.toArray(),
                camera: { position: camera.position.toArray(), fov: camera.fov, aspect: camera.aspect }
              }
            ]
          })
        )
      },
      { left, world, rainRect }
    )
  }

  const warm = await open(ordinary.artifact.entry)
  const pre = retain('pre-rain', await sample(warm, 5))
  const preProjection = await project(warm, 'wet-yard')
  const wet = retain('active-rain', await sample(warm, 6))
  const activeProjection = await project(warm, 'wet-yard')
  retain('last-warm-frame', await sample(warm, 11))
  const cut = retain('warm-cut', await sample(warm, 12))
  const cutProjection = await project(warm, 'new-yard')
  const replay = retain('reverse-seek', await sample(warm, 6))
  const projections = [preProjection, activeProjection, cutProjection]
  writeFileSync(join(outDir, 'projection.json'), JSON.stringify({ rainRect, projections }, null, 2))
  const points = projections.map((frame) =>
    Object.fromEntries(Object.entries(frame).map(([name, probe]) => [name, probe.pixel]))
  )
  // Read the delivered PNG, not a canvas that omits the composition layers.
  // This is browser-native decoding; the installed SDK needs no test-only package.
  const table = await warm.evaluate(
    async ({ frames, points, width, height }) => {
      const canvas = new OffscreenCanvas(width, height)
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('could not read captured pixels')
      const result = Object.fromEntries(Object.keys(points[0]).map((name) => [name, []]))
      for (const [i, source] of frames.entries()) {
        const bytes = Uint8Array.from(atob(source), (character) => character.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
        try {
          if (bitmap.width !== width || bitmap.height !== height) throw new Error('unexpected capture size')
          context.clearRect(0, 0, width, height)
          context.drawImage(bitmap, 0, 0)
          for (const [name, [x, y]] of Object.entries(points[i]))
            result[name].push([...context.getImageData(x, y, 1, 1).data])
        } finally {
          bitmap.close()
        }
      }
      return result
    },
    { frames: [pre, wet, cut].map((frame) => frame.toString('base64')), points, width, height }
  )
  writeFileSync(join(outDir, 'ownership.json'), JSON.stringify(table, null, 2))
  await warm.close()
  const cold = await open(ordinary.artifact.entry)
  const coldCut = retain('cold-cut', await sample(cold, 12))
  await cold.close()
  const reverse = await open(reversed.artifact.entry)
  const reversedWet = retain('reordered-wet', await sample(reverse, 6))
  const reversedCut = retain('reordered-cut', await sample(reverse, 12))
  await reverse.close()
  assert.deepEqual(errors, [])
  assert.deepEqual(replay, wet)
  assert.deepEqual(coldCut, cut, 'new scene at the cut must match the cold seek')
  assert.deepEqual(reversedWet, wet, 'disjoint world scopes do not change with declaration order')
  assert.deepEqual(reversedCut, cut)
  for (const frame of projections) {
    for (const [name, probe] of Object.entries(frame)) {
      assert.equal(probe.meshCount, 1, name + ' has one actual ground receiver')
      assert.ok(probe.groundHit, name + ' is a projected ground point rather than background')
      assert.ok(probe.pixel[1] >= 0 && probe.pixel[1] < height, JSON.stringify(probe))
      assert.ok(
        name.startsWith('separate')
          ? probe.pixel[0] >= width / 2 && probe.pixel[0] < width
          : probe.pixel[0] >= 0 && probe.pixel[0] < width / 2,
        JSON.stringify(probe)
      )
      assert.equal(probe.inRainRect, name === 'wet' || name === 'separate', JSON.stringify(probe))
    }
  }
  assert.notDeepEqual(table.wet[0], table.wet[1], 'rain must change the center within its actual coverage')
  assert.deepEqual(table.wet[0], table.wet[2], 'new dry local surface does not inherit the preceding rain')
  assert.deepEqual(table.outside[0], table.outside[1], 'outside the rain rect stays untouched')
  assert.deepEqual(
    table.outside[1],
    table.separateOutside[1],
    'same world point in the dry yard is the same color at the active second'
  )
  assert.notDeepEqual(
    table.wet[1],
    table.separate[1],
    'covered left point and dry right counterpart differ at the same second'
  )
  assert.deepEqual(table.separate[0], table.separate[1], 'equal local surface ids may not mix even in one output')
  assert.deepEqual(table.separate[1], table.separate[2])
  // The static source and the wetness overlap at -1, but not -2.25.
  // A full wet overlay must equal wet-only, not the static color drawn on top.
  const staticMask = {
    frame: { space: 'world-xz', origin: [-5, 0, -4], axis: 'y-up', units: 'm', transformOwner: 'surface' },
    rect: { min: [-2.5, -1], max: [-0.5, 1] },
    activeSeconds: [0, 0.5],
    amount: 1,
    color: 'color.accent',
    environment: 'wet'
  }
  const composed = await build('static-then-wet', [component('wet-yard', 0, 12, 0, { ...rain, staticMask }), layers[2]])
  const layered = await open(composed.artifact.entry)
  const staticOnly = retain('static-before-rain', await sample(layered, 5))
  const staticAndWet = retain('static-under-rain', await sample(layered, 6))
  const staticPoint = await layered.evaluate(() => {
    const api = window.__rainOwnerProbe.get('wet-yard')
    const canvas = api.renderer.domElement.getBoundingClientRect()
    const p = new window.THREE.Vector3(-2.25, 0, 0).project(api.camera)
    return [
      Math.floor(canvas.left + ((p.x + 1) * canvas.width) / 2),
      Math.floor(canvas.top + ((1 - p.y) * canvas.height) / 2)
    ]
  })
  const variantPoints = { ...points[1], staticOnly: staticPoint }
  const pixels = async (png) =>
    layered.evaluate(
      async ({ blob, positions }) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(blob), (c) => c.charCodeAt(0))]))
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
        return Object.fromEntries(
          Object.entries(positions).map(([name, [x, y]]) => [name, [...ctx.getImageData(x, y, 1, 1).data]])
        )
      },
      { blob: png.toString('base64'), positions: variantPoints }
    )
  const [oldBefore, oldWet, nextBefore, nextWet] = await Promise.all([pre, wet, staticOnly, staticAndWet].map(pixels))
  assert.notDeepEqual(nextBefore.wet, oldBefore.wet, 'static color appears over the dry ground')
  assert.deepEqual(nextWet.wet, oldWet.wet, 'wet is composited over the static base, not underneath')
  assert.notDeepEqual(nextWet.staticOnly, oldWet.staticOnly, 'static color survives outside the rain')
  assert.deepEqual(nextWet.staticOnly, nextBefore.staticOnly)
  for (const key of ['outside', 'separate', 'separateOutside']) {
    assert.deepEqual(nextBefore[key], oldBefore[key], key)
    assert.deepEqual(nextWet[key], oldWet[key], key)
  }
  await sample(layered, 11)
  assert.deepEqual(await sample(layered, 5), staticOnly, 'static state is reconstructible by inverse seek')
  await layered.close()
  // Same births and wet input; only the finite canopy changes between worlds.
  const footprint = { min: [-2, -1], max: [2, 1] }
  const precipitation = { seed: 2, emitterHeight: 2, roofHeight: 1, fallSpeed: 4, ratePerSecond: 96, lifeSeconds: 0.75 }
  const rainLayer = (canopy, enabled = true) => ({
    ...component('yard', 0, 24, 0, {
      rainRect: footprint,
      activeSeconds: [0, 0.375],
      shelterRects: canopy ? [canopy] : [],
      ...(enabled ? { precipitation } : {})
    }),
    rect: { x: 0, y: 0, w: width, h: height }
  })
  const inspectDrops = (page) =>
    page.evaluate(() => {
      const scene = window.__rainOwnerProbe.get('yard').scene
      const drops = scene.getObjectByName('precipitation-drops')
      if (!drops) return null
      const matrix = new window.THREE.Matrix4()
      return Array.from({ length: drops.count }, (_, i) => {
        drops.getMatrixAt(i, matrix)
        return matrix.elements.slice(12, 15)
      })
    })
  const rainfall = async (name, canopy, enabled = true) => {
    const variant = await build(name, [rainLayer(canopy, enabled)])
    const page = await open(variant.artifact.entry)
    const image = retain(name, await sample(page, 10))
    const drops = await inspectDrops(page)
    const coverage = await page.evaluate(() => {
      const scene = window.__rainOwnerProbe.get('yard').scene
      const visible = []
      scene.traverseVisible((object) => {
        if (object.isMesh) visible.push(object)
      })
      const ground = visible.find((mesh) => mesh.material.uniforms?.coverage)
      const uniforms = ground.material.uniforms
      const [cropX, cropZ, stride] = uniforms.cropGrid.value.toArray()
      const [cellsX, cellsZ] = uniforms.fullGrid.value.toArray()
      return {
        meshes: visible.length,
        values: [-1, 1].map((x) => {
          const column = Math.floor(((x + 5) / 10) * cellsX) - cropX
          const row = Math.floor(cellsZ / 2) - cropZ
          return uniforms.coverage.value.image.data[row * stride + column]
        })
      }
    })
    if (enabled) {
      await sample(page, 12)
      await sample(page, 9)
      assert.deepEqual(await sample(page, 10), image, 'drop pixels do not depend on seek order')
      assert.deepEqual(await inspectDrops(page), drops)
      await sample(page, 23)
      assert.deepEqual(await inspectDrops(page), [], 'drops expire on their bound surfaces')
    }
    await page.close()
    return { image, drops, coverage }
  }
  const unroofed = await rainfall('rain-on-dry-ground', null)
  const noEmitter = await rainfall('wet-material-only', null, false)
  const leftShelter = { min: [-2, -1], max: [0, 1] }
  const rightShelter = { min: [0, -1], max: [2, 1] }
  const leftRoof = await rainfall('rain-with-left-roof', leftShelter)
  const rightRoof = await rainfall('rain-with-right-roof', rightShelter)
  assert.deepEqual(noEmitter.coverage, { meshes: 1, values: [1, 1] })
  assert.deepEqual(unroofed.coverage, { meshes: 2, values: [1, 1] }, 'only dry ground and drops; no water mesh')
  assert.deepEqual(leftRoof.coverage, { meshes: 2, values: [0, 1] })
  assert.deepEqual(rightRoof.coverage, { meshes: 2, values: [1, 0] })
  assert.equal(noEmitter.drops, null)
  assert.notDeepEqual(unroofed.image, noEmitter.image, 'visible rain changes the actual installed render')
  assert.ok(unroofed.drops.some(([x, y]) => x < 0 && y < 1 && y > 0))
  assert.ok(unroofed.drops.some(([x, y]) => x > 0 && y < 1 && y > 0))
  for (const [variant, isCovered] of [
    [leftRoof, (x) => x < 0],
    [rightRoof, (x) => x >= 0]
  ]) {
    assert.deepEqual(
      variant.drops,
      unroofed.drops.filter(([x, y]) => !isCovered(x) || y > 1)
    )
    assert.ok(
      variant.drops.some(([x, y]) => isCovered(x) && y > 1),
      'roof does not suppress launches'
    )
  }
  // Same represented age boundary as 3 drops/s at 4/3s, scaled into this
  // composition. An uncovered footprint makes expiry, not collision, decisive.
  const boundaryLayer = rainLayer(null)
  boundaryLayer.slots.label = JSON.stringify({
    rainRect: { min: [6, -1], max: [7, 1] },
    shelterRects: [],
    activeSeconds: [0, 0.875],
    precipitation: { seed: 2, emitterHeight: 0.5, roofHeight: 0.2, fallSpeed: 6, ratePerSecond: 6, lifeSeconds: 1 / 6 }
  })
  const boundary = await build('represented-rain-lifetime-boundary', [boundaryLayer])
  const boundaryPage = await open(boundary.artifact.entry)
  await sample(boundaryPage, 16)
  const atBoundary = await inspectDrops(boundaryPage)
  assert.equal(atBoundary.length, 2)
  assert.ok(atBoundary.flat().every(Number.isFinite), 'both visible drops have valid uploaded matrices')
  await sample(boundaryPage, 18)
  await sample(boundaryPage, 16)
  assert.deepEqual(await inspectDrops(boundaryPage), atBoundary)
  await boundaryPage.close()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
