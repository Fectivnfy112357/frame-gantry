/**
 * 检查安装包的尺度参照、声明驱动的尾迹/材质、镜绑定产位姿、三类反例。
 *
 * 判定链全部来自安装包（compiler / schema / authoring 的私有子路径），渲染走安装后的 CLI；
 * 直接 import .ts 被 Node 的 node_modules 类型剥离限制挡住（原文记进 moduleFormatBlocked），
 * 因此用包自带 esbuild 打 bundle；不改包导出面。
 *
 * 旧候选（--old-project）只作**反例对照**：它不读声明曲线，正好用来验证
 * 「声明改了、画面没变」与「画面与声明不符」会被审计检出。
 *
 * 用法：node src/tooling/scripts/installed-camera-motion.mjs --project <installed-dir> [--old-project <dir>] --out <dir>
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', 'out/installed-sdk/project'))
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const oldProjectDir = opt('old-project', '') ? resolve(opt('old-project', '')) : null
const outDir = resolve(opt('out', 'out/installed-sdk/camera-motion'))
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
const oldBin = oldProjectDir ? join(oldProjectDir, 'node_modules/.bin/framegantry') : null
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
if (oldProjectDir && !existsSync(oldBin)) throw new Error('no installed old package at ' + oldBin)
const engineFile = (p) => join(pkgDir, 'packages/engine', p)
const modules = {
  compile: engineFile('compiler/src/assembly.ts'),
  record: engineFile('schema/src/internal/structure-record.ts'),
  atoms: engineFile('authoring/src/internal.ts')
}
for (const [name, file] of Object.entries(modules))
  if (!existsSync(file)) throw new Error('missing ' + name + ' at ' + file)

const NL = String.fromCharCode(10)
const entry = [
  '// 由 installed-camera-motion.mjs 生成：只 import 已安装包里的引擎模块。',
  'import { compileAssembly, interpretAssembly } from ' + JSON.stringify(modules.compile),
  'import { readStructureRecord } from ' + JSON.stringify(modules.record),
  'import { resolveScale, resolveResponse, auditTrailBinding, auditResponseRealization, auditResponseBinding } from ' +
    JSON.stringify(modules.atoms),
  "import { existsSync as __exists, readFileSync as __read } from 'node:fs'",
  'function loadTheme(root, id) {',
  '  const p = root + "/components/themes/" + id + "/theme.json"',
  '  return __exists(p) ? JSON.parse(__read(p, "utf8")) : null',
  '}',
  'export { resolveScale, resolveResponse, auditTrailBinding, auditResponseRealization, auditResponseBinding }',
  'export async function compile(doc, outDir) {',
  '  const root = ' + JSON.stringify(pkgDir),
  '  const compiled = await compileAssembly(doc, {',
  '    root,',
  '    outDir,',
  '    packagedComponentRoot: root + "/components",',
  '    toolchainRoot: root,',
  '    theme: loadTheme(root, doc.theme.base),',
  '    themeId: doc.theme.base,',
  '  })',
  '  return { record: readStructureRecord(compiled.artifact), entry: compiled.artifact.entry }',
  '}',
  'export function interpret(doc) {',
  '  const root = ' + JSON.stringify(pkgDir),
  '  const manifest = JSON.parse(__read(root + "/components/shots/scale-flight/manifest.json", "utf8"))',
  '  const out = interpretAssembly(doc, {',
  '    ok: true,',
  '    faults: [],',
  '    components: doc.components.map((c) => ({',
  '      declaredPath: c.path,',
  '      instancePath: c.path,',
  '      id: c.component.id,',
  '      version: c.component.version,',
  '      stage: c.stage,',
  '      dir: root + "/components/shots/scale-flight",',
  '      rootKind: "packaged",',
  '      manifest',
  '    })),',
  '    roots: [{ kind: "packaged", path: root + "/components" }],',
  '    extras: []',
  '  })',
  '  return out.faults.map((f) => ({ code: f.code, pointer: f.pointer }))',
  '}',
  ''
].join(NL)

mkdirSync(outDir, { recursive: true })
const buildDir = join(outDir, 'build')
mkdirSync(buildDir, { recursive: true })
writeFileSync(join(buildDir, 'entry.ts'), entry)
const bundlePath = join(buildDir, 'engine-bundle.mjs')
const built = spawnSync(
  join(projectDir, 'node_modules/.bin/esbuild'),
  [
    join(buildDir, 'entry.ts'),
    '--bundle',
    '--format=esm',
    '--platform=node',
    '--outfile=' + bundlePath,
    '--external:esbuild',
    '--log-level=error'
  ],
  { cwd: projectDir, encoding: 'utf8' }
)
if (built.status !== 0) throw new Error('esbuild failed: ' + (built.stderr || built.stdout))
const engine = await import(pathToFileURL(bundlePath).href)

let moduleFormatBlocked
try {
  await import(pathToFileURL(modules.atoms).href)
  moduleFormatBlocked = 'allowed'
} catch (err) {
  moduleFormatBlocked = String(err && err.message ? err.message.split(NL)[0] : err)
}

// 反例夹具：伪造尾迹组件（故意固定长度）。装配的额外根必须在项目根内部，
// 所以把它从仓库夹具复制进安装工程的 installed-fixtures/shots/forged-trail，再在装配图里声明 extras。
const fixtureSrc = join(repoRoot, 'tests/fixtures/structure-evidence/forged-trail')
const fixtureDst = join(projectDir, 'installed-fixtures/shots/forged-trail')
rmSync(join(projectDir, 'installed-fixtures'), { recursive: true, force: true })
mkdirSync(dirname(fixtureDst), { recursive: true })
cpSync(fixtureSrc, fixtureDst, { recursive: true })

const W = 320
const H = 180
const FRAMES = 48
const SUBJECT_HEIGHT = 1.6
const REFERENCE_HEIGHT = 1.0
const FRAMING = 0.3
const FOV = 35
const tanHalf = Math.tan((FOV * Math.PI) / 180 / 2)
const aspect = W / H

function docOf(over = {}) {
  const slots = { speed: over.speed ?? 12, altitude: over.altitude ?? 0.6 }
  const response = over.noResponse
    ? {}
    : {
        response: {
          stage: 'three',
          from: 0,
          to: FRAMES - 1,
          curve: { kind: 'linear', gain: over.gain ?? 20, cap: over.cap ?? 1.8 },
          binds: over.binds ?? 'speed',
          ...(over.source ? { source: over.source } : {})
        }
      }
  return {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: 'installed-camera-motion-' + (over.tag ?? 'base'),
      width: W,
      height: H,
      fps: 24,
      durationFrames: FRAMES,
      seed: 13
    },
    theme: { base: 'dark-grid' },
    ...(over.componentId ? { roots: { extras: over.extras ?? ['installed-fixtures'] } } : {}),
    components: [
      {
        path: 'flight',
        component: { id: over.componentId ?? 'shot.scale-flight', version: '1.0.0' },
        stage: 'three',
        slots
      }
    ],
    camera: {
      shots: [
        {
          from: 0,
          to: FRAMES - 1,
          subject: 'flight',
          reference: { stage: 'three' },
          ...(over.noScale
            ? {}
            : {
                scale: {
                  subjectHeight: SUBJECT_HEIGHT,
                  referenceHeight: REFERENCE_HEIGHT,
                  unit: 'meter',
                  framing: FRAMING
                }
              }),
          view: { azimuth: over.azimuth ?? 0, elevation: over.elevation ?? 0, fov: FOV },
          ...response
        }
      ]
    }
  }
}

function render(name, doc, which = 'new') {
  const project = which === 'old' ? oldProjectDir : projectDir
  const exe = which === 'old' ? oldBin : bin
  const work = join(outDir, which === 'old' ? 'old-' + name : name)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  const docPath = join(work, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(doc, null, 2) + NL)
  const proc = spawnSync(exe, ['render', '--assembly', docPath, '--json', '--out', join(work, 'run')], {
    cwd: project,
    encoding: 'utf8',
    timeout: 900000
  })
  const line = (proc.stdout ?? '').split(NL).find((l) => l.trim().startsWith('{'))
  const payload = line ? JSON.parse(line) : null
  return {
    work,
    exit: proc.status,
    frames: payload?.frames ?? 0,
    framesDir: join(work, 'run/frames'),
    stderr: (proc.stderr ?? '').slice(0, 600)
  }
}

const framePath = (dir, frame) => join(dir, 'frame_' + String(frame + 1).padStart(6, '0') + '.png')
const frameOf = (dir, frame) => PNG.sync.read(readFileSync(framePath(dir, frame)))
const digestOfFrame = (dir, frame) =>
  createHash('sha256')
    .update(readFileSync(framePath(dir, frame)))
    .digest('hex')

/** 强调色像素（#38bdf8）：场景色调映射只缩亮度、保持色比，所以用 b/r 比值而不是绝对亮度。 */
const isAccent = (r, g, b) => b > 2.5 * r + 15 && b > 40
function countAccent(png, x0 = 0, x1 = png.width) {
  let n = 0
  for (let y = 0; y < png.height; y++) {
    for (let x = x0; x < x1; x++) {
      const k = (y * png.width + x) * 4
      if (isAccent(png.data[k], png.data[k + 1], png.data[k + 2])) n++
    }
  }
  return n
}
/**
 * 尾迹像素长度：左半幅、craft 所在高度带里强调色像素的 x 跨度。
 * 只算「带内至少 2 行都命中」的列：单像素杂点（尾迹末端 AA 或背面反光）会把长度虚增十来个像素，
 * 而尾迹主体厚度 ~2.4 px，两行阈值不会削掉主体。阈值偏保守，结果记在 trace 里可复核。
 */
