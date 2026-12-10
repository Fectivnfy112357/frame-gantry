import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring } from '@framegantry/authoring'
import { snapPolygonToGrid } from '../../../packages/engine/authoring/src/geometry/snap.ts'
import { blob, iouOf, maskOf, onGrid, traceMask } from './helpers.ts'

/**
 * N2 轮廓拟合工具（§7.4.3）：让作者不靠算坐标就能把轮廓描准。
 *
 * 参考只在诊断期生成：程序化 blob → 格心掩码 → Moore 跟踪出**有序**轮廓 → 在锚点预算内拟合 → 贴格。
 * 这不是任何外部答案数据（账本 ws-8eb7fc4766：答案只读、不进仓库、不进声明）。
 * demo 的 0.865 是对外部答案掩码读的，与本文件的 0.9541 不是同一参考，两个数不可比。
 */

const N = 80

function reference(r: number, wobble: number): { mask: Set<string>; contour: Array<{ x: number; y: number }> } {
  const mask = maskOf(blob(40, 40, r, wobble), N)
  return { mask, contour: traceMask(mask, N) }
}

test('UT-AUTHORING-N2 轮廓拟合：同一参考下 IoU ≥0.95、锚点不增，两类反例必红', () => {
  const { mask, contour } = reference(24, 0.08)
  const fitted = authoring['path.spline']({ fit: { contour, maxAnchors: 32 } })
  const green = iouOf(maskOf(fitted.points, N), mask)
  assert.ok(
    green.iou >= 0.95,
    '拟合后格集 IoU ' + green.iou.toFixed(4) + '（只引擎 ' + green.onlyA + ' / 只参考 ' + green.onlyB + '）'
  )
  assert.ok(
    fitted.anchors.length <= 32,
    '锚点 ' + fitted.anchors.length + ' ≤ 预算 32，且远少于参考轮廓 ' + contour.length + ' 点'
  )
  assert.equal(onGrid(fitted.points), true, '拟合结果全在格线')

  // 反例 1（demo 记的失败模式）：只吸附锚点、不做加密 → 形状被削掉
  const anchorOnly = snapPolygonToGrid(fitted.anchors, 1, false)
  const red1 = iouOf(maskOf(anchorOnly, N), mask)
  assert.ok(red1.iou < 0.95, '红：顶点级直接吸附 IoU ' + red1.iou.toFixed(4) + ' < 0.95')

  // 反例 2：完全不做吸附 → 顶点不在格线（贴格是这条能力的机制，不是可选项）
  const noSnap = authoring['path.spline']({ fit: { contour, maxAnchors: 32, snap: false } })
  assert.equal(onGrid(noSnap.points), false, '红：不吸附时顶点落在格线之外')
  // 诚实读数：不吸附的格集 IoU 仍然 ≥0.95（' + '形状本身没坏，坏的是不贴格）——所以红判据是「在格线」，不是 IoU
  const noSnapIou = iouOf(maskOf(noSnap.points, N), mask).iou
  assert.ok(noSnapIou >= 0.95, '记录：不吸附的 IoU ' + noSnapIou.toFixed(4) + '（贴格的判据不是它）')
})

test('UT-AUTHORING-N2b 高频参考上的已知上限：0.9362 < 0.95，不当作通过', () => {
  const { mask, contour } = reference(18, 0.16)
  const fitted = authoring['path.spline']({ fit: { contour, maxAnchors: 32 } })
  const got = iouOf(maskOf(fitted.points, N), mask)
  // 这条不是断言「合格」，而是把上限钉住：高频细节越多，贴格越难到 0.95。
  assert.ok(got.iou < 0.95, '已知上限：高频参考 IoU ' + got.iou.toFixed(4) + '（判据要求 ≥0.95，本参考未达）')
  const anchorOnly = snapPolygonToGrid(fitted.anchors, 1, false)
  assert.ok(iouOf(maskOf(anchorOnly, N), mask).iou < got.iou, '同一参考上，只吸附锚点仍比拟合差')
})
