/**
 * A/B：逐项能力的前后对照（逐像素差），全部在同一进程里渲染，不读位图。
 * 跑法：node --experimental-strip-types src/tooling/demo/sketch-ab.mjs
 */
import { renderSketch } from '../../../packages/engine/authoring/src/sketch.ts'
import { doc as miku } from './sketch-miku.mjs'
import { doc as tianyi } from './sketch-luotianyi.mjs'
import { figureGroups } from './characters/figure-group.mjs'

const OUT = new URL('../../../out/demo/ab/', import.meta.url).pathname

function diff(a, b) {
  const pa = a.pixels
  const pb = b.pixels
  let n = 0
  let x0 = 1e9
  let x1 = -1
  let y0 = 1e9
  let y1 = -1
  const w = a.image.width
  for (let i = 0; i < pa.length; i += 4) {
    if (pa[i] !== pb[i] || pa[i + 1] !== pb[i + 1] || pa[i + 2] !== pb[i + 2]) {
      n++
      const p = i / 4
      const x = p % w
      const y = (p - x) / w
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  const total = pa.length / 4
  return { n, pct: (100 * n) / total, box: n ? [x0, y0, x1, y1] : null }
}

function report(name, before, after, note) {
  const d = diff(before, after)
  console.log(
    '[ab] ' + name.padEnd(16) + '差异 ' + String(d.n).padStart(6) + ' px（' + d.pct.toFixed(1) + '%）' +
      (d.box ? ' 区域 x ' + d.box[0] + '–' + d.box[2] + ' y ' + d.box[1] + '–' + d.box[3] : '') +
      (note ? '  ' + note : '')
  )
}

const stripLine = (parts) =>
  parts.map((q) => {
    if ('use' in q) return q
    const np = { ...q, material: undefined }
    return np
  })
const base1 = renderSketch(miku, { outDir: OUT + '/miku', name: 'final' })
console.log('[ab] 基准 miku  sha=' + base1.sha256.slice(0, 12) + ' plates=' + base1.plates.join('+') + ' dots=' + base1.dots)

// 0a) 跨版擦除：组内四个 line 部件不再声明为线 → 不挖缝
{
  const v = { ...miku, groups: { figure: { ...figureGroups.figure, parts: stripLine(figureGroups.figure.parts) } } }
  report('擦除→关', renderSketch(v, { outDir: OUT + '/miku', name: 'no-knockout' }), base1, '（线退回自己那张版）')
}
// 0c) 描边变宽**在关掉擦除的前提下**单独比：擦除会把描边环挖成缝，两者叠在一起看不出变宽
{
  const noKnock = { ...miku, groups: { figure: { ...figureGroups.figure, parts: stripLine(figureGroups.figure.parts) } } }
  const a = renderSketch(noKnock, { outDir: OUT + '/miku', name: 'taper-on-noknock' })
  const flatStroke = { ...noKnock, groups: { figure: { ...figureGroups.figure, parts: stripLine(figureGroups.figure.parts).map((q) => ('stroke' in q && q.stroke ? { ...q, stroke: { ...q.stroke, taper: 0 } } : q)) } } }
  report('变宽(关擦除后)', renderSketch(flatStroke, { outDir: OUT + '/miku', name: 'taper-off-noknock' }), a, '（等宽外扩）')
}
// 0b) 描边变宽：stroke.taper = 0 → 等宽外扩
{
  const v = { ...miku, groups: { figure: { ...figureGroups.figure, parts: figureGroups.figure.parts.map((q) => ('stroke' in q && q.stroke ? { ...q, stroke: { ...q.stroke, taper: 0 } } : q)) } } }
  report('描边变宽→关', renderSketch(v, { outDir: OUT + '/miku', name: 'no-taper' }), base1, '（等宽外扩）')
}

// 1) ribbon → 两点（等价于 taper）
{
  const v = { ...miku, parts: miku.parts.map((p) => (p.id === 'tail' ? { ...p, shape: { ...p.shape, spine: [p.shape.spine[0], p.shape.spine[3]], widths: [p.shape.widths[0], p.shape.widths[3]] } } : p)) }
  report('ribbon→两点', renderSketch(v, { outDir: OUT + '/miku', name: 'no-ribbon' }), base1, '（发束没有 S 形走势）')
}

// 2) 多墨 → 单墨（全部并入 line）
{
  const v = { ...miku, parts: miku.parts.map((p) => ('use' in p ? p : { ...p, ink: 'line' })) }
  report('多墨→单墨', renderSketch(v, { outDir: OUT + '/miku', name: 'no-color' }), base1, '（回到一种墨色）')
}

// 3) 内部过渡 → 0（平涂）
{
  const v = { ...miku, parts: miku.parts.map((p) => ('use' in p ? { ...p, params: { ...p.params, reliefFace: 0, reliefHair: 0 } } : { ...p, relief: 0 })) }
  report('连续过渡→0', renderSketch(v, { outDir: OUT + '/miku', name: 'no-relief' }), base1, '（回到五档色块）')
}

const base2 = renderSketch(tianyi, { outDir: OUT + '/tianyi', name: 'final' })
console.log('[ab] 基准 tianyi sha=' + base2.sha256.slice(0, 12) + ' plates=' + base2.plates.join('+') + ' dots=' + base2.dots)

// 4) 内联孔 → 去掉（环形辫变成实心圆）
{
  const v = { ...tianyi, parts: tianyi.parts.map((p) => (p.id === 'braid' ? { ...p, subtract: undefined } : p)) }
  report('内联孔→无', renderSketch(v, { outDir: OUT + '/tianyi', name: 'no-hole' }), base2, '（环形辫实心）')
}

// 5) 层序相对引用：打印解出来的实际层序，证明「声明第三」的脖子画在头发之后、脸之前
{
  const rs = (await import('../../../packages/engine/authoring/src/sketch.ts')).resolveSketch(miku)
  const pick = ['miku.hair', 'miku.neck', 'miku.face', 'miku.bang', 'tail', 'miku.cup']
  console.log('[ab] 层序（相对引用解出来的数字）：' + pick.map((id) => id + '=' + (rs.parts.find((p) => p.id === id)?.order ?? '?')).join(' '))
}

// 6) 剖面左右不同半宽：量一下脸的左右半宽
{
  const rs = (await import('../../../packages/engine/authoring/src/sketch.ts')).resolveSketch(miku)
  const face = rs.parts.find((p) => p.id === 'miku.face')
  const poly = face.polygon.points
  let cx = 0
  for (const p of poly) cx += p.x
  cx /= poly.length
  const l = Math.max(...poly.map((p) => cx - p.x))
  const r = Math.max(...poly.map((p) => p.x - cx))
  console.log('[ab] 脸：左半宽 ' + l.toFixed(1) + 'px / 右半宽 ' + r.toFixed(1) + 'px（差 ' + (Math.abs(l - r)).toFixed(1) + 'px = 不对称生效），W/H = ' + (face.bbox.w / face.bbox.h).toFixed(2))
}
