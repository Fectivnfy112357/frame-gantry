import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'
import { spawnSync } from 'node:child_process'

const root = process.cwd()
const example = 'node_modules/@framegantry/sdk/examples/scenery'
const component = 'components/shots/planar-grasp-proof'
mkdirSync(join(component, 'src'), { recursive: true })
mkdirSync(join(component, 'assets'), { recursive: true })
const asset = (name, first, second, style) => {
  const vertices = Buffer.from(
    new Float32Array([
      -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5,
      0.5, -0.5, 0.5, 0.5
    ]).buffer
  )
  const indices = Buffer.from(
    new Uint16Array([
      0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5, 3, 7, 6, 3, 6, 2, 0, 1, 5, 0, 5, 4
    ]).buffer
  )
  const jointIndex = Buffer.alloc(8 * 4)
  const weights = Buffer.from(new Float32Array(Array.from({ length: 8 }, () => [1, 0, 0, 0]).flat()).buffer)
  const housingVertices = Buffer.from(
    Float32Array.from(new Float32Array(vertices.buffer, vertices.byteOffset, 24), (v) => v * 0.12).buffer
  )
  const bytes = Buffer.concat([vertices, indices, jointIndex, weights, housingVertices])
  const cylinderWidth = style === 'mechanical' ? 0.15 : 0.1
  const shades =
    style === 'mechanical'
      ? [
          [0.67, 0.36, 0.03],
          [0.18, 0.2, 0.25],
          [1, 0.18, 0.08]
        ]
      : [
          [0.12, 0.36, 0.69],
          [0.62, 0.35, 0.22],
          [0.88, 0.65, 0.25]
        ]
  const model = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bytes.length, uri: 'data:application/octet-stream;base64,' + bytes.toString('base64') }],
    bufferViews: [vertices, indices, jointIndex, weights, housingVertices].map((data, i, list) => ({
      buffer: 0,
      byteOffset: list.slice(0, i).reduce((a, b) => a + b.length, 0),
      byteLength: data.length
    })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
      { bufferView: 2, componentType: 5121, count: 8, type: 'VEC4' },
      { bufferView: 3, componentType: 5126, count: 8, type: 'VEC4' },
      {
        bufferView: 4,
        componentType: 5126,
        count: 8,
        type: 'VEC3',
        min: [-0.061, -0.061, -0.061],
        max: [0.061, 0.061, 0.061]
      }
    ],
    materials: shades.map((rgb, index) => ({
      ...(index === 2 ? { emissiveFactor: [0.02, 0.92, 0.05] } : {}),
      pbrMetallicRoughness: {
        baseColorFactor: [...rgb, 1],
        metallicFactor: style === 'mechanical' ? 0.32 : 0.01,
        roughnessFactor: 0.5
      }
    })),
    meshes: [
      ...shades.map((_, material) => ({ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material }] })),
      { primitives: [{ attributes: { POSITION: 4, JOINTS_0: 2, WEIGHTS_0: 3 }, indices: 1, material: 0 }] }
    ],
    nodes: [
      { name: 'work-base', translation: [0, 1.4, 0], children: [1, 8] },
      { name: 'proximal', children: [2, 4, 7] },
      { name: 'distal', translation: [0, -first, 0], children: [3, 5] },
      { name: 'grip', translation: [0, -second, 0], children: [6] },
      { name: 'upper-piece', mesh: 0, translation: [0, -first / 2, 0], scale: [cylinderWidth, first, cylinderWidth] },
      {
        name: 'lower-piece',
        mesh: 1,
        translation: [0, -second / 2, 0],
        scale: [cylinderWidth * 0.8, second, cylinderWidth * 0.8]
      },
      { name: 'visible-end-effector', mesh: 2, scale: [0.18, 0.18, 0.18] },
      { name: 'joint-housing', mesh: 1, scale: [0.24, 0.2, 0.24] },
      { name: 'skeleton-mesh', mesh: 3, skin: 0 }
    ],
    skins: [{ joints: [1, 2, 3], skeleton: 1 }],
    scenes: [{ nodes: [0] }],
    scene: 0
  }
  const filename = 'assets/' + name + '.gltf'
  const data = Buffer.from(JSON.stringify(model))
  writeFileSync(join(component, filename), data)
  return {
    path: filename,
    sha256: createHash('sha256').update(data).digest('hex'),
    bytes: data.length,
    kind: 'model',
    required: true
  }
}

