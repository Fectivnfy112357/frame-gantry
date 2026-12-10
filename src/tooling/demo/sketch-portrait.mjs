/**
 * demo：只用四类底层工具画一个人物（**全文没有一个像素坐标**）。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/sketch-portrait.mjs
 * 产物：out/demo/sketch-portrait/portrait.png（1191×606，pitch=10 网点）
 * 只看解算与诊断不出图：NO_RENDER=1 ...
 *
 * 这份文档里出现的数字只有三类，都不是坐标：
 *   · 比例（u/v ∈ 0..1、剖面 [高度 → 半宽]）；
 *   · 命名单位（{ unit: 'head', k } = 头高的几分之一）；
 *   · 格数（{ cells: n } = 几个网点格）。
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderSketch, resolveSketch } from '../../../packages/engine/authoring/src/sketch.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'sketch-portrait')

const canvas = { width: 1191, height: 606 }

/** 画面：黑底亮点（ink 映射：点面积随音调增长）——亮的东西点大，暗的东西点小。 */
const screen = {
  kind: 'halftone',
  pitch: 10,
  angle: 0,
  dotShape: 'round',
  regions: [
    {
      id: 'region.noir',
      ground: '#0e0f10',
      ink: '#e9e9e6',
      radius: { min: 0, max: 0.42 },
      mapping: 'ink',
      polarity: 'screen'
    }
  ]
}

/**
 * 人物：正面半身。所有部件只写「角色 + 走势 + 比例」。
 * 帧（坐标系）一律是**更早声明的部件的包围盒**：head = hair.back 的框，face 在 head 里。
 */
