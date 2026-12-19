import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { test } from 'node:test'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('真实水面倒影跟随场景移动、隐藏、入水与倒序定位，镜像绘制失败后恢复原状态', async () => {
  const chrome = findCaptureBrowser(process.env, homedir())
  assert.ok(chrome)
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
 import * as T from 'three'
 import {installThreeRuntime} from './packages/engine/compiler/src/adapters/three-page.ts'
 import {createSceneDoc} from './packages/engine/scene3d/src/scene-doc.ts'
 window.runReflectionLeases=()=>{
  const runtime=installThreeRuntime({document,console,THREE:T})
  function make(instancePath){
    const cfg={instancePath,width:80,height:60,material:{},camera:{position:[0,3,7],lookAt:[0,0,0],fov:50,near:.1,far:100},shadows:{enabled:false},clearColor:'#000000',post:{enabled:false,bloom:{threshold:1,strength:0},vignette:0,grain:0,dof:null}}
    const api=runtime.create(document.body,cfg)
    const plane=new T.Mesh(new T.PlaneGeometry(8,8).rotateX(-Math.PI/2),new T.MeshBasicMaterial())
    api.scene.add(plane)
    api.planarReflection({id:'shared',surface:plane,normal:[0,1,0]})
    const renderer=api.renderer,gl=renderer.getContext()
    let targets=[],allocations=0
    const create=gl.createFramebuffer.bind(gl),draw=renderer.render.bind(renderer)
    gl.createFramebuffer=()=>{ allocations++; return create() }
    renderer.render=(scene,camera)=>{
      if(camera!==api.camera) targets.push(renderer.getRenderTarget()?.texture.uuid)
      draw(scene,camera)
    }
    function consumer(x){
      const material=api.shader({fragment:'uniform sampler2D uMirrorColor; void main() { gl_FragColor = texture2D(uMirrorColor, vec2(0.5)); }',uniforms:{uMirrorColor:{source:'pass.color',pass:'shared',type:'sampler2D'}}})
      const mesh=new T.Mesh(new T.PlaneGeometry(.5,.5),material)
      mesh.position.set(x,1,0)
      api.scene.add(mesh)
      return ()=>{api.scene.remove(mesh);material.dispose();mesh.geometry.dispose()}
    }
    function sample(frame){
      targets=[]
      const before=allocations
      api.lockView()
      api.render(frame)
      return {targets, allocations:allocations-before}
    }
    return {consumer,sample,dispose:()=>api.dispose()}
  }
  const a=make('mirror-a'),b=make('mirror-b')
  const noReader=a.sample(0)
  const a1=a.consumer(-1),a2=a.consumer(1),b1=b.consumer(0)
  const both=a.sample(1),separate=b.sample(1)
  a1()
  const remaining=a.sample(2)
  a2()
  const noReaderAgain=a.sample(3)
  a.dispose()
  const survivingInstance=b.sample(4)
  b1()
  b.dispose()
  return {noReader,both,separate,remaining,noReaderAgain,survivingInstance}
 }
 window.runReflection=(enabled)=>{
  const cfg={instancePath:'pool',width:144,height:120,material:{},camera:{position:[0,3,7],lookAt:[0,0,0],fov:50,near:0.1,far:100},shadows:{enabled:false},clearColor:'#000000',post:{enabled,bloom:{threshold:1,strength:0},vignette:0,grain:0,dof:null}}
  const api=installThreeRuntime({document,console,THREE:T}).create(document.body,cfg)
  const model=createSceneDoc({THREE:T,graphics:api,resolveToken:k=>k.includes('intensity')?0:'#000000'})
  const contact=new T.Object3D()
  api.scene.add(contact)
  api.entityGroup({id:'contacts',entities:[{id:'orb',object:contact}]})
  const built=model.build({terrain:null,water:{angularSpeed:1.44,level:0,size:[18,18],segments:128,amplitude:0,color:'color.accent',reflection:{kind:'planar',id:'water'}},camera:{type:'fixed',position:[0,3,7],lookAt:[0,0,0],fov:50},sky:{kind:'gradient',zenith:'color.surface',horizon:'color.muted',sun:{elevation:30,azimuth:20}},entities:[],lights:[],timeline:{durationFrames:5}},{interactionGroup:'contacts',clock:{fps:24,projectSeconds:0,instanceStartFrame:0,localFrame:0,validFrames:5}})
  api.scene.add(built.root)
  const mast=new T.Mesh(new T.BoxGeometry(1,2,1),new T.MeshBasicMaterial({color:0xff0000}))
  api.scene.add(mast)
  const renderer=api.renderer
  const gl=renderer.getContext()
  const draw=renderer.render.bind(renderer)
  let stages=[]
  renderer.render=(s,c)=>{
    const target=renderer.getRenderTarget()
    stages.push({view:c===api.camera?'main':c.isOrthographicCamera?'composite':'mirror',target:target?.texture.uuid})
    draw(s,c)
  }
  const buf=new Uint8Array(144*120*4)
  function sample(frame,x,y,visible,contactY=2){
    contact.position.set(x+.55,contactY,.76)
    stages=[]
    mast.position.set(x,y,0)
    mast.visible=visible
    api.render(frame)
    gl.readPixels(0,0,144,120,gl.RGBA,gl.UNSIGNED_BYTE,buf)
    let total=0,sum=0
    for(let i=0;i<144*50;i++){
      if(buf[i*4]>buf[i*4+1]+20){total++;sum+=i%144}
    }
    let hash=0
    for(const byte of buf)hash=(Math.imul(hash,31)+byte)>>>0
    return {total,sum,hash,stages:[...stages]}
  }
  const results=[sample(1,-1.5,1,true),sample(2,1.5,1,true),sample(3,1.5,1,false),sample(4,1.5,-1.2,true),sample(1,-1.5,1,true)]
  const ripple=sample(1,-1.5,1,true,0)
  const shore=sample(1,-1.5,1,true,1)
  let failure=''
  mast.onBeforeRender=()=>{throw Error('mirror error')}
  try{api.render(0)}catch(e){failure=e.message}
  const restored=built.water.mesh.visible && renderer.getRenderTarget()===null
  mast.onBeforeRender=()=>{}
  built.water.mesh.material.dispose()
  built.water.mesh.visible=false
  const afterRelease=sample(1,-1.5,1,true)
  api.dispose()
  return {results,failure,restored,ripple,shore,afterRelease}
 }
 `
    },
    bundle: true,
    write: false,
    platform: 'browser'
  })
  const browser = await puppeteer.launch({
    executablePath: chrome,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  })
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: outputFiles[0].text })
    const leases = await page.evaluate(() => window.runReflectionLeases())
    assert.deepEqual(leases.noReader, { targets: [], allocations: 0 })
    assert.equal(leases.both.targets.length, 1)
    assert.ok(leases.both.targets[0] && leases.both.allocations > 0)
    assert.equal(leases.separate.targets.length, 1)
    assert.notEqual(leases.separate.targets[0], leases.both.targets[0])
    assert.deepEqual(leases.remaining, { targets: leases.both.targets, allocations: 0 })
    assert.deepEqual(leases.noReaderAgain, { targets: [], allocations: 0 })
    assert.deepEqual(leases.survivingInstance, { targets: leases.separate.targets, allocations: 0 })
    for (const enabled of [false, true]) {
      const { results, failure, restored, ripple, shore, afterRelease } = await page.evaluate(
        (on) => window.runReflection(on),
        enabled
      )
      const [left, right, hidden, under, repeat] = results
      assert.ok(left.total > 50 && right.total > 50, JSON.stringify(results))
      assert.ok(left.sum / left.total < 72 && right.sum / right.total > 72)
      assert.deepEqual(repeat, left)
      assert.deepEqual(shore, left)
      assert.notEqual(ripple.hash, left.hash)
      const views = enabled ? ['main', 'composite'] : ['main']
      assert.deepEqual(
        left.stages.map((s) => s.view),
        ['mirror', ...views]
      )
      assert.deepEqual(
        afterRelease.stages.map((s) => s.view),
        views
      )
      assert.notEqual(left.stages[0].target, left.stages[1].target)
      assert.equal(hidden.total, 0)
      assert.equal(under.total, 0)
      assert.equal(failure, 'mirror error')
      assert.ok(restored)
    }
  } finally {
    await browser.close()
  }
})
