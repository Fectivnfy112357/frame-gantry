import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly, loadTheme, runAssembly } from '@framegantry/sdk'

const example = 'node_modules/@framegantry/sdk/examples/scenery'
const root = process.cwd()
cpSync(join(example, 'components/shots/support-study'), 'components/shots/support-study', { recursive: true })
const rms = (pcm, lo, hi) => {
  let squared = 0
  for (let index = lo; index < hi; index++) squared += pcm.readInt16LE(index * 2) ** 2
  return Math.sqrt(squared / (hi - lo))
}
let whole
for (const [name, impact, segmentFrames] of [
  ['whole', 'floor'],
  ['split', 'floor', 14],
  ['negative', 'floor-miss']
]) {
  const doc = JSON.parse(readFileSync(join(example, 'support-study.json'), 'utf8'))
  doc.components[0].slots = { impact }
  const themeId = doc.theme.base
  const outDir = join(root, 'out', 'support-audio-' + name)
  const compiled = await compileAssembly(doc, { root, outDir, themeId, theme: loadTheme(root, themeId) })
  const result = await runAssembly(compiled, { format: 'mp4', workers: 1, segmentFrames })
  assert.ok(result.outFile && result.frames === 42, JSON.stringify(result.verdicts))
  const log = readFileSync(join(outDir, 'hyperframes.log'), 'utf8')
  const rows = Array.from(log.matchAll(/__renderSdk:contact-audio-event (\{[^\n]+\})/g), ([, row]) => JSON.parse(row))
  const distinct = new Map(rows.map((row) => [JSON.stringify(row), row]))
  assert.equal(distinct.size, impact === 'floor' ? 1 : 0)
  const track = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=sample_rate',
      '-of',
      'default=nw=1:nk=1',
      result.outFile
    ],
    { encoding: 'utf8' }
  )
  assert.equal(track.status, 0, track.stderr)
  if (impact === 'floor-miss') {
    assert.equal(track.stdout.trim(), '')
    continue
  }
  assert.equal(track.stdout.trim(), '48000')
  const [{ event }] = [...distinct.values()]
  const index = Math.round(event.time * 48000)
  assert.ok(Math.abs(event.time * doc.composition.fps - Math.round(event.time * doc.composition.fps)) > 0.005)
  const decoded = spawnSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    result.outFile,
    '-map',
    '0:a:0',
    '-ac',
    '1',
    '-ar',
    '48000',
    '-f',
    's16le',
    '-'
  ])
  assert.equal(decoded.status, 0, decoded.stderr.toString())
  assert.ok(decoded.stdout.length > 2 * (index + 8000))
  const signal = rms(decoded.stdout, index + 300, index + 1000)
  assert.ok(signal > 200, 'the precise contact window contains actual decoded audio')
  assert.ok(rms(decoded.stdout, index - 6000, index - 3000) < signal / 40)
  assert.ok(rms(decoded.stdout, index + 6000, index + 8000) < signal / 40)
  if (name === 'whole') whole = decoded.stdout
  else assert.deepEqual(decoded.stdout, whole, 'segment re-preparation must not add or move a sound')
  console.log(JSON.stringify({ name, impact, seconds: event.time, index, signal }))
}
