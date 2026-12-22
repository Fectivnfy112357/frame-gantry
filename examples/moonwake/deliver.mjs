import { Worker, isMainThread, workerData } from 'node:worker_threads'
import { availableParallelism } from 'node:os'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, linkSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { PNG } from 'pngjs'
import { accumulatePremultiplied, decodeSrgbV1, encodeSrgbV1 } from '@framegantry/compiler'
import { postprocess } from '@framegantry/postprocess'

const file = (dir, i) => join(dir, 'frame_' + String(i + 1).padStart(6, '0') + '.png')
const linear = Float64Array.from({ length: 256 }, (_, i) => decodeSrgbV1(i / 255))

// 所有输入都已合成到不透明背景。逐行在线性光下积分，避免跨帧持有整幅浮点图。
function expose(paths, weights, out) {
  const images = paths.map((path) => PNG.sync.read(readFileSync(path)))
  const { width, height } = images[0]
  if (images.some((im) => im.width !== width || im.height !== height)) throw Error('采样尺寸不一致')
  const result = new PNG({ width, height })
  const rows = weights.map(() => new Float64Array(width * 4))
  for (let y = 0; y < height; y++) {
    const begin = y * width * 4
    for (const [k, im] of images.entries()) {
      const row = rows[k]
      for (let j = 0; j < row.length; j += 4) {
        if (im.data[begin + j + 3] !== 255) throw Error('需要不透明画面')
        for (let c = 0; c < 3; c++) row[j + c] = linear[im.data[begin + j + c]]
        row[j + 3] = 1
      }
    }
    const light = accumulatePremultiplied(rows, weights)
    for (let j = 0; j < light.length; j += 4) {
      for (let c = 0; c < 3; c++)
        result.data[begin + j + c] = Math.round(255 * encodeSrgbV1(light[j + c] / light[j + 3]))
      result.data[begin + j + 3] = 255
    }
  }
  writeFileSync(out, PNG.sync.write(result, { deflateLevel: 2, colorType: 2 }))
}
if (!isMainThread) {
  for (const job of workerData) expose(...job)
} else {
  const [root, frame] = process.argv.slice(2)
  const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
  const { frames, encodeSpec } = read('receipt.json')
  const plans = read('exposures.json')
  const preview = frame !== undefined
  const dest = join(root, 'delivery')
  mkdirSync(dest, { recursive: true })
  let cursor = 0
  const jobs = []
  for (const [i, p] of (preview ? [plans[Number(frame)]] : plans).entries()) {
    const paths = p.times.map(() => file(frames.dir, cursor++))
    const out = file(dest, i)
    if (paths.length === 1) linkSync(paths[0], out)
    else jobs.push([paths, p.weights, out])
  }
  if (cursor !== frames.count) throw Error('快门计划与原帧数不符')
  const count = Math.min(4, availableParallelism(), jobs.length)
  if (count <= 1) {
    for (const job of jobs) expose(...job)
  } else {
    await Promise.all(
      Array.from({ length: count }, async (_, k) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: jobs.filter((_, i) => i % count === k) })
        const [code] = await once(worker, 'exit')
        if (code !== 0) throw Error('曝光合成进程异常 ' + code)
      })
    )
  }
  if (preview) {
    copyFileSync(file(dest, 0), resolve(root, '../preview', frame + '.png'))
  } else {
    execFileSync('python3', [join(import.meta.dirname, 'score.py')], {
      cwd: root,
      env: { ...process.env, OPENBLAS_NUM_THREADS: '1' },
      stdio: 'inherit'
    })
    // 为钟击瞬态和 AAC 编码保留余量，按原分轨比例还原。
    const audioTracks = read('stems.json').map(({ src, gain }) => ({
      src: join(root, src),
      gain: gain * 0.47,
      durationSeconds: 15,
      fadeInSeconds: 0.028,
      fadeOutSeconds: 0.075
    }))
    const movie = await postprocess({
      framesDir: dest,
      fps: 30,
      audio: null,
      audioTracks,
      mixDurationSeconds: 15,
      encodeSpec: { ...encodeSpec, streamLayout: 'video+audio' },
      outFile: join(root, '成片.mp4'),
      target: { lufs: null, truePeakDbtp: null }
    })
    writeFileSync(join(root, 'master.json'), JSON.stringify({ ...movie, audioTracks }))
  }
}
