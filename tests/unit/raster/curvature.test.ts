import test from 'node:test'
import assert from 'node:assert/strict'
import { createImage, crtCurvature, pixelAt, setPixel } from '@framegantry/raster'

// UT-QC-22：CRT 曲率是**几何**那一层，不是又一条亮度线。
// 三条可判的性质：中性严格恒等（1）、直边真的弯（>1，且弯曲方向对称）、同参数两次调用逐字节相同。

function grid(w: number, h: number) {
  const img = createImage(w, h, [255, 255, 255, 255])
  // 两条竖线 + 一条横线：竖线的横向位移就是「弯不弯」的直接读数
  for (let y = 0; y < h; y++) {
    setPixel(img, Math.floor(w * 0.25), y, [0, 0, 0, 255])
    setPixel(img, Math.floor(w * 0.75), y, [0, 0, 0, 255])
  }
  for (let x = 0; x < w; x++) setPixel(img, x, Math.floor(h * 0.5), [0, 0, 0, 255])
  return img
}

/** 某一行的墨点中心 x：只取左半边（避开右侧那根对称竖线），子像素精度 */
function inkCenter(img: { width: number; height: number }, y: number): number {
  let sum = 0
  let n = 0
  for (let x = 0; x < Math.floor(img.width / 2); x++) {
    const p = pixelAt(img as never, x, y)
    if (p[0] + p[1] + p[2] < 384) {
      sum += x
      n += 1
    }
  }
  return n === 0 ? NaN : sum / n
}

test('UT-QC-22 curvature=1 是严格中性：逐字节相同（不是近似不变）', () => {
  const src = grid(64, 36)
  const out = crtCurvature(src, { curvature: 1 })
  assert.equal(out.width, src.width)
  assert.equal(out.height, src.height)
  assert.deepEqual(Buffer.from(new Uint8Array(out.data)), Buffer.from(new Uint8Array(src.data)))
  // <1 也按中性处理：不产生反向变形
  const under = crtCurvature(src, { curvature: 0.4 })
  assert.deepEqual(Buffer.from(new Uint8Array(under.data)), Buffer.from(new Uint8Array(src.data)))
})

test('UT-QC-22 curvature>1 真的把直边弯掉：竖线在上下两端同向外鼓，中段最直，左右对称', () => {
  const src = grid(64, 36)
  const out = crtCurvature(src, { curvature: 1.8 })
  // 中间行与靠近上下边缘的行：同一根竖线的墨点中心必须不同（弯曲），否则就是「只有亮度不同」
  // 中段取横线之外的相邻行（横线整行全暗，会把中心拉到画幅中央）
  const mid = inkCenter(out, 17)
  const top = inkCenter(out, 2)
  assert.ok(Number.isFinite(mid) && Number.isFinite(top), '两行都要有墨点')
  assert.ok(Math.abs(top - mid) > 1, '竖线必须弯：顶端墨点中心与中段差 > 1 px（实测 ' + (top - mid).toFixed(2) + '）')
  // 同一根竖线在上下两端**同向**外鼓（桶形对竖线是外扩，不是 S 形），且两端位移都大于中段
  const bottom = inkCenter(out, 33)
  assert.ok(
    (top - mid) * (bottom - mid) > 0,
    '上下两端必须同向外鼓（实测 top-mid=' + (top - mid).toFixed(2) + ', bottom-mid=' + (bottom - mid).toFixed(2) + '）'
  )
  assert.ok(Math.abs(bottom - mid) > 1, '底端也要弯（实测 ' + (bottom - mid).toFixed(2) + '）')
  // 中段接近原位置（左竖线在 x≈16），桶形只把靠边的行往外推
  assert.ok(mid < 17.5, '中段墨点仍在原竖线附近（实测 ' + mid.toFixed(2) + '）')

  // 左右对称：右竖线（x≈48）的位移与左竖线大小相等、方向相反
  const rightOf = (img: typeof out, y: number) => {
    let sum = 0
    let n = 0
    for (let x = Math.ceil(img.width / 2); x < img.width; x++) {
      const p = pixelAt(img, x, y)
      if (p[0] + p[1] + p[2] < 384) {
        sum += x
        n += 1
      }
    }
    return n === 0 ? NaN : sum / n
  }
  const rightShift = rightOf(out, 2) - rightOf(out, 17)
  const leftShift = top - mid
  assert.ok(
    rightShift > 0 && leftShift < 0,
    '左右两根竖线必须向外分开（实测左 ' + leftShift.toFixed(2) + ' / 右 ' + rightShift.toFixed(2) + '）'
  )
  assert.ok(Math.abs(Math.abs(rightShift) - Math.abs(leftShift)) <= 1, '两侧位移大小应基本相等')
})

test('UT-QC-22 同一输入两次调用逐字节相同；非法曲率显式失败', () => {
  const src = grid(32, 18)
  const a = crtCurvature(src, { curvature: 1.5 })
  const b = crtCurvature(src, { curvature: 1.5 })
  assert.deepEqual(Buffer.from(new Uint8Array(a.data)), Buffer.from(new Uint8Array(b.data)))
  assert.throws(() => crtCurvature(src, { curvature: Number.NaN }), /E_RASTER_CURVATURE/)
  assert.throws(() => crtCurvature(src, { curvature: -1 }), /E_RASTER_CURVATURE/)
})
