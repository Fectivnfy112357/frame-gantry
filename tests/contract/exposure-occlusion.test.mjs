import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact } from '@framegantry/sdk'

async function renderScene(mode = 'opaque', exposure = true, partition) {
  const root = process.cwd()
  const toolchainRoot = process.env.FRAMEGANTRY_OCCLUSION_TOOLCHAIN ?? root
  mkdirSync('out', { recursive: true })
  const project = mkdtempSync(resolve('out', 'exposure-occlusion-'))
  const componentDir = join(project, 'components/hud/occlusion-samples')
  mkdirSync(join(componentDir, 'src'), { recursive: true })
  const manifest = JSON.parse(
    readFileSync('tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json', 'utf8')
  )
  manifest.id = 'hud.occlusion-samples'
  manifest.inputs = []
  manifest.themeTokens.consumes = [
    'color.surface',
    'color.text',
    'color.accent',
    'color.success',
    'color.danger',
    'color.muted'
  ]
  manifest.acceptance.colorDeviation.sampleRegions = []
  writeFileSync(join(componentDir, 'manifest.json'), JSON.stringify(manifest))
  const subtitleMode = mode.startsWith('subtitle-')
  const multiMode = mode.startsWith('gpu-multiple')
  const gpuMode = mode.startsWith('gpu-') || subtitleMode
  const glyphMode = mode.startsWith('glyph') || mode === 'gpu-mixed'
  const font = glyphMode ? readFileSync('tests/fixtures/fonts/typography-regular.ttf') : null
  writeFileSync(
    join(componentDir, 'src/index.ts'),
    `export default {
      mount(el, { dom, authoring }) {
        ${multiMode ? "dom.box({id:'moving', x:40, y:1, w:6, h:4, background:'color.text', opacity:0.5}); return" : ''}
        dom.box({ id: 'screen', x: 32, y: 0, w: 32, h: 64, background: '${gpuMode ? 'color.muted' : 'color.surface'}' })
        dom.box({ id: 'late', x: 64, y: 0, w: 32, h: 64, background: 'color.text' })
        ${
          mode === 'ordered'
            ? `dom.box({ id: 'red', x: -3, y: 32, w: 70, h: 32, background: 'color.danger', opacity: 0.5 })
        dom.box({ id: 'green', x: -1, y: 32, w: 70, h: 32, background: 'color.success', opacity: 0.5 })
        dom.box({ id: 'blue', x: -2, y: 32, w: 70, h: 32, background: 'color.accent', opacity: 0.5 })`
            : ''
        }
        ${mode === 'unknown' ? `dom.text({ id: 'glyph', text: 'anti-alias', x: 1, y: 5, w: 60, h: 40, color: 'color.text' })` : ''}
        ${
          mode === 'svg' || mode === 'svg-stroke'
            ? `dom.tree({tag:'svg',style:{x:0,y:0,w:96,h:64},attrs:{viewBox:'0 0 96 64'},children:[
          {tag:'path',attrs:{d:'M8.5 8H24V24H8.5Z M12 12H16V16H12Z',fill:'color.surface',fillRule:'evenodd'},style:{opacity:.5}},
          {tag:'circle',attrs:{cx:30,cy:16,r:4,fill:'color.surface'${mode === 'svg-stroke' ? ",stroke:'color.text',strokeWidth:1" : ''}},style:{opacity:.5}},
          {tag:'path',id:'shift',attrs:{d:'M70 8H75V24H70Z',fill:'color.danger'},style:{opacity:.5}}
        ]})`
            : ''
        }
        ${
          glyphMode
            ? `
        const { outlines } = authoring.solve.typography({
          font: {id:'fixture', digest:'${createHash('sha256').update(font).digest('hex')}', data:Uint8Array.from(atob('${font.toString('base64')}'), (c) => c.charCodeAt(0))},
          text:'O', fontSize:28, maxAdvance:90, contourTolerance:.1
        })
        const atoms = [[0,0],[39,20]].flatMap(([x,y]) => outlines.map(({contours}) => ({
          kind:'path', closed:true, fill:{kind:'solid',token:'color.danger'},
          contours:contours.map(({points}) => points.map(([px,py]) => [px+x,py+y]))
        })))
        dom.vectorLayer({width:96,height:64,atoms${mode === 'glyph-mask' ? ', mask:[atoms[0]]' : ''}})
        `
            : ''
        }
        ${mode === 'svg-css-alpha' ? `dom.tree({tag:'svg',style:{x:0,y:0,w:96,h:64},attrs:{viewBox:'0 0 96 64'},children:[{tag:'path',attrs:{d:'M4 4H16V16H4Z',fill:'color.danger'}}]})` : ''}
        ${mode === 'unowned-vector' ? `dom.tree({tag:'div',style:{x:0,y:0},children:[{tag:'svg',style:{x:0,y:0,w:96,h:64},attrs:{viewBox:'0 0 96 64'},children:[{tag:'path',attrs:{d:'M4 4H16V16H4Z',fill:'color.surface'}}]}]})` : ''}
        ${mode === 'scrollbar' ? `dom.box({ id: 'scroll', x: 5, y: 8, w: 40, h: 32, background: 'color.surface', overflow: 'scroll' })` : ''}
      },
      drawAt(ctx) {
        const early = ctx.frameIndex < 1
        ${multiMode ? "ctx.dom.get('moving').set({x:early?40:48}); return" : ''}
        ctx.fill(${mode === 'opaque' ? "early ? 'color.text' : 'color.surface'" : "'color.text'"})
        ctx.dom.get('late').set({ background: early ? 'color.surface' : 'color.text' })
        ctx.dom.get('screen').set({ opacity: ${mode === 'opaque' ? 'early ? 1 : 0' : '0.5'} })
        ${mode === 'svg' ? `ctx.dom.get('shift').set({attrs:{d:early?'M70 8H75V24H70Z':'M80 8H85V24H80Z'}})` : ''}
      }
    }`
  )
  if (multiMode) {
    for (const [name, rgb] of [
      ['a', '0xff0000'],
      ['b', '0x0000ff']
    ]) {
      const orbit = join(toolchainRoot, 'components/shots/orbit')
      const component = join(project, 'components/shots/exposure-view-' + name)
      mkdirSync(join(component, 'src'), { recursive: true })
      const model = JSON.parse(readFileSync(join(orbit, 'manifest.json'), 'utf8'))
      model.id = 'shot.exposure-view-' + name
      writeFileSync(join(component, 'manifest.json'), JSON.stringify(model))
      const source = readFileSync(join(orbit, 'src/index.ts'), 'utf8')
      const needle = "light('ambient')"
      assert.ok(source.includes(needle))
      // Give each real GPU a stable, independently distinguishable matte. The
      // stock moving ground/lighting would contaminate pixels used by the alpha oracle.
      let changed = source
        .replace(needle, needle + '; scene.background=new three.Color(' + rgb + ')')
        .replace('body.castShadow = true', 'body.scale.setScalar(0.1); body.castShadow = true')
        .replace('scene.add(ground)', '')
        .replace('scene.add(ring)', '')
        .replace('const t = ((ctx.clock.localFrame / ctx.clock.fps) % 2) / 2', 'const t = 0')
      if (mode === 'gpu-multiple-blend' && name === 'b')
        changed = changed.replace(
          'body.castShadow = true',
          'body.material.transparent=true; body.material.opacity=.5; body.castShadow=true'
        )
      writeFileSync(join(component, 'src/index.ts'), changed)
    }
  }
  if (mode === 'gpu-blend') {
    const orbit = join(toolchainRoot, 'components/shots/orbit')
    const blend = join(project, 'components/shots/exposure-blend')
    mkdirSync(join(blend, 'src'), { recursive: true })
    const model = JSON.parse(readFileSync(join(orbit, 'manifest.json'), 'utf8'))
    model.id = 'shot.exposure-blend'
    writeFileSync(join(blend, 'manifest.json'), JSON.stringify(model))
    const source = readFileSync(join(orbit, 'src/index.ts'), 'utf8')
    const needle = 'body.castShadow = true'
    assert.ok(source.includes(needle))
    writeFileSync(
      join(blend, 'src/index.ts'),
      source.replace(needle, 'body.material.transparent=true; body.material.opacity=.5; ' + needle)
    )
  }
  const gradeMode = mode === 'subtitle-grade'
  if (gradeMode) {
    const orbit = join(toolchainRoot, 'components/shots/orbit')
    const grade = join(project, 'components/shots/exposure-grade')
    mkdirSync(join(grade, 'src'), { recursive: true })
    const model = JSON.parse(readFileSync(join(orbit, 'manifest.json'), 'utf8'))
    model.id = 'shot.exposure-grade'
    const lut = JSON.stringify({
      lutVersion: 'fglut/1.1.0',
      id: 'grade.scene-red',
      version: '1.0.0',
      scope: 'scene',
      domain: 'srgb',
      range: 'full',
      dim: 2,
      entries: Array.from({ length: 8 }, () => [255, 0, 0]).flat()
    })
    model.assets.push({
      path: 'grade.json',
      sha256: createHash('sha256').update(lut).digest('hex'),
      bytes: Buffer.byteLength(lut),
      required: true,
      kind: 'other'
    })
    writeFileSync(join(grade, 'manifest.json'), JSON.stringify(model))
    writeFileSync(join(grade, 'grade.json'), lut)
    writeFileSync(join(grade, 'src/index.ts'), readFileSync(join(orbit, 'src/index.ts')))
  }
  if (subtitleMode) {
    const captions = join(project, 'components/hud/exposure-captions')
    mkdirSync(join(captions, 'src'), { recursive: true })
    writeFileSync(join(captions, 'manifest.json'), JSON.stringify({ ...manifest, id: 'hud.exposure-captions' }))
    const fontBytes = readFileSync('tests/fixtures/fonts/typography-regular.ttf')
    writeFileSync(
      join(captions, 'src/index.ts'),
      `export default {
      mount(el,{dom,authoring}) {
        const {outlines} = authoring.solve.typography({
          font:{id:'fixture',digest:'${createHash('sha256').update(fontBytes).digest('hex')}',
            data:Uint8Array.from(atob('${fontBytes.toString('base64')}'), c=>c.charCodeAt(0))},
          text:'O',fontSize:28,maxAdvance:90,contourTolerance:.1
        })
        const atoms=outlines.map(({contours})=>({kind:'path',closed:true,fill:{kind:'solid',token:'color.accent'},
          contours:contours.map(({points})=>points.map(([x,y])=>[x,y]))}))
        dom.vectorLayer({width:96,height:64,atoms})
        dom.box({id:'cue',x:0,y:32,w:16,h:12,background:'color.success'})
      },
      drawAt(ctx) {
        ${mode === 'subtitle-fill' ? "ctx.fill('color.text')" : ''}
        ctx.dom.get('cue').set({x:ctx.frameIndex < 1 ? 25 : ctx.frameIndex > 1 ? 65 : 45})
      }
    }`
    )
  }
  const themeId = gpuMode ? 'light-editorial' : 'dark-grid'
  const theme = loadTheme(root, themeId, toolchainRoot)
  assert.ok(theme)
  theme.semantic['color.surface'] = gpuMode ? '#ffffff' : '#000000'
  theme.semantic['color.muted'] = '#000000'
  theme.semantic['color.text'] = '#ffffff'
  theme.semantic['color.danger'] = glyphMode ? '#00000080' : '#ff0000'
  theme.semantic['color.success'] = '#00ff00'
  theme.semantic['color.accent'] = '#0000ff'
  if (multiMode)
    for (const key of ['post.grain.amount', 'post.vignette', 'post.bloom.strength', 'post.dof.aperture'])
      theme.semantic[key] = '0'
  // Exercise CSS that the assembled page really receives, not a post-compile
  // edit that would be rejected by the artifact provenance guard.
  if (mode === 'paint-clip')
    theme.semantic['color.surface'] =
      '#000000;} #__inst_0 > div {background-clip:content-box;padding:8px;box-sizing:border-box} :root{--fixture:0'
  if (mode === 'collapsed')
    theme.semantic['color.surface'] = '#000000;} #__inst_0 > div:first-child {visibility:collapse} :root{--fixture:0'
  if (mode === 'ancestor-clip')
    theme.semantic['color.surface'] =
      '#000000;} #__root {width:48px!important;overflow:hidden!important} :root{--fixture:0'
  if (mode === 'svg-css-alpha') theme.semantic['color.danger'] = 'rgba(0,0,0,0.5)'
  if (mode === 'glyph-css')
    theme.semantic['color.surface'] = '#000000;} #__inst_0 svg path {fill:rgba(0,0,0,0.5)} :root{--fixture:0'
  if (mode === 'gpu-layout')
    theme.semantic['color.muted'] = '#000000;} canvas[data-instance="gpu"]{transform:scale(.5)} :root{--fixture:0'
  const scene = {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: 'exposure-occlusion',
      width: 96,
      height: 64,
      durationFrames: partition ? 4 : 3,
      fps: 24,
      seed: 1
    },
    theme: { base: themeId },
    components: [
      ...(subtitleMode && mode !== 'subtitle-base'
        ? [{ path: 'caption', stage: 'dom', component: { id: 'hud.exposure-captions', version: manifest.version } }]
        : []),
      ...(gpuMode && !multiMode
        ? [
            {
              path: 'gpu',
              stage: 'three',
              component: {
                id: gradeMode ? 'shot.exposure-grade' : mode === 'gpu-blend' ? 'shot.exposure-blend' : 'shot.orbit',
                version: '1.0.0'
              }
            }
          ]
        : []),
      ...(multiMode
        ? (mode === 'gpu-multiple-swap' ? ['b', 'a'] : ['a', 'b']).map((name) => ({
            path: 'viewport-' + name,
            stage: 'three',
            rect: { x: name === 'a' ? 0 : 36, y: 0, w: 60, h: 64 },
            component: { id: 'shot.exposure-view-' + name, version: '1.0.0' }
          }))
        : []),
      ...(!gpuMode || mode === 'gpu-mixed' || multiMode
        ? [
            {
              path: 'shapes',
              stage: 'dom',
              component: { id: manifest.id, version: manifest.version },
              ...(mode === 'ordered' ? { rect: { x: 0, y: 0, w: 67, h: 64 } } : {})
            }
          ]
        : [])
    ]
  }
  const outDir = join(project, 'render')
  const framesDir = join(outDir, 'frames')
  const { artifact, plan } = await compileAssembly(scene, {
    root: project,
    outDir,
    subframe: exposure,
    ...(subtitleMode && mode !== 'subtitle-base' && exposure
      ? {
          displayReferenceInstances: [mode === 'subtitle-gpu' ? 'gpu' : 'caption']
        }
      : {}),
    themeId,
    theme,
    toolchainRoot
  })
  const runRender = (resume = false, override = null, runOptions = {}) =>
    renderArtifact(artifact, plan, {
      root,
      outDir,
      framesDir,
      workers: 1,
      envDrift: false,
      argv: buildHyperframesArgv({
        compositionFile: artifact.entry,
        outDir: framesDir,
        fps: 24,
        compositionWidth: 96,
        compositionHeight: 64,
        workers: 1,
        envDrift: false
      }),
      segments: partition ?? [{ index: 0, start: 1, end: 1, frames: 1 }],
      resume,
      ...runOptions,
      ...(exposure
        ? { exposure: { samples: 2, shutter: 1, authorized: true, shot: { start: 0, end: 3 }, ...override } }
        : {})
    })
  const render = await runRender()
  if (partition) return { render, runRender }
  assert.equal(render.first.exitCode, 0)
  assert.equal(render.finalFrames.count, 1)
  if (exposure) assert.deepEqual(render.exposure?.plans[0]?.times, [0.75, 1.25])
  if (exposure && mode === 'opaque') {
    const [segment] = render.segments
    assert.equal(segment.dir, render.exposure.dir)
    const exposed = createHash('sha256')
      .update(readFileSync(join(segment.dir, 'frame_000001.png')))
      .digest('hex')
    assert.notEqual(render.first.frames.frameFileSha256[0], exposed, 'actual raw and exposed PNG bytes must differ')
    assert.equal(segment.firstSha256, exposed, 'segment receipt must identify the PNG in its own directory')
    assert.equal(segment.lastSha256, exposed, 'a one-frame segment has equal boundary digests')
  }
  assert.equal(render.first.renderEnv.rasterBackend, 'chrome-gpu')
  if (gpuMode && exposure) {
    const logs = readdirSync(render.finalFrames.dir).filter(
      (file) => file.startsWith('exposure-sample-') && file.endsWith('.log')
    )
    assert.equal(logs.length, subtitleMode && mode !== 'subtitle-base' ? 3 : 2)
    const rows = logs.map((file) => {
      const text = readFileSync(join(render.finalFrames.dir, file), 'utf8')
      const records = [...text.matchAll(/__renderSdk:exposure-render (\{[^\n]+\})/g)].map((line) => JSON.parse(line[1]))
      if (subtitleMode && !records.length) return 1
      assert.ok(records.length)
      assert.ok(
        records.every(
          (r) => (multiMode ? /^viewport-[ab]$/.test(r.instance) : r.instance === 'gpu') && r.draws === r.renders
        ),
        'each sample seek renders once, not twice'
      )
      if (multiMode) assert.deepEqual([...new Set(records.map((r) => r.instance))].sort(), ['viewport-a', 'viewport-b'])
      return records[0].frame
    })
    assert.deepEqual(
      rows.sort((a, b) => a - b),
      subtitleMode && mode !== 'subtitle-base' ? [0.75, 1, 1.25] : [0.75, 1.25]
    )
  }
  const png = join(render.finalFrames.dir, 'frame_000001.png')
  const raw = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', png, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'],
    { maxBuffer: 30000 }
  )
  assert.ifError(raw.error)
  assert.equal(raw.status, 0, raw.stderr.toString())
  assert.equal(raw.stdout.length, 96 * 64 * 4)
  return (x, y = 32) => Array.from(raw.stdout.subarray((y * 96 + x) * 4, (y * 96 + x) * 4 + 4))
}

