import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact, runAssembly } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const toolchainRoot = join(root, 'node_modules/@framegantry/sdk')
assert.ok(existsSync(join(toolchainRoot, 'SDK.md')), 'use an installed SDK, not the workspace link')
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
const base = (id, size = [640, 360], fps = 24, frames = 12) => ({
  assemblyVersion: 'qpa/1.1.0',
  composition: { id, width: size[0], height: size[1], fps, durationFrames: frames, seed: 7 },
  theme: { base: themeId }
})
const output = (name) => join(root, 'out', 'interaction-imaging', name)
const compile = (doc, name, options = {}) =>
  compileAssembly(doc, { root, outDir: output(name), themeId, theme, ...options })

async function inspectPicking() {
  const composition = base('local-selection', [640, 360], 8, 96)
  const preview = await compile(
    {
      ...composition,
      components: [{ path: 'runner', stage: 'pixi', component: { id: 'shot.sprite-runner', version: '1.0.0' } }]
    },
    'preview',
    { localPreviewInstance: 'runner' }
  )
  assert.ok(preview.localPreviewEntry)
  const browser = await puppeteer.launch({
    executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 640, height: 360 })
    await page.goto(pathToFileURL(preview.localPreviewEntry).href)
    await page.evaluate(() => window.__ready)
    const receipt = () => page.evaluate(() => window.__framegantryLocalPreview.receipt())
    const press = async (label) => {
      const handle = await page.evaluateHandle(
        (name) => Array.from(document.querySelectorAll('button')).find((e) => e.textContent === name),
        label
      )
      const button = handle.asElement()
      assert.ok(button)
      await button.click()
      await handle.dispose()
    }
    await press('Play')
    await page.waitForFunction(() => window.__framegantryLocalPreview.receipt().ticksCommitted >= 2)
    const first = await receipt()
    const frame = first.ticksCommitted - 1
    await page.mouse.click(120 + frame * 4 + 12, 248)
    await page.waitForFunction(() => window.__framegantryLocalPreview.receipt().picks.length === 1)
    await press('Reverse view')
    const flipped = await receipt()
    const later = flipped.ticksCommitted - 1
    await page.mouse.click(640 - (120 + later * 4 + 12), 248)
    await page.waitForFunction(() => window.__framegantryLocalPreview.receipt().picks.length === 2)
    await page.keyboard.down('Space')
    await page.waitForFunction(() => window.__framegantryLocalPreview.receipt().script.some((row) => row.jump))
    await page.keyboard.up('Space')
    await press('Pause')
    const paused = await receipt()
    assert.equal(paused.picks[0]?.target?.objectId, 'runner/player')
    assert.equal(paused.picks[1]?.target?.objectId, 'runner/player')
    assert.equal(paused.picks[0].seen.viewId, 'runner')
    assert.equal(paused.picks[1].seen.viewId, 'runner/reverse')
    assert.ok(paused.picks[0].seen.point[0] < 320 && paused.picks[1].seen.point[0] > 320)
    assert.ok(paused.picks.every((row) => row.tick > row.seen.frame && row.target.generation === 0))
    assert.ok(paused.inputTiming.some((event) => event.outcome === 'submitted' && event.submittedUs >= event.arrivalUs))
    assert.ok(paused.rules.some((event) => event.rule === 'take-permit'))
    await press('Stop')
    assert.equal((await receipt()).ticksCommitted, paused.ticksCommitted)
    console.log(JSON.stringify({ preview: paused.picks, inputTiming: paused.inputTiming, rules: paused.rules }))
  } finally {
    await browser.close()
  }
}

const builtins = join(toolchainRoot, 'components')
function fixture(folder, template, id, source, declarations) {
  const dest = join(root, 'components', folder)
  mkdirSync(join(dest, 'src'), { recursive: true })
  const manifest = JSON.parse(readFileSync(join(builtins, template, 'manifest.json'), 'utf8'))
  writeFileSync(join(dest, 'manifest.json'), JSON.stringify({ ...manifest, id }))
  writeFileSync(join(dest, 'src/index.ts'), source)
  if (declarations) writeFileSync(join(dest, 'src/domain-results.json'), JSON.stringify(declarations))
}

