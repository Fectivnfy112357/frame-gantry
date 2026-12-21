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
import { DEPTH_REDUCTION_FRAGMENT, depthReductionSize } from './packages/engine/compiler/src/adapters/camera-depth-reduction.ts'
window.readWitness = () => {
  const width=25,height=22,x=3,y=4,w=11,h=10
  const values=new Float32Array(width*height).fill(1)
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++) values[j*width+i]=0
  values[(y+5)*width+x+7]=0.5
  values[(y+h-1)*width+x+w-1]=0.75
  const source=new T.DataTexture(values,width,height,T.RedFormat,T.FloatType)
  source.needsUpdate=true
  const renderer=new T.WebGLRenderer()
  const [tw,th]=depthReductionSize(w,h)
  const target=new T.WebGLRenderTarget(tw,th,{type:T.UnsignedByteType,depthBuffer:false})
  const scene=new T.Scene()
  const geometry=new T.PlaneGeometry(2,2)
  const material=new T.ShaderMaterial({
    uniforms:{sourceDepth:{value:source},addressedTexel:{value:new T.Vector2(x,y)},extent:{value:new T.Vector2(w,h)}},
    glslVersion:T.GLSL3,depthWrite:false,depthTest:false,blending:T.NoBlending,toneMapped:false,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.0,1.0);}',fragmentShader:DEPTH_REDUCTION_FRAGMENT
  })
  scene.add(new T.Mesh(geometry,material))
  try {
    renderer.setRenderTarget(target)
    renderer.render(scene,new T.OrthographicCamera(-1,1,1,-1,0,1))
    const data=new Uint8Array(tw*th*4)
    renderer.readRenderTargetPixels(target,0,0,tw,th,data)
    return { size:[tw,th], bytes:[...data], full4k:depthReductionSize(3840,2160) }
  } finally {
    target.dispose()
    source.dispose()
    material.dispose()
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
      size: [2, 2],
      bytes: [127, 255, 173, 97, 0, 0, 173, 97, 0, 0, 173, 97, 191, 255, 173, 97],
      full4k: [480, 270]
    })
  } finally {
    await browser.close()
  }
})
