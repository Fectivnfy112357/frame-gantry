import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { PNG } from 'pngjs'
import puppeteer from 'puppeteer-core'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'
import {
  lutToCube,
  parseLut,
  resolveGradeChain,
  sampleLutTrilinear
} from '../../packages/engine/compiler/src/color/grade.ts'
import { gradeFrameSequence } from '../../packages/engine/postprocess/src/grade.ts'
import { COLOR_VECTORS } from '../fixtures/color-pipeline/vectors.ts'

const OUT = process.env.COLOR_TEST_OUTPUT
const LUTS = join(process.cwd(), 'tests/fixtures/color-pipeline/luts')
const hashes = JSON.parse(readFileSync(join(LUTS, 'luts.json'), 'utf8')) as Record<string, { sha256: string }>
const chrome = process.env.HYPERFRAMES_BROWSER_PATH ?? findCaptureBrowser(process.env, homedir())
const opts = {
  skip: !chrome && 'no capture browser: set HYPERFRAMES_BROWSER_PATH or install the hyperframes chrome-headless-shell'
}

const PAGE = [
  "import * as T from 'three'",
  "import { installThreeRuntime } from './packages/engine/compiler/src/adapters/three-page.ts'",
  'window.THREE = T',
  'const tokens = {' +
    "'color.surface':'#000000','camera.fov':'45','camera.near':'0.1','camera.far':'100'," +
    "'material.roughness':'0.5','material.metalness':'0'," +
    "'light.key.intensity':'0','light.key.color':'#ffffff','light.fill.intensity':'0','light.fill.color':'#ffffff'," +
    "'light.ambient.intensity':'0','light.ambient.color':'#ffffff','light.shadow.softness':'0.5'," +
    "'post.bloom.threshold':'1','post.bloom.strength':'0','post.grain.amount':'0','post.vignette':'0'}",
  'function cfg(grade) { return { instancePath: "/color/grade", width: 64, height: 64, tokens: tokens, clearColor: "#000000",',
  '  camera: { fov: 45, near: 0.1, far: 100, position: [0, 0, 6], lookAt: [0, 0, 0] },',
  '  material: { roughness: 0.5, metalness: 0, clearcoat: null, transmission: null, ior: null },',
  '  light: { key: { intensity: 0, color: "#ffffff" }, fill: { intensity: 0, color: "#ffffff" }, ambient: { intensity: 0, color: "#ffffff" } },',
  '  shadows: { enabled: false, mapSize: 256, softness: 0.5 },',
  '  post: { enabled: true, bloom: { threshold: 1, strength: 0 }, grain: 0, vignette: 0, dof: null },',
  '  grade: grade } }',
  'function readCenter(host) {',
  "  const canvas = host.querySelector('canvas')",
  "  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')",
  '  const px = new Uint8Array(4)',
  '  gl.readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)',
  '  return [px[0], px[1], px[2], px[3]]',
  '}',
  'window.measureGrade = async function (cases) {',
  '  const runtime = installThreeRuntime(window)',
  '  const out = []',
  '  for (const c of cases) {',
  "    const host = document.createElement('div')",
  '    document.body.append(host)',
  '    const grade = c.grade ? { dim: c.grade.dim, entries: new Uint8Array(c.grade.entries) } : null',
  '    if (c.name === "display") {',
  '      let rejected=false; try { const direct = cfg(grade); direct.post.enabled=false; runtime.create(host, direct) }',
  '      catch(error) { rejected = String(error).includes("E_GRADE_SCENE_PASS"); }',
  '      if (!rejected || host.childNodes.length) throw Error("missing composite must not claim or allocate a grade pass")',
  '    }',
  '    const api = runtime.create(host, cfg(grade))',
  '    if (api.colorWrite()) throw Error("no render has yet applied a grade")',
  '    const mat = new T.MeshBasicMaterial({ color: new T.Color().setRGB(0, 0, 0, T.LinearSRGBColorSpace) })',
  '    api.scene.add(new T.Mesh(new T.PlaneGeometry(40, 40), mat))',
  '    for (const v of c.vectors) {',
  '      mat.color.setRGB(v[0], v[1], v[2], T.LinearSRGBColorSpace)',
  '      api.render(0)',
  '      out.push({ case: c.name, linear: v, px: readCenter(host), write: api.colorWrite() || null })',
  '    }',
  '    if (c.name === "display") host.style.cssText="position:absolute;left:80px;top:0"',
  '    else { api.dispose(); host.remove() }',
  '  }',
  '  return out',
  '}',
  'window.pipelineReady = true'
].join('\n')

