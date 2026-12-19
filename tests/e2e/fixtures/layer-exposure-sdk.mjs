import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const sdk = join(root, 'node_modules/@framegantry/sdk')
assert.ok(
  createRequire(import.meta.url)
    .resolve('@framegantry/sdk')
    .startsWith(sdk)
)
const leaf = 'layer-exposure-proof'
const component = join(root, 'components/shots', leaf)
const output = join(root, 'out', leaf)
mkdirSync(join(component, 'src'), { recursive: true })
mkdirSync(output, { recursive: true })
const manifest = JSON.parse(readFileSync(join(sdk, 'components/shots/terrain-flyover/manifest.json'), 'utf8'))
manifest.id = 'shot.' + leaf
manifest.modality = 'mixed'
manifest.timing.durationFrames = 12
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(
  join(component, 'src/index.ts'),
  `
export default {
  mount(el, opts) {
    const T = opts.three
    const translucent = opts.slots?.label === 'transparent'
    if (!translucent) opts.scene.background = new T.Color().setRGB(0.08,0.08,0.08)
    const hdr = new T.Mesh(new T.PlaneGeometry(20,20), new T.MeshBasicMaterial({
      color:new T.Color().setRGB(1.25,1.25,1.25), transparent:translucent, opacity:translucent?0.5:1
    }))
    opts.scene.add(hdr)
    opts.dom.tree({id:'hudPlate',style:{x:3,y:4,w:19,h:18,background:'color.surface'}})
  }
}`
)

// The sealed layer-colour path already exposes real alpha capture. Add a
// declared layers LUT to consume it, without replacing a renderer or shader.
const alphaLeaf = leaf + '-alpha'
const alphaComponent = join(root, 'components/shots', alphaLeaf)
mkdirSync(join(alphaComponent, 'src'), { recursive: true })
const lut = JSON.stringify({
  lutVersion: 'fglut/1.1.0',
  id: 'grade.alpha-layer-proof',
  version: '1.0.0',
  scope: 'layers',
  layers: ['backdrop'],
  includesDisplayReference: false,
  domain: 'srgb',
  range: 'full',
  dim: 2,
  // Nonidentity layer grade, but its red axis is unchanged. The alpha
  // witness below uses a purely red backdrop and a purely blue target.
  entries: [0, 0, 0, 255, 0, 0, 0, 250, 0, 255, 250, 0, 0, 0, 250, 255, 0, 250, 0, 250, 250, 255, 250, 250]
})
writeFileSync(join(alphaComponent, 'grade.json'), lut)
writeFileSync(
  join(alphaComponent, 'manifest.json'),
  JSON.stringify({
    ...manifest,
    id: 'shot.' + alphaLeaf,
    assets: [
      ...manifest.assets,
      {
        path: 'grade.json',
        sha256: createHash('sha256').update(lut).digest('hex'),
        bytes: Buffer.byteLength(lut),
        required: true,
        kind: 'other'
      }
    ]
  })
)
writeFileSync(
  join(alphaComponent, 'src/index.ts'),
  readFileSync(join(component, 'src/index.ts'), 'utf8')
    .replace("opts.slots?.label === 'transparent'", 'true')
    .replace('setRGB(1.25,1.25,1.25)', 'setRGB(0,0,0.125)')
    .replace('\n  }\n}', '\n  },\n  drawAt(ctx){ctx.fill("color.surface")}\n}')
)