const parts = [
  {
    // 头发外轮廓：剖面的「高度 → 半宽」，半宽是画布宽度的比例
    id: 'hair.back',
    tone: 'shadow',
    shape: {
      kind: 'profile',
      frame: 'canvas',
      center: 0.5,
      ridge: [
        [0.07, 0.045],
        [0.11, 0.115],
        [0.17, 0.152],
        [0.3, 0.166],
        [0.46, 0.166],
        [0.6, 0.15],
        [0.71, 0.118],
        [0.8, 0.062]
      ]
    }
  },
  {
    // 脸：剖面在「头」这个帧里，颧骨最宽、下颌收、下巴窄
    id: 'face',
    tone: 'light',
    shape: {
      kind: 'profile',
      frame: 'hair.back',
      center: 0.5,
      ridge: [
        [0.1, 0.24],
        [0.15, 0.355],
        [0.24, 0.405],
        [0.4, 0.425],
        [0.55, 0.418],
        [0.66, 0.372],
        [0.76, 0.28],
        [0.83, 0.155],
        [0.86, 0.045]
      ]
    }
  },
  {
    // 头顶发盖：同一个帧里的第二个剖面，和 hair.back 同角色 → 由引擎自动拉开点径
    id: 'hair.cap',
    tone: 'shadow',
    shape: {
      kind: 'profile',
      frame: 'hair.back',
      center: 0.5,
      ridge: [
        [0.0, 0.34],
        [0.06, 0.44],
        [0.16, 0.47],
        [0.26, 0.45],
        [0.33, 0.36],
        [0.37, 0.18]
      ]
    }
  },
  {
    // 刘海：一条束带沿「额头」阵列 4 份（repeat），上宽下尖（cap1: 'point'）
    id: 'hair.bang',
    tone: 'ink',
    repeat: {
      count: 4,
      from: { frame: 'face', u: 0.17, v: 0.06 },
      to: { frame: 'face', u: 0.83, v: 0.06 }
    },
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.17, v: 0.06 },
      to: { frame: 'face', u: 0.17, v: 0.3 },
      w0: { of: 'face', dim: 'w', k: 0.13 },
      w1: { cells: 1 },
      bend: 0.1,
      cap0: 'flat',
      cap1: 'point'
    }
  },
  {
    // 眼白：只画一只，mirror 出另一只（对称的唯一入口）
    id: 'eye.white',
    tone: 'highlight',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.3, v: 0.44, rx: { of: 'face', dim: 'w', k: 0.12 }, ry: { of: 'face', dim: 'h', k: 0.09 } }
  },
  {
    id: 'eye.iris',
    tone: 'shadow',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.3, v: 0.45, rx: { of: 'face', dim: 'w', k: 0.065 }, ry: { of: 'face', dim: 'w', k: 0.062 } }
  },
  {
    id: 'eye.pupil',
    tone: 'ink',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.3, v: 0.46, rx: { of: 'face', dim: 'w', k: 0.022 }, ry: { of: 'face', dim: 'w', k: 0.022 } }
  },
  {
    id: 'eye.glint',
    tone: 'highlight',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.285, v: 0.425, rx: { of: 'face', dim: 'w', k: 0.012 }, ry: { of: 'face', dim: 'w', k: 0.012 } }
  },
  {
    // 睫毛：一条束带（上宽下窄），宽度按格给
    id: 'eye.lash',
    tone: 'ink',
    mirror: true,
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.185, v: 0.395 },
      to: { frame: 'face', u: 0.415, v: 0.383 },
      w0: { cells: 2 },
      w1: { cells: 2 },
      cap0: 'round',
      cap1: 'round'
    }
  },
  {
    // 眉：宽度用「头高」这个命名单位
    id: 'brow',
    tone: 'ink',
    mirror: true,
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.16, v: 0.305 },
      to: { frame: 'face', u: 0.41, v: 0.282 },
      w0: { unit: 'head', k: 0.045 },
      w1: { unit: 'head', k: 0.045 },
      cap0: 'round',
      cap1: 'round'
    }
  },
  {
    // 鼻：故意只给 1 格宽 —— 让诊断报「小于最小尺度」
    id: 'nose',
    tone: 'shadow',
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.5, v: 0.56 },
      to: { frame: 'face', u: 0.5, v: 0.635 },
      w0: { cells: 1 },
      w1: { cells: 1 },
      cap0: 'round',
      cap1: 'flat'
    }
  },
  {
    // 嘴：一条带弯曲的束带，裁剪在脸内（布尔交）
    id: 'mouth',
    tone: 'ink',
    clipTo: 'face',
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.4, v: 0.72 },
      to: { frame: 'face', u: 0.6, v: 0.72 },
      w0: { cells: 2 },
      w1: { cells: 2 },
      bend: -0.12,
      cap0: 'round',
      cap1: 'round'
    }
  },
  {
    id: 'neck',
    tone: 'shadow',
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.5, v: 0.8 },
      to: { frame: 'canvas', u: 0.5, v: 0.94 },
      w0: { of: 'face', dim: 'w', k: 0.4 },
      w1: { of: 'face', dim: 'w', k: 0.46 },
      cap0: 'flat',
      cap1: 'flat'
    }
  },
  {
    // 肩：剖面在画布里，从颈部往两侧张开
    id: 'body',
    tone: 'mid',
    shape: {
      kind: 'profile',
      frame: 'canvas',
      center: 0.5,
      ridge: [
        [0.79, 0.26],
        [0.84, 0.33],
        [0.9, 0.4],
        [0.96, 0.45],
        [1.0, 0.47]
      ]
    }
  },
  {
    // 领口：多边形 V 领，减掉脖子（布尔差）—— 领子不该画在脖子上
    id: 'collar',
    tone: 'light',
    subtract: ['neck'],
    shape: {
      kind: 'polygon',
      pts: [
        { frame: 'canvas', u: 0.335, v: 0.9 },
        { frame: 'canvas', u: 0.5, v: 0.955 },
        { frame: 'canvas', u: 0.665, v: 0.9 },
        { frame: 'canvas', u: 0.665, v: 0.985 },
        { frame: 'canvas', u: 0.5, v: 1.0 },
        { frame: 'canvas', u: 0.335, v: 0.985 }
      ]
    }
  }
]

const doc = {
  kind: 'sketch',
  schemaVersion: 1,
  id: 'portrait.sketch',
  canvas,
  light: [-0.55, -0.83],
  screen,
  minCells: 2,
  minDotDeltaPx: 0.5,
  units: { head: { of: 'hair.back', dim: 'h' } },
  baseTone: 0,
  parts
}

const resolved = resolveSketch(doc)
console.log('[sketch]', doc.id, canvas.width + '×' + canvas.height, 'pitch=' + screen.pitch, 'parts=' + resolved.parts.length)
console.log('[sketch] 部件（role / 最短边格数 / 目标点径 px / 内部过渡 ±px）')
for (const p of resolved.parts) {
  console.log(
    '   ' + p.id.padEnd(12) + p.role.padEnd(10) + p.cells.min.toFixed(2).padStart(6) + ' 格   ' +
      (p.norm * screen.pitch).toFixed(2).padStart(5) + 'px   ±' + (p.spread * screen.pitch).toFixed(2) + 'px' +
      (p.stroke ? '   stroke ' + p.stroke.hint : '')
  )
}
console.log('[sketch] 邻接对 ' + resolved.adjacency.length + ' 组')
console.log('[adjust] 引擎自己做的处置 ' + resolved.adjustments.length + ' 条')
for (const a of resolved.adjustments) console.log('   ' + a.id + ': ' + a.detail)
console.log('[diagnose] ' + resolved.diagnostics.length + ' 条')
for (const d of resolved.diagnostics) {
  console.log('   ' + d.code + ' [' + d.subjects.join(', ') + ']')
  console.log('      实测 ' + d.measured + ' / 判据 ' + d.limit)
  console.log('      说明 ' + d.detail)
  console.log('      改法 ' + d.fix)
}

