import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { poses, subjects } from './eye-studies.mjs'
// 使用实际 CLI 输出的两个浏览器包，页面不复制眼部几何或像素运算。
const root = process.argv[2] === 'atlas' ? 'out/cel/atlas' : 'out/cel/eyes'
const bundle = (name) =>
  readFileSync(root + '-a/browser/vendor/' + name + '.min.js', 'utf8').replaceAll('</script', '<\\/script')
const sliders = {
  yaw: ['水平转脸', -32, 32, 1],
  gaze: ['左右看', -1, 1, 0.01],
  lift: ['上下看', -1, 1, 0.01],
  pupil: ['瞳孔大小', 0.6, 1.45, 0.01]
}
const names = ['平静', '专注', '眨眼', '惊讶', '微笑', '闭眼']
const html = `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>双人脸部研究 · FrameGantry</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#101720;color:#f3f4fa;font:15px/1.6 system-ui,sans-serif}main{max-width:1540px;margin:auto;padding:2.4vw 3vw}
header,nav,footer,.pair{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}header{margin-bottom:20px}h1{font-size:22px;margin:0}small,output,pre,#state{font:13px/1.5 monospace;color:#86e1d0}small{letter-spacing:.15em}
select,button{font:inherit;padding:7px 13px;background:#1e2b3d;border:1px solid #455268;color:inherit;border-radius:5px;cursor:pointer}button:hover,button[aria-pressed=true]{background:#96ead9;color:#102e34}button:disabled{opacity:.5}
nav{justify-content:start}nav select{margin-left:auto}article,.controls{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin:20px 0 12px}figure{margin:0;min-width:0}section{display:grid;place-items:center;min-height:15vw;background:#192634}canvas{max-height:52vh;max-width:100%;width:auto;height:auto;display:block}
figcaption{margin-top:10px}figcaption button{font-size:12px;padding:3px 10px}.controls{grid-template-columns:repeat(4,1fr);gap:3vw;border-top:1px solid #364053;padding:18px 0}input{accent-color:#80e4d1}input[type=range]{width:100%;display:block;margin:10px 0}output{float:right}summary{cursor:pointer}details{margin:18px 0}pre{white-space:pre-wrap}footer{color:#a7bacf;font-size:13px}
@media(max-width:860px){nav select{margin:0}.controls{grid-template-columns:1fr 1fr}header{margin-top:10px}article{gap:8px}figcaption button{padding:3px;font-size:11px}main{padding:4vw}small{font-size:11px}button,select{font-size:14px;padding:5px 9px}}
@media(max-width:540px){article{grid-template-columns:1fr}}
</style>
<main><header><h1>FrameGantry / 双人脸部研究</h1><small>FIGURE STUDIES · 06</small></header>
<nav>${Object.keys(poses)
  .map((id, i) => '<button id="' + id + '">' + names[i] + '</button>')
  .join('')}
<select aria-label="脸型" id="profile"><option value="">角色默认</option><option value="soft">圆眼短脸</option><option value="balanced">均衡</option><option value="slender">细眼长脸</option></select>
<select aria-label="取景" id="framing"><option value="head">头部</option><option value="face">脸部近景</option><option value="eye">单眼特写</option><option value="full">原构图</option></select>
<label><input id="print" type="checkbox"> 印刷网点</label></nav>
<article>${['洛天依', '蓝发女仆'].map((label, i) => '<figure><section id="v' + i + '"></section><figcaption class="pair">' + label + '<button disabled id="save' + i + '">导出 PNG</button></figcaption></figure>').join('')}</article>
<div class="controls">${Object.entries(sliders)
  .map(
    ([key, [title, min, max, step]]) =>
      '<label>' +
      title +
      '<output id="value' +
      key +
      '"></output><input id="' +
      key +
      '" type="range" step="' +
      step +
      '" min="' +
      min +
      '" max="' +
      max +
      '"></label>'
  )
  .join('')}</div>
<footer><span id="state" role="status"></span><span>松开滑块后重新求解。原构图省略细网点。</span></footer>
<details><summary>查看当前 SDK 调用</summary><pre id="call"></pre></details></main>
<script>${bundle('authoring')}</script><script>${bundle('raster')}</script>
<script>
const authoring=__renderSdkAuthoringVendor.install(window),raster=__renderSdkRaster.api
const poses=${JSON.stringify(poses)},subjects=${JSON.stringify(subjects)},controls=Object.keys(${JSON.stringify(sliders)})
const get=id=>document.getElementById(id)
let pose,job
function meters(){
 for(const id of controls)get('value'+id).textContent=get(id).value+(id==='yaw'?'°':'')
}
function draw(){
 clearTimeout(job)
 meters()
 const framing=get('framing').value
 get('print').disabled=framing==='full'
 const look={expression:pose,print:framing!=='full'&&get('print').checked}
 if(get('profile').value)look.profile=get('profile').value
 for(const id of controls)look[id]=+get(id).value
 const state=get('state')
 state.textContent='正在绘制两名角色…'
 get('save0').disabled=get('save1').disabled=true
 get('call').textContent='authoring.solve.illustrate(el, raster, { ...character, width, height, framing: "'+framing+'", look: '+JSON.stringify(look,null,2)+' })'
 job=setTimeout(()=>{
 const start=performance.now()
 try{
 const next=Object.values(subjects).map((character,i)=>{
 const [width,height]=framing==='head'?[480,480]:framing==='face'?[560,420]:framing==='eye'?[1152,720]:i?[1568,936]:[684,964]
 const el=document.createElement('div')
 authoring.solve.illustrate(el,raster,{...character,width,height,framing,look})
 return el.firstElementChild
 })
 next.forEach((canvas,i)=>get('v'+i).replaceChildren(canvas))
 state.textContent='两张合计 '+((performance.now()-start)/1000).toFixed(2)+' 秒'
 get('save0').disabled=get('save1').disabled=false
 }catch(e){state.textContent=e.message;throw e}
 },70)
}
function apply(id){
 pose=id
 for(const k in poses)get(k).setAttribute('aria-pressed',String(k===pose))
 for(const k of controls)get(k).value=poses[id][k]??(k==='pupil'?1:0)
 draw()
}
for(const id in poses)get(id).onclick=()=>apply(id)
for(const k of controls){get(k).oninput=meters;get(k).onchange=draw}
get('framing').onchange=()=>{get('print').checked=get('framing').value==='eye';draw()}
get('profile').onchange=get('print').onchange=draw
Object.keys(subjects).forEach((id,i)=>get('save'+i).onclick=()=>{
 const link=document.createElement('a')
 link.download=id+'-'+pose+'.png'
 link.href=get('v'+i).firstChild.toDataURL()
 link.click()
})
apply('calm')
</script></html>`
mkdirSync(root, { recursive: true })
writeFileSync(root + '/lab.html', html)
