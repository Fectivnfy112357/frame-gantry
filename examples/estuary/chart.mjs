import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
const root = resolve(process.argv[2]),
  out = join(root, 'release')
const read = (name) => JSON.parse(readFileSync(join(root, name), 'utf8'))
const { path, doc } = read('flight.json')
const { sites, width, length } = read('districts.json')
const ordinary = sites.filter((s) => s.kind === 'block').length
const large = sites.filter((s) => s.kind === 'beacon').length
const specialty = sites.length - ordinary
const point = ({ x, z }) => [+(x + width / 2).toFixed(1), +(z + length / 2).toFixed(1)]
const area = (width * length) / 1e6
const layer = (filter) =>
  sites
    .filter(filter)
    .map((p) => {
      const [x, y] = point(p)
      return 'M' + (x - 45) + ' ' + (y - 45) + 'h90v90h-90z'
    })
    .join('')
const data = path.map((p, i) => {
  const next = path[Math.min(path.length - 1, i + 1)]
  const prev = path[Math.max(i - 1, 0)]
  const delta = i === 0 || i === path.length - 1 ? 1 : 2
  return [
    ...point(p),
    p.y.toFixed(1),
    Math.round((doc.composition.fps * Math.hypot(next.x - prev.x, next.y - prev.y, next.z - prev.z)) / delta),
    p.yaw.toFixed(2)
  ]
})
const route = path.map((p) => point(p).join(',')).join(' ')
const height = path
  .map(({ y }, i) => ((i * 1000) / (path.length - 1)).toFixed(2) + ',' + (107 - y / 4).toFixed(2))
  .join(' ')
const html = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>霓虹港 · 飞行图</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#e9f2f4;background:#091015;font:15px/1.55 system-ui,sans-serif}main{width:min(94%,1500px);margin:auto;padding:3vh 0}header,.row{display:flex;align-items:center;justify-content:space-between;gap:12px}header{border-bottom:1px solid #233640;margin-bottom:22px;padding:0 0 14px}h1{font-size:25px;letter-spacing:.12em;margin:0}small{color:#86b6bd;font:13px monospace;letter-spacing:.08em}.grid{display:grid;grid-template-columns:minmax(0,3.5fr) minmax(260px,1fr);gap:28px}video{width:100%;display:block;aspect-ratio:16/9;background:black}aside{border-left:1px solid #233640;padding-left:23px}aside svg{width:100%;max-height:51vh;margin:14px auto;display:block}b{color:#fff;font-weight:600}.key{color:#abbfc8;font-size:14px;margin:6px 0}.key i{display:inline-block;width:10px;height:10px;background:var(--color);margin-right:9px}.row span{font-variant-numeric:tabular-nums}.metrics{margin:15px 0;color:#81ded8;font-family:monospace}.metrics b{font-size:17px}#alt{width:100%;cursor:crosshair;display:block;background:#0c191f}button{cursor:pointer;background:none;border:1px solid #2e4855;color:#c8dce2;padding:8px 15px;font:inherit;border-radius:4px}button:hover,button:focus-visible{border-color:#ffb078;color:#ffc194}nav{display:flex;gap:8px;margin:14px 0;flex-wrap:wrap}footer{font-size:12px;color:#85a4b1;border-top:1px solid #233640;padding-top:12px;margin-top:17px}
@media(max-width:900px){.grid{display:block}aside{margin-top:24px;border:0;padding:0}aside svg{max-height:460px}.metrics{font-size:12px}.metrics b{font-size:14px}button{padding:6px 9px}small{font-size:10px}}
</style>
<main><header><h1>霓虹港</h1><small>NEON ESTUARY&emsp; /&emsp; FRAMEGANTRY</small></header>
<div class="grid"><section>
<video id="player" src="Neon-Estuary.mp4" controls playsinline preload="metadata" poster="skyline.png"></video>
<div class="row metrics"><span>时间 <b id="stamp">0</b> s</span><span>高度 <b id="high">0</b> m</span><span>速度 <b id="speed">0</b> m/s</span></div>
<svg id="alt" viewBox="0 0 1000 115" role="img" aria-label="飞行高度曲线，点击任意位置跳转">
<polygon points="0,115 ${height} 1000,115" fill="#12323a"/>
<polyline points="${height}" stroke="#56e6da" stroke-width="2" fill="none"/>
<path id="time" d="M0 0V115" stroke="#ff9a54" stroke-width="4"/></svg>
<nav><button data-t="0">天际线</button><button data-t="3.2">双塔俯冲</button><button data-t="8.7">湿街</button><button data-t="10.6">高架车站</button><button data-t="17.8">环形船坞</button><button data-t="20">港池</button></nav>
</section><aside>
<div class="row"><b>城区分布</b><small>${area} km²</small></div>
<svg viewBox="0 0 ${width} ${length}" role="img" aria-label="主建筑地块与飞行路线">
<rect width="100%" height="100%" fill="#112027"/>
<path d="${layer((p) => p.kind === 'block')}" fill="#52616b"/>
<path d="${layer((p) => p.kind !== 'block' && p.kind !== 'beacon')}" fill="#329995"/>
<path d="${layer((p) => p.kind === 'beacon')}" fill="#fff2ce" stroke="#fff2ce" stroke-width="25"/>
<polyline stroke="#041117" stroke-width="118" fill="none" points="${route}"/>
<polyline stroke="#ff9751" stroke-width="52" fill="none" points="${route}"/>
<g id="cursor"><circle r="242" fill="#08171d" stroke="#ff9751" stroke-width="38"/><path d="M0 -187L122 125L0 76L-122 125Z" fill="#ffe6cd"/></g>
</svg>
<div class="row key"><span><i style="--color:#329995"></i>地标建筑</span><b>${specialty}&emsp;75%</b></div>
<div class="row key"><span><i style="--color:#52616b"></i>普通楼群</span><b>${ordinary}&emsp;25%</b></div>
<div class="row key"><span><i style="--color:#fff2ce"></i>其中的导航塔</span><b>${large}</b></div>
<div class="row key"><span><i style="--color:#ff9751"></i>摄影机航线</span><b>6.25 × 8 km 城区</b></div>
</aside></div>
<footer>方格代表 125 米见方的主建筑地块。港池、附属裙楼和交通设施不计入建筑比例。点击高度曲线或场景名可跳转到对应画面。</footer></main>
<script>
const route=${JSON.stringify(data)},player=document.querySelector('video')
const el=id=>document.getElementById(id)
function sync(){
 const t=player.currentTime
 const [x,y,h,v,yaw]=route[Math.min(route.length-1,Math.floor(t*${doc.composition.fps}))]
 el('stamp').textContent=t.toFixed(2)
 el('high').textContent=h
 el('speed').textContent=v
 el('time').setAttribute('transform','translate('+t*1000/${data.length / doc.composition.fps}+' 0)')
 el('cursor').setAttribute('transform','translate('+x+' '+y+') rotate('+(-yaw)+')')
}
function tick(){sync();if(!player.paused&&!player.ended)requestAnimationFrame(tick)}
player.addEventListener('play',tick)
player.addEventListener('seeked',sync)
document.querySelectorAll('button').forEach(b=>b.onclick=()=>{player.currentTime=Number(b.dataset.t);sync()})
el('alt').onclick=e=>{const rect=el('alt').getBoundingClientRect();player.currentTime=${data.length / doc.composition.fps}*(e.clientX-rect.left)/rect.width;sync()}
sync()
</script></html>`
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'flight.html'), html)
