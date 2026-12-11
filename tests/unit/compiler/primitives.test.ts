import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PRIMITIVE_NAME_RE,
  PRIMITIVE_KINDS,
  RESERVED_PRIMITIVE_NAMESPACES,
  PrimitiveRegistry,
  createBuiltinRegistry,
  createPagePrimitives,
  cameraAt,
  parallaxOffsets,
  transitionAt,
  revealRect,
  shapePoints,
  gradientAt,
  cssLinearGradient,
  parseColor,
  blendMode,
  transformOf,
  typeLines,
  beatGrid,
  cueFrame,
  envelopeAt,
  mixLevelAt,
  alignAudio,
  beatQuantize,
  duckAt
} from '@framegantry/compiler'
import { rngStream, jitter, ease, spring, timeOf, frameAt, springConfig } from '@framegantry/det'

/** 四域原语（2D 图形与文字 / 相机与合成 / 音频 / 确定性基础）的可执行规格。 */

test('UT-PRIM-01 内置原语清单覆盖四域，名字合法、排序稳定、不重名', () => {
  const reg = createBuiltinRegistry()
  const names = reg.names()
  assert.ok(names.length >= 20, 'expected at least 20 builtin primitives, got ' + names.length)
  assert.deepEqual(names, [...names].sort(), 'names() must be sorted so two runs agree')
  assert.equal(new Set(names).size, names.length)
  for (const n of names) {
    assert.match(n, PRIMITIVE_NAME_RE, n + ' must be "<namespace>.<member>"')
    assert.ok(PRIMITIVE_KINDS.includes(reg.kindOf(n) as never), n + ' must carry a known kind')
  }
  const byKind = (k: string) => names.filter((n) => reg.kindOf(n) === k)
  assert.ok(byKind('draw').length >= 5, 'draw domain must cover shape/gradient/transform/type/blend')
  assert.ok(byKind('composite').length >= 3, 'composite domain must cover camera/parallax/transition/reveal')
  assert.ok(byKind('audio').length >= 3, 'audio domain must cover cue/beat/envelope/mix')
  assert.ok(byKind('determinism').length >= 4, 'determinism domain must cover rng/jitter/ease/spring/time')
  // 四域的名字前缀就是内置命名空间：调用入口与注册名一致
  for (const ns of RESERVED_PRIMITIVE_NAMESPACES)
    assert.ok(
      names.some((n) => n.startsWith(ns + '.')),
      ns + ' must be populated'
    )
})

test('UT-PRIM-02 注册表对非法输入给出显式错误码，不静默覆盖', () => {
  const cases: Array<[string, unknown, RegExp]> = [
    ['E_PRIM_INVALID_NAME', { name: 'BadName', kind: 'draw', fn: () => 1 }, /E_PRIM_INVALID_NAME/],
    ['E_PRIM_UNKNOWN_KIND', { name: 'x.y', kind: 'video', fn: () => 1 }, /E_PRIM_UNKNOWN_KIND/],
    ['E_PRIM_NOT_FUNCTION', { name: 'x.y', kind: 'draw', fn: 3 }, /E_PRIM_NOT_FUNCTION/],
    ['E_PRIM_RESERVED_NAMESPACE', { name: 'det.ease', kind: 'determinism', fn: () => 1 }, /E_PRIM_RESERVED_NAMESPACE/]
  ]
  for (const [code, spec, pattern] of cases) {
    assert.throws(() => new PrimitiveRegistry().register(spec as never), pattern, code + ' must be raised')
  }
  // 重名不得静默覆盖：同一个自定义名字注册两次 → E_PRIM_DUPLICATE
  const once = new PrimitiveRegistry()
  once.register({ name: 'sample.dup', kind: 'draw', fn: () => 1 })
  assert.throws(() => once.register({ name: 'sample.dup', kind: 'draw', fn: () => 2 }), /E_PRIM_DUPLICATE/)
  // 自定义命名空间可用；注册后命名空间对象与注册表同步可见
  const page = createPagePrimitives()
  const ok = page.register({ name: 'sample.stamp', kind: 'draw', fn: () => 7 })
  assert.equal(ok.ok, true)
  assert.equal(typeof page.ns.sample?.stamp, 'function')
  const dup = page.register({ name: 'sample.stamp', kind: 'draw', fn: () => 8 })
  assert.equal(dup.ok, false)
  assert.equal((dup as { code: string }).code, 'E_PRIM_DUPLICATE')
})

