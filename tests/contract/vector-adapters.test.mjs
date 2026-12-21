import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'
import { test } from 'node:test'
import { build } from 'esbuild'
import { PNG } from 'pngjs'
import puppeteer from 'puppeteer-core'

const out = process.env.VECTOR_TEST_OUTPUT
const chrome = findCaptureBrowser(process.env, homedir())
assert.ok(chrome, 'capture browser required for adapter contract tests')

async function capture(contents, name) {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    write: false,
    platform: 'browser'
  })
  const browser = await puppeteer.launch({
    executablePath: chrome,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--force-color-profile=srgb'
    ]
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 96, height: 64, deviceScaleFactor: 1 })
    await page.setContent('<body style="margin:0;display:flex">')
    await page.addScriptTag({ content: outputFiles[0].text })
    await page.waitForFunction(() => Boolean(window.vectorReady), { timeout: 5000 })
    assert.equal(await page.evaluate(() => window.vectorReady), 'ok')
    const shot = await page.screenshot({ type: 'png' })
    if (out) {
      mkdirSync(out, { recursive: true })
      writeFileSync(join(out, name + '.png'), shot)
    }
    return PNG.sync.read(Buffer.from(shot))
  } finally {
    await browser.close()
  }
}
const px = (png, x, y) => Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3))

test('CT Pixi 和 Three 真消费透明矢量层，保留洞、裁剪、弧和渐变', async () => {
  const png = await capture(
    "import * as P from 'pixi.js';import * as T from 'three';" +
      "import {pathAtom,annularAtom} from './packages/engine/compiler/src/adapters/vector-atom.ts';" +
      "import {pixiVectorLayer,threeVectorLayer} from './packages/engine/compiler/src/adapters/vector-surface.ts';" +
      "(async()=>{const a=pathAtom({contours:[[[2,2],[42,2],[42,58],[2,58]],[[16,20],[30,20],[30,44],[16,44]]],closed:true,fill:'#ff0000'});" +
      "const b=annularAtom({center:[24,32],radius:5,inner:2,sweep:360,fill:'#ffffff'}); const g=pathAtom({contours:[[[8,47],[40,47],[40,54],[8,54]]],closed:true,fill:{kind:'linear',from:[8,47],to:[40,47],stops:[{at:0,color:'#ff0000'},{at:1,color:'#0000ff'}]}});" +
      'const input={width:48,height:64,atoms:[a,b,g],clip:[8,8,32,48]};' +
      'const p=new P.Application({width:48,height:64,antialias:false,resolution:1,autoStart:false,backgroundColor:0x102030});document.body.append(p.view);const pl=await pixiVectorLayer(P,input);p.stage.addChild(pl.object);p.render();' +
      "const t=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});t.setSize(48,64);t.setPixelRatio(1);document.body.append(t.domElement);const s=new T.Scene();s.background=new T.Color('#102030');const c=new T.OrthographicCamera(-24,24,32,-32,0.1,10);c.position.z=2;const tl=await threeVectorLayer(T,input);s.add(tl.object);t.render(s,c);})().then(()=>window.vectorReady='ok',e=>window.vectorReady=String(e));",
    'vector-pixi-three'
  )
  for (const o of [0, 48]) {
    assert.deepEqual(px(png, o + 10, 12), [255, 0, 0])
    assert.deepEqual(px(png, o + 20, 23), [16, 32, 48])
    assert.deepEqual(px(png, o + 5, 12), [16, 32, 48])
    assert.deepEqual(px(png, o + 27, 32), [255, 255, 255])
    assert.deepEqual(px(png, o + 24, 32), [16, 32, 48])
    assert.ok(px(png, o + 10, 50)[0] > px(png, o + 36, 50)[0] && px(png, o + 10, 50)[2] < px(png, o + 36, 50)[2])
  }
})

