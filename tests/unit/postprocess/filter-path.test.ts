import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { escapeFilterPath } from '@framegantry/postprocess'

test('调色滤镜保留盘符、空格与滤镜分隔符', () => {
  assert.equal(escapeFilterPath('C:\\film\\grade.cube'), 'C\\\\:\\\\\\\\film\\\\\\\\grade.cube')
  mkdirSync('out', { recursive: true })
  const dir = mkdtempSync(resolve('out/filter-'))
  const cube = join(dir, process.platform === 'win32' ? "色 [a,b]'s.cube" : "C:色 [a,b]'s.cube")
  writeFileSync(cube, 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n')
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=s=16x16',
    '-vf',
    'lut3d=' + escapeFilterPath(cube),
    '-frames:v',
    '1',
    '-f',
    'null',
    '-'
  ])
})