const manifest = JSON.parse(readFileSync(join(example, 'components/shots/support-study/manifest.json'), 'utf8'))
manifest.id = 'shot.planar-grasp-proof'
manifest.inputs = [
  {
    name: 'case',
    type: 'enum',
    required: true,
    enum: [
      'rig',
      'arm',
      'unreachable',
      'cross-inner',
      'two-owners',
      'independent',
      'nested-base',
      'nested-reverse',
      'clip-first',
      'base-first',
      'clip-late'
    ]
  }
]
manifest.assets = [asset('rig', 0.73, 0.57, 'character'), asset('arm', 0.38, 0.91, 'mechanical')]
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(
  join(component, 'src/index.ts'),
  `
export default {
  async mount(el, ctx) {
    const paired = ['independent','nested-base','nested-reverse'].includes(ctx.slots.case)
    const nested = ctx.slots.case === 'nested-base' || ctx.slots.case === 'nested-reverse'
    const clipFirst = ctx.slots.case === 'clip-first' || ctx.slots.case === 'base-first'
    const clipLate = ctx.slots.case === 'clip-late'
    const arm = !paired && ctx.slots.case !== 'rig' && !clipFirst && !clipLate
    const model = arm ? await ctx.model(ctx.asset('assets/arm.gltf')) : await ctx.model(ctx.asset('assets/rig.gltf'))
    ctx.scene.add(model.scene)
    const asset = arm ? 'assets/arm.gltf' : 'assets/rig.gltf'
    const rig = { root: model.scene, skeleton: model.scene.getObjectByName('skeleton-mesh').skeleton,
      asset, joints: ['proximal', 'distal', 'grip'] }
    const support = { instancePath: ctx.instancePath, objectId: 'carrier', resultName: 'grasp' }
    const grasp = { id: 'end-effector', rig, support, fromSeconds: 0.04, toSeconds: 1.65 }
    const proximal = model.scene.getObjectByName('proximal')
    const base = model.scene.getObjectByName('work-base')
    const housing = model.scene.getObjectByName('joint-housing')
    const clip = (joints) => ctx.scene3d.character.bindClips('same-actor', joints, [{
      id: 'local-motion', from: 0, to: 1.65, mode: 'override', joints: Object.keys(joints),
      weight: () => 1,
      sample: () => Object.fromEntries(Object.keys(joints).map((name)=>[name,new ctx.three.Quaternion(0,0,1,0)]))
    }])
    const readRotation = () => [base.quaternion.toArray(), proximal.quaternion.toArray()]
    window.__readOwnershipRotation = readRotation
    if (clipFirst) clip(ctx.slots.case === 'base-first' ? {base} : {proximal})
    if (clipLate) el.probeOwnership = () => {
      const before = readRotation()
      let message
      try { clip({housing,proximal}) } catch (cause) { message = String(cause) }
      const after = readRotation()
      // A rejected mixed claim may not reserve a disjoint bone.
      clip({housing})(.25)
      return { message, before, after, disjoint: housing.quaternion.z !== 0 }
    }
    const other = paired ? await ctx.model(ctx.asset('assets/arm.gltf')) : null
    if (other) {
      if (nested) model.scene.getObjectByName('grip').add(other.scene)
      else ctx.scene.add(other.scene)
    }
    const second = other && { ...grasp, id: 'second-grip', rig: { root: nested ? model.scene : other.scene,
      skeleton: other.scene.getObjectByName('skeleton-mesh').skeleton, asset: 'assets/arm.gltf', joints: ['proximal','distal','grip'] } }
    const inner = ctx.slots.case === 'cross-inner'
    const far = ctx.slots.case === 'unreachable'
    const y = inner ? 1.32 : 0.61
    const children = new Set(ctx.scene.children)
    const dryCast = ctx.slots.case === 'independent'
    const row = { from: [-3,0,-1.6], to:[3,0,-1.6], count: 2, facing: 0, walk: 1 }
    el.take = ctx.scene3d.direct(ctx, {
      camera: { type: 'fixed', position: [3.2, 2.5, 5.2], lookAt: [0, 1, 0] },
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 48, azimuth: 30 } },
      pieces: { materials: { wood: { kind: 'wood', color: 'color.warning' } }, groups: [{
        id: 'carrier', from: [0,y,inner ? -0.94 : far ? 2.4 : 0.25], to: [0,y,inner ? 1.02 : far ? 2.6 : 0.73],
        parts: [{ kind: 'box', at: [0,.02,0], size: [.6,.12,.30], material: 'wood', topAnchors: { grasp: [0,0] } }]
      }] },
      ...(dryCast && { cast: { spectators: [row, {...row, sit: true}] } }),
      planarGrasps: ctx.slots.case === 'two-owners' ? [grasp, { ...grasp, id: 'same-bones' }]
        : ctx.slots.case === 'nested-reverse' ? [second, grasp] : second ? [grasp, second] : [grasp]
    })
    const carrier = ctx.scene.children.find((child) => !children.has(child)).children[0]
    const v = () => new ctx.three.Vector3()
    let acceptedView
    ctx.onBeforePaintFromView((view) => { acceptedView = view.clip })
    window.__readDrawnGrasp = () => {
      ctx.scene.updateMatrixWorld(true)
      const world = (name) => model.scene.getObjectByName(name).getWorldPosition(v())
      const target = carrier.localToWorld(v().set(0,.08,0))
      const visible = world('visible-end-effector')
      if (!acceptedView) throw Error('no adopted view to observe')
      const projected = visible.clone()
        .applyMatrix4(new ctx.three.Matrix4().fromArray(acceptedView.inverseWorld))
        .applyMatrix4(new ctx.three.Matrix4().fromArray(acceptedView.projection))
      const crowdMatrices = []
      if (dryCast) ctx.scene.traverse((item) => {
        if (item.isInstancedMesh) crowdMatrices.push(...item.instanceMatrix.array)
      })
      return { ...(dryCast && {crowdMatrices, water: !!ctx.scene.getObjectByName('water')}),
        target: target.toArray(), end: visible.toArray(), error: visible.distanceTo(target),
        ...(clipLate && {ownership:el.ownership}),
        ...(other && {otherError: other.scene.getObjectByName('visible-end-effector').getWorldPosition(v()).distanceTo(target)}),
        screen: [(projected.x + 1) * ctx.composition.width / 2, (1 - projected.y) * ctx.composition.height / 2],
        lengths: [world('proximal').distanceTo(world('distal')), world('distal').distanceTo(visible)] }
    }
  },
  drawAt({ el, clock }) {
    el.take.setFrame(clock)
    if(el.probeOwnership && !el.ownership && clock.localFrame / clock.fps >= .25) el.ownership=el.probeOwnership()
  }
}
`
)
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
try {
  const results = {}
  for (const variant of [
    'rig',
    'arm',
    'unreachable',
    'cross-inner',
    'two-owners',
    'independent',
    'nested-base',
    'nested-reverse',
    'clip-first',
    'base-first',
    'clip-late'
  ]) {
    const doc = JSON.parse(readFileSync(join(example, 'support-study.json'), 'utf8'))
    doc.composition.id = 'grasp-proof'
    doc.components[0].path = 'grasp-proof'
    doc.components[0].component.id = manifest.id
    doc.components[0].slots = { case: variant }
    const outDir = join(root, 'out', 'planar-grasp', variant)
    mkdirSync(outDir, { recursive: true })
    const { artifact } = await compileAssembly(doc, {
      root,
      outDir,
      themeId: doc.theme.base,
      theme: loadTheme(root, doc.theme.base)
    })
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: doc.composition.width, height: doc.composition.height })
      await page.goto(pathToFileURL(artifact.entry).href)
      const ready = await page.evaluate(async () => {
        try {
          await window.__ready
          return { ok: window.__renderSdk.ready?.ok === true }
        } catch (error) {
          return { ok: false, message: String(error), counters: window.__renderSdk.renderCounts }
        }
      })
      if (!['rig', 'arm', 'independent', 'clip-late'].includes(variant)) {
        assert.equal(ready.ok, false)
        assert.match(
          ready.message,
          variant === 'two-owners'
            ? /multiple writers/
            : variant.startsWith('nested-')
              ? /writes a fixed-base ancestor/
              : variant === 'clip-first' || variant === 'base-first'
                ? /E_CHARACTER_POSE_OWNERSHIP/
                : /E_POSE_GRASP_REACH/
        )
        assert.ok(Object.values(ready.counters).every((draws) => draws === 0))
        if (variant === 'clip-first' || variant === 'base-first')
          assert.deepEqual(await page.evaluate(() => window.__readOwnershipRotation()), [
            [0, 0, 0, 1],
            [0, 0, 0, 1]
          ])
        results[variant] = ready
        continue
      }
      assert.deepEqual(ready, { ok: true })
      const verify = async (frame) => {
        const evidence = await page.evaluate((displayFrame) => {
          window.__timelines['grasp-proof'].time(displayFrame / 24)
          return window.__readDrawnGrasp()
        }, frame)
        const png = await page.screenshot()
        const { width, height } = doc.composition
        const decoded = spawnSync(
          'ffmpeg',
          ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
          {
            input: Buffer.from(png),
            maxBuffer: width * height * 4 + 65536
          }
        )
        assert.equal(decoded.status, 0, decoded.stderr.toString())
        assert.equal(decoded.stdout.length, width * height * 4)
        const [x, y] = evidence.screen.map(Math.round)
        let markerPixels = 0
        for (let yy = y - 9; yy <= y + 9; yy++)
          for (let xx = x - 9; xx <= x + 9; xx++) {
            if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue
            const n = 4 * (yy * width + xx)
            const [r, g, b] = decoded.stdout.subarray(n, n + 3)
            if (g > 120 && g > r + 20 && g > b + 20) markerPixels++
          }
        if (!markerPixels) {
          writeFileSync(join(outDir, 'missing-marker-' + frame + '.png'), png)
          console.error(
            JSON.stringify({
              evidence,
              centerRgb: Array.from(decoded.stdout.subarray(4 * (y * width + x), 4 * (y * width + x) + 3))
            })
          )
        }
        assert.ok(
          markerPixels > 0,
          'actual PNG must contain the rendered end effector near its projected world position'
        )
        return { frame, evidence: { ...evidence, markerPixels }, png }
      }
      const rows = []
      for (let frame = 7; frame <= 22; frame++) {
        const { evidence, png } = await verify(frame)
        writeFileSync(join(outDir, frame + '.png'), png)
        rows.push({ frame, ...evidence, png: createHash('sha256').update(png).digest('hex') })
      }
      const replay = await verify(10)
      assert.deepEqual(replay.evidence.target, rows[3].target)
      assert.deepEqual(replay.evidence.end, rows[3].end)
      assert.equal(createHash('sha256').update(replay.png).digest('hex'), rows[3].png)
      assert.equal(new Set(rows.map(({ png }) => png)).size, rows.length)
      const error = Math.max(...rows.map(({ error }) => error))
      assert.ok(error < 1e-8)
      if (variant === 'clip-late') {
        const { ownership } = rows[0]
        assert.match(ownership.message, /E_CHARACTER_POSE_OWNERSHIP/)
        assert.deepEqual(ownership.before, ownership.after)
        assert.equal(ownership.disjoint, true)
      }
      if (variant === 'independent') {
        assert.ok(rows.every(({ otherError }) => otherError < 1e-8))
        assert.equal(rows[0].water, false)
        assert.ok(rows[0].crowdMatrices.length > 0 && rows[0].crowdMatrices.every(Number.isFinite))
        assert.notDeepEqual(rows[0].crowdMatrices, rows.at(-1).crowdMatrices)
        assert.deepEqual(replay.evidence.crowdMatrices, rows[3].crowdMatrices)
      }
      results[variant] = {
        frames: rows.length,
        error,
        lengths: rows[0].lengths,
        targets: rows.map(({ target }) => target)
      }
    } finally {
      await page.close()
    }
  }
  assert.deepEqual(results.rig.targets, results.arm.targets)
  assert.ok(results.rig.lengths[0] / results.rig.lengths[1] > 1.1)
  assert.ok(results.arm.lengths[0] / results.arm.lengths[1] < 0.45)
  console.log(JSON.stringify(results))
} finally {
  await browser.close()
}
