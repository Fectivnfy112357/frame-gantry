import { appendFileSync, readFileSync, openSync, closeSync, accessSync, cpSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { filmDirectory, run } from '../../scripts/example-runner.mjs'

let [main, motion] = process.argv.slice(2)
let cwd = import.meta.dirname
function measure(log, file, ...args) {
  const start = performance.now()
  const fd = log ? openSync(join(cwd, log), 'w') : null
  let status = 0
  try {
    run(file, args, { cwd, stdio: fd === null ? 'inherit' : ['ignore', fd, 'inherit'] })
  } catch (error) {
    status = error.status ?? error.signal ?? 1
    throw error
  } finally {
    if (fd !== null) closeSync(fd)
    appendFileSync(
      join(cwd, 'timings.log'),
      [file, ...args].join(' ') + ' | ' + ((performance.now() - start) / 1000).toFixed(2) + ' s | exit ' + status + '\n'
    )
  }
}
function capture(log, file, ...args) {
  measure(log, file, ...args)
  const path = readFileSync(join(cwd, log), 'utf8').match(/^ROOT (.+)$/m)?.[1]
  if (!path) throw Error(log + ' 缺少 ROOT')
  return path
}
if (!main) throw Error('请指定 preview、film 或主序列目录')
if (['film', 'preview'].includes(main)) {
  const { work, preview } = filmDirectory('veyra')
  cpSync(cwd, work, { recursive: true })
  cwd = work
  if (preview) {
    measure(null, 'direct.mjs', 'boards', 960)
    process.exit(0)
  }
  measure(null, 'sound.py')
  main = capture('master.log', 'direct.mjs', 'film', 3200, 'film')
}
accessSync(resolve(cwd, main, 'receipt.json'))
motion ??= capture('rotary.log', 'shutter.mjs')
const edit = capture('edit.log', 'expose.mjs', main, motion)
measure('hd.log', 'deliver.mjs', edit)
measure('hd-check.log', 'check.py')
measure('native.log', 'deliver.mjs', edit, '--native')
measure('native-check.log', 'check.py', 'VEYRA-PULSE-01-Engine-3200.mp4')
measure(null, 'audit.mjs', main, motion, edit)
