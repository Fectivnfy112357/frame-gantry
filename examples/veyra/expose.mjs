import { join, resolve } from 'node:path'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { Worker, isMainThread, workerData } from 'node:worker_threads'
import { accumulatePremultiplied, decodeSrgbV1, encodeSrgbV1 } from '@framegantry/compiler'
const json = (d, file) => JSON.parse(readFileSync(join(d, file), 'utf8'))
const folder = (d) => join(d, 'picture', 'frames')
const frame = (f) => 'frame_' + String(f + 1).padStart(6, '0') + '.png'
const lut = Float64Array.from({ length: 256 }, (_, i) => decodeSrgbV1(i / 255))
// 只接收已完成背景合成的不透明帧。分行处理，峰值内存与镜头长度无关。
function expose(src, dst, first, output, width, height, weights) {
  const length = width * height * 4
  const raw = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-xerror',
      '-threads',
      '2',
      '-start_number',
      String(first + 1),
      '-i',
      join(src, 'frame_%06d.png'),
      '-frames:v',
      String(weights.length),
      '-threads',
      '1',
      '-pix_fmt',
      'rgba',
      '-f',
      'rawvideo',
      'pipe:1'
    ],
    { maxBuffer: length * (weights.length + 1) }
  )
  if (raw.length !== length * weights.length) throw Error('incomplete sample')
  const block = width * 4
  const rows = weights.map(() => new Float64Array(block))
  const rgb = Buffer.alloc(width * height * 3)
  let cursor = 0
  for (let pos = 0; pos < length; pos += block) {
    for (let k = 0; k < weights.length; k++) {
      const row = rows[k],
        origin = pos + k * length
      for (let j = 0; j < block; j += 4) {
        const p = origin + j
        if (raw[p + 3] !== 255) throw Error('expected opaque sample')
        row[j] = lut[raw[p]]
        row[j + 1] = lut[raw[p + 1]]
        row[j + 2] = lut[raw[p + 2]]
        row[j + 3] = 1
      }
    }
    const light = accumulatePremultiplied(rows, weights)
    for (let j = 0; j < block; j += 4) {
      for (let c = 0; c < 3; c++) rgb[cursor++] = Math.round(255 * encodeSrgbV1(light[j + c] / light[j + 3]))
    }
  }
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-xerror',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-s',
      width + 'x' + height,
      '-i',
      'pipe:0',
      '-threads',
      '1',
      '-frames:v',
      '1',
      '-compression_level',
      '2',
      join(dst, frame(output))
    ],
    { input: rgb }
  )
}
if (!isMainThread) {
  for (const args of workerData) expose(...args)
} else if (process.argv[2] === 'proof') {
  const src = folder(resolve(process.argv[3]))
  const { width, height } = json(resolve(process.argv[3]), 'input.json').doc.composition
  const dst = mkdtempSync(resolve('proof-'))
  console.log('proof', dst)
  expose(src, dst, 0, 0, width, height, Array(5).fill(0.2))
} else {
  const base = resolve(process.argv[2]),
    motion = resolve(process.argv[3])
  const parent = mkdtempSync(resolve('edit-'))
  console.log('ROOT', parent)
  const source = json(base, 'receipt.json'),
    extra = json(motion, 'receipt.json')
  const dst = folder(parent)
  mkdirSync(dst, { recursive: true })
  if (source.frames.count !== 720 || extra.frames.count !== 360) throw Error('wrong shot')
  const A = json(base, 'input.json'),
    B = json(motion, 'input.json')
  const { width, height } = A.doc.composition
  if (width !== B.doc.composition.width || height !== B.doc.composition.height) throw Error('resolution mismatch')
  const plans = json(motion, 'plans.json')
  if (plans.length !== 72) throw Error('missing shutter plan')
  const lanes = Array.from({ length: Math.min(4, availableParallelism()) }, () => [])
  for (let i = 0; i < 72; i++) {
    const plan = plans[i]
    if (
      plan.frame !== 72 + i ||
      plan.times.length !== 5 ||
      new Set(plan.times).size !== 5 ||
      plan.weights.length !== 5 ||
      Math.abs(plan.weights.reduce((a, b) => a + b, 0) - 1) > 1e-12
    )
      throw Error('invalid sampling plan')
    for (let k = 0; k < 5; k++) {
      const t = B.times[5 * i + k]
      if (plan.times[k] / 24 !== t || Math.abs(t - A.times[72 + i]) > 0.33 / 24 || t < 3 || t >= 6)
        throw Error('exposure crossed a cut')
    }
    lanes[i % lanes.length].push([folder(motion), dst, i * 5, i + 72, width, height, plan.weights])
  }
  for (let i = 0; i < 720; i++) if (i < 72 || i >= 144) linkSync(join(folder(base), frame(i)), join(dst, frame(i)))
  await Promise.all(
    lanes.map(
      (workerData) =>
        new Promise((ok, fail) => {
          const w = new Worker(new URL(import.meta.url), { workerData })
          w.once('error', fail)
          w.once('exit', (status) => (status ? fail(Error('exposure lane stopped')) : ok()))
        })
    )
  )
  if (readdirSync(dst).length !== 720) throw Error('incomplete edit')
  writeFileSync(
    join(parent, 'receipt.json'),
    JSON.stringify(
      {
        ...source,
        frames: { dir: dst, count: 720 },
        exposure: {
          span: [72, 144],
          runId: extra.runId,
          linearSamples: 5,
          plans,
          operation: 'FrameGantry compiler accumulatePremultiplied'
        }
      },
      null,
      2
    )
  )
}