test('CT 场景作用域调色只改场景层，全片 LUT 与三线性参考逐格对齐', opts, async () => {
  assert.ok(chrome, 'capture browser')
  const identity = parseLut(readFileSync(join(LUTS, 'identity-2.json'), 'utf8'), hashes['identity-2']!.sha256)
  const swap = parseLut(readFileSync(join(LUTS, 'swap-rg-2.json'), 'utf8'), hashes['swap-rg-2']!.sha256)
  const red = COLOR_VECTORS.find((v) => v.name === 'red-y1')!
  const gray = COLOR_VECTORS.find((v) => v.name === 'gray-y1')!
  const receipt = {
    id: '/color/grade/scene-lut',
    scope: 'scene',
    stage: 'composite-pass',
    colorSpaceAfter: 'srgb',
    applied: true
  }
  type Sample = { case: string; linear: number[]; px: number[]; write: typeof receipt | null }

  // 1) 真 Chrome：场景层 LUT 生效，恒等 LUT 不改像素，显示参考层（DOM）不被改
  const { outputFiles } = await build({
    stdin: { contents: PAGE, resolveDir: process.cwd() },
    bundle: true,
    write: false,
    platform: 'browser',
    logLevel: 'silent'
  })
  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--force-color-profile=srgb'
    ]
  })
  const captured = await (async (): Promise<{
    sceneRows: Sample[]
    domPixel: number[]
    scenePixel: number[]
  }> => {
    try {
      const page = await browser.newPage()
      await page.setViewport({ width: 160, height: 80, deviceScaleFactor: 1 })
      await page.setContent(
        '<body style="margin:0;background:#000"><div id="ui" style="position:absolute;left:0;top:0;width:160px;height:80px;background:#ff0000"></div></body>'
      )
      await page.addScriptTag({ content: outputFiles[0]!.text })
      await page.waitForFunction(() => Boolean((window as { pipelineReady?: boolean }).pipelineReady), {
        timeout: 10000
      })
      const scope = { kind: 'scene' } as const
      const picture = (order: number) => {
        const lut = resolveGradeChain([
          { lut: swap, scope, order },
          { lut: identity, scope, order: 1 - order }
        ]).scene!
        return { dim: lut.dim, entries: Array.from(lut.entries) }
      }
      const cases = [
        { name: 'none', grade: null, vectors: [red.linear, gray.linear] },
        {
          name: 'identity',
          grade: resolveGradeChain([{ lut: identity, scope, order: 0 }]).scene,
          vectors: [red.linear, gray.linear]
        },
        { name: 'adjust-first', grade: picture(0), vectors: [red.linear, gray.linear] },
        { name: 'display', grade: picture(1), vectors: [red.linear] }
      ]
      const sceneRows = (await page.evaluate(
        (cs) => (window as unknown as { measureGrade: (c: unknown) => Promise<unknown> }).measureGrade(cs),
        cases
      )) as Sample[]
      const shot = await page.screenshot({ type: 'png' })
      const png = PNG.sync.read(Buffer.from(shot))
      const pixel = (x: number, y: number) =>
        Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4))
      if (OUT) {
        mkdirSync(OUT, { recursive: true })
        writeFileSync(join(OUT, 'ct-qc-10-dom.png'), Buffer.from(shot))
      }
      return { sceneRows, domPixel: pixel(60, 60), scenePixel: pixel(112, 32) }
    } finally {
      await browser.close()
    }
  })()
  const { sceneRows, domPixel, scenePixel } = captured

  const at = (c: string) => sceneRows.filter((r) => r.case === c).map((r) => r.px)
  const [noLutRed, noLutGray] = at('none')
  const [idRed, idGray] = at('identity')
  const [swapRed] = at('adjust-first')
  assert.deepEqual(at('display')[0], swapRed, 'identity ordering must not change the layer pixels')
  assert.deepEqual(scenePixel, swapRed, 'actual graded scene and unchanged display reference coexist in the same frame')
  for (const row of sceneRows) assert.deepEqual(row.write, ['none', 'identity'].includes(row.case) ? null : receipt)
  assert.deepEqual(idRed!.slice(0, 3), noLutRed!.slice(0, 3), 'identity lut leaves the scene frame untouched')
  assert.deepEqual(idGray!.slice(0, 3), noLutGray!.slice(0, 3), 'identity lut leaves gray untouched')
  assert.deepEqual(swapRed!.slice(0, 3), [0, 234, 0], 'scene-scope swap-rg turns encoded red into green')
  // 显示参考层（DOM 红块）不受场景 LUT 影响
  assert.deepEqual(domPixel.slice(0, 3), [255, 0, 0], 'display reference layer is not graded by a scene-scope lut')

  // 2) 全片路径：ffmpeg lut3d 与 TS 三线性参考逐格对齐（容差 1 LSB）
  const base = join(OUT ?? join(process.cwd(), 'out/color-pipeline'), 'grade')
  const inDir = join(base, 'in')
  const outDir = join(base, 'out')
  mkdirSync(inDir, { recursive: true })
  const colors: Array<[number, number, number]> = [
    [255, 0, 0],
    [128, 64, 32],
    [10, 200, 30]
  ]
  colors.forEach((c, i) => {
    const png = new PNG({ width: 8, height: 8 })
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++) {
        const at2 = (y * 8 + x) * 4
        png.data[at2] = c[0]
        png.data[at2 + 1] = c[1]
        png.data[at2 + 2] = c[2]
        png.data[at2 + 3] = 255
      }
    writeFileSync(join(inDir, 'frame_' + String(i + 1).padStart(6, '0') + '.png'), PNG.sync.write(png))
  })
  const cubeFile = join(base, 'swap-rg-2.cube')
  writeFileSync(cubeFile, lutToCube(swap))
  await assert.rejects(
    () =>
      gradeFrameSequence({
        framesDir: inDir,
        outDir: join(base, 'refused'),
        fps: 30,
        cubeFile,
        includesDisplayReference: false
      }),
    /E_GRADE_FILM_UNDECLARED/
  )
  const graded = await gradeFrameSequence({
    framesDir: inDir,
    outDir,
    fps: 30,
    cubeFile,
    includesDisplayReference: true
  })
  assert.equal(graded.frames, 3, 'three frames survive the grade')
  const measured = colors.map((_, i) => {
    const png = PNG.sync.read(readFileSync(join(outDir, 'frame_' + String(i + 1).padStart(6, '0') + '.png')))
    return Array.from(png.data.subarray(0, 3))
  })
  const expected = colors.map((c) => sampleLutTrilinear(swap, c))
  let worst = 0
  for (let i = 0; i < colors.length; i++)
    for (let ch = 0; ch < 3; ch++) worst = Math.max(worst, Math.abs(measured[i]![ch]! - expected[i]![ch]!))
  assert.ok(worst <= 1, 'ffmpeg lut3d matches the trilinear reference within 1 LSB, worst=' + worst)
  if (OUT) {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(
      join(OUT, 'ct-qc-10.json'),
      JSON.stringify({ sceneRows, domPixel, film: { measured, expected, worst } }, null, 2)
    )
  }
})
