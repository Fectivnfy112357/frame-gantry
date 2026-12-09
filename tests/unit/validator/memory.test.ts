import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const selfPath = fileURLToPath(import.meta.url)

/**
 * 240 帧夹具的内容寻址缓存（R3）。
 *
 * 为什么：UT-VAL-02 的 37.32s 里约 25s 花在用 pngjs 现场画 240 张 1080p PNG，
 * 被测量的探针本身只要约 12s —— 夹具成本占了整个用例的 2/3，且与被测行为无关。
 *
 * 缓存键 = 生成器源码摘要 + 张数 + 宽高。生成器源码摘要取本文件自身内容，
 * 所以「改了生成实现却忘了清缓存」不会让被测输入悄悄变化（键自动失效）。
 * 命中时逐张比对清单里的 sha256，任何一张不符即重建 —— 不做静默复用。
 */
const CACHE_ROOT = join(root, 'out/.fixture-cache/png')

function generatorDigest(): string {
  return createHash('sha256').update(readFileSync(selfPath)).digest('hex')
}

function cacheKey(count: number, w: number, h: number): string {
  return 'g' + generatorDigest().slice(0, 16) + '-' + count + '-' + w + 'x' + h
}

function frameNames(count: number): string[] {
  return Array.from({ length: count }, (_, f) => 'frame_' + String(f + 1).padStart(6, '0') + '.png')
}

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex')

/** 生成一张纯色 PNG：同一张图的所有行字节相同，构造一行后整行 copy，避免逐像素写 4.97 亿次。 */
function solidPng(v: number, w: number, h: number): Buffer {
  const png = new PNG({ width: w, height: h })
  const row = Buffer.alloc(w * 4)
  for (let x = 0; x < w; x++) {
    row[x * 4] = v
    row[x * 4 + 1] = v + 3
    row[x * 4 + 2] = v + 5
    row[x * 4 + 3] = 255
  }
  for (let y = 0; y < h; y++) row.copy(png.data, y * w * 4)
  return PNG.sync.write(png)
}

function cacheValid(cacheDir: string, names: readonly string[]): boolean {
  const manifestPath = join(cacheDir, 'manifest.json')
  if (!existsSync(manifestPath)) return false
  let manifest: { files?: Array<{ name: string; sha256: string }> }
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    return false
  }
  const files = manifest.files ?? []
  if (files.length !== names.length) return false
  for (const f of files) {
    const p = join(cacheDir, f.name)
    if (!existsSync(p)) return false
    if (sha256(readFileSync(p)) !== f.sha256) return false
  }
  return true
}

/** 生成 240 帧（纯色，PNG 可高度压缩，磁盘代价可忽略）；命中缓存时逐字节复用。 */
function makeFrames(dir: string, count: number, w: number, h: number) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const names = frameNames(count)
  const cacheDir = join(CACHE_ROOT, cacheKey(count, w, h))

  if (cacheValid(cacheDir, names)) {
    for (const n of names) copyFileSync(join(cacheDir, n), join(dir, n))
    return
  }

  // 只有 7 种像素值（20 + f % 7），同一张图只编码一次
  const encoded = new Map<number, Buffer>()
  for (let f = 0; f < count; f++) {
    const v = 20 + (f % 7)
    let buf = encoded.get(v)
    if (!buf) {
      buf = solidPng(v, w, h)
      encoded.set(v, buf)
    }
    writeFileSync(join(dir, names[f] as string), buf)
  }

  // 建成缓存：先写临时目录再整体改名，避免半成品被下一个进程当成有效缓存
  const tmp = cacheDir + '.tmp-' + process.pid
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
  const files: Array<{ name: string; sha256: string }> = []
  for (const n of names) {
    const buf = readFileSync(join(dir, n))
    writeFileSync(join(tmp, n), buf)
    files.push({ name: n, sha256: sha256(buf) })
  }
  writeFileSync(
    join(tmp, 'manifest.json'),
    JSON.stringify({ count, width: w, height: h, generator: generatorDigest(), files }, null, 2) + '\n'
  )
  try {
    rmSync(cacheDir, { recursive: true, force: true })
    renameSync(tmp, cacheDir)
  } catch {
    rmSync(tmp, { recursive: true, force: true })
  }
}

// node --test 会把 cwd 切到测试文件所在目录：必须用绝对路径引用探针
const child = (dir: string) => [join(root, 'src/tooling/scripts/scan-memory-probe.mjs'), dir]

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
