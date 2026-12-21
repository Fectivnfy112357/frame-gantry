import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import puppeteer from 'puppeteer-core'
import { PNG } from 'pngjs'
import { createHash } from 'node:crypto'
import { compileAssembly } from '@framegantry/compiler'
import { engineComponentRoot, fixtureTheme, fixtureManifest } from '../helpers/engine-fixtures.ts'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

const root = process.cwd()
const project = resolve('out/domain-mount-project')
const component = join(project, 'components/shots/pool')
mkdirSync(join(component, 'src'), { recursive: true })
const waterManifest = fixtureManifest('shot.pool', 'three', [
  'color.surface',
  'color.text',
  'color.accent',
  'color.muted'
])
waterManifest.randomness.usesSeed = true
writeFileSync(join(component, 'manifest.json'), JSON.stringify(waterManifest))
writeFileSync(
  join(component, 'src/index.ts'),
  `export default {
  mount(el, o) {
    el.take = o.scene3d.direct(o, {
      camera: {type:'path', points:[[0,4,10],[1,4,10]], lookAt:[0,1,0], ease:'linear'},
      sky: {kind:'gradient',zenith:'color.surface',horizon:'color.text',sun:{elevation:30,azimuth:90}},
      water: {angularSpeed:1.44,size:[10,10],level:0,color:'color.accent',segments:8},
      cast: {dives:[{id:'diver',launch:[0,2,0],velocity:[1,2,0],takeoff:0}]},
      spray: {count:8,radius:0.04}
    })
    if (window.contactProbe) {
      window.contactProbe.read = () => {
        let water, spray
        o.scene.traverse((object) => {
          if (object.material?.uniforms?.uImpacts) water = object
          if (object.isInstancedMesh && object.geometry.parameters?.radius === 0.04) spray = object
        })
        const wave = water.material.uniforms.uImpacts.value[0].toArray()
        const drops = Array.from({length:spray.count}, (_, i) => {
          const m = new o.three.Matrix4()
          spray.getMatrixAt(i, m)
          return m.elements.slice(12, 15)
        })
        // A negative age disables the shader slot; its remaining values are ignored.
        return {wave: wave[2] < 0 ? [0, 0, wave[2], 0] : wave, drops}
      }
    }
  },
  drawAt({el, clock}) {
    const probe = window.contactProbe
    if (probe?.freeze) return
    if (probe && clock.localFrame !== 0) {
      // The shot contact is generally off the output frame grid. Use three
      // distinct timeline cues to sample the real consumers at exact seconds.
      const event = el.take.impacts[0]
      const seconds = event.seconds + (clock.projectSeconds - 1) / 4
      const localFrame = seconds * clock.fps
      if (clock.projectSeconds === 1 && localFrame / clock.fps !== event.seconds) throw new Error('fixture time did not round-trip')
      el.take.setFrame({...clock, localFrame, projectSeconds: seconds})
      return
    }
    el.take.setFrame(clock)
  }
}`
)
const hud = join(project, 'components/effects/hud')
mkdirSync(join(hud, 'src'), { recursive: true })
const hudManifest = fixtureManifest('effect.hud', 'dom', ['color.surface', 'color.text', 'color.accent'])
writeFileSync(join(hud, 'manifest.json'), JSON.stringify(hudManifest))
writeFileSync(
  join(hud, 'src/index.ts'),
  `export default {
  mount(_, o) { o.results.bind('anchor', 'screenProjection', 'screen', false); o.dom.box({id:'marker', x:0, y:0, w:8, h:8, background:'color.surface'}) },
  drawAt(ctx) {
    const p=ctx.results.read('anchor')
    const label=ctx.authoring.query.screenLabel(p,{viewId:p?.viewId ?? 'main',width:8,height:8,margin:4,gap:2,requireVisible:false})
    ctx.dom.get('marker').set({text:p ? String(p.seconds) : '',x:label.box?.x ?? 0,y:label.box?.y ?? 0,visible:label.box!==null})
  }
}`
)
const skeletonComponent = join(project, 'components/shots/skeleton')
mkdirSync(join(skeletonComponent, 'src'), { recursive: true })
mkdirSync(join(skeletonComponent, 'assets'), { recursive: true })
const vertices = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)
const joints = Buffer.alloc(12)
const weights = Buffer.from(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]).buffer)
const data = Buffer.concat([vertices, joints, weights])
const gltf = JSON.stringify({
  asset: { version: '2.0' },
  buffers: [{ byteLength: data.length, uri: 'data:application/octet-stream;base64,' + data.toString('base64') }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: 36 },
    { buffer: 0, byteOffset: 36, byteLength: 12 },
    { buffer: 0, byteOffset: 48, byteLength: 48 }
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
    { bufferView: 1, componentType: 5121, count: 3, type: 'VEC4' },
    { bufferView: 2, componentType: 5126, count: 3, type: 'VEC4' }
  ],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
  nodes: [{ name: 'body', mesh: 0, skin: 0 }, { name: 'actual-bone' }],
  skins: [{ joints: [1], skeleton: 1 }],
  scenes: [{ nodes: [0, 1] }],
  scene: 0
})
writeFileSync(join(skeletonComponent, 'assets/actor.gltf'), gltf)
const skeletonManifest = fixtureManifest('shot.skeleton', 'three')
skeletonManifest.assets = [
  {
    path: 'assets/actor.gltf',
    sha256: createHash('sha256').update(gltf).digest('hex'),
    bytes: Buffer.byteLength(gltf),
    kind: 'model',
    required: true
  }
]
writeFileSync(join(skeletonComponent, 'manifest.json'), JSON.stringify(skeletonManifest))
writeFileSync(
  join(skeletonComponent, 'src/index.ts'),
  `export default {
 async mount(_,o) {
   const model=await o.model(o.asset('assets/actor.gltf'))
   const body=model.scene.getObjectByName('body')
   body.geometry.addEventListener('dispose',()=>console.info('fixture:geometry-disposed'))
   o.scene.add(model.scene)
   o.scene3d.bindings.bindSkeletonBone(o.instancePath,'handAnchor',body.skeleton,'missing-hand','assets/actor.gltf')
 }, drawAt() {}
}`
)
const goodSkeletonComponent = join(project, 'components/shots/skeleton-valid')
mkdirSync(join(goodSkeletonComponent, 'src'), { recursive: true })
mkdirSync(join(goodSkeletonComponent, 'assets'), { recursive: true })
writeFileSync(join(goodSkeletonComponent, 'assets/actor.gltf'), gltf)
writeFileSync(
  join(goodSkeletonComponent, 'manifest.json'),
  JSON.stringify({ ...skeletonManifest, id: 'shot.skeleton-valid' })
)
writeFileSync(
  join(goodSkeletonComponent, 'src/index.ts'),
  readFileSync(join(skeletonComponent, 'src/index.ts'), 'utf8').replace('missing-hand', 'actual-bone')
)
function declareResults(componentDir, declaration) {
  writeFileSync(join(componentDir, 'src/domain-results.json'), JSON.stringify(declaration))
}
declareResults(component, { outputs: { screen: { kind: 'screenProjection', objectIds: ['diver'] } } })
declareResults(hud, { inputs: { anchor: { kind: 'screenProjection', required: false } } })
const requiredHud = join(project, 'components/effects/required-hud')
mkdirSync(join(requiredHud, 'src'), { recursive: true })
writeFileSync(join(requiredHud, 'manifest.json'), JSON.stringify({ ...hudManifest, id: 'effect.required-hud' }))
writeFileSync(
  join(requiredHud, 'src/index.ts'),
  readFileSync(join(hud, 'src/index.ts'), 'utf8').replace("'screen', false", "'screen', true")
)
declareResults(requiredHud, { inputs: { anchor: { kind: 'screenProjection', required: true } } })
for (const dir of [skeletonComponent, goodSkeletonComponent]) {
  declareResults(dir, {
    outputs: {
      handAnchor: { kind: 'screenProjection' },
      anchor: { kind: 'attachPoint', objectIds: ['character'] }
    }
  })
}
const input = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'pool', width: 480, height: 270, fps: 24, durationFrames: 72, seed: 7 },
  theme: { base: 'engine-fixture' },
  components: [
    {
      path: 'pool',
      stage: 'three',
      component: { id: 'shot.pool', version: '1.0.0' },
      startFrame: 0,
      durationFrames: 72
    }
  ]
}
const browserPath = findCaptureBrowser(process.env, homedir())
assert.ok(browserPath, 'capture browser required')