test('技术分段不改变整景快门，续渲只补没有完整曝光凭据的段', { timeout: 180000 }, async () => {
  const whole = [{ index: 0, start: 0, end: 3, frames: 4 }]
  const parts = [
    { index: 0, start: 0, end: 1, frames: 2 },
    { index: 1, start: 2, end: 3, frames: 2 }
  ]
  const split = await renderScene('opaque', true, parts)
  const one = await renderScene('opaque', true, whole)
  assert.equal(split.render.finalFrames.count, 4)
  assert.deepEqual(split.render.exposure.plans, one.render.exposure.plans)
  assert.deepEqual(split.render.exposure.plans[1].times, [0.75, 1.25])
  assert.deepEqual(split.render.exposure.plans[2].times, [1.75, 2.25])
  assert.deepEqual(split.render.finalFrames.frameFileSha256, one.render.finalFrames.frameFileSha256)
  const [firstSegment, secondSegment] = split.render.segments
  const firstFile = join(firstSegment.dir, 'frame_000002.png')
  const secondFile = join(secondSegment.dir, 'frame_000001.png')
  const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
  assert.equal(firstSegment.lastSha256, sha(firstFile))
  assert.equal(secondSegment.firstSha256, sha(secondFile))
  const firstStat = statSync(firstFile)
  // Change only the completed exposure bytes, not the independently verified raw capture.
  writeFileSync(secondFile, Buffer.from('corrupt shutter sample'))
  await assert.rejects(
    split.runRender(true, null, { totalTimeoutMs: 1 }),
    (error) =>
      error.code === 'E_ASSEMBLY_CAPTURE' &&
      error.killed === 'total-timeout' &&
      error.logPath?.includes('seg-0001/.shutter-working-')
  )
  assert.equal(existsSync(join(secondSegment.dir, 'shutter.meta.json')), false)
  assert.equal(statSync(firstFile).mtimeMs, firstStat.mtimeMs)
  const after = await split.runRender(true)
  assert.deepEqual(
    after.segments.filter((segment) => segment.reused).map((segment) => segment.index),
    [0]
  )
  assert.equal(statSync(firstFile).mtimeMs, firstStat.mtimeMs)
  assert.deepEqual(after.finalFrames.frameFileSha256, one.render.finalFrames.frameFileSha256)
  const narrower = await split.runRender(true, { shutter: 0.5 })
  assert.deepEqual(
    narrower.segments.filter((segment) => segment.reused),
    []
  )
  assert.deepEqual(narrower.exposure.plans[1].times, [0.875, 1.125])
})