function trailPx(png, cy) {
  const columns = new Map()
  for (let y = Math.max(0, cy - 8); y <= Math.min(png.height - 1, cy + 8); y++) {
    for (let x = 0; x < Math.floor(png.width / 2); x++) {
      const k = (y * png.width + x) * 4
      if (isAccent(png.data[k], png.data[k + 1], png.data[k + 2])) columns.set(x, (columns.get(x) ?? 0) + 1)
    }
  }
  let min = Infinity
  let max = -1
  for (const [x, n] of columns) {
    if (n < 2) continue
    if (x < min) min = x
    if (x > max) max = x
  }
  return { px: max >= 0 ? max - min + 1 : 0, x0: max >= 0 ? min : null, x1: max >= 0 ? max : null, cols: columns.size }
}
/** 材质响应板的内区平均亮度（板固定在世界 x=3.6、y=0；位置不动才量得出「材质变了」）。 */
function boardMean(png, rect) {
  let sum = 0
  let n = 0
  for (let y = rect.y0; y <= rect.y1; y++) {
    for (let x = rect.x0; x <= rect.x1; x++) {
      const k = (y * png.width + x) * 4
      sum += (png.data[k] + png.data[k + 1] + png.data[k + 2]) / 3
      n++
    }
  }
  return n > 0 ? Number((sum / n).toFixed(2)) : 0
}
/** 竖直杆的像素高度：数目标列带里亮度 > 60 的行数（杆是浅色，地面与背景是暗色）。 */
function measureColumn(png, cx) {
  let rows = 0
  for (let y = 0; y < png.height; y++) {
    let hit = false
    for (let x = cx - 3; x <= cx + 3 && !hit; x++) {
      const k = (y * png.width + x) * 4
      if ((png.data[k] + png.data[k + 1] + png.data[k + 2]) / 3 > 60) hit = true
    }
    if (hit) rows++
  }
  return rows
}