test('原生路径遵循显式 winding，省略保持 evenodd，镜像、描边和效果前后同规则', async () => {
  const png = await capture(
    `
 import {mountVector} from './packages/engine/compiler/src/adapters/vector-page.ts'
 import {sampleTargets} from './packages/engine/authoring/src/geometry/sampling.ts'
 try {
   const box=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
   const fill={kind:'solid',token:'red'}
   const outer=box(0,0,18,16),inner=box(3,4,9,8)
   const pair=[outer,inner]
   const sample=(fillRule)=>sampleTargets({count:128,unit:'pixel',transform:[1,0,0,1,0,0],
     regions:[{id:'region',kind:'outline',rings:pair,fillRule}]})
   const inside=({x,y})=>x>3&&x<12&&y>4&&y<12
   const path=(rings,x,y,fillRule)=>({kind:'path',closed:true,fill,
     ...(fillRule===undefined?{}:{fillRule}),
     stroke:{token:'blue',width:2},contours:rings.map(r=>r.map(([u,v])=>[x+u,y+v]))})
   const atoms=[
     path(pair,2,2),path(pair,26,2,'nonzero'),
     path([outer,[...inner].reverse()],2,23,'nonzero'),
     path(pair.map(r=>r.map(([x,y])=>[18-x,y])),26,23,'nonzero'),
     path(pair,2,44,'evenodd'),path(pair,26,44,'nonzero'),
     {kind:'path',closed:true,fill:{kind:'solid',token:'green'},contours:[box(31,50,5,5)]}
   ]
   const resolve=token=>({red:'#ff0000',blue:'#0000ff',green:'#00ff00'})[token]
   for(const effects of [undefined,[{kind:'blur',footprintPx:1}]]) {
     const root=document.createElement('div')
     root.style.cssText='position:relative;width:48px;height:64px'
     document.body.append(root)
     mountVector(root,{width:48,height:64,atoms,effects},resolve,24,24,48,64,'winding')
     if(!root.querySelector(effects?'canvas':'svg')) throw Error('wrong paint backend')
   }
   // Sample and draw use the same authored rule, not the same policy by coincidence.
   if(sample('evenodd').points.some(inside)||!sample('nonzero').points.some(inside))
     throw Error('sampling lost the authored fill rule')
   window.vectorReady='ok'
 } catch(error) {window.vectorReady=String(error)}
 `,
    'vector-path-fill-rule'
  )
  for (const x of [0, 48]) {
    for (const [u, v] of [
      [9, 10],
      [9, 31],
      [9, 52]
    ])
      assert.deepEqual(px(png, x + u, v), [255, 255, 255])
    for (const [u, v] of [
      [33, 10],
      [36, 31],
      [40, 52]
    ])
      assert.deepEqual(px(png, x + u, v), [255, 0, 0])
    assert.deepEqual(px(png, x + 33, 52), [0, 255, 0], 'front atom still covers the interior')
  }
  assert.deepEqual(px(png, 5, 10), [0, 0, 255], 'the interior ring still has a stroke')
  assert.deepEqual(px(png, 41, 31), [0, 0, 255], 'mirroring transforms both ring strokes')
})

test('矢量路径拒绝不支持的填充规则', async () => {
  const { buildVectorLayer } = await import('../../packages/engine/compiler/src/adapters/vector-layer.ts')
  assert.throws(
    () =>
      buildVectorLayer(
        {
          width: 8,
          height: 8,
          atoms: [
            {
              kind: 'path',
              contours: [
                [
                  [0, 0],
                  [4, 0],
                  [4, 4]
                ]
              ],
              closed: true,
              fill: { kind: 'solid', token: 'ink' },
              fillRule: 'invalid'
            }
          ]
        },
        () => '#000000'
      ),
    /E_VECTOR_FILL_RULE/
  )
})

test('CT-VECTOR-PIXI-01 Pixi 挂载锚点连线，整层遮罩只保留中段', async () => {
  const png = await capture(
    `
 import * as PIXI from 'pixi.js'
 import {installPixiRuntime} from './packages/engine/compiler/src/adapters/pixi-page.ts'
 ;(async()=>{
 const api=installPixiRuntime({PIXI,document}).create(document.body,{width:96,height:64,tokens:{ink:'#ff0000'}})
 const route={panels:[{name:'left',x:0,y:22,w:12,h:20},{name:'right',x:84,y:22,w:12,h:20}],from:{panel:'left',edge:'east',t:.5},to:{panel:'right',edge:'west',t:.5}}
 await api.vectorLayer({width:96,height:64,atoms:[{kind:'route',route,stroke:{token:'ink',width:8}}],mask:[{kind:'arc',center:[48,32],radius:16,sweep:360,fill:{kind:'solid',token:'ink'}}]})
 api.render(0)
 })().then(()=>window.vectorReady='ok',e=>window.vectorReady=String(e))
 `,
    'pixi-route'
  )
  assert.deepEqual(px(png, 48, 32), [255, 0, 0])
  assert.deepEqual(px(png, 20, 32), [255, 255, 255])
  assert.deepEqual(px(png, 48, 20), [255, 255, 255])
})

