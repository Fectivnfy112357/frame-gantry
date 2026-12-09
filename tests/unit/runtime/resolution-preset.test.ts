import test from 'node:test'
import assert from 'node:assert/strict'
import { resolutionPresetFor, framesToSecondsRange } from '@framegantry/runtime'

// doc/development.md §5.10：Phase 0 的第一个红测。
// 判据（§3.7）：--resolution 只接受宿主预设；匹配不到就不传（返回 undefined）。
// 依据：hyperframes@0.10.17 `render --help` 的 --resolution 清单（9 个预设）+ 别名，
//       机制是 deviceScaleFactor，因此「任意 WxH」不可达。

test('UT-RT-05 尺寸到分辨率预设的映射', () => {
  assert.equal(resolutionPresetFor(1920, 1080), 'landscape')
  assert.equal(resolutionPresetFor(1080, 1920), 'portrait')
  assert.equal(resolutionPresetFor(2560, 1440), 'landscape-1440p')
  assert.equal(resolutionPresetFor(1440, 2560), 'portrait-1440p')
  assert.equal(resolutionPresetFor(3840, 2160), 'landscape-4k')
  assert.equal(resolutionPresetFor(2160, 3840), 'portrait-4k')
  assert.equal(resolutionPresetFor(1080, 1080), 'square')
  assert.equal(resolutionPresetFor(2160, 2160), 'square-4k')
  assert.equal(resolutionPresetFor(1440, 1440), 'square-1440p')
})

test('UT-RT-05 宿主无对应预设时必须 omit（不得发明预设）', () => {
  assert.equal(resolutionPresetFor(320, 240), undefined)
  assert.equal(resolutionPresetFor(1280, 720), undefined) // 宿主无 720p 预设
  assert.equal(resolutionPresetFor(1000, 1000), undefined) // 非预设边长
  assert.equal(resolutionPresetFor(1920, 1080.5), undefined) // 非整数
})

// UT-RT-04：宿主的 --start/--end 单位是秒，且 --end 为「到这一秒为止」（含末帧需 +1 帧）。
test('UT-RT-04 帧区间换算为秒', () => {
  assert.deepEqual(framesToSecondsRange({ startFrame: 0, endFrame: 23 }, 24), { start: 0, end: 1 })
  const r = framesToSecondsRange({ startFrame: 121, endFrame: 121 }, 24)
  assert.ok(Math.abs(r.start - 5.041666666666667) < 1e-9, String(r.start))
  // 文档 §3.7 的实测口径：frame 121 在 24fps 下 end = 122/24 = 5.0833333…
  assert.ok(Math.abs(r.end - 5.083333333333333) < 1e-9, String(r.end))
  // 有理数帧率：23.976 用 24000/1001 表达
  const ntsc = framesToSecondsRange({ startFrame: 0, endFrame: 23 }, 24000 / 1001)
  assert.ok(Math.abs(ntsc.end - (24 * 1001) / 24000) < 1e-12, String(ntsc.end))
})