const scale = engine.resolveScale(
  { subjectHeight: SUBJECT_HEIGHT, referenceHeight: REFERENCE_HEIGHT, unit: 'meter', framing: FRAMING },
  { fov: FOV, frameHeightPx: H }
)
const pxPerUnit = Number(scale.pxPerUnit.toFixed(6))
const xPx = (xWorld, depth) => Math.round(((xWorld / (depth * tanHalf * aspect)) * 0.5 + 0.5) * W)
const yPx = (yWorld) => Math.round(H / 2 - yWorld * scale.pxPerUnit)

// 1) 尺度参照：机位由 scale 解出，成片里 1.0 单位高的参照杆要量出对应像素高
const mastDepth = scale.distance + 1.5
const mastX = xPx(2.5, mastDepth)
const scaleRun = render('scale-base', docOf({ tag: 'scale' }))
const scalePng = frameOf(scaleRun.framesDir, 0)
const measuredMastPx = measureColumn(scalePng, mastX)
const expectedMastPx = Math.round((REFERENCE_HEIGHT * H) / (2 * mastDepth * tanHalf))
const scaleRow = {
  distance: Number(scale.distance.toFixed(6)),
  pxPerUnit,
  expectedMastPx,
  measuredMastPx,
  deltaPct: Number((((measuredMastPx - expectedMastPx) / expectedMastPx) * 100).toFixed(2)),
  mastColumn: mastX,
  ok: Math.abs(measuredMastPx - expectedMastPx) / expectedMastPx <= 0.12
}

