import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const sdk = join(root, 'node_modules/@framegantry/sdk')
assert.ok(
  createRequire(import.meta.url)
    .resolve('@framegantry/sdk')
    .startsWith(sdk)
)
const leaf = 'shot-exposure-proof'
const component = join(root, 'components/shots', leaf)
const output = join(root, 'out', 'shot-exposure')
mkdirSync(join(component, 'src'), { recursive: true })
mkdirSync(output, { recursive: true })
const manifest = JSON.parse(readFileSync(join(sdk, 'components/shots/terrain-flyover/manifest.json'), 'utf8'))
manifest.id = 'shot.' + leaf
manifest.modality = 'mixed'
manifest.timing.durationFrames = 12
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(
  join(component, 'src/index.ts'),
  `
export default {
  mount(el, opts) {
    const T = opts.three
    opts.scene.background = new T.Color().setRGB(0.12,0.12,0.12)
    const card = new T.Mesh(new T.PlaneGeometry(0.9,0.9),new T.MeshBasicMaterial({color:new T.Color().setRGB(0.32,0.32,0.32)}))
    card.position.x = -1
    opts.scene.add(card)
    const mirror = new T.Mesh(new T.PlaneGeometry(0.9,0.9))
    mirror.position.x = 1
    opts.scene.add(mirror)
    opts.planarReflection({id:'proof',surface:mirror,normal:[0,0,1]})
    mirror.material.dispose()
    mirror.material = opts.shader({
      fragment:'uniform sampler2D uMirror; void main(){gl_FragColor=vec4(texture2D(uMirror,vec2(0.5)).rgb,1.0);}',
      uniforms:{uMirror:{source:'pass.color',pass:'proof',type:'sampler2D'}}
    })
    opts.dom.tree({
      id:'hudPlate', style:{x:4,y:4,w:40,h:18,background:'color.surface'}
    })
    el.card = card
  },
  drawAt(ctx) {
    const t = ctx.clock.localFrame / ctx.clock.fps
    ctx.el.card.position.y = t * 0.25
    console.info('__exposure-proof:motion '+ctx.el.card.position.y)
  }
}`
)
const width = 192,
  height = 108,
  fps = 24
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
for (const field of [
  'post.bloom.strength',
  'post.grain.amount',
  'post.vignette',
  'post.occlusion.strength',
  'post.dof.aperture'
])
  theme.semantic[field] = '0'
const entries = {}
for (const [id, middle] of [
  ['omitted', undefined],
  ['neutral', 1],
  ['lit', 3]
]) {
  const outDir = join(output, id)
  const { artifact, plan } = await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id, width, height, fps, durationFrames: 12, seed: 8 },
      theme: { base: themeId },
      components: [{ path: 'paint', stage: 'three', component: { id: 'shot.' + leaf, version: '1.0.0' } }],
      camera: {
        shots: [0, 4, 8].map((from) => ({
          from,
          to: from + 3,
          subject: 'paint',
          reference: { stage: 'three' },
          ...(from === 4 && middle !== undefined ? { exposureGain: middle } : {})
        })),
        plan: {
          id: 'paint-cut',
          unit: 'declared-scene-unit',
          shots: [0, 4, 8].map((from) => ({
            rig: 'dolly',
            span: [from, from + 4],
            lookAt: { kind: 'point', at: [0, 0, 0] }
          }))
        }
      }
    },
    { root, theme, themeId, outDir, subframe: true }
  )
  assert.deepEqual(
    plan.cuts.filter(({ kind }) => kind === 'hard').map(({ frame }) => frame),
    [4, 8]
  )
  entries[id] = { normal: artifact.entry, subframe: artifact.exposurePage }
}
if (process.argv.includes('--compile-only')) process.exit(0)

