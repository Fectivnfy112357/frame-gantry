/**
 * 离线测量：解码 PNG（8 位、非隔行、全部 5 种 filter）→ 数网点。
 * **只用于量参考图与自己的出图**，渲染链路不读任何位图。
 * 跑法：node --experimental-strip-types src/tooling/demo/measure-dots.mjs <png> [x0 x1]
 */
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not png')
  let pos = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      if (data[12] !== 0) throw new Error('interlaced not supported')
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    pos += 12 + len
  }
  if (bitDepth !== 8) throw new Error('bitDepth ' + bitDepth + ' not supported')
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : -1
  if (channels < 0) throw new Error('colorType ' + colorType)
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const out = Buffer.alloc(width * height * 3)
  let prev = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride)
    const cur = Buffer.alloc(stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0
      const b = prev[x]
      const c = x >= channels ? prev[x - channels] : 0
      let v = line[x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      cur[x] = v & 255
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3
      for (let ch = 0; ch < 3; ch++) out[o + ch] = cur[x * channels + Math.min(ch, channels - 1)]
    }
    prev = cur
  }
  return { width, height, rgb: out }
}

/** 连通域 → 每个点的等效半径 */
function dotRadii(img, x0, x1, bright) {
  const { width, height, rgb } = img
  const total = width * height
  const on = new Uint8Array(total)
  for (let y = 0; y < height; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 3
      const l = (rgb[i] * 0.299 + rgb[i + 1] * 0.587 + rgb[i + 2] * 0.114) / 255
      on[y * width + x] = (bright ? l > 0.55 : l < 0.45) ? 1 : 0
    }
  }
  const seen = new Uint8Array(total)
  const radii = []
  for (let i = 0; i < total; i++) {
    if (!on[i] || seen[i]) continue
    let area = 0
    const st = [i]
    seen[i] = 1
    while (st.length) {
      const j = st.pop()
      const x = j % width
      const y = (j - x) / width
      area++
      const push = (k) => {
        if (k >= 0 && k < total && on[k] && !seen[k]) {
          seen[k] = 1
          st.push(k)
        }
      }
      if (x > 0) push(j - 1)
      if (x < width - 1) push(j + 1)
      if (y > 0) push(j - width)
      if (y < height - 1) push(j + width)
    }
    if (area < 3) continue
    radii.push(Math.sqrt(area / Math.PI))
  }
  return radii
}

function stats(radii, label) {
  const bins = new Map()
  for (const r of radii) {
    const b = Math.round(r * 4) / 4
    bins.set(b, (bins.get(b) ?? 0) + 1)
  }
  const used = [...bins.entries()].filter(([, n]) => n >= 3).sort((a, b) => a[0] - b[0])
  const rs = radii.slice().sort((a, b) => a - b)
  console.log(
    label.padEnd(18) +
      ' 点数 ' + String(radii.length).padStart(5) +
      '  半径 ' + rs[0].toFixed(2) + '–' + rs[rs.length - 1].toFixed(2) +
      '  中位 ' + rs[Math.floor(rs.length / 2)].toFixed(2) +
      '  有效点径档位 ' + String(used.length).padStart(2) +
      '（≥3 个点的 0.25px 桶）'
  )
  return used.length
}

const [file, a0, a1] = process.argv.slice(2)
const img = decodePng(readFileSync(file))
const x0 = a0 ? Number(a0) : 0
const x1 = a1 ? Number(a1) : img.width
// 亮点 / 暗点各数一次，取数量多的那一种（参考图右侧是黑底白点，左侧是洋红底暗点）
const rb = dotRadii(img, x0, x1, true)
const rd = dotRadii(img, x0, x1, false)
const useBright = rb.length >= rd.length
stats(useBright ? rb : rd, file.split('/').pop().slice(0, 16) + (useBright ? ' 亮点' : ' 暗点'))
