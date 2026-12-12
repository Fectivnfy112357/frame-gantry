import { path as p } from '../../../../packages/engine/authoring/src/figure/cel.ts'
// 窄体单线字形。坐标用 4 × 6 字框，分开的笔画之间留空。
const alphabet = {
  E: '40000646 0323',
  Y: '002340 2326',
  M: '0600234046',
  A: '06103046 0343',
  C: '401001051646',
  R: '06003041433303 2346',
  O: '103041453616050110',
  T: '0040 2026',
  L: '000646',
  K: '0006 4004 1346',
  I: '0040 2026 0646',
  S: '401001021343453606',
  k: '0006 420346',
  H: '0006 4046 0343',
  z: '02420646',
  0: '103041453616050110',
  1: '022026 0646',
  7: '004026',
  6: '40100105163645433303',
  4: '300444 3036',
  2: '01103041420646',
  '/': '4006',
  '+': '2125 0343',
  ':': '2122 2425',
  '.': '2526'
}
function caption(q, text, left, top, size, weight, color) {
  for (const [i, ch] of [...text].entries()) {
    if (ch === ' ') continue
    for (const stroke of alphabet[ch].split(' ')) {
      const line = stroke.match(/../g).map(([x, y]) => [left + size * (i * 5.35 + Number(x)), top + size * Number(y)])
      q.stroke(color, weight, line)
    }
  }
}
export function finder(pen, center) {
  const white = '#fff3f1',
    cyan = '#1ec3d5'
  const b = pen(),
    q = pen(center)
  for (const s of [1, -1]) {
    const x = 857 + s * 718
    b.stroke(white, 2.5, p([x, 87], [x, 47], [x - s * 40, 47]))
    b.stroke(white, 2.5, p([x, 815], [x, 850]))
  }
  b.rect('#16101b', 1384, 62, 146, 25, undefined)
  const arc = (r, start = 0, end = 360) =>
    Array.from({ length: Math.ceil(((end - start) * r) / 250) + 1 }, (_, i) => {
      const angle = ((start + ((end - start) * i) / Math.ceil(((end - start) * r) / 250)) * Math.PI) / 180
      return [Math.cos(angle) * r, Math.sin(angle) * r]
    })
  q.ring(cyan, 1.52, arc(129), undefined, 0.92)
  q.ring('#ea2d82', 1.1, arc(105))
  q.ring(cyan, 1.8, arc(80))
  q.stroke(white, 2.6, arc(105, 113, 177))
  for (const s of [-1, 1]) {
    q.stroke(white, 2.2, p([s * 81, 0], [s * 108, 0]))
    q.stroke(white, 2.2, p([0, s * 81], [0, s * 108]))
  }
  caption(b, 'EYE / MACRO', 194, 67, 1.86, 1.62, '#ecedea')
  caption(b, 'T+00:00:07:16', 1393, 67, 1.85, 1.47, '#eae8e4')
  caption(q, 'LOCK', 144, -60, 2.15, 2.76, white)
  caption(q, 'IRIS / 47.2 kHz', 143, -33, 1.84, 1.54, cyan)
}