test('整景真浏览器先计算每个子帧的遮挡，再在线性空间合成曝光', { timeout: 60000 }, async () => {
  const pixel = await renderScene()
  // The outer witnesses are each white in just one sample. It must not pass when
  // either sample is missing, both samples are snapped to one frame, or output is blank.
  assert.deepEqual(pixel(16), [188, 188, 188, 255], 'first sample witness')
  assert.deepEqual(pixel(80), [188, 188, 188, 255], 'second sample witness')
  // At the center: (black over white), then (transparent over black). The
  // independently averaged layers would leave 0.25 linear light (137 in sRGB).
  assert.deepEqual(pixel(48), [0, 0, 0, 255], 'occlusion must happen before averaging')
})

test('曝光先以线性光合成半透明纯色矩形，并保持遮挡次序和画幅裁边', { timeout: 60000 }, async () => {
  const pixel = await renderScene('ordered')
  assert.deepEqual(pixel(16, 16), [255, 255, 255, 255], 'unpainted white witness')
  assert.deepEqual(pixel(48, 16), [188, 188, 188, 255], '50% black over white, at both samples')
  // White → red → green → blue with equal opacity gives (.25,.375,.625) linear.
  // This sample also touches the frame boundary: all three rectangles begin offscreen.
  assert.deepEqual(pixel(0, 48), [137, 165, 207, 255])
  // Outside the additional rectangles, the original half-black/white pair is unchanged.
  assert.deepEqual(pixel(63, 16), [188, 188, 188, 255])
  assert.deepEqual(pixel(70, 48), [255, 255, 255, 255], 'the instance clip does not clip the backdrop')
})