test('UT-PRIM-03 确定性基础：同一 (seed,label) 恒等，子流互不干扰，at() 与顺序无关', () => {
  const a = rngStream(7, 'particles')
  const b = rngStream(7, 'particles')
  const c = rngStream(7, 'shake')
  const first = [a.float(), a.float(), a.float()]
  const second = [b.float(), b.float(), b.float()]
  assert.deepEqual(first, second, 'same seed+label must reproduce the stream')
  assert.notDeepEqual(first, [c.float(), c.float(), c.float()], 'different labels are different substreams')
  const s = rngStream(11, 'dots')
  assert.equal(s.at(5), s.at(5))
  assert.notEqual(s.at(5), s.at(6))
  assert.throws(() => rngStream(1, ''), /E_DET_LABEL/)
  assert.throws(() => rngStream(Number.NaN, 'x'), /E_DET_SEED/)
  assert.throws(() => rngStream(1, 'x').at(-1), /E_DET_INDEX/)
  assert.throws(() => rngStream(1, 'x').pick([]), /E_DET_EMPTY/)
  const j = [0, 1, 2, 3].map((i) => jitter(3, 'k', i, 2))
  assert.deepEqual(
    j,
    [0, 1, 2, 3].map((i) => jitter(3, 'k', i, 2))
  )
  for (const v of j) assert.ok(v >= -2 && v <= 2, 'jitter stays within ±amplitude')
})

test('UT-PRIM-04 确定性基础：缓动端点、弹簧解析解、时间换算', () => {
  assert.equal(ease('linear', 0.25), 0.25)
  assert.equal(ease('expo-out', 1), 1)
  assert.equal(ease('cubic-in', 0), 0)
  assert.throws(() => ease('wobble', 0.5), /E_EASE_UNKNOWN/)
  const s0 = spring({ from: 0, to: 100, fps: 24, frequency: 1.5, damping: 0.4, frame: 0 })
  assert.equal(s0, 0, 'frame 0 is exactly the start value')
  const s12 = spring({ from: 0, to: 100, fps: 24, frequency: 1.5, damping: 0.4, frame: 12 })
  assert.equal(s12, spring({ from: 0, to: 100, fps: 24, frequency: 1.5, damping: 0.4, frame: 12 }))
  const late = spring({ from: 0, to: 100, fps: 24, frequency: 1.5, damping: 0.4, frame: 240 })
  assert.ok(Math.abs(late - 100) < 0.5, 'over time the spring settles on the target, got ' + late)
  assert.equal(timeOf(24, 24), 1)
  assert.equal(frameAt(1, 24), 24)
  assert.throws(() => timeOf(1, 0), /E_TIME_FPS/)
})

