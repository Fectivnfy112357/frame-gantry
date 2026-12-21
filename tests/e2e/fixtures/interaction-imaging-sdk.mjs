import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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

const authoredRules = [
  { id: 'first-crossing', lineX: 200, target: 'gatePassed', value: true, reset: 'lap' },
  { id: 'take-permit', jumpBeforeX: 200, target: 'permit', value: true, reset: 'lap' },
  { id: 'certified-crossing', lineX: 200, requires: 'permit', target: 'certifiedPass', value: true, reset: 'lap' },
  {
    id: 'inspection-entry',
    enter: { body: 'conveyor-part', area: { x: 240, y: 24, width: 32, height: 20 } },
    target: 'partInside',
    value: true,
    reset: 'lap'
  }
]

async function inspectPicking() {
  const composition = base('local-selection', [640, 360], 8, 96)
  const preview = await compile(
    {
      ...composition,
      components: [
        {
          path: 'runner',
          stage: 'pixi',
          slots: { rules: authoredRules },
          component: { id: 'shot.sprite-runner', version: '1.0.0' }
        }
      ]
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
    const physics = await compile(
      {
        ...composition,
        components: [
          {
            path: 'runner',
            stage: 'pixi',
            component: { id: 'shot.sprite-runner', version: '1.0.0' },
            slots: {
              rules: [
                { id: 'clamp', lineX: 202, target: 'gatePassed', value: true, effect: 'lock-motion' },
                { id: 'obsolete-path', lineX: 203, target: 'certifiedPass', value: true }
              ]
            }
          }
        ]
      },
      'preview-adopted-constraint',
      { localPreviewInstance: 'runner' }
    )
    await page.goto(pathToFileURL(physics.localPreviewEntry).href)
    await page.evaluate(() => window.__ready)
    await press('Play')
    await page.waitForFunction(() => window.__framegantryLocalPreview.receipt().ticksCommitted >= 24)
    const constrained = await receipt()
    assert.equal(constrained.ruleMotion.x, 202)
    assert.equal(constrained.ruleMotion.owner, 'clamp')
    assert.deepEqual(
      constrained.rules.map(({ rule }) => rule),
      ['clamp']
    )
    await page.mouse.click(214, 248)
    await page.waitForFunction(() => window.__framegantryLocalPreview.receipt().picks.length === 1)
    const adoptedPick = (await receipt()).picks[0]
    assert.equal(adoptedPick.target.objectId, 'runner/player')
    assert.equal(adoptedPick.target.localPoint[0], 12)
    await press('Stop')
    console.log(JSON.stringify({ constrained: constrained.ruleMotion, actualPickedBody: adoptedPick.target }))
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

function installSightlineFixture() {
  fixture(
    'shots/assembly-sightline',
    'shots/orbit',
    'shot.assembly-sightline',
    `export default {
    mount(el,o) {
      const T=o.three;
      if(o.slots.label==='framed-custom-up'||o.slots.label==='blocked-custom-up')o.camera.up.set(0.5,1,0);
      const panel=(id,w,h)=>{const m=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial()); m.name=id; m.frustumCulled=false; o.scene.add(m); o.scene3d.observeOpaqueMesh(m); return m};
      el.target=panel('inserted',o.slots.label==='unfittable'?10:o.slots.label?.startsWith('native-crop')?2:o.slots.label?.startsWith('framed')?1.2:0.8,0.8);
      el.leftRight=panel('slot-wall',0.65,2.4);
      el.axis=panel('axial-wall',0.26,2.4);
      el.axis.position.z=el.leftRight.position.z=1.2;
      if(o.slots.label?.startsWith('native-')) { el.leftRight.visible=el.axis.visible=false; if(o.slots.label==='native-partial')el.target.position.x=0.4; }
      if(o.slots.label==='translated'||o.slots.label==='offscreen'){
        el.target.position.x=o.slots.label==='translated'?1.25:8;
        el.axis.position.x=el.target.position.x;
        if(o.slots.label==='offscreen'){
          el.target.frustumCulled=true;
          const unrelated=panel('unrelated-offscreen',1,1);
          unrelated.position.set(120,6,1);
          unrelated.frustumCulled=true;
        }
      }
      if(o.slots.label==='crossing'||o.slots.label==='depth-order') {
        el.leftRight.visible=el.axis.visible=false;
        el.crossing=panel('crossing',0.8,0.8);
      }
      for(const object of [el.target,el.crossing].filter(Boolean)) o.domain.publish({ref:{instancePath:o.instancePath,objectId:object.name,resultName:'visible'},kind:'screenProjection',space:'screen',instanceStartSeconds:o.clock.instanceStartFrame/o.fps,window:{fromSeconds:0,toSeconds:o.frames/o.fps},dependencies:[],sample(seconds){
        const observed=o.scene3d.projectOpaqueAnchor(object.position.toArray(),{width:o.composition.width,height:o.composition.height},{objectId:object.name,resultName:'visible',viewId:o.instancePath,seconds});
        return o.slots.label==='unattested'?{...observed,visibility:{kind:'visible'}}:observed;
      }});
    },
    drawAt(ctx){const {el,frameIndex,slots,theme}=ctx; el.target.material.color.set(theme['color.accent']); el.axis.material.color.set(theme['color.surface']); el.leftRight.material.color.set(theme['color.surface']);
      el.leftRight.position.x=(frameIndex<6?1:-1)*(slots.label==='reverse'?-1:1)*0.55+el.target.position.x;
      if(slots.label==='stable'||slots.label==='locked-framing-fulfilled'||slots.label==='locked-framing-mismatch')el.leftRight.position.x=-0.55;
      if(slots.label==='empty')el.target.visible=el.leftRight.visible=el.axis.visible=false;
      if(slots.label==='empty-draw')el.target.geometry.setDrawRange(0,0);
      if(slots.label==='unknown'){el.axis.material.transparent=true;el.axis.material.opacity=0.6;}
      if(slots.label==='crossing'){
        el.crossing.material.color.set(theme['color.surface']);
        el.crossing.position.set(0,0,frameIndex<4?1:frameIndex<8?-1:0);
        el.target.visible=frameIndex!==10;
      }
      if(slots.label==='depth-order'){
        el.crossing.material.color.set(theme['color.surface']);
        el.crossing.position.set(0,0,frameIndex<9?.0001:2);
        el.target.renderOrder=frameIndex<6?1:0;
        el.crossing.renderOrder=frameIndex<6?0:1;
      }
      if(slots.label==='blocked-custom-up'){el.axis.scale.x=14;el.axis.scale.y=14;}
    }
  }`,
    { outputs: { visible: { kind: 'screenProjection', objectIds: ['inserted', 'crossing'] } } }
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
}
async function inspectDirector(onlyDepth = false) {
  installSightlineFixture()
  let defaultFramingShots
  let lockedFramingEvidence
  const build = (name, label, locked = false, unsplit = false, subframe = false, lockedFraming, native) =>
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
            resultRefs: {
              anchor: { instancePath: 'shot', objectId: native?.anchorId ?? 'inserted', resultName: 'visible' }
            }
          }
        ],
        operations: (native?.withoutOperations ? [] : (native?.frames ?? [2, 8])).map((frame) => ({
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
            subject: label === 'unproven-subject' ? 'meter' : 'shot',
            reference: { stage: 'three' },
            ...(locked !== 'absolute'
              ? {
                  scale: {
                    subjectHeight: lockedFraming === undefined ? 1.4 : (1.4 * lockedFraming) / 0.6,
                    referenceHeight: 1.4,
                    unit: 'scene-unit',
                    ...(native?.maxCrop === undefined ? {} : { maxCrop: native.maxCrop }),
                    ...(lockedFraming !== undefined
                      ? { framing: lockedFraming }
                      : label.startsWith('framed')
                        ? { framing: 0.36 }
                        : label === 'unfittable'
                          ? { framing: 0.9 }
                          : label === 'explicit-default'
                            ? { framing: 0.6 }
                            : label === 'locked-framing-mismatch'
                              ? { framing: 0.2 }
                              : {})
                  }
                }
              : {}),
            ...(native?.lock
              ? { view: { lock: native.lock } }
              : locked === 'all' || (locked === true && from === 0)
                ? { view: { azimuth: 25 } }
                : label === 'offscreen'
                  ? { view: { roll: 30 } }
                  : {})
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
                        points:
                          label === 'depth-order'
                            ? [
                                [0, 0, 40],
                                [0, 0, 41]
                              ]
                            : label === 'crossing'
                              ? [
                                  [0, 0, 5],
                                  [0, 0, 6]
                                ]
                              : [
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
      name,
      {
        subframe,
        ...(label === 'depth-order'
          ? {
              theme: {
                ...theme,
                semantic: {
                  ...theme.semantic,
                  'camera.near': '0.01',
                  'camera.far': '80',
                  'post.grain.amount': '0',
                  'post.bloom.strength': '0'
                }
              }
            }
          : {})
      }
    )
  async function traceOf(name) {
    const dir = join(output(name), 'director')
    const records = readdirSync(dir).filter((n) => n.startsWith('views-'))
    assert.equal(records.length, 1)
    return JSON.parse(readFileSync(join(dir, records[0], 'camera-selection.json'), 'utf8'))
  }
  if (onlyDepth) {
    const plain = await build('physical-depth', 'depth-order', 'absolute', false, false, undefined, {
      withoutOperations: true
    })
    const rendered = await runAssembly(plain)
    function center(frame) {
      const path = join(rendered.framesDir, 'frame_' + String(frame + 1).padStart(6, '0') + '.png')
      return execFileSync('ffmpeg', [
        '-v',
        'error',
        '-i',
        path,
        '-frames:v',
        '1',
        '-vf',
        'crop=1:1:240:135',
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        'pipe:1'
      ])
    }
    const behindDrawnLast = center(2)
    const nearerDrawnLast = center(8)
    const separated = center(10)
    assert.ok(
      behindDrawnLast[2] - nearerDrawnLast[2] > 60,
      'same-depth ownership must actually reverse with draw order'
    )
    assert.deepEqual(nearerDrawnLast, separated, 'well-separated nearer plate must win')
    const name = 'physical-depth-witness'
    const obligation = await build(name, 'depth-order', 'absolute', false, false, undefined, { frames: [2, 8, 10] })
    await assert.rejects(runAssembly(obligation), /author-locked views/)
    const trace = await traceOf(name)
    const record = trace.measured.flatMap(({ observations }) => observations)
    assert.ok(record.every((r) => r.view && r.depthAttachmentBits > 0))
    assert.deepEqual(
      record.map((r) => r.visibility),
      ['unknown', 'unknown', 'occluded']
    )
    assert.deepEqual(record[2].occlusion, { kind: 'occluded', by: ['crossing'], evidence: 'ray' })
    console.log(
      JSON.stringify({ observedPixels: [...behindDrawnLast, ...nearerDrawnLast, ...separated], witness: record })
    )
    return
  }
  for (const [name, label, sides] of [
    ['director-forward', 'forward', [-1, 1]],
    ['director-explicit-default', 'explicit-default', [-1, 1]],
    ['director-reverse', 'reverse', [1, -1]],
    ['director-duration', 'forward', [-1, 1]],
    ['director-translated', 'translated', [-1, 1]],
    ['director-offscreen-roll', 'offscreen', [-1, 1]],
    ['director-explicit-framing', 'framed', [-1, 1]],
    ['director-custom-up', 'framed-custom-up', [-1, 1]]
  ]) {
    const unsplit = name === 'director-duration'
    const compiled = await build(name, label, false, unsplit)
    const result = await runAssembly(
      name === 'director-forward' ? { ...compiled, doc: { ...compiled.doc, operations: [] } } : compiled
    )
    assert.equal(result.frames, 12)
    assert.notEqual(result.credentialDigest, compiled.credentialDigest)
    const pictures = ['frame_000003.png', 'frame_000009.png'].map((frame) =>
      readFileSync(join(result.framesDir, frame))
    )
    if (label === 'forward' && name === 'director-forward') defaultFramingShots = pictures
    if (label === 'explicit-default') {
      assert.ok(defaultFramingShots)
      assert.deepEqual(pictures, defaultFramingShots, 'implicit and explicit 0.6 must render the same subject framing')
    }
    const dir = join(output(name), 'director')
    const records = readdirSync(dir).filter((n) => n.startsWith('views-'))
    assert.equal(records.length, 1)
    const trace = JSON.parse(readFileSync(join(dir, records[0], 'camera-selection.json'), 'utf8'))
    assert.deepEqual(
      trace.choices.map(({ azimuth }) => Math.sign(azimuth)),
      sides
    )
    assert.ok(trace.choices.every(({ azimuth }) => Math.abs(azimuth) < 90))
    const subjectX = label === 'offscreen' ? 8 : label === 'translated' ? 1.25 : 0
    assert.ok(trace.measured.every(({ target }) => Math.abs(target[0] - subjectX) < 1e-6))
    if (label === 'offscreen')
      assert.ok(
        trace.measured.every(
          ({ roll, observations }) =>
            roll === 30 && observations.every(({ view }) => view && Math.abs(view.up[0]) > 0.2)
        )
      )
    if (label === 'framed' || label === 'framed-custom-up') {
      const views = trace.measured.flatMap(({ observations }) => observations.map(({ view }) => view))
      assert.ok(views.length && views.every((view) => view?.viewProjection.length === 16))
      const basis = views.map(({ referenceUp, right, up, viewProjection }) => ({
        referenceUp,
        right,
        up,
        viewProjection
      }))
      if (label === 'framed') lockedFramingEvidence = { basis, pictures }
      else {
        assert.ok(lockedFramingEvidence)
        assert.deepEqual(basis, lockedFramingEvidence.basis, 'the host track ignores a component draft up-axis')
        assert.deepEqual(pictures, lockedFramingEvidence.pictures, 'the final image matches the host-track control')
      }
    }
    assert.ok(
      trace.measured
        .flatMap(({ observations }) => observations)
        .every(
          ({ subjectBounds }) =>
            subjectBounds && Math.abs((subjectBounds.min[0] + subjectBounds.max[0]) / 2 - subjectX) < 1e-6
        )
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
    if (label.startsWith('framed')) {
      const data = execFileSync('ffmpeg', [
        '-v',
        'error',
        '-i',
        join(result.framesDir, 'frame_000003.png'),
        '-frames:v',
        '1',
        '-pix_fmt',
        'rgba',
        '-f',
        'rawvideo',
        'pipe:1'
      ])
      const rows = new Set()
      for (let i = 0; i < data.length; i += 4)
        if (data[i + 1] > 100 && data[i + 2] > 150) rows.add(Math.floor(i / 4 / 480))
      assert.ok(Math.abs(rows.size / 270 - 0.36) < 0.02)
    }
    if (unsplit) {
      assert.equal(trace.durationAlternatives.length, 2)
      assert.ok(trace.durationAlternatives[1].cost < trace.durationAlternatives[0].cost)
      assert.equal(trace.durationAlternatives[1].result, 'adopted')
      assert.deepEqual(
        trace.choices.map(({ from, to }) => [from, to]),
        [
          [0, 4],
          [5, 11]
        ]
      )
    }
    console.log(
      JSON.stringify({
        name,
        adopted: trace.choices,
        rejections: trace.rejections,
        durations: trace.durationAlternatives
      })
    )
  }
  // A geometrically coherent owner may change between samples while the
  // installed SDK keeps each published identity and exact camera locked.
  for (const [anchorId, blockedBy, expected] of [
    ['inserted', 'crossing', ['occluded', 'visible', 'unknown', 'unknown']],
    ['crossing', 'inserted', ['visible', 'occluded', 'unknown', 'visible']]
  ]) {
    const name = 'director-crossing-' + anchorId
    const compiled = await build(name, 'crossing', 'absolute', false, false, undefined, {
      anchorId,
      frames: [2, 6, 8, 10]
    })
    await assert.rejects(runAssembly(compiled), /author-locked views/)
    const receipt = await traceOf(name)
    const records = receipt.measured.flatMap(({ observations }) => observations)
    assert.deepEqual(
      records.map(({ sourceSeconds }) => sourceSeconds),
      [2, 6, 8, 10].map((frame) => frame / 24)
    )
    assert.ok(records.every(({ view, viewId }) => view && viewId === 'shot'))
    assert.deepEqual(
      records.map(({ visibility }) => visibility),
      expected
    )
    for (const { visibility, occlusion } of records)
      assert.deepEqual(
        occlusion,
        visibility === 'occluded' ? { kind: 'occluded', by: [blockedBy], evidence: 'ray' } : null
      )
  }
  const exposedView = async (name, label, locked) => {
    const { artifact, plan, outDir } = await build(name, label, locked, false, true)
    const framesDir = join(outDir, 'frames')
    return renderArtifact(Object.create(artifact), plan, {
      root,
      outDir,
      framesDir,
      workers: 1,
      envDrift: false,
      argv: buildHyperframesArgv({
        compositionFile: artifact.entry,
        outDir: framesDir,
        fps: plan.fps,
        compositionWidth: plan.compositionWidth,
        compositionHeight: plan.compositionHeight,
        workers: 1,
        envDrift: false,
        range: { startFrame: 2, endFrame: 2 }
      }),
      segments: [{ index: 0, start: 2, end: 2, frames: 1 }],
      exposure: { samples: 2, shutter: 0.5, authorized: true, shot: { start: 0, end: 5 } }
    })
  }
  const exposed = await exposedView('director-direct-exposure', 'translated')
  assert.equal(exposed.exposure.frames, 1)
  assert.equal(Object.hasOwn(exposed, 'contactDigest'), false)
  const exposurePixel = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    join(exposed.finalFrames.dir, 'frame_000001.png'),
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
  assert.ok(exposurePixel[1] > 100 && exposurePixel[2] > 150 && exposurePixel[3] === 255)
  assert.equal((await traceOf('director-direct-exposure')).status, 'adopted')
  await assert.rejects(exposedView('director-direct-exposure-lock', 'forward', 'all'), /author-locked views/)
  const blockedRoot = output('director-direct-exposure-lock')
  assert.ok(!readdirSync(join(blockedRoot, 'frames')).some((file) => file.endsWith('.png')))
  assert.ok(!readdirSync(blockedRoot).some((file) => file.includes('hyperframes') && file.endsWith('.log')))
  for (const lock of ['all', 'absolute']) {
    const name = 'director-locked-ok-' + lock
    const locked = await build(name, 'stable', lock)
    const result = await runAssembly(locked)
    assert.equal(result.frames, 12)
    assert.equal(result.credentialDigest, locked.credentialDigest, 'verified manual camera must not be rewritten')
    const proof = await traceOf(name)
    assert.equal(proof.status, 'verified-author-lock')
    if (lock === 'all') {
      const sample = proof.measured.flatMap(({ observations }) => observations).find(Boolean)
      const m = sample.view.viewProjection
      const { min, max } = sample.subjectBounds
      const y = [min[0], max[0]].flatMap((x) =>
        [min[1], max[1]].flatMap((y) =>
          [min[2], max[2]].map(
            (z) => (m[1] * x + m[5] * y + m[9] * z + m[13]) / (m[3] * x + m[7] * y + m[11] * z + m[15])
          )
        )
      )
      const expected = (Math.max(...y) - Math.min(...y)) / 2
      const explicitName = 'director-locked-explicit-framing-ok'
      const explicit = await build(explicitName, 'locked-framing-fulfilled', 'all', false, false, expected)
      const explicitResult = await runAssembly(explicit)
      assert.equal(explicitResult.credentialDigest, explicit.credentialDigest)
      const actual = await traceOf(explicitName)
      assert.equal(actual.status, 'verified-author-lock')
      for (const [i, row] of actual.measured.entries())
        assert.ok(row.position.every((n, j) => Math.abs(n - proof.measured[i].position[j]) < 1e-12))
    }
  }
  const nativeCases = [
    ['position', 'native-partial', { position: [2, 1, 5] }],
    ['orientation', 'native-partial', { direction: [0, 0, -2] }]
  ]
  for (const [kind, label, lock] of nativeCases) {
    const name = 'director-native-' + kind
    const rendered = await runAssembly(
      await build(name, label, false, false, false, undefined, { lock, withoutOperations: true })
    )
    assert.equal(rendered.frames, 12)
    const proof = await traceOf(name)
    assert.equal(proof.status, 'adopted')
    const row = proof.measured.find((entry) => entry.observations.some(Boolean))
    if (kind === 'position') {
      assert.deepEqual(row.position, [2, 1, 5])
      assert.ok(Math.abs(row.target[0] - 0.4) < 1e-10)
    } else {
      assert.ok(Math.abs(row.position[0] - 0.4) < 1e-10)
      assert.ok(Math.abs(row.target[0] - row.position[0]) < 1e-10 && row.target[2] < row.position[2])
    }
  }
  const cropLock = { position: [0, 0, 1.5], direction: [0, 0, -1] }
  const cropName = 'director-native-crop-allowed'
  assert.equal(
    (
      await runAssembly(
        await build(cropName, 'native-crop', false, false, false, undefined, {
          lock: cropLock,
          maxCrop: 0.2
        })
      )
    ).frames,
    12
  )
  const acceptedCrop = await traceOf(cropName)
  assert.equal(acceptedCrop.status, 'verified-author-lock')
  assert.deepEqual(acceptedCrop.measured[0].position, cropLock.position)
  const rejectedCropName = 'director-native-crop-refused'
  await assert.rejects(
    runAssembly(
      await build(rejectedCropName, 'native-crop', false, false, false, undefined, {
        lock: cropLock,
        maxCrop: 0.1
      })
    ),
    /author-locked views/
  )
  const deniedCrop = await traceOf(rejectedCropName)
  assert.equal(deniedCrop.status, 'blocked')
  const cropProof = deniedCrop.measured.flatMap(({ observations }) => observations).find(Boolean)
  // Confirm the anchor still qualified; only the independently measured side crop exceeded 10%.
  assert.equal(cropProof.clip, 'inside')
  assert.equal(cropProof.visibility, 'visible')
  const m = cropProof.view.viewProjection
  const bbox = cropProof.subjectBounds
  const horizontal = [bbox.min[0], bbox.max[0]].flatMap((x) =>
    [bbox.min[1], bbox.max[1]].flatMap((y) =>
      [bbox.min[2], bbox.max[2]].map(
        (z) => (m[0] * x + m[4] * y + m[8] * z + m[12]) / (m[3] * x + m[7] * y + m[11] * z + m[15])
      )
    )
  )
  const min = Math.min(...horizontal),
    max = Math.max(...horizontal)
  const removed = 1 - (Math.min(1, max) - Math.max(-1, min)) / (max - min)
  assert.ok(removed > 0.1 && removed < 0.2)
  const cropConflict = deniedCrop.rejected[0].conflict
  assert.equal(cropConflict.cameraSource, '/camera/shots/0/view/lock')
  assert.ok(cropConflict.expectationSources.includes('/camera/shots/0/scale/maxCrop'))
  assert.equal(cropConflict.requested.maxCrop, 0.1)
  assert.ok(Math.abs(cropConflict.measured.crop - removed) < 1e-12)

  await assert.rejects(
    runAssembly(
      await build('director-native-reverse-refused', 'native-crop', false, false, false, undefined, {
        lock: { position: cropLock.position, direction: [0, 0, 1] },
        maxCrop: 0.9
      })
    ),
    /author-locked views/
  )
  // A locked explicit proportion is independently required even without
  // an operation or crop declaration. The 0.8-high plane is three units from a 35° camera.
  const proportion = 0.8 / (2 * 3 * Math.tan((35 * Math.PI) / 360))
  const proportionLock = { position: [0, 0, 3], direction: [0, 0, -1] }
  const noOperation = { lock: proportionLock, withoutOperations: true }
  const validName = 'director-native-locked-proportion-alone'
  assert.equal(
    (await runAssembly(await build(validName, 'native-proportion', false, false, false, proportion, noOperation)))
      .frames,
    12
  )
  assert.equal((await traceOf(validName)).status, 'verified-author-lock')
  const invalidName = 'director-native-locked-proportion-alone-refused'
  await assert.rejects(
    runAssembly(await build(invalidName, 'native-proportion', false, false, false, 0.1, noOperation)),
    /author-locked views/
  )
  const deniedProportion = await traceOf(invalidName)
  assert.equal(deniedProportion.status, 'blocked')
  const proportionConflict = deniedProportion.rejected[0].conflict
  assert.equal(proportionConflict.cameraSource, '/camera/shots/0/view/lock')
  assert.ok(proportionConflict.expectationSources.includes('/camera/shots/0/scale/framing'))
  assert.equal(proportionConflict.requested.framing, 0.1)
  assert.ok(Math.abs(proportionConflict.measured.framing - proportion) < 1e-7)

  assert.ok(
    deniedProportion.measured
      .flatMap(({ observations }) => observations)
      .some((observation) => observation?.clip === 'inside' && observation.visibility === 'visible')
  )
  for (const [label, lock, reason] of [
    ['unknown', false, /required operation facts conflict/],
    ['blocked-custom-up', false, /required operation facts conflict/],
    ['unattested', false, /no certified draw geometry/],
    ['forward', true, /required operation facts conflict/],
    ['forward', 'all', /required operation facts conflict with the author-locked views/],
    ['forward', 'absolute', /required operation facts conflict with the author-locked views/],
    ['empty', false, /no certified draw geometry/],
    ['empty-draw', false, /no certified draw geometry/],
    ['unfittable', false, /required operation facts conflict/],
    ['locked-framing-mismatch', 'all', /required operation facts conflict with the author-locked views/],
    ['locked-framing-mismatch', true, /required operation facts conflict/],
    ['unproven-subject', false, /no unique certified draw geometry binding/],
    ['missing', false, /no unique adopted-view binding/]
  ]) {
    const name = 'director-refused-' + label + '-' + lock
    await assert.rejects(runAssembly(await build(name, label, lock)), reason)
    const frames = join(output(name), 'frames')
    assert.ok(!existsSync(frames) || !readdirSync(frames).some((entry) => entry.endsWith('.png')))
    const trace = await traceOf(name)
    assert.equal(trace.status, 'blocked')
    if (label === 'locked-framing-mismatch' && lock === 'all') {
      const unobstructed = trace.measured.flatMap(({ observations }) => observations)
      assert.ok(unobstructed.length && unobstructed.every((o) => o?.clip === 'inside' && o?.visibility === 'visible'))
    }
    console.log(JSON.stringify({ name, refusal: trace.reason }))
  }
}

async function inspectNarration() {
  installSightlineFixture()
  const sampleRate = 48000
  const cue = (seconds, hz) => {
    const pcm = Buffer.alloc(seconds * sampleRate * 4)
    for (let frame = 0; frame < seconds * sampleRate; frame++) {
      const value = Math.round(4000 * Math.sin((2 * Math.PI * hz * frame) / sampleRate))
      pcm.writeInt16LE(value, frame * 4)
      pcm.writeInt16LE(value, frame * 4 + 2)
    }
    return pcm
  }
  const wav = (name, pcm) => {
    const filename = join(root, name + '.wav')
    execFileSync(
      'ffmpeg',
      ['-v', 'error', '-y', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0', '-c:a', 'pcm_s16le', filename],
      { input: pcm }
    )
    return filename
  }
  const oldTone = cue(3, 397)
  const before = wav('prior-cue', oldTone)
  const after = wav('new-cue', cue(2, 617))
  const tooLong = wav('too-long', cue(4, 617))
  const wrongBefore = wav('wrong-before', cue(3, 499))
  const master = wav('prior-soundtrack', Buffer.concat([cue(2, 223), oldTone, cue(1, 347), cue(2, 811)]))
  const quality = { audio: { src: master, lufs: -18, truePeakDbtp: -1, toleranceLu: 4 } }
  const doc = {
    ...base('narration-edit', [480, 270], 2, 16),
    components: [
      { path: 'shot', stage: 'three', component: { id: 'shot.assembly-sightline', version: '1.0.0' } },
      {
        path: 'meter',
        stage: 'dom',
        component: { id: 'effect.assembly-meter', version: '1.0.0' },
        resultRefs: { anchor: { instancePath: 'shot', objectId: 'inserted', resultName: 'visible' } }
      }
    ],
    operations: [2, 5, 9].map((frame) => ({
      id: 'narration-action-' + frame,
      trigger: { frame },
      source: { path: 'shot', frame },
      state: { path: 'meter', frame },
      visible: ['shot']
    })),
    camera: {
      shots: [
        [0, 3],
        [4, 11],
        [12, 15, 25]
      ].map(([from, to, azimuth]) => ({
        from,
        to,
        subject: 'shot',
        reference: { stage: 'three' },
        scale: {
          subjectHeight: 1.4,
          referenceHeight: 1.4,
          unit: 'scene-unit'
        },
        ...(azimuth === undefined ? {} : { view: { azimuth } }),
        ...(from === 0 ? { response: { stage: 'three', from: 0, to: 3 } } : {})
      }))
    }
  }
  const original = await runAssembly(await compile(doc, 'narration-original', { quality }), { format: 'mp4' })
  assert.ok(original.outFile && original.framesDir)
  const previous = join(output('narration-original'), 'narration-baseline.json')
  assert.ok(existsSync(previous))
  const priorDecision = JSON.parse(readFileSync(previous, 'utf8'))
  const lockedPriorFrames = join(output('narration-original'), priorDecision.framesDir)
  const firstWorkingFrame = join(original.framesDir, 'frame_000001.png')
  const preservedFrame = readFileSync(join(lockedPriorFrames, 'frame_000001.png'))
  writeFileSync(firstWorkingFrame, 'working capture was ruined by a later failed attempt')
  assert.deepEqual(readFileSync(join(lockedPriorFrames, 'frame_000001.png')), preservedFrame)
  assert.equal(doc.camera.shots[0].view, undefined)
  assert.ok(priorDecision.camera.shots[0].view.azimuth < 0)
  assert.deepEqual(priorDecision.camera.shots[0].response, doc.camera.shots[0].response)

  const edit = (prior = previous, oldAsset = before, newAsset = after, at = 4) => ({
    previous: prior,
    before: { at, asset: oldAsset },
    after: { at, asset: newAsset },
    released: 'silence'
  })
  const childInput = join(root, 'narration-edit-input.json')
  writeFileSync(childInput, JSON.stringify({ doc, quality, options: { format: 'mp4', narrationEdit: edit() } }))
  const edited = JSON.parse(
    execFileSync(process.execPath, [process.argv[1], 'narration-child', childInput], {
      cwd: root,
      encoding: 'utf8',
      timeout: 60000
    })
  )
  assert.ok(edited.outFile && edited.framesDir)
  assert.notEqual(edited.credentialDigest, original.credentialDigest)
  const frame = (dir, i) => readFileSync(join(dir, 'frame_' + String(i + 1).padStart(6, '0') + '.png'))
  for (const i of [0, 1, 2, 3, 4, 11, 12, 13, 14, 15])
    assert.deepEqual(frame(edited.framesDir, i), frame(lockedPriorFrames, i), 'locked or seam frame ' + i)
  const runDir = readdirSync(output('narration-revised')).find((n) => n.startsWith('.narration-'))
  const receipt = JSON.parse(readFileSync(join(output('narration-revised'), runDir, 'narration-edit.json'), 'utf8'))
  const selected = JSON.parse(
    readFileSync(join(output('narration-revised'), runDir, 'narration-selection.json'), 'utf8')
  )
  const originalCuts = priorDecision.camera.shots
    .filter(
      ({ from }, i, shots) => i > 0 && from > 4 && from < 12 && shots[i - 1].view.azimuth !== shots[i].view.azimuth
    )
    .map(({ from }) => from)
  assert.deepEqual(originalCuts, [selected.replaced], 'seat chosen from the original actually adopted opposing views')
  assert.notEqual(selected.replaced, 10, 'the original cut need not coincide with the old cue end')
  assert.equal(selected.frame, 8)
  assert.notEqual(selected.replaced, selected.frame, 'this fixture must exercise a real seat change')
  const altered = Math.min(selected.replaced, selected.frame)
  assert.notDeepEqual(
    frame(edited.framesDir, altered),
    frame(lockedPriorFrames, altered),
    'the moved cut must change a real interior frame between prior and new seats'
  )
  assert.deepEqual(receipt.range, [4, 12])
  assert.deepEqual(receipt.seams, [3, 4, 11, 12])
  assert.deepEqual(receipt.cues, {
    at: 4,
    startSample: 96000,
    beforeSamples: 144000,
    afterSamples: 96000,
    oldCut: 10,
    newCut: 8
  })
  const pcm = (movie) =>
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        movie,
        '-map',
        '0:a:0',
        '-ac',
        '1',
        '-ar',
        '48000',
        '-c:a',
        'pcm_s16le',
        '-f',
        's16le',
        'pipe:1'
      ],
      { maxBuffer: 2000000 }
    )
  function energy(samples, seconds, hz) {
    let sin = 0,
      cos = 0
    for (let i = 0; i < 4800; i++) {
      const x = samples.readInt16LE((Math.round(seconds * sampleRate) + i) * 2)
      sin += x * Math.sin((2 * Math.PI * hz * i) / sampleRate)
      cos += x * Math.cos((2 * Math.PI * hz * i) / sampleRate)
    }
    return Math.hypot(sin, cos) / 4800
  }
  const a = pcm(original.outFile),
    b = pcm(edited.outFile)
  assert.ok(energy(a, 3, 397) > 300)
  assert.ok(energy(b, 3, 617) > 300)
  assert.ok(energy(b, 4.5, 397) < 20 && energy(b, 4.5, 617) < 20, 'removed audio must be absent')
  assert.ok(energy(b, 1, 223) > 300 && energy(b, 7, 811) > 300, 'master before and after stay at their source times')
  console.log(JSON.stringify({ name: 'narration-real-edit', ...receipt, editedMovie: edited.outFile }))
  const bogusReceipt = (name, substitute, forgedStreams = false) => {
    const dir = output(name + '-old-film')
    mkdirSync(dir, { recursive: true })
    const source = JSON.parse(readFileSync(previous, 'utf8'))
    cpSync(lockedPriorFrames, join(dir, source.framesDir), { recursive: true })
    const movie = join(dir, 'out.mp4')
    writeFileSync(movie, substitute)
    const path = join(dir, 'narration-baseline.json')
    const streams = forgedStreams
      ? execFileSync(
          'ffmpeg',
          [
            '-v',
            'error',
            '-xerror',
            '-i',
            movie,
            '-map',
            '0:v:0',
            '-map',
            '0:a:0',
            '-c:v',
            'rawvideo',
            '-threads:v',
            '1',
            '-c:a',
            'pcm_s16le',
            '-f',
            'streamhash',
            '-hash',
            'sha256',
            'pipe:1'
          ],
          { encoding: 'utf8' }
        ).trim()
      : source.decodedStreams
    writeFileSync(
      path,
      JSON.stringify({
        ...source,
        movieSha256: createHash('sha256').update(substitute).digest('hex'),
        decodedStreams: streams
      })
    )
    return path
  }
  const wrongMedia = bogusReceipt('wrong-media', Buffer.from('not a movie'))
  const otherFilm = bogusReceipt('other-film', readFileSync(edited.outFile))
  const rehashedFilm = bogusReceipt('other-film-all-hashes', readFileSync(edited.outFile), true)
  const oldFormat = bogusReceipt('old-format', readFileSync(original.outFile))
  writeFileSync(
    oldFormat,
    JSON.stringify({ ...JSON.parse(readFileSync(oldFormat, 'utf8')), format: 'framegantry-narration-base/1' })
  )
  const cases = [
    ['no-historical-baseline-upgrade', edit(oldFormat), /previous receipt must bind the same completed authored work/],
    ['left-lock', edit(previous, before, after, 3), /unlocked window between two explicit camera locks/],
    ['right-lock', edit(previous, before, tooLong), /reaches the right lock/],
    ['rehashed-non-media', edit(wrongMedia), /E_NARRATION_EDIT:.*ffprobe/],
    ['rehashed-other-film', edit(otherFilm), /previous decoded image or audio differs/],
    [
      'rehashed-both-streams',
      edit(rehashedFilm),
      /cannot be reproduced from the verified project frames and soundtrack/
    ],
    ['undeclared-gap', { ...edit(), released: undefined }, /G21\/AUD-SILENCE/],
    ['wrong-cue', edit(previous, wrongBefore), /does not match isolated samples/],
    ['unverified-prior', edit({ ...original }), /must name a verified SDK narration-baseline receipt/]
  ]
  for (const [name, request, reason] of cases) {
    await assert.rejects(
      runAssembly(await compile(doc, name, { quality }), { format: 'mp4', narrationEdit: request }),
      reason
    )
    assert.ok(!existsSync(join(output(name), 'out.mp4')))
    assert.ok(existsSync(join(output(name), 'narration-edit-refusal.json')))
    console.log(JSON.stringify({ name, absentFinalFilm: true }))
  }
  const { operations: _, ...withoutFacts } = doc
  const factless = await runAssembly(await compile(withoutFacts, 'no-required-facts-original', { quality }), {
    format: 'mp4'
  })
  assert.ok(factless.framesDir)
  const factlessPrevious = join(output('no-required-facts-original'), 'narration-baseline.json')
  assert.ok(existsSync(factlessPrevious))
  const factlessEdit = await runAssembly(await compile(withoutFacts, 'no-required-facts-revised', { quality }), {
    format: 'mp4',
    narrationEdit: edit(factlessPrevious)
  })
  assert.ok(factlessEdit.outFile && factlessEdit.framesDir)
  for (const i of [0, 1, 2, 3, 4, 11, 12, 13, 14, 15])
    assert.deepEqual(frame(factless.framesDir, i), frame(factlessEdit.framesDir, i), 'factless lock/seam ' + i)
  assert.notDeepEqual(frame(factless.framesDir, 8), frame(factlessEdit.framesDir, 8))
  console.log(
    JSON.stringify({ name: 'no-required-facts', lockAndSeamFramesUnchanged: true, editedMovie: factlessEdit.outFile })
  )
}

async function inspectSceneDependencies() {
  const folder = join(root, 'components/shots/scene-gorge')
  cpSync(join(builtins, 'shots/scene-gorge'), folder, { recursive: true })
  const doc = {
    ...base('scene-dependency-proof', [480, 270], 24, 6),
    components: [
      {
        path: 'gorge',
        stage: 'three',
        component: { id: 'shot.scene-gorge', version: '1.0.0' },
        solve: { level: 'L1', errorBound: 0.01 }
      }
    ]
  }
  const scenePath = 'assets/scene.json'
  const modelPath = 'assets/spire.model.json'
  const bindingPath = join(folder, 'src/scene-inputs.json')
  const bindingBefore = readFileSync(bindingPath)
  const entryPath = join(folder, 'src/index.ts')
  const entryBefore = readFileSync(entryPath)
  const manifestPath = join(folder, 'manifest.json')
  const manifestBefore = readFileSync(manifestPath)
  const sceneBefore = readFileSync(join(folder, scenePath))
  const modelBefore = readFileSync(join(folder, modelPath))
  const manifest = JSON.parse(manifestBefore)
  const replace = (asset, value) => {
    const bytes = Buffer.from(JSON.stringify(value))
    writeFileSync(join(folder, asset), bytes)
    Object.assign(
      manifest.assets.find(({ path }) => path === asset),
      {
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex')
      }
    )
    writeFileSync(manifestPath, JSON.stringify(manifest))
  }
  const take = async (workspace, source = doc, expectProducer = true) => {
    const { artifact, plan, outDir } = await compile(source, 'scene-deps-' + workspace)
    const framesDir = join(outDir, 'frames')
    const result = await renderArtifact(artifact, plan, {
      root,
      outDir,
      framesDir,
      resume: workspace === 'reopen',
      workers: 1,
      envDrift: false,
      argv: buildHyperframesArgv({
        compositionFile: artifact.entry,
        outDir: framesDir,
        fps: plan.fps,
        compositionWidth: 480,
        compositionHeight: 270,
        workers: 1,
        envDrift: false
      })
    })
    const receipt = join(outDir, 'scene-preparation.json')
    assert.equal(existsSync(receipt), expectProducer, 'only adopted producer should prepare scene inputs')
    const calculated = expectProducer ? JSON.parse(readFileSync(receipt, 'utf8')) : []
    const actual = result.first.renderLog.text
      .split('\n')
      .filter((line) => line.includes('__renderSdk:scene-prepared '))
      .map((line) => JSON.parse(line.split('__renderSdk:scene-prepared ')[1]))
    assert.deepEqual(
      [...new Set(actual.filter(({ instance }) => instance === 'gorge').map(({ kind }) => kind))].sort(),
      expectProducer ? ['camera-path', 'model', 'model-geometry', 'terrain', 'world-layout'] : []
    )
    return { calculated, frames: result.finalFrames.frameFileSha256 }
  }
  function ran(result) {
    return result.calculated
      .filter((row) => row.calculations)
      .map(({ kind, asset, object }) => kind + ':' + asset + (object ? '/' + object : ''))
      .sort()
  }
  function assertValidRevision(prior, edit, cold, expected) {
    assert.deepEqual(ran(edit), expected)
    assert.notDeepEqual(edit.frames, prior.frames)
    assert.deepEqual(
      edit.frames,
      cold.frames,
      'reopened picture must match the same edited inputs from cold preparation'
    )
    assert.equal(ran(cold).length, 9)
  }
  try {
    const original = await take('reopen')
    assert.equal(ran(original).length, 9)
    // A real, admitted optional declaration is not a producer binding.
    for (const [kind, path] of [
      ['scene', 'assets/unused-scene.json'],
      ['model-doc', 'assets/unused-model.json']
    ]) {
      manifest.assets.push({ kind, path, required: false })
      replace(path, { unused: 'invalid for a SceneDoc or ModelDoc, but valid inert JSON' })
    }
    // Even a real entry in the named producer's bindings is not a model
    // read when no normalized entity adopts it.
    const binding = JSON.parse(bindingBefore)
    binding.models.unused = 'assets/unused-model.json'
    writeFileSync(bindingPath, JSON.stringify(binding))
    const optional = await take('reopen')
    assert.deepEqual(ran(optional), [])
    assert.deepEqual(optional.frames, original.frames)
    assert.ok(optional.calculated.every(({ asset }) => !asset.includes('unused-')))
    manifest.assets.find(({ path }) => path === binding.models.unused).required = true
    writeFileSync(manifestPath, JSON.stringify(manifest))
    await assert.rejects(compile(doc, 'scene-unused-required-model'), /required bound model is not adopted/)
    manifest.assets.find(({ path }) => path === binding.models.unused).required = false
    writeFileSync(manifestPath, JSON.stringify(manifest))

    const scene = JSON.parse(sceneBefore)
    scene.camera.points[0][0] += 3
    replace(scenePath, scene)
    const cameraEdited = await take('reopen')
    assertValidRevision(original, cameraEdited, await take('camera-cold'), ['camera-path:' + scenePath])

    const model = JSON.parse(modelBefore)
    model.materials.stone.base = 'color.accent'
    replace(modelPath, model)
    const materialEdited = await take('reopen')
    assertValidRevision(cameraEdited, materialEdited, await take('material-cold'), ['model:' + modelPath])
    assert.equal(
      materialEdited.calculated.filter(({ kind, calculations }) => kind === 'model-geometry' && calculations).length,
      0
    )

    model.nodes.find(({ id }) => id === 'shaft').size[1] *= 1.25
    replace(modelPath, model)
    const modelEdited = await take('reopen')
    assertValidRevision(materialEdited, modelEdited, await take('model-cold'), [
      'model-geometry:' + modelPath + '/shaft',
      'model:' + modelPath
    ])

    scene.terrain.seed += 23
    replace(scenePath, scene)
    const terrainEdited = await take('reopen')
    assertValidRevision(modelEdited, terrainEdited, await take('terrain-cold'), [
      'terrain:' + scenePath,
      'world-layout:' + scenePath
    ])
    console.log(
      JSON.stringify({
        original: ran(original),
        unusedOptional: ran(optional),
        material: ran(materialEdited),
        camera: ran(cameraEdited),
        model: ran(modelEdited),
        terrain: ran(terrainEdited),
        allEditedFramesEqualCold: true
      })
    )
    // A component that still uses ordinary host assets/Scene3D takes the
    // same cold materializer without becoming a named preparation producer.
    const dunes = await take(
      'ordinary-dunes',
      {
        ...doc,
        components: [{ path: 'gorge', stage: 'three', component: { id: 'shot.scene-dunes', version: '1.0.0' } }]
      },
      false
    )
    assert.equal(dunes.frames.length, 6)

    // Same file and valid export name alone cannot substitute a different
    // runtime export; no mount or capture may adopt the substitute.
    writeFileSync(
      entryPath,
      entryBefore
        .toString('utf8')
        .replace(
          "export { default as sceneInputBinding } from './scene-inputs.json'",
          "export { default as unusedBinding } from './scene-inputs.json'; export const sceneInputBinding = {}"
        )
    )
    await assert.rejects(take('spoofed-runtime-producer'), /executed producer registration differs/)
    writeFileSync(entryPath, entryBefore)
    console.log(
      JSON.stringify({
        ordinaryDunesFrames: dunes.frames.length,
        spoofedProducerRejected: true,
        unusedRequiredRejected: true
      })
    )
    replace(modelPath, { materials: {}, nodes: [{ id: 'shaft', type: 'unreal-node' }] })
    await assert.rejects(compile(doc, 'scene-admitted-bad-input'), /E_MODEL_/)
  } finally {
    writeFileSync(entryPath, entryBefore)
    writeFileSync(bindingPath, bindingBefore)
    writeFileSync(join(folder, scenePath), sceneBefore)
    writeFileSync(join(folder, modelPath), modelBefore)
    writeFileSync(manifestPath, manifestBefore)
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
if (mode === 'depth-witness') await inspectDirector(true)
if (!mode || mode === 'exposure') await inspectExposure()
if (!mode || mode === 'narration') await inspectNarration()
if (mode === 'scene') await inspectSceneDependencies()

if (mode === 'narration-child') {
  const input = JSON.parse(readFileSync(process.argv[3], 'utf8'))
  const compiled = await compile(input.doc, 'narration-revised', { quality: input.quality })
  console.log(JSON.stringify(await runAssembly(compiled, input.options)))
}