async function inspectDirector() {
  fixture(
    'shots/assembly-sightline',
    'shots/orbit',
    'shot.assembly-sightline',
    `export default {
    mount(el,o) {
      const T=o.three;
      const panel=(id,w,h)=>{const m=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial()); m.name=id; m.frustumCulled=false; o.scene.add(m); o.scene3d.observeOpaqueMesh(m); return m};
      el.target=panel('inserted',0.8,0.8);
      el.leftRight=panel('slot-wall',0.65,2.4);
      el.axis=panel('axial-wall',0.26,2.4);
      el.axis.position.z=el.leftRight.position.z=2;
      o.domain.publish({ref:{instancePath:o.instancePath,objectId:'inserted',resultName:'visible'},kind:'screenProjection',space:'screen',instanceStartSeconds:o.clock.instanceStartFrame/o.fps,window:{fromSeconds:0,toSeconds:o.frames/o.fps},dependencies:[],sample(seconds){
        const observed=o.scene3d.projectOpaqueAnchor(el.target.position.toArray(),{width:o.composition.width,height:o.composition.height},{objectId:'inserted',resultName:'visible',viewId:o.instancePath,seconds});
        return o.slots.label==='unattested'?{...observed,visibility:{kind:'visible'}}:observed;
      }});
    },
    drawAt(ctx){const {el,frameIndex,slots,theme}=ctx; el.target.material.color.set(theme['color.accent']); el.axis.material.color.set(theme['color.surface']); el.leftRight.material.color.set(theme['color.surface']);
      el.leftRight.position.x=(frameIndex<6?1:-1)*(slots.label==='reverse'?-1:1)*0.92;
      if(slots.label==='stable')el.leftRight.position.x=-0.92;
      if(slots.label==='empty')el.target.visible=el.leftRight.visible=el.axis.visible=false;
      if(slots.label==='empty-draw')el.target.geometry.setDrawRange(0,0);
      if(slots.label==='unknown'){el.axis.material.transparent=true;el.axis.material.opacity=0.6;}
    }
  }`,
    { outputs: { visible: { kind: 'screenProjection', objectIds: ['inserted'] } } }
  )
  fixture(
    'effects/assembly-meter',
    'effects/pulse',
    'effect.assembly-meter',
    `export default {
    mount(_,o){o.results.bind('anchor','screenProjection','screen',true);},
    drawAt(ctx){ctx.results.read('anchor');}
  }`,
    { inputs: { anchor: { kind: 'screenProjection', required: true } } }
  )
  const build = (name, label, locked = false, unsplit = false) =>
    compile(
      {
        ...base('director-' + name, [480, 270]),
        components: [
          {
            path: 'shot',
            stage: 'three',
            component: { id: 'shot.assembly-sightline', version: '1.0.0' },
            slots: { label }
          },
          {
            path: 'meter',
            stage: 'dom',
            component: { id: 'effect.assembly-meter', version: '1.0.0' },
            resultRefs: { anchor: { instancePath: 'shot', objectId: 'inserted', resultName: 'visible' } }
          }
        ],
        operations: [2, 8].map((frame) => ({
          id: 'seat-' + frame,
          trigger: { frame },
          source: { path: 'shot', frame },
          state: { path: 'meter', frame },
          visible: label === 'missing' ? ['meter'] : ['shot']
        })),
        camera: {
          shots: (unsplit ? [0] : [0, 6]).map((from) => ({
            from,
            to: unsplit ? 11 : from + 5,
            subject: 'shot',
            reference: { stage: 'three' },
            ...(locked !== 'absolute'
              ? { scale: { subjectHeight: 1.4, referenceHeight: 1.4, unit: 'scene-unit' } }
              : {}),
            ...(locked === 'all' || (locked === true && from === 0) ? { view: { azimuth: 25 } } : {})
          })),
          ...(locked === 'absolute'
            ? {
                plan: {
                  id: 'author-lock',
                  unit: 'declared-scene-unit',
                  shots: [
                    {
                      span: [0, 12],
                      rig: 'dolly',
                      path: {
                        points: [
                          [1.55, 0.515, 3.32],
                          [1.55, 0.515, 3.5]
                        ]
                      },
                      lookAt: { kind: 'point', at: [0, 0, 0] },
                      from: 0,
                      to: 0
                    }
                  ]
                }
              }
            : {})
        }
      },
      name
    )
  for (const [name, label, angles] of [
    ['director-forward', 'forward', [-25, 25]],
    ['director-reverse', 'reverse', [25, -25]],
    ['director-duration', 'forward', [-25, 25]]
  ]) {
    const unsplit = name === 'director-duration'
    const compiled = await build(name, label, false, unsplit)
    const result = await runAssembly(compiled)
    assert.equal(result.frames, 12)
    assert.notEqual(result.credentialDigest, compiled.credentialDigest)
    const dir = join(output(name), 'director')
    const records = readdirSync(dir).filter((n) => n.startsWith('views-'))
    assert.equal(records.length, 1)
    const trace = JSON.parse(readFileSync(join(dir, records[0], 'camera-selection.json'), 'utf8'))
    assert.deepEqual(
      trace.choices.map(({ azimuth }) => azimuth),
      angles
    )
    assert.ok(trace.rejections.some(({ reason }) => reason === 'occluded'))
    assert.ok(trace.measured.flatMap((row) => row.observations).every(({ visibility }) => visibility === 'visible'))
    for (const frame of ['frame_000003.png', 'frame_000009.png']) {
      const pixel = execFileSync('ffmpeg', [
        '-v',
        'error',
        '-i',
        join(result.framesDir, frame),
        '-frames:v',
        '1',
        '-vf',
        'crop=1:1:240:135',
        '-pix_fmt',
        'rgba',
        '-f',
        'rawvideo',
        'pipe:1'
      ])
      assert.equal(pixel.length, 4)
      assert.ok(
        pixel[1] > 100 && pixel[2] > 150 && pixel[3] === 255,
        'final capture must show the bright target, not the dark blocking wall'
      )
    }
    if (unsplit)
      assert.deepEqual(
        trace.choices.map(({ from, to }) => [from, to]),
        [
          [0, 7],
          [8, 11]
        ]
      )
    console.log(JSON.stringify({ name, adopted: trace.choices, rejections: trace.rejections }))
  }
  async function traceOf(name) {
    const dir = join(output(name), 'director')
    const records = readdirSync(dir).filter((n) => n.startsWith('views-'))
    assert.equal(records.length, 1)
    return JSON.parse(readFileSync(join(dir, records[0], 'camera-selection.json'), 'utf8'))
  }
  for (const lock of ['all', 'absolute']) {
    const name = 'director-locked-ok-' + lock
    const locked = await build(name, 'stable', lock)
    const result = await runAssembly(locked)
    assert.equal(result.frames, 12)
    assert.equal(result.credentialDigest, locked.credentialDigest, 'verified manual camera must not be rewritten')
    assert.equal((await traceOf(name)).status, 'verified-author-lock')
  }
  for (const [label, lock, reason] of [
    ['unknown', false, /required operation facts conflict/],
    ['unattested', false, /required operation facts conflict/],
    ['forward', true, /required operation facts conflict/],
    ['forward', 'all', /required operation facts conflict with the author-locked views/],
    ['forward', 'absolute', /required operation facts conflict with the author-locked views/],
    ['empty', false, /required operation facts conflict/],
    ['empty-draw', false, /required operation facts conflict/],
    ['missing', false, /no unique adopted-view binding/]
  ]) {
    const name = 'director-refused-' + label + '-' + lock
    await assert.rejects(runAssembly(await build(name, label, lock)), reason)
    const frames = join(output(name), 'frames')
    assert.ok(!existsSync(frames) || !readdirSync(frames).some((entry) => entry.endsWith('.png')))
    const trace = await traceOf(name)
    assert.equal(trace.status, 'blocked')
    if (label === 'empty' || label === 'empty-draw')
      assert.ok(trace.rejections.every((row) => row.reason === 'unknown'))
    console.log(JSON.stringify({ name, refusal: trace.reason }))
  }
}