// 主体在 z=0、相机在 z=distance：屏幕坐标由同一把尺子换算（与 scale 的 pxPerUnit 同口径）
const craftY = yPx(0.6 - 0.4)
const boardRect = {
  x0: xPx(3.6, scale.distance) - 10,
  x1: xPx(3.6, scale.distance) + 10,
  y0: yPx(0) - 10,
  y1: yPx(0) + 10
}

// 2) 声明驱动画面：同一速度、只改声明 cap，画面必须变，且尾迹像素长度要等于 cap × px/单位
const capArm = (cap) => {
  const run = render('cap-' + cap, docOf({ tag: 'cap' + cap, speed: 30, cap }))
  const png = frameOf(run.framesDir, 11)
  return { cap, exit: run.exit, trailPx: trailPx(png, craftY).px, digest: digestOfFrame(run.framesDir, 11) }
}
const capSmall = capArm(0.5)
const capLarge = capArm(1.8)
const declarationAudit = engine.auditResponseRealization({
  pxPerUnit,
  samples: [
    { cap: capSmall.cap, trailPx: capSmall.trailPx, frameDigest: capSmall.digest },
    { cap: capLarge.cap, trailPx: capLarge.trailPx, frameDigest: capLarge.digest }
  ]
})
const declaration = {
  frame: 11,
  speed: 30,
  pxPerUnit,
  samples: [
    { cap: capSmall.cap, trailPx: capSmall.trailPx, digest: capSmall.digest },
    { cap: capLarge.cap, trailPx: capLarge.trailPx, digest: capLarge.digest }
  ],
  digestEqual: capSmall.digest === capLarge.digest,
  expectedPx: [Number((capSmall.cap * pxPerUnit).toFixed(2)), Number((capLarge.cap * pxPerUnit).toFixed(2))],
  audit: declarationAudit,
  ok: !(capSmall.digest === capLarge.digest) && capSmall.trailPx < capLarge.trailPx && declarationAudit.ok
}

// 3) 材质随速度变化：同一 cap/gain，只改 speed；响应板亮度必须变（板位置不动）
const materialSpeedArm = (speed) => {
  const run = render('mat-speed-' + speed, docOf({ tag: 'mat-s' + speed, speed, cap: 1.8 }))
  const png = frameOf(run.framesDir, 11)
  return { speed, boardMean: boardMean(png, boardRect), trailPx: trailPx(png, craftY).px }
}
const matSpeedLow = materialSpeedArm(8)
const matSpeedHigh = materialSpeedArm(30)
const materialSpeed = {
  boardRect,
  low: matSpeedLow,
  high: matSpeedHigh,
  boardDeltaPct: Number(
    (((matSpeedHigh.boardMean - matSpeedLow.boardMean) / Math.max(1e-9, matSpeedLow.boardMean)) * 100).toFixed(2)
  ),
  ok: matSpeedHigh.boardMean > matSpeedLow.boardMean * 1.15 && matSpeedHigh.trailPx > matSpeedLow.trailPx
}

// 4) 材质随高度变化：binds=height、source=altitude（高度在组件里叫 altitude），gain 按高度量级给
const materialHeightArm = (altitude) => {
  const run = render(
    'mat-height-' + altitude,
    docOf({ tag: 'mat-h' + altitude, speed: 12, altitude, cap: 1.8, gain: 3, binds: 'height', source: 'altitude' })
  )
  const png = frameOf(run.framesDir, 11)
  return { height: altitude, boardMean: boardMean(png, boardRect), trailPx: trailPx(png, yPx(altitude - 0.4)).px }
}
const matHeightLow = materialHeightArm(0.2)
const matHeightHigh = materialHeightArm(2.4)
const materialHeight = {
  boardRect,
  binds: 'height',
  source: 'altitude',
  gain: 3,
  low: matHeightLow,
  high: matHeightHigh,
  boardDeltaPct: Number(
    (((matHeightHigh.boardMean - matHeightLow.boardMean) / Math.max(1e-9, matHeightLow.boardMean)) * 100).toFixed(2)
  ),
  ok: matHeightHigh.boardMean > matHeightLow.boardMean * 1.15 && matHeightHigh.trailPx > matHeightLow.trailPx
}

