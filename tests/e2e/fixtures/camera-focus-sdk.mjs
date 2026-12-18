import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
assert.ok(existsSync(join(root, 'node_modules/@framegantry/sdk/SDK.md')), 'requires a locally installed SDK package')
const width = 320
const height = 180
const fps = 24
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
assert.ok(theme)
const output = join(root, 'out', 'camera-focus')
mkdirSync(output, { recursive: true })

// Reuse the packaged scale witness, untouched. Its middle pillar's front wall is
// z=+1.41; its right-hand scale mast and the fine ticks are at z=-1.50.
// Keep the world and all camera geometry identical across the three control renders.
const path = {
  points: [
    [0, 0, 10],
    [0.001, 0, 10]
  ]
}
const lookAt = { kind: 'point', at: [0, 0, 0] }
const shotFocus = [{ focus: 8.6, range: 1, aperture: 6 }, undefined, { focus: 11.5, range: 1, aperture: 6 }]
async function compileView(id, { viewPath, focus, sharp = false }) {
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id, width, height, fps, durationFrames: 12, seed: 7 },
    theme: { base: themeId },
    components: [
      { path: 'flight', stage: 'three', component: { id: 'shot.scale-flight', version: '1.0.0' }, slots: { speed: 2 } }
    ],
    camera: {
      shots: [{ from: 0, to: 11, subject: 'flight', reference: { stage: 'three' } }],
      plan: {
        id: 'same-view',
        unit: 'declared-scene-unit',
        shots: [0, 4, 8].map((start, index) => ({
          rig: 'dolly',
          span: [start, start + 4],
          ...(viewPath ? { path: viewPath } : {}),
          lookAt,
          ...(focus?.[index] ? { dof: focus[index] } : {})
        }))
      }
    }
  }
  const outDir = join(output, id)
  const { artifact, plan } = await compileAssembly(doc, {
    root,
    outDir,
    subframe: true,
    themeId,
    theme: {
      ...theme,
      semantic: {
        ...theme.semantic,
        'post.grain.amount': '0',
        'post.bloom.strength': '0',
        ...(sharp ? { 'post.dof.aperture': '0' } : {})
      }
    }
  })
  // An unadopted (record-only) camera plan cannot serve as this fixture.
  assert.deepEqual(
    plan.cuts.filter((cut) => cut.kind === 'hard').map((cut) => cut.frame),
    [4, 8],
    id
  )
  assert.ok(existsSync(artifact.exposurePage))
  return { normal: artifact.entry, fractional: artifact.exposurePage }
}
const variants = {
  'shot-focus': await compileView('shot-focus', { viewPath: path, focus: shotFocus }),
  'theme-only': await compileView('theme-only', { viewPath: path }),
  'sharp-control': await compileView('sharp-control', { viewPath: path, sharp: true })
}

// The fixed dolly has no authored path or competing scale/view. Its solver
// default optical axis is +Z at distance 6, so the two targets are 4.59 and 7.5
// units from the camera; the right mast shifts to about x=255 on this viewport.
const fixedFocus = await compileView('fixed-focus', {
  focus: [{ focus: 4.6, range: 1, aperture: 6 }, undefined, { focus: 7.5, range: 1, aperture: 6 }],
  sharp: true
})
const fixedSharp = await compileView('fixed-sharp', { sharp: true })
for (const { normal } of [fixedFocus, fixedSharp]) {
  const html = readFileSync(normal, 'utf8')
  const adopted = JSON.parse(/var CAMERA_TRACK = ([^;]+);/.exec(html)[1])
  assert.deepEqual(adopted[0].position, [0, 0, 6])
  assert.equal(adopted[0].fov, 35)
}