async function inspectExposure() {
  const doc = {
    ...base('exposure-scheduling', [960, 550], 24, 5),
    theme: { base: 'light-editorial' },
    components: [{ path: 'subject', stage: 'three', component: { id: 'shot.orbit', version: '1.0.0' } }]
  }
  const compiled = await compile(doc, 'exposure', {
    subframe: true,
    themeId: doc.theme.base,
    theme: loadTheme(root, doc.theme.base)
  })
  const capture = (name, workers) => {
    const dir = output(name)
    const framesDir = join(dir, 'frames')
    // Existing G11 keeps browser multi-worker runs explicitly unverified.
    // This is the controlled pixel comparison, not a changed delivery promise.
    const envDrift = workers > 1
    return renderArtifact(compiled.artifact, compiled.plan, {
      root,
      outDir: dir,
      framesDir,
      workers,
      envDrift,
      argv: buildHyperframesArgv({
        compositionFile: compiled.artifact.entry,
        outDir: framesDir,
        fps: 24,
        compositionWidth: 960,
        compositionHeight: 550,
        workers,
        envDrift,
        range: { startFrame: 2, endFrame: 2 }
      }),
      segments: [{ index: 0, start: 2, end: 2, frames: 1 }],
      exposure: { samples: 2, shutter: 0.5, authorized: true, shot: { start: 0, end: 4 } }
    })
  }
  const scalar = await capture('exposure-scalar', 1)
  const parallel = await capture('exposure-parallel', 2)
  assert.ok(scalar.exposure?.dir && parallel.exposure?.dir)
  const image = (dir) => readFileSync(join(dir, 'frame_000001.png'))
  assert.deepEqual(image(parallel.exposure.dir), image(scalar.exposure.dir))
  const proof = JSON.parse(readFileSync(join(parallel.exposure.dir, 'exposure-execution.json'), 'utf8'))
  assert.equal(proof.lanes, 2)
  assert.equal(proof.inFlightSamples, 1)
  const samples = readdirSync(parallel.exposure.dir).filter((n) => n.endsWith('.log'))
  const marker = '__renderSdk:exposure-readback '
  const timings = samples.flatMap((file) =>
    readFileSync(join(parallel.exposure.dir, file), 'utf8')
      .split('\n')
      .filter((line) => line.includes(marker))
      .map((line) => JSON.parse(line.split(marker)[1]))
  )
  assert.ok(timings.length >= 2)
  assert.ok(
    timings.some((t) => t.readableMs > t.submittedMs),
    'virtual film timestamps must not impersonate device timing'
  )
  assert.ok(
    timings.every(
      (t) => t.readableMs >= t.deviceReadyMs && t.deviceReadyMs >= t.waitStartedMs && t.waitStartedMs >= t.submittedMs
    )
  )
  console.log(JSON.stringify({ exposure: proof, graphics: timings }))
}

const mode = process.argv[2]
if (!mode || mode === 'preview') await inspectPicking()
if (!mode || mode === 'director') await inspectDirector()
if (!mode || mode === 'exposure') await inspectExposure()
