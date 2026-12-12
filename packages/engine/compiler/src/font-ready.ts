/**
 * 字体使用端校验（QP3-05）。
 *
 * 两件事都在**页面里、用实际渲染出的文本**做，而且都不依赖浏览器的加载状态判定：
 *  1 字形覆盖：按编译期读出的 cmap 区间逐码点判，缺字形即 `E_FONT_GLYPH_MISSING`（带 U+XXXX）；
 *  2 字宽/排版：把 hmtx 的 advance 之和换算成 CSS 像素，与 `measureText` 的实测宽度比，
 *     超差即 `E_FONT_WIDTH_MISMATCH`——回退字体的宽度与声明字体对不上，这一步会把它抓出来。
 *
 * 为什么不用 `FontFaceSet.check`：它只回答「这个字体可用」，缺字时浏览器会静默换字体，
 * 覆盖率与宽度都不会报错。为什么不用 stage 级一次检查：文本按帧变化，只查首帧等于没查。
 *
 * 边界（说清才能算证据）：advance 之和**不含** kerning/shaping 与 hinting，所以宽度判据只在
 * 「同一段文本用声明字体排」与「用回退字体排」之间做区分，不声称与浏览器逐像素一致；
 * WOFF2 的 hmtx 若被变换（`advances: null`），宽度这一项**跳过并记为缺口**，不做猜测。
 *
 * 与许可的关系：不判许可（不要求声明、授权证明或审批），只判「文件在不在、字形够不够」。
 */
export interface DeclaredFont {
  family: string
  weight?: string
  style?: string
}

export interface FontFactForPage extends DeclaredFont {
  unitsPerEm: number
  ranges: Array<[number, number]>
  advances: Record<number, number> | null
}

export const FONT_READY_INLINE = `function __fgCovers(ranges, cp) {
  var lo = 0, hi = ranges.length - 1;
  while (lo <= hi) {
    var mid = (lo + hi) >> 1, r = ranges[mid];
    if (cp < r[0]) hi = mid - 1; else if (cp > r[1]) lo = mid + 1; else return true;
  }
  return false;
}
function __fgAwaitFonts(fonts) {
  window.__renderSdk.fontFaces = [];
  for (var fi = 0; fi < fonts.length; fi++) {
    (function (f) {
      var spec = (f.style ? f.style + ' ' : '') + (f.weight ? f.weight + ' ' : '') + '16px "' + f.family + '"';
      window.__renderSdkAssetLoads.push(
        document.fonts.load(spec).then(function (faces) {
          if (!faces || faces.length === 0)
            throw new Error("E_FONT_NOT_DECLARED: no @font-face matched " + spec);
          var ok = false;
          for (var k = 0; k < faces.length; k++) {
            var face = faces[k];
            if (String(face.family).toLowerCase() !== String(f.family).toLowerCase()) continue;
            if (f.weight && String(face.weight) !== String(f.weight)) continue;
            if (f.style && String(face.style) !== String(f.style)) continue;
            ok = true;
            window.__renderSdk.fontFaces.push({ family: face.family, weight: face.weight, style: face.style, status: face.status });
          }
          if (!ok) throw new Error("E_FONT_FACE_MISMATCH: loaded faces do not match the declared family/weight/style " + spec);
        })
      )
    })(fonts[fi])
  }
}
function __fgCheckFontCoverage() {
  var cv = document.createElement('canvas').getContext('2d');
  var nodes = document.querySelectorAll('#__stage [data-instance]');
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i], text = el.textContent;
    if (!text) continue;
    if (el.__fgFontText === text) continue;
    var style = window.getComputedStyle(el);
    var fam = String(style.fontFamily || '').toLowerCase();
    for (var f = 0; f < FONTS.length; f++) {
      var fact = FONTS[f];
      if (fam.indexOf(String(fact.family).toLowerCase()) === -1) continue;
      for (var ci = 0; ci < text.length; ci++) {
        var cp = text.codePointAt(ci);
        if (cp === undefined) continue;
        if (cp > 0xffff) ci++;
        if (!__fgCovers(fact.ranges, cp))
          throw new Error("E_FONT_GLYPH_MISSING: " + fact.family + " has no glyph for U+" + cp.toString(16).toUpperCase() + " in " + JSON.stringify(text.slice(0, 24)));
      }
      if (fact.advances && fact.unitsPerEm > 0) {
        var size = parseFloat(style.fontSize) || 16;
        var units = 0;
        for (var ui = 0; ui < text.length; ui++) {
          var ucp = text.codePointAt(ui);
          if (ucp === undefined) continue;
          if (ucp > 0xffff) ui++;
          units += fact.advances[ucp] || 0;
        }
        var expected = units * size / fact.unitsPerEm;
        cv.font = (fact.style ? fact.style + ' ' : '') + (fact.weight ? fact.weight + ' ' : '') + size + 'px "' + fact.family + '"';
        var measured = cv.measureText(text).width;
        var tol = Math.max(1, expected * 0.02);
        if (Math.abs(measured - expected) > tol)
          throw new Error("E_FONT_WIDTH_MISMATCH: " + fact.family + " measured " + measured.toFixed(2) + "px but hmtx says " + expected.toFixed(2) + "px for " + JSON.stringify(text.slice(0, 24)));
      }
      el.__fgFontText = text;
    }
  }
}`.replace(/\n\s*/g, ' ')
