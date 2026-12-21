/**
 * 子帧页的绑定。
 *
 * 为什么要有单独一页：整片页的绘制时间口径是**整数帧**（`Math.round(tl.time() * FPS)`），
 * 那是既有成片逐位不变的前提。子帧采样要的是真实小数时间，所以另出一页
 * `index.exposure.html`：同一份装配、同一套脚本，只把 onUpdate 的小数时间直接交给 drawAt。
 *
 * 边界：挂在构建产物上的**不可枚举**属性——不序列化进 run-manifest / fingerprint / 报告，
 * 不是对外契约。没有声明（`subframe` 关）时一个文件都不多产。
 */
import { readFileSync } from 'node:fs'
import { sampleResponses, type ResponseTrack } from './response-track.ts'
const overlays = new WeakMap<object, string>()
const templates = new WeakMap<object, string>()
export const exposureResponseSource = Symbol('exposureResponseSource')
type ResponseSeal = { shots: ResponseTrack['shots']; fps: number }
const responseSources = new WeakMap<object, ResponseSeal>()
const integerResponseTracks = new WeakSet<object>()
const EXPOSURE_PAGE_PROP = 'exposurePage'

export function attachExposurePage(
  artifact: object,
  file: string,
  overlay?: string,
  responses?: { source?: ResponseSeal; integerOnly?: boolean }
): void {
  if (responses?.source) responseSources.set(artifact, structuredClone(responses.source))
  if (responses?.integerOnly) integerResponseTracks.add(artifact)
  if (overlay !== undefined) overlays.set(artifact, overlay)
  templates.set(artifact, readFileSync(file, 'utf8'))
  Object.defineProperty(artifact, EXPOSURE_PAGE_PROP, {
    value: file,
    enumerable: false,
    writable: false,
    configurable: false
  })
}

export function hasDisplayReferencePage(artifact: object): boolean {
  return overlays.has(artifact)
}

export function readExposurePage(
  artifact: object,
  time?: number,
  displayReference = false,
  outputFrame?: number
): string | undefined {
  if (time !== undefined) {
    if (!Number.isFinite(time) || time < 0) throw new Error('E_EXPOSURE_FRAME')
    const source = (displayReference ? overlays : templates).get(artifact)
    const marker = '/*FG_EXPOSURE_TIME*/'
    if (!source || source.split(marker).length !== 2) throw new Error('E_EXPOSURE_TEMPLATE')
    // HyperFrames 将起止秒量化到整数帧。所有 seek（包括首次 ready）都必须使用同一个精确姿态。
    if (!Number.isInteger(time) && integerResponseTracks.has(artifact))
      throw new Error('E_EXPOSURE_TEMPLATE: integer response table cannot represent the requested fractional sample')
    const response = responseSources.get(artifact)
    const responseMarker = '/*FG_EXPOSURE_RESPONSE*/'
    const markers = source.split(responseMarker).length - 1
    if (markers !== Number(response !== undefined)) throw new Error('E_EXPOSURE_TEMPLATE')
    // 首尾裁窗后，采样区间的中点未必是输出帧。以计划的绝对帧为准。
    const center = outputFrame ?? Math.round(time)
    if (!Number.isSafeInteger(center) || center < 0 || Math.abs(center - time) > 0.5)
      throw new Error('E_EXPOSURE_FRAME: sample outside output shutter')
    return source
      .replace(
        marker,
        () => 'f = ' + String(time) + '; verifyExposure = true; var exposureCenter = ' + String(center) + ';'
      )
      .replace(responseMarker, () =>
        response
          ? 'exactResponse = ' +
            JSON.stringify(sampleResponses(response.shots, response.fps, time)?.byInstance ?? {}).replace(
              /</g,
              '\\u003c'
            ) +
            ';'
          : ''
      )
  }
  const value = (artifact as Record<string, unknown>)[EXPOSURE_PAGE_PROP]
  return typeof value === 'string' ? value : undefined
}
