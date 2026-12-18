import test from 'node:test'
import assert from 'node:assert/strict'
import type { BuildArtifact, RenderPlan } from '@framegantry/schema'
import { readContactAudio, readContactAudioEvidence } from '../../packages/engine/runtime/src/contact-audio.ts'
import { mixFilterGraph } from '../../packages/engine/postprocess/src/mix.ts'

const fmt = (name: string, row: unknown) => '[Browser] __renderSdk:contact-audio-' + name + ' ' + JSON.stringify(row)
const decl = (instance: string, count = 1) =>
  fmt('track', { instance, asset: 'sample.wav', gain: 0.5, count, worldOwner: 'moving-subject' })
const contact = (instance: string, time = 0.375) =>
  fmt('event', { instance, index: 0, event: { time, subject: 'box', part: 'origin', surface: 'deck', crossing: 0 } })
const plan = {
  fps: 24,
  durationFrames: 36,
  components: ['first', 'second'].map((instancePath) => ({ instancePath, id: 'shot', startFrame: 0, endFrame: 36 })),
  assets: [{ componentId: 'shot', logicalPath: 'sample.wav', kind: 'audio', sha256: 'same-asset' }]
} as RenderPlan
const artifact = { assetFiles: [{ diskPath: '/sealed/sample.wav', sha256: 'same-asset' }] } as BuildArtifact

test('相同源接触在分段与两个已声明视图中只入混音一次，保留真实发生样本', () => {
  const staged = [decl('first'), contact('first'), decl('second'), contact('second')]
  const tracks = readContactAudio([...staged, ...staged].join('\n'), plan, artifact)
  assert.deepEqual(tracks, [{ src: '/sealed/sample.wav', startSeconds: 0.375, durationSeconds: 1.125, gain: 0.5 }])
  const graph = mixFilterGraph(tracks, 1.5)
  assert.match(graph.filterComplex, /adelay=delays=18000S:all=1/)
  assert.doesNotMatch(graph.filterComplex, /18400S/)
  assert.deepEqual(readContactAudio(decl('first', 0), plan, artifact), [])
})

test('有声声明缺事件、编译资产不匹配、跨界或双机位接触冲突不能交付', () => {
  for (const rows of [
    [decl('first')],
    [decl('other'), contact('other')],
    [decl('first'), contact('first', 1.5)],
    [decl('first'), contact('first'), decl('second'), contact('second', 0.5)]
  ])
    assert.throws(() => readContactAudio(rows.join('\n'), plan, artifact), /E_DOMAIN_CONTACT_AUDIO/)
  const unavailable = { ...artifact, assetFiles: [] }
  assert.throws(() => readContactAudio(decl('first', 0), plan, unavailable), /compiled audio asset/)
})

test('不同接触身份不能因实际混音值相同而等价；合法复拍顺序和重复不改变证据', () => {
  const rows = [decl('first'), contact('first'), decl('second'), contact('second'), fmt('complete', { tracks: 2 })]
  const options = { requireComplete: true }
  const initial = readContactAudioEvidence(rows.join('\n'), plan, artifact, options)
  const replayed = readContactAudioEvidence(
    [...Array.from(rows).reverse(), ...rows].join('\n'),
    plan,
    artifact,
    options
  )
  assert.throws(
    () => readContactAudioEvidence(rows.slice(0, -1).join('\n'), plan, artifact, options),
    /complete contact-audio preparation receipt/
  )
  const altered = readContactAudioEvidence(
    rows.map((row) => row.replace('"subject":"box"', '"subject":"bin"')).join('\n'),
    plan,
    artifact,
    options
  )
  assert.equal(replayed.digest, initial.digest)
  assert.deepEqual(altered.tracks, initial.tracks)
  assert.notEqual(altered.digest, initial.digest)
})
