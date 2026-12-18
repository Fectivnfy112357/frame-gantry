import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { test } from 'node:test'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('实际 GPU 泛光只读自发光，明亮非发光不出光晕，真实深度与透明遮挡保持有效', async () => {
  const chrome = findCaptureBrowser(process.env, homedir())
  assert.ok(chrome)
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
import * as T from 'three'
import {installThreeRuntime} from './packages/engine/compiler/src/adapters/three-page.ts'
window.readEmission=(strength)=>{
  const cfg={instancePath:'studio',width:128,height:96,material:{},camera:{position:[0,0,5],lookAt:[0,0,0],fov:45,near:0.1,far:100},shadows:{enabled:false},clearColor:'#000000',post:{enabled:true,bloom:{threshold:.20,strength},vignette:0,grain:0,dof:null}}
  const container=document.createElement('div')
  container.style.cssText='position:absolute;left:0;top:0;width:128px;height:96px'
  document.body.append(container)
  const api=installThreeRuntime({document,console,THREE:T}).create(container,cfg)
  const caption=document.createElement('span')
  caption.id='bloom-caption'
  caption.style.cssText='position:absolute;left:130px;top:37px;width:54px;height:24px;font:bold 16px/24px monospace;color:#dfbd70;background:#212131;z-index:2'
  caption.textContent='HUD'
  container.append(caption)
  const ordinary=new T.Mesh(new T.PlaneGeometry(.55,.85),new T.MeshBasicMaterial({color:new T.Color().setRGB(9,9,9)}))
  const emissionColor=new T.Color().setRGB(1,.7,.4)
  const source=new T.Mesh(new T.PlaneGeometry(.55,.85),new T.MeshStandardMaterial({color:0,emissive:emissionColor,emissiveIntensity:8}))
  const blockerGeometry=new T.PlaneGeometry(.9,1.3)
  const block=new T.Mesh(blockerGeometry,new T.MeshBasicMaterial({color:0}))
  const veil=new T.Mesh(blockerGeometry,new T.MeshBasicMaterial({color:0,transparent:true,opacity:.5,depthWrite:false}))
  ordinary.position.x=1.15
  source.position.x=-1.15
  block.position.set(-1.05,0,.45)
  veil.position.copy(block.position)
  api.scene.add(source,ordinary,block,veil)
  const r=api.renderer,g=r.getContext()
  const bytes=new Uint8Array(128*96*4)
  const impressions=[]
  let actual=[]
  const draw=r.render.bind(r)
  r.render=(s,c)=>{actual.push(r.getRenderTarget()?.width||0); draw(s,c)}
  const emissionMaterial=source.material
  const nonSource=new T.MeshBasicMaterial({color:0})
  function sample(frame, intensity, mode, selection='regular') {
    emissionMaterial.emissiveIntensity=intensity
    block.visible=mode==='opaque'
    veil.visible=mode==='veil'
    source.layers.set(selection==='off-layer' ? 2 : 0)
    source.geometry.setDrawRange(0,selection==='empty' ? 0 : Infinity)
    source.geometry.clearGroups()
    const grouped=selection==='unused-material' || selection==='used-material'
    source.material=grouped ? [nonSource,emissionMaterial] : emissionMaterial
    if(grouped) source.geometry.addGroup(0,6,selection==='used-material' ? 1 : 0)
    actual=[]
    api.render(frame,frame,24)
    g.readPixels(0,0,128,96,g.RGBA,g.UNSIGNED_BYTE,bytes)
    function sum(x0,x1,y0,y1) {
      let red=0
      for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++) red+=bytes[(y*128+x)*4]
      return red
    }
    impressions.push({
      source:sum(34,40,43,53),
      sourceHalo:sum(24,30,42,54),
      bright:sum(88,94,43,53),
      brightHalo:sum(99,106,42,54),
      actual:[...actual]
    })
  }
  sample(3,4,'none'); sample(1,0,'none'); sample(4,4,'opaque'); sample(5,4,'veil'); sample(3,4,'none')
  sample(6,4,'none','unused-material'); sample(7,4,'none','off-layer')
  sample(8,4,'none','empty'); sample(9,4,'none','used-material')
  window.disposeEmission=()=>{api.dispose();container.remove()}
  return impressions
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
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (event) => {
      if (event.type() === 'error') errors.push(event.text())
    })
    await page.addScriptTag({ content: outputFiles[0].text })
    const captureCaption = () => page.screenshot({ clip: { x: 130, y: 37, width: 54, height: 24 } })
    const off = await page.evaluate(() => window.readEmission(0))
    const captionOff = await captureCaption()
    await page.evaluate(() => {
      document.querySelector('#bloom-caption').textContent = ''
    })
    const captionBlank = await captureCaption()
    assert.notDeepEqual(captionOff, captionBlank, 'the neighboring layer actually paints glyphs')
    await page.evaluate(() => window.disposeEmission())
    const [open, dark, hidden, translucent, seek, unused, excluded, empty, group] = await page.evaluate(() =>
      window.readEmission(1)
    )
    assert.deepEqual(await captureCaption(), captionOff, 'bloom does not change any neighboring text pixel')
    await page.evaluate(() => window.disposeEmission())
    assert.deepEqual(errors, [])
    assert.ok(off[0].source > 0 && off[0].bright > 0)
    assert.ok(open.sourceHalo > off[0].sourceHalo, JSON.stringify({ off, open, dark, hidden, translucent }))
    assert.deepEqual(open, seek)
    assert.equal(open.bright, off[0].bright)
    assert.equal(open.brightHalo, off[0].brightHalo)
    assert.deepEqual(dark, off[1])
    assert.equal(hidden.sourceHalo, off[2].sourceHalo)
    assert.ok(
      off[3].source > off[2].source && off[3].source < off[0].source,
      'the actual main image test fixture must pass part of the emission through the veil'
    )
    assert.ok(translucent.sourceHalo > off[3].sourceHalo, JSON.stringify({ off, open, translucent }))
    assert.ok(translucent.sourceHalo < open.sourceHalo)
    assert.deepEqual(open.actual, [128, 64, 64, 64, 0])
    assert.deepEqual(dark.actual, [128, 0])
    for (const [index, sample] of [unused, excluded, empty].entries()) assert.deepEqual(sample, off[index + 5])
    assert.deepEqual(group, open, 'the actually painted emissive material group still lights the scene')
  } finally {
    await browser.close()
  }
})
