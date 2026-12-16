/** 仅识别宿主协议。黑帧、组件普通日志和捕获进程退出码都不能证明挂载失败。 */
export function assertPageReady(log: string, logPath: string) {
  for (const line of log.split('\n')) {
    const match = /^\[Browser:ERROR\] __renderSdk:(mount|ready|draw)-failed (.*)/.exec(line)
    if (!match) continue
    const payload = match[2]!
    let cause
    try {
      cause = JSON.parse(payload)
    } catch {
      // 长消息可能被宿主截断，保留原文，不能将失败解释成已就绪。
      cause = payload
    }
    const code =
      match[1] === 'draw' &&
      (cause?.code === 'E_EXPOSURE_LINEAR_COMPOSITION' || cause?.code === 'E_EXPOSURE_DISPLAY_REFERENCE')
        ? cause.code
        : match[1] === 'mount'
          ? 'E_COMPONENT_MOUNT'
          : match[1] === 'draw'
            ? 'E_COMPONENT_DRAW'
            : 'E_PAGE_READY'
    throw Object.assign(new Error(code + ': ' + payload + ' (' + logPath + ')', { cause }), { code, logPath })
  }
}
