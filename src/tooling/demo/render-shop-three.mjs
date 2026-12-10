/**
 * 3D demo 的第二条渲染路径：同一份场景 → three 的 WebGLRenderer（headless Chrome + SwiftShader）。
 *
 * 跑法：
 *   node --experimental-strip-types src/tooling/demo/render-shop-three.mjs
 *   node --experimental-strip-types src/tooling/demo/render-shop-three.mjs --frames 8
 *
 * 判据（本脚本自己量的，不引用门禁）：
 *   1. 同一场景经 WebGL 出帧：先单帧，再整段（整段 = 同一场景绕目标点做 ±3° 环绕，逐帧重渲）
 *   2. 同机同版本重复：两次独立会话 + 同会话重复帧，比较 RGBA 与 PNG 的 sha256
 *   3. 不读外部图像：bundle 内不得出现纹理加载/网络取图调用
 *   4. 与软件光栅版对比：MAE / RMSE / PSNR / 中位亮度差 / 大差异像素占比
 *
 * 只读场景文档与引擎预设，不读任何位图。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  resolveScene, frameCamera, solveLighting, renderScene, assertSemanticDoc
} from '../../../packages/engine/solid/src/index.ts'
import { openWebGLRenderer, readBrowserBundle } from '../../../packages/engine/solid/src/render/webgl.ts'
import {
  SWIFTSHADER_FLAGS, CAPTURE_BROWSER, findCaptureBrowser, detectChromeVersion
} from '../../../packages/engine/runtime/src/render-env.ts'
import { LOCKED_VERSIONS } from '../../../packages/engine/runtime/src/chrome-lock.ts'
import { encodePng } from '../../../packages/engine/authoring/src/rasterize/png.ts'
import { shopSceneDoc } from './shop-scene.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out/demo/store-3d-three')
const args = process.argv.slice(2)
const argVal = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const FRAMES = Number(argVal('--frames', '8'))
const ORBIT_DEG = Number(argVal('--orbit', '3'))

const sha = (buf) => createHash('sha256').update(buf).digest('hex')

function orbitCamera(cam, deg) {
  const t = cam.target
  const dx = cam.eye[0] - t[0]
  const dz = cam.eye[2] - t[2]
  const a = (deg * Math.PI) / 180
  const eye = [t[0] + dx * Math.cos(a) - dz * Math.sin(a), cam.eye[1], t[2] + dx * Math.sin(a) + dz * Math.cos(a)]
  return { ...cam, eye }
}

function compare(a, b) {
  const n = a.width * a.height
  let sumAbs = 0
  let sumSq = 0
  let big = 0
  let sumA = 0
  let sumB = 0
  const la = new Float32Array(n)
  const lb = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const ar = a.data[i * 4], ag = a.data[i * 4 + 1], ab = a.data[i * 4 + 2]
    const br = b.data[i * 4], bg = b.data[i * 4 + 1], bb = b.data[i * 4 + 2]
    const d = (Math.abs(ar - br) + Math.abs(ag - bg) + Math.abs(ab - bb)) / 3
    sumAbs += d
    sumSq += d * d
    if (d > 16) big++
    const l1 = (0.2126 * ar + 0.7152 * ag + 0.0722 * ab) / 255
    const l2 = (0.2126 * br + 0.7152 * bg + 0.0722 * bb) / 255
    la[i] = l1
    lb[i] = l2
    sumA += l1
    sumB += l2
  }
  const mae = sumAbs / n
  const rmse = Math.sqrt(sumSq / n)
  const psnr = rmse > 0 ? 20 * Math.log10(255 / (rmse * 255 / 255)) : Infinity
  // 亮度相关系数：判断「结构是否同源」比逐像素差更能说明问题（同一几何、不同着色模型）
  const mA = sumA / n
  const mB = sumB / n
  let cov = 0
  let va = 0
  let vb = 0
  for (let i = 0; i < n; i++) {
    const da = la[i] - mA
    const db = lb[i] - mB
    cov += da * db
    va += da * da
    vb += db * db
  }
  const median = (arr) => {
    const s = Float32Array.from(arr).sort()
    return s[Math.floor(s.length / 2)]
  }
  return {
    mae: +mae.toFixed(3),
    rmse: +rmse.toFixed(3),
    psnrDb: +psnr.toFixed(2),
    bigDiffShare: +(big / n).toFixed(4),
    lumaMeanThree: +mA.toFixed(4),
    lumaMeanSoft: +mB.toFixed(4),
    lumaMedianThree: +median(la).toFixed(4),
    lumaMedianSoft: +median(lb).toFixed(4),
    lumaPearson: +(cov / Math.sqrt(va * vb) || 0).toFixed(3)
  }
}

// ---- 场景（与 render-shop.mjs 同一份文档、同一条装配/机位/光照链）
const doc = shopSceneDoc({})
const semantic = assertSemanticDoc(doc)
const scene = resolveScene(doc)
const storeSolids = scene.solids.filter((s) => s.id.startsWith('store.'))
const storeBounds = (() => {
  let min = [Infinity, Infinity, Infinity]
  let max = [-Infinity, -Infinity, -Infinity]
  for (const s of storeSolids) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], s.bounds.min[k])
      max[k] = Math.max(max[k], s.bounds.max[k])
    }
  }
  return { min, max }
})()
const aimFrame = doc.camera.aim ? scene.frames[doc.camera.aim] : undefined
const camera = frameCamera(doc.camera, { bounds: storeBounds }, aimFrame)
const lighting = solveLighting(doc.light, camera.azimuth)
const label = doc.signLabel
const ph = label.panelHeight ?? 1.1
const signDecal = {
  kind: 'label',
  text: label.text,
  blocks: [
    { text: label.text, height: ph * 0.4, ink: [0.02, 0.02, 0.02], at: [0.42, 0.55], tracking: 0.26 },
    { text: label.sub, height: ph * 0.095, ink: [0.05, 0.05, 0.05], at: [0.42, 0.26], tracking: 0.7 },
    { text: label.hours, height: ph * 0.26, ink: [0.02, 0.02, 0.02], at: [0.87, 0.6], tracking: 0.16 }
  ]
}
const points = doc.lights.map((l) => {
  const f = scene.frames[l.anchor]
  const o = l.offset ?? {}
  return { at: l.anchor, role: l.role, p: [f.p[0] + (o.x ?? 0), f.p[1] + (o.y ?? 0), f.p[2] + (o.z ?? 0)] }
})
const renderInput = {
  solids: scene.solids,
  camera,
  lighting,
  points,
  groundY: 0,
  materialsOverride: { 'sign.panel': { decal: signDecal } }
}

// ---- 浏览器：锁版本 + SwiftShader
const browserPath = findCaptureBrowser(process.env, process.env.HOME ?? '/root') ?? process.env.HYPERFRAMES_BROWSER_PATH
if (!browserPath) throw new Error('找不到锁版本的 chrome-headless-shell（' + CAPTURE_BROWSER.glob + '）')
const observed = detectChromeVersion(browserPath)

mkdirSync(OUT, { recursive: true })
console.log('== 环境 ==')
console.log('  浏览器        :', browserPath)
console.log('  版本（期望/实测）:', LOCKED_VERSIONS.chrome, '/', observed)
console.log('  GL 参数       :', SWIFTSHADER_FLAGS.join(' '))
console.log('  场景          : 实体', scene.solids.length, '/ 三角形', scene.solids.reduce((n, s) => n + s.mesh.tri.length / 3, 0), '/ 语义违规', semantic.ok ? 0 : semantic.pointers.length)

const opts = { browserPath, expectedChromeVersion: LOCKED_VERSIONS.chrome, glArgs: SWIFTSHADER_FLAGS }

// ---- 1) 单帧（第一次会话）
const s1 = await openWebGLRenderer(renderInput, opts)
console.log('\n== WebGL 会话 ==')
console.log('  bundle / 启动 / init:', s1.detail.bundleMs + ' / ' + s1.detail.launchMs + ' / ' + s1.detail.initMs + ' ms')
console.log('  GL            : three r' + s1.detail.threeRevision, '|', s1.detail.glVersion, '|', s1.detail.glRenderer)
console.log('  曝光（解算/原始）:', s1.detail.exposure.toFixed(4), '/', s1.detail.probeRaw.toFixed(4), ' 探针中位', s1.detail.probeMedianLinear.toFixed(5))

const f1 = await s1.render()
const png1 = encodePng(f1.image)
const path1 = join(OUT, 'frame-00000.png')
writeFileSync(path1, png1)
console.log('  单帧          :', f1.timing.wallMs + ' ms（render ' + f1.timing.renderMs.toFixed(1) + ' / read ' + f1.timing.readMs.toFixed(1) + '）',
  '| 唯一三角形', f1.stats.triangles, '（three 提交', s1.detail.trianglesSubmittedByThree + '，含阴影 pass 与双面）', '| meanLuma', f1.stats.meanLuma.toFixed(5), '| PNG', (png1.length / 1024).toFixed(0) + ' KB')

// ---- 2) 重复性：同会话第二帧 + 两次独立会话
const f1b = await s1.render()
const shaRgba1 = sha(Buffer.from(f1.image.data.buffer))
const shaRgba1b = sha(Buffer.from(f1b.image.data.buffer))
await s1.close()

const s2 = await openWebGLRenderer(renderInput, opts)
const f2 = await s2.render()
const shaRgba2 = sha(Buffer.from(f2.image.data.buffer))
const png2 = encodePng(f2.image)
const shaPng1 = sha(png1)
const shaPng2 = sha(png2)
writeFileSync(join(OUT, 'frame-00000-repeat.png'), png2)
console.log('\n== 重复性（同机同版本）==')
console.log('  RGBA  sha256  :', shaRgba1)
console.log('  同会话第2帧   :', shaRgba1b, shaRgba1 === shaRgba1b ? '一致' : '不一致')
console.log('  第二次会话    :', shaRgba2, shaRgba1 === shaRgba2 ? '一致' : '不一致')
console.log('  PNG   sha256  :', shaPng1, '/', shaPng2, shaPng1 === shaPng2 ? '一致' : '不一致')

// ---- 3) 整段：同一场景绕目标点 ±ORBIT_DEG 环绕，逐帧重渲
const frameAngles = Array.from({ length: FRAMES }, (_, i) => (FRAMES === 1 ? 0 : -ORBIT_DEG + (2 * ORBIT_DEG * i) / (FRAMES - 1)))
const tSeg0 = Date.now()
const threeFrames = []
for (const [i, deg] of frameAngles.entries()) {
  const cam = orbitCamera(camera, deg)
  const r = await s2.render({ eye: cam.eye, target: cam.target })
  threeFrames.push(r.timing.wallMs)
  if (i === 0 || i === FRAMES - 1) writeFileSync(join(OUT, 'seg-' + String(i).padStart(5, '0') + '.png'), encodePng(r.image))
}
const threeSegMs = Date.now() - tSeg0
await s2.close()

const tSoft0 = Date.now()
const softFrames = []
let softFirst = null
for (const [i, deg] of frameAngles.entries()) {
  const cam = orbitCamera(camera, deg)
  const t0 = Date.now()
  const r = renderScene({ ...renderInput, camera: cam })
  softFrames.push(Date.now() - t0)
  if (i === 0) softFirst = r
}
const softSegMs = Date.now() - tSoft0

console.log('\n== 整段（' + FRAMES + ' 帧，±' + ORBIT_DEG + '° 环绕）==')
console.log('  WebGL  : 总', threeSegMs + ' ms | 每帧', threeFrames.map((v) => v.toFixed(0)).join(','), '| 均值', (threeSegMs / FRAMES).toFixed(0) + ' ms')
console.log('  软件   : 总', softSegMs + ' ms | 每帧', softFrames.join(','), '| 均值', (softSegMs / FRAMES).toFixed(0) + ' ms')
console.log('  单帧对比: WebGL', f1.timing.wallMs + ' ms（含 readback+传输）', 'vs 软件', softFirst.stats.ms + ' ms')

// ---- 4) 画面差异（同一帧、同一相机、同一几何）
const diff = compare(f1.image, softFirst.image)
console.log('\n== 画面差异（frame 0，WebGL vs 软件光栅）==')
console.log('  MAE', diff.mae, '| RMSE', diff.rmse, '| PSNR', diff.psnrDb + ' dB', '| |Δ|>16 占比', (diff.bigDiffShare * 100).toFixed(1) + '%')
console.log('  中位亮度 WebGL', diff.lumaMedianThree, 'vs 软件', diff.lumaMedianSoft, '| 均值', diff.lumaMeanThree, 'vs', diff.lumaMeanSoft, '| 亮度相关', diff.lumaPearson)

// ---- 5) 「不读外部图像」的代码级取证：注入浏览器的 bundle 里不得有取纹理/发请求的入口
const bundleCode = await readBrowserBundle()
const externalRead = /TextureLoader|CubeTextureLoader|ImageLoader|new Image\(|fetch\(|XMLHttpRequest|\.load\(/.test(bundleCode)
console.log('\n== 外部图像 ==')
console.log('  bundle 内纹理/网络加载调用:', externalRead ? '存在' : '无')

const report = {
  env: { browserPath, chromeExpected: LOCKED_VERSIONS.chrome, chromeObserved: observed, glFlags: SWIFTSHADER_FLAGS, gl: s1.detail.glRenderer, three: s1.detail.threeRevision },
  session: { bundleMs: s1.detail.bundleMs, launchMs: s1.detail.launchMs, initMs: s1.detail.initMs, exposure: s1.detail.exposure },
  determinism: { rgba1: shaRgba1, rgbaSameSession: shaRgba1b, rgbaSecondSession: shaRgba2, png1: shaPng1, png2: shaPng2 },
  singleFrame: { webglWallMs: f1.timing.wallMs, webglRenderMs: +f1.timing.renderMs.toFixed(1), webglReadMs: +f1.timing.readMs.toFixed(1), softwareMs: softFirst.stats.ms, triangles: f1.stats.triangles, trianglesSubmittedByThree: s1.detail.trianglesSubmittedByThree, drawCalls: f1.timing.drawCalls },
  segment: { frames: FRAMES, orbitDeg: ORBIT_DEG, webglTotalMs: threeSegMs, webglMeanMs: +(threeSegMs / FRAMES).toFixed(1), softwareTotalMs: softSegMs, softwareMeanMs: +(softSegMs / FRAMES).toFixed(1) },
  diff,
  externalImageReads: externalRead
}
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
console.log('\n产物：' + path1 + ' / segment / report.json')
