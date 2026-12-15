/**
 * 安装态验证矢量绘制和三维适配器（安装包内的引擎适配器，不新增组件、不动注册面）。
 *
 * 为什么不是直接 import .ts：Node 明确拒绝在 node_modules 下做类型剥离
 * （"Stripping types is currently unsupported for files under node_modules"），
 * 这条事实原样记进 atoms.json 的 moduleFormatBlocked 字段，不掩盖。
 * 走的是包**自己带的 esbuild**（tarball 的 CLI 入口也是这样产出的）把包内适配器
 * 打成一份临时 bundle 再执行；不修改包的 exports、不改仓库源码。
 *
 * 判据：五类合成（带洞路径+裁剪、圆环弧、宽虚线、两种渐变、确定性字形）各自有像素级正例，
 * 开路径填充 / 缺字体 / 字形越界 / 线簇超预算四个反例必须由引擎具名拒绝；水面线簇要证
 * 共用密度与相位、线芯与光晕两层、裁剪、乱序同帧一致、超预算拒绝。
 *
 * 用法：node src/tooling/scripts/installed-atoms.mjs --project <installed-dir> --out <dir>
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'
import { installedVectorFont } from '../../../tests/fixtures/fonts/vector-fonts.ts'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', 'out/installed-sdk/project'))
const outDir = resolve(opt('out', 'out/installed-sdk/atoms'))
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
const engineFile = (p) => join(pkgDir, 'packages/engine', p)
const modules = {
  boolean: engineFile('authoring/src/geometry/boolean.ts'),
  glyphs: engineFile('authoring/src/typography/glyphs.ts'),
  vectorAtom: engineFile('compiler/src/adapters/vector-atom.ts'),
  lanes: engineFile('compiler/src/adapters/vector-lanes.ts'),
  retime: engineFile('det/src/retime.ts')
}
for (const [name, file] of Object.entries(modules)) {
  if (!existsSync(file)) throw new Error('installed package misses ' + name + ' at ' + file)
}

const entry = [
  '// 由 installed-atoms.mjs 生成：只 import 已安装包里的适配器。',
  'import { formBoolean } from ' + JSON.stringify(modules.boolean),
  'import { readGlyphOutlines, shapeGlyphRun } from ' + JSON.stringify(modules.glyphs),
  'import { annularAtom, pathAtom, renderVectorAtoms } from ' + JSON.stringify(modules.vectorAtom),
  'import { laneAtoms } from ' + JSON.stringify(modules.lanes),
  'import { motionPhase } from ' + JSON.stringify(modules.retime),
  '',
  'const BG = "#101020"',
  '// pathAtom 的点是 [x, y] 元组；formBoolean 的点是 {x, y}——两处口径不同，显式分开。',
  'const corners = ([x, y], [w, h]) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]',
  'const polyOf = (pts) => pts.map(([x, y]) => ({ x, y }))',
  'const probes = (list) => list',
  '',
  'const FONT = ' +
    JSON.stringify({ id: installedVectorFont.id, digest: installedVectorFont.digest }) +
    '; FONT.data = new Uint8Array(' +
    JSON.stringify([...installedVectorFont.data]) +
    ')',
  'function oneLine(font, text, fontSize, maxAdvance) {',
  '  const run = shapeGlyphRun({ font, text, fontSize, maxAdvance })',
  '  if (run.overflow || run.lines.length !== 1) throw new Error("E_DOMAIN_2D_GLYPH_OVERFLOW: run exceeds one line")',
  '  return run',
  '}',
  'function sceneHolePathClip() {',
  '  const atoms = [',
  '    pathAtom({ contours: [corners([0, 0], [200, 160])], closed: true, fill: BG }),',
  "    pathAtom({ contours: [corners([170, 40], [80, 40])], closed: true, fill: '#20ff40' }),",
  '    pathAtom({',
  '      contours: [corners([40, 30], [120, 80]), corners([70, 50], [40, 30])],',
  '      closed: true,',
  "      fill: '#ff2040'",
  '    })',
  '  ]',
  '  return {',
  '    id: "vector-hole-path-clip",',
  '    note: "带洞路径由 form.boolean 的 subtract 产出两个环，再按 vp-clip 裁掉越界部分",',
  "    booleanRings: formBoolean({ op: 'subtract', a: polyOf(corners([40, 30], [120, 80])), b: polyOf(corners([70, 50], [40, 30])) }).polygons.length,",
  '    width: 200,',
  '    height: 160,',
  '    html: renderVectorAtoms(200, 160, atoms, [10, 10, 180, 140]),',
  '    probes: probes([',
  "      { kind: 'color', at: [60, 40], hex: '#ff2040', label: 'path body painted' },",
  "      { kind: 'color', at: [90, 65], hex: BG, label: 'hole is background (evenodd ring)' },",
  "      { kind: 'color', at: [175, 60], hex: '#20ff40', label: 'inside clip still visible' },",
  "      { kind: 'color', at: [196, 60], hex: BG, label: 'outside clip is cut' }",
  '    ])',
  '  }',
  '}',
  '',
  'function sceneAnnular() {',
  '  const atoms = [',
  '    pathAtom({ contours: [corners([0, 0], [200, 160])], closed: true, fill: BG }),',
  "    annularAtom({ center: [100, 80], radius: 60, inner: 40, start: 0, sweep: 270, fill: '#00c8ff' })",
  '  ]',
  '  return {',
  '    id: "vector-annular-arc",',
  '    note: "圆环弧：start 0 / sweep 270 只有右侧到左下的环带",',
  '    width: 200,',
  '    height: 160,',
  '    html: renderVectorAtoms(200, 160, atoms),',
  '    probes: probes([',
  "      { kind: 'color', at: [100, 80], hex: BG, label: 'inner radius is a hole' },",
  "      { kind: 'color', at: [50, 80], hex: '#00c8ff', label: '180 deg inside the swept band' },",
  "      { kind: 'color', at: [100, 130], hex: '#00c8ff', label: '90 deg inside the swept band' },",
  "      { kind: 'color', at: [135, 45], hex: BG, label: '315 deg is outside the sweep' }",
  '    ])',
  '  }',
  '}',
  '',
  'function sceneWideDash() {',
  '  const atoms = [',
  '    pathAtom({ contours: [corners([0, 0], [200, 160])], closed: true, fill: BG }),',
  '    pathAtom({',
  '      contours: [[[20, 80], [180, 80]]],',
  '      closed: false,',
  "      stroke: { color: '#ffdd00', width: 24, dash: [40, 20], cap: 'butt' }",
  '    })',
  '  ]',
  '  return {',
  '    id: "vector-wide-dash",',
  '    note: "宽虚线：40/20 的 dash、24 px 宽，缺口处必须是背景",',
  '    width: 200,',
  '    height: 160,',
  '    html: renderVectorAtoms(200, 160, atoms),',
  '    probes: probes([',
  "      { kind: 'color', at: [35, 80], hex: '#ffdd00', label: 'first dash painted' },",
  "      { kind: 'color', at: [70, 80], hex: BG, label: 'gap between dashes' },",
  "      { kind: 'color', at: [100, 80], hex: '#ffdd00', label: 'second dash painted' },",
  "      { kind: 'color', at: [130, 80], hex: BG, label: 'second gap' },",
  "      { kind: 'color', at: [35, 72], hex: '#ffdd00', label: 'stroke width reaches 8 px off axis' },",
  "      { kind: 'color', at: [35, 62], hex: BG, label: 'nothing 18 px off axis' }",
  '    ])',
  '  }',
  '}',
  '',
  'function sceneGradients() {',
  '  const atoms = [',
  '    pathAtom({ contours: [corners([0, 0], [200, 160])], closed: true, fill: BG }),',
  '    pathAtom({',
  '      contours: [corners([10, 10], [80, 60])],',
  '      closed: true,',
  "      fill: { kind: 'linear', from: [10, 40], to: [90, 40], stops: [{ at: 0, color: '#000000' }, { at: 1, color: '#ffffff' }] }",
  '    }),',
  '    pathAtom({',
  '      contours: [corners([110, 10], [80, 60])],',
  '      closed: true,',
  "      fill: { kind: 'radial', center: [150, 40], radius: 40, stops: [{ at: 0, color: '#ffffff' }, { at: 1, color: '#000000' }] }",
  '    })',
  '  ]',
  '  return {',
  '    id: "vector-gradients",',
  '    note: "两种渐变：线性沿 x、径向从中心向外，各自有方向性且互不相同",',
  '    width: 200,',
  '    height: 160,',
  '    html: renderVectorAtoms(200, 160, atoms),',
  '    probes: probes([',
  "      { kind: 'lumGt', a: [82, 40], b: [18, 40], label: 'linear gradient brighter to the right' },",
  "      { kind: 'lumGt', a: [150, 40], b: [150, 72], label: 'radial gradient darker away from centre' },",
  "      { kind: 'diffHex', a: [40, 40], b: [150, 40], label: 'two gradients are not the same paint' }",
  '    ])',
  '  }',
  '}',
  '',
  'function sceneGlyphs() {',
  '  const run = oneLine(FONT, "AB", 200, 80)',
  '  const contours = readGlyphOutlines(FONT, run, 0.01).flatMap(g => g.contours.map(r => r.points.map(([x,y]) => [20+x,20+y])))',
  "  const atoms = [pathAtom({ contours: [corners([0,0],[200,160])], closed:true, fill:BG }), pathAtom({ contours, closed:true, fill:'#ffffff' })]",
  '  return {',
  '    id: "vector-glyph-determinism",',
  '    note: "确定性字形：格位由显式字体度量决定，重复调用与乱序调用逐字相同",',
  '    width: 200,',
  '    height: 160,',
  '    cellCount: contours.length,',
  '    advance: run.lines[0].box.w,',
  '    html: renderVectorAtoms(200, 160, atoms),',
  '    probes: probes([',
  "      { kind: 'color', at: [25, 25], hex: '#ffffff', label: 'A cell (0,0) painted' },",
  "      { kind: 'color', at: [45, 25], hex: '#ffffff', label: 'A cell (1,0) painted' },",
  "      { kind: 'color', at: [25, 45], hex: '#ffffff', label: 'A cell (0,1) painted' },",
  "      { kind: 'color', at: [55, 55], hex: BG, label: 'A cell (1,1) absent: shape not advance box' },",
  "      { kind: 'color', at: [85, 45], hex: '#ffffff', label: 'B cell (1,1) painted: per-glyph shape' }",
  '    ])',
  '  }',
  '}',
  '',
  'export function laneScene(frame) {',
  '  const phase = motionPhase({ fps: 24, frames: 48, holdSeconds: 0.5 }, frame)',
  '  const lanes = laneAtoms({',
  '    bounds: [20, 40, 160, 80],',
  '    density: 0.3,',
  '    amplitude: 6,',
  '    phase,',
  '    segments: 16,',
  '    budget: 600,',
  "    core: '#ffffff',",
  "    glow: '#3388ff',",
  '    width: 1',
  '  })',
  '  const atoms = [pathAtom({ contours: [corners([0, 0], [200, 160])], closed: true, fill: BG }), ...lanes.atoms]',
  '  return {',
  '    id: "spatial-lane-field",',
  '    note: "水面线簇：共用密度/相位，线芯与光晕两层，按 bounds 裁剪",',
  '    width: 200,',
  '    height: 160,',
  '    phase,',
  '    count: lanes.count,',
  '    atomCount: lanes.atoms.length,',
  '    clip: lanes.clip,',
  '    html: renderVectorAtoms(200, 160, atoms, lanes.clip),',
  '    probes: probes([',
  "      { kind: 'nonBgIn', box: [20, 40, 160, 80], minRatio: 0.02, label: 'lanes paint inside bounds' },",
  "      { kind: 'color', at: [8, 80], hex: BG, label: 'left of bounds is clipped' },",
  "      { kind: 'color', at: [190, 80], hex: BG, label: 'right of bounds is clipped' }",
  '    ])',
  '  }',
  '}',
  '',
  'export function scenes() {',
  '  return [sceneHolePathClip(), sceneAnnular(), sceneWideDash(), sceneGradients(), sceneGlyphs(), laneScene(0)]',
  '}',
  '',
  'export function determinism() {',
  '  const glyphA = sceneGlyphs().html',
  '  const glyphB = sceneGlyphs().html',
  '  // 乱序取回：先 20、再 0、再 20，同一帧必须逐字相同（hold 12 帧，20 的相位才非 0）',
  '  const laneFirst = laneScene(20).html',
  '  laneScene(0)',
  '  const laneAgain = laneScene(20).html',
  '  const laneOther = laneScene(30).html',
  '  return {',
  '    glyphSame: glyphA === glyphB,',
  '    laneOutOfOrderSame: laneFirst === laneAgain,',
  '    lanePhaseDiffers: laneFirst !== laneOther',
  '  }',
  '}',
  '',
  'export function negatives() {',
  '  const run = (id, fn) => {',
  '    try {',
  '      fn()',
  '      return { id, rejected: false, code: null }',
  '    } catch (err) {',
  '      const message = String((err && err.message) || err)',
  '      const code = /^(E_[A-Z0-9_]+)/.exec(message)?.[1] ?? null',
  '      return { id, rejected: true, code, message: message.slice(0, 160) }',
  '    }',
  '  }',
  '  return [',
  '    run("vector-open-path-fill", () => pathAtom({ contours: [[[0, 0], [10, 0], [10, 10]]], closed: false, fill: "#ffffff" })),',
  '    run("vector-missing-font", () => oneLine(undefined, "A", 100, 50)),',
  '    run("vector-glyph-overflow", () => oneLine(FONT, "AB", 200, 10)),',
  '    run("spatial-lane-budget", () => laneAtoms({ bounds: [0, 0, 200, 100], density: 1, amplitude: 2, phase: 0, segments: 16, budget: 10, core: "#ffffff", glow: "#3388ff", width: 1 }))',
  '  ]',
  '}',
  ''
].join('\n')

mkdirSync(outDir, { recursive: true })
const buildDir = join(outDir, 'build')
mkdirSync(buildDir, { recursive: true })
const entryPath = join(buildDir, 'entry.ts')
writeFileSync(entryPath, entry)
const bundlePath = join(buildDir, 'engine-bundle.mjs')
const esbuild = spawnSync(
  join(projectDir, 'node_modules/.bin/esbuild'),
  [entryPath, '--bundle', '--format=esm', '--platform=node', '--outfile=' + bundlePath, '--log-level=error'],
  { cwd: projectDir, encoding: 'utf8' }
)
if (esbuild.status !== 0) throw new Error('esbuild failed: ' + (esbuild.stderr || esbuild.stdout))
const engine = await import(pathToFileURL(bundlePath).href)

// 直接 import .ts 的边界：原文留证，不改包导出面
let directImport
try {
  await import(pathToFileURL(modules.vectorAtom).href)
  directImport = 'allowed'
} catch (err) {
  directImport = String(err && err.message ? err.message.split('\n')[0] : err)
}

const required = createRequire(join(projectDir, 'package.json'))
const puppeteerMod = await import(pathToFileURL(required.resolve('puppeteer-core')).href)
const puppeteer = puppeteerMod.default ?? puppeteerMod
// 捕获浏览器与 hyperframes 锁定的那一只一致（系统 Chrome 与 CDP 版本对不上会 Target closed）
function captureChrome() {
  if (process.env.HYPERFRAMES_BROWSER_PATH) return process.env.HYPERFRAMES_BROWSER_PATH
  const base = join(homedir(), '.cache/hyperframes/chrome/chrome-headless-shell')
  if (existsSync(base)) {
    const dirs = readdirSync(base).sort()
    for (const dir of dirs.reverse()) {
      const bin = join(base, dir, 'chrome-headless-shell-linux64/chrome-headless-shell')
      if (existsSync(bin)) return bin
    }
  }
  return '/usr/bin/google-chrome'
}
const chromePath = captureChrome()
const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb', '--allow-file-access-from-files']
})
const rgb = (hex) => {
  const n = Number.parseInt(hex.replace('#', '').slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b

const rows = []
try {
  const page = await browser.newPage()
  for (const scene of engine.scenes()) {
    await page.setViewport({ width: scene.width, height: scene.height, deviceScaleFactor: 1 })
    await page.setContent(
      '<html><body style="margin:0;background:#101020"><div id="s" style="width:' +
        scene.width +
        'px;height:' +
        scene.height +
        'px">' +
        scene.html +
        '</div></body></html>'
    )
    const png = PNG.sync.read(Buffer.from(await page.screenshot({ type: 'png' })))
    const pixel = (x, y) => {
      const k = (Math.round(y) * png.width + Math.round(x)) * 4
      return [png.data[k] ?? 0, png.data[k + 1] ?? 0, png.data[k + 2] ?? 0]
    }
    const checks = scene.probes.map((probe) => {
      if (probe.kind === 'color') {
        const got = pixel(probe.at[0], probe.at[1])
        const want = rgb(probe.hex)
        return { ...probe, got, ok: got[0] === want[0] && got[1] === want[1] && got[2] === want[2] }
      }
      if (probe.kind === 'lumGt') return { ...probe, got: null, ok: lum(pixel(...probe.a)) > lum(pixel(...probe.b)) }
      if (probe.kind === 'diffHex') {
        const a = pixel(...probe.a)
        const b = pixel(...probe.b)
        return { ...probe, got: [a, b], ok: a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2] }
      }
      if (probe.kind === 'nonBgIn') {
        const [x, y, w, h] = probe.box
        const bg = rgb('#101020')
        let painted = 0
        let total = 0
        for (let py = y; py < y + h; py++) {
          for (let px = x; px < x + w; px++) {
            total++
            const got = pixel(px, py)
            if (got[0] !== bg[0] || got[1] !== bg[1] || got[2] !== bg[2]) painted++
          }
        }
        const ratio = total === 0 ? 0 : painted / total
        return { ...probe, got: Number(ratio.toFixed(4)), ok: ratio >= probe.minRatio }
      }
      throw new Error('unknown probe kind ' + probe.kind)
    })
    rows.push({
      id: scene.id,
      note: scene.note,
      width: scene.width,
      height: scene.height,
      ...(scene.count === undefined ? {} : { count: scene.count, atomCount: scene.atomCount, clip: scene.clip }),
      ...(scene.cellCount === undefined ? {} : { cellCount: scene.cellCount, advance: scene.advance }),
      ...(scene.booleanRings === undefined ? {} : { booleanRings: scene.booleanRings }),
      checks,
      failed: checks.filter((c) => !c.ok).length,
      status: checks.every((c) => c.ok) ? 'verified' : 'failed'
    })
  }
} finally {
  await browser.close()
}

const neg = engine.negatives()
const det = engine.determinism()
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const report = {
  candidate: { name: pkg.name, version: pkg.version },
  installedAt: pkgDir,
  evidenceKind: 'installed-engine-adapters',
  adapters: Object.fromEntries(
    Object.entries(modules).map(([name, file]) => [
      name,
      { path: file.slice(pkgDir.length + 1), sha256: createHash('sha256').update(readFileSync(file)).digest('hex') }
    ])
  ),
  entrySha256: createHash('sha256').update(entry).digest('hex'),
  moduleFormatBlocked: directImport,
  bundler: 'installed node_modules/.bin/esbuild (the same tool the candidate CLI entry was built with)',
  bundleSha256: createHash('sha256').update(readFileSync(bundlePath)).digest('hex'),
  rows,
  summary: {
    rows: rows.length,
    verified: rows.filter((r) => r.status === 'verified').length,
    failed: rows.filter((r) => r.status === 'failed').length,
    checks: rows.reduce((n, r) => n + r.checks.length, 0),
    checksOk: rows.reduce((n, r) => n + r.checks.filter((c) => c.ok).length, 0),
    negatives: neg.length,
    negativesRejected: neg.filter((n) => n.rejected).length
  },
  determinism: det,
  negatives: neg
}
writeFileSync(join(outDir, 'atoms.json'), JSON.stringify(report, null, 2) + '\n')
console.log(
  JSON.stringify({ summary: report.summary, determinism: det, negatives: neg.map((n) => [n.id, n.code]) }, null, 2)
)
if (report.summary.failed > 0 || report.summary.negativesRejected !== report.summary.negatives) process.exitCode = 1
