import { checkDocResult } from '@framegantry/schema'
import type { DocCheckResult } from '@framegantry/schema'

/**
 * checkDoc：编译前闭包预检（§4.3 C6）。
 *
 * 与 define*Doc 的分工：
 *  - define*Doc 只问「字段写对了吗」（结构）；
 *  - checkDoc 还要问「文档内部自洽吗」（闭合、色阶、弧长、层序、悬空部件、往返）。
 *
 * 返回全部具名错误（不只第一条），每条都带 JSON 指针。不抛异常：调用方自己决定
 * 「预检失败」是拒绝渲染、还是只记一条 needs-evidence。
 */
export function checkDoc(input: unknown): DocCheckResult {
  return checkDocResult(input)
}

/** 需要「失败即中断」的调用方用这个：抛首个错误，消息形态与 define*Doc 一致。 */
export function assertDoc(input: unknown): void {
  const r = checkDocResult(input)
  if (r.ok) return
  const first = r.errors[0]
  throw new Error((first?.code ?? 'E_DOC_CHECK') + ': ' + (first?.path ?? '/') + ': ' + (first?.message ?? 'invalid'))
}
