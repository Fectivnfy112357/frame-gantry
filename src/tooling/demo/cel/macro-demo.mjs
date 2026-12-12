import { mkdirSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'
import { PNG } from 'pngjs'
import { macro } from './macro.mjs'

const out = 'out/cel/macro/'
mkdirSync(out, { recursive: true })
const bundle = async (options) =>
  (await build({ bundle: true, write: false, platform: 'browser', format: 'iife', minify: true, ...options }))
    .outputFiles[0].text
const worker = await bundle({
  stdin: {
    resolveDir: import.meta.dirname,
    contents: `import {macro} from './macro.mjs'
 self.onmessage=({data:design})=>{
 const {width,height,data,layers,center}=macro(design)
 const canvas=new OffscreenCanvas(width,height)
 canvas.getContext('2d').putImageData(new ImageData(data,width,height),0,0)
 const image=canvas.transferToImageBitmap()
 self.postMessage({image,layers,center},[image])
 }`
  }
})
const sdk = await bundle({
  entryPoints: ['src/tooling/demo/cel/macro-view.mjs'],
  globalName: 'macroSDK',
  define: { __MACRO_WORKER__: JSON.stringify(worker) }
})
writeFileSync(
  out + 'lab.html',
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>瞳孔 · FrameGantry</title>
<style>
*{box-sizing:border-box}body{background:#111115;color:#eeeae4;margin:0;font:15px/1.6 system-ui,sans-serif}main{max-width:1510px;margin:auto;padding:2vw 3vw}header,.row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1{font:600 22px system-ui;margin:0}small,output,pre,#state{font:13px/1.6 monospace}small{letter-spacing:.16em;color:#ff65bc}header{margin-bottom:1.5vw}
article{display:grid;grid-template-columns:minmax(0,1fr) 245px;gap:2.5vw}#view{background:#201c24;aspect-ratio:2;display:grid;place-items:center;color:#aba3ae}canvas{display:block;width:100%}section .row{margin:16px 0}#state{color:#a1dadf}
label{display:block;margin-bottom:18px}input{accent-color:#fa61b5;cursor:pointer}input[type=range]{display:block;width:100%;margin:10px 0}input[type=checkbox]{margin:0 8px 0 0}output{float:right;color:#ff91cd}
button{background:transparent;color:inherit;border:1px solid #615761;border-radius:4px;font:inherit;cursor:pointer;padding:6px 14px}button:hover{border-color:#ff70bc}#save{background:#ff76c4;color:#141019;border:none;font-weight:600}button:disabled{opacity:.45;cursor:wait}pre{white-space:pre-wrap;color:#a1dadf}details{border-top:1px solid #403942;padding-top:12px;margin-top:18px}summary{cursor:pointer}p{color:#a7a3ae;font-size:13px}
@media(max-width:850px){article{display:block}main{padding:4vw}header{margin-bottom:20px}h1{font-size:19px}small{font-size:11px}}
</style>
<main><header><h1>FrameGantry / 瞳孔</h1><small>EYE STUDY 04</small></header>
<article><section><div id="view">正在生成首张画稿…</div>
<div class="row"><span id="state" role="status"></span><button id="save" disabled>保存 PNG</button></div></section>
<aside><label>视线<output id="g"></output><input id="gaze" type="range" min="-0.5" max="0.5" value="0" step="0.01"></label>
<label>瞳孔大小<output id="p"></output><input id="pupil" type="range" min="0.6" max="1.35" value="1" step="0.01"></label>
<label><input type="checkbox" id="screen" checked>印刷网点</label><label><input type="checkbox" id="overlay" checked>取景标记</label>
<div class="row"><button id="reset">原构图</button><button id="look">向左看</button></div>
<p>松开滑块后按原尺寸重新绘制，约需几秒。合成期间可继续调整。</p>
<details><summary>实验 SDK 调用</summary><pre id="call"></pre></details></aside></article></main>
<script>${sdk.replaceAll('</script', '<\\/script')}</script>
<script>
const get=k=>document.getElementById(k),view=get('view'),save=get('save'),state=get('state')
const meters=()=>{
 get('g').textContent=Number(get('gaze').value).toFixed(2)
 get('p').textContent=Math.round(get('pupil').value*100)+'%'
}
async function draw(){
 meters()
 const design={gaze:+get('gaze').value,pupil:+get('pupil').value,screen:get('screen').checked,overlay:get('overlay').checked}
 get('call').textContent='await macroSDK.mount(view, '+JSON.stringify(design,null,2)+')'
 save.disabled=true
 state.textContent='正在合成…'
 const start=performance.now()
 try{
 const {layers}=await macroSDK.mount(view,design)
 state.textContent='1642 × 821 / '+layers+' 层 / '+((performance.now()-start)/1000).toFixed(2)+' 秒'
 save.disabled=false
 }catch(e){if(e.name!=='AbortError')state.textContent=e.message}
}
for(const el of document.querySelectorAll('input')){el.oninput=meters;el.onchange=draw}
function preset(gaze,pupil){
 get('gaze').value=gaze
 get('pupil').value=pupil
 get('screen').checked=get('overlay').checked=true
 draw()
}
get('reset').onclick=()=>preset(0,1)
get('look').onclick=()=>preset(-.38,.86)
save.onclick=()=>{
 const link=document.createElement('a')
 link.download='eye.png'
 link.href=view.firstChild.toDataURL()
 link.click()
}
draw()
</script></html>`
)
for (const [name, design] of Object.entries({
  eye: {},
  ink: { screen: false, overlay: false },
  look: { gaze: -0.38, pupil: 0.86 }
})) {
  const start = performance.now()
  const { width, height, data, layers, center } = macro(design)
  console.log({ name, center, layers, ms: Math.round(performance.now() - start) })
  writeFileSync(out + name + '.png', PNG.sync.write({ width, height, data: Buffer.from(data) }))
}
