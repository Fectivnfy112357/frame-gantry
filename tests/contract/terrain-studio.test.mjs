import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import test from 'node:test'
import { compileAssembly } from '@framegantry/compiler'
import { findCaptureBrowser } from '@framegantry/runtime'
import { engineComponentRoot, fixtureManifest, fixtureTheme } from '../helpers/engine-fixtures.ts'
import puppeteer from 'puppeteer-core'

test('studio accepts native rigid terrain only with safe shader', { timeout: 20000 }, async () => {
  const root = process.cwd()
  mkdirSync(join(root, 'out'), { recursive: true })
  const temp = mkdtempSync(join(root, 'out/terrain-studio-'))
  const dir = join(temp, 'components/shots/terrain-studio')
  const id = 'shot.terrain-studio'
  mkdirSync(join(dir, 'src'), { recursive: true })
  const manifest = fixtureManifest(id, 'three', [
    'color.accent',
    'color.text',
    'color.muted',
    'material.roughness',
    'material.metalness'
  ])
  manifest.inputs = [
    {
      name: 'mode',
      type: 'enum',
      enum: ['default', 'banded', 'deformed', 'replaced-coordinate', 'replaced-hook'],
      required: true
    }
  ]
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(dir, 'src/index.ts'),
    `export default {
 mount(el,o){
  const mode=o.slots.mode
  const native=o.scene3d.buildScene({
   terrain:{size:[4,4],segments:8,heightScale:1,seed:7,...(['banded','replaced-coordinate','replaced-hook'].includes(mode)?{material:{
      surfaceId:'terrain',frame:{origin:[0,0,0],axis:'y-up',units:'m',transformOwner:'surface'},scale:1,
      bands:[{id:'soil',fromHeight:-10,toHeight:10,color:'color.accent'}]
   }}:{colorBand:{low:'color.accent',mid:'color.text',high:'color.muted'}})},
   sky:{kind:'gradient',zenith:'color.accent',horizon:'color.accent',sun:{elevation:32,azimuth:40}},water:null,lights:[],entities:[],
   camera:{type:'path',points:[[0,4,5],[0,4,5.1]],lookAt:[0,0,0]},timeline:{durationFrames:o.frames}
  },{clock:o.clock})
  o.scene.add(native.root)
  o.camera.position.set(0,4,6)
  o.camera.lookAt(0,0,0)
  if(mode==='deformed')native.terrain.mesh.material.onBeforeCompile=(s)=>s.vertexShader=s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>'+String.fromCharCode(10)+'transformed.y+=1.0;');
  if(mode==='replaced-coordinate'){
    const geometry=native.terrain.mesh.geometry
    geometry.setAttribute('fgTerrainBandCoordinate',geometry.getAttribute('fgTerrainBandCoordinate').clone());
  }
  if(mode==='replaced-hook'){
    const material=native.terrain.mesh.material
    const original=material.onBeforeCompile;
    material.onBeforeCompile=(shader)=>{ original(shader); shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>'+String.fromCharCode(10)+'transformed.y+=1.0;'); };
  }
  o.studioLighting({subject:native.terrain.mesh,keyDirection:[1,2,2],sourceRange:[3,6]});
 },
 drawAt(){}
}`
  )
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--allow-file-access-from-files',
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader'
    ]
  })
  try {
    const results = {}
    for (const mode of ['default', 'banded', 'deformed', 'replaced-coordinate', 'replaced-hook']) {
      const { artifact } = await compileAssembly(
        {
          assemblyVersion: 'qpa/1.1.0',
          composition: { id: 'proof', width: 320, height: 180, fps: 24, durationFrames: 4, seed: 7 },
          theme: { base: 'engine-fixture' },
          components: [{ path: 'terrain', stage: 'three', component: { id, version: '1.0.0' }, slots: { mode } }]
        },
        {
          root: temp,
          outDir: join(temp, mode),
          toolchainRoot: root,
          packagedComponentRoot: engineComponentRoot,
          theme: fixtureTheme(),
          themeId: 'engine-fixture'
        }
      )
      const page = await browser.newPage()
      await page.goto(pathToFileURL(artifact.entry).href)
      results[mode] = await page.evaluate(async () => {
        try {
          await window.__ready
          window.__timelines.proof.time(1 / 24, false)
          return 'accepted'
        } catch (e) {
          return String(e)
        }
      })
      await page.close()
    }

    assert.equal(results.default, 'accepted', JSON.stringify(results))
    assert.match(results.deformed, /E_DOMAIN_STUDIO_SUBJECT/, JSON.stringify(results))
    assert.equal(results.banded, 'accepted', JSON.stringify(results))
    assert.match(results['replaced-coordinate'], /E_DOMAIN_STUDIO_SUBJECT/, JSON.stringify(results))
    assert.match(results['replaced-hook'], /E_DOMAIN_STUDIO_SUBJECT/, JSON.stringify(results))
  } finally {
    await browser.close()
  }
})
