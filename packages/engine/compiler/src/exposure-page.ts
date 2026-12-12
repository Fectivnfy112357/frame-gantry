/**
 * 子帧页的绑定（QP3-04 的内部记录）。
 *
 * 为什么要有单独一页：整片页的绘制时间口径是**整数帧**（`Math.round(tl.time() * FPS)`），
 * 那是既有成片逐位不变的前提。子帧采样要的是真实小数时间，所以另出一页
 * `index.exposure.html`：同一份装配、同一套脚本，只把 onUpdate 的小数时间直接交给 drawAt。
 *
 * 边界：挂在构建产物上的**不可枚举**属性——不序列化进 run-manifest / fingerprint / 报告，
 * 不是对外契约。没有声明（`subframe` 关）时一个文件都不多产。
 */
const EXPOSURE_PAGE_PROP = 'exposurePage'

export function attachExposurePage(artifact: object, file: string): void {
  Object.defineProperty(artifact, EXPOSURE_PAGE_PROP, {
    value: file,
    enumerable: false,
    writable: false,
    configurable: false
  })
}

export function readExposurePage(artifact: object): string | undefined {
  const value = (artifact as Record<string, unknown>)[EXPOSURE_PAGE_PROP]
  return typeof value === 'string' ? value : undefined
}