// 5) 尾迹随速度：新包按声明解（8/16/30/40），审计要与绑定量同向；伪拖影是恒定读数
const trailArm = (speed) => {
  const run = render('trail-' + speed, docOf({ tag: 'trail' + speed, speed, cap: 1.8 }))
  const png = frameOf(run.framesDir, 11)
  return { speed, exit: run.exit, trailPx: trailPx(png, craftY).px, accentPx: countAccent(png) }
}
const t8 = trailArm(8)
const t16 = trailArm(16)
const t30 = trailArm(30)
const t40 = trailArm(40)
const trailAudit = engine.auditTrailBinding([
  { frame: 11, value: t8.speed, trailPx: t8.trailPx },
  { frame: 11, value: t16.speed, trailPx: t16.trailPx },
  { frame: 11, value: t30.speed, trailPx: t30.trailPx }
])
const fakeAudit = engine.auditTrailBinding([
  { frame: 11, value: 8, trailPx: 300 },
  { frame: 11, value: 16, trailPx: 300 },
  { frame: 11, value: 30, trailPx: 300 }
])
const trailRow = {
  samples: [t8, t16, t30, t40].map((x) => ({ speed: x.speed, trailPx: x.trailPx, accentPx: x.accentPx })),
  monotonic: t8.trailPx < t16.trailPx && t16.trailPx < t30.trailPx,
  audit: trailAudit,
  fakeAudit,
  ok:
    t8.trailPx < t16.trailPx &&
    t16.trailPx < t30.trailPx &&
    trailAudit.ok &&
    fakeAudit.code === 'E_RESPONSE_TRAIL_NOT_BOUND'
}

// 5b) 声明绑定审计：期望长度要按声明曲线对账；伪造尾迹（固定长度）必须在安装态被检出
const forgedArm = (speed) => {
  const run = render(
    'forged-' + speed,
    docOf({ tag: 'forged' + speed, speed, cap: 1.8, componentId: 'shot.forged-trail' })
  )
  const png = frameOf(run.framesDir, 11)
  return { speed, exit: run.exit, frames: run.frames, trailPx: trailPx(png, craftY).px, stderr: run.stderr }
}
const f8 = forgedArm(8)
const f16 = forgedArm(16)
const f30 = forgedArm(30)
const bindingPositive = engine.auditResponseBinding({
  curve: { kind: 'linear', gain: 20, cap: 1.8 },
  pxPerUnit,
  samples: [
    { value: t8.speed, trailPx: t8.trailPx },
    { value: t16.speed, trailPx: t16.trailPx },
    { value: t30.speed, trailPx: t30.trailPx },
    { value: t40.speed, trailPx: t40.trailPx }
  ]
})
const bindingForged = engine.auditResponseBinding({
  curve: { kind: 'linear', gain: 20, cap: 1.8 },
  pxPerUnit,
  samples: [
    { value: f8.speed, trailPx: f8.trailPx },
    { value: f16.speed, trailPx: f16.trailPx },
    { value: f30.speed, trailPx: f30.trailPx }
  ]
})
const bindingRow = {
  fixture:
    'tests/fixtures/structure-evidence/forged-trail（复制进安装工程 installed-fixtures/shots/forged-trail，装配图 roots.extras 声明）',
  positive: bindingPositive,
  forged: bindingForged,
  forgedSamples: [f8, f16, f30].map((x) => ({ speed: x.speed, trailPx: x.trailPx, frames: x.frames })),
  ok: bindingPositive.ok && bindingForged.code === 'E_RESPONSE_TRAIL_FORGED'
}

// 6) 遮挡响应：craft 在遮挡柱后面时，柱前出现强调色标记
const hiddenRun = render('occlusion-hidden', docOf({ tag: 'hidden' }))
const farRun = render('occlusion-far', docOf({ tag: 'far' }))
const hiddenPng = frameOf(hiddenRun.framesDir, 24)
const farPng = frameOf(farRun.framesDir, 4)
const center = [W / 2 - 30, W / 2 + 30]
const hiddenMarkerPx = countAccent(hiddenPng, center[0], center[1])
const farMarkerPx = countAccent(farPng, center[0], center[1])
const occlusionRow = {
  hiddenFrame: { frame: 24, accentPxInCenter: hiddenMarkerPx },
  farFrame: { frame: 4, accentPxInCenter: farMarkerPx },
  ok: hiddenMarkerPx > 200 && farMarkerPx === 0
}

