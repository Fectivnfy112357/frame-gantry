/** 两个图形使用互斥的出场窗。初始位置完全相同，只有读取两个有效时刻能得到正确配准。 */
export function cutFixture(width,height,count,cutFrame){
 const step=12*Math.tan(21*Math.PI/180)/height
 const source=`export default {
   mount(el,{scene,scene3d,three:T}){
     const step=${step}
     const b=scene3d.bindings
     function shape(n,start,end,x0,x1){
       const group=new T.Group()
       scene.add(group)
       const track=(a,z=a)=>[{frame:start,value:a,ease:'linear'},{frame:end-1,value:z,ease:'linear'}]
       b.pose('motion'+n,group,{span:[start,end],position:[track(x0*step,x1*step),track(0),track(0)]})
       function bar(x,y,w,h){
         const plate=new T.Mesh(new T.PlaneGeometry(w*step,h*step),new T.MeshBasicMaterial({color:0xff5a24}))
         group.add(plate)
         plate.position.set(x*step,y*step,0)
       }
       bar(-2,0,22,8)
       bar(7,0,4,16)
       b.point('base'+n,group,[-12*step,0,0])
       b.point('tip'+n,group,[8*step,0,0])
       return group
     }
     b.view('main',scene,'primary')
     b.layer('plate','main','full')
     el.first=shape(0,0,${cutFrame},-28,-12)
     el.second=shape(1,${cutFrame},${count},20,32)
   },
   drawAt({frameIndex}){console.info('cut-consumer '+frameIndex)}
 }`
 const point=id=>({id,kind:'point',instance:'sample'})
 const cut={instance:'sample',kind:'match',mode:'alignCut',span:[cutFrame,count],cutFrame,layer:{kind:'layer',instance:'sample',id:'plate'},from:[point('base0'),point('tip0')],to:[point('base1'),point('tip1')],release:[{frame:cutFrame,value:0,ease:'linear'},{frame:count-1,value:1,ease:'linear'}]}
 return {source,cut,width,height}
}
