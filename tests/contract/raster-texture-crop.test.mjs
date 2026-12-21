import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import test from 'node:test'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('browser raster crop uploads the right RGBA texels to a fresh Pixi texture', async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
import * as PIXI from 'pixi.js'
import {bindRasterPage} from './packages/engine/compiler/src/adapters/raster-page.ts'
import {installPixiRuntime} from './packages/engine/compiler/src/adapters/pixi-page.ts'

window.cropUpload = () => {
  if (document.createElement('canvas').getContext('webgl') !== null) throw Error('WebGL must remain disabled')
  class TextureOnlyApplication {
    stage = new PIXI.Container()
    ticker = {stop(){}}
    renderer = {}
    destroy() {this.stage.destroy()}
  }
  // Substitute the renderer only; the component-facing page APIs, Pixi texture
  // and sprite, ImageData and Canvas backing store are actual implementations.
  const rasterScope = bindRasterPage('pixel-atom')
  const raster = rasterScope.api
  const graphics = installPixiRuntime({
    document, console, ImageData, PIXI:{...PIXI, Application:TextureOnlyApplication}
  }).create(document.body, {
    width:4,height:3,instancePath:'pixel-atom',tokens:{},raster:{}
  }, rasterScope)
  const surface = graphics.texture({width:2,height:2})
  const sprite = graphics.stage.children[0]
  const canvas = sprite.texture.baseTexture.resource.source
  const version = sprite.texture.baseTexture.dirtyId
  const bytes = () => [...canvas.getContext('2d').getImageData(0,0,2,2).data]
  const original = raster.create(4,3,[35,17,97,255])
  raster.setPixel(original,1,1,[255,0,0,128])
  raster.setPixel(original,2,1,[0,255,0,255])
  raster.setPixel(original,1,2,[13,37,71,0])
  raster.setPixel(original,2,2,[0,0,255,128])
  let refusal
  try {surface.commit(raster.crop(original,{x:.25,y:1,w:2,h:2}))} catch (error) {refusal=error.code}
  const untouched = bytes()
  const notUploaded = sprite.texture.baseTexture.dirtyId === version
  const crop = raster.crop(original,{x:1,y:1,w:2,h:2})
  const firstRaster = [...raster.bytes(crop)]
  surface.commit(crop)
  const firstUpload = bytes()
  const uploaded = sprite.texture.baseTexture.dirtyId > version
  surface.dispose()
  const released = canvas.width===0 && canvas.height===0 && graphics.stage.children.length===0
  graphics.dispose()
  return {refusal,untouched,notUploaded,firstRaster,firstUpload,uploaded,released}
}
`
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
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-webgl', '--force-color-profile=srgb']
  })
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: outputFiles[0].text, type: 'module' })
    assert.deepEqual(await page.evaluate(() => window.cropUpload()), {
      refusal: 'E_RASTER_RECT',
      untouched: Array(16).fill(0),
      notUploaded: true,
      firstRaster: [255, 0, 0, 128, 0, 255, 0, 255, 13, 37, 71, 0, 0, 0, 255, 128],
      // The canvas can canonicalize transparent RGB; alpha and visible
      // straight colors are preserved by the existing uploader.
      firstUpload: [255, 0, 0, 128, 0, 255, 0, 255, 0, 0, 0, 0, 0, 0, 255, 128],
      uploaded: true,
      released: true
    })
  } finally {
    await browser.close()
  }
})