// 7) 镜绑定产位姿：记录 confirmed、方位角改变画面
const az0 = await engine.compile(docOf({ tag: 'az0', azimuth: 10 }), join(outDir, 'compile-az0'))
const az40 = await engine.compile(docOf({ tag: 'az40', azimuth: 40 }), join(outDir, 'compile-az40'))
const cam0 = az0.record?.camera
const cam40 = az40.record?.camera
const pos0 = cam0?.value?.frames?.[0]?.position ?? null
const pos40 = cam40?.value?.frames?.[0]?.position ?? null
const px0 = frameOf(render('az10-run', docOf({ tag: 'az10', azimuth: 10 })).framesDir, 10)
const px40 = frameOf(render('az40-run', docOf({ tag: 'az40', azimuth: 40 })).framesDir, 10)
const cameraRow = {
  status: cam0?.status ?? null,
  source: cam0?.source ?? null,
  frames: cam0?.value?.frames?.length ?? 0,
  positionAz10: pos0,
  positionAz40: pos40,
  positionsDiffer: JSON.stringify(pos0) !== JSON.stringify(pos40),
  pixelsDiffer: Buffer.compare(px0.data, px40.data) !== 0,
  ok:
    cam0?.status === 'confirmed' &&
    cam0?.source === 'solve' &&
    JSON.stringify(pos0) !== JSON.stringify(pos40) &&
    Buffer.compare(px0.data, px40.data) !== 0
}

// 8) 反例 A：声明了绑定曲线却没有 scale → 解释器拒绝 + CLI 11/0 帧
const noScaleDoc = docOf({ tag: 'noscale', noScale: true })
const noScaleFaults = engine.interpret(noScaleDoc)
const noScaleRun = render('no-scale', noScaleDoc)
const noScaleRow = {
  faults: noScaleFaults,
  cliExit: noScaleRun.exit,
  cliFrames: noScaleRun.frames,
  stderrHit: /E_ASM_R4_SCALE_MISSING/.test(noScaleRun.stderr),
  ok:
    noScaleFaults[0]?.code === 'E_ASM_R4_SCALE_MISSING' &&
    noScaleRun.exit === 11 &&
    noScaleRun.frames === 0 &&
    /E_ASM_R4_SCALE_MISSING/.test(noScaleRun.stderr)
}

// 9) 反例 B：绑定源不在主体声明的输入里 → 具名拒绝（不拿别的槽位顶替）
const missingSourceDoc = docOf({ tag: 'missing', source: 'nope' })
const missingSourceFaults = engine.interpret(missingSourceDoc)
const missingSourceRun = render('missing-source', missingSourceDoc)
const missingSourceRow = {
  faults: missingSourceFaults,
  cliExit: missingSourceRun.exit,
  cliFrames: missingSourceRun.frames,
  stderrHit: /E_ASM_R4_RESPONSE_SLOT_MISSING/.test(missingSourceRun.stderr),
  ok:
    missingSourceFaults[0]?.code === 'E_ASM_R4_RESPONSE_SLOT_MISSING' &&
    missingSourceRun.exit === 11 &&
    missingSourceRun.frames === 0 &&
    /E_ASM_R4_RESPONSE_SLOT_MISSING/.test(missingSourceRun.stderr)
}

