import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { portraits } from './drift.mjs'
const bundle = (name) =>
  readFileSync('out/cel/tide-folded/browser/vendor/' + name + '.min.js', 'utf8').replaceAll('</script', '<\\/script')
const controls = {
  roll: ['身体倾角', -35, 42, 1],
  tilt: ['歪头角度', -28, 28, 1],
  reach: ['双臂展开', 0, 1, 0.01],
  current: ['水流方向', -1, 1, 0.01],
  flare: ['裙摆宽度', 0.8, 1.2, 0.01],
  immersion: ['浸水程度', 0, 1, 0.01],
  detail: ['细节密度', 0.25, 3, 0.05]
}
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>浮光 · FrameGantry</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#eef4f6;color:#152d49;font:15px/1.6 system-ui,sans-serif}main{max-width:1380px;margin:0 auto;padding:3vw}header,.row{display:flex;gap:12px;align-items:center;justify-content:space-between}
header{border-bottom:1px solid #b6c9d4;margin-bottom:22px;padding-bottom:12px}small{font:12px monospace;letter-spacing:.13em}h1{font:italic 30px Georgia,serif;margin:0}article{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:3vw}
canvas{width:100%;display:block}#view{background:#d4e7ef;aspect-ratio:392/234}label{display:block;font-size:14px;margin-bottom:10px}input{display:block;width:100%;accent-color:#245889}output{float:right;font:14px/1.6 monospace;color:#35659f}
button,select{font:inherit;border:1px solid #8da7bd;padding:6px 12px;border-radius:4px;color:inherit;background:transparent;cursor:pointer}button:hover,#save{background:#183f65;color:white}button:disabled{opacity:.5;cursor:wait}
p{font-size:13px;color:#435d76}h2{font-size:18px;margin:0 0 14px}summary{cursor:pointer;margin-top:16px}pre{font:13px/1.5 monospace;background:#e2ebf0;padding:14px;white-space:pre-wrap}
@media(max-width:850px){article{display:block}aside{margin:18px 0}header{flex-wrap:wrap}h1{font-size:23px}.row{flex-wrap:wrap}}
</style>
<main><header><h1>FrameGantry · 浮光</h1><small>FIGURE STUDIES / 03</small></header>
<article><section><div id="view"></div><div class="row"><p id="state" role="status"></p><button id="save">保存 PNG</button></div>
<div class="row"><button id="reset">原构图</button><button id="quiet">收臂转身</button><button id="dry">关闭水效</button><button id="limit">高密度</button></div>
<details><summary>查看 SDK 调用</summary><pre id="call"></pre></details></section>
<aside><h2>造型与水面</h2>${Object.entries(controls)
  .map(
    ([k, [label, min, max, step]]) =>
      '<label>' +
      label +
      '<output id="' +
      k +
      'Value"></output><input type="range" id="' +
      k +
      '" min="' +
      min +
      '" max="' +
      max +
      '" step="' +
      step +
      '"></label>'
  )
  .join('')}
<div class="row">输出尺寸<select id="size"><option value="1">392 × 234</option><option selected value="2">784 × 468</option><option value="4">1568 × 936</option></select></div>
<p>松开滑块后重新计算。高密度大图可能需要十余秒。姿态超出画框会被裁切。</p></aside></article></main>
<script>${bundle('authoring')}</script><script>${bundle('raster')}</script>
<script>
const authoring=__renderSdkAuthoringVendor.install(window),raster=__renderSdkRaster.api, presets=${JSON.stringify(portraits)}
const get=k=>document.getElementById(k),state=get('state'),save=get('save'),view=get('view')
let spec={},job
function render(){
 clearTimeout(job)
 const factor=Number(get('size').value)
 spec.width=392*factor
 spec.height=234*factor
 save.disabled=true
 state.textContent='正在求解并合成…'
 job=setTimeout(()=>{
 try{
 const start=performance.now()
 const el=document.createElement('div')
 authoring.solve.illustrate(el,raster,spec)
 view.replaceChildren(el.firstChild)
 state.textContent=spec.width+' × '+spec.height+' · '+Math.round(performance.now()-start)+' ms'
 get('call').textContent='authoring.solve.illustrate(el, raster, '+JSON.stringify(spec,null,2)+')'
 save.disabled=false
 }catch(e){state.textContent=e.message}
 },50)
}
const inputs=[...document.querySelectorAll('input')]
function load(key){
 spec={...presets[key]}
 inputs.forEach(i=>{i.value=spec[i.id];get(i.id+'Value').value=i.value})
 render()
}
inputs.forEach(i=>{
 i.oninput=()=>{get(i.id+'Value').value=i.value}
 i.onchange=()=>{spec[i.id]=Number(i.value);render()}
})
get('size').onchange=render
for(const [k,v] of Object.entries({reset:'drift',quiet:'quiet',dry:'surface',limit:'limit'}))get(k).onclick=()=>load(v)
save.onclick=()=>{const a=document.createElement('a');a.href=view.firstChild.toDataURL();a.download='drift-'+spec.width+'.png';a.click()}
load('drift')
</script></html>`
mkdirSync('out/cel/tide', { recursive: true })
writeFileSync('out/cel/tide/lab.html', html)