// Scene colour is deliberately non-commutative: a scene LUT halves display RGB.
// It shares the target's actual composite writer, unlike the capture-only layers LUT.
const gradeLeaf = leaf + '-grade'
const gradeComponent = join(root, 'components/shots', gradeLeaf)
mkdirSync(join(gradeComponent, 'src'), { recursive: true })
const gradeLut = JSON.stringify({
  lutVersion: 'fglut/1.1.0',
  id: 'grade.half-display-rgb',
  version: '1.0.0',
  scope: 'scene',
  domain: 'srgb',
  range: 'full',
  dim: 2,
  entries: [0, 0, 0, 128, 0, 0, 0, 128, 0, 128, 128, 0, 0, 0, 128, 128, 0, 128, 0, 128, 128, 128, 128, 128]
})
writeFileSync(join(gradeComponent, 'grade.json'), gradeLut)
writeFileSync(
  join(gradeComponent, 'manifest.json'),
  JSON.stringify({
    ...manifest,
    id: 'shot.' + gradeLeaf,
    assets: [
      ...manifest.assets,
      {
        path: 'grade.json',
        sha256: createHash('sha256').update(gradeLut).digest('hex'),
        bytes: Buffer.byteLength(gradeLut),
        required: true,
        kind: 'other'
      }
    ]
  })
)
writeFileSync(join(gradeComponent, 'src/index.ts'), readFileSync(join(component, 'src/index.ts')))

const fps = 24
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
for (const field of [
  'post.bloom.strength',
  'post.grain.amount',
  'post.vignette',
  'post.occlusion.strength',
  'post.dof.aperture'
])
  theme.semantic[field] = '0'