test('曝光拒绝未经证明的文字覆盖，普通截图仍沿用原有绘制', { timeout: 60000 }, async () => {
  await assert.rejects(
    renderScene('unknown'),
    (e) => e.code === 'E_EXPOSURE_LINEAR_COMPOSITION' && e.cause.instance === 'shapes'
  )
  const pixel = await renderScene('unknown', false)
  assert.deepEqual(pixel(48, 48), [127, 127, 127, 255], 'ordinary browser painting is intentionally unchanged')
})

test('合成资格不允许普通矩形夹带浏览器生成的滚动条像素', { timeout: 60000 }, async () => {
  await assert.rejects(
    renderScene('scrollbar'),
    (e) => e.code === 'E_EXPOSURE_LINEAR_COMPOSITION' && /scrollbar paint/.test(e.cause.message)
  )
})

test('曝光拒绝不能按矩形解释的内容裁剪和宿主祖先裁剪', { timeout: 60000 }, async () => {
  for (const [mode, reason] of [
    ['paint-clip', /unsupported (background-clip|padding-top)/],
    ['ancestor-clip', /an ancestor clips the exposure viewport/],
    ['collapsed', /unverified rectangle visibility collapse/]
  ]) {
    await assert.rejects(
      renderScene(mode),
      (e) => e.code === 'E_EXPOSURE_LINEAR_COMPOSITION' && reason.test(e.cause.message),
      mode
    )
  }
})

