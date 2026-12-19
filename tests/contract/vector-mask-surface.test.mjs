import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import test from 'node:test'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('the real vector component texture applies owned alpha coverage without changing its source color', async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
import * as THREE from 'three'
import * as PIXI from 'pixi.js'
import component from './tests/fixtures/component-roots/compositing/shots/atomlayer/src/index.ts'
import {prepareVector,pixiVectorLayer,threeVectorLayer} from './packages/engine/compiler/src/adapters/vector-surface.ts'
import {createCanvasMaskScope} from './packages/engine/compiler/src/adapters/layer-effects.ts'
const tokens={
  'color.accent':'#ff0000','color.danger':'#00ff00','color.success':'#0000ff',
  'color.text':'#ffffff','color.warning':'#ff8800','color.muted':'#ffff00',half:'#0000ff80'
}
window.sampleComponent = async () => {
  if(document.createElement('canvas').getContext('webgl')!==null) throw Error('GPU-free test requires WebGL disabled')
  const layers = []
  await component.mount(null,{vectorLayer: async (source) => {
    const cover = {
      kind:'path',
      contours:[[[20,20],[80,20],[80,80],[20,80]]],
      closed:true,fill:{kind:'solid',token:'half'}
    }
    for (const spec of [source,{...source,clip:[0,0,72,180],mask:[cover]}])
      layers.push(await threeVectorLayer(THREE,prepareVector(spec,k=>tokens[k]??null)))
  }})
  const [full,masked]=layers.map(layer=>layer.object.material.map.image)
  const px=(c,x,y)=>[...c.getContext('2d').getImageData(x,y,1,1).data]
  const result={
    full:px(full,58,41), half:px(masked,58,41), clipped:px(masked,74,27),
    presentControl:px(full,74,27), exterior:px(masked,102,42),
    repeated:null, shifted:null, earlier:null, released:null, readAfterRelease:null,
    mountedEqualsSeek:null, repeatDoesNotUpload:null, clippedDynamic:null, pixiEquivalent:null, staticOutside:null
  }
  const outside=await pixiVectorLayer(PIXI,prepareVector({
    width:32,height:16,clip:[32,0,2,16],
    atoms:[{kind:'arc',center:[10,8],radius:5,sweep:360,fill:{kind:'solid',token:'color.accent'}}],
    mask:[{kind:'arc',center:[10,8],radius:5,sweep:360,fill:{kind:'solid',token:'half'}}]
  },k=>tokens[k]??null))
  result.staticOutside=px(outside.object.texture.baseTexture.resource.source,10,8)
  outside.dispose()
  const marker={kind:'marker',points:[[8,8],[24,8]],radius:5,fill:{kind:'solid',token:'color.accent'}}
  const savedDecode=HTMLImageElement.prototype.decode
  let dynamic, pixiDynamic
  try {
    HTMLImageElement.prototype.decode=()=>{throw Error('timed mount must use the same painter as a seek')}
    const input=prepareVector({width:32,height:16,atoms:[marker],
      clip:[0,0,26,16],mask:[{...marker,radius:5,fill:{kind:'solid',token:'half'}}]},k=>tokens[k]??null,{fps:24,frames:3})
    dynamic=await threeVectorLayer(THREE,input)
    pixiDynamic=await pixiVectorLayer(PIXI,input)
  } finally { HTMLImageElement.prototype.decode=savedDecode }
  const image=dynamic.object.material.map.image
  const frame=()=>{
    const ctx=image.getContext('2d')
    return [...ctx.getImageData(0,0,32,16).data]
  }
  const initial=frame()
  const pixiCanvas=pixiDynamic.object.texture.baseTexture.resource.source
  const pixiFrame=()=>[...pixiCanvas.getContext('2d').getImageData(0,0,32,16).data]
  const sameFirst=initial.join(',')===pixiFrame().join(',')
  const version=dynamic.object.material.map.version
  const pixiVersion=pixiDynamic.object.texture.baseTexture.dirtyId
  pixiDynamic.update(0)
  dynamic.update(0)
  result.repeatDoesNotUpload=dynamic.object.material.map.version===version &&
      pixiDynamic.object.texture.baseTexture.dirtyId===pixiVersion
  dynamic.update(2)
  result.shifted=px(image,24,8)
  result.clippedDynamic=px(image,27,8)
  const later=frame()
  dynamic.update(0)
  result.mountedEqualsSeek=initial.join(',')===frame().join(',')
  result.earlier=px(image,8,8)
  dynamic.update(2)
  const replay=frame()
  result.repeated=later.every((v,i)=>v===replay[i])
  pixiDynamic.update(2)
  result.pixiEquivalent=sameFirst && later.join(',')===pixiFrame().join(',')
  pixiDynamic.dispose()
  result.released=0
  dynamic.object.material.map.addEventListener('dispose',()=>result.released++)
  dynamic.dispose()
  dynamic.dispose()
  try{dynamic.update(0)}catch(e){result.readAfterRelease=String(e).includes('disposed visual layer')}
  for (const l of layers) l.dispose()
  return result
}
window.refusal = () => {
  const make = ()=>Object.assign(document.createElement('canvas'),{width:2,height:2}).getContext('2d')
  const target=make(), mask=make(), foreign=make()
  const surface=(id,owner,alpha='straight')=>({
    id,owner,alpha,kind:'vector',size:{width:2,height:2,pixelRatio:1},colorSpace:'srgb',
    bounds:{x:0,y:0,width:2,height:2},localToOutput:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  })
  const owner=createCanvasMaskScope('near'), other=createCanvasMaskScope('far')
  const reject=(action)=>{try{action();return null}catch(e){return [e.code,e.message]}}
  owner.register(target.canvas,surface('image','near'))
  other.register(foreign.canvas,surface('foreign','far'))
  const result=[
    reject(()=>owner.apply(target,mask.canvas)),
    reject(()=>owner.apply(target,foreign.canvas)),
    reject(()=>owner.register(mask.canvas,surface('coverage','far'))),
    reject(()=>owner.register(mask.canvas,surface('coverage','near','premultiplied')))
  ]
  owner.register(mask.canvas,surface('good','near'))
  owner.release(mask.canvas)
  result.push(reject(()=>owner.apply(target,mask.canvas)))
  return result
}
`
    },
    bundle: true,
    write: false,
    platform: 'browser'
  })
  const chrome = findCaptureBrowser(process.env, homedir())
  assert.ok(chrome, 'capture browser required for the software Canvas fixture')
  const browser = await puppeteer.launch({
    executablePath: chrome,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-webgl', '--force-color-profile=srgb']
  })
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: outputFiles[0].text })
    const got = await page.evaluate(() => window.sampleComponent())
    assert.deepEqual(got, {
      full: [255, 0, 0, 255],
      half: [255, 0, 0, 128],
      clipped: [0, 0, 0, 0],
      presentControl: [255, 0, 0, 255],
      exterior: [0, 0, 0, 0],
      repeated: true,
      shifted: [255, 0, 0, 128],
      earlier: [255, 0, 0, 128],
      released: 1,
      readAfterRelease: true,
      mountedEqualsSeek: true,
      repeatDoesNotUpload: true,
      clippedDynamic: [0, 0, 0, 0],
      pixiEquivalent: true,
      staticOutside: [0, 0, 0, 0]
    })
    const errors = await page.evaluate(() => window.refusal())
    for (const [code] of errors) assert.equal(code, 'E_DOMAIN_LAYER_EFFECT')
    assert.match(errors[0][1], /missing readable output/)
    assert.match(errors[1][1], /missing readable output/)
    assert.match(errors[2][1], /another owner/)
    assert.match(errors[3][1], /straight alpha/)
    assert.match(errors[4][1], /missing readable output/)
  } finally {
    await browser.close()
  }
})
