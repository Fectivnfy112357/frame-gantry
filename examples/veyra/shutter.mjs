import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
const dir = dirname(fileURLToPath(import.meta.url))
const width = process.argv[2] ?? '3200'
function shoot(tag, sampling) {
  const r = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'direct.mjs',
      tag,
      width,
      sampling,
      ...(tag === 'samples' && process.argv[3] ? [process.argv[3]] : [])
    ],
    {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit']
    }
  )
  if (r.status !== 0) throw r.error ?? Error('shutter capture failure ' + r.stdout)
  return r.stdout.match(/^ROOT (.+)$/m)[1]
}
// 取编译器已接纳的快门倍率与绝对帧窗，再把五个时刻展开到同一个浏览器任务。
const plan = shoot('shutter', 'plan')
const plans = JSON.parse(readFileSync(join(plan, 'plans.json')))
const times = plans.flatMap((p) => p.times.map((t) => t / 24))
if (times.length !== 360 || new Set(times).size !== 360 || times[0] < 3 || times.at(-1) >= 6)
  throw Error('invalid exposure schedule')
console.log('PLAN', plan)
const motion = shoot('samples', times.join(','))
writeFileSync(join(motion, 'plans.json'), JSON.stringify(plans, null, 2))
console.log('ROOT', motion)
