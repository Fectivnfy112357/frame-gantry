type Size = readonly [number, number]

/**
 * 页面 / `contain` 摆放的**唯一生产入口**（QP1-02 的 1.125 分数倍即出自这里）。
 *
 * 它只回答一件事：设计尺寸放进输出画幅（内缩 inset 之后）后的倍率与**小数**摆放矩形。
 * 不取整、不重采样、不引入第二条绘制路径——取整会让 1.125 的边逐行漂移 1px，
 * 那正是分数倍下与原生光栅化对不上的来源。
 *
 * 消费方契约（这条比函数本身更重要）：拿到 `bounds` 后应当**按这个设备尺寸原生光栅化**
 * （例如 `width/height = bounds[2]/bounds[3]`、`viewBox` 仍是设计尺寸的 SVG），
 * 而不是「先按设计尺寸画一遍再用 CSS `scale()` 放大」——后者是对已光栅化的位图做重采样，
 * 边缘由缩放滤波决定。这里的数学只固定**尺寸与位置**，谁选哪种光栅化由消费方决定；
 * 本模块不声称两种做法逐像素等价，等价只能由实测给出。
 *
 * 裁剪口径：设计盒（0..designWidth / 0..designHeight）之外的内容在两种做法下都被裁掉，
 * 因为光栅化的视口就是设计尺寸的 viewBox。摆放矩形只决定它落在画幅的哪一块。
 */
export interface PanelFit {
  /** 输出倍率（contain：两轴同值） */
  scale: number
  /** 摆放矩形（小数坐标，不取整）：[x, y, w, h]，w/h 是**设备像素**尺寸 */
  bounds: readonly [number, number, number, number]
}

/**
 * contain 摆放：保持设计比例放进输出画幅，留白均分。
 *
 * 参数校验沿用既有错误码 `E_PANEL_FIT`；不先取整再算——取整会让 1.125 的边逐行漂移。
 */
export function containPanel([width, height]: Size, [designWidth, designHeight]: Size, inset: number): PanelFit {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0)
    throw new Error('E_PANEL_FIT: invalid viewport size')
  if (!Number.isFinite(designWidth) || designWidth <= 0 || !Number.isFinite(designHeight) || designHeight <= 0)
    throw new Error('E_PANEL_FIT: invalid design size')
  if (!Number.isFinite(inset) || inset < 0 || width <= 2 * inset || height <= 2 * inset)
    throw new Error('E_PANEL_FIT: invalid viewport, design size or inset')
  const scale = Math.min((width - 2 * inset) / designWidth, (height - 2 * inset) / designHeight)
  const w = designWidth * scale
  const h = designHeight * scale
  return { scale, bounds: [(width - w) / 2, (height - h) / 2, w, h] }
}
