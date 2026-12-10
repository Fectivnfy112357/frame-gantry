/**
 * 渲染一条见证：场景文档 → 装配 → 语义机位 → 光照 → 软件光栅 → PNG + 诊断。
 *
 * 跑法：
 *   node --experimental-strip-types src/tooling/demo/render-shop.mjs
 *   node --experimental-strip-types src/tooling/demo/render-shop.mjs --variant b
 *
 * 渲染链路不读任何位图：唯一的外部输入是这份场景文档与材质/光照预设表。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  resolveScene, frameCamera, solveLighting, renderScene, diagnose, formatIssues, summarize,
  assertSemanticDoc, measureQuality, checkTargets, formatQuality
} from '../../../packages/engine/solid/src/index.ts'
import { encodePng } from '../../../packages/engine/authoring/src/rasterize/png.ts'
import { shopSceneDoc } from './shop-scene.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const args = process.argv.slice(2)
const variant = args.includes('--variant') ? args[args.indexOf('--variant') + 1] : 'a'

const VARIANTS = {
  a: { out: 'out/demo/store-3d', doc: {} },
  c: {
    out: 'out/demo/store-3d-c',
    doc: {
      // 第三张：同一套能力的另一处店——更窄的店面、清晨前最暗的一段、正对机位、长焦
      signText: 'NIGHTFALL',
      signSub: 'STORE',
      hoursText: '24',
      signWidth: 8.6,
      signHeight: 1.35,
      storeWidth: 7.6,
      glassHeight: 2.15,
      upperHeight: 1.4,
      bollardCount: 3,
      bollardPitch: 2.2,
      lightPreset: 'late-night',
      interior: 'open',
      exposureTarget: 0.036,
      shot: 'close',
      from: 'front',
      focal: 60,
      fill: 0.72,
      height: 1.75,
      pitch: -1
    }
  },
  b: {
    out: 'out/demo/store-3d-b',
    doc: {
      // 第二张：换店招尺寸、机位、时段（黄昏），证明不是写死一个场景
      signText: 'KISARAGI',
      signSub: 'DELI',
      hoursText: '10-22',
      signWidth: 6.8,
      signHeight: 0.95,
      storeWidth: 9.0,
      glassHeight: 2.6,
      upperHeight: 3.1,
      bollardCount: 4,
      bollardPitch: 2.6,
      lightPreset: 'late-night',
      interior: 'dim',
      exposureTarget: 0.036,
      shot: 'medium',
      from: 'front-right',
      focal: 45,
      fill: 0.95,
      height: 1.35,
      pitch: 4
    }
  }
}

const cfg = VARIANTS[variant] ?? VARIANTS.a
const doc = shopSceneDoc(cfg.doc)

// --probe <名字>：往同一份文档里注入一个真实缺陷，用来看诊断能不能抓住、给的改法对不对。
// 缺陷都是「作者会犯的错」：把落地物抬起来、把招牌做矮、把两件东西叠在一起。
const probe = args.includes('--probe') ? args[args.indexOf('--probe') + 1] : null
if (probe === 'float') {
  const bike = doc.instances.find((i) => i.as === 'bike')
  bike.nudge = { ...(bike.nudge ?? {}), y: 0.6 }
} else if (probe === 'scale') {
  const panel = doc.assets.store.parts.find((p) => p.id === 'signPanel')
  panel.shape = { ...panel.shape, size: [panel.shape.size[0], 0.42, panel.shape.size[2]] }
  doc.signLabel = { ...doc.signLabel, panelHeight: 0.42 }
} else if (probe === 'glassoff') {
  // 诊断用：把玻璃换成不透明深色，直接看室内到底有多亮
  const g = doc.assets.store.parts.find((p) => p.id === 'glass')
  g.look = 'panel.dark'
} else if (probe === 'clip') {
  const cone = doc.instances.find((i) => i.as === 'cone')
  cone.nudge = { x: 2.2, z: 0.9 }
}

// 1) 文档的语义面：不许出现矩阵/顶点表
const semantic = assertSemanticDoc(doc)
console.log('== 场景文档语义面 ==')
console.log('  违规键        :', semantic.ok ? '无' : semantic.pointers.join(', '))
console.log('  长数字数组(≥9):', semantic.longNumericArrays.length ? JSON.stringify(semantic.longNumericArrays) : '无')
console.log('  键总数 / 深度 :', semantic.keys, '/', semantic.maxDepth)

// 2) 装配
const t0 = Date.now()
const scene = resolveScene(doc)
const assembleMs = Date.now() - t0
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
const tris = scene.solids.reduce((n, s) => n + s.mesh.tri.length / 3, 0)

console.log('\n== 装配 ==')
console.log('  实体数 / 三角形:', scene.solids.length, '/', tris)
console.log('  装配耗时      :', assembleMs + ' ms')
console.log('  店面包围盒    :', storeBounds.min.map((v) => v.toFixed(2)).join(',') + ' → ' + storeBounds.max.map((v) => v.toFixed(2)).join(','))
console.log('  命名锚点/插槽 :', Object.keys(scene.frames).length, '个：', Object.keys(scene.frames).join(' '))
if (scene.warnings.length) console.log('  装配告警      :', scene.warnings.join(' | '))

// 3) 语义机位 + 光照
const aimFrame = doc.camera.aim ? scene.frames[doc.camera.aim] : undefined
if (doc.camera.aim && !aimFrame) throw new Error('camera.aim anchor missing: ' + doc.camera.aim)
const camera = frameCamera(doc.camera, { bounds: storeBounds }, aimFrame)
const lighting = solveLighting(doc.light, camera.azimuth)
console.log('\n== 机位与光照 ==')
console.log('  景别/焦段     :', camera.shot, '/' + camera.focal + 'mm', '  画幅', camera.width + '×' + camera.height, '  水平视场 ' + camera.fovX.toFixed(1) + '°')
console.log('  机位          :', camera.eye.map((v) => v.toFixed(2)).join(', '), '→', camera.target.map((v) => v.toFixed(2)).join(', '), '  距离 ' + camera.distance.toFixed(2) + ' m')
console.log('  光照          :', lighting.notes.join('；'))

// 4) 渲染
const label = doc.signLabel
const ph = label.panelHeight ?? 1.1
const signDecal = {
  kind: 'label',
  text: label.text,
  // 招牌文字是按面板高度算的贴花：字高、副标、24H 三块都跟着面板尺寸缩放
  blocks: [
    { text: label.text, height: ph * 0.40, ink: [0.02, 0.02, 0.02], at: [0.42, 0.55], tracking: 0.26 },
    { text: label.sub, height: ph * 0.095, ink: [0.05, 0.05, 0.05], at: [0.42, 0.26], tracking: 0.7 },
    { text: label.hours, height: ph * 0.26, ink: [0.02, 0.02, 0.02], at: [0.87, 0.6], tracking: 0.16 }
  ]
}

const points = doc.lights.map((l) => {
  const f = scene.frames[l.anchor]
  if (!f) throw new Error('light anchor missing: ' + l.anchor)
  const o = l.offset ?? {}
  return { at: l.anchor, role: l.role, p: [f.p[0] + (o.x ?? 0), f.p[1] + (o.y ?? 0), f.p[2] + (o.z ?? 0)] }
})

const { image, stats } = renderScene({
  solids: scene.solids,
  camera,
  lighting,
  points,
  groundY: 0,
  materialsOverride: { 'sign.panel': { decal: signDecal } }
})

const outDir = join(REPO, cfg.out)
mkdirSync(outDir, { recursive: true })
const png = encodePng({ width: image.width, height: image.height, data: image.data })
const pngPath = join(outDir, 'frame-00000.png')
writeFileSync(pngPath, png)

console.log('\n== 渲染 ==')
console.log(JSON.stringify(stats, null, 1))
console.log('  PNG           :', pngPath, '(' + (png.length / 1024).toFixed(0) + ' KB)')

// 4b) 画质目标（先量化，再判）
const metrics = measureQuality(image)
const checks = checkTargets(metrics, 'all')
const globalChecks = checks.filter((c) => !c.name.endsWith('*'))
console.log('\n== 画质目标（参考图实测 vs 本图；带 * 的与参考构图绑定）==')
console.log(formatQuality(checks))
console.log('  构图无关项 ' + globalChecks.filter((c) => c.pass).length + '/' + globalChecks.length +
  '，构图相关项 ' + checks.filter((c) => c.name.endsWith('*') && c.pass).length + '/' + checks.filter((c) => c.name.endsWith('*')).length)

// 5) 诊断
const issues = diagnose({ scene, camera, stats, quality: metrics, humanScale: 'adult-1.72', roles: doc.roles })
const sum = summarize(issues)
console.log('\n== 诊断（' + sum.errors + ' error / ' + sum.warns + ' warn / ' + sum.infos + ' info）==')
console.log(formatIssues(issues, 8))
console.log('\nissue codes:', JSON.stringify(issues.map((i) => i.code)))