const halfOpen = { x: 40, y: 32, w: 40, h: 40 }
const regional = { instance: 'paint', gain: 3, region: halfOpen }
const variants = [
  ['omitted', {}],
  ['unit', { layerExposure: { ...regional, gain: 1 } }],
  ['local', { layerExposure: { instance: 'paint', gain: 3 } }],
  ['region', { layerExposure: regional }],
  ['whole', { exposureGain: 3 }]
]
const builds = []
for (const [width, height] of [
  [192, 108],
  [224, 124]
]) {
  const components = ['paint', 'sibling'].map((path, i) => ({
    path,
    stage: 'three',
    rect: { x: (i * width) / 2, y: 0, w: width / 2, h: height },
    component: { id: 'shot.' + leaf, version: '1.0.0' }
  }))
  async function build(group, middle, nodes = components, chosenTheme = theme) {
    const id = group + '-' + width
    const result = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id, width, height, fps, durationFrames: 12, seed: 8 },
        theme: { base: themeId },
        components: nodes,
        camera: {
          shots: [0, 4, 8].map((from) => ({
            from,
            to: from + 3,
            subject: 'sibling',
            reference: { stage: 'three' },
            ...(from === 4 ? middle : {})
          }))
        }
      },
      { root, theme: chosenTheme, themeId, outDir: join(output, id), subframe: true }
    )
    const resolved = result.plan.components.find(({ instancePath }) => instancePath === 'paint')
    assert.ok(resolved?.capabilities.requiresThree)
    return result.artifact.entry
  }
  for (const [name, extra, error, nodes] of [
    [
      'overlap',
      { exposureGain: 1, layerExposure: regional },
      /E_SHOT_EXPOSURE_OVERLAP.*shot\[4,7\]\.exposureGain \(scope:scene.*shot\[4,7\]\.layerExposure \(scope:region, instance:paint\)/
    ],
    ['unknown', { layerExposure: { ...regional, instance: 'absent' } }, /E_SHOT_EXPOSURE_TARGET/],
    [
      'non-three',
      { layerExposure: { ...regional, instance: 'title' } },
      /E_SHOT_EXPOSURE_TARGET/,
      [
        ...components,
        { path: 'title', stage: 'dom', component: { id: 'layout.title-card', version: '1.0.0' }, slots: { title: 'A' } }
      ]
    ],
    ['outside', { layerExposure: { ...regional, region: { x: width, y: 0, w: 1, h: 1 } } }, /E_SHOT_EXPOSURE_REGION/],
    [
      'later',
      { layerExposure: regional },
      /E_SHOT_EXPOSURE_TARGET/,
      [{ ...components[0], startFrame: 8, durationFrames: 4 }, components[1]]
    ]
  ]) {
    await assert.rejects(build(name, extra, nodes), error)
  }
  const entries = {}
  for (const [name, extra] of variants) entries[name] = await build(name, extra)
  const alphaNodes = [
    {
      ...components[0],
      component: { id: 'shot.' + alphaLeaf, version: '1.0.0' }
    },
    components[1]
  ]
  const alpha = {}
  for (const [name, extra] of [
    ['alpha-control', {}],
    ['alpha-region', { layerExposure: regional }]
  ]) {
    const redBackdrop = { ...theme, semantic: { ...theme.semantic, 'color.surface': '#c80000' } }
    const entry = await build(name, extra, alphaNodes, redBackdrop)
    alpha[name] = {
      three: join(dirname(entry), 'capture-pages/index.layer-three.html'),
      backdrop: join(dirname(entry), 'capture-pages/index.layer-backdrop.html')
    }
    for (const source of Object.values(alpha[name])) readFileSync(source)
  }
  builds.push({ width, height, entries, alpha })
}
const gradeRegion = { x: 24, y: 176, w: 60, h: 48 }
const gradeRuns = {}
for (const [name, local, caption] of [
  ['grade-control', false, false],
  ['grade-exposed', true, false],
  ['caption-control', false, true],
  ['caption-exposed', true, true]
]) {
  const { artifact } = await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: name, width: 320, height: 240, fps, durationFrames: 12, seed: 8 },
      theme: { base: themeId },
      components: [
        { path: 'paint', stage: 'three', component: { id: 'shot.' + gradeLeaf, version: '1.0.0' } },
        ...(caption
          ? [
              {
                path: 'caption',
                stage: 'dom',
                rect: { x: 8, y: 0, w: 144, h: 240 },
                component: { id: 'hud.subtitle-bar', version: '1.0.0' },
                slots: { text: 'MMMMMMMMMMMMMM', speaker: 'Proof' }
              }
            ]
          : [])
      ],
      camera: {
        shots: [
          {
            from: 0,
            to: 11,
            subject: 'paint',
            reference: { stage: 'three' },
            ...(local ? { layerExposure: { instance: 'paint', gain: 3, region: gradeRegion } } : {})
          }
        ]
      }
    },
    {
      root,
      theme,
      themeId,
      outDir: join(output, name),
      subframe: true,
      ...(caption ? { displayReferenceInstances: ['caption'] } : {})
    }
  )
  gradeRuns[name] = caption ? { normal: artifact.entry, scene: artifact.exposurePage } : { normal: artifact.entry }
}
if (process.argv.includes('--compile-only')) process.exit(0)
const software = process.argv.includes('--software')
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: [
    '--no-sandbox',
    '--allow-file-access-from-files',
    '--force-color-profile=srgb',
    ...(software
      ? ['--disable-gpu', '--disable-gpu-rasterization', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : ['--use-gl=angle', '--use-angle=gl-egl'])
  ]
})
async function open(page, entry) {
  const problems = []
  page.on('pageerror', (error) => problems.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text())
  })
  try {
    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load', timeout: 10_000 })
    await page.evaluate(() =>
      Promise.race([
        window.__ready ?? Promise.reject(Error('no host ready signal')),
        new Promise((_, reject) => setTimeout(() => reject(Error('host ready timed out')), 8000))
      ])
    )
  } catch (error) {
    throw new Error(entry + ': ' + error + '\n' + problems.join('\n'), { cause: error })
  }
}
const renderColor = (radiance) => {
  const y = radiance / (1 + radiance)
  return Math.round((1.055 * y ** (1 / 2.4) - 0.055) * 255)
}
try {
  const evidence = []
  for (const { width, height, entries, alpha } of builds) {
    const observations = {}
    for (const [name, entry] of Object.entries(entries)) {
      const page = await browser.newPage()
      try {
        const errors = []
        const records = []
        page.on('pageerror', (error) => errors.push(String(error)))
        page.on('console', (message) => {
          const prefix = '__renderSdk:shot-exposure '
          if (message.text().startsWith(prefix)) records.push(JSON.parse(message.text().slice(prefix.length)))
        })
        await page.setViewport({ width, height, deviceScaleFactor: width === 192 ? 1 : 2 })
        await open(page, entry)
        const canvasBox = await page.$eval('canvas[data-instance="paint"]', (canvas) => [
          canvas.width,
          canvas.height,
          canvas.getBoundingClientRect().width,
          canvas.parentElement.getBoundingClientRect().width
        ])
        assert.deepEqual(
          canvasBox,
          [width, height, width, width / 2],
          'parent clips the logical canvas, not rescales it'
        )
        const frames = []
        for (const frame of [7, 3, 8, 4, 7]) {
          records.length = 0
          await page.evaluate(
            ({ name, width, frame, fps }) => {
              window.__timelines[name + '-' + width].time(frame / fps)
            },
            { name, width, frame, fps }
          )
          const image = Buffer.from(await page.screenshot())
          const colors = await page.evaluate(
            async ({ b64, width, height }) => {
              const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))]))
              const ctx = new OffscreenCanvas(width, height).getContext('2d')
              ctx.drawImage(bitmap, 0, 0, width, height)
              bitmap.close()
              // Export/device scaling can filter over one adjacent logical pixel.
              // Exact edge neighbors are checked on the unscaled output; the same
              // logical rectangle is checked on both sides after DPR scaling.
              const margin = width === 192 ? 0 : 1
              const probes = {
                leftExterior: [39 - margin, 48],
                leftInterior: [40 + margin, 48],
                rightInterior: [79 - margin, 48],
                rightExterior: [80 + margin, 48],
                topExterior: [59, 31 - margin],
                topInterior: [59, 32 + margin],
                bottomInterior: [59, 71 - margin],
                bottomExterior: [59, 72 + margin],
                sibling: [width / 2 + 59, 48],
                hud: [7, 10]
              }
              return Object.fromEntries(
                Object.entries(probes).map(([key, [x, y]]) => [key, [...ctx.getImageData(x, y, 1, 1).data]])
              )
            },
            { b64: image.toString('base64'), width, height }
          )
          const digest = createHash('sha256').update(image).digest('hex')
          frames.push({ digest, colors, records: [...records] })
        }
        assert.deepEqual(errors, [])
        observations[name] = frames
      } finally {
        await page.close()
      }
    }
    const { omitted, unit, local, region, whole } = observations
    for (const example of [unit, local, region, whole]) {
      for (const frame of [1, 2]) assert.equal(example[frame].digest, omitted[frame].digest)
      assert.deepEqual(example[0], example[4], 'cold vs reverse seek of the same frame')
      assert.deepEqual(example[0].colors.hud, omitted[0].colors.hud)
    }
    assert.equal(unit[0].digest, omitted[0].digest)
    assert.notEqual(omitted[0].colors.hud[0], omitted[0].colors.leftInterior[0])
    for (const [key, sample] of Object.entries(omitted[0].colors)) {
      if (key === 'hud') continue
      assert.ok(Math.abs(sample[0] - renderColor(1.25)) <= 2, JSON.stringify({ key, sample, width }))
      assert.ok(Math.abs(whole[0].colors[key][0] - renderColor(3.75)) <= 2)
      assert.equal(local[0].colors[key][3], sample[3])
      assert.equal(region[0].colors[key][3], sample[3])
      assert.deepEqual(local[0].colors[key], key === 'sibling' ? sample : whole[0].colors[key])
      assert.deepEqual(
        region[0].colors[key],
        key.endsWith('Interior') ? local[0].colors[key] : sample,
        JSON.stringify({ key, width, pixels: region[0].colors, records: region[0].records })
      )
    }
    assert.deepEqual(
      region[0].records.map(({ instance, gain, region: r, apply }) => [instance, gain, r, apply]),
      [['paint', 3, halfOpen, 'three-scene-composite']]
    )
    assert.deepEqual(
      local[0].records.map(({ instance }) => instance),
      ['paint']
    )
    assert.deepEqual(whole[0].records.map(({ instance }) => instance).sort(), ['paint', 'sibling'])
    const alphaSamples = {}
    const overlapSamples = {}
    for (const [name, pages] of Object.entries(alpha)) {
      const page = await browser.newPage()
      try {
        await page.setViewport({ width, height, deviceScaleFactor: width === 192 ? 1 : 2 })
        const captures = {}
        for (const [layer, entry] of Object.entries(pages)) {
          await open(page, entry)
          await page.evaluate(
            ({ id, fps }) => {
              window.__timelines[id].time(7 / fps)
            },
            { id: name + '-' + width, fps }
          )
          const capture = Buffer.from(await page.screenshot({ omitBackground: true }))
          writeFileSync(join(output, name + '-' + width + '-' + layer + '.png'), capture)
          captures[layer] = capture.toString('base64')
        }
        const result = await page.evaluate(
          async ({ captures, width, height }) => {
            const imageOf = (b64) => createImageBitmap(new Blob([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))]))
            const three = await imageOf(captures.three)
            const background = await imageOf(captures.backdrop)
            const ctx = new OffscreenCanvas(width, height).getContext('2d', { colorSpace: 'srgb' })
            const read = () => (width === 192 ? [39, 40] : [38, 41]).map((x) => [...ctx.getImageData(x, 48, 1, 1).data])
            ctx.drawImage(three, 0, 0, width, height)
            const foreground = read()
            ctx.clearRect(0, 0, width, height)
            ctx.drawImage(background, 0, 0, width, height)
            const backdrop = read()
            ctx.globalCompositeOperation = 'source-over'
            ctx.drawImage(three, 0, 0, width, height)
            const composited = read()
            three.close()
            background.close()
            return { foreground, backdrop, composited }
          },
          { captures, width, height }
        )
        alphaSamples[name] = result.foreground
        overlapSamples[name] = { backdrop: result.backdrop, composited: result.composited }
      } finally {
        await page.close()
      }
    }
    const alphaControl = alphaSamples['alpha-control']
    const alphaRegion = alphaSamples['alpha-region']
    assert.deepEqual(alphaControl[0], alphaRegion[0])
    assert.ok(
      alphaControl.every((pixel) => pixel[3] === 128),
      JSON.stringify(alphaControl)
    )
    assert.equal(alphaRegion[1][3], alphaControl[1][3])
    assert.ok(alphaRegion[1][2] > alphaControl[1][2] + 20)
    for (const name of Object.keys(alpha)) {
      const { backdrop, composited } = overlapSamples[name]
      for (const i of [0, 1]) {
        assert.deepEqual(backdrop[i], [200, 0, 0, 255], 'same-pixel backdrop stays red and opaque')
        const front = alphaSamples[name][i]
        assert.deepEqual(front.slice(0, 2), [0, 0], 'foreground must not contribute red or green')
        const a = front[3] / 255
        // The captured PNGs are already tone-mapped straight sRGB; compare source-over
        // in that display space, not a sum of unencoded scene-linear radiance.
        const expected = front.slice(0, 3).map((channel, c) => Math.round(channel * a + backdrop[i][c] * (1 - a)))
        assert.ok(expected.every((channel, c) => Math.abs(channel - composited[i][c]) <= 1))
        assert.equal(composited[i][3], 255)
      }
    }
    const overlapBefore = overlapSamples['alpha-control'].composited
    const overlapAfter = overlapSamples['alpha-region'].composited
    assert.deepEqual(overlapBefore[0], overlapAfter[0], 'the outside screen pixel is byte-identical')
    assert.deepEqual(
      overlapBefore[1].slice(0, 2),
      overlapAfter[1].slice(0, 2),
      'exposure cannot reach the red underlay at the very same pixel'
    )
    assert.ok(overlapAfter[1][2] > overlapBefore[1][2] + 10)
    evidence.push({ width, height, ...observations, alphaSamples, overlapSamples })
  }
  const gradeSamples = {}
  for (const [name, pages] of Object.entries(gradeRuns)) {
    gradeSamples[name] = {}
    for (const [kind, entry] of Object.entries(pages)) {
      const page = await browser.newPage()
      try {
        await page.setViewport({ width: 320, height: 240 })
        const writes = []
        page.on('console', (message) => {
          if (message.text().startsWith('__renderSdk:shot-exposure '))
            writes.push(JSON.parse(message.text().slice('__renderSdk:shot-exposure '.length)))
        })
        await open(page, entry)
        writes.length = 0
        await page.evaluate(
          ({ name, fps }) => {
            window.__timelines[name].time(7 / fps)
          },
          { name, fps }
        )
        const screenshot = Buffer.from(await page.screenshot())
        writeFileSync(join(output, name + '-' + kind + '.png'), screenshot)
        const pixels = await page.evaluate(async (b64) => {
          const image = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))]))
          const c = new OffscreenCanvas(320, 240).getContext('2d')
          c.drawImage(image, 0, 0)
          image.close()
          const read = (x, y, w = 1, h = 1) => [...c.getImageData(x, y, w, h).data]
          const caption = document.querySelector('.__inst[data-instance="caption"]')
          const glyphSpans = [...(caption?.querySelectorAll('span') ?? [])].filter((n) => n.textContent === 'M')
          const glyphBounds = glyphSpans.map((n) => {
            const { x, y, width, height } = n.getBoundingClientRect()
            return { x, y, width, height, color: getComputedStyle(n).color }
          })
          return {
            inside: read(42, 205),
            outside: read(108, 205),
            // Compare independently occupied glyph patches on either side of x=84.
            glyphInside: read(30, 200, 43, 20),
            glyphOutside: read(91, 200, 45, 20),
            glyphBounds
          }
        }, screenshot.toString('base64'))
        gradeSamples[name][kind] = { ...pixels, writes }
      } finally {
        await page.close()
      }
    }
  }
  const sceneControl = gradeSamples['grade-control'].normal
  const sceneExposed = gradeSamples['grade-exposed'].normal
  const multiplySrgb = (x) => (x * 128) / 255
  const forward = Math.round(multiplySrgb(renderColor(3.75)))
  const badDisplay = multiplySrgb(renderColor(1.25)) / 255
  const badLinear = ((badDisplay + 0.055) / 1.055) ** 2.4
  const reversed = renderColor((3 * badLinear) / (1 - badLinear))
  assert.ok(Math.abs(reversed - forward) > 20, { forward, reversed })
  for (const c of sceneExposed.inside.slice(0, 3)) assert.ok(Math.abs(c - forward) <= 2 && Math.abs(c - reversed) > 20)
  for (const c of sceneControl.inside.slice(0, 3)) assert.ok(Math.abs(c - multiplySrgb(renderColor(1.25))) <= 2)
  assert.deepEqual(sceneExposed.outside, sceneControl.outside)
  assert.deepEqual(
    sceneExposed.writes.map(({ instance, gain, region, apply }) => [instance, gain, region, apply]),
    [['paint', 3, gradeRegion, 'three-scene-composite']]
  )
  const captionControl = gradeSamples['caption-control']
  const captionExposed = gradeSamples['caption-exposed']
  assert.deepEqual(
    captionExposed.scene.inside,
    sceneExposed.inside,
    'scene capture excludes the subtitle display layer'
  )
  assert.deepEqual(captionControl.scene.inside, sceneControl.inside)
  assert.deepEqual(captionControl.normal.glyphBounds, captionExposed.normal.glyphBounds)
  for (const label of ['glyphInside', 'glyphOutside']) {
    const before = captionControl.normal[label]
    const after = captionExposed.normal[label]
    assert.deepEqual(after, before)
    const litGlyphPixels = before.filter((byte, i) => i % 4 === 0 && byte > 180)
    assert.ok(litGlyphPixels.length > 8, label + ' must contain visibly styled glyph ink, not only the backing')
    assert.notDeepEqual(before, captionExposed.scene[label], label + ' must be absent from the scene capture')
  }
  const report = { forward, reversed, sceneControl, sceneExposed, captionControl, captionExposed }
  writeFileSync(join(output, 'grade-and-subtitle-receipt.json'), JSON.stringify(report, null, 2))
  writeFileSync(join(output, 'receipt.json'), JSON.stringify(evidence, null, 2))
} finally {
  await browser.close()
}
