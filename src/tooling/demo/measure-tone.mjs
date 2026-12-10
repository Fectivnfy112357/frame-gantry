/**
 * 离线测量②：按网点格算「明度层次」——一格一个均值，数一块区域里有几个可辨层次。
 * 判断「连续明暗」还是「五档色块」用这个比数点数稳（相邻点粘连不会污染）。
 * 跑法：node --experimental-strip-types src/tooling/demo/measure-tone.mjs <png> x0 x1 y0 y1 [pitch]
 */
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'

function loadPng(file) {
  let buf = readFileSync(file)
  if (buf.readUInt32BE(0) !== 0x89504e47) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '/tmp/_m.png'])
    buf = readFileSync('/tmp/_m.png')
  }
  let pos = 8
  let width = 0
  let height = 0
  let colorType = 0
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      if (data[8] !== 8) throw new Error('bitDepth')
      colorType = data[9]
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    pos += 12 + len
  }
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : 1
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * ch
  const lum = new Float32Array(width * height)
  let prev = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride)
    const cur = Buffer.alloc(stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch] : 0
      const b = prev[x]
      const c = x >= ch ? prev[x - ch] : 0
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
      const o = x * ch
      const r = cur[o]
      const g = ch >= 3 ? cur[o + 1] : r
      const bb = ch >= 3 ? cur[o + 2] : r
      lum[y * width + x] = (r * 0.299 + g * 0.587 + bb * 0.114) / 255
    }
    prev = cur
  }
  return { width, height, lum }
}

const [file, a0, a1, b0, b1, ps] = process.argv.slice(2)
const img = loadPng(file)
const x0 = Number(a0)
const x1 = Number(a1)
const y0 = Number(b0)
const y1 = Number(b1)
const pitch = Number(ps ?? 10)
const inkOnly = process.argv.includes('--ink')
const all = []
for (let y = y0; y + pitch <= y1; y += pitch) {
  for (let x = x0; x + pitch <= x1; x += pitch) {
    let s = 0
    for (let j = 0; j < pitch; j++) for (let i = 0; i < pitch; i++) s += img.lum[(y + j) * img.width + (x + i)]
    all.push(s / (pitch * pitch))
  }
}
// 有墨区口径：先取明度众数当背景，只留有墨的格子
const hist = new Map()
for (const v of all) { const k = Math.round(v * 100) / 100; hist.set(k, (hist.get(k) ?? 0) + 1) }
let mode = 0, modeN = -1
for (const [k, n] of hist) if (n > modeN) { modeN = n; mode = k }
const vals = inkOnly ? all.filter((v) => Math.abs(v - mode) > 0.02) : all
const mean = vals.reduce((a, b) => a + b, 0) / (vals.length || 1)
const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length)
const bins = new Map()
for (const v of vals) {
  const k = Math.round(v * 50) / 50
  bins.set(k, (bins.get(k) ?? 0) + 1)
}
const levels = [...bins.values()].filter((n) => n >= 3).length
const sorted = vals.slice().sort((a, b) => a - b)
console.log(
  (file.split('/').pop().slice(0, 14) + ' ' + [x0, x1, y0, y1].join(',')).padEnd(30) +
    ' 格数 ' + String(vals.length).padStart(4) + (inkOnly ? '(有墨区)' : '(整幅)') + 
    '  均值 ' + mean.toFixed(2) +
    '  标准差 ' + sd.toFixed(3) +
    '  可辨层次 ' + String(levels).padStart(2) +
    '  p5–p95 ' + sorted[Math.floor(vals.length * 0.05)].toFixed(2) + '–' + sorted[Math.floor(vals.length * 0.95)].toFixed(2)
)