// 10) 反例 C：旧候选不读声明——同一 speed 只改声明 cap，画面与尾迹都不变；声明与画面不符被检出
let oldDeclaration = null
let oldMismatch = null
let oldTrailAudit = null
if (oldProjectDir) {
  const oldArm = (cap, speed) => {
    const run = render('cap-' + cap + '-speed-' + speed, docOf({ tag: 'old-c' + cap, speed, cap }), 'old')
    const png = frameOf(run.framesDir, 11)
    return { cap, speed, exit: run.exit, trailPx: trailPx(png, craftY).px, digest: digestOfFrame(run.framesDir, 11) }
  }
  const oldSmall = oldArm(0.5, 30)
  const oldLarge = oldArm(1.8, 30)
  const oldAudit = engine.auditResponseRealization({
    pxPerUnit,
    samples: [
      { cap: oldSmall.cap, trailPx: oldSmall.trailPx, frameDigest: oldSmall.digest },
      { cap: oldLarge.cap, trailPx: oldLarge.trailPx, frameDigest: oldLarge.digest }
    ]
  })
  oldDeclaration = {
    frame: 11,
    speed: 30,
    samples: [
      { cap: oldSmall.cap, trailPx: oldSmall.trailPx, digest: oldSmall.digest },
      { cap: oldLarge.cap, trailPx: oldLarge.trailPx, digest: oldLarge.digest }
    ],
    digestEqual: oldSmall.digest === oldLarge.digest,
    audit: oldAudit,
    ok: oldAudit.code === 'E_RESPONSE_UNCHANGED' && oldSmall.digest === oldLarge.digest
  }
  // 声明与画面不符：旧包按组件常量出尾迹（绑定量与封顶都没兑现）；两臂都用真实渲染
  const oldMiA = oldArm(0.5, 30)
  const oldMiB = oldArm(0.8, 8)
  const oldMisAudit = engine.auditResponseRealization({
    pxPerUnit,
    samples: [
      { cap: oldMiA.cap, trailPx: oldMiA.trailPx, frameDigest: oldMiA.digest },
      { cap: oldMiB.cap, trailPx: oldMiB.trailPx, frameDigest: oldMiB.digest }
    ]
  })
  oldMismatch = {
    samples: [
      { cap: oldMiA.cap, speed: oldMiA.speed, trailPx: oldMiA.trailPx },
      { cap: oldMiB.cap, speed: oldMiB.speed, trailPx: oldMiB.trailPx }
    ],
    audit: oldMisAudit,
    ok: oldMisAudit.code === 'E_RESPONSE_NOT_REALIZED'
  }
  const old30 = oldArm(1.8, 30)
  const old40 = oldArm(1.8, 40)
  oldTrailAudit = engine.auditTrailBinding([
    { frame: 11, value: old30.speed, trailPx: old30.trailPx },
    { frame: 11, value: old40.speed, trailPx: old40.trailPx }
  ])
}
const oldPackage = {
  installedAt: oldProjectDir,
  declaration: oldDeclaration,
  mismatch: oldMismatch,
  trailAudit: oldTrailAudit,
  ok: oldDeclaration?.ok === true && oldMismatch?.ok === true && oldTrailAudit?.code === 'E_RESPONSE_TRAIL_NOT_BOUND'
}

const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const checks = [
  scaleRow.ok,
  declaration.ok,
  materialSpeed.ok,
  materialHeight.ok,
  trailRow.ok,
  bindingRow.ok,
  occlusionRow.ok,
  cameraRow.ok,
  noScaleRow.ok,
  missingSourceRow.ok,
  oldPackage.ok
]
const report = {
  candidate: { name: pkg.name, version: pkg.version },
  installedAt: pkgDir,
  moduleFormatBlocked,
  scale: scaleRow,
  declaration,
  material: { speed: materialSpeed, height: materialHeight },
  trail: trailRow,
  binding: bindingRow,
  occlusion: occlusionRow,
  camera: cameraRow,
  negatives: { noScale: noScaleRow, missingSource: missingSourceRow, oldPackage },
  summary: {
    cases: checks.length,
    ok: checks.filter(Boolean).length,
    failed: checks.filter((x) => !x).length
  }
}
writeFileSync(join(outDir, 'camera-motion.json'), JSON.stringify(report, null, 2) + NL)
console.log(JSON.stringify(report.summary))
console.log(
  JSON.stringify(
    {
      declaration: { audit: declaration.audit, digestEqual: declaration.digestEqual, samples: declaration.samples },
      materialSpeed: { low: matSpeedLow, high: matSpeedHigh, ok: materialSpeed.ok },
      materialHeight: { low: matHeightLow, high: matHeightHigh, ok: materialHeight.ok },
      trail: trailRow.samples,
      binding: { positive: bindingPositive, forged: bindingForged, forgedSamples: bindingRow.forgedSamples },
      oldPackage
    },
    null,
    1
  )
)
if (report.summary.failed > 0) process.exitCode = 1