if (process.env.NO_RENDER !== '1') {
  const r = renderSketch(doc, { outDir: OUT, name: 'portrait' })
  console.log('[render]', r.path.replace(REPO + '/', ''), r.image.width + '×' + r.image.height, r.bytes + 'B')
  console.log('[render] sha256=' + r.sha256 + ' dots=' + r.dots + ' 点径 ' + r.radiusPx[0].toFixed(2) + '–' + r.radiusPx[1].toFixed(2) + 'px')
  console.log(
    '[render] ' + r.timings.totalMs + 'ms = resolve ' + r.timings.resolveMs + ' + diagnose ' + r.timings.diagnosticsMs +
      ' + tone ' + r.timings.toneMs + ' + screen ' + r.timings.screenMs + ' + png ' + r.timings.encodeMs
  )
}

// ---------------------------------------------------------------- 布尔掩码真的参与成像吗
// 把嘴改成一条从脸内伸到脸外的长带，比较「有 clipTo」与「无 clipTo」两版的 sha 与点数：
// 两者不同 = clip 真的在成像里生效（不是一条静默的空规则）。
if (process.env.NO_PROBE !== '1') {
  const mouth = doc.parts.find((p) => p.id === 'mouth')
  const over = {
    ...doc,
    id: doc.id + '.probe',
    parts: doc.parts.map((p) =>
      p.id !== 'mouth'
        ? p
        : {
            ...p,
            clipTo: undefined,
            tone: 'highlight',
            // 一条从脸内伸到脸外的长带：有裁剪时只剩脸内那一段
            shape: {
              ...mouth.shape,
              from: { frame: 'face', u: 0.5, v: 0.5 },
              to: { frame: 'face', u: 1.35, v: 0.5 },
              bend: 0.02
            }
          }
    )
  }
  const off = renderSketch(over, { outDir: OUT, name: 'probe-no-clip' })
  const clipPart = over.parts.find((p) => p.id === 'mouth')
  const onDoc = { ...over, parts: over.parts.map((p) => (p.id === 'mouth' ? { ...clipPart, clipTo: 'face' } : p)) }
  const on = renderSketch(onDoc, { outDir: OUT, name: 'probe-clip' })
  console.log(
    '[probe] 布尔交 clipTo:face  无 ' + off.sha256.slice(0, 12) + '（' + off.dots + ' 点）/ 有 ' +
      on.sha256.slice(0, 12) + '（' + on.dots + ' 点）  → ' + (off.sha256 === on.sha256 ? '没生效（空规则）' : '生效')
  )

  const noSub = { ...doc, id: doc.id + '.probe2', parts: doc.parts.map((p) => (p.id === 'collar' ? { ...p, subtract: undefined } : p)) }
  const n1 = renderSketch(noSub, { outDir: OUT, name: 'probe-no-subtract' })
  const r0 = renderSketch(doc, { outDir: OUT, name: 'portrait' })
  console.log('[probe] 布尔差 subtract:neck 无 ' + n1.sha256.slice(0, 12) + ' / 有 ' + r0.sha256.slice(0, 12) + '  → ' + (n1.sha256 === r0.sha256 ? '没生效（空规则）' : '生效'))
}

// ---------------------------------------------------------------- 压力：把点径差阈值抬到不可能满足
// 5 个角色在 4.2px 的点径量程上只放得下约 5 档；阈值抬到 2.5px 时必然拉不开，
// 这时引擎应当「先拉开能拉开的、再把拉不开的报出来」。
if (process.env.NO_STRESS !== '1') {
  const stress = resolveSketch({ ...doc, id: doc.id + '.stress', minDotDeltaPx: 2.5 })
  const pulls = stress.adjustments.filter((a) => a.kind === 'pull')
  const indistinct = stress.diagnostics.filter((d) => d.code === 'E_DIAG_ADJACENT_INDISTINCT')
  console.log(
    '[stress] minDotDeltaPx=2.5 → 拉开 ' + pulls.length + ' 条，仍分不开 ' + indistinct.length + ' 对'
  )
  for (const d of indistinct.slice(0, 2)) {
    console.log('   ' + d.subjects.join(' / ') + '：实测 ' + d.measured + '，判据 ' + d.limit)
    console.log('      改法 ' + d.fix)
  }
}

export { doc }