async function compile(level, name) {
  const doc = structuredClone(input)
  doc.components[0].solve = level === 'L0' ? { level } : { level, errorBound: 0.1 }
  const outDir = resolve('out', name)
  mkdirSync(outDir, { recursive: true })
  return compileAssembly(doc, {
    root: project,
    outDir,
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(doc.theme.base),
    themeId: doc.theme.base
  })
}

test('正式装配页面先准备真实接触事件再显示水面，不支持的等级拒绝首帧', { timeout: 45000 }, async () => {
  console.info('stage: compile L0')
  const positive = await compile('L0', 'domain-mount-positive')
  console.info('stage: compile L1')
  const negative = await compile('L1', 'domain-mount-negative')
  const absentDoc = structuredClone(input)
  absentDoc.components = [
    { path: 'pulse', stage: 'dom', component: { id: 'effect.engine-probe', version: '1.0.0' }, solve: { level: 'L0' } }
  ]
  const absent = await compileAssembly(absentDoc, {
    root: project,
    outDir: resolve('out/domain-mount-absent'),
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(absentDoc.theme.base),
    themeId: absentDoc.theme.base
  })
  console.info('stage: launch browser')
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--allow-file-access-from-files'
    ]
  })
  try {
    console.info('stage: new page')
    const page = await browser.newPage()
    await page.setViewport({ width: 480, height: 270 })
    page.on('pageerror', (error) => console.error('PAGE ERROR', error.message))
    page.on('console', (message) => console.info('browser:', message.text()))
    await page.goto(pathToFileURL(absent.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    const absentFailure = await page.evaluate(async () => {
      try {
        await window.__ready
        return ''
      } catch (e) {
        return String(e)
      }
    })
    assert.match(absentFailure, /E_DOMAIN_OUTPUT.*pulse.*none/)
    assert.equal(await page.evaluate(() => window.__renderSdk.drawCounts.pulse ?? 0), 0)
    console.info('stage: open negative')
    await page.goto(pathToFileURL(negative.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    const failure = await page.evaluate(async () => {
      try {
        await window.__ready
        return ''
      } catch (e) {
        return String(e)
      }
    })
    assert.match(failure, /E_DOMAIN_OUTPUT.*L1/)
    assert.equal(await page.evaluate(() => window.__renderSdk.drawCounts.pool ?? 0), 0)
    console.info('stage: open page')
    await page.goto(pathToFileURL(positive.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    console.info('stage: await ready')
    assert.equal(
      await page.evaluate(() =>
        Promise.race([
          window.__ready,
          new Promise((_, reject) => setTimeout(() => reject(new Error('ready timeout')), 15000))
        ])
      ),
      true
    )
    const first = PNG.sync.read(Buffer.from(await page.screenshot()))
    const colours = new Set()
    for (let i = 0; i < first.data.length; i += 4) colours.add(first.data.subarray(i, i + 3).join(','))
    assert.ok(colours.size > 1, 'rendered frame must contain visible variation')
    console.info('stage: seek')
    await page.evaluate(() => {
      window.__timelines.pool.time(1)
    })
    console.info('stage: seek returned')
    assert.ok((await page.evaluate(() => window.__renderSdk.drawCounts.pool)) >= 2)
  } finally {
    console.info('stage: close browser')
    await browser.close()
  }
})

test('HUD 先后声明都读取同一真实角色与最终相机投影', { timeout: 45000 }, async () => {
  const docs = [true, false].map((hudFirst) => {
    const doc = structuredClone(input)
    const target = doc.components[0]
    target.solve = { level: 'L0' }
    target.startFrame = 12
    target.durationFrames = 60
    const overlay = {
      path: 'hud',
      stage: 'dom',
      component: { id: 'effect.hud', version: '1.0.0' },
      resultRefs: { anchor: { instancePath: 'pool', objectId: 'diver', resultName: 'screen' } }
    }
    doc.components = hudFirst ? [overlay, target] : [target, overlay]
    return doc
  })
  const compiled = []
  for (const [index, doc] of docs.entries())
    compiled.push(
      await compileAssembly(doc, {
        root: project,
        outDir: resolve('out/domain-hud-' + index),
        packagedComponentRoot: engineComponentRoot,
        toolchainRoot: root,
        theme: fixtureTheme(doc.theme.base),
        themeId: doc.theme.base
      })
    )
  const locked = []
  for (const [index, azimuth] of [-45, 45].entries()) {
    const doc = structuredClone(docs[0])
    doc.camera = {
      shots: [
        {
          from: 12,
          to: 71,
          subject: 'pool',
          reference: { stage: 'three' },
          scale: { subjectHeight: 1.6, referenceHeight: 1, unit: 'meter', framing: 0.06 },
          view: { azimuth, elevation: 5 + 30 * index, fov: 48 }
        }
      ]
    }
    locked.push(
      await compileAssembly(doc, {
        root: project,
        outDir: resolve('out/domain-hud-locked-' + index),
        packagedComponentRoot: engineComponentRoot,
        toolchainRoot: root,
        theme: fixtureTheme(doc.theme.base),
        themeId: doc.theme.base
      })
    )
  }
  const typo = structuredClone(docs[0])
  typo.components[0].resultRefs.anchor.objectId = 'unknown-diver'
  const rejectAtCompile = (doc, pattern) =>
    assert.rejects(
      compileAssembly(doc, {
        root: project,
        outDir: resolve('out/domain-hud-invalid'),
        packagedComponentRoot: engineComponentRoot,
        toolchainRoot: root,
        theme: fixtureTheme(doc.theme.base),
        themeId: doc.theme.base
      }),
      pattern
    )
  await rejectAtCompile(typo, /E_DOMAIN_MISSING.*hud.*pool.*unknown-diver.*screen/)
  const unpublished = structuredClone(docs[0])
  unpublished.components[0].resultRefs.anchor.resultName = 'internal'
  await rejectAtCompile(unpublished, /E_DOMAIN_MISSING.*hud.*pool.*diver.*internal/)
  const incompatible = structuredClone(docs[0])
  incompatible.components[1].component.id = 'shot.skeleton-valid'
  incompatible.components[1].path = 'skeleton'
  incompatible.components[0].resultRefs.anchor = {
    instancePath: 'skeleton',
    objectId: 'character',
    resultName: 'anchor'
  }
  await rejectAtCompile(incompatible, /E_DOMAIN_KIND.*hud.*skeleton.*anchor/)
  const uncovered = structuredClone(docs[0])
  uncovered.components[0].component.id = 'effect.required-hud'
  await rejectAtCompile(uncovered, /E_DOMAIN_TIME.*hud.*pool.*screen/)
  delete uncovered.components[0].resultRefs
  await rejectAtCompile(uncovered, /E_DOMAIN_MISSING.*hud.*anchor/)
  const absentDoc = structuredClone(input)
  absentDoc.components = [{ path: 'hud', stage: 'dom', component: { id: 'effect.hud', version: '1.0.0' } }]
  const absent = await compileAssembly(absentDoc, {
    root: project,
    outDir: resolve('out/domain-hud-absent'),
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(absentDoc.theme.base),
    themeId: absentDoc.theme.base
  })
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--allow-file-access-from-files'
    ]
  })
  try {
    const page = await browser.newPage()
    await page.evaluateOnNewDocument(() => {
      let api
      Object.defineProperty(window, '__renderSdkDomainMount', {
        get: () => api,
        set(module) {
          api = {
            ...module,
            createDomainMount(...args) {
              const mount = module.createDomainMount(...args)
              const forInstance = mount.forInstance
              mount.forInstance = (path) => {
                const port = forInstance(path)
                return {
                  ...port,
                  publish: (source) =>
                    port.publish({
                      ...source,
                      sample(seconds) {
                        if (window.publicFault === 'throw') throw new Error('projection sample failed')
                        const result = source.sample(seconds)
                        if (window.publicFault === 'schema') return { ...result, seconds: 'invalid' }
                        if (window.publicFault === 'identity') return { ...result, objectId: 'another-diver' }
                        return result
                      }
                    })
                }
              }
              return mount
            }
          }
        }
      })
    })
    await page.setViewport({ width: 480, height: 270 })
    const states = []
    for (const artifact of compiled) {
      await page.goto(pathToFileURL(artifact.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
      await page.evaluate(() => window.__ready)
      const at = async (seconds) =>
        page.evaluate((seconds) => {
          window.__timelines.pool.time(seconds)
          const marker = document.querySelector('[data-instance="hud"] > div')
          return [marker.style.left, marker.style.top, marker.style.display, marker.textContent]
        }, seconds)
      assert.equal((await at(0))[2], 'none')
      const earlier = await at(0.5)
      const later = await at(1.5)
      assert.deepEqual(await at(0.5), earlier)
      assert.equal((await at(0))[2], 'none', '缺席不沿用上一帧标注')
      states.push([earlier, later])
    }
    assert.deepEqual(states[0], states[1])
    assert.notDeepEqual(states[0][0].slice(0, 2), states[0][1].slice(0, 2))
    assert.deepEqual(
      states[0].map((state) => state[3]),
      ['0', '1']
    )
    assert.equal(states[0][0][2], '')
    for (const [fault, code, causeType] of [
      ['throw', 'E_DOMAIN_SAMPLE', 'Error'],
      ['schema', 'E_DOMAIN_SAMPLE', 'ZodError'],
      ['identity', 'E_DOMAIN_IDENTITY', undefined]
    ]) {
      const rejection = await page.evaluate((mode) => {
        window.__timelines.pool.time(1.5)
        window.publicFault = mode
        const marker = document.querySelector('[data-instance="hud"] > div')
        const before = marker.textContent
        try {
          window.__timelines.pool.time(1.25)
        } catch (error) {
          return {
            name: error.name,
            code: error.code,
            detail: error.detail,
            causeName: error.cause?.name,
            before,
            after: marker.textContent
          }
        } finally {
          window.publicFault = undefined
        }
      }, fault)
      assert.ok(rejection, 'invalid public result must abort the seek')
      assert.equal(rejection.name, 'RefuseError')
      assert.equal(rejection.code, code)
      assert.match(rejection.detail.what, /hud.*anchor.*pool.*diver.*screen.*1\.25/)
      assert.ok(rejection.detail.why)
      assert.ok(rejection.detail.alternatives.length)
      assert.equal(rejection.causeName, causeType)
      assert.equal(rejection.after, rejection.before)
      // A new read at the same time must not reuse a failed result.
      await page.evaluate(() => {
        window.__timelines.pool.time(1)
        window.__timelines.pool.time(1.25)
      })
    }

    const lockedLabels = []
    for (const artifact of locked) {
      await page.goto(pathToFileURL(artifact.artifact.entry).href)
      const observe = (seconds) =>
        page.evaluate(async (s) => {
          await window.__ready
          window.__timelines.pool.time(s)
          const marker = document.querySelector('[data-instance="hud"] > div')
          return [marker.style.left, marker.style.top, marker.style.display, marker.textContent]
        }, seconds)
      const chosen = await observe(0.5)
      assert.equal(chosen[2], '')
      assert.equal(chosen[3], '0')
      await observe(1.5)
      assert.deepEqual(await observe(0.5), chosen)
      lockedLabels.push(chosen)
    }
    assert.notDeepEqual(lockedLabels[0], states[0][0], 'explicit camera must not read the quite different candidate')
    assert.notDeepEqual(lockedLabels[0], lockedLabels[1], 'same pose and time, only final camera changes')
    await page.goto(pathToFileURL(absent.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    await page.evaluate(() => window.__ready)
    assert.equal(await page.$eval('[data-instance="hud"] > div', (marker) => marker.style.display), 'none')
  } finally {
    await browser.close()
  }
})

test('实际模型缺声明骨骼时首帧前拒绝并释放模型几何', { timeout: 45000 }, async () => {
  const doc = structuredClone(input)
  doc.components = [
    {
      path: 'hud',
      stage: 'dom',
      component: { id: 'effect.hud', version: '1.0.0' },
      resultRefs: { anchor: { instancePath: 'skeleton', objectId: 'character', resultName: 'handAnchor' } }
    },
    { path: 'skeleton', stage: 'three', component: { id: 'shot.skeleton', version: '1.0.0' } }
  ]
  const compiled = await compileAssembly(doc, {
    root: project,
    outDir: resolve('out/domain-missing-bone'),
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(doc.theme.base),
    themeId: doc.theme.base
  })
  const validDoc = structuredClone(doc)
  validDoc.components = [validDoc.components[1]]
  validDoc.components[0].component.id = 'shot.skeleton-valid'
  const valid = await compileAssembly(validDoc, {
    root: project,
    outDir: resolve('out/domain-valid-bone'),
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(validDoc.theme.base),
    themeId: validDoc.theme.base
  })
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--allow-file-access-from-files'
    ]
  })
  try {
    const page = await browser.newPage()
    await page.goto(pathToFileURL(valid.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    assert.equal(await page.evaluate(() => window.__ready), true)
    assert.ok(await page.evaluate(() => window.__renderSdk.drawCounts.skeleton > 0))
    const logs = []
    page.on('console', (message) => logs.push(message.text()))
    await page.goto(pathToFileURL(compiled.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    const failure = await page.evaluate(async () => {
      try {
        await window.__ready
        return ''
      } catch (e) {
        return String(e)
      }
    })
    assert.match(failure, /E_SCENE_BONE_MISSING.*skeleton.*handAnchor.*missing-hand.*assets\/actor.gltf/)
    assert.match(failure, /hud\/anchor/)
    assert.equal(await page.evaluate(() => window.__renderSdk.drawCounts.skeleton ?? 0), 0)
    assert.ok(logs.some((line) => line.includes('fixture:geometry-disposed')))
  } finally {
    await browser.close()
  }
})

test('真实资产加载次序互换时跨实例标注保持同一结果', { timeout: 45000 }, async () => {
  const asset = '{"ready":true}'
  const digest = createHash('sha256').update(asset).digest('hex')
  function variant(kind, delay) {
    const source = kind === 'pool' ? component : hud
    const group = kind === 'pool' ? 'shots' : 'effects'
    const id = (kind === 'pool' ? 'shot.' : 'effect.') + kind + '-delay-' + delay
    const dest = join(project, 'components', group, kind + '-delay-' + delay)
    mkdirSync(join(dest, 'src'), { recursive: true })
    mkdirSync(join(dest, 'assets'), { recursive: true })
    const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'))
    manifest.id = id
    manifest.assets = [
      { path: 'assets/ready.json', sha256: digest, bytes: Buffer.byteLength(asset), kind: 'scene', required: true }
    ]
    writeFileSync(join(dest, 'assets/ready.json'), asset)
    writeFileSync(join(dest, 'manifest.json'), JSON.stringify(manifest))
    writeFileSync(join(dest, 'src/domain-results.json'), readFileSync(join(source, 'src/domain-results.json')))
    const original = readFileSync(join(source, 'src/index.ts'), 'utf8')
    const header = kind === 'pool' ? 'mount(el, o) {' : 'mount(_, o) {'
    const replacement =
      'async ' +
      header +
      " await fetch(o.asset('assets/ready.json')); await new Promise((resolve)=>setTimeout(resolve," +
      delay +
      ")); console.info('fixture:loaded:" +
      kind +
      "');"
    assert.ok(original.includes(header))
    writeFileSync(join(dest, 'src/index.ts'), original.replace(header, replacement))
    return id
  }
  const poolFast = variant('pool', 0),
    poolSlow = variant('pool', 500),
    hudFast = variant('hud', 0),
    hudSlow = variant('hud', 500)
  const artifacts = []
  for (const [index, poolId, hudId] of [
    [0, poolFast, hudSlow],
    [1, poolSlow, hudFast]
  ]) {
    const doc = structuredClone(input)
    doc.components = [
      {
        path: 'hud',
        stage: 'dom',
        component: { id: hudId, version: '1.0.0' },
        resultRefs: { anchor: { instancePath: 'pool', objectId: 'diver', resultName: 'screen' } }
      },
      { ...doc.components[0], component: { id: poolId, version: '1.0.0' }, solve: { level: 'L0' } }
    ]
    artifacts.push(
      await compileAssembly(doc, {
        root: project,
        outDir: resolve('out/domain-hud-load-' + index),
        packagedComponentRoot: engineComponentRoot,
        toolchainRoot: root,
        theme: fixtureTheme(doc.theme.base),
        themeId: doc.theme.base
      })
    )
  }
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--allow-file-access-from-files'
    ]
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 480, height: 270 })
    const states = []
    for (const artifact of artifacts) {
      const order = []
      const listener = (message) => {
        if (message.text().startsWith('fixture:loaded:')) order.push(message.text())
      }
      page.on('console', listener)
      await page.goto(pathToFileURL(artifact.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
      await page.evaluate(() => window.__ready)
      const point = await page.$eval('[data-instance="hud"] > div', (marker) => [
        marker.style.left,
        marker.style.top,
        marker.style.display
      ])
      states.push({ point, order })
      page.off('console', listener)
    }
    assert.deepEqual(states[0].point, states[1].point)
    assert.deepEqual(states[0].order, ['fixture:loaded:pool', 'fixture:loaded:hud'])
    assert.deepEqual(states[1].order, ['fixture:loaded:hud', 'fixture:loaded:pool'])
  } finally {
    await browser.close()
  }
})

test('真实水面与喷溅在 24/60 fps 的顺播、反序和冷跳转中响应入水事件', { timeout: 45000 }, async () => {
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--allow-file-access-from-files'
    ]
  })
  try {
    const read = async (artifact, orders, freeze = false) => {
      const page = await browser.newPage()
      try {
        await page.setViewport({ width: 480, height: 270 })
        await page.evaluateOnNewDocument((freeze) => {
          window.contactProbe = { freeze }
          let api
          Object.defineProperty(window, '__renderSdkDomainMount', {
            set(module) {
              api = {
                ...module,
                createDomainMount(...args) {
                  const host = module.createDomainMount(...args)
                  const forInstance = host.forInstance
                  host.forInstance = (path) => {
                    const port = forInstance(path)
                    return {
                      ...port,
                      add(node, consume) {
                        return port.add(node, (value) => {
                          if (node.identity.resultName === 'contacts') window.witnessContacts = structuredClone(value)
                          return consume(value)
                        })
                      }
                    }
                  }
                  return host
                }
              }
            },
            get: () => api
          })
        }, freeze)
        await page.goto(pathToFileURL(artifact.entry).href)
        return await page.evaluate(async (seeks) => {
          await window.__ready
          return {
            events: structuredClone(window.witnessContacts),
            states: seeks.map((seconds) => {
              window.__timelines.pool.time(seconds)
              return window.contactProbe.read()
            })
          }
        }, orders)
      } finally {
        await page.close()
      }
    }
    const cues = [0.75, 1, 1.25]
    function assertWater(states, event) {
      const [before, exact, after] = states
      assert.equal(before.wave[2], -1)
      assert.equal(exact.wave[2], 0, 'water must activate at the contact boundary')
      assert.ok(Math.abs(after.wave[2] - 0.0625) < 1e-12)
      for (const sample of [exact, after]) {
        assert.deepEqual(sample.wave.slice(0, 2), [event.worldPoint[0], event.worldPoint[2]])
        assert.ok(sample.wave[3] > 0)
      }
    }
    function assertSpray(states, event) {
      const [before, exact, after] = states
      assert.deepEqual(before.drops, [])
      assert.equal(exact.drops.length, 8, 'spray must submit live instances')
      assert.equal(after.drops.length, 8)
      assert.deepEqual(exact.drops, Array(8).fill(event.worldPoint.map(Math.fround)))
      assert.ok(
        after.drops.every((drop) => drop[1] > event.worldPoint[1]),
        'spray must rise above the impact'
      )
    }
    const events = []
    for (const fps of [24, 60]) {
      const doc = structuredClone(input)
      const scaled = fps / doc.composition.fps
      doc.composition.fps = fps
      doc.composition.durationFrames *= scaled
      doc.components[0].durationFrames *= scaled
      doc.components[0].solve = { level: 'L0' }
      const result = await compileAssembly(doc, {
        root: project,
        outDir: resolve('out', 'domain-contact-clock-' + fps),
        packagedComponentRoot: engineComponentRoot,
        toolchainRoot: root,
        theme: fixtureTheme(doc.theme.base),
        themeId: doc.theme.base
      })
      const forward = await read(result.artifact, cues)
      const reverse = await read(result.artifact, cues.slice().reverse())
      assert.equal(forward.events.length, 1)
      const event = forward.events[0]
      assertWater(forward.states, event)
      assertSpray(forward.states, event)
      assert.deepEqual(reverse.events, forward.events)
      assert.deepEqual(reverse.states, forward.states.slice().reverse())
      for (const [index, cue] of cues.entries()) {
        const cold = await read(result.artifact, [cue])
        assert.deepEqual(cold.states[0], forward.states[index])
      }
      if (fps === 24) {
        const frozen = await read(result.artifact, cues, true)
        assert.deepEqual(frozen.events, forward.events)
        assert.throws(() => assertWater(frozen.states, event), /water must activate/)
        assert.throws(() => assertSpray(frozen.states, event), /spray must submit live instances/)
      }
      events.push(event)
    }
    assert.deepEqual(
      events.map(({ subjectId, partId, surfaceId, kind, crossingIndex }) => [
        subjectId,
        partId,
        surfaceId,
        kind,
        crossingIndex
      ]),
      Array(2).fill(['diver', 'hands', events[0].surfaceId, 'enter', 0])
    )
    assert.ok(Math.abs(events[0].seconds - events[1].seconds) < 1e-12)
  } finally {
    await browser.close()
  }
})

test('完整不透明 Three 场景提供可见性，实际标注与遮挡像素一致', { timeout: 45000 }, async () => {
  const fixtures = join(root, 'tests/fixtures/opaque-anchor')
  for (const [folder, id, source, manifest, declaration] of [
    [
      'shots/opaque-anchor',
      'shot.opaque-anchor',
      'shot.ts',
      JSON.parse(readFileSync(join(component, 'manifest.json'), 'utf8')),
      { outputs: { screen: { kind: 'screenProjection', objectIds: ['marker'] } } }
    ],
    [
      'effects/opaque-label',
      'effect.opaque-label',
      'label.ts',
      hudManifest,
      { inputs: { anchor: { kind: 'screenProjection', required: true } } }
    ]
  ]) {
    const dir = join(project, 'components', folder)
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, id }))
    writeFileSync(join(dir, 'src/index.ts'), readFileSync(join(fixtures, source)))
    declareResults(dir, declaration)
  }
  const doc = structuredClone(input)
  doc.theme.overrides = { ...doc.theme.overrides, 'color.surface': '#16f135' }
  doc.components[0].component.id = 'shot.opaque-anchor'
  doc.components.unshift({
    path: 'label',
    stage: 'dom',
    component: { id: 'effect.opaque-label', version: '1.0.0' },
    resultRefs: { anchor: { instancePath: 'pool', objectId: 'marker', resultName: 'screen' } }
  })
  const { artifact } = await compileAssembly(doc, {
    root: project,
    outDir: resolve('out/domain-opaque-anchor'),
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(doc.theme.base),
    themeId: doc.theme.base
  })
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--allow-file-access-from-files'
    ]
  })
  try {
    const page = await browser.newPage()
    const diagnostics = []
    page.on('pageerror', (error) => diagnostics.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error') diagnostics.push(message.text())
    })
    await page.setViewport({ width: 480, height: 270 })
    await page.goto(pathToFileURL(artifact.entry).href)
    const ready = await page.evaluate(() =>
      Promise.race([
        window.__ready.catch(() => false),
        new Promise((resolve) => setTimeout(() => resolve(false), 8000))
      ])
    )
    assert.equal(ready, true, diagnostics.join('\n'))
    const capture = await page.createCDPSession()
    const sample = async (seconds) => {
      const label = await page.evaluate((t) => {
        window.__timelines.pool.time(t)
        const el = document.querySelector('[data-instance="label"] > div')
        return { text: el.textContent, shown: el.style.display !== 'none', box: el.getBoundingClientRect().toJSON() }
      }, seconds)
      const screenshot = await capture.send('Page.captureScreenshot', { format: 'png', fromSurface: false })
      const png = PNG.sync.read(Buffer.from(screenshot.data, 'base64'))
      const pixel = (x, y) => Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3))
      const marker = label.shown && pixel(Math.floor(label.box.left + 2), Math.floor(label.box.top + 2))
      return { label, pixel: pixel(240, 135), marker }
    }
    const hidden = await sample(0.5)
    const visible = await sample(1.5)
    const unknown = await sample(2.5)
    const unmarked = await sample(64 / 24)
    assert.equal(hidden.label.text, 'occluded')
    assert.equal(hidden.label.shown, false)
    assert.ok(hidden.pixel[0] > hidden.pixel[1] + 30, 'red opaque panel must cover the anchor pixel')
    assert.equal(visible.label.text, 'visible')
    assert.equal(visible.label.shown, true)
    assert.ok(visible.marker[1] > visible.marker[0] + 100, 'label must actually paint')
    assert.notDeepEqual(visible.pixel, hidden.pixel)
    assert.equal(unknown.label.text, 'unknown')
    assert.equal(unknown.label.shown, false)
    assert.deepEqual(unknown.pixel, visible.pixel, 'off-ray unsupported material must not change the anchor pixel')
    assert.equal(unmarked.label.text, 'unknown', 'CPU-only editing invalidates the enrolled index')
    assert.equal(unmarked.label.shown, false)
    assert.ok(unmarked.pixel[1] > unmarked.pixel[0] + 100, 'the unsubmitted CPU change does not move the red GPU panel')
    await sample(65 / 24)
    const partial = await sample(66 / 24)
    assert.equal(partial.label.text, 'unknown', 'the callback cannot authorize data omitted from the upload')
    assert.equal(partial.label.shown, false)
    assert.ok(partial.pixel[0] > partial.pixel[1] + 30, 'the actual GPU panel still blocks the anchor')
    const updating = await sample(67 / 24)
    assert.equal(updating.label.text, 'unknown', 'a draw that has not yet uploaded cannot authorize the sample')
    assert.equal(updating.label.shown, false)
    assert.ok(updating.pixel[0] > updating.pixel[1] + 30, 'restored GPU vertex data paints the red occluder')
    const repaired = await sample(68 / 24)
    assert.equal(repaired.label.text, 'occluded', 'the next frame can use the acknowledged full upload')
    assert.equal(repaired.label.shown, false)
    assert.ok(repaired.pixel[0] > repaired.pixel[1] + 30)
    assert.equal((await sample(69 / 24)).label.text, 'unknown', 'a new index version needs its own upload')
    const reindexed = await sample(70 / 24)
    assert.equal(reindexed.label.text, 'visible', 'uploaded index revision removes the occluding face')
    assert.ok(reindexed.marker[1] > reindexed.marker[0] + 100, 'the restored label actually paints')
    assert.equal((await sample(67 / 24)).label.text, 'unknown')
    assert.deepEqual(await sample(68 / 24), repaired, 'reverse seek uploads and queries the earlier revision again')
  } finally {
    await browser.close()
  }
})