test('曝光以浏览器的 SVG 覆盖遮罩逐样本合成，保留孔洞、圆形和分数像素', { timeout: 60000 }, async () => {
  const pixels = await renderScene('svg')
  assert.deepEqual(pixels(6, 9), [255, 255, 255, 255], 'outside the SVG path')
  assert.deepEqual(pixels(9, 9), [188, 188, 188, 255], 'inside the half-opacity path')
  // Canvas exposes a UNORM8 mask; half coverage is code 128, not exact 0.5.
  const edgeLinear = 1 - 0.5 * (128 / 255)
  const edgeCode = Math.round(255 * (1.055 * edgeLinear ** (1 / 2.4) - 0.055))
  assert.deepEqual(pixels(8, 9), [edgeCode, edgeCode, edgeCode, 255], 'half geometric coverage times half opacity')
  assert.deepEqual(pixels(13, 13), [255, 255, 255, 255], 'the even-odd hole does not paint')
  assert.deepEqual(pixels(30, 16), [188, 188, 188, 255], 'circle uses its own real coverage mask')
  assert.deepEqual(pixels(72, 16), [225, 188, 188, 255], 'previous local geometry paints only the early exposure')
  assert.deepEqual(pixels(82, 16), [188, 137, 137, 255], 'updated local geometry paints only the late exposure')
})

