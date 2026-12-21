/**
 * authoring 的双通道注入：`opts.authoring`（mount 期，L0/L2）与 `ctx.authoring`（drawAt 期，L1）。
 *
 * 为什么是「一行源码」而不是宿主里的一段：
 *  - 宿主 HTML 的**结构行数**受 宿主静态检查 的 `MAX_COMPOSITION_LINES`（300）约束，
 *    bootstrap 已占掉近 300 行。多行贴进去会把既有工程推过线，等于用「让门禁报警」换可读性。
 *    这与 D8 的超采样段同一条口径（见 supersample.ts）。
 *  - 可读版本留在本文件的字符串里，单测会把它求值后与宿主逐字比对，防止两边漂移。
 *
 * 三条硬规则在这里落成代码：
 *  1 L0/L2 只在 mount 期：`solve` 只进 extras，不进 ctx；
 *  2 L1 只给纯查询：ctx.authoring 只有 `query`（无表、无写）；
 *  3 降级必须可见：`note()` 把记录推进入 `window.__renderSdk.authoringDegraded` 并打一行日志，
 *    运行期解析后进 fingerprint（`authoringDegraded`）与报告——不许只在控制台里。
 */
export const AUTHORING_VENDOR_FILE = 'vendor/authoring.min.js'
export const AUTHORING_VENDOR_ENTRY = 'packages/engine/authoring/src/vendor-entry.ts'

/** 页面侧源码（可读版；单测直接求值它）。 */
export const AUTHORING_PAGE_SOURCE = `function __fgAuthoringMount(api, note, rasterScope, fps) {
  if (!api) return null;
  function clock(q) { return fps === undefined ? q : Object.assign({}, q, {fps:fps}); }
  return {
    version: api.version,
    levels: api.levels,
    solve: Object.freeze(Object.assign({}, api.solve, {
      camera: function(doc,q) { return api.solve.camera(doc, clock(q)); },
      cameraTrack: function(doc,q) { return api.solve.cameraTrack(doc, clock(q)); },
      sourceTime: function(q) { return api.solve.sourceTime(clock(q)); },
      illustrate: function(pixi, design, position) {
      return api.solve.illustrate(pixi, design, position, rasterScope && rasterScope.renderIllustration);
    } })),
    note: function (rec) { note(rec) }
  };
}
function __fgAuthoringQuery(api) {
  if (!api) return null;
  return { version: api.version, query: api.query };
}`

/**
 * 注入用的单行版本：与 D8 的超采样段同一条口径（多行会把既有工程推过 宿主静态检查 的 300 行线）。
 * 前置条件：源码里不得出现 `//` 行注释（折叠成单行会把后面整段注释掉）。这条由单测守。
 */
export const AUTHORING_PAGE_INLINE = AUTHORING_PAGE_SOURCE.replace(/\s*\n\s*/g, ' ')