test('CT-VECTOR-SEEK-01 Pixi 与 three 同步重绘粒子与弧长标记，逆向 seek 保留动态遮罩', async () => {
  const png = await capture(
    `
 import * as PIXI from 'pixi.js'
 import * as THREE from 'three'
 import {installPixiRuntime} from './packages/engine/compiler/src/adapters/pixi-page.ts'
 import {installThreeRuntime} from './packages/engine/compiler/src/adapters/three-page.ts'
 ;(async()=>{
 const cfg={width:48,height:64,tokens:{ink:'#ff0000'},clearColor:'#000000',instancePath:'a',material:{clearcoat:null,transmission:null,ior:null,roughness:.5,metalness:0},post:{enabled:false,bloom:{threshold:1,strength:0},grain:0,vignette:0},shadows:{enabled:false},camera:{position:[0,0,32],lookAt:[0,0,0],near:.1,far:100,fov:90}}
 const pixi=installPixiRuntime({PIXI,document}).create(document.body,cfg)
 const three=installThreeRuntime({THREE,document,console}).create(document.body,cfg)
 const fill={kind:'solid',token:'ink'}
 const marker={kind:'marker',points:[[8,16],[40,16]],radius:6,fill}
 const particles={kind:'particles',field:{count:1,originX:8,originY:48,velocityX:8,velocityY:0,jitter:0,seed:3,gravity:0,lifeFrames:100},radius:6,fill}
 for(const api of [pixi,three]){
 await api.vectorLayer({width:48,height:64,atoms:[marker,particles],mask:[{...marker,radius:4},{kind:'arc',center:[24,48],radius:22,sweep:360,fill}]},{fps:24,frames:5})
 api.render(4);api.render(0);api.render(1.5)
 }
 })().then(()=>window.vectorReady='ok',e=>window.vectorReady=String(e))
 `,
    'vector-seek'
  )
  for (const offset of [0, 48])
    for (const y of [16, 48]) {
      assert.deepEqual(px(png, offset + 20, y), [255, 0, 0])
      for (const x of [8, 40]) assert.notDeepEqual(px(png, offset + x, y), [255, 0, 0])
    }
})
test('CT 盒体积分随遮挡截断，世界线网可见', async () => {
  const png = await capture(
    "import * as T from 'three';import {attachBoxEffects} from './packages/engine/compiler/src/adapters/box-effects.ts';" +
      "try{const r=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});r.setPixelRatio(1);r.setSize(96,64);document.body.append(r.domElement);const scene=new T.Scene();scene.background=new T.Color('#000000');const c=new T.OrthographicCamera(-3,3,2,-2,0.1,20);c.position.z=8;" +
      "const f=attachBoxEffects(T,{view:[-3,-2,3,2],eyeZ:8,far:20,volume:{min:[-2,-1,-1],max:[2,1,1],density:0.7,color:'#ff0000'},occluder:{min:[-0.5,-0.45,0.4],max:[0.5,0.45,0.6],color:'#000000'},wire:{min:[-2.5,-1.5,-1],max:[2.5,1.5,0],color:'#00ff00'}});scene.add(f.object);r.render(scene,c);window.vectorReady='ok';}catch(e){window.vectorReady=String(e)}",
    'three-volume-wire'
  )
  assert.deepEqual(px(png, 4, 32), [0, 0, 0])
  const full = px(png, 25, 32)[0],
    blocked = px(png, 48, 32)[0]
  assert.ok(full > blocked && blocked > 0, 'volume accumulates only until opaque box front')
  let green = 0
  for (let y = 6; y < 10; y++) for (let x = 10; x < 86; x++) if (px(png, x, y)[1] > 200) green++
  assert.ok(green > 20, 'visible native line geometry')
})

