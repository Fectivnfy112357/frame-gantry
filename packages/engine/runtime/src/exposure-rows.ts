import { Worker } from 'node:worker_threads'
import { availableParallelism } from 'node:os'

/** One lane owns whole pixels of the same shutter sample. The function also runs in isolated workers. */
export function addExposureRows(
  out: Float64Array,
  rgba: Uint8Array,
  linear: Float64Array,
  weight: number,
  start = 0,
  end = rgba.length
): void {
  for (let p = start; p < end; p += 4) {
    const a = rgba[p + 3]! / 255
    if (a === 0) continue
    // All lanes keep the same sample/operation order as the scalar path.
    out[p] = out[p]! + linear[rgba[p]!]! * a * weight
    out[p + 1] = out[p + 1]! + linear[rgba[p + 1]!]! * a * weight
    out[p + 2] = out[p + 2]! + linear[rgba[p + 2]!]! * a * weight
    out[p + 3] = out[p + 3]! + a * weight
  }
}

// Avoid extra CPU lanes for input sizes where copying a decoded PNG, waking workers
// and joining rows can cost more than accumulating the pixels. Not a render budget.
const ROW_GRAIN_PIXELS = 256 * 1024

type Pending = { epoch: number; resolve: () => void; reject: (reason: Error) => void }
type Lane = { worker: Worker; pending?: Pending }

const workerEntry = `
const { parentPort, workerData } = require('node:worker_threads');
const addRows = (${addExposureRows.toString()});
const rgba = new Uint8Array(workerData.rgba);
const out = new Float64Array(workerData.out);
const ready = new Int32Array(workerData.ready);
const { lane, start, end, linear } = workerData;
parentPort.on('message', ({ epoch, weight }) => {
  if (Atomics.load(ready, 0) !== epoch) throw new Error('E_EXPOSURE_WORKER: inactive input epoch');
  addRows(out, rgba, linear, weight, start, end);
  Atomics.store(ready, lane, epoch);
  parentPort.postMessage(epoch);
});`

/** Own at most one decoded input and one accumulator regardless of sample count. */
export function createExposureRows(width: number, height: number, workers: number, linear: Float64Array) {
  const pixels = width * height
  const bytes = pixels * 4
  const count = Math.max(1, Math.min(workers, availableParallelism(), height, Math.floor(pixels / ROW_GRAIN_PIXELS)))
  const out = new Float64Array(count === 1 ? new ArrayBuffer(bytes * 8) : new SharedArrayBuffer(bytes * 8))
  const input = count === 1 ? undefined : new Uint8Array(new SharedArrayBuffer(bytes))
  const ready = new Int32Array(new SharedArrayBuffer(count * Int32Array.BYTES_PER_ELEMENT))
  const lanes: Lane[] = []
  let failure: Error | undefined
  let closing = false
  let active = false
  let epoch = 0

  function fail(error: Error) {
    failure ??= error
    for (const lane of lanes) {
      lane.pending?.reject(failure)
      lane.pending = undefined
    }
  }
  function acceptedBounds(lane: number) {
    return Math.floor((height * lane) / count) * width * 4
  }
  function launch() {
    for (let i = 1; i < count; i++) {
      const worker = new Worker(workerEntry, {
        eval: true,
        workerData: {
          lane: i,
          start: acceptedBounds(i),
          end: acceptedBounds(i + 1),
          rgba: input!.buffer,
          out: out.buffer,
          ready: ready.buffer,
          linear
        }
      })
      const lane: Lane = { worker }
      lanes.push(lane)
      worker.on('error', (error) => fail(error))
      worker.on('exit', (code) => {
        if (!closing) fail(new Error('E_EXPOSURE_WORKER: a row worker exited (' + code + ')'))
      })
      worker.on('message', (response: unknown) => {
        const task = lane.pending
        if (!task || response !== task.epoch || Atomics.load(ready, i) !== task.epoch) {
          if (!closing) fail(new Error('E_EXPOSURE_WORKER: row completion did not match the sample'))
          return
        }
        lane.pending = undefined
        task.resolve()
      })
    }
  }

  return {
    out,
    lanes: count,
    peakStorageBytes: out.byteLength + (input?.byteLength ?? 0),
    async add(rgba: Uint8Array, weight: number) {
      if (failure) throw failure
      if (closing || active || rgba.length !== out.length) throw new Error('E_EXPOSURE_WORKER: invalid row input')
      if (!input) {
        addExposureRows(out, rgba, linear, weight)
        return
      }
      if (!lanes.length) launch()
      active = true
      try {
        // Message plus atomic epoch protects reuse of the same sample bytes and rows.
        input.set(rgba)
        epoch = (epoch % 0x7fffffff) + 1
        Atomics.store(ready, 0, epoch)
        const work = lanes.map(
          (lane) =>
            new Promise<void>((resolve, reject) => {
              lane.pending = { epoch, resolve, reject }
              lane.worker.postMessage({ epoch, weight })
            })
        )
        addExposureRows(out, input, linear, weight, 0, acceptedBounds(1))
        await Promise.all(work)
      } finally {
        active = false
      }
    },
    async close() {
      closing = true
      await Promise.all(lanes.map(({ worker }) => worker.terminate()))
    }
  }
}
