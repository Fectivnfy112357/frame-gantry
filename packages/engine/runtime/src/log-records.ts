/** 畸形记录不遮蔽有效实例。每个解析通道只报告首个坏行和总数，避免重复打出用户日志。 */
export function logRecords(
  text: string,
  prefix: string | RegExp,
  path: string,
  consume: (row: Record<string, unknown>) => boolean
) {
  let first = 0,
    bad = 0
  const lines = text.split('\n')
  for (const [index, line] of lines.entries()) {
    const at = typeof prefix === 'string' ? line.indexOf(prefix) : line.search(prefix)
    if (at < 0) continue
    const offset = at + (typeof prefix === 'string' ? prefix.length : line.match(prefix)![0].length)
    let value: unknown
    try {
      value = JSON.parse(line.slice(offset))
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err
    }
    if (value && typeof value === 'object' && !Array.isArray(value) && consume(value as Record<string, unknown>))
      continue
    if (!bad++) first = index + 1
  }
  if (bad && path)
    process.emitWarning(path + ':' + first + ' ' + String(prefix) + ' invalid records=' + bad, {
      code: 'FG_LOG_DAMAGED'
    })
  return bad
}