test('体积切片拒绝不兼容的子帧机位，释放后不阻止同一机位', async () => {
  await capture(
    `
import * as THREE from 'three'
import {installThreeRuntime} from './packages/engine/compiler/src/adapters/three-page.ts'
try {
  const cfg={width:96,height:64,tokens:{},clearColor:'#000000',instancePath:'box',
    material:{clearcoat:null,transmission:null,ior:null,roughness:null,metalness:null},
    post:{enabled:false,bloom:{threshold:1,strength:0},vignette:0,grain:0,dof:null},
    shadows:{enabled:false},camera:{position:[0,0,8],lookAt:[0,0,0],near:.1,far:20,fov:45}}
  const steady={position:[0,0,8],target:[0,0,0],fov:45}
  const offAxis={position:[1,0,8],target:[0,0,0],fov:45}
  const runtimeWindow={THREE,document,console}
  const api=installThreeRuntime(runtimeWindow).create(document.body,cfg,[steady,steady])
  const box=api.attachBoxEffects({volume:{min:[-2,-1,-1],max:[2,1,1],density:.7,color:'#ff0000'}})
  const frame=.5
  const unchanged=()=>runtimeWindow.__renderSdk.renderCounts.box
  function rejects(action,code) {
    try {action()} catch(e) {if(String(e).includes(code)) return; throw e}
    throw Error('expected '+code)
  }
  api.lockView(steady,true)
  const adopted=api.camera
  const before=[...adopted.matrixWorld.elements,...adopted.projectionMatrix.elements]
  api.renderCameraWitness(frame,frame,24)
  const painted=unchanged()
  if(painted!==1 || !api.cameraPaintView(frame)) throw Error('prior sample did not publish a real paint witness')
  rejects(()=>api.lockView(offAxis,true),'E_BOX_EFFECTS')
  const after=[...adopted.matrixWorld.elements,...adopted.projectionMatrix.elements]
  if(before.some((value,i)=>value!==after[i])) throw Error('incompatible sample mutated the physical camera')
  rejects(()=>api.camera,'E_DOMAIN_CAMERA_COMMIT')
  rejects(()=>api.render(frame,frame,24),'E_DOMAIN_CAMERA_COMMIT')
  if(api.cameraPaintView(frame)!==null || unchanged()!==painted) throw Error('rejected sample reused prior paint')
  box.dispose()
  api.lockView(offAxis,true)
  if(api.camera.position.x!==1) throw Error('disposed volume still constrains the camera')
  if(api.cameraPaintView(frame)!==null) throw Error('lock does not itself paint the new view')
  api.renderCameraWitness(frame,frame,24)
  if(!api.cameraPaintView(frame) || unchanged()!==painted+1) throw Error('fresh sample did not publish its paint')
  window.vectorReady='ok'
} catch(e) {window.vectorReady=String(e)}
`,
    'three-fractional-volume'
  )
})

