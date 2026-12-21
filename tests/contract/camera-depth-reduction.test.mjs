import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import test from 'node:test'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('depth readback reduces exact off-origin rectangles without sampling beyond partial tiles', async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
import * as T from 'three'
import { ownDepthReduction, depthReductionSize } from './packages/engine/compiler/src/adapters/camera-depth-reduction.ts'
window.readWitness = () => {
  const width=25,height=22,x=3,y=4,w=11,h=10
  const values=new Float32Array(width*height).fill(1)
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++) values[j*width+i]=0
  values[(y+5)*width+x+7]=0.5
  values[(y+h-1)*width+x+w-1]=0.75
  const source=new T.DataTexture(values,width,height,T.RedFormat,T.FloatType)
  source.needsUpdate=true
  const renderer=new T.WebGLRenderer()
  const outer=new T.WebGLRenderTarget(4,4)
  const geometry=new T.PlaneGeometry(2,2)
  const camera=new T.OrthographicCamera(-1,1,1,-1,0,1)
  const owned=new Set()
  let disposed=0
  const original=renderer.setRenderTarget.bind(renderer)
  renderer.setRenderTarget=(target,...args)=>{
    if(target&&target!==outer&&!owned.has(target)){
      owned.add(target)
      target.addEventListener('dispose',()=>disposed++)
    }
    return original(target,...args)
  }
  const reduction=ownDepthReduction(T,renderer,geometry,camera)
  renderer.setClearColor(0x123456,0.37)
  renderer.setRenderTarget(outer)
  try {
    const first=reduction.read(source,x,y,w,h)
    const small=reduction.read(source,x,y,1,1)
    const render=renderer.render
    renderer.render=()=>{}
    const cancelled=reduction.read(source,x,y,w,h)
    renderer.render=render
    const recovered=reduction.read(source,x,y,w,h)
    const reused=owned.size
    const whole=reduction.read(source,0,0,width,height)
    const resize=disposed
    reduction.dispose()
    const retired=reduction.read(source,x,y,w,h)
    return {
      first,small,cancelled,recovered,whole,reused,allocated:owned.size,resize,disposed,retired,
      sameTarget:renderer.getRenderTarget()===outer,
      clearColor:renderer.getClearColor(new T.Color()).getHex(),clearAlpha:renderer.getClearAlpha(),autoClear:renderer.autoClear,
      full4k:depthReductionSize(3840,2160)
    }
  } finally {
    reduction.dispose()
    outer.dispose()
    source.dispose()
    geometry.dispose()
    renderer.dispose()
  }
}`
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm'
  })
  const chrome = findCaptureBrowser(process.env, homedir())
  assert.ok(chrome)
  const browser = await puppeteer.launch({
    executablePath: chrome,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-angle=swiftshader']
  })
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: outputFiles[0].text, type: 'module' })
    await page.waitForFunction(() => typeof window.readWitness === 'function')
    assert.deepEqual(await page.evaluate(() => window.readWitness()), {
      first: 49151,
      small: 0,
      cancelled: null,
      recovered: 49151,
      whole: 65535,
      reused: 1,
      allocated: 1,
      resize: 1,
      disposed: 2,
      retired: null,
      sameTarget: true,
      clearColor: 0x123456,
      clearAlpha: 0.37,
      autoClear: true,
      full4k: [480, 270]
    })
  } finally {
    await browser.close()
  }
})
