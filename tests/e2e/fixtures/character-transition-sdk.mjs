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
const id = 'character-transition-proof'
const dir = join(root, 'components/shots', id)
const output = join(root, 'out', id)
mkdirSync(join(dir, 'src'), { recursive: true })
mkdirSync(output, { recursive: true })
const manifest = JSON.parse(readFileSync(join(sdk, 'components/shots/character-action/manifest.json'), 'utf8'))
manifest.id = 'shot.' + id
manifest.timing.durationFrames = 120
manifest.inputs = [{ name: 'case', type: 'enum', required: true, enum: ['all', 'reverse', 'no-wave', 'missing-joint'] }]
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(
  join(dir, 'src/index.ts'),
  `
export default {
  mount(el, opts) {
    const T=opts.three
    opts.scene.background=new T.Color(0.015,0.015,0.015)
    opts.camera.position.set(0,0,6)
    opts.camera.lookAt(0,0,0)
    opts.camera.fov=35
    opts.camera.updateProjectionMatrix()
    const rig=new T.Group(), leg=new T.Bone(), hip=new T.Bone(), arm=new T.Bone(), hand=new T.Bone()
    leg.name='leg'; hip.name='pelvis'; arm.name='arm'; hand.name='hand'
    rig.add(leg); leg.add(hip); rig.add(arm); arm.add(hand)
    opts.scene.add(rig)
    hip.position.y=1; arm.position.set(0.38,0.4,0); hand.position.set(0.35,0,0)
    function sphere(at,color) {
      at.add(new T.Mesh(new T.SphereGeometry(0.065,12,10), new T.MeshBasicMaterial({color})))
    }
    sphere(hip,0xff1717); sphere(hand,0x17ff17)
    const seat=new T.Mesh(new T.BoxGeometry(0.45,0.1,0.3),new T.MeshBasicMaterial({color:0x3a65de}))
    seat.position.set(-0.65,0.35,0)
    opts.scene.add(seat)
    const q=(a)=>new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),a)
    const z=(a)=>new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),a)
    const ease=(n)=>{n=Math.min(1,Math.max(0,n));return n*n*(3-2*n)}
    const up=(t)=>ease((t-0.5)*2), march=(t)=>ease((t-1.25)*2)
    const length=opts.clock.validFrames/opts.clock.fps
    const chapter=[
      {id:'sit',from:0,to:1,joints:['leg'],mode:'override',sample:()=>({leg:q(Math.PI/3)}),weight:(t)=>1-up(t)},
      {id:'rise',from:0.5,to:1.75,joints:['leg'],mode:'override',sample:()=>({leg:q(0)}),weight:(t)=>up(t)*(1-march(t))},
      {id:'walk',from:1.25,to:length,joints:['leg'],mode:'override',sample:(t)=>({leg:q(0.16*Math.sin((t-1.25)*Math.PI*4))}),weight:march}
    ]
    if(opts.slots.case!=='no-wave') {
      const member=opts.slots.case==='missing-joint'?'missing-wrist':'arm'
      chapter.push({id:'wave',from:1.25,to:1.75,joints:[member],mode:'override',sample:()=>({[member]:z(1)}),weight:()=>0.2})
    }
    if(opts.slots.case==='reverse') chapter.reverse()
    const apply=opts.scene3d.character.bindClips('stage-actor',{leg,arm},chapter)
    // The published geometry reader is an independent authored linear root source,
    // not an implementation of physical walking, collisions or foot locking.
    const route=opts.scene3d.geom.route([[-0.65,0,0],[2,0,0]],0,[{fromSeconds:0,toSeconds:length,metresPerSecond:0.6}])
    el.action={rig,leg,hip,hand,apply,route}
  },
  drawAt(ctx) {
    const {rig,leg,hip,hand,apply,route}=ctx.el.action
    const seconds=ctx.clock.localFrame/ctx.clock.fps
    rig.position.set(...route.at(seconds).position)
    const before=rig.position.toArray()
    apply(seconds)
    if(rig.position.toArray().some((x,i)=>x!==before[i])) throw Error('clip wrote its motion owner')
    rig.updateWorldMatrix(true,true)
    const world=(n)=>n.getWorldPosition(new ctx.three.Vector3()).toArray()
    console.info('__transition: '+JSON.stringify({seconds,root:before,hip:world(hip),hand:world(hand)}))
  }
}`
)
const width = 320,
  height = 240
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
for (const field of [
  'post.grain.amount',
  'post.bloom.strength',
  'post.vignette',
  'post.occlusion.strength',
  'post.dof.aperture'
])
  theme.semantic[field] = '0'