test('Pixi 按实例释放真实有裁剪和半透明遮罩的图层，挂载尚未完成则不发布', async () => {
  const png = await capture(
    `
 import * as PIXI from 'pixi.js'
 import {installPixiRuntime} from './packages/engine/compiler/src/adapters/pixi-page.ts'
 ;(async()=>{
   const samePath={width:48,height:64,tokens:{red:'#ff0000',half:'#ffffff80'},instancePath:'/layers'}
   const counters={textures:0,sprites:0,releases:0,created:0,revoked:0}
   const openUrls=new Set()
   const makeUrl=URL.createObjectURL.bind(URL),dropUrl=URL.revokeObjectURL.bind(URL)
   URL.createObjectURL=(blob)=>{
     const url=makeUrl(blob);counters.created++;openUrls.add(url);return url
   }
   URL.revokeObjectURL=(url)=>{
     if(!openUrls.delete(url))throw Error('released an unowned or retired URL')
     counters.revoked++;dropUrl(url)
   }
   const tracked={
     ...PIXI,
     Texture:{from:(surface)=>{
       const tex=PIXI.Texture.from(surface)
       counters.textures++
       const release=tex.destroy.bind(tex)
       tex.destroy=(all)=>{counters.releases++;release(all)}
       return tex
     }},
     Sprite:class extends PIXI.Sprite {
       constructor(texture){super(texture);counters.sprites++}
     }
   }
   const check=(textures,sprites,releases,created,revoked)=>{
     const expected={textures,sprites,releases,created,revoked}
     if(Object.keys(expected).some(key=>expected[key]!==counters[key]) || openUrls.size!==created-revoked)
       throw Error('unexpected renderer resource ownership: '+JSON.stringify({counters,expected}))
   }
   const runtime=installPixiRuntime({PIXI:tracked,document,console})
   const a=runtime.create(document.body,samePath)
   const b=runtime.create(document.body,samePath)
   const fill=(token)=>({kind:'solid',token})
   const rectangle={kind:'path',contours:[[[0,0],[36,0],[36,40],[0,40]]],closed:true,fill:fill('red')}
   const spec={position:[8,10,0],width:36,height:40,atoms:[rectangle],clip:[10,0,26,40],
     mask:[{kind:'arc',center:[18,20],radius:14,sweep:360,fill:fill('half')}]}
   const getLayer=(api)=>{ const child=api.stage.children[0]; return {
     child, base:child.texture.baseTexture, surface:child.texture.baseTexture.resource.source
   }}
   const ax=await a.vectorLayer(spec), bx=await b.vectorLayer(spec)
   check(2,2,0,4,4)
   const beforeA=getLayer(a), beforeB=getLayer(b)
   a.render(0);b.render(0)
   ax.dispose();ax.dispose()
   check(2,2,1,4,4)
   if(a.stage.children.length || !beforeA.child.destroyed || !beforeA.base.destroyed || beforeA.surface.width!==0)
     throw Error('retired layer was not released')
   if(b.stage.children.length!==1 || beforeB.child.destroyed || beforeB.base.destroyed || beforeB.surface.width!==36)
     throw Error('unrelated layer was retired')
   a.render(0)
   const surfaces=[]
   const create=document.createElement.bind(document)
   const decode=Image.prototype.decode
   let unblock
   const hold=new Promise(resolve=>{unblock=resolve})
   document.createElement=(...args)=>{const node=create(...args); if(args[0]==='canvas')surfaces.push(node); return node}
   Image.prototype.decode=async function(){await hold;return decode.call(this)}
   let pending
   const stage=a.stage
   try {
     pending=a.vectorLayer(spec).then(()=>'',error=>error.code)
     if(surfaces.length!==2) throw Error('expected a private color and mask during preparation')
     check(2,2,1,5,4)
     a.dispose()
     check(2,2,1,5,4)
   } finally {
     Image.prototype.decode=decode;document.createElement=create;unblock()
   }
   if(await pending!=='E_GRAPHICS_CONTEXT_LOST' || !stage.destroyed ||
      !surfaces.every(canvas=>canvas.width===0 && canvas.height===0))
     throw Error('unloaded asynchronous layer survived')
   check(2,2,1,5,5)
   b.render(0)
   window.addEventListener('pagehide',()=>{b.dispose();bx.dispose();URL.createObjectURL=makeUrl;URL.revokeObjectURL=dropUrl},{once:true})
 })().then(()=>window.vectorReady='ok',error=>window.vectorReady=String(error))
 `,
    'pixi-layer-ownership'
  )
  const background = [255, 255, 255]
  assert.deepEqual(px(png, 26, 30), background, 'retired left mount must not present a stale mask')
  assert.deepEqual(px(png, 48 + 16, 30), background, 'mask coverage is clipped in the same local pixel coordinates')
  assert.deepEqual(px(png, 48 + 26, 15), background, 'cropped rectangle still has no paint outside the mask')
  const [r, g, b] = px(png, 48 + 26, 30)
  assert.equal(r, 255, 'source hue is retained at a half-covered pixel')
  assert.ok(g >= 125 && g <= 130 && g === b, 'half alpha composes once over the white background')
})

