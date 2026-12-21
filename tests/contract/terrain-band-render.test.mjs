import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import test from 'node:test'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('a narrow procedural terrain band colors triangle interiors in actual Three draws and copied tiles', async (t) => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
import * as T from 'three'
import { createSceneDoc } from './packages/engine/scene3d/src/scene-doc.ts'
window.terrainBandReadback = () => {
  const token = {
    'color.accent':'#ffffff', 'color.red':'#ff0000', 'color.green':'#00ff00', 'material.roughness':1,
    'light.ambient.color':'#ffffff', 'light.ambient.intensity':0, 'material.metalness':0, 'camera.fov':45
  }
  const api = createSceneDoc({ THREE:T, resolveToken:(name)=>token[name]??null })
  const wide = {id:'soil',fromHeight:-10,toHeight:10,color:'color.red'}
  const narrow = {id:'moss',fromHeight:0.15631655,toHeight:0.21738025,color:'color.green'}
  const doc = (bands) => ({
    terrain:{size:[8,8],segments:8,heightScale:3,seed:7,material:{
      surfaceId:'terrain',frame:{origin:[0,0,0],axis:'y-up',units:'m',transformOwner:'surface'},scale:1,bands
    }},
    sky:{kind:'gradient',zenith:'color.red',horizon:'color.red',sun:{elevation:32,azimuth:40}},water:null,lights:[],entities:[],
    camera:{type:'path',points:[[0,8,0],[0,8,1]],lookAt:[0,0,0]},
    timeline:{durationFrames:12}
  })
  const renderer = new T.WebGLRenderer()
  renderer.toneMapping = T.NoToneMapping
  const target = new T.WebGLRenderTarget(9,9)
  const camera = new T.OrthographicCamera(-0.09,0.09,0.09,-0.09,0.1,30)
  const x=-11/3,z=-11/3
  camera.position.set(x,10,z)
  camera.up.set(0,0,-1)
  camera.lookAt(x,0,z)
  function sample(bands, tile) {
    const scene = new T.Scene()
    const built=api.build(doc(bands))
    scene.add(built.root)
    scene.add(new T.AmbientLight('#ffffff',1.4))
    const hit=built.terrain.raySurface([x,10,z],[0,-1,0],15)[0]
    const attrs=built.terrain.mesh.geometry.getAttribute('color')
    const vertexGreen=attrs.getY(0)+attrs.getY(1)+attrs.getY(9)
    if(tile) built.terrain.splitForDisplay(4)
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    const pixel=new Uint8Array(4)
    renderer.readRenderTargetPixels(target,4,4,1,1,pixel)
    return {pixel:[...pixel],height:hit.worldPoint[1],vertexGreen}
  }
  try {
    const ramp=(a,b,h)=>1-Math.abs(2*(h-a)/(b-a)-1)
    const rendered = sample([wide,narrow],false)
    const y=rendered.height
    const a=ramp(wide.fromHeight,wide.toHeight,y)
    const b=ramp(narrow.fromHeight,narrow.toHeight,y)
    const heights = api.build(doc([wide])).terrain.heights
    const h = [...new Set(heights)].sort((a,b)=>a-b)
    const lo = h[0] + (h[1] - h[0])/3
    const hi = h[0] + (h[1] - h[0])*2/3
    let gap = ''
    try {
      api.build(doc([{...wide,toHeight:lo},{...narrow,fromHeight:hi,toHeight:10}]))
    } catch(error) {
      gap = error.message
    }
    let zeroAtCut = ''
    try {
      api.build(doc([{...wide,toHeight:lo},{...narrow,fromHeight:lo,toHeight:10}]))
    } catch(error) {
      zeroAtCut = error.message
    }
    const clipped = api.build(doc([
      {...wide,toHeight:.075},
      {...narrow,fromHeight:.074,toHeight:.106,maxSlope:.6823152156689438},
      {...wide,id:'top',fromHeight:.105}
    ]))
    const clippedTiles = clipped.terrain.splitForDisplay(4)
    const levels = clippedTiles.updateDetail({x:100,y:10,z:100},1)
    return {rendered, tiled:sample([wide,narrow],true), control:sample([wide],false), expected:b/(a+b), gap, zeroAtCut, levels}
  } finally {
    target.dispose()
    renderer.dispose()
  }
}
`
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm'
  })
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-angle=swiftshader']
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('console', (entry) => {
      if (entry.type() === 'error') errors.push(entry.text())
    })
    await page.addScriptTag({ content: outputFiles[0].text, type: 'module' })
    await page.waitForFunction(() => typeof window.terrainBandReadback === 'function')
    const result = await page.evaluate(() => window.terrainBandReadback())
    assert.deepEqual(errors, [])
    const { pixel, vertexGreen, height } = result.rendered
    assert.ok(Math.abs(height - 0.186848) < 1e-5)
    assert.equal(vertexGreen, 0, 'no vertex of the hit triangle carries green')
    assert.ok(pixel[0] > 20 && pixel[1] > 20, JSON.stringify(result))
    assert.ok(Math.abs(pixel[1] / (pixel[0] + pixel[1]) - result.expected) < 0.015, JSON.stringify(result))
    assert.equal(result.control.pixel[1], 0)
    assert.ok(result.control.pixel[0] > pixel[0])
    assert.deepEqual(result.tiled, result.rendered)
    assert.match(result.gap, /cannot prove positive band coverage across triangle/)
    assert.match(result.zeroAtCut, /cannot prove positive band coverage across triangle/)
    assert.deepEqual(
      result.levels.map(([, step]) => step),
      [1, 1, 1, 1],
      'clipped proof is only for the adopted topology'
    )
    t.diagnostic(
      JSON.stringify({
        hitHeight: height,
        pixel,
        vertexGreen,
        control: result.control.pixel,
        expectedGreen: result.expected
      })
    )
  } finally {
    await browser.close()
  }
})
