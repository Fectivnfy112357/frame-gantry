// 唯一故障是读取未声明 token。
export default {
 mount(state,opts){opts.dom.tree({children:[{id:'bg',style:{inset:true,background:'color.surface'}}]})},
 drawAt(ctx){ctx.fill('color.accent');ctx.dom.get('bg').set({opacity:0.2+(ctx.frameIndex%5)*0.1})}
}