test('UT-PRIM-05 2D 图形与文字：形状点集、渐变采样、非法色值、排版溢出', () => {
  const r1 = shapePoints({ kind: 'rect', width: 10, height: 4 })
  assert.deepEqual(r1.points, [
    [0, 0],
    [10, 0],
    [10, 4],
    [0, 4]
  ])
  assert.deepEqual(
    shapePoints({ kind: 'ellipse', width: 10, height: 10, segments: 16 }).points,
    shapePoints({ kind: 'ellipse', width: 10, height: 10, segments: 16 }).points
  )
  assert.throws(() => shapePoints({ kind: 'polygon', width: 10, height: 10, sides: 2 }), /E_DRAW_SIDES/)
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 })
  assert.throws(() => parseColor('red'), /E_DRAW_COLOR/)
  const stops = [
    { at: 0, color: '#000000' },
    { at: 1, color: '#ffffff' }
  ]
  assert.deepEqual(gradientAt(stops, 0), { r: 0, g: 0, b: 0, a: 1 })
  assert.deepEqual(gradientAt(stops, 1), { r: 255, g: 255, b: 255, a: 1 })
  assert.deepEqual(gradientAt(stops, 0.5), { r: 128, g: 128, b: 128, a: 1 })
  assert.equal(cssLinearGradient(90, stops), 'linear-gradient(90deg, rgba(0,0,0,1) 0%, rgba(255,255,255,1) 100%)')
  assert.throws(() => gradientAt([{ at: 0, color: '#000' }], 0.5), /E_DRAW_GRADIENT_STOPS/)
  assert.equal(blendMode('screen'), 'screen')
  assert.throws(() => blendMode('glow'), /E_DRAW_BLEND/)
  const t = transformOf({ x: 4, y: 0, scale: 2, rotation: 0 })
  assert.deepEqual(t.matrix, [2, 0, 0, 2, 4, 0])
  assert.match(t.css, /translate\(4px,0px\) rotate\(0deg\) scale\(2\)/)
  assert.deepEqual(typeLines({ text: 'ab cd ef', maxCharsPerLine: 5 }).lines, ['ab cd', 'ef'])
  assert.throws(() => typeLines({ text: 'aaaaaaaaaa', maxCharsPerLine: 4, maxLines: 1 }), /E_DRAW_TEXT_OVERFLOW/)
})

test('UT-PRIM-06 相机与合成：推拉摇移、抖动确定性、转场与遮罩揭示', () => {
  assert.deepEqual(cameraAt({ move: 'static', progress: 0.9 }), {
    x: 0,
    y: 0,
    scale: 1,
    rotation: 0,
    shakeX: 0,
    shakeY: 0
  })
  assert.equal(cameraAt({ move: 'push', progress: 0 }).scale, 1)
  assert.equal(cameraAt({ move: 'push', progress: 1, amount: 0.5 }).scale, 1.5)
  assert.equal(cameraAt({ move: 'pull', progress: 0, amount: 0.5 }).scale, 1.5)
  assert.equal(cameraAt({ move: 'pan-left', progress: 1, amount: 40 }).x, -40)
  assert.equal(cameraAt({ move: 'roll', progress: 1, amount: 3 }).rotation, 3)
  const sh1 = cameraAt({ move: 'shake', progress: 0.5, frame: 9, seed: 2, intensity: 3 })
  const sh2 = cameraAt({ move: 'shake', progress: 0.5, frame: 9, seed: 2, intensity: 3 })
  assert.deepEqual(sh1, sh2, 'shake must be a pure function of (seed, frame)')
  assert.throws(() => cameraAt({ move: 'orbit' as never, progress: 0.5 }), /E_COMPOSITE_MOVE/)
  assert.throws(() => cameraAt({ move: 'shake', progress: 0.5, frame: 1.5 }), /E_COMPOSITE_FRAME/)
  assert.deepEqual(parallaxOffsets([{ factor: 0 }, { factor: 1 }], 100), [0, 100])
  assert.throws(() => parallaxOffsets([{ factor: Number.NaN }], 1), /E_COMPOSITE_FACTOR/)
  const mid = transitionAt('dissolve', 0.5)
  assert.deepEqual([mid.fromAlpha, mid.toAlpha], [0.5, 0.5])
  const dip = transitionAt('dip', 0.5)
  assert.deepEqual([dip.fromAlpha, dip.toAlpha], [0, 0])
  const wipe = transitionAt('wipe-left', 0.5, { width: 100, height: 50 })
  assert.deepEqual(wipe.reveal, { x: 0, y: 0, width: 50, height: 50 })
  assert.throws(() => transitionAt('spin' as never, 0.5), /E_COMPOSITE_TRANSITION/)
  assert.equal(revealRect('radial', 0.5, { width: 100, height: 100 }).radius, 25)
  assert.throws(() => revealRect('grid' as never, 0.5, { width: 1, height: 1 }), /E_COMPOSITE_REVEAL/)
})