test('SVG 描边没有覆盖证明时拒绝曝光；普通截图继续绘制 SVG', { timeout: 60000 }, async () => {
  await assert.rejects(
    renderScene('svg-stroke'),
    (e) => e.code === 'E_EXPOSURE_LINEAR_COMPOSITION' && /stroke/.test(e.cause.message)
  )
  const ordinary = await renderScene('svg', false)
  assert.deepEqual(ordinary(9, 9), [127, 127, 127, 255])
  assert.deepEqual(ordinary(13, 13), [255, 255, 255, 255])
})

test('真实字体字形使用引擎的既有轮廓，在线性曝光中保留字腔和叠放', { timeout: 60000 }, async () => {
  const exposed = await renderScene('glyph')
  const ordinary = await renderScene('glyph', false)
  // Fixture O at 28px: the outer left edge is 1.12px, counter starts at 3.92px.
  assert.deepEqual(exposed(2, 9), [187, 187, 187, 255], 'glyph ink uses the original 128/255 opacity')
  assert.deepEqual(exposed(8, 10), [255, 255, 255, 255], 'counter is unpainted')
  assert.deepEqual(exposed(41, 29), [137, 137, 137, 255], 'glyph is above the underlying half-black box')
  assert.deepEqual(ordinary(2, 9), [127, 127, 127, 255], 'ordinary browser glyph paint is retained')
  assert.deepEqual(ordinary(8, 10), [255, 255, 255, 255])
})

