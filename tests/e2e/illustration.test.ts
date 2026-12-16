import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from '@framegantry/raster'
import { illustrate, compileAssembly, runAssembly, loadTheme, type IllustrationDesign } from '@framegantry/sdk'

function fixture(design: IllustrationDesign, source?: string) {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const area = join(root, 'out/e2e')
  mkdirSync(area, { recursive: true })
  const cwd = mkdtempSync(join(area, 'illustration-'))
  const component = join(cwd, 'components/hud/local-badge')
  mkdirSync(join(component, 'src'), { recursive: true })
  const manifest = JSON.parse(
    readFileSync(join(root, 'tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json'), 'utf8')
  )
  manifest.modality = 'pixi'
  manifest.capabilities.requiresPixi = true
  manifest.capabilities.requiresWebGL = true
  manifest.acceptance.colorDeviation.sampleRegions = []
  manifest.themeTokens.consumes = []
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(component, 'src/index.ts'),
    source ??
      'export default { mount(el, {authoring,pixi}) { authoring.solve.illustrate(pixi, ' +
        JSON.stringify(design) +
        ') },drawAt(){} }'
  )
  writeFileSync(
    join(cwd, 'assembly.json'),
    JSON.stringify({
      assemblyVersion: 'qpa/1.1.0',
      composition: {
        id: 'illustration',
        width: design.width,
        height: design.height,
        durationFrames: 1,
        fps: 24,
        seed: 1
      },
      theme: { base: 'dark-grid' },
      components: [{ path: 'figure', component: { id: manifest.id, version: manifest.version }, stage: 'pixi' }]
    })
  )
  return { cwd, root }
}

function checkFrame(design: IllustrationDesign) {
  const { cwd, root } = fixture(design)
  const child = spawnSync(
    process.execPath,
    [
      join(root, 'packages/sdk/cli/src/index.ts'),
      'render',
      '--assembly',
      'assembly.json',
      '--format',
      'png-sequence',
      '--out',
      'render'
    ],
    { cwd, encoding: 'utf8', timeout: 120000 }
  )
  assert.ifError(child.error)
  assert.equal(child.status, 12, child.stdout + child.stderr)
  const actual = decodePng(readFileSync(join(cwd, 'render/frames/frame_000001.png')))
  const expected = decodePng(illustrate(design))
  assert.equal(actual.width, design.width)
  assert.equal(actual.height, design.height)
  const rgba = expected.data
  assert.ok(
    actual.data.every((value, i) => value === rgba[i]),
    'browser frame differs from Node PNG at ' + cwd
  )
}
test('E2E-ILLUSTRATION-01 受控 Pixi 纹理经装配 CLI 输出的首帧与 SDK 静帧相同', () => {
  checkFrame({ background: '#e4e9ec', width: 272, height: 340, slots: { count: 14, band: 0.2, material: 'warning' } })
})
test('共面连杆和自适应采样经真实 Pixi 挂载保持 Node 像素', () => {
  checkFrame({
    background: '#e4e9ec',
    width: 384,
    height: 280,
    quality: 'adaptive',
    slots: {
      surfaceTilt: 12,
      linkages: [
        {
          id: 'beam',
          root: [0.35, 0.45],
          segments: [
            { id: 'a', angle: 0, length: 0.25 },
            { id: 'b', parent: 'a', angle: 68, length: 0.25 }
          ]
        }
      ],
      surfaceGroups: [
        { id: 'one', link: { chain: 'beam', segment: 'a' }, finish: 'relief' },
        { id: 'two', link: { chain: 'beam', segment: 'b', join: 'round' }, finish: 'relief' }
      ]
    }
  })
})
test('无检查预览拒绝中途绘制失败，保留发生错误的实例和帧号', async () => {
  const { cwd, root } = fixture(
    { slots: {}, width: 128, height: 128 },
    `export default {mount(){},drawAt(ctx){if(ctx.frameIndex===1)throw new Error("draw interrupted")}}`
  )
  const doc = JSON.parse(readFileSync(join(cwd, 'assembly.json'), 'utf8'))
  doc.composition.durationFrames = 3
  const themeId = doc.theme.base
  const scene = await compileAssembly(doc, {
    root: cwd,
    toolchainRoot: root,
    themeId,
    theme: loadTheme(cwd, themeId, root),
    outDir: join(cwd, 'render')
  })
  await assert.rejects(runAssembly(scene), {
    code: 'E_COMPONENT_DRAW',
    cause: {
      instance: 'figure',
      component: doc.components[0].component.id,
      frame: 1,
      localFrame: 1,
      code: null,
      message: 'draw interrupted'
    }
  })
})

test('无检查预览拒绝非法透明度的挂载失败，合法纯黑画面可读回', async () => {
  for (const opacity of [2, 1]) {
    const { cwd, root } = fixture(
      { slots: {}, width: 128, height: 128 },
      `export default {mount(el,{raster,pixi}){
        const width=128,height=128
        const {image}=raster.compositeTiled({width,height,background:'#000',layers:[{
          contour:[[0,0],[1,1],[0,1]],colors:['#000'],opacity:${opacity}
        }]},true)
        pixi.texture({width,height}).commit(image)
      },drawAt(){}}`
    )
    const doc = JSON.parse(readFileSync(join(cwd, 'assembly.json'), 'utf8'))
    const themeId = doc.theme.base
    const scene = await compileAssembly(doc, {
      root: cwd,
      toolchainRoot: root,
      themeId,
      theme: loadTheme(cwd, themeId, root),
      outDir: join(cwd, 'render')
    })
    if (opacity === 2) {
      await assert.rejects(runAssembly(scene), {
        code: 'E_COMPONENT_MOUNT',
        cause: {
          instance: 'figure',
          component: doc.components[0].component.id,
          code: 'E_RASTER_MATERIAL',
          message: 'E_RASTER_MATERIAL: opacity must fit within [0, 1]'
        }
      })
    } else {
      const result = await runAssembly(scene)
      assert.equal(result.frames, 1)
      const img = decodePng(readFileSync(join(result.framesDir!, 'frame_000001.png')))
      assert.ok(img.data.every((n, i) => n === (i % 4 === 3 ? 255 : 0)))
    }
  }
})
