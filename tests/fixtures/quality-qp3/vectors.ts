/**
 * QP3-01 的冻结参考向量。
 *
 * 真值来自计划 §3 QP3-02 已定的算子，按公式独立手算后写成字面量：
 *   线性 Rec.709 → Y=dot(C,[.2126,.7152,.0722]) → L=Y/(1+Y), C1=C/(1+Y)
 *   max(C1)>1 时 C2 = L + (C1-L)·(1-L)/(max(C1)-L)，否则 C2 = C1
 *   sRGB8 = round(OETF(C2) · 255)
 * 这些数**不是**从实现里读出来的；改实现不会自动改这里。
 */
export interface Qp3Vector {
  name: string
  linear: [number, number, number]
  mapped: [number, number, number]
  srgb8: [number, number, number]
}

/** 留出向量：不参与定标（容差不是看它们定的），只用来复证同一份参考。 */
export const QP3_HELD_OUT: Qp3Vector[] = [
  { name: 'held-mixed', linear: [0.35, 0.7, 0.15], mapped: [0.220698, 0.441395, 0.094585], srgb8: [129, 177, 87] },
  { name: 'held-desat', linear: [3, 1.5, 0.2], mapped: [1, 0.56826, 0.194086], srgb8: [255, 199, 122] },
  { name: 'held-dark', linear: [0.02, 0.02, 0.02], mapped: [0.019608, 0.019608, 0.019608], srgb8: [38, 38, 38] },
  { name: 'held-pastel', linear: [1.2, 0.6, 0.9], mapped: [0.68602, 0.34301, 0.514515], srgb8: [216, 158, 190] }
]

export const QP3_VECTORS: Qp3Vector[] = [
  { name: 'black', linear: [0, 0, 0], mapped: [0, 0, 0], srgb8: [0, 0, 0] },
  { name: 'gray-y1', linear: [1, 1, 1], mapped: [0.5, 0.5, 0.5], srgb8: [188, 188, 188] },
  { name: 'gray-y2', linear: [2, 2, 2], mapped: [0.6666667, 0.6666667, 0.6666667], srgb8: [213, 213, 213] },
  { name: 'gray-y4', linear: [4, 4, 4], mapped: [0.8, 0.8, 0.8], srgb8: [231, 231, 231] },
  { name: 'red-y1', linear: [1, 0, 0], mapped: [0.824674, 0, 0], srgb8: [234, 0, 0] },
  { name: 'red-y4', linear: [4, 0, 0], mapped: [1, 0.313661, 0.313661], srgb8: [255, 152, 152] },
  { name: 'green-y2', linear: [0, 2, 0], mapped: [0, 0.82291, 0], srgb8: [0, 234, 0] },
  { name: 'blue-y8', linear: [0, 0, 8], mapped: [0.316799, 0.316799, 1], srgb8: [153, 153, 255] }
]

/** 显示参考层（DOM / pixi）的恒等色：这些值不能被场景映射改掉。 */
export const QP3_DISPLAY_COLORS: Array<{ name: string; hex: string; srgb8: [number, number, number] }> = [
  { name: 'red', hex: '#ff0000', srgb8: [255, 0, 0] },
  { name: 'mid-gray', hex: '#808080', srgb8: [128, 128, 128] },
  { name: 'teal', hex: '#0f8a7a', srgb8: [15, 138, 122] },
  { name: 'white', hex: '#ffffff', srgb8: [255, 255, 255] }
]
