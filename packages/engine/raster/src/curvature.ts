/**
 * raster.crt —— CRT 的曲率（几何那一层）。
 *
 * 为什么单独一条：历史实现（pixi-filters 的 CRTFilter）只有 `curvature` 这个**参数**，
 * 它只进扫描线的余弦相位（`k` 缩放采样坐标），画面几何并没有变形。冻结行 S01 写的是
 * 「CRT曲率和扫描线保留于面板」——只做扫描线等于少了一条，所以这里补的是**真的几何变形**，
 * 与「仅亮度/线栅不同」可区分（见 tests/unit/raster/curvature.test.ts 的直线弯曲断言）。
 *
 * 口径（默认与边界按历史中性值定）：
 *   - curvature = 1 是中性：不做任何几何变形，返回逐字节相同的副本（旧滤镜里 1 也是中性起点）；
 *   - curvature > 1 是桶形鼓起（CRT 屏面）：强度 s = curvature - 1；
 *   - curvature < 1 按 1 处理：不产生反向（枕形）变形——负向不是这台机器的能力，不静默生效；
 *   - 采样越界按边缘像素外扩（clamp），不注入背景色、不产生透明；
 *   - 只写目标面板内部，输出与输入同尺寸（像素裁剪沿用调用方的面板）。
 *
 * 确定性：映射只由像素坐标与 curvature 决定，不读墙钟、不攒状态；同一输入两次调用逐字节相同。
 */
import { cloneImage, pixelAt, setPixel, type RasterImage, type Rect, RasterError } from './image.ts'

export interface CrtCurvatureOptions {
  /** 曲率：1 = 中性（无变形）；>1 桶形鼓起，强度 = curvature - 1；<1 按 1 处理 */
  curvature: number
  rect?: Rect
}

/** 桶形强度系数：把 (curvature-1) 折算成边缘处的采样内缩比例（角点约 2 倍于边中点）。 */
const BARREL_SCALE = 0.25

export function crtCurvature(src: RasterImage, opts: CrtCurvatureOptions): RasterImage {
  const raw = opts.curvature
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    throw new RasterError('E_RASTER_CURVATURE', 'curvature must be a finite number >= 0, got ' + String(raw))
  }
  const c = raw
  const out = cloneImage(src)
  const s = Math.max(0, c - 1)
  // 中性：逐字节相同（不是「近似不变」——这条让正反例可以按 == 判）
  if (s === 0) return out
  const r = opts.rect ?? { x: 0, y: 0, w: src.width, h: src.height }
  if (r.w <= 0 || r.h <= 0) return out
  const cx = r.w / 2
  const cy = r.h / 2
  for (let y = 0; y < r.h; y++) {
    const ny = (y + 0.5 - cy) / cy
    for (let x = 0; x < r.w; x++) {
      const nx = (x + 0.5 - cx) / cx
      const r2 = nx * nx + ny * ny
      const f = Math.max(0.05, 1 - s * BARREL_SCALE * r2)
      // 目标 → 源：边缘处向中心取源，内容随之外扩（桶形鼓起），角点外圈因此被裁掉
      const sx = Math.min(r.w - 1, Math.max(0, Math.round(cx + nx * f * cx - 0.5)))
      const sy = Math.min(r.h - 1, Math.max(0, Math.round(cy + ny * f * cy - 0.5)))
      setPixel(out, r.x + x, r.y + y, pixelAt(src, r.x + sx, r.y + sy))
    }
  }
  return out
}
