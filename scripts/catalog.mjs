import {Experience} from '../vendor/blood-xr/host/core.js'

// Build-time read of the very same labels that the headset and HUD use. The
// launch page needs no WebAssembly or WebGL download to display the catalog.
export function catalog(wasm) {
  const x=Experience.of(new WebAssembly.Module(wasm))
  const decoder=new TextDecoder()
  const text=(field,id)=>{
    const length=x.e.bxr_label(field,id,x.at.scratch,4096)
    x.refresh()
    return decoder.decode(new Uint8Array(x.buffer,x.at.scratch,length))
  }
  const list=(count,item)=>Array.from({length:count},(_,n)=>item(n))
  try {
    return {
      weapons:list(8,id=>({name:text(4,id),type:text(5,id),story:text(6,id),first:text(7,id),second:text(8,id),
        at:Number(text(9,id)),rounds:Number(text(18,id)),damage:Number(text(20,id)),
        reload:Number(text(21,id)),delay:Number(text(22,id))})),
      districts:list(6,id=>({name:text(2,id),story:text(3,id)})),
      rooms:list(36,id=>({name:text(0,id),hint:text(1,id),par:Number(text(19,id))})),
    }
  } finally { x.e.bxr_free(x.h) }
}