test('引擎矢量字形带未支持的遮罩时仍明确拒绝曝光', { timeout: 60000 }, async () => {
  await assert.rejects(
    renderScene('glyph-mask'),
    (e) => e.code === 'E_EXPOSURE_LINEAR_COMPOSITION' && /SVG circle and path/.test(e.cause.message)
  )
})

test('组件自己声明的同形嵌套不能冒充引擎字形图层', { timeout: 60000 }, async () => {
  await assert.rejects(
    renderScene('unowned-vector'),
    (e) => e.code === 'E_EXPOSURE_LINEAR_COMPOSITION' && /flat, non-stacking solid DOM rectangles/.test(e.cause.message)
  )
})

test('固有字体字节精度不改动普通 SVG 的 CSS 半透明规则', { timeout: 60000 }, async () => {
  const exposed = await renderScene('svg-css-alpha')
  assert.deepEqual(exposed(8, 8), [188, 188, 188, 255], 'floating CSS alpha remains exactly one half')
})

test('CSS 同名的半透明绘制仍不能覆写真字形的固有颜色而冒充原值', { timeout: 60000 }, async () => {
  await assert.rejects(
    renderScene('glyph-css'),
    (e) => e.code === 'E_EXPOSURE_LINEAR_COMPOSITION' && /engine-owned SVG fill is overridden/.test(e.cause.message)
  )
})

test('真实不透明 Three 样本可与界面矩形和字形按线性光合成', { timeout: 60000 }, async () => {
  const base = await renderScene('gpu-only')
  const mixed = await renderScene('gpu-mixed')
  const ordinary = await renderScene('gpu-mixed', false)
  const blendBlack = (bytes, alpha) =>
    bytes
      .slice(0, 3)
      .map((value) => {
        const n = value / 255
        const linear = n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4
        const v = linear * (1 - alpha)
        return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))
      })
      .concat(255)
  assert.deepEqual(mixed(8, 10), base(8, 10), 'glyph hole preserves the actual GPU color')
  assert.deepEqual(mixed(2, 9), blendBlack(base(2, 9), 128 / 255), 'exact font ink over an opaque actual sample')
  assert.deepEqual(mixed(48, 16), blendBlack(base(48, 16), 0.5), 'half-opacity UI over actual Three pixels')
  assert.notDeepEqual(mixed(2, 9), ordinary(2, 9), 'the computed mixed pixel is not the normal nonlinear screenshot')
})

