import { python } from '../../scripts/example-runner.mjs'
import { Worker, isMainThread, workerData } from 'node:worker_threads'
import { availableParallelism } from 'node:os'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, linkSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { PNG } from 'pngjs'
import { resolveExposurePixels } from '@framegantry/runtime'
import { postprocess } from '@framegantry/postprocess'

const file = (dir, i) => join(dir, 'frame_' + String(i + 1).padStart(6, '0') + '.png')
function expose(paths, weights, out) {
  const images = paths.map((path) => PNG.sync.read(readFileSync(path)))
  const { width, height } = images[0]
  if (images.some((im) => im.width !== width || im.height !== height)) throw Error('采样尺寸不一致')
  const result = new PNG({ width, height })
  result.data.set(resolveExposurePixels({ width, height, samples: images.map((im) => im.data), weights, opaque: true }))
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
    execFileSync(python, [join(import.meta.dirname, 'score.py')], {
      cwd: root,
      env: { ...process.env, PYTHONUTF8: '1', OPENBLAS_NUM_THREADS: '1' },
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
