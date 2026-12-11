/**
 * QP4-04 的 A03 安装态证据：尺度参照、速度/高度响应、镜绑定产位姿。
 *
 * 判定链全部来自候选包（compiler / schema / authoring 的私有子路径），渲染走安装后的 CLI；
 * 直接 import .ts 被 Node 的 node_modules 类型剥离限制挡住（原文记进 moduleFormatBlocked），
 * 因此用包自带 esbuild 打 bundle；不改包导出面。
 *
 * 用法：node src/tooling/scripts/qp4-install-a03.mjs --project <installed-dir> --out <dir>
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', 'out/quality-convergence/QP4/inst'))
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/a03'))
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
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
  '// 由 qp4-install-a03.mjs 生成：只 import 已安装包里的引擎模块。',
  'import { compileAssembly, interpretAssembly } from ' + JSON.stringify(modules.compile),
  'import { readStructureRecord } from ' + JSON.stringify(modules.record),
  'import { resolveScale, resolveResponse, auditTrailBinding } from ' + JSON.stringify(modules.atoms),
  "import { existsSync as __exists, readFileSync as __read } from 'node:fs'",
  'function loadTheme(root, id) {',
  '  const p = root + "/components/themes/" + id + "/theme.json"',
  '  return __exists(p) ? JSON.parse(__read(p, "utf8")) : null',
  '}',
  'export { resolveScale, resolveResponse, auditTrailBinding }',
  'export async function compile(doc, outDir) {',
  '  const root = ' + JSON.stringify(pkgDir),
  '  const compiled = await compileAssembly(doc, {',
  '    root,',
  '    outDir,',
  '    packagedComponentRoot: root + "/components",',
  '    toolchainRoot: root,',
  '    theme: loadTheme(root, doc.theme.base),',
  '    themeId: doc.theme.base',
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

const W = 320
const H = 180
const FRAMES = 48
const SUBJECT_HEIGHT = 1.6
const REFERENCE_HEIGHT = 1.0
const FRAMING = 0.3
const FOV = 35

function docOf(over = {}) {
  return {
    assemblyVersion: 'qpa/1.0.0',
    composition: {
      id: 'qp4-a03-' + (over.tag ?? 'base'),
      width: W,
      height: H,
      fps: 24,
      durationFrames: FRAMES,
      seed: 13
    },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'flight',
        component: { id: 'shot.scale-flight', version: '1.0.0' },
        stage: 'three',
        slots: { speed: over.speed ?? 12, altitude: over.altitude ?? 0.6 }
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
          ...(over.noScale
            ? { response: { stage: 'three', from: 0, to: FRAMES - 1, curve: { kind: 'linear', gain: 20, cap: 1.8 } } }
            : {})
        }
      ]
    }
  }
}

function render(name, doc) {
  const work = join(outDir, name)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  const docPath = join(work, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(doc, null, 2) + NL)
  const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(work, 'run')], {
    cwd: projectDir,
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

// 1) 尺度参照：机位由 scale 解出，成片里 1.0 单位高的参照杆要量出对应像素高
const scale = engine.resolveScale(
  { subjectHeight: SUBJECT_HEIGHT, referenceHeight: REFERENCE_HEIGHT, unit: 'meter', framing: FRAMING },
  { fov: FOV, frameHeightPx: H }
)
const mastDepth = scale.distance + 1.5
const tanHalf = Math.tan((FOV * Math.PI) / 180 / 2)
const aspect = W / H
const xs = (xWorld, zDepth) => Math.round(((xWorld / (zDepth * tanHalf * aspect)) * 0.5 + 0.5) * W)
const mastX = xs(2.5, mastDepth)
const base = render('scale-base', docOf({ tag: 'scale' }))
const basePng = PNG.sync.read(readFileSync(framePath(base.framesDir, 0)))
const measuredMastPx = measureColumn(basePng, mastX)
const expectedMastPx = Math.round((REFERENCE_HEIGHT * H) / (2 * mastDepth * tanHalf))
const scaleRow = {
  distance: Number(scale.distance.toFixed(6)),
  pxPerUnit: Number(scale.pxPerUnit.toFixed(6)),
  expectedMastPx,
  measuredMastPx,
  deltaPct: Number((((measuredMastPx - expectedMastPx) / expectedMastPx) * 100).toFixed(2)),
  mastColumn: mastX,
  ok: Math.abs(measuredMastPx - expectedMastPx) / expectedMastPx <= 0.12
}

// 2) 速度绑定尾迹：同帧三档速度，量尾迹像素；封顶档（30 vs 40）不许再长
const trailAt = (speed) => {
  const run = render('trail-' + speed, docOf({ tag: 'trail' + speed, speed }))
  const png = PNG.sync.read(readFileSync(framePath(run.framesDir, 10)))
  return { speed, exit: run.exit, accentPx: countAccent(png) }
}
const t8 = trailAt(8)
const t16 = trailAt(16)
const t30 = trailAt(30)
const t40 = trailAt(40)
const audit = engine.auditTrailBinding([
  { frame: 10, value: t8.speed, trailPx: t8.accentPx },
  { frame: 10, value: t16.speed, trailPx: t16.accentPx },
  { frame: 10, value: t30.speed, trailPx: t30.accentPx }
])
const fakeAudit = engine.auditTrailBinding([
  { frame: 10, value: 8, trailPx: 300 },
  { frame: 10, value: 16, trailPx: 300 },
  { frame: 10, value: 30, trailPx: 300 }
])
const capDelta = Math.abs(t40.accentPx - t30.accentPx) / Math.max(1, t30.accentPx)
const trailRow = {
  samples: [t8, t16, t30, t40].map((x) => ({ speed: x.speed, accentPx: x.accentPx })),
  monotonic: t8.accentPx < t16.accentPx && t16.accentPx < t30.accentPx,
  capWithin5Pct: capDelta <= 0.05,
  capDeltaPct: Number((capDelta * 100).toFixed(2)),
  audit,
  fakeAudit,
  ok:
    t8.accentPx < t16.accentPx &&
    t16.accentPx < t30.accentPx &&
    capDelta <= 0.05 &&
    audit.ok &&
    fakeAudit.code === 'E_RESPONSE_TRAIL_NOT_BOUND'
}

// 3) 遮挡响应：craft 在遮挡柱后面时，柱前出现强调色标记
const hiddenRun = render('occlusion-hidden', docOf({ tag: 'hidden' }))
const farRun = render('occlusion-far', docOf({ tag: 'far' }))
const hiddenPng = PNG.sync.read(readFileSync(framePath(hiddenRun.framesDir, 24)))
const farPng = PNG.sync.read(readFileSync(framePath(farRun.framesDir, 4)))
const center = [W / 2 - 30, W / 2 + 30]
const hiddenMarkerPx = countAccent(hiddenPng, center[0], center[1])
const farMarkerPx = countAccent(farPng, center[0], center[1])
const occlusionRow = {
  hiddenFrame: { frame: 24, accentPxInCenter: hiddenMarkerPx },
  farFrame: { frame: 4, accentPxInCenter: farMarkerPx },
  ok: hiddenMarkerPx > 200 && farMarkerPx === 0
}

// 4) 镜绑定产位姿：记录 confirmed、方位角改变画面
const az0 = await engine.compile(docOf({ tag: 'az0', azimuth: 10 }), join(outDir, 'compile-az0'))
const az40 = await engine.compile(docOf({ tag: 'az40', azimuth: 40 }), join(outDir, 'compile-az40'))
const cam0 = az0.record?.camera
const cam40 = az40.record?.camera
const pos0 = cam0?.value?.frames?.[0]?.position ?? null
const pos40 = cam40?.value?.frames?.[0]?.position ?? null
const px0 = PNG.sync.read(
  readFileSync(framePath(render('az10-run', docOf({ tag: 'az10', azimuth: 10 })).framesDir, 10))
)
const px40 = PNG.sync.read(
  readFileSync(framePath(render('az40-run', docOf({ tag: 'az40', azimuth: 40 })).framesDir, 10))
)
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

// 5) 反例：无参照（绑定曲线但没 scale）→ interpret 具名拒绝；CLI 也拒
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

const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const report = {
  candidate: { name: pkg.name, version: pkg.version },
  installedAt: pkgDir,
  moduleFormatBlocked,
  scale: scaleRow,
  trail: trailRow,
  occlusion: occlusionRow,
  camera: cameraRow,
  noScale: noScaleRow,
  summary: {
    cases: 5,
    ok: [scaleRow.ok, trailRow.ok, occlusionRow.ok, cameraRow.ok, noScaleRow.ok].filter(Boolean).length,
    failed: [scaleRow.ok, trailRow.ok, occlusionRow.ok, cameraRow.ok, noScaleRow.ok].filter((x) => !x).length
  }
}
writeFileSync(join(outDir, 'a03.json'), JSON.stringify(report, null, 2) + NL)
console.log(JSON.stringify(report.summary))
console.log(
  JSON.stringify(
    {
      scale: scaleRow,
      trail: {
        samples: trailRow.samples,
        audit: trailRow.audit,
        fake: trailRow.fakeAudit,
        capDeltaPct: trailRow.capDeltaPct
      },
      occlusion: occlusionRow,
      camera: {
        status: cameraRow.status,
        source: cameraRow.source,
        positionsDiffer: cameraRow.positionsDiffer,
        pixelsDiffer: cameraRow.pixelsDiffer
      },
      noScale: noScaleRow
    },
    null,
    1
  )
)
if (report.summary.failed > 0) process.exitCode = 1