test('UT-PRIM-07 音频：节拍网格、cue 对齐、增益包络与混音求和', () => {
  const grid = beatGrid({ bpm: 120, fps: 24, durationFrames: 48 })
  assert.equal(grid.beatFrames, 12)
  assert.deepEqual(grid.frames, [0, 12, 24, 36])
  assert.equal(beatGrid({ bpm: 90, fps: 24, offsetFrames: 2, durationFrames: 20 }).frames[0], 2)
  assert.throws(() => beatGrid({ bpm: 0, fps: 24 }), /E_AUDIO_BPM/)
  assert.throws(() => beatGrid({ bpm: 120, fps: 0 }), /E_AUDIO_FPS/)
  assert.equal(cueFrame(1.5, 24), 36)
  assert.throws(() => cueFrame(-1, 24), /E_AUDIO_SECONDS/)
  assert.equal(envelopeAt({ durationSeconds: 2, at: 0.5, fadeInSeconds: 1 }), 0.5)
  assert.equal(envelopeAt({ durationSeconds: 2, at: 2.5 }), 0)
  assert.equal(envelopeAt({ durationSeconds: 2, at: 2, fadeOutSeconds: 0.5 }), 0)
  assert.throws(
    () => envelopeAt({ durationSeconds: 1, at: 0.5, fadeInSeconds: 0.8, fadeOutSeconds: 0.5 }),
    /E_AUDIO_FADE_OVERLAP/
  )
  const tracks = [
    { startSeconds: 0, durationSeconds: 2, gain: 1 },
    { startSeconds: 1, durationSeconds: 2, gain: 0.5 }
  ]
  assert.equal(mixLevelAt(tracks, 0.5), 1)
  assert.equal(mixLevelAt(tracks, 1.5), 1.5)
  assert.equal(mixLevelAt(tracks, 1.5), mixLevelAt([...tracks].reverse(), 1.5), 'mix is order independent')
})

test('UT-PRIM-24 清单 25 个符号：四个新成员在案，四域词条不变', () => {
  const names = createBuiltinRegistry().names()
  assert.equal(names.length, 25, 'the builtin list is 25 symbols after §4.3 C2')
  assert.deepEqual(names, [...names].sort())
  const byName = new Map(
    createBuiltinRegistry()
      .specs()
      .map((s) => [s.name, s.kind])
  )
  assert.equal(byName.get('audio.beat-quantize'), 'audio')
  assert.equal(byName.get('audio.duck'), 'audio')
  assert.equal(byName.get('audio.align'), 'audio')
  assert.equal(byName.get('det.spring-config'), 'determinism')
  // 四域封闭：names() 的前缀集合仍是这四个，没有第五域
  assert.deepEqual([...new Set(names.map((n) => n.split('.')[0]))].sort(), ['audio', 'composite', 'det', 'draw'])
})

test('UT-PRIM-25 audio.beat-quantize：同帧同值、方向可选、乱序 seek 一致', () => {
  const base = { bpm: 120, fps: 24 }
  // 120bpm@24fps：12 帧/拍
  assert.equal(beatQuantize({ ...base, frame: 13 }).frame, 12)
  assert.equal(beatQuantize({ ...base, frame: 13 }).beatIndex, 1)
  assert.equal(beatQuantize({ ...base, frame: 13, direction: 'ceil' }).frame, 24)
  assert.equal(beatQuantize({ ...base, frame: 13, direction: 'floor' }).frame, 12)
  // 浮点拍帧保留：140bpm 的 10.2857… 帧/拍不会被先取整再累积
  const odd = beatQuantize({ bpm: 140, fps: 24, frame: 31 })
  assert.ok(Math.abs(odd.exactFrame - 3 * (60 / 140) * 24) < 1e-9)
  // 同输入两次同值（纯函数）
  assert.deepEqual(beatQuantize({ ...base, frame: 13 }), beatQuantize({ ...base, frame: 13 }))
  // 乱序 seek：先 40 后 7 与先 7 后 40 得到同一对结果
  const fwd = [beatQuantize({ ...base, frame: 7 }), beatQuantize({ ...base, frame: 40 })]
  const rev = [beatQuantize({ ...base, frame: 40 }), beatQuantize({ ...base, frame: 7 })].reverse()
  assert.deepEqual(fwd, rev)
  assert.throws(() => beatQuantize({ ...base, frame: 1, direction: 'sideways' as never }), /E_AUDIO_DIRECTION/)
  assert.throws(() => beatQuantize({ ...base, frame: -1 }), /E_AUDIO_FRAME/)
  assert.throws(() => beatQuantize({ bpm: 0, fps: 24, frame: 1 }), /E_AUDIO_BPM/)
})

