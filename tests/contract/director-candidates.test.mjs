import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import { test } from 'node:test'
import { compileAssembly, loadTheme, selectCameraSequence } from '@framegantry/sdk'
import { PNG } from 'pngjs'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const toolchain = process.env.FRAMEGANTRY_DIRECTOR_TOOLCHAIN ?? root
const frames = 12
const cut = 6

function addFixture(project, folder, template, id, source, results) {
  const dest = join(project, 'components', folder)
  mkdirSync(join(dest, 'src'), { recursive: true })
  const manifest = JSON.parse(readFileSync(join(toolchain, 'components', template, 'manifest.json'), 'utf8'))
  writeFileSync(join(dest, 'manifest.json'), JSON.stringify({ ...manifest, id }))
  writeFileSync(join(dest, 'src/index.ts'), source)
  writeFileSync(join(dest, 'src/domain-results.json'), JSON.stringify(results))
}

function setup(project) {
  addFixture(
    project,
    'shots/sightline',
    'shots/orbit',
    'shot.sightline',
    `export default {
      mount(el,o) {
        const T = o.three
        const mesh = (name,w,h,color) => {
          const m = new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({color}))
          m.name=name; m.frustumCulled=false; o.scene.add(m); o.scene3d.observeOpaqueMesh(m); return m
        }
        el.panel = mesh('blocker',1.4,3,'#e03220'); el.panel.position.z=2
        const subject = mesh('target',.8,.8,'#16ed34')
        el.extra = mesh('unproven',.3,.3,'#ccccff'); el.extra.position.set(5,0,1)
        el.extra.material.transparent=true; el.extra.material.opacity=.5
        o.domain.publish({
          ref:{instancePath:o.instancePath,objectId:subject.name,resultName:'sightline'},
          kind:'screenProjection',space:'screen',instanceStartSeconds:o.clock.instanceStartFrame/o.fps,
          window:{fromSeconds:0,toSeconds:o.frames/o.fps},dependencies:[],
          sample(seconds) { return o.scene3d.projectOpaqueAnchor(
            subject.position.toArray(),{width:o.composition.width,height:o.composition.height},
            {objectId:subject.name,resultName:'sightline',viewId:o.instancePath,seconds}
          ) }
        })
      },
      drawAt({el,frameIndex,slots}) {
        const direction = (frameIndex < 6 ? -1 : 1) * (slots.label === 'reversed' ? -1 : 1)
        el.panel.position.x = direction * 2
        el.extra.visible = slots.label === 'unproven'
      }
    }`,
    { outputs: { sightline: { kind: 'screenProjection', objectIds: ['target'] } } }
  )
  addFixture(
    project,
    'effects/sightline-meter',
    'effects/pulse',
    'effect.sightline-meter',
    `export default {
      mount(_,o) {
        o.results.bind('anchor','screenProjection','screen',true)
        o.dom.box({id:'fact',x:0,y:0,w:1,h:1,background:'color.surface'})
      },
      drawAt(ctx) {
        const r=ctx.results.read('anchor')
        ctx.dom.get('fact').set({text: JSON.stringify(r),visible:false})
      }
    }`,
    { inputs: { anchor: { kind: 'screenProjection', required: true } } }
  )
}

function shot(candidate, from, to) {
  const x = candidate === 'left' ? -4 : 4
  return {
    span: [from, to],
    rig: 'dolly',
    path: {
      points: [
        [x, 0, 4],
        [x, 0, 5]
      ]
    },
    lookAt: { kind: 'point', at: [0, 0, 0] },
    from: 0,
    to: 0
  }
}

