import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { lutToCube, parseLut, resolveGradeDeclarations } from '../../../packages/engine/compiler/src/color/grade.ts'
import { postprocess } from '../../../packages/engine/postprocess/src/index.ts'
import { encodeFrames } from '../../../packages/engine/postprocess/src/encode.ts'

// UT-EXT-04-08/09：EXT-04 的**生产消费路径**（这一批修的是上一轮只到单测的那一段）。
//  08：资产身份口径——清单里的 sha256 是**文件字节**哈希（清单契约 + G5 同一口径），
//      LUT 解析器比的是**条目字节**哈希（QP3 口径）。两个口径不同，旧实现把清单哈希
//      直接当条目哈希传进去，于是每个 LUT 资产都抛 E_GRADE_LUT_DIGEST——生产路径的
//      调色臂一直不可达。这一条把这个断线钉住：文件哈希与清单必须一致，条目哈希按
//      文件内自报的 entriesSha256 比。
//  09：真 ffmpeg 消费——单段（postprocess）与分段（encodeFrames）两条编码路径都要
//      真的把 LUT 施加到帧上；未声明时画面逐位不变。

const ENCODE_SPEC = {
  codec: 'h264',
  pix_fmt: 'yuv420p',
  colorPrimaries: 'bt709',
  colorTransfer: 'bt709',
  colorMatrix: 'bt709',
  streamLayout: 'video'
} as never

const SOURCE_RGB: [number, number, number] = [220, 30, 40]

function lutEntries(dim: number): number[] {
  const entries: number[] = []
  for (let b = 0; b < dim; b++)
    for (let g = 0; g < dim; g++) for (let r = 0; r < dim; r++) entries.push(g * 255, r * 255, b * 255)
  return entries
}

function lutFileText(scope: string, entriesSha256: string): string {
  const raw: Record<string, unknown> = {
    lutVersion: 'fglut/1.0.0',
    id: 'grade.ut-ext04-' + scope,
    version: '1.0.0',
    dim: 2,
    domain: 'srgb',
    range: 'full',
    scope: scope,
    entriesSha256: entriesSha256,
    entries: lutEntries(2)
  }
  if (scope === 'film') raw.includesDisplayReference = true
  return JSON.stringify(raw)
}

function writeFrames(dir: string, count: number, rgb: [number, number, number]): void {
  mkdirSync(dir, { recursive: true })
  for (let i = 1; i <= count; i++) {
    const png = new PNG({ width: 8, height: 8 })
    for (let p = 0; p < png.data.length; p += 4) {
      png.data[p] = rgb[0]
      png.data[p + 1] = rgb[1]
      png.data[p + 2] = rgb[2]
      png.data[p + 3] = 255
    }
    writeFileSync(join(dir, 'frame_' + String(i).padStart(6, '0') + '.png'), PNG.sync.write(png))
  }
}

function decodeMeans(mp4: string, dir: string): { r: number; g: number; b: number } {
  mkdirSync(dir, { recursive: true })
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      mp4,
      '-pix_fmt',
      'rgb24',
      '-start_number',
      '1',
      join(dir, 'f_%06d.png')
    ],
    { stdio: 'ignore' }
  )
  const first = readdirSync(dir)
    .filter((n) => n.endsWith('.png'))
    .sort()[0]
  assert.ok(first, 'decoded frame ' + dir)
  const png = PNG.sync.read(readFileSync(join(dir, first)))
  let r = 0
  let g = 0
  let b = 0
  const n = png.data.length / 4
  for (let p = 0; p < png.data.length; p += 4) {
    r += png.data[p] as number
    g += png.data[p + 1] as number
    b += png.data[p + 2] as number
  }
  return { r: r / n, g: g / n, b: b / n }
}

