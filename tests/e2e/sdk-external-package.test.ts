import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { access, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { homedir } from 'node:os'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'
import test, { after, before, describe } from 'node:test'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

describe('Installed package acceptance', () => {
  let tempRoot: string | undefined
  let projectRoot: string

  before(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'framegantry-external-sdk-'))
    const packDir = join(tempRoot, 'pack')
    projectRoot = join(tempRoot, 'project')
    await Promise.all([mkdir(packDir), mkdir(projectRoot)])
    const packed = spawnSync(process.execPath, ['src/tooling/scripts/package-sdk.mjs', packDir, '1.0.0-local.dev'], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 180_000
    })
    assert.equal(packed.status, 0, packed.stdout + packed.stderr)
    const tarball = join(packDir, 'framegantry-sdk-1.0.0-local.dev.tgz')

    await writeFile(join(projectRoot, 'package.json'), JSON.stringify({ private: true, type: 'module' }) + '\n')
    const install = spawnSync('npm', ['install', tarball, '--no-audit', '--no-fund'], {
      cwd: projectRoot,
      encoding: 'utf8',
      timeout: 180_000
    })
    assert.equal(install.status, 0, install.stdout + install.stderr)
    assert.equal(
      await exists(join(projectRoot, 'packages/engine')),
      false,
      'consumer project must not contain engine sources'
    )
    assert.equal(await exists(join(projectRoot, 'components')), false, 'built-in components must not need copying')
  })

  after(async () => {
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true })
  })

  test(
    'E2E-SDK-EXTERNAL-01 installs one SDK tarball and renders without project engine sources',
    { timeout: 300_000 },
    async () => {
      const doc = {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'external', fps: 24, width: 320, height: 240, durationFrames: 24, seed: 7 },
        theme: { base: 'dark-grid' },
        components: [
          {
            path: 'main',
            stage: 'dom',
            component: { id: 'layout.title-card', version: '1.0.0' },
            slots: { title: 'FrameGantry', kicker: 'SDK proof' }
          }
        ]
      }
      await writeFile(join(projectRoot, 'assembly.json'), JSON.stringify(doc))
      await verifyInstalledSegmentDelivery(projectRoot)
      await verifyInstalledVehicleRecovery(projectRoot)
      await verifyInstalledVehicleContact(projectRoot)
      await verifyInstalledScene(projectRoot, 'vehicle-live-sdk.mjs')
      await verifyInstalledScene(projectRoot, 'support-motion-sdk.mjs')
      await verifyInstalledScene(projectRoot, 'support-contact-sdk.mjs', 75_000)
      await verifyInstalledScene(projectRoot, 'dive-clearance-sdk.mjs')
      const standalone = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
          import {registerHooks} from 'node:module'
          registerHooks({resolve(specifier, context, nextResolve) {
            if (/(three|compiler|puppeteer|hyperframes)/i.test(specifier))
              throw new Error('rendering dependency loaded: '+specifier)
            return nextResolve(specifier,context)
          }})
          const {illustrate}=await import('@framegantry/sdk/illustrate')
          const image=illustrate({slots:{count:9,finish:'relief'},width:120,height:160})
          if(Buffer.from(image.subarray(0,8)).toString('hex')!=='89504e470d0a1a0a')
            throw new Error('standalone SDK did not produce PNG')
        `
        ],
        { cwd: projectRoot, encoding: 'utf8' }
      )
      assert.equal(standalone.status, 0, standalone.stderr)
      const api = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `import * as sdk from '@framegantry/sdk'
          import {readFileSync,readdirSync} from 'node:fs'
          const input=JSON.parse(readFileSync('assembly.json','utf8'))
          const root=process.cwd()
          const themeId=input.theme.base
          const theme=sdk.loadTheme(root,themeId)
          if(!theme)throw new Error('missing packaged theme')
          const png=sdk.illustrate({slots:{count:4},width:160,height:80})
          if(Buffer.from(png.subarray(0,8)).toString('hex')!=='89504e470d0a1a0a')throw new Error('invalid illustration PNG')
          const description=sdk.describe()
          const shipped=JSON.parse(readFileSync('node_modules/@framegantry/sdk/DESCRIBE.json','utf8'))
          if(JSON.stringify(description)!==JSON.stringify(shipped)) throw new Error('installed describe differs from shipped catalog')
          for(const path of new Set(description.namespaces.flatMap(entry=>entry.examples))){
            const files=readdirSync('node_modules/@framegantry/sdk/'+path)
            if(!files.includes('doc.json')&&!files.includes('call.json'))throw new Error('missing example: '+path)
          }
          for(const entry of sdk.describe('linkage').namespaces){
            const calls=JSON.parse(readFileSync('node_modules/@framegantry/sdk/'+entry.examples[0]+'/call.json','utf8'))
            if(!calls['linkage.'+entry.member])throw new Error('missing linkage example: '+entry.member)
          }
          const maximum=description.assembly.solve.L2.budgetMs.maximum
          input.components[0].solve={level:'L2',budgetMs:maximum}
          const compiled=await sdk.compileAssembly(input,{root,outDir:root+'/out/library',theme,themeId})
          input.components[0].solve.budgetMs=maximum+1
          try {
            await sdk.compileAssembly(input,{root,outDir:root+'/out/excess',theme,themeId})
            throw new Error('excess solve budget accepted')
          } catch(error) {
            if(!String(error).includes('E_ASM_SOLVE_BUDGET')) throw error
          }
          if(!Object.keys(compiled.bundleInputs).length)throw new Error('missing component input records')
          if(!compiled.credentialDigest)throw new Error('missing capture credential')
          console.log(JSON.stringify(Object.keys(sdk)))`
        ],
        { cwd: projectRoot, encoding: 'utf8' }
      )
      assert.equal(api.status, 0, api.stderr)
      const keys = JSON.parse(api.stdout)
      assert.ok(
        keys.includes('compileAssembly') &&
          keys.includes('illustrate') &&
          keys.includes('renderArtifact') &&
          keys.includes('runAssembly') &&
          keys.includes('auditPublication')
      )
      for (const key of ['run', 'compile', 'defineProject', 'renderFilm']) assert.ok(!keys.includes(key))
      const sdkRoot = join(projectRoot, 'node_modules/@framegantry/sdk')
      const partPatterns = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
          import assert from 'node:assert/strict'
          import {spawnSync} from 'node:child_process'
          import {readFile,writeFile} from 'node:fs/promises'
          import {join} from 'node:path'
          import {compileAssembly,describe,loadTheme,runAssembly} from '@framegantry/sdk'
          const root=process.cwd()
          const [op]=describe('drawing.part-pattern').domains
          assert.equal(op.component.id,'atom.part-pattern')
          assert.equal(op.field,'slots')
          assert.equal(op.level,'mount-only')
          const examples=join('node_modules/@framegantry/sdk/examples/authoring/part-pattern')
          const load=async(name)=>JSON.parse(await readFile(join(examples,name+'.json'),'utf8'))
          const compile=(doc,name)=>{
            const themeId=doc.theme.base
            return compileAssembly(doc,{root,outDir:join(root,'out',name),themeId,theme:loadTheme(root,themeId)})
          }
          const image=async(record)=>{
            assert.equal(record.frames,1)
            return readFile(join(record.framesDir,'frame_000001.png'))
          }
          const samples=[]
          for(const name of ['radial-flower','mechanical-rotor']){
            const doc=await load(name)
            for(const c of doc.components)assert.deepEqual(c.component,op.component)
            const png=await image(await runAssembly(await compile(doc,name)))
            samples.push(png)
            const input=name+'.json'
            await writeFile(input,JSON.stringify(doc))
            const child=spawnSync(join(root,'node_modules/.bin/framegantry'),[
              'render','--assembly',input,'--format','png-sequence','--out',join('out','cli-'+name),'--json'
            ],{cwd:root,encoding:'utf8',timeout:60000})
            assert.ok([0,12].includes(child.status),child.stderr+'\\n'+child.stdout)
            assert.deepEqual(await image(JSON.parse(child.stdout.trim().split('\\n').at(-1))),png)
          }
          assert.notDeepEqual(samples[0],samples[1])
          for(const name of ['sprig','gripper']){
            const doc=await load(name)
            const original=await image(await runAssembly(await compile(doc,name)))
            doc.components[0].slots.linkages[0].segments[0].angle+=12
            assert.notDeepEqual(await image(await runAssembly(await compile(doc,name+'-turned'))),original)
          }
          for(const key of ['sweepAngle','progression','marks','reliefStrength','coats','spine','regions'])
            assert.ok(op.inputs.some(x=>x.name===key),key)
          const fan=await load('turbine')
          const colored=await image(await runAssembly(await compile(fan,'coated')))
          for(const group of fan.components[0].slots.surfaceGroups)delete group.coats
          assert.notDeepEqual(await image(await runAssembly(await compile(fan,'uncoated'))),colored)
          const branched=await load('frond')
          const original=await image(await runAssembly(await compile(branched,'branched')))
          const branches=branched.components[0].slots.surfaceGroups
          branches[0].bend=.22
          assert.notDeepEqual(await image(await runAssembly(await compile(branched,'rebound'))),original)
          branches[1].attach.group=branches[1].id
          const cycle=await compile(branched,'binding-cycle')
          await assert.rejects(runAssembly(cycle),/E_COMPONENT_MOUNT|E_AUTHORING_PART_PATTERN/)
          const shared=await load('surface-rotor')
          assert.ok(op.inputs.some(x=>x.name==='surfaceGroups'&&x.type==='series'))
          assert.ok(op.inputs.some(x=>x.name==='surfaceTilt'))
          const inclined=await image(await runAssembly(await compile(shared,'shared-inclined')))
          shared.components[0].slots.surfaceTilt=0
          assert.notDeepEqual(await image(await runAssembly(await compile(shared,'shared-front'))),inclined)
          shared.components[0].slots.surfaceGroups[0].contour=[[0,0],[10,0],[0,10]]
          const badSurface=await compile(shared,'surface-invalid-field')
          await assert.rejects(runAssembly(badSurface),/E_COMPONENT_MOUNT|E_AUTHORING_PART_PATTERN/)
          const altered=await load('mechanical-rotor')
          altered.components[0].slots.width=0.12
          assert.notDeepEqual(await image(await runAssembly(await compile(altered,'changed-width'))),samples[1])
          altered.components[0].slots.profile=[.2,null,.1]
          const bad=await compile(altered,'invalid-profile')
          await assert.rejects(runAssembly(bad),/E_COMPONENT_MOUNT|E_AUTHORING_PART_PATTERN/)
          const extra=await load('mechanical-rotor')
          extra.components[0].slots.contour=[[0,0],[10,0],[0,10]]
          await assert.rejects(compile(extra,'undeclared-contour'),/E_ASM_SLOT_UNKNOWN/)
          `
        ],
        { cwd: projectRoot, encoding: 'utf8', timeout: 120_000 }
      )
      assert.equal(partPatterns.status, 0, partPatterns.stderr + partPatterns.stdout)
      const discovery = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
        import {describe,compileAssembly,loadTheme} from '@framegantry/sdk'
        import {readFileSync,writeFileSync} from 'node:fs'
        import assert from 'node:assert/strict'
        const op=describe('camera.path').domains[0]
        const base='node_modules/@framegantry/sdk/'
        const manifest=JSON.parse(readFileSync(base+op.manifest))
        assert.equal(manifest.id,op.component.id)
        assert.equal(manifest.version,op.component.version)
        assert.deepEqual(manifest.assets,op.assets)
        assert.ok(op.resources.every(key=>manifest.capabilities[key]))
        const scene=op.assets.find(a=>a.kind==='scene')
        const asset=JSON.parse(readFileSync(base+op.manifest.replace('manifest.json',scene.path)))
        assert.equal(asset[op.field].type,'path')
        const input=JSON.parse(readFileSync('assembly.json'))
        input.components=[{...op.example,solve:{level:op.level,errorBound:0.01}}]
        const root=process.cwd(),themeId=input.theme.base
        const result=await compileAssembly(input,{root,outDir:root+'/out/discovered',themeId,theme:loadTheme(root,themeId)})
        const file=base+'components/registry/capabilities.json'
        const original=readFileSync(file)
        const data=JSON.parse(original)
        data.domains=data.domains.filter(d=>d.name!==op.name)
        try{
          writeFileSync(file,JSON.stringify(data))
          assert.deepEqual(describe(op.name).domains,[])
        }finally{writeFileSync(file,original)}
        const binding=base+'packages/engine/scene3d/src/camera/index.ts'
        const bound=readFileSync(binding,'utf8')
        const unbound=bound.replace("resources: ['requiresThree']", 'resources: []')
        assert.notEqual(unbound,bound)
        let missing
        try {
          writeFileSync(binding,unbound)
          missing=await compileAssembly(input,{root,outDir:root+'/out/discovered-without-resource',themeId,theme:loadTheme(root,themeId)})
        } finally { writeFileSync(binding,bound) }
        console.log(JSON.stringify({positive:result.artifact.entry,negative:missing.artifact.entry}))
      `
        ],
        { cwd: projectRoot, encoding: 'utf8' }
      )
      assert.equal(discovery.status, 0, discovery.stderr)
      const entries = JSON.parse(discovery.stdout) as { positive: string; negative: string }
      const executablePath = findCaptureBrowser(process.env, homedir())
      assert.ok(executablePath)
      const browser = await puppeteer.launch({
        executablePath,
        args: [
          '--no-sandbox',
          '--enable-unsafe-swiftshader',
          '--use-angle=swiftshader',
          '--allow-file-access-from-files'
        ]
      })
      try {
        const page = await browser.newPage()
        await page.goto(pathToFileURL(entries.positive).href)
        await page.evaluate('window.__ready')
        const initial = await page.screenshot()
        await page.evaluate('window.__timelines.external.time(0.75);void 0')
        assert.ok(await page.evaluate('window.__renderSdk.drawCounts.subject >= 2'))
        assert.notDeepEqual(await page.screenshot(), initial)
        await page.goto(pathToFileURL(entries.negative).href)
        const rejected = (await page.evaluate(`(async () => {
          try { await window.__ready } catch (error) {
            return { name:error.name, message:error.message, code:error.code, detail:error.detail, draws:window.__renderSdk.drawCounts.subject ?? 0 }
          }
        })()`)) as
          | {
              name: string
              message: string
              code: string
              detail: { what: string; why: string; alternatives: string[] }
              draws: number
            }
          | undefined
        assert.ok(rejected, 'missing resource must reject readiness')
        assert.equal(rejected.name, 'RefuseError', rejected.message)
        assert.equal(rejected.code, 'E_DOMAIN_RESOURCE')
        assert.match(rejected.detail.what, /subject.*path/)
        assert.ok(rejected.detail.why && rejected.detail.alternatives.length > 0)
        assert.equal(rejected.draws, 0)
      } finally {
        await browser.close()
      }
      for (const path of [
        'packages/engine/schema/src/project.ts',
        'packages/engine/gates',
        'components/registry/regression-report.json'
      ]) {
        assert.equal(await exists(join(sdkRoot, path)), false, path)
      }
      for (const id of ['pool', 'gallery']) {
        await access(join(sdkRoot, 'examples/scenery', id + '.json'))
        await access(join(sdkRoot, 'examples/scenery/components/shots', id, 'src/index.ts'))
      }
      const mixed = JSON.parse(await readFile(join(repoRoot, 'tests/fixtures/assemblies/raster-layer.json'), 'utf8'))
      await writeFile(join(projectRoot, 'mixed.json'), JSON.stringify(mixed))
      const compiled = spawnSync(
        join(projectRoot, 'node_modules/.bin/framegantry'),
        ['preflight', '--assembly', 'mixed.json', '--out', 'out/mixed', '--json'],
        { cwd: projectRoot, encoding: 'utf8', timeout: 120000 }
      )
      assert.equal(compiled.status, 12, compiled.stderr)
      const proofDir = join(tempRoot!, 'atoms')
      const atoms = spawnSync(
        process.execPath,
        ['src/tooling/scripts/installed-atoms.mjs', '--project', projectRoot, '--out', proofDir],
        { cwd: repoRoot, encoding: 'utf8', timeout: 120000 }
      )
      assert.equal(atoms.status, 0, atoms.stdout + atoms.stderr)
      const { summary } = JSON.parse(await readFile(join(proofDir, 'atoms.json'), 'utf8'))
      assert.equal(summary.rows, 6)
      assert.equal(summary.verified, 6)
      assert.ok(summary.checks > 0)
      assert.equal(summary.checksOk, summary.checks)
      assert.equal(summary.negativesRejected, 4)
      const rendered = spawnSync(
        join(projectRoot, 'node_modules/.bin/framegantry'),
        ['render', '--check', '--assembly', 'assembly.json', '--format', 'mp4', '--out', 'out/render', '--json'],
        { cwd: projectRoot, encoding: 'utf8', timeout: 180000 }
      )
      assert.equal(rendered.status, 12, rendered.stderr + rendered.stdout.slice(-2400))
      const checks = JSON.parse(rendered.stdout).verdicts
      for (const id of ['G7', 'G11', 'G14', 'G17']) {
        const hits = checks.filter((v: { gateId: string }) => v.gateId === id)
        assert.ok(hits.length && hits.every((v: { status: string }) => v.status === 'pass'), JSON.stringify(hits))
      }
      assert.equal(JSON.parse(rendered.stdout).frames, 24)
      const outputDir = join(projectRoot, 'out/render')
      assert.equal(
        (await readdir(join(outputDir, 'frames'))).filter((name) => /^frame_\d+\.png$/.test(name)).length,
        24
      )
      const fingerprint = JSON.parse(await readFile(join(outputDir, 'fingerprint.json'), 'utf8'))
      assert.match(fingerprint.ffprobeVersion, /^\d+\.\d+/)
      assert.match(fingerprint.ffmpegVersion, /^\d+\.\d+/)
      assert.deepEqual(fingerprint.variantSelections, {})
      assert.equal(fingerprint.status, 'unverified')
      assert.ok((await readFile(join(outputDir, 'out.mp4'))).byteLength > 0)
    }
  )

  test(
    'Installed vehicle: long chase prefix and actual terrain at four delivery rates',
    { timeout: 180_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'vehicle-long-sdk.mjs', 160_000)
    }
  )
  test(
    'Installed vehicle: default boundary input and a real contact survive a long resume',
    { timeout: 90_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'vehicle-world-input-sdk.mjs', 75_000)
    }
  )
  test(
    'Installed preview: share world-space prefix without admitting changed physical or screen input',
    { timeout: 90_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'preview-restart-viewport-sdk.mjs', 75_000)
    }
  )
  test(
    'Installed support: measure actual unequal joints and separate reflection from landing',
    { timeout: 90_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'support-geometry-sdk.mjs', 75_000)
    }
  )

  test(
    'Installed Generic 3D grasp: same target, different joint ratios and mechanical arm',
    { timeout: 90_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'planar-grasp-sdk.mjs', 75_000)
    }
  )

  test('Installed illustration draws scoped non-text samples in SDK and Pixi', { timeout: 120_000 }, async () => {
    await verifyInstalledScene(projectRoot, 'illustration-sampling-sdk.mjs', 100_000)
  })

  test('Installed vector mirror preserves compound fill, stroke and layer order', { timeout: 120_000 }, async () => {
    await verifyInstalledScene(projectRoot, 'vector-mirror-sdk.mjs', 100_000)
  })

  test('Installed domains: geometry and bounded space assembly', { timeout: 120_000 }, async () => {
    const source = 'space-study-source.txt'
    await writeFile(join(projectRoot, source), await readFile(join(repoRoot, 'tests/e2e/fixtures', source)))
    await verifyInstalledScene(projectRoot, 'space-study-sdk.mjs', 105_000)
  })
  test(
    'Installed domains: registered chart fonts report portrait wrap and overflow',
    { timeout: 120_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'font-chart-study-sdk.mjs', 105_000, [
        join(repoRoot, 'components/themes/font-present/assets/inter-present.woff2')
      ])
    }
  )
  for (const [name, fixture] of [
    ['planar figure stance and foreground grip', 'illustration-grip-sdk.mjs'],
    ['finite chart geometry in wide and narrow panels', 'chart-series-sdk.mjs'],
    ['HUD labels follow only the committed visible projection', 'view-label-sdk.mjs'],
    ['standalone and assembled illustration yield identical pixels', 'illustration-static-parity-sdk.mjs'],
    ['brush coverage and tip share source seconds in a narrow panel', 'brush-seconds-sdk.mjs'],
    ['collective formation and finite-life particles', 'collective-formation-sdk.mjs'],
    ['environment at the same source second', 'environment-clock-sdk.mjs'],
    ['water adopts atmosphere without fogging the reflection twice', 'water-atmosphere-sdk.mjs'],
    ['terrain rail clears committed geometry and adopts roll under seek', 'terrain-camera-rail-sdk.mjs'],
    ['wet surface ownership survives cuts without cross-scene leakage', 'rain-ownership-sdk.mjs'],
    ['bounded rotating footprint and a stationary subject', 'rotating-footprint-sdk.mjs'],
    ['studio lighting tracks the adopted subject and separates fill and rim', 'studio-lighting-sdk.mjs'],
    ['rotating water couples real crossings to source-time waves', 'rotating-water-sdk.mjs'],
    ['ordered native layer effects in the shipped four-backend study', 'ordered-layer-effects-sdk.mjs'],
    ['terrain material binds and checks independently authored edges', 'terrain-material-sdk.mjs'],
    ['a finite floor adopts one authored restitution independently of view and seeking', 'floor-rebound-sdk.mjs'],
    ['character clips are independent of seek order', 'character-clips-sdk.mjs'],
    ['a single terrain gait locks feet across seeks', 'terrain-gait-sdk.mjs'],
    [
      'layered moving support keeps one local contact across independently mounted capture segments',
      'layered-landing-sdk.mjs'
    ],
    ['animated children use prepared surfaces across frame rates', 'animated-parts-sdk.mjs']
  ]) {
    test('Installed domains: ' + name, { timeout: 120_000 }, async () => {
      await verifyInstalledScene(projectRoot, fixture!, 105_000)
    })
  }

  test(
    'Installed domains: registered glyph contours become visible formation targets',
    { timeout: 120_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'typography-formation-sdk.mjs', 105_000, [
        join(repoRoot, 'tests/fixtures/fonts')
      ])
    }
  )

  test(
    'Installed domains: shot exposure changes linear Three colour once and leaves the HUD unchanged',
    { timeout: 120_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'shot-exposure-sdk.mjs', 105_000)
    }
  )

  test(
    'Installed domains: named Three layer and region exposure preserve their neighbors',
    { timeout: 120_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'layer-exposure-sdk.mjs', 105_000)
    }
  )

  test(
    'Installed domains: seated-to-standing-to-walking clips keep separate root motion',
    { timeout: 120_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'character-transition-sdk.mjs', 105_000)
    }
  )

  test(
    'Installed daylight: the real receiving plane is lit only through its authored opening',
    { timeout: 120_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'daylight-aperture-sdk.mjs', 105_000)
    }
  )

  test('Installed domains: declared shot focus changes actual near and far pixels', { timeout: 120_000 }, async () => {
    await verifyInstalledScene(projectRoot, 'camera-focus-sdk.mjs', 105_000)
  })
  test(
    'Installed domains: adopted scene subjects select actual depth and reset across cuts',
    { timeout: 120_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'subject-focus-sdk.mjs', 105_000)
    }
  )

  test(
    'Installed domains: fractional shot response reaches the actual trail and material',
    { timeout: 120_000 },
    async () => {
      await verifyInstalledScene(projectRoot, 'camera-response-sdk.mjs', 105_000)
    }
  )

  // Each case keeps its existing child-process watchdog. A group of
  // unrelated browser sessions no longer shares a single startup/decode timer.
  for (const mode of ['clock', 'reopen']) {
    test('Installed vehicle: ' + mode, { timeout: 90_000 }, async () => {
      await verifyInstalledScene(projectRoot, 'vehicle-clock-sdk.mjs', 75_000, [mode])
    })
  }
  for (const mode of ['preview', 'director', 'depth-witness', 'exposure', 'narration', 'scene']) {
    test('Installed interaction and imaging: ' + mode, { timeout: 120_000 }, async () => {
      await verifyInstalledScene(projectRoot, 'interaction-imaging-sdk.mjs', 100_000, [mode])
    })
  }
})

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

function mediaCapture(command: string, args: string[], cwd: string) {
  const child = spawnSync(command, args, { cwd, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })
  assert.equal(child.status, 0, child.stderr?.toString() || String(child.error))
  return child.stdout
}

async function verifyInstalledSegmentDelivery(projectRoot: string) {
  // A tapered tone centered on the segment seam; non-silent audio makes a
  // missing, shifted or duplicated track observable after AAC decode.
  mediaCapture(
    'ffmpeg',
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=997:sample_rate=48000:duration=0.08',
      '-af',
      'afade=t=in:d=0.01,afade=t=out:st=0.07:d=0.01,adelay=460:all=1,apad=whole_dur=1',
      'seam.wav'
    ],
    projectRoot
  )
  const script = `
    import assert from 'node:assert/strict'
    import {existsSync,readFileSync,rmSync,statSync} from 'node:fs'
    import {createHash} from 'node:crypto'
    import {join} from 'node:path'
    import {compileAssembly,loadTheme,runAssembly} from '@framegantry/sdk'
    const root=process.cwd()
    const doc=JSON.parse(readFileSync('assembly.json','utf8'))
    const themeId=doc.theme.base
    const theme=loadTheme(root,themeId)
    const quality={audio:{src:join(root,'seam.wav'),lufs:-24,truePeakDbtp:-1,toleranceLu:6}}
    const options={format:'mp4',check:true,workers:1,segmentFrames:12,resume:true,totalTimeoutMs:120000}
    const compile=async (name)=>compileAssembly(doc,{root,outDir:join(root,'out',name),themeId,theme,quality})
    const firstMeta='frames/seg-0000/segment.meta.json'
    const secondMeta='frames/seg-0001/segment.meta.json'
    const fileMissing='frames/seg-0001/frame_000012.png'
    const sha=(file)=>createHash('sha256').update(readFileSync(file)).digest('hex')
    const verify=(result,reused)=>{
      assert.equal(result.capture?.exitCode,0)
      assert.equal(result.frames,24)
      assert.ok(result.outFile && existsSync(result.outFile))
      assert.ok(result.audio)
      assert.deepEqual(result.reusedSegments,reused)
    }
    const baseline=await compile('delivery-baseline')
    verify(await runAssembly(baseline,options),[])
    const recovery=await compile('delivery-recovery')
    verify(await runAssembly(recovery,options),[])
    const first=join(recovery.outDir,firstMeta)
    const second=join(recovery.outDir,secondMeta)
    const stamp=statSync(first).mtimeMs
    const originalReceipt=sha(first)
    const originalFrames=Array.from({length:12},(_,i)=>sha(join(recovery.outDir,'frames/seg-0000/frame_'+String(i+1).padStart(6,'0')+'.png')))
    rmSync(join(recovery.outDir,fileMissing))
    const movie=join(recovery.outDir,'out.mp4')
    rmSync(movie)
    await assert.rejects(runAssembly(recovery,{...options,totalTimeoutMs:1}),{code:'E_ASSEMBLY_CAPTURE',killed:'total-timeout'})
    assert.ok(!existsSync(second))
    assert.ok(!existsSync(movie),'interrupted capture did not produce an MP4')
    assert.equal(statSync(first).mtimeMs,stamp)
    // Recompile before resuming rather than reusing the original in-memory artifact.
    const restarted=await compile('delivery-recovery')
    verify(await runAssembly(restarted,options),[0])
    assert.ok(existsSync(second))
    assert.equal(statSync(first).mtimeMs,stamp)
    assert.equal(sha(first),originalReceipt)
    assert.deepEqual(originalFrames,Array.from({length:12},(_,i)=>sha(join(recovery.outDir,'frames/seg-0000/frame_'+String(i+1).padStart(6,'0')+'.png'))))
  `
  mediaCapture(process.execPath, ['--input-type=module', '-e', script], projectRoot)
  const evidence = (directory: string) => {
    const file = join(directory, 'out.mp4')
    const timestamps = JSON.parse(
      mediaCapture(
        'ffprobe',
        [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_streams',
          '-show_frames',
          '-show_entries',
          'stream=time_base:frame=best_effort_timestamp',
          '-of',
          'json',
          file
        ],
        projectRoot
      ).toString()
    )
    const pts = timestamps.frames.map((frame: { best_effort_timestamp: number }) => frame.best_effort_timestamp)
    const [numerator, denominator] = timestamps.streams[0].time_base.split('/').map(Number)
    assert.equal(pts.length, 24)
    for (let frame = 0; frame < pts.length; frame++) assert.equal(pts[frame] * numerator * 24, frame * denominator)
    const decodedFrames = mediaCapture(
      'ffmpeg',
      ['-v', 'error', '-i', file, '-map', '0:v:0', '-f', 'framemd5', '-'],
      projectRoot
    )
      .toString()
      .split('\n')
      .filter((line) => !line.startsWith('#') && line.trim())
    assert.equal(decodedFrames.length, 24)
    const frameHash = (line: string) => line.split(',').at(-1)?.trim()
    assert.notEqual(frameHash(decodedFrames[11]!), frameHash(decodedFrames[12]!), 'motion changes across the seam')
    const audioClock = JSON.parse(
      mediaCapture(
        'ffprobe',
        [
          '-v',
          'error',
          '-select_streams',
          'a:0',
          '-show_entries',
          'stream=start_pts,time_base,duration_ts',
          '-of',
          'json',
          file
        ],
        projectRoot
      ).toString()
    ).streams
    assert.deepEqual(audioClock, [{ time_base: '1/48000', start_pts: 0, duration_ts: 48_000 }])
    const audio = mediaCapture(
      'ffmpeg',
      ['-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'],
      projectRoot
    )
    const rms = (from: number, to: number) => {
      let sum = 0
      for (let i = from; i < to; i++) sum += audio.readInt16LE(i * 2) ** 2
      return Math.sqrt(sum / (to - from))
    }
    assert.ok(audio.length >= 48_000 * 2)
    const cue = rms(23_040, 24_960)
    assert.ok(cue > 500, 'audible cue spans the 24,000th sample at the seam')
    assert.ok(rms(2_400, 16_800) < cue / 100 && rms(31_200, 45_600) < cue / 100)
    return { pts, decodedFrames, audio }
  }
  assert.deepEqual(evidence('out/delivery-recovery'), evidence('out/delivery-baseline'))
}

async function verifyInstalledVehicleRecovery(projectRoot: string): Promise<void> {
  const fixture = 'vehicle-resume-sdk.mjs'
  await writeFile(join(projectRoot, fixture), await readFile(join(repoRoot, 'tests/e2e/fixtures', fixture)))
  for (const mode of ['baseline', 'seed', 'resume']) {
    // Each render owns a new Node process and each technical segment a real browser.
    const result = spawnSync(process.execPath, [fixture, mode], {
      cwd: projectRoot,
      encoding: 'utf8',
      timeout: 70_000
    })
    assert.equal(result.status, 0, mode + ': ' + result.stdout + result.stderr)
    await writeFile(join(projectRoot, mode + '.json'), result.stdout)
  }
}

async function verifyInstalledVehicleContact(projectRoot: string): Promise<void> {
  await verifyInstalledScene(projectRoot, 'vehicle-contact-sdk.mjs')
}

async function verifyInstalledScene(
  projectRoot: string,
  fixture: string,
  timeout = 45_000,
  args: readonly string[] = []
): Promise<void> {
  const chrome = findCaptureBrowser(process.env, homedir())
  assert.ok(chrome)
  await writeFile(join(projectRoot, fixture), await readFile(join(repoRoot, 'tests/e2e/fixtures', fixture)))
  const result = spawnSync(process.execPath, [fixture, ...args], {
    cwd: projectRoot,
    env: { ...process.env, FRAMEGANTRY_CONTACT_CHROME: chrome },
    encoding: 'utf8',
    timeout
  })
  if (
    fixture === 'daylight-aperture-sdk.mjs' ||
    (fixture === 'shot-exposure-sdk.mjs' && process.env.FRAMEGANTRY_REQUIRE_HARDWARE_GPU === '1')
  )
    console.log(result.stdout.trim())
  assert.equal(
    result.status,
    0,
    [fixture, ...args].join(' ') + ': ' + result.stdout + result.stderr + (result.error?.message ?? '')
  )
}

test('仓外 SDK 真实素材取样及独立媒体阶段恢复（不借引擎源码）', { timeout: 300_000 }, async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'framegantry-installed-media-'))
  try {
    const pack = join(tempRoot, 'pack')
    const project = join(tempRoot, 'project')
    await Promise.all([mkdir(pack), mkdir(project)])
    const packageBuild = spawnSync(process.execPath, ['src/tooling/scripts/package-sdk.mjs', pack, '1.0.0-local.dev'], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 180_000
    })
    assert.equal(packageBuild.status, 0, packageBuild.stdout + packageBuild.stderr)
    await writeFile(join(project, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
    const installed = spawnSync(
      'npm',
      ['install', join(pack, 'framegantry-sdk-1.0.0-local.dev.tgz'), '--no-audit', '--no-fund'],
      { cwd: project, encoding: 'utf8', timeout: 180_000 }
    )
    assert.equal(installed.status, 0, installed.stdout + installed.stderr)
    assert.equal(await exists(join(project, 'packages/engine')), false)
    await verifyInstalledScene(project, 'local-media-sdk.mjs', 90_000)
    await verifyInstalledScene(project, 'media-delivery-sdk.mjs', 120_000)
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})
