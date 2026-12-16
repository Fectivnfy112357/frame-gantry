import type { Pt } from '../types.ts'

// 固定偏移在父段坐标中，轨道平移在世界坐标中。静态装配和带时间键的文档都只做一次变换。
export function segmentFrame(
  origin: Pt,
  parentAngle: number,
  length: number,
  localAngle: number,
  transform?: { offsetX?: number; offsetY?: number; deltaX?: number; deltaY?: number; deltaAngle?: number }
) {
  const { offsetX = 0, offsetY = 0, deltaX = 0, deltaY = 0, deltaAngle = 0 } = transform ?? {}
  const unit = Math.PI / 180
  const p = parentAngle * unit
  const root = {
    x: origin.x + offsetX * Math.cos(p) - offsetY * Math.sin(p) + deltaX,
    y: origin.y + offsetX * Math.sin(p) + offsetY * Math.cos(p) + deltaY
  }
  const angle = parentAngle + localAngle + deltaAngle
  const end = { x: root.x + length * Math.cos(angle * unit), y: root.y + length * Math.sin(angle * unit) }
  return { root, end, angle, length }
}