test('同一作者窗口的两条相机线能区分遮挡、可见与未证实', { timeout: 60000 }, async () => {
  mkdirSync('out', { recursive: true })
  const project = mkdtempSync(resolve('out', 'director-candidates-'))
  setup(project)
  const themeId = 'dark-grid'
  const theme = loadTheme(root, themeId, toolchain)
  const chrome =
    process.env.FRAMEGANTRY_DIRECTOR_CHROME ??
    (await import('../../packages/engine/runtime/src/render-env.ts')).findCaptureBrowser(process.env, homedir())
  assert.ok(chrome)
  const browser = await puppeteer.launch({
    executablePath: chrome,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  const rows = {}
  async function capture(mode, name, plan) {
    const doc = {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'director', width: 480, height: 270, fps: 24, durationFrames: frames, seed: 7 },
      theme: { base: themeId },
      components: [
        {
          path: 'shot',
          stage: 'three',
          component: { id: 'shot.sightline', version: '1.0.0' },
          durationFrames: frames,
          slots: { label: mode }
        },
        {
          path: 'meter',
          stage: 'dom',
          component: { id: 'effect.sightline-meter', version: '1.0.0' },
          durationFrames: frames,
          resultRefs: { anchor: { instancePath: 'shot', objectId: 'target', resultName: 'sightline' } }
        }
      ],
      camera: {
        shots: [{ from: 0, to: frames - 1, subject: 'shot', reference: { stage: 'three' } }],
        plan
      }
    }
    const outDir = join(project, mode + '-' + name)
    const { artifact } = await compileAssembly(doc, { root: project, outDir, themeId, theme, toolchainRoot: toolchain })
    const page = await browser.newPage()
    try {
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.setViewport({ width: 480, height: 270 })
      await page.goto(pathToFileURL(artifact.entry).href)
      assert.equal(
        await page.evaluate(async () => {
          await window.__ready
          return window.__renderSdk.ready.ok
        }),
        true
      )
      const samples = []
      for (const frame of [2, 8, 2]) {
        const projection = await page.evaluate((frame) => {
          window.__timelines.director.time(frame / 24)
          return JSON.parse(document.querySelector('[data-instance="meter"] > div').textContent)
        }, frame)
        assert.equal(projection.objectId, 'target')
        assert.ok(Math.abs(projection.seconds - frame / 24) < 1e-7)
        const png = Buffer.from(await page.screenshot())
        const pixels = PNG.sync.read(png)
        const offset = (135 * pixels.width + 240) * 4
        const color = Array.from(pixels.data.subarray(offset, offset + 3))
        if (projection.visibility.kind === 'visible') assert.ok(color[1] > color[0] + 40, JSON.stringify(color))
        if (projection.visibility.kind === 'occluded') assert.ok(color[0] > color[1] + 40, JSON.stringify(color))
        writeFileSync(join(outDir, 'frame-' + frame + '.png'), png)
        samples.push({
          frame,
          visibility: projection.visibility.kind,
          color,
          sha: createHash('sha256').update(png).digest('hex')
        })
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(samples[0], samples[2])
      return samples
    } finally {
      await page.close()
    }
  }
  try {
    for (const mode of ['authored', 'reversed', 'unproven']) {
      const left = await capture(mode, 'left', {
        id: 'left',
        unit: 'declared-scene-unit',
        shots: [shot('left', 0, frames)]
      })
      const right = await capture(mode, 'right', {
        id: 'right',
        unit: 'declared-scene-unit',
        shots: [shot('right', 0, frames)]
      })
      const witnesses = { left, right }
      const selection = selectCameraSequence({
        id: 'selected',
        switchPenalty: 3,
        windows: [0, 1].map((i) => {
          const span = i === 0 ? [0, cut] : [cut, frames]
          const fact = { id: 'target', frame: witnesses.left[i].frame }
          return {
            span,
            required: [fact],
            candidates: ['left', 'right'].map((id) => ({
              id,
              shot: shot(id, ...span),
              penalty: id === 'left' ? 0 : 1,
              observations: [{ ...fact, state: witnesses[id][i].visibility }]
            }))
          }
        })
      })
      if (mode === 'unproven') {
        assert.equal(selection.ok, false)
        assert.equal(selection.from, 0)
        assert.ok(left.concat(right).every((x) => x.visibility === 'unknown'))
        assert.deepEqual(
          selection.rejections.map((x) => x.reason),
          ['unknown', 'unknown', 'unknown', 'unknown']
        )
        rows[mode] = { witnesses, selection }
        continue
      }
      assert.equal(selection.ok, true)
      const selected = selection.choices.map((x) => x.id)
      assert.deepEqual(selected, mode === 'authored' ? ['right', 'left'] : ['left', 'right'])
      assert.deepEqual(
        selection.rejections.map((x) => x.reason),
        ['occluded', 'occluded']
      )
      const chosen = await capture(mode, 'selected', selection.plan)
      for (const i of [0, 1, 2]) {
        const window = i % 2
        assert.equal(chosen[i].sha, witnesses[selected[window]][i].sha)
        assert.equal(chosen[i].visibility, 'visible')
      }
      rows[mode] = { witnesses, selection, chosen }
    }
    writeFileSync(join(project, 'candidate-observations.json'), JSON.stringify(rows, null, 2))
  } finally {
    await browser.close()
  }
})
