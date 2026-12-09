import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
// 真渲染用例走有界渲染池（与 Phase C/D 同一套并发纪律：4 槽位）
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))

interface Verdict {
  gateId: string
  ruleId: string
  status: string
  current?: string
}
interface Run {
  frames: number
  verdicts: Verdict[]
  log: string
  dir: string
}

/**
 * 一次 full 渲染：断言的是可观察量（帧数、像素、裁决、渲染日志），不是源码里有没有某段文字。
 *
 * G25 与 G31 不在断言集里，理由各自不同：
 *  - G25「框架是否被改动」在本分支上必然 block（这就是改框架本身的分支形态，gates §5 G25⑥ 的
 *    口径），且索引与磁盘条目的差异由并行任务收口，本任务按约定不动索引；
 *  - G31 是交付聚合，它的输入包含上面这些非 pass，因此不构成独立判据。
 * G17/G21 在 png-sequence 下报 not-implemented（没有媒体/音轨可判），属既定口径。
 */
function render(project: string, out: string): Run {
  const dir = join(root, out)
  rmSync(dir, { recursive: true, force: true })
  const res = pooledSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      join('tests/fixtures/projects', project + '.json'),
      '--out',
      out,
      '--json'
    ],
    { cwd: root, encoding: 'utf8', timeout: 600000, env: { ...process.env, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  const payload = JSON.parse(line) as { frames: number; verdicts: Verdict[] }
  const logPath = join(dir, 'hyperframes.log')
  return {
    frames: payload.frames,
    verdicts: payload.verdicts,
    log: existsSync(logPath) ? readFileSync(logPath, 'utf8') : '',
    dir
  }
}

function framePath(dir: string, index = 1): string {
  const frames = join(dir, 'frames')
  const names = readdirSync(frames)
    .filter((f) => f.startsWith('frame_'))
    .sort()
  assert.ok(names.length >= index, 'expected at least ' + index + ' frame(s), got ' + names.length)
  return join(frames, names[index - 1] as string)
}

function meanLuma(file: string): number {
  const png = PNG.sync.read(readFileSync(file))
  let sum = 0
  for (let i = 0; i < png.data.length; i += 4)
    sum +=
      0.2126 * (png.data[i] as number) + 0.7152 * (png.data[i + 1] as number) + 0.0722 * (png.data[i + 2] as number)
  return sum / (png.data.length / 4)
}

/** 这些门在 P1 的每个样例上都必须「不阻断」：资产、引用、就绪、帧、主题、色彩、宿主结构。 */
const MUST_NOT_BLOCK = [
  'G1',
  'G2',
  'G3',
  'G4',
  'G5',
  'G6',
  'G7',
  'G8',
  'G9',
  'G10',
  'G12',
  'G14',
  'G18',
  'G19',
  'G20',
  'G23',
  'G29'
]

function assertClean(run: Run, label: string) {
  for (const gate of MUST_NOT_BLOCK) {
    const hits = run.verdicts.filter((v) => v.gateId === gate)
    assert.ok(hits.length > 0, label + ': ' + gate + ' must run')
    const blocking = hits.filter((v) => v.status === 'block')
    assert.equal(blocking.length, 0, label + ': ' + gate + ' must not block: ' + JSON.stringify(blocking))
  }
  // 后处理链在真实渲染里必须是多趟（不是静默退回单趟）；日志是观测通道，不参与裁决
  const pipeline = run.log.match(/__renderSdk:post-pipeline (\{[^\n]*\})/g) ?? []
  assert.ok(pipeline.length > 0, label + ': post-pipeline log missing (multi-pass not exercised)')
  for (const raw of pipeline) {
    const info = JSON.parse(raw.slice(raw.indexOf('{'))) as { passes: number; dof: number }
    assert.equal(info.passes, 5, label + ': the post chain must run five passes')
  }
}

const STILLS = [
  { key: 'character', label: '角色', project: 'p1-still-character' },
  { key: 'terrain', label: '地形', project: 'p1-still-terrain' },
  { key: 'water', label: '水面', project: 'p1-still-water' }
]
const stillMeans: Record<string, number> = {}

// CT-P1-01：P1 的三张静帧（角色 / 地形 / 水面）各出一张真实静帧，且素材链路与材质通道干净
for (const still of STILLS) {
  test('CT-P1-01 ' + still.label + '静帧：' + still.project + ' 渲出非黑静帧且资产/主题/色彩门不阻断', () => {
    const run = render(still.project, join('out/gates/phaseP1', still.project))
    assert.equal(run.frames, 2, 'frames must match durationFrames')
    const file = framePath(run.dir, 1)
    const mean = meanLuma(file)
    assert.ok(mean > 8, still.label + '静帧不得是黑帧: mean ' + mean.toFixed(2) + ' (' + file + ')')
    stillMeans[still.key] = mean
    assertClean(run, still.label)
  })
}

// CT-P1-02：三张静帧是三种不同题材的内容（不是同一张图渲三次）
test('CT-P1-02 三张静帧内容互不相同（角色 / 地形 / 水面各自可辨）', () => {
  assert.deepEqual(
    Object.keys(stillMeans).sort(),
    ['character', 'terrain', 'water'],
    'CT-P1-01 must have produced all three stills first'
  )
  const values = ['character', 'terrain', 'water'].map((k) => stillMeans[k] as number)
  const max = Math.max(...values)
  const min = Math.min(...values)
  assert.ok(
    max - min > 10,
    'the three stills must differ in luminance, got ' + values.map((v) => v.toFixed(2)).join('/')
  )
})

// CT-P1-03：跨主题材质用例——同一组件、两套主题，材质与着色 uniform 都跟着主题变
test('CT-P1-03 跨主题材质：同一着色组件在 dark-grid / light-editorial 下画面随主题变化，且主题纪律干净', () => {
  const dark = render('p1-shader-dark', 'out/gates/phaseP1/p1-shader-dark')
  const light = render('p1-shader-light', 'out/gates/phaseP1/p1-shader-light')
  const darkMean = meanLuma(framePath(dark.dir, 1))
  const lightMean = meanLuma(framePath(light.dir, 1))
  assert.ok(darkMean > 8 && lightMean > 8, 'both themes must render non-black: ' + darkMean + '/' + lightMean)
  assert.ok(
    Math.abs(darkMean - lightMean) > 10,
    'theme change must change the picture (material + shader token): ' +
      darkMean.toFixed(2) +
      ' vs ' +
      lightMean.toFixed(2)
  )
  for (const [label, run] of [
    ['dark-grid', dark],
    ['light-editorial', light]
  ] as const) {
    // 主题纪律：零字面量命中、零未授权 token 读、零 ctx.raw
    const g29 = run.verdicts.filter((v) => v.gateId === 'G29')
    assert.ok(g29.length > 0, label + ': G29 must run')
    assert.equal(
      g29.filter((v) => v.status === 'block').length,
      0,
      label + ': G29 must be clean: ' + JSON.stringify(g29)
    )
    // 受控着色真的被绑定过：日志里出现 token uniform 与帧号 uniform
    const shaderLog = run.log.match(/__renderSdk:shader (\{[^\n]*\})/g) ?? []
    assert.ok(shaderLog.length > 0, label + ': custom shading entry was not exercised')
    const bound = JSON.parse(shaderLog[0]!.slice(shaderLog[0]!.indexOf('{'))) as { uniforms: string[] }
    assert.deepEqual(bound.uniforms, ['uPhase', 'uTint'], label + ': token + frame uniforms must be bound')
    assertClean(run, label)
  }
})