test('Three transparent composites encode straight linear color, then supply premultiplied pixels to the browser', async () => {
  const png = await capture(
    `
import * as THREE from 'three'
import {installThreeRuntime} from './packages/engine/compiler/src/adapters/three-page.ts'
import {toneMapV1,encodeSrgbV1} from './packages/engine/compiler/src/color/v1.ts'
try {
  document.body.style.backgroundColor='#204060'
  const materialColor = new THREE.Color('#d06d20')
  const linear = materialColor.toArray()
  const encoded = toneMapV1(linear).map(encodeSrgbV1)
  const seen = []
  class ObservedRenderer extends THREE.WebGLRenderer {
    constructor(options) {
      super(options)
      const draw=this.render.bind(this)
      this.render=(scene, camera)=>{
        const target=this.getRenderTarget()
        draw(scene,camera)
        if(target && target.width===96 && target.height===64) {
          if(target.texture.type!==THREE.HalfFloatType) throw Error('expected half-float linear main target')
          for(const x of [35,61,48]) {
            const values=new Uint16Array(4)
            this.readRenderTargetPixels(target,x,32,1,1,values)
            seen.push(Array.from(values,THREE.DataUtils.fromHalfFloat))
          }
        }
      }
    }
  }
  const cfg={width:96,height:64,tokens:{},clearColor:'#000000',instancePath:'transparent-layer',captureAlpha:true,
    material:{clearcoat:null,transmission:null,ior:null,roughness:null,metalness:null},
    post:{enabled:true,bloom:{threshold:1,strength:0},vignette:0,grain:0,dof:null},
    shadows:{enabled:false},camera:{position:[0,0,6],lookAt:[0,0,0],near:.1,far:20,fov:45}}
  const api=installThreeRuntime({THREE:{...THREE,WebGLRenderer:ObservedRenderer},document,console}).create(document.body,cfg)
  for(const [x,opacity] of [[-1,1],[1,.5]]) {
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1.3,1.8),
      new THREE.MeshBasicMaterial({color:materialColor,transparent:opacity<1,opacity}))
    mesh.position.x=x
    api.scene.add(mesh)
  }
  api.lockView(undefined)
  api.render(0)
  const close=(actual,expected,tolerance,label)=>{
    if(actual.length!==expected.length || actual.some((v,i)=>!Number.isFinite(v) || Math.abs(v-expected[i])>tolerance))
      throw Error(label+': '+JSON.stringify({actual,expected}))
  }
  if(seen.length!==3) throw Error('missing actual main target readback '+JSON.stringify(seen))
  seen.forEach((value,i)=>{
    const a=[1,.5,0][i]
    close(value,[...linear.map(v=>v*a),a],.001,'linear premultiplied main target')
  })
  const gl=api.renderer.getContext()
  if(gl.getContextAttributes().premultipliedAlpha!==true) throw Error('browser must expect premultiplied drawing buffer')
  for(const [x,a] of [[35,1],[61,.5],[48,0]]) {
    const pixel=new Uint8Array(4)
    gl.readPixels(x,32,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
    close([...pixel],[...encoded.map(v=>Math.round(v*a*255)),Math.round(a*255)],1,'encoded premultiplied screen')
  }
  window.vectorReady='ok'
} catch(error) {window.vectorReady=String(error)}
`,
    'three-transparent-layer-alpha'
  )
  const opaque = px(png, 35, 32).slice(0, 3)
  const translucent = px(png, 61, 32).slice(0, 3)
  const backdrop = [32, 64, 96]
  assert.deepEqual(px(png, 48, 32), backdrop)
  assert.ok(opaque[0] > opaque[1] && opaque[1] > opaque[2])
  assert.ok(translucent.every((value, i) => Math.abs(value - (opaque[i] + backdrop[i]) / 2) <= 2))
})