// Crops are derived from the fixed declared camera and the component's known
// stage coordinates, not discovered by looking for differences in candidate pixels.
const pillar = [150, 68, 170, 87]
const ticks = [215, 91, 229, 114]
const samples = [
  ['normal', [2, 5, 9]],
  ['fractional', [3.5, 4.25, 8.25]]
]
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
try {
  async function measure(entry, id, mode, frameOrder) {
    const page = await browser.newPage()
    try {
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.setViewport({ width, height })
      await page.goto(pathToFileURL(entry).href)
      await page.evaluate(async () => {
        await window.__ready
      })
      const frames = []
      for (const frame of frameOrder) {
        const sample = await page.evaluate(
          async ({ id, fps, frame }) => {
            const timeline = window.__timelines[id]
            const count = window.__renderSdk.renderCounts.flight
            timeline.seek(frame / fps, false)
            if (
              !window.__renderSdk.ready?.ok ||
              window.__renderSdk.renderCounts.flight !== count + 1 ||
              Math.abs(window.__renderSdk.frame - frame) > 0.0001
            )
              throw Error('requested capture clock was not rendered: ' + frame)
            const canvas = document.querySelector('canvas[data-instance="flight"]')
            if (!canvas) throw Error('scale-flight did not render')
            const png = canvas.toDataURL('image/png')
            const image = new Image()
            image.src = png
            await image.decode()
            const copy = new OffscreenCanvas(canvas.width, canvas.height)
            const painter = copy.getContext('2d')
            painter.drawImage(image, 0, 0)
            const data = painter.getImageData(0, 0, canvas.width, canvas.height).data
            const chunks = []
            for (let i = 0; i < data.length; i += 16384)
              chunks.push(String.fromCharCode(...data.subarray(i, i + 16384)))
            return { png: png.split(',')[1], rgba: btoa(chunks.join('')) }
          },
          { id, fps, frame }
        )
        writeFileSync(
          join(output, id + '-' + mode + '-' + frames.length + '-' + frame + '.png'),
          Buffer.from(sample.png, 'base64')
        )
        frames.push(Buffer.from(sample.rgba, 'base64'))
      }
      assert.deepEqual(errors, [], id + ':' + mode)
      return frames
    } finally {
      await page.close()
    }
  }

  function error(a, b, [x0, y0, x1, y1]) {
    let total = 0
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        for (let channel = 0; channel < 3; channel++) {
          const i = (y * width + x) * 4 + channel
          total += Math.abs(a[i] - b[i])
        }
      }
    }
    return total / (3 * (x1 - x0) * (y1 - y0))
  }

  const report = {}
  for (const [mode, [near, middle, far]] of samples) {
    const sharp = await measure(variants['sharp-control'][mode], 'sharp-control', mode, [near, middle, far])
    const theme = await measure(variants['theme-only'][mode], 'theme-only', mode, [middle])
    const shown = await measure(variants['shot-focus'][mode], 'shot-focus', mode, [near, middle, far, near, middle])
    const coldFar = (await measure(variants['shot-focus'][mode], 'shot-focus', mode + '-fresh', [far]))[0]
    assert.deepEqual(shown[0], shown[3], mode + ': near sample changed after backward seek')
    assert.deepEqual(shown[1], shown[4], mode + ': theme sample changed after backward seek')
    assert.deepEqual(shown[2], coldFar, mode + ': far sample changed when entered cold')
    assert.deepEqual(shown[1], theme[0], mode + ': missing shot DOF did not return to the same theme pixels')
    assert.notDeepEqual(theme[0], sharp[1], mode + ': theme baseline never actually applied DOF')
    const values = {
      nearShot: { pillar: error(shown[0], sharp[0], pillar), ticks: error(shown[0], sharp[0], ticks) },
      farShot: { pillar: error(shown[2], sharp[2], pillar), ticks: error(shown[2], sharp[2], ticks) }
    }
    report[mode] = values
    writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
    assert.ok(values.nearShot.pillar < values.farShot.pillar, mode + ': near focus did not protect the foreground edge')
    assert.ok(
      values.farShot.ticks < values.nearShot.ticks,
      mode + ': far focus did not protect the fine background ticks'
    )
  }
  const sharp = await measure(fixedSharp.normal, 'fixed-sharp', 'normal', [2, 5, 9])
  const focused = await measure(fixedFocus.normal, 'fixed-focus', 'normal', [2, 5, 9])
  const fixedPillar = [141, 50, 179, 84]
  const fixedTicks = [244, 91, 266, 127]
  const values = {
    nearShot: { pillar: error(focused[0], sharp[0], fixedPillar), ticks: error(focused[0], sharp[0], fixedTicks) },
    farShot: { pillar: error(focused[2], sharp[2], fixedPillar), ticks: error(focused[2], sharp[2], fixedTicks) }
  }
  report.fixed = values
  writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  assert.deepEqual(focused[1], sharp[1], 'fixed: unclaimed shot must match the zero-aperture theme')
  assert.ok(values.nearShot.pillar < values.farShot.pillar, 'fixed: near focus did not protect the foreground edge')
  assert.ok(values.farShot.ticks < values.nearShot.ticks, 'fixed: far focus did not protect the background ticks')
  console.log(JSON.stringify(report))
} finally {
  await browser.close()
}