test('UT-PRIM-26 audio.duck：触发帧表顺序无关、不攒状态、边界显式', () => {
  const spec = { fps: 24, frame: 8, depth: 0.8, attackFrames: 4, releaseFrames: 12 }
  const a = duckAt({ ...spec, triggers: [0, 20] })
  const b = duckAt({ ...spec, triggers: [20, 0] })
  assert.equal(a, b, 'trigger order must not matter')
  assert.equal(duckAt({ ...spec, triggers: [] }), 1, 'no trigger = untouched')
  assert.equal(duckAt({ ...spec, triggers: [100] }), 1, 'future trigger does not duck yet')
  assert.equal(duckAt({ ...spec, frame: 0, triggers: [0] }), 1, 'instant of the hit: attack starts at 0')
  assert.ok(duckAt({ ...spec, frame: 4, triggers: [0] }) < a, 'full attack ducks deeper than mid-attack')
  // 越界深度与非法帧：显式错误，不静默夹取
  assert.throws(() => duckAt({ ...spec, depth: 1.5, triggers: [0] }), /E_AUDIO_DEPTH/)
  assert.throws(() => duckAt({ ...spec, triggers: [1.5] }), /E_AUDIO_TRACK/)
  assert.equal(duckAt({ ...spec, depth: 0, triggers: [0] }), 1, 'depth 0 is a pass-through')
})

test('UT-PRIM-27 audio.align：cue 与拍子的偏差是可断言的毫秒数', () => {
  // 120bpm@24fps，cue 在 0.5s = 12 帧，正好落在第 1 拍
  assert.deepEqual(alignAudio({ cueSeconds: 0.5, fps: 24, bpm: 120 }), {
    frame: 12,
    beatFrame: 12,
    offsetFrames: 0,
    residualMs: 0
  })
  // 0.52s = 12.48 → 12 帧（G2 口径四舍五入），仍在拍上
  assert.equal(alignAudio({ cueSeconds: 0.52, fps: 24, bpm: 120 }).offsetFrames, 0)
  // 0.6s = 14.4 → 14 帧，最近拍 12，晚 2 帧 ≈ 83.3ms
  const late = alignAudio({ cueSeconds: 0.6, fps: 24, bpm: 120 })
  assert.equal(late.frame, 14)
  assert.equal(late.offsetFrames, 2)
  assert.ok(Math.abs(late.residualMs - (2 / 24) * 1000) < 1e-9)
  assert.throws(() => alignAudio({ cueSeconds: 0.6, fps: 24, bpm: 0 }), /E_AUDIO_BPM/)
})

test('UT-PRIM-28 det.spring-config：预设是闭集，产出可直接喂 spring()', () => {
  const cfg = springConfig('standard')
  assert.deepEqual(cfg, { name: 'standard', frequency: 2, damping: 0.75 })
  assert.throws(() => springConfig('wobbly'), /E_SPRING_PRESET/)
  const at = (frame: number) =>
    spring({ from: 0, to: 100, fps: 24, frequency: cfg.frequency, damping: cfg.damping, frame })
  assert.equal(at(0), 0, 'starts at from')
  assert.equal(at(0), at(0), 'same frame twice = same value')
  // 解析解：越往后越靠近 to，且过阻尼预设不振荡（单调）
  const critical = springConfig('critical')
  const seq = [0, 6, 12, 24, 48].map((f) =>
    spring({ from: 0, to: 100, fps: 24, frequency: critical.frequency, damping: critical.damping, frame: f })
  )
  for (let i = 1; i < seq.length; i++) assert.ok((seq[i] as number) >= (seq[i - 1] as number))
  assert.ok((seq[seq.length - 1] as number) > 90)
})