test('native vector, raster, Pixi and Three effects preserve crop order, alpha edges and independent emissive input', async () => {
  const source = (mode) => `
import * as P from 'pixi.js'
import * as T from 'three'
import { mountVector } from './packages/engine/compiler/src/adapters/vector-page.ts'
import { bindRasterPage } from './packages/engine/compiler/src/adapters/raster-page.ts'
import { installPixiRuntime } from './packages/engine/compiler/src/adapters/pixi-page.ts'
import { installThreeRuntime } from './packages/engine/compiler/src/adapters/three-page.ts'
try {
 const w=48,h=32,mode=${JSON.stringify(mode)},emits=mode==='glow'||mode==='hot-glow'
 const crop={kind:'crop',rect:[22,4,12,24]}
 const blur={kind:'blur',footprintPx:4}
 const glow={kind:'glow',footprintPx:4,gain:mode==='hot-glow'?3e38:1}
 const effects=mode==='crop-first'?[crop,blur]:mode==='blur-first'?[blur,crop]:emits?[glow]:[]
 function panel(i) {
   const el=document.createElement('div')
   el.style.cssText='background:#102030;position:absolute;width:48px;height:32px;left:'+((i%2)*48)+'px;top:'+(Math.floor(i/2)*32)+'px'
   document.body.append(el)
   return el
 }
 const rectangle=(x,y,ww,hh,token)=>({kind:'path',contours:[[[x,y],[x+ww,y],[x+ww,y+hh],[x,y+hh]]],closed:true,fill:{kind:'solid',token}})
 const visualTokens={ink:'#ff000080',light:'#00ff00'}
 mountVector(panel(0),{width:w,height:h,atoms:[rectangle(11,8,12,16,'ink')],
   effects,...(emits?{emissive:[rectangle(28,8,3,16,'light')]}:{})},(token)=>visualTokens[token],24,2,w,h,'vector')
 const raster=bindRasterPage('raster')
 function image(scope,c,x0,x1) {
   const img=scope.api.create(w,h)
   for(let y=8;y<24;y++) for(let x=x0;x<x1;x++) scope.api.setPixel(img,x,y,c)
   return img
 }
 const ink=[255,0,0,128],light=[0,255,0,255]
 const rendered=raster.applyEffects(image(raster,ink,11,23),effects,emits?image(raster,light,28,31):undefined)
 const probe=document.createElement('canvas'); probe.width=w;probe.height=h;panel(1).append(probe)
 if(rendered.image) probe.getContext('2d').putImageData(new ImageData(raster.api.bytes(rendered.image),rendered.image.width,rendered.image.height),rendered.x,rendered.y)
 const pixels=bindRasterPage('pixi')
 const pixi=installPixiRuntime({PIXI:P,document,console,ImageData}).create(panel(2),{width:w,height:h,tokens:{},instancePath:'pixi'},pixels)
 const texture=pixi.texture({width:w,height:h,effects})
 texture.commit(image(pixels,ink,11,23),emits?{emissive:image(pixels,light,28,31)}:undefined)
 pixi.render(0)
 const cfg={width:w,height:h,tokens:{},captureAlpha:true,clearColor:'#000000',instancePath:'Three',
   material:{clearcoat:null,transmission:null,ior:null,roughness:.5,metalness:0},
   post:{enabled:true,bloom:{threshold:1,strength:0},grain:0,vignette:0},shadows:{enabled:false},
   camera:{position:[0,0,16],lookAt:[0,0,0],near:.1,far:100,fov:90}}
 const three=installThreeRuntime({THREE:T,document,console}).create(panel(3),cfg)
 const main=new T.Mesh(new T.PlaneGeometry(12,16),new T.MeshBasicMaterial({color:'#ff0000',transparent:true,opacity:0.5,depthWrite:false}))
 main.position.x=-7
 three.scene.add(main)
 const lamp = new T.Mesh(new T.PlaneGeometry(3,16),new T.MeshStandardMaterial({color:'#000000',emissive:'#00ff00',emissiveIntensity:.55}))
 lamp.position.x=5.5
 if(mode==='off'||emits) three.scene.add(lamp)
 three.layerEffects(effects,emits?{emissive:[lamp]}:undefined)
 three.render(0,0,24)
 window.vectorReady='ok'
} catch(e) {window.vectorReady=String(e.stack||e)}
`
  const before = await capture(source('crop-first'), 'layer-crop-then-blur')
  const after = await capture(source('blur-first'), 'layer-blur-then-crop')
  const off = await capture(source('off'), 'layer-no-effects')
  const lit = await capture(source('glow'), 'layer-glow')
  const hot = await capture(source('hot-glow'), 'layer-hot-glow')
  for (const [x, y] of [
    [0, 0],
    [48, 0],
    [0, 32],
    [48, 32]
  ]) {
    const point = (img, xx, yy) => px(img, x + xx, y + yy)
    assert.deepEqual(point(before, 21, 15), [16, 32, 48])
    assert.deepEqual(point(after, 21, 15), [16, 32, 48])
    assert.ok(
      point(after, 22, 15)[0] >= point(before, 22, 15)[0] + 4,
      JSON.stringify({ x, y, before: point(before, 22, 15), after: point(after, 22, 15) })
    )
    assert.ok(point(before, 22, 15)[0] > 30, 'real partial coverage rather than a copy of the backdrop')
    assert.ok(
      point(lit, 26, 15)[1] > point(off, 26, 15)[1] + 8,
      JSON.stringify({ x, y, lit: point(lit, 26, 15), off: point(off, 26, 15) })
    )
    assert.deepEqual(point(lit, 2, 2), point(off, 2, 2))
    assert.deepEqual(point(hot, 2, 2), point(off, 2, 2))
    assert.ok(point(hot, 26, 15)[1] > 240, 'large finite gain saturates lit color without changing zero')
  }
})

