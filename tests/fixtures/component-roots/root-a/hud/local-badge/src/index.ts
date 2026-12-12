export default {
 mount(state,opts){opts.dom.tree({children:[{id:'badge',text:opts.slots.label,style:{x:80,y:45,w:480,h:270,background:'color.accent',color:'color.text'}}]})},
 drawAt(ctx){ctx.dom.get('badge').set({transform:ctx.prim.draw.transform({x:ctx.frameIndex%4,y:0}).css})}
}
