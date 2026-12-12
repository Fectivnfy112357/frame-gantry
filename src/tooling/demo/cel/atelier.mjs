import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { studies, people } from './studies.mjs'
const bundle = (file) =>
  readFileSync('out/cel/field-cross/browser/vendor/' + file + '.min.js', 'utf8').replaceAll('</script', '<\\/script')
const fields = {
  person: ['角色', { amber: '琥珀', jade: '青禾', dusk: '暮川' }],
  pose: ['姿态', { dash: '奔跑', balance: '单足舞姿', stroll: '持伞行走' }],
  clothes: ['服装', { track: '运动装', silk: '舞裙', coat: '风衣' }],
  setting: ['环境', { garden: '花园', sunset: '晚霞', rain: '雨夜', paper: '素纸' }],
  finish: ['笔触', { print: '排线与纸纹', flat: '干净色块' }],
  hair: ['发型与面饰', { tail: '高马尾', knot: '发髻', crop: '短发与眼镜' }],
  palette: ['衣料配色', { lagoon: '湖绿', saffron: '琥珀橙', plum: '梅红' }],
  tone: ['肤色', { honey: '暖蜜', umber: '赭棕', peach: '柔桃' }]
}
const ranges = {
  energy: ['动作幅度', 0, 1],
  wind: ['风势', -1, 1],
  build: ['体宽', 0.75, 1.4],
  stature: ['身高', 0.84, 1.14]
}
const presets = { 日落疾行: 'amber-dash', 花间独舞: 'jade-balance', 夜雨归途: 'dusk-stroll' }
const selects = Object.entries(fields)
  .map(
    ([k, [name, options]]) =>
      '<label>' +
      name +
      '<select id="' +
      k +
      '">' +
      Object.entries(options)
        .map(([key, v]) => '<option value="' + key + '">' + v + '</option>')
        .join('') +
      '</select></label>'
  )
  .join('')
const sliders = Object.entries(ranges)
  .map(
    ([k, [name, min, max]]) =>
      '<label>' +
      name +
      '<output id="' +
      k +
      'Value"></output><input type="range" min="' +
      min +
      '" max="' +
      max +
      '" step=".01" id="' +
      k +
      '"></label>'
  )
  .join('')
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>FrameGantry · 人物习作</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f3eb;color:#202e30;font:15px/1.5 system-ui,sans-serif}main{width:min(1120px,94%);margin:auto;padding:24px 0}
header,.foot,nav{display:flex;align-items:center;justify-content:space-between;gap:8px}header{border-bottom:1px solid #b8b7a7;padding-bottom:14px}h1{font:italic 28px Georgia,serif;margin:0}small{font:12px monospace;letter-spacing:.12em}
article{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(320px,1fr);gap:5%;margin:24px 0}
section{max-width:660px}#art{aspect-ratio:154/155;display:grid;place-items:center;background:#ede7d9;position:relative}
canvas{display:block;width:100%}h2{font-size:22px;margin:0 0 15px}button,select{font:inherit;color:inherit;cursor:pointer;border:1px solid #959889;border-radius:4px;background:transparent;padding:8px 10px}
nav button{flex:1;font-size:14px;padding:10px 0}button:hover,button[aria-pressed=true],#save{background:#1e4846;color:#fff;border-color:#1e4846}
#choices,#sliders{display:grid;grid-template-columns:1fr 1fr;gap:12px 16px;margin-top:20px}
label{font-size:13px;color:#4a5751}select,input{width:100%;font-size:15px;display:block;margin:4px 0 0;color:#202e30;accent-color:#a44729}output{float:right;font:13px monospace;color:#a44729}
.foot{margin-top:14px}#status{font-size:13px}details{border-top:1px solid #c6c2af;padding-top:14px;margin-top:22px}summary{cursor:pointer}pre{font:13px/1.5 monospace;white-space:pre-wrap;background:#eee9df;padding:12px}#art[aria-busy=true]{opacity:.6}
@media(max-width:760px){article{display:block}aside{margin-top:24px}header small{font-size:10px}h1{font-size:21px}main{width:92%}}
</style>
<main><header><h1>FrameGantry</h1><small>FIGURE STUDIES · 02</small></header>
<article><section><div id="art"></div><div class="foot"><span id="status" role="status"></span><button id="save">保存 PNG</button></div></section>
<aside><h2>人物习作</h2><nav>${Object.entries(presets)
  .map(([n, v]) => '<button data-preset="' + v + '">' + n + '</button>')
  .join('')}</nav>
<div id="choices">${selects}</div><div id="sliders">${sliders}</div>
<details><summary>查看当前 SDK 调用</summary><pre id="code"></pre></details></aside></article></main>
<script>${bundle('authoring')}</script><script>${bundle('raster')}</script>
<script>
const people=${JSON.stringify(people)},studies=${JSON.stringify(studies)}
const authoring=__renderSdkAuthoringVendor.install(window), raster=__renderSdkRaster.api
const get=id=>document.getElementById(id),art=get('art'),presets=document.querySelectorAll('[data-preset]')
const spec={width:616,height:620}
function loadDesign(d){
 Object.assign(spec,d)
 for(const k in d)if(get(k)){
 get(k).value=d[k]
 if(get(k+'Value'))get(k+'Value').value=d[k].toFixed(2)
 }
}
let timer
function draw(){
 clearTimeout(timer)
 art.setAttribute('aria-busy','true')
 get('status').textContent='正在计算轮廓和材质…'
 get('save').disabled=true
 timer=setTimeout(()=>{
 try{
 const start=performance.now()
 const holder=document.createElement('div')
 authoring.solve.illustrate(holder,raster,spec)
 art.replaceChildren(holder.firstChild)
 get('status').textContent='616 × 620  /  '+Math.round(performance.now()-start)+' ms'
 get('code').textContent='authoring.solve.illustrate(el, raster, '+JSON.stringify(spec,null,2)+')'
 get('save').disabled=false
 }catch(e){get('status').textContent=e.message}
 art.setAttribute('aria-busy','false')
 },35)
}
function preset(key){
 loadDesign(studies[key])
 get('person').value=key.split('-')[0]
 presets.forEach(btn=>btn.setAttribute('aria-pressed',btn.dataset.preset===key))
 draw()
}
presets.forEach(btn=>btn.onclick=()=>preset(btn.dataset.preset))
for(const field of document.querySelectorAll('select,input')){
 field.oninput=()=>{
 if(field.type==='range')get(field.id+'Value').value=Number(field.value).toFixed(2)
 }
 field.onchange=()=>{
 if(field.id==='person')loadDesign(people[field.value])
 else spec[field.id]=field.type==='range'?Number(field.value):field.value
 presets.forEach(btn=>btn.setAttribute('aria-pressed','false'))
 draw()
 }
}
get('save').onclick=()=>{
 const a=document.createElement('a')
 a.href=art.firstChild.toDataURL()
 a.download=spec.pose+'-'+spec.clothes+'.png'
 a.click()
}
preset('amber-dash')
</script></html>`
mkdirSync('out/cel/field', { recursive: true })
writeFileSync('out/cel/field/atelier.html', html)