test('UT-EXT-04-08 生产资产身份口径：清单哈希=文件哈希；条目哈希按文件内自报比对', () => {
  const root = mkdtempSync(join(tmpdir(), 'fg-grade-assets-'))
  const dir = join(root, 'shot', 'demo')
  mkdirSync(dir, { recursive: true })
  const entries = lutEntries(2)
  const entriesSha256 = createHash('sha256').update(Buffer.from(entries)).digest('hex')
  const text = lutFileText('film', entriesSha256)
  writeFileSync(join(dir, 'lut.json'), text)
  const fileSha = createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')

  // 正例：清单给的是文件哈希（G5 的口径）→ 声明成立，作用层是 film。
  const decls = resolveGradeDeclarations(
    [{ componentId: 'shot.demo', logicalPath: 'lut.json', sha256: fileSha }],
    () => dir
  )
  assert.equal(decls.length, 1)
  assert.equal(decls[0]!.scope, 'film')
  assert.equal(decls[0]!.includesDisplayReference, true)

  // 反例一：清单给的是条目哈希（上一轮的口径）→ 明确拒，不静默改口径。
  assert.throws(
    () =>
      resolveGradeDeclarations(
        [{ componentId: 'shot.demo', logicalPath: 'lut.json', sha256: entriesSha256 }],
        () => dir
      ),
    /E_GRADE_ASSET_HASH/
  )

  // 反例二：文件字节与清单不一致 → 明确拒（资产身份不成立）。
  assert.throws(
    () =>
      resolveGradeDeclarations(
        [{ componentId: 'shot.demo', logicalPath: 'lut.json', sha256: '0'.repeat(64) }],
        () => dir
      ),
    /E_GRADE_ASSET_HASH/
  )

  // 反例三：条目被改过（文件内自报的 entriesSha256 对不上）→ 条目级自证生效。
  const tampered = lutFileText('film', '1'.repeat(64))
  writeFileSync(join(dir, 'lut.json'), tampered)
  const tamperedSha = createHash('sha256').update(Buffer.from(tampered, 'utf8')).digest('hex')
  assert.throws(
    () =>
      resolveGradeDeclarations([{ componentId: 'shot.demo', logicalPath: 'lut.json', sha256: tamperedSha }], () => dir),
    /E_GRADE_LUT_DIGEST/
  )
})

test('UT-EXT-04-09 单段与分段的真消费：声明了全片 LUT 就真被施加，没声明就不动色', async () => {
  const root = mkdtempSync(join(tmpdir(), 'fg-grade-consume-'))
  const framesDir = join(root, 'frames')
  writeFrames(framesDir, 3, SOURCE_RGB)
  const entries = lutEntries(2)
  const entriesSha256 = createHash('sha256').update(Buffer.from(entries)).digest('hex')
  const lut = parseLut(lutFileText('film', entriesSha256), entriesSha256)
  const cubeFile = join(root, 'grade.cube')
  writeFileSync(cubeFile, lutToCube(lut))

  // 负例：没声明 → 编码链里没有 lut3d，画面不变。
  const plainOut = join(root, 'plain.mp4')
  await postprocess({
    framesDir,
    fps: 24,
    audio: null,
    encodeSpec: ENCODE_SPEC,
    outFile: plainOut,
    target: { lufs: null, truePeakDbtp: null }
  })
  const plain = decodeMeans(plainOut, join(root, 'plain-frames'))
  assert.ok(Math.abs(plain.r - SOURCE_RGB[0]) < 24, '未声明时红通道保持原值, got ' + plain.r)
  assert.ok(Math.abs(plain.g - SOURCE_RGB[1]) < 24, '未声明时绿通道保持原值, got ' + plain.g)

  // 正例：单段路径（run.ts 的非分段分支走的就是 postprocess）→ LUT 真被施加。
  const gradedOut = join(root, 'graded.mp4')
  await postprocess({
    framesDir,
    fps: 24,
    audio: null,
    encodeSpec: ENCODE_SPEC,
    outFile: gradedOut,
    target: { lufs: null, truePeakDbtp: null },
    grade: { cubeFile: cubeFile }
  })
  const graded = decodeMeans(gradedOut, join(root, 'graded-frames'))
  assert.ok(graded.g > graded.r + 60, '单段路径必须真的换色（R/G 互换）, got ' + JSON.stringify(graded))
  assert.ok(Math.abs(graded.g - SOURCE_RGB[0]) < 40, '互换后绿通道≈原红通道, got ' + graded.g)
  assert.ok(Math.abs(graded.r - SOURCE_RGB[1]) < 40, '互换后红通道≈原绿通道, got ' + graded.r)

  // 正例：分段路径（逐段施加后 concat）→ 与单段同样被施加。
  const segA = join(root, 'seg-a')
  const segB = join(root, 'seg-b')
  writeFrames(segA, 2, SOURCE_RGB)
  writeFrames(segB, 1, SOURCE_RGB)
  const segOut = join(root, 'segmented.mp4')
  await encodeFrames({
    fps: 24,
    encodeSpec: ENCODE_SPEC,
    outFile: segOut,
    segments: [
      { index: 0, dir: segA, startFrame: 0, endFrame: 1, frames: 2 },
      { index: 1, dir: segB, startFrame: 2, endFrame: 2, frames: 1 }
    ],
    durationFrames: 3,
    grade: { cubeFile: cubeFile }
  })
  const segmented = decodeMeans(segOut, join(root, 'segmented-frames'))
  assert.ok(segmented.g > segmented.r + 60, '分段路径必须真的换色, got ' + JSON.stringify(segmented))
})
