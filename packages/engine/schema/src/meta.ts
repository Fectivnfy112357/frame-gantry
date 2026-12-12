/** 宿主结构化 render 元数据（--debug 下的 [INFO] [Render:trace] 行）。
 *  〔实测 2026-12-08〕默认参数与 --json（非 batch）下这些字段一个都不出现，故 --debug 是 REQUIRED_FLAGS 成员。
 *  〔实测〕heartbeatIndex 在 0.10.17 未发出，不得作为判据（用 framesCompleted）。
 *  〔实测〕forceScreenshot 在承诺参数下恒为 true，只记录、不作判据。 */
export interface RenderMetaEvent {
  status: 'start' | 'end' | 'checkpoint' | 'error'
  phase?: string
  captureMode?: string
  captureOperation?: string
  forceScreenshot?: boolean
  framesCompleted?: number
  totalFrames?: number
  heartbeatIndex?: number
  workerCount?: number
  /** 宿主自报的 GPU 模式：software | auto | hardware（实测 trace 里有 browserGpuMode） */
  browserGpuMode?: string
  renderJobId?: string
  compositionHash?: string
  elapsedMs?: number
  message?: string
}
