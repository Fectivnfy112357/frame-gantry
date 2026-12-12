/**
 * 候选面的 DOM 原子（D1/D2）：组件不再拿到宿主元素，也不自建画布；只能通过
 * `dom.box/text` 声明绝对定位的盒子，由宿主创建与更新。
 *
 * 页面源码压成一行注入宿主（宿主结构行数贴着 G7 的 300 行线）；组件侧只拿到
 * `set` 句柄，`el` 不出现在返回值里——这是「不许拿宿主给的原始画布自己手画」的
 * 受控入口，不是兼容层。
 */
export const DOM_ATOM_PAGE_INLINE = [
  'function __fgDomApi(root, nodes) {',
  '  function cv(t) { return "var(--" + String(t).replace(/[^A-Za-z0-9_-]/g, "-") + ")" }',
  '  function ap(h, p) {',
  '    var s = h.el.style;',
  '    var ph = typeof p.parent === "string" ? nodes[p.parent] : null;',
  '    if (ph && ph.el && h.el.parentNode !== ph.el) ph.el.appendChild(h.el);',
  '    if (p.inset) { s.left = "0"; s.top = "0"; s.width = "100%"; s.height = "100%" } else {',
  '      if (p.x !== undefined) s.left = p.x + (typeof p.x === "number" ? "px" : "");',
  '      if (p.y !== undefined) s.top = p.y + (typeof p.y === "number" ? "px" : "");',
  '      if (p.w !== undefined) s.width = p.w + (typeof p.w === "number" ? "px" : "");',
  '      if (p.h !== undefined) s.height = p.h + (typeof p.h === "number" ? "px" : "")',
  '    }',
  '    if (p.center) { s.left = "50%"; s.top = "50%"; if (p.transform === undefined) s.transform = "translate(-50%,-50%)" }',
  '    if (p.background !== undefined) s.background = p.background ? cv(p.background) : "transparent";',
  '    if (p.color !== undefined) s.color = cv(p.color);',
  '    if (p.font !== undefined) s.fontFamily = cv(p.font);',
  '    if (p.fontSize !== undefined) s.fontSize = p.fontSize + "px";',
  '    if (p.border !== undefined) s.border = String(p.borderWidth === undefined ? 1 : p.borderWidth) + "px solid " + cv(p.border);',
  '    if (p.radius !== undefined) s.borderRadius = p.radius + "px";',
  '    if (p.opacity !== undefined) s.opacity = String(p.opacity);',
  '    if (p.transform !== undefined) s.transform = p.transform;',
  '    if (p.perspective !== undefined) s.perspective = p.perspective + "px";',
  '    if (p.text !== undefined) h.el.textContent = String(p.text);',
  '    if (p.visible !== undefined) s.display = p.visible ? "" : "none";',
  '    return h',
  '  }',
  '  function mk(p) {',
  '    p = p || {};',
  '    var h = { el: document.createElement("div") };',
  '    h.el.style.position = "absolute";',
  '    if (p.id) nodes[p.id] = h;',
  '    if (!(typeof p.parent === "string" && nodes[p.parent])) root.appendChild(h.el);',
  '    ap(h, p);',
  '    return { id: p.id || null, set: function (q) { ap(h, q || {}) } }',
  '  }',
  '  return {',
  '    box: function (p) { return mk(p) },',
  '    text: function (p) { return mk(p) },',
  '    get: function (id) { var h = nodes[id]; return h ? { set: function (q) { ap(h, q || {}) } } : null }',
  '  }',
  '}'
].join(' ')
