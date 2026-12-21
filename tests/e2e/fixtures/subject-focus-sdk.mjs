import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const sdk = join(root, 'node_modules/@framegantry/sdk')
assert.ok(existsSync(join(sdk, 'SDK.md')))
const component = join(root, 'components/shots/focus-subjects')
cpSync(join(sdk, 'components/shots/orbit'), component, { recursive: true })
const manifest = JSON.parse(readFileSync(join(component, 'manifest.json'), 'utf8'))
writeFileSync(join(component, 'manifest.json'), JSON.stringify({ ...manifest, id: 'shot.focus-subjects' }))
mkdirSync(join(component, 'src'), { recursive: true })
writeFileSync(
  join(component, 'src/domain-results.json'),
  JSON.stringify({
    outputs: { eye: { kind: 'screenProjection', objectIds: ['foreground', 'other'] } }
  })
)
writeFileSync(
  join(component, 'src/index.ts'),
  `export default {
  mount(el, o) {
    const T=o.three
    function note(name,z,color){
      const mesh=new T.Mesh(new T.PlaneGeometry(0.75,0.75),new T.MeshBasicMaterial({color}));
      mesh.name=name; mesh.position.z=z; mesh.frustumCulled=false;
      o.scene.add(mesh); o.scene3d.observeOpaqueMesh(mesh);
      o.domain.publish({ref:{instancePath:o.instancePath,objectId:name,resultName:'eye'},kind:'screenProjection',space:'screen',
        instanceStartSeconds:o.clock.instanceStartFrame/o.fps,window:{fromSeconds:o.clock.instanceStartFrame/o.fps,toSeconds:(o.clock.instanceStartFrame+o.frames)/o.fps},dependencies:[],
        sample(seconds){
          if(name==='foreground'&&Math.round(seconds*o.fps)===7&&el.bRig.parent===el.b)el.a.attach(el.bRig);
          return o.scene3d.projectOpaqueAnchor(mesh.getWorldPosition(new T.Vector3()).toArray(),{width:o.composition.width,height:o.composition.height},{objectId:name,resultName:'eye',viewId:o.instancePath,seconds})}
      }); return mesh
    }
    el.a=note('foreground',0,'#f6ca70');
    el.b=note('other',1,'#778eb8');
    const wing=new T.Mesh(new T.PlaneGeometry(.8,.8),new T.MeshBasicMaterial({color:'#f6ca70'}));
    wing.name='foreground-detail'; wing.frustumCulled=false; wing.visible=false;
    wing.position.set(-2.1,0,.15);
    el.aRig=new T.Group(); el.bRig=new T.Group(); el.a.add(el.aRig); el.b.add(el.bRig);
    el.aRig.add(wing); o.scene3d.observeOpaqueMesh(wing); el.detail=wing;
  },
  drawAt({el,frameIndex:f}){
    el.a.position.x=f>=11?4.3:f>=3?.72:0;
    if(el.bRig.parent!==el.b){el.b.add(el.bRig);el.bRig.position.set(0,0,0);el.bRig.quaternion.identity();el.bRig.scale.set(1,1,1);}
    if(f===7)el.bRig.add(el.detail);
    else if(f>=6&&f<10)el.detail.removeFromParent();
    else if(el.detail.parent!==el.aRig)el.aRig.add(el.detail);
    el.detail.visible=f>=10||f===7;
    el.a.visible=f<6||f===7||f>=10;
    el.b.visible=f<6||f>=7;
  }
}`
)
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
const fps = 24
const ref = (objectId) => ({ instancePath: 'cast', objectId, resultName: 'eye' })
const optics = { range: 1, aperture: 7 }
const shots = [
  {
    span: [0, 8],
    rig: 'dolly',
    lookAt: { kind: 'point', at: [0, 0, 0] },
    dof: { ...optics, subjects: [ref('foreground'), ref('other')] }
  },
  {
    span: [8, 12],
    rig: 'dolly',
    lookAt: { kind: 'point', at: [0, 0, 0] },
    dof: { ...optics, subjects: [ref('foreground'), ref('other')] }
  }
]
async function build(id, edit = () => {}) {
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id, width: 320, height: 180, fps, durationFrames: 12, seed: 7 },
    theme: { base: themeId },
    components: [{ path: 'cast', stage: 'three', component: { id: 'shot.focus-subjects', version: '1.0.0' } }],
    camera: {
      shots: [{ from: 0, to: 11, subject: 'cast', reference: { stage: 'three' } }],
      plan: { id: 'focus', unit: 'declared-scene-unit', shots: structuredClone(shots) }
    }
  }
  edit(doc)
  return compileAssembly(doc, {
    root,
    outDir: join(root, 'out', id),
    subframe: true,
    themeId,
    theme: { ...theme, semantic: { ...theme.semantic, 'post.grain.amount': '0', 'post.bloom.strength': '0' } }
  })
}
await assert.rejects(
  build('invalid-focus', (doc) => {
    doc.camera.plan.shots[0].dof.subjects[0].objectId = 'missing'
  }),
  /E_DOMAIN_CAMERA_FOCUS_SOURCE/
)
await assert.rejects(
  build('duplicate-focus', (doc) => {
    doc.camera.plan.shots[0].dof.subjects[1] = ref('foreground')
  }),
  /E_DOMAIN_CAMERA_FOCUS_SOURCE/
)
await assert.rejects(
  build('foreign-focus', (doc) => {
    doc.camera.plan.shots[0].dof.subjects[1].instancePath = 'different'
  }),
  /E_DOMAIN_CAMERA_FOCUS_SOURCE/
)
const dynamic = await build('dynamic-focus')
const fixed = await build('physical-fixed-focus', (doc) => {
  // Compare actual composite pixels when the witnessed front plane wins the tie in priority.
  for (const shot of doc.camera.plan.shots) shot.dof = { ...optics, focus: 5 }
})
const regionGain = { instance: 'cast', gain: 2, region: { x: 120, y: 60, w: 80, h: 60 } }
const dynamicExposure = await build('dynamic-focus-with-exposure', (doc) => {
  doc.camera.shots[0].layerExposure = regionGain
})
const fixedExposure = await build('fixed-focus-with-exposure', (doc) => {
  doc.camera.shots[0].layerExposure = regionGain
  for (const shot of doc.camera.plan.shots) shot.dof = { ...optics, focus: 5 }
})
assert.ok(dynamic.plan.cuts.some(({ frame, kind }) => frame === 8 && kind === 'hard'))
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
async function sample(buildResult, id, frames, { fractional = false, focus = true, witness = false } = {}) {
  const page = await browser.newPage()
  const records = new Map()
  const switches = new Map()
  const errors = []
  const graphics = []
  page.on('pageerror', (err) => errors.push(String(err)))
  page.on('console', (message) => {
    const line = message.text()
    if (line.startsWith('__renderSdk:graphics ')) graphics.push(JSON.parse(line.slice('__renderSdk:graphics '.length)))
    if (line.startsWith('__renderSdk:camera-focus ')) {
      const item = JSON.parse(line.slice('__renderSdk:camera-focus '.length))
      records.set(item.frame, item)
    }
    if (line.startsWith('__renderSdk:camera-focus-switch ')) {
      const item = JSON.parse(line.slice('__renderSdk:camera-focus-switch '.length))
      switches.set(item.frame, item)
    }
  })
  try {
    if (witness) {
      await page.evaluateOnNewDocument(() => {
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
                  create(...args) {
                    const api = runtime.create(...args)
                    if (args[1].instancePath === 'cast')
                      window.probeCast = (frame, fps) => api.renderCameraWitness(frame, frame, fps)
                    return api
                  }
                }
              }
            }
          }
        })
      })
    }
    await page.setViewport({ width: 320, height: 180 })
    const entry = fractional ? buildResult.artifact.exposurePage : buildResult.artifact.entry
    try {
      await page.goto(pathToFileURL(entry).href, { waitUntil: 'load', timeout: 10_000 })
      await page.evaluate(() =>
        Promise.race([
          window.__ready ?? Promise.reject(new Error('no host ready signal')),
          new Promise((_, reject) => setTimeout(() => reject(new Error('host ready timed out')), 8000))
        ])
      )
    } catch (error) {
      throw new Error(entry + ': ' + error + '\n' + errors.join('\n'), { cause: error })
    }
    if (process.env.FRAMEGANTRY_REQUIRE_HARDWARE_GPU === '1')
      assert.ok(
        graphics.length &&
          graphics.every(
            ({ renderer }) => renderer && !/SwiftShader|llvmpipe|softpipe|Software Rasterizer/i.test(renderer)
          ),
        JSON.stringify(graphics)
      )
    const read = []
    let previousFrame
    for (const frame of frames) {
      if (witness && previousFrame !== undefined)
        await page.evaluate(({ previousFrame, fps }) => window.probeCast(previousFrame, fps), { previousFrame, fps })
      records.clear()
      switches.clear()
      const adopted = await page.evaluate(
        ({ id, frame, fps }) => {
          const host = window.__renderSdk
          const previous = host.renderCounts.cast
          window.__timelines[id].time(frame / fps, false)
          if (host.renderCounts.cast !== previous + 1 || Math.abs(host.frame - frame) > 0.0001)
            throw new Error('requested capture clock was not rendered: ' + frame)
          return host.frame
        },
        { id, frame, fps }
      )
      const png = await page.screenshot()
      assert.equal(
        records.has(adopted),
        focus,
        'unexpected focus receipt state for the actual draw at frame ' + adopted
      )
      read.push({ png, mark: records.get(adopted), transition: switches.get(adopted) })
      previousFrame = adopted
    }
    assert.deepEqual(errors, [])
    if (process.env.FRAMEGANTRY_REQUIRE_HARDWARE_GPU === '1') console.log(JSON.stringify({ id, fractional, graphics }))
    return read
  } finally {
    await page.close()
  }
}
try {
  // Explicitly enter the second mirror-free shot before sampling earlier history.
  const order = [8, 1, 4, 6, 10, 1, 8, 11, 7, 11]
  const actual = await sample(dynamic, 'dynamic-focus', order)
  assert.deepEqual(
    actual.map(({ mark }) => mark?.subject?.objectId ?? null),
    ['other', 'other', 'foreground', null, 'foreground', 'other', 'other', 'foreground', null, 'foreground']
  )
  const consecutive = await sample(dynamic, 'dynamic-focus', [2, 3, 4, 5, 6, 7, 8, 9, 2])
  assert.deepEqual(
    consecutive.map(({ transition }) =>
      transition ? [transition.fromFrame, transition.frame, transition.from?.objectId, transition.to?.objectId] : null
    ),
    [null, [2, 3, 'other', 'foreground'], null, null, [5, 6, 'foreground', undefined], null, null, null, null],
    'only actual adjacent submitted transitions may publish a switch, not a cut or a reverse seek'
  )
  assert.equal(consecutive[6].mark?.cut, true)
  assert.deepEqual(consecutive[6].png, actual[0].png, 'a cold cut must paint exactly the same point as a traversed cut')
  const [fresh] = await sample(dynamic, 'dynamic-focus', [3])
  assert.equal(fresh.transition, undefined, 'new delivery mounts do not inherit a prior main draw')
  assert.deepEqual(fresh.mark, consecutive[1].mark, 'history cannot alter the currently adopted focus')
  assert.deepEqual(fresh.png, consecutive[1].png)
  const [, acrossWitness] = await sample(dynamic, 'dynamic-focus', [2, 3], { witness: true })
  assert.deepEqual(acrossWitness, consecutive[1], 'a paint-only witness does not consume or replace output history')
  const receipt = actual.map(({ mark }) => mark)
  assert.equal(receipt[0].cut, true)
  assert.equal(receipt[1].cut, false)
  assert.equal(receipt[3].distance, null)
  assert.ok(Math.abs(receipt[1].distance - 5) < 1e-12 && Math.abs(receipt[2].distance - 6) < 1e-12)
  assert.equal(receipt[1].sourceSeconds, 1 / fps)
  assert.notEqual(receipt[1].key, receipt[2].key)
  assert.notEqual(receipt[0].key, receipt[1].key)
  assert.deepEqual(actual[1], actual[5])
  assert.deepEqual(actual[0], actual[6])
  assert.deepEqual(actual[7], actual[9])
  assert.equal(receipt[7].bounds.objectId, 'foreground')
  assert.equal(receipt[7].bounds.seconds, 11 / fps)
  assert.ok(receipt[7].bounds.min[0] < 2 && receipt[7].bounds.max[0] > 4)
  assert.ok(Math.abs(receipt[7].distance - 5.85) < 1e-10)
  assert.ok(receipt[7].pixel.every((p) => p % 1 === 0.5))
  assert.equal(receipt[8].bounds, undefined)
  const [reference] = await sample(fixed, 'physical-fixed-focus', [1], { focus: false })
  assert.deepEqual(actual[1].png, reference.png, 'subject focus must actually drive the existing depth composite')
  const [exposed] = await sample(dynamicExposure, 'dynamic-focus-with-exposure', [1])
  const [fixedExposed] = await sample(fixedExposure, 'fixed-focus-with-exposure', [1], { focus: false })
  assert.equal(exposed.mark?.distance, receipt[1].distance, 'regional color intent must not change the adopted focus')
  assert.notDeepEqual(exposed.png, actual[1].png, 'the authorized region must change the image with tracking enabled')
  assert.deepEqual(exposed.png, fixedExposed.png, 'the same composite must apply both the actual focus and region gain')
  const fractional = await sample(dynamic, 'dynamic-focus', [3.5, 8, 2.5], { fractional: true })
  assert.deepEqual(
    fractional.map(({ mark }) => mark?.subject?.objectId),
    ['foreground', 'other', 'other']
  )
  console.log(JSON.stringify(receipt))
} finally {
  await browser.close()
}
