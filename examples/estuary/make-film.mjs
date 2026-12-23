import { mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { run } from '../../scripts/example-runner.mjs'
import { renderHybrid } from './hybrid.mjs'
import { fps, seconds } from './src/flight.mjs'

export function requestedFrames(args) {
  if (!args.length) return undefined
  if (args.length !== 2 || args[0] !== '--frames' || !/^\d+(,\d+)*$/.test(args[1]))
    throw Error('用法：node examples/estuary/make-film.mjs [--frames 0,548,1090]')
  const frames = args[1].split(',').map(Number)
  if (frames.some((f) => f >= fps * seconds)) throw Error('帧号超出航线范围')
  return frames
}

if (import.meta.main) {
  const frames = requestedFrames(process.argv.slice(2))
  const out = resolve(import.meta.dirname, '../../out')
  mkdirSync(out, { recursive: true })
  const work = mkdtempSync(join(out, 'estuary-'))
  console.log('工作目录', work)
  run('examples/estuary/surfaces.py', [work])
  await renderHybrid(work, frames)
  if (!frames) run('examples/estuary/check_hybrid.py', [work])
}