test('混合材质、未知 CSS 画布布局与多视口中的不透明性失败都会拒绝曝光', { timeout: 60000 }, async () => {
  for (const [mode, expected] of [
    ['gpu-blend', /no current opaque Three receipt/],
    ['gpu-layout', /unsupported transform/],
    ['gpu-multiple-blend', /no current opaque Three receipt/]
  ]) {
    await assert.rejects(
      renderScene(mode),
      (e) => e.code === 'E_EXPOSURE_LINEAR_COMPOSITION' && expected.test(e.cause.message),
      mode
    )
  }
})

test('仓外 SDK 的显示参考字幕只取输出整数帧，既不沿快门模糊也不进入 Three 场景深度', { timeout: 90000 }, async () => {
  const base = await renderScene('subtitle-base')
  const output = await renderScene('subtitle-cue')
  const original = await renderScene('subtitle-cue', false)
  assert.deepEqual(output(28, 35), base(28, 35), 'no trace of the earlier shutter position')
  assert.deepEqual(output(68, 35), base(68, 35), 'no trace of the later shutter position')
  assert.deepEqual(output(48, 35), [0, 255, 0, 255], 'integer-time cue overlays the whole GPU scene')
  assert.deepEqual(output(2, 9), [0, 0, 255, 255], 'authored subtitle glyph has its own display color')
  assert.deepEqual(output(8, 10), base(8, 10), 'glyph counter leaves underlying scene unchanged')
  assert.deepEqual(original(48, 35), output(48, 35), 'ordinary output retains the existing path')
})
test('显示参考实例不能把 GPU 或场景铺底改成字幕', { timeout: 90000 }, async () => {
  await assert.rejects(renderScene('subtitle-gpu'), /E_EXPOSURE_DISPLAY_REFERENCE: requires subframe and unique DOM/)
  await assert.rejects(renderScene('subtitle-fill'), /E_EXPOSURE_DISPLAY_REFERENCE/)
})

test('显示参考字幕的颜色不继承已实际作用的场景 LUT', { timeout: 90000 }, async () => {
  const output = await renderScene('subtitle-grade')
  assert.deepEqual(output(68, 35), [255, 0, 0, 255], 'an uncovered scene pixel really passes the scene LUT')
  assert.deepEqual(output(2, 9), [0, 0, 255, 255], 'subtitle ink bypasses the scene LUT')
  assert.deepEqual(output(48, 35), [0, 255, 0, 255], 'the output-time subtitle maintains display color')
})

test('两个真实不透明 Three 视口保留裁剪与交换顺序，移动半透明前景按各子帧合成', { timeout: 120000 }, async () => {
  const exposed = await renderScene('gpu-multiple')
  const swap = await renderScene('gpu-multiple-swap')
  const ordinary = await renderScene('gpu-multiple', false)
  const pixelA = exposed(8, 2)
  const pixelB = exposed(85, 2)
  assert.ok(pixelA[0] > 100 && pixelA[2] < 10, 'visible red Three surface left of clip')
  assert.ok(pixelB[2] > 100 && pixelB[0] < 10, 'visible blue Three surface right of clip')
  for (const x of [8, 85]) assert.deepEqual(swap(x, 2), exposed(x, 2), 'only overlap is order-dependent')
  assert.deepEqual(exposed(41, 8), pixelB, 'later browser stacking order wins on overlap')
  assert.deepEqual(swap(41, 8), pixelA, 'reversed declarations reverse actual overlap color')
  assert.deepEqual(ordinary(41, 8), pixelB, 'ordinary browser capture keeps the same stacking')
  const mixQuarterWhite = (base) =>
    base.slice(0, 3).map((byte) => {
      const encoded = byte / 255
      const linear = encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4
      const blended = 0.25 + 0.75 * linear
      return Math.round(255 * (blended <= 0.0031308 ? 12.92 * blended : 1.055 * blended ** (1 / 2.4) - 0.055))
    })
  for (const x of [42, 50]) {
    const expected = mixQuarterWhite(pixelB)
    const actual = exposed(x, 2)
    for (let j = 0; j < 3; j++)
      assert.ok(Math.abs(actual[j] - expected[j]) <= 1, 'half-opacity paint occurs in only one shutter sample')
    assert.equal(actual[3], 255)
  }
  assert.notDeepEqual(exposed(42, 2), ordinary(42, 2), 'regular integer-only paint does not leak into shutter result')
})
