import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const root = new URL('../../../', import.meta.url).pathname

/** 生成 240 帧 1080p（纯色，PNG 可高度压缩，磁盘代价可忽略）。 */
function makeFrames(dir: string, count: number, w: number, h: number) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const png = new PNG({ width: w, height: h })
  for (let f = 0; f < count; f++) {
    const v = 20 + (f % 7)
    for (let i = 0; i < png.data.length; i += 4) {
      png.data[i] = v
      png.data[i + 1] = v + 3
      png.data[i + 2] = v + 5
      png.data[i + 3] = 255
    }
    writeFileSync(join(dir, 'frame_' + String(f + 1).padStart(6, '0') + '.png'), PNG.sync.write(png))
  }
}

// node --test 会把 cwd 切到测试文件所在目录：必须用绝对路径引用探针
const child = (dir: string) => [join(root, 'tools/scan-memory-probe.mjs'), dir]

test('UT-VAL-02 240 帧 1080p 单遍扫描峰值 RSS < 300MB（对照架构实测 6.72GB）', () => {
  const dir = join(root, 'out/mem/1080p')
  makeFrames(dir, 240, 1920, 1080)
  const r = spawnSync(process.execPath, ['--experimental-strip-types', ...child(dir)], {
    cwd: root,
    encoding: 'utf8',
    timeout: 300000
  })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout.trim().split('\n').pop() as string) as { frames: number; peakRssKb: number }
  assert.equal(out.frames, 240)
  const mb = out.peakRssKb / 1024
  assert.ok(mb < 300, '峰值 RSS ' + mb.toFixed(1) + 'MB 超过 300MB')
})

test('UT-VAL-02b 240 张 8x8 也能完整扫描（小尺寸档）', () => {
  const dir = join(root, 'out/mem/8x8')
  makeFrames(dir, 240, 8, 8)
  const r = spawnSync(process.execPath, ['--experimental-strip-types', ...child(dir)], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000
  })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout.trim().split('\n').pop() as string)
  assert.equal(out.frames, 240)
})