test('local native intermediates are opt-in, reused and retired with their owning surface', async () => {
  await capture(
    `
import * as P from 'pixi.js'
import * as T from 'three'
import { bindRasterPage } from './packages/engine/compiler/src/adapters/raster-page.ts'
import { installPixiRuntime } from './packages/engine/compiler/src/adapters/pixi-page.ts'
import { installThreeRuntime } from './packages/engine/compiler/src/adapters/three-page.ts'
try {
 const growing=[{kind:'blur',footprintPx:2},{kind:'blur',footprintPx:4},{kind:'blur',footprintPx:6}]
 const live=new Set()
 let pixiAllocations=0
 const PIXI={...P,RenderTexture:{create(spec){
   const rt=P.RenderTexture.create(spec)
   const release=rt.destroy
   pixiAllocations++
   live.add(rt)
   rt.destroy=function(...args){live.delete(rt);return release.apply(this,args)}
   return rt
 }}}
 const scope=bindRasterPage('shared')
 const pixi=installPixiRuntime({PIXI,document,console,ImageData}).create(document.body,{width:48,height:32,tokens:{},instancePath:'pixi'},scope)
 const draw=(dst,w,h)=>{dst.commit(scope.api.create(w,h,[255,0,0,128]));pixi.render(0)}
 const idle=pixi.texture({width:16,height:16,effects:[{kind:'blur',footprintPx:0}]})
 draw(idle,16,16)
 if(pixiAllocations) throw Error('identity Pixi chain allocated a target')
 idle.dispose()
 const first=pixi.texture({width:16,height:16,effects:growing})
 draw(first,16,16)
 draw(first,16,16)
 if(live.size!==2||pixiAllocations!==2) throw Error('Pixi must reuse two real native slots: '+[live.size,pixiAllocations])
 first.dispose()
 if(live.size!==0) throw Error('retired Pixi backing targets still live')
 const resized=pixi.texture({width:24,height:20,effects:growing})
 draw(resized,24,20)
 if(live.size!==2||pixiAllocations!==4) throw Error('new size did not obtain its own backing targets')
 pixi.dispose()
 if(live.size!==0) throw Error('Pixi mount leaked owned effect targets')

 const alive=new Set()
 class Target extends T.WebGLRenderTarget {
   constructor(...args){super(...args);alive.add(this)}
   dispose(){alive.delete(this);super.dispose()}
 }
 const THREE={...T,WebGLRenderTarget:Target}
 const cfg={width:48,height:32,tokens:{},captureAlpha:true,clearColor:'#000000',instancePath:'Three',
   material:{clearcoat:null,transmission:null,ior:null,roughness:.5,metalness:0},
   post:{enabled:true,bloom:{threshold:1,strength:0},grain:0,vignette:0},shadows:{enabled:false},
   camera:{position:[0,0,16],lookAt:[0,0,0],near:.1,far:100,fov:90}}
 const runtime=installThreeRuntime({THREE,document,console})
 const baseline=runtime.create(document.body,cfg)
 baseline.layerEffects([{kind:'glow',footprintPx:4,gain:0}])
 baseline.render(0,0,24)
 const base=alive.size
 if(base!==1) throw Error('default Three path should have only its one existing post target: '+base)
 baseline.dispose()
 if(alive.size!==0) throw Error('baseline targets still live')
 const actual=runtime.create(document.body,cfg)
 actual.layerEffects(growing)
 actual.render(0,0,24)
 actual.render(1,1,24)
 if(alive.size!==base+3) throw Error('Three needs composite and two bounded scratch targets: '+alive.size)
 actual.dispose()
 if(alive.size!==0) throw Error('Three mount leaked effect targets')
 const alien=runtime.create(document.body,cfg)
 const unowned=new T.Mesh(new T.PlaneGeometry(4,4),new T.MeshStandardMaterial({emissive:'#ff0000'}))
 alien.layerEffects([{kind:'glow',footprintPx:2,gain:1}],{emissive:[unowned]})
 let refused=false
 try { alien.render(0,0,24) } catch(e) { refused=e.code==='E_DOMAIN_LAYER_EFFECT' }
 if(!refused) throw Error('imported an unowned glow mesh')
 unowned.geometry.dispose()
 unowned.material.dispose()
 alien.dispose()
 window.vectorReady='ok'
} catch(e) {window.vectorReady=String(e.stack||e)}
`,
    'native-layer-lifetimes'
  )
})