const entries = {}
for (const [name, fps, variant] of [
  ['base24', 24, 'all'],
  ['base60', 60, 'all'],
  ['reverse', 24, 'reverse'],
  ['silent', 24, 'no-wave'],
  ['bad', 24, 'missing-joint']
]) {
  const { artifact } = await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: name, width, height, fps, durationFrames: 2 * fps, seed: 47 },
      theme: { base: themeId },
      components: [
        {
          path: 'figure',
          stage: 'three',
          startFrame: 0,
          durationFrames: 2 * fps,
          component: { id: 'shot.' + id, version: '1.0.0' },
          slots: { case: variant }
        }
      ]
    },
    { root, themeId, theme, outDir: join(output, name) }
  )
  entries[name] = { fps, entry: artifact.entry }
}
if (process.argv.includes('--compile-only')) process.exit(0)

const software = process.argv.includes('--software')
const requireHardware = process.env.FRAMEGANTRY_REQUIRE_HARDWARE === '1'
assert.ok(!(software && requireHardware), 'hardware proof cannot use SwiftShader flags')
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
function close(actual, expected, tol = 1e-7) {
  assert.equal(actual.length, expected.length)
  assert.ok(
    actual.every((value, i) => Math.abs(value - expected[i]) <= tol),
    JSON.stringify({ actual, expected, tol })
  )
}
const focal = height / 2 / Math.tan((35 * Math.PI) / 360)
const pixel = ([x, y, z]) => [width / 2 + (focal * x) / (6 - z), height / 2 - (focal * y) / (6 - z)]
function centroid(rgba, channel) {
  let n = 0,
    sx = 0,
    sy = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const primary = rgba[i + channel],
      other = rgba[i + 1 - channel]
    if (primary < 135 || other > 80 || rgba[i + 2] > 80) continue
    const p = i / 4
    n++
    sx += (p % width) + 0.5
    sy += Math.floor(p / width) + 0.5
  }
  assert.ok(n >= 8, 'visible joint marker not found')
  return [sx / n, sy / n]
}
const ramp = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
function expected(t, wave) {
  const root = -0.65 + 0.6 * t
  const angle =
    t < 1
      ? (Math.PI / 3) * (1 - ramp((t - 0.5) * 2))
      : t < 1.25
        ? 0
        : 0.16 * Math.sin((t - 1.25) * 4 * Math.PI) * ramp((t - 1.25) * 2)
  const wrist = wave && t >= 1.25 && t < 1.75 ? 0.2 : 0
  return {
    root: [root, 0, 0],
    hip: [root, Math.cos(angle), Math.sin(angle)],
    hand: [root + 0.38 + 0.35 * Math.cos(wrist), 0.4 + 0.35 * Math.sin(wrist), 0]
  }
}
async function open(name) {
  const { entry, fps } = entries[name]
  const page = await browser.newPage()
  let state,
    graphics = []
  page.on('console', (msg) => {
    const line = msg.text()
    if (line.startsWith('__transition: ')) state = JSON.parse(line.slice('__transition: '.length))
    if (line.startsWith('__renderSdk:graphics ')) graphics.push(JSON.parse(line.slice('__renderSdk:graphics '.length)))
  })
  await page.setViewport({ width, height })
  await page.goto(pathToFileURL(entry).href)
  return {
    page,
    fps,
    async ready() {
      await page.evaluate(async () => {
        await window.__ready
      })
      assert.ok(graphics.length)
      if (software)
        assert.ok(
          graphics.every(({ renderer }) => /SwiftShader/.test(renderer)),
          JSON.stringify(graphics)
        )
      if (requireHardware)
        assert.ok(
          graphics.every(
            ({ renderer }) =>
              /NVIDIA|Radeon|AMD|Intel|Adreno|Mali|Apple|Mesa DRI/i.test(renderer) &&
              !/SwiftShader|llvmpipe|softpipe|software|lavapipe/i.test(renderer)
          ),
          'hardware proof refused this renderer: ' + JSON.stringify(graphics)
        )
      return graphics[0]
    },
    async at(t, save) {
      if (t !== 0 || state?.seconds !== 0) state = undefined
      await page.evaluate(
        ({ name, t }) => {
          window.__timelines[name].seek(t, false)
        },
        { name, t }
      )
      assert.ok(state && Math.abs(state.seconds - t) < 1e-7, JSON.stringify({ name, t, state }))
      const e = expected(t, name !== 'silent')
      for (const field of ['root', 'hip', 'hand']) close(state[field], e[field])
      assert.ok(state.hip[1] > 0.46, 'the visible pelvis marker penetrated the seat slab')
      if (!save) return state
      const png = Buffer.from(await page.screenshot())
      const decoded = spawnSync(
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
        { input: png, maxBuffer: width * height * 4 + 4096 }
      )
      assert.equal(decoded.status, 0, String(decoded.stderr))
      close(centroid(decoded.stdout, 0), pixel(e.hip), 1.5)
      close(centroid(decoded.stdout, 1), pixel(e.hand), 1.5)
      writeFileSync(join(output, name + '-' + save + '-' + t + '.png'), png)
      return { ...state, hash: createHash('sha256').update(decoded.stdout).digest('hex') }
    }
  }
}
try {
  const pages = {}
  for (const name of ['base24', 'base60', 'reverse', 'silent', 'bad']) pages[name] = await open(name)
  const graphics = await pages.base24.ready()
  for (const name of ['base60', 'reverse', 'silent']) await pages[name].ready()
  await assert.rejects(pages.bad.ready(), /E_CHARACTER_POSE_BIND.*stage-actor.*wave.*missing-wrist/)
  const forwards = {}
  for (const name of ['base24', 'base60']) {
    const { fps, at } = pages[name]
    let prev = await at(0)
    for (let i = 1; i < 2 * fps; i++) {
      const next = await at(i / fps)
      assert.ok(Math.abs(next.root[0] - prev.root[0] - 0.6 / fps) < 1e-7)
      assert.ok(Math.abs(next.hip[1] - prev.hip[1]) < 3 / fps)
      prev = next
    }
    forwards[name] = []
    for (const t of [0.5, 0.75, 1, 1.25, 1.5, 1.75]) forwards[name].push(await at(t, 'forward'))
  }
  assert.deepEqual(forwards.base24, forwards.base60)
  const reverse = []
  for (const t of [1.75, 1.5, 1.25, 1, 0.75, 0.5]) reverse.unshift(await pages.reverse.at(t, 'reverse'))
  assert.deepEqual(reverse, forwards.base24)
  const noWave = await pages.silent.at(1.5, 'silent')
  assert.deepEqual(noWave.root, forwards.base24[4].root)
  assert.deepEqual(noWave.hip, forwards.base24[4].hip)
  assert.notDeepEqual(noWave.hand, forwards.base24[4].hand)
  const cold = await open('base24')
  await cold.ready()
  assert.deepEqual(await cold.at(1.5, 'cold'), forwards.base24[4])
  writeFileSync(
    join(output, 'receipt.json'),
    JSON.stringify({ software, requireHardware, graphics, forwards, reverse, noWave }, null, 2)
  )
  console.log(JSON.stringify({ software, requireHardware, graphics, receipt: join(output, 'receipt.json') }))
} finally {
  await browser.close()
}
