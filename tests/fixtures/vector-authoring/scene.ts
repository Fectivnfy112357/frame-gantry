import { vectorFont } from '../fonts/vector-fonts.ts'
import brief from './brief.json' with { type: 'json' }
import { containPanel } from '../../../packages/engine/authoring/src/geometry/relative-panel.ts'
import { formBoolean } from '../../../packages/engine/authoring/src/geometry/boolean.ts'
import { readGlyphOutlines, shapeGlyphRun } from '../../../packages/engine/authoring/src/typography/glyphs.ts'
import { motionPhase } from '../../../packages/engine/det/src/retime.ts'
import { annularAtom, pathAtom, renderVectorAtoms, type Point, type Rect } from '../../../packages/engine/compiler/src/adapters/vector-atom.ts'
import { laneAtoms } from '../../../packages/engine/compiler/src/adapters/vector-lanes.ts'

type Delivery = 'initial' | 'variant'
export { brief }
export function viewport(delivery: Delivery): readonly [number, number, number] {
  const [w,h,frames] = brief[delivery]
  return [w!,h!,frames!]
}
const corners = ([x,y,w,h]: Rect): Point[] => [[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
const points = (rows: readonly number[][]): Point[] => rows.map(([x,y]) => [x!,y!])
const box = (r: Rect, fill: Parameters<typeof pathAtom>[0]['fill']) => pathAtom({contours: [corners(r)], closed: true, fill: fill!})

export function candidate(delivery: Delivery, frame: number): string {
  const [width,height,frames] = viewport(delivery)
  const [w,h] = brief.design as [number,number]
  const phase = motionPhase({frames,fps:brief.fps,holdSeconds:brief.holdSeconds},frame)
  const fit = containPanel([width,height],[w,h],0)
  const [x,y] = fit.bounds
  const outer = points(brief.path).map(([x,y])=>({x,y}))
  const inner = points(brief.hole).map(([x,y])=>({x,y}))
  const { polygons } = formBoolean({op:'subtract',a:outer,b:inner})
  const [gx,gy,gw,gh] = brief.gradient as [number,number,number,number]
  const glyph = shapeGlyphRun({font:vectorFont,text:brief.glyphText,fontSize:40,maxAdvance:40})
  const textContours = readGlyphOutlines(vectorFont,glyph,0.01).flatMap(g => g.contours.map(ring => ring.points.map(([x,y]):Point => [24+x,78+y])))
  const [wx,wy,ww,wh] = brief.water.bounds as [number,number,number,number]
  const water = laneAtoms({...brief.water,bounds:[wx,wy,ww,wh],phase,core:brief.teal,glow:brief.glow})
  const clip = brief.clip as [number,number,number,number]
  const svg = renderVectorAtoms(w,h,[
    pathAtom({contours:polygons.map(p=>p.map(({x,y}):Point=>[x,y])),closed:true,fill:brief.paper}),
    annularAtom({...brief.arc,center:brief.arc.center as [number,number],fill:brief.gold}),
    pathAtom({contours:[points(brief.line)],closed:false,stroke:{color:brief.teal,width:4,dash:[12,7],join:'round'}}),
    box([gx,gy,gw,gh],{kind:'linear',from:[gx,gy],to:[gx+gw,gy],stops:[{at:0,color:brief.blue},{at:1,color:brief.gold}]}),
    box([gx,gy,gw,gh],{kind:'radial',center:[gx+gw/2,gy+gh/2],radius:18,stops:[{at:0,color:brief.paper},{at:1,color:brief.paper,opacity:0}]}),
    pathAtom({contours:textContours,closed:true,fill:brief.paper})
  ],clip)
  const waterSvg = renderVectorAtoms(w,h,water.atoms,water.clip)
  return '<div style="position:absolute;inset:0;background:'+brief.background+'"><div style="position:absolute;left:'+x+'px;top:'+y+'px;transform-origin:0 0;transform:scale('+fit.scale+')">'+svg+'<div style="position:absolute;top:0;left:0">'+waterSvg.replaceAll('vp-clip','water-clip')+'</div></div></div>'
}

/** 历史写法参照：作者直接持有 Canvas。不是 local.7 安装链，也不被候选复用。 */
export function drawHandCanvas(canvas: HTMLCanvasElement, data: typeof brief, frame: number, frames: number): void {
  const ctx=canvas.getContext('2d')!
  ctx.resetTransform()
  const {width,height}=canvas
  ctx.fillStyle=data.background
  ctx.fillRect(0,0,width,height)
  const s=Math.min(width/320,height/180)
  ctx.translate((width-320*s)/2,(height-180*s)/2)
  ctx.scale(s,s)
  ctx.save()
  ctx.beginPath();ctx.rect(12,12,296,156);ctx.clip()
  const route=(xy: number[][],closed=false)=>{
    xy.forEach(([x,y],i)=>i?ctx.lineTo(x!,y!):ctx.moveTo(x!,y!))
    if(closed)ctx.closePath()
  }
  ctx.beginPath();route(data.path,true);route(data.hole,true);ctx.fillStyle=data.paper;ctx.fill('evenodd')
  ctx.beginPath();ctx.arc(117,45,22,0,2*Math.PI);ctx.moveTo(130,45);ctx.arc(117,45,13,0,2*Math.PI);ctx.fillStyle=data.gold;ctx.fill('evenodd')
  ctx.beginPath();route(data.line);ctx.lineWidth=4;ctx.strokeStyle=data.teal;ctx.lineJoin='round';ctx.setLineDash([12,7]);ctx.stroke();ctx.setLineDash([])
  const linear=ctx.createLinearGradient(210,20,306,20);linear.addColorStop(0,data.blue);linear.addColorStop(1,data.gold);ctx.fillStyle=linear;ctx.fillRect(210,20,96,50)
  const radial=ctx.createRadialGradient(258,45,0,258,45,18);radial.addColorStop(0,data.paper);radial.addColorStop(1,data.paper+'00');ctx.fillStyle=radial;ctx.fillRect(210,20,96,50)
  ctx.fillStyle=data.paper
  const alphabet=data.glyph.glyphs
  let origin=24
  for(const ch of data.glyphText){const g=alphabet[ch as keyof typeof alphabet];for(const [x,y] of g.cells)ctx.fillRect(origin+x!*4,78+y!*4,4,4);origin+=g.advance*4}
  ctx.restore()
  const hold=30;const phase=Math.max(0,(frame-hold)/(frames-1-hold))
  const count=8
  ctx.save();ctx.beginPath();ctx.rect(18,100,280,52);ctx.clip();ctx.lineCap='round'
  for(const [paint,width] of [[data.glow,3.9],[data.teal,1.3]] as const){
    ctx.strokeStyle=paint;ctx.lineWidth=width
    for(let row=0;row<count;row++){
      ctx.beginPath()
      for(let col=0;col<=16;col++){
        const x=18+280*col/16
        const y=100+(row+0.5)*52/count+3*Math.sin(2*Math.PI*(col/16+phase+row/count))
        if(col)ctx.lineTo(x,y);else ctx.moveTo(x,y)
      }
      ctx.stroke()
    }
  }
  ctx.restore()
}