const software = process.argv.includes('--software')
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: [
    '--no-sandbox',
    '--allow-file-access-from-files',
    ...(software
      ? [
          '--disable-gpu',
          '--disable-gpu-compositing',
          '--disable-gpu-rasterization',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader'
        ]
      : ['--use-gl=angle', '--use-angle=gl-egl'])
  ]
})
const light = (x) => {
  const y = x / (1 + x)
  const s = y <= 0.0031308 ? y * 12.92 : 1.055 * y ** (1 / 2.4) - 0.055
  return Math.round(s * 255)
}
const checks = []
try {
  async function capture(id, mode, frames, tag = '') {
    const page = await browser.newPage()
    const records = [],
      errors = [],
      graphics = []
    let motionSample
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (msg) => {
      const text = msg.text(),
        prefix = '__renderSdk:shot-exposure '
      if (text.startsWith('__exposure-proof:motion '))
        motionSample = Number(text.slice('__exposure-proof:motion '.length))
      if (text.startsWith(prefix)) records.push(JSON.parse(text.slice(prefix.length)))
      if (text.startsWith('__renderSdk:graphics '))
        graphics.push(JSON.parse(text.slice('__renderSdk:graphics '.length)))
    })
    try {
      await page.setViewport({ width, height })
      await page.goto(pathToFileURL(entries[id][mode]).href)
      await page.evaluate(async () => {
        await window.__ready
      })
      assert.ok(graphics.length)
      if (software)
        assert.ok(
          graphics.every(({ renderer }) => /SwiftShader/.test(renderer)),
          JSON.stringify(graphics)
        )
      if (process.env.FRAMEGANTRY_REQUIRE_HARDWARE_GPU === '1')
        assert.ok(
          !software &&
            graphics.every(
              ({ renderer }) => renderer && !/SwiftShader|llvmpipe|softpipe|Software Rasterizer/i.test(renderer)
            ),
          'Hardware rendering required: ' + JSON.stringify(graphics)
        )
      if (checks.length === 0) console.log(JSON.stringify({ software, graphics }))
      const samples = []
      for (const frame of frames) {
        records.length = 0
        motionSample = undefined
        await page.evaluate(
          ({ id, frame, fps }) => {
            const sdk = window.__renderSdk
            const previous = sdk.renderCounts.paint
            window.__timelines[id].seek(frame / fps, false)
            if (!sdk.ready?.ok || sdk.renderCounts.paint !== previous + 1 || Math.abs(sdk.frame - frame) > 1e-6)
              throw Error('no paint for ' + frame)
          },
          { id, frame, fps }
        )
        const pose = motionSample
        assert.ok(Math.abs(pose - (frame / fps) * 0.25) < 1e-7, JSON.stringify({ id, mode, frame, pose }))
        const png = Buffer.from(await page.screenshot())
        const rgba = spawnSync(
          'ffmpeg',
          [
            '-v',
            'error',
            '-threads',
            '1',
            '-i',
            'pipe:0',
            '-frames:v',
            '1',
            '-threads',
            '1',
            '-pix_fmt',
            'rgba',
            '-f',
            'rawvideo',
            'pipe:1'
          ],
          { input: png, maxBuffer: width * height * 4 + 65536 }
        )
        assert.equal(rgba.status, 0, String(rgba.stderr))
        const pixel = (x, y) => [...rgba.stdout.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
        const sequence = {
          hash: createHash('sha256').update(rgba.stdout).digest('hex'),
          pose,
          direct: pixel(68, 54),
          mirror: pixel(125, 54),
          hud: pixel(12, 12),
          receipts: [...records]
        }
        writeFileSync(join(output, id + '-' + mode + tag + '-' + samples.length + '-' + frame + '.png'), png)
        samples.push(sequence)
      }
      assert.deepEqual(errors, [])
      return samples
    } finally {
      await page.close()
    }
  }
  for (const [mode, frames] of [
    ['normal', [3, 4, 7, 8, 4]],
    ['subframe', [3.75, 4.25, 7.75, 8.25, 4.25]]
  ]) {
    const control = await capture('omitted', mode, frames)
    const unit = await capture('neutral', mode, frames)
    const lit = await capture('lit', mode, frames)
    assert.deepEqual(
      unit.map((x) => x.hash),
      control.map((x) => x.hash)
    )
    assert.deepEqual(
      lit.map((x) => x.pose),
      control.map((x) => x.pose)
    )
    assert.deepEqual(
      lit.map((x) => x.hud),
      control.map((x) => x.hud)
    )
    assert.ok(control[1].hud.every((c, i) => (i === 3 ? c === 255 : c !== control[1].direct[i])))
    assert.deepEqual(lit[0].hash, control[0].hash)
    assert.deepEqual(lit[3].hash, control[3].hash)
    assert.deepEqual(lit[1], lit[4])
    assert.deepEqual((await capture('lit', mode, [frames[1]], '-cold'))[0], lit[1])
    for (const [i, frame] of frames.entries()) {
      const gain = i === 0 || i === 3 ? 1 : 3
      assert.deepEqual(
        lit[i].receipts.map(({ frame: f, gain, apply }) => [Math.round(f * 4) / 4, gain, apply]),
        gain === 1 ? [] : [[frame, 3, 'three-scene-composite']]
      )
      for (const [label, linear] of [
        ['direct', 0.32],
        ['mirror', 0.12]
      ]) {
        const expected = light(linear * gain)
        for (const c of lit[i][label].slice(0, 3))
          assert.ok(Math.abs(c - expected) <= 2, JSON.stringify({ mode, frame, label, expected, actual: lit[i] }))
      }
    }
    checks.push({ mode, frames, control, unit, lit })
  }
  writeFileSync(join(output, 'receipt.json'), JSON.stringify(checks, null, 2))
} finally {
  await browser.close()
}
