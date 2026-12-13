/** 浏览器负责双向排版、连字与断行。读取实际文本节点的行框，独立检查已加载字面与 cmap。 */
export interface DeclaredFont {
  family: string
  weight?: string
  style?: string
}

export interface FontFactForPage extends DeclaredFont {
  unitsPerEm: number
  ranges: Array<[number, number]>
  advances?: Record<number, number> | null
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
  var runs=[];
  var walker=document.createTreeWalker(document.getElementById('__stage'),NodeFilter.SHOW_TEXT);
  var node;
  while((node=walker.nextNode())){
    var el=node.parentElement;
    if(!el || !el.closest('[data-instance]'))continue;
    var style=getComputedStyle(el);
    if(style.visibility==='hidden'||style.display==='none')continue;
    var family=style.fontFamily.split(',')[0].trim().replace(/["']/g,'').toLowerCase();
    var choices=FONTS.filter(function(f){return f.family.toLowerCase()===family});
    if(!choices.length)continue;
    var fact=choices.find(function(f){
      var weight=f.weight==='bold'?'700':(!f.weight||f.weight==='normal'?'400':String(f.weight));
      return weight===style.fontWeight&&(f.style||'normal')===style.fontStyle
    });
    if(!fact&&choices.length===1)fact=choices[0];
    if(!fact)throw new Error('E_FONT_FACE_MISMATCH: '+family);
    var text=node.data;
    for(var ch of text){
      var cp=ch.codePointAt(0);
      if(cp===9||cp===10||cp===13||cp===8204||cp===8205)continue;
      if(!__fgCovers(fact.ranges,cp))
        throw new Error('E_FONT_GLYPH_MISSING: '+family+' U+'+cp.toString(16).toUpperCase());
    }
    var range=document.createRange();
    range.selectNodeContents(node);
    var boxes=Array.from(range.getClientRects(),function(r){return [r.x,r.y,r.width,r.height]});
    runs.push({family:family,direction:style.direction,boxes:boxes});
  }
  window.__renderSdk.fontRuns=runs;
}
function __fgWatchFonts(){
  __fgCheckFontCoverage();
  var observer=new MutationObserver(function(){
    try{__fgCheckFontCoverage()}catch(error){
      observer.disconnect();
      FATAL=error;
      console.error("__renderSdk:font-error "+String(error.message));
      throw error;
    }
  });
  observer.observe(document.getElementById('__stage'),{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['style','class','hidden','dir']});
}`.replace(/\n\s*/g, ' ')
