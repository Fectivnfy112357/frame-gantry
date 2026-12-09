/** §3.4 G6-c：window.__timelines 必须是按 id 键控的对象（数组形式被 G6 明拒）。 */
export function emitTimelineRegistry(compositionId: string, variable = 'tl'): string {
  return 'window.__timelines = { ' + JSON.stringify(compositionId) + ': ' + variable + ' };'
}

export function emitNoTimelineFlag(): string {
  return 'document.currentScript && document.currentScript.parentElement && document.currentScript.parentElement.setAttribute("data-no-timeline", "");'
}
