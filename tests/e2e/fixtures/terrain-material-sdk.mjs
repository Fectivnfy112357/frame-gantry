import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
assert.ok(!existsSync(join(root, 'packages/engine')), 'require installed SDK')
const component = join(root, 'components/shots/terrain-material')
cpSync(join(root, 'node_modules/@framegantry/sdk/components/shots/orbit'), component, { recursive: true })
const manifest = JSON.parse(readFileSync(join(component, 'manifest.json'), 'utf8'))
writeFileSync(join(component, 'manifest.json'), JSON.stringify({ ...manifest, id: 'shot.terrain-material' }))
writeFileSync(
  join(component, 'src/index.ts'),
  `
export default {
  mount(el, o) {
    const input = {
      terrain: {size:[10,10],segments:8,heightScale:1,seed:7,colorBand:{
        low:'color.surface', mid:'color.accent', high:'color.text'
      }},
      sky:{kind:'gradient',zenith:'color.surface',horizon:'color.surface',sun:{elevation:45,azimuth:0}},
      lights:[{id:'sun',type:'sun',direction:[0.3,1,0.4]}], entities:[],
      camera:{type:'fixed',position:[0,14,0.1],lookAt:[0,0,0],fov:42}, timeline:{durationFrames:48}
    }
    function build(scale, key, surfaceId='terrain') {
      return o.scene3d.buildScene({...input,terrain:{...input.terrain,material:{
        surfaceId,frame:{origin:[0,-1,0],axis:'y-up',units:'m',transformOwner:'surface'},
        scale,boundaries:{east:key}
      }}}, {clock:o.clock});
    }
    const lower=build(0.5,'join');
    const upper=build(40,'upper');
    const adjacent=build(0.5,'join');
    upper.root.position.y=3;
    adjacent.root.position.x=10;
    adjacent.root.scale.x=-1;
    o.scene.add(lower.root,upper.root,adjacent.root);
    upper.sky.mesh.visible=false;
    adjacent.sky.mesh.visible=false;
    for(const l of [...upper.lights,...adjacent.lights]) l.object.visible=false;
    lower.terrain.verifyMaterialBoundary('east',adjacent.terrain,'east');
    adjacent.root.visible=false;
    let wrongKey, wrongOwner;
    try { lower.terrain.verifyMaterialBoundary('east',upper.terrain,'east'); } catch(err) {wrongKey=String(err);}
    try { build(1,'join','not-terrain'); } catch(err) {wrongOwner=String(err);}
    const [a]=lower.terrain.raySurface([0,10,0],[0,-1,0],20);
    const [b]=upper.terrain.raySurface([0,10,0],[0,-1,0],20);
    const rgb=t=>Array.from(t.mesh.geometry.getAttribute('color').array);
    window.terrainMaterialProof={wrongKey,wrongOwner,lower:a.worldPoint,upper:b.worldPoint,lowerColors:rgb(lower.terrain),upperColors:rgb(upper.terrain)};
    el.lower=lower;el.upper=upper;
  },
  drawAt({el,camera,frameIndex}) {
    el.lower.terrain.mesh.visible=frameIndex<12;
    el.upper.terrain.mesh.visible=frameIndex>=12;
    camera.position.set(0,14+(frameIndex>=12?3:0),0.1);
    camera.lookAt(0,frameIndex>=12?3:0,0);
  }
}
`
)
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
const result = await compileAssembly(
  {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'terrain-material', width: 320, height: 180, fps: 24, durationFrames: 48, seed: 7 },
    theme: { base: themeId },
    components: [{ path: 'terrain', stage: 'three', component: { id: 'shot.terrain-material', version: '1.0.0' } }]
  },
  { root, outDir: join(root, 'out/terrain-material'), themeId, theme }
)
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
try {
  const page = await browser.newPage()
  const errors = []
  const graphics = []
  page.on('console', (message) => {
    const match = /^__renderSdk:graphics (.*)$/.exec(message.text())
    if (match) graphics.push(JSON.parse(match[1]))
  })
  page.on('pageerror', (err) => errors.push(String(err)))
  await page.setViewport({ width: 320, height: 180 })
  await page.goto(pathToFileURL(result.artifact.entry).href)
  const proof = await page.evaluate(async () => {
    await (window.__ready ?? Promise.reject(new Error('no host ready signal')))
    return window.terrainMaterialProof
  })
  assert.ok(proof, JSON.stringify(errors))
  if (process.env.FRAMEGANTRY_REQUIRE_HARDWARE_GPU === '1')
    assert.ok(
      graphics.length &&
        graphics.every(
          ({ renderer }) => renderer && !/SwiftShader|llvmpipe|softpipe|Software Rasterizer/i.test(renderer)
        ),
      JSON.stringify(graphics)
    )
  assert.match(proof.wrongKey, /join and upper/)
  assert.match(proof.wrongOwner, /material\/surfaceId/)
  assert.ok(Math.abs(proof.upper[1] - proof.lower[1] - 3) < 1e-12)
  assert.ok(proof.lowerColors.length === 9 * 9 * 3)
  assert.notDeepEqual(proof.lowerColors, proof.upperColors)
  const image = async (second) => {
    await page.evaluate((value) => {
      window.__timelines['terrain-material'].time(value)
    }, second)
    return Buffer.from(await page.screenshot({ clip: { x: 141, y: 77, width: 38, height: 27 } }))
  }
  const a = await image(0.25)
  const b = await image(0.75)
  assert.notDeepEqual(a, b, 'the actually drawn terrain center must change appearance')
  assert.deepEqual(await image(0.25), a, 'seeking back redraws the same blend')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
