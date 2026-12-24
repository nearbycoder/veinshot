// Lazy, on-demand rendering. Nothing is submitted when the weapon is at rest,
// offscreen, or hidden behind the trailer. Pointer and keyboard share a pose.
import {boot, resize} from './renderer.js'
import {flatInput, Action as A} from './bridge.js'

export async function turntable(node,id) {
  const canvas=node.querySelector('canvas')
  const {graphics,game}=await boot(canvas,true)
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  const tau=Math.PI*2
  let angle=-.46,tilt=-.03,inertia=0,frame=0,drag=null,weapon=-1,lost=false
  function request() {
    if (!frame && !lost && !document.hidden) frame=requestAnimationFrame(paint)
  }
  function paint(time) {
    frame=0
    if (lost || document.hidden || !canvas.clientWidth) return
    if (!drag && !reduce.matches && Math.abs(inertia)>.0008) {
      angle+=inertia
      inertia*=.89
      request()
    }
    resize(canvas,1.7)
    const ratio=canvas.width/canvas.height
    angle%=tau
    tilt=Math.max(-.72,Math.min(.72,tilt))
    game.action(A.angle,Math.round((angle+10)*10000))
    game.action(A.tilt,Math.round((tilt+10)*10000))
    // Taller at steep angles and near the stock. Keeps the short, wide
    // Censer entirely inside the frame on a narrow phone.
    const tanY=Math.max(.336+.186*Math.abs(tilt+.03)+.032*Math.max(0,Math.sin(angle+.46)),.56/ratio)
    flatInput(game.x.input,ratio,null,time/1000,0,true,{tanY})
    game.frame()
    game.x.sync(graphics)
    graphics.begin(game.x)
    graphics.drawFlat(game.x)
    node.classList.add('rendered')
  }
  function reset() {
    angle=-.46
    tilt=-.03
    inertia=0
    request()
  }
  function select(value) {
    if (value===weapon) return
    game.action(A.inspect,weapon=value)
    reset()
  }
  select(id)
  node.querySelector('button').addEventListener('click',reset)
  canvas.addEventListener('pointerdown',event=>{
    if (!event.isPrimary || event.button!==0) return
    canvas.setPointerCapture(event.pointerId)
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,time:event.timeStamp}
    inertia=0
  })
  canvas.addEventListener('pointermove',event=>{
    if (event.pointerId!==drag?.id) return
    const dx=(event.clientX-drag.x)/canvas.clientWidth*tau
    const dy=(event.clientY-drag.y)/canvas.clientHeight
    angle+=dx
    tilt-=dy*1.72
    inertia=Math.max(-.14,Math.min(.14,dx*12/Math.max(10,event.timeStamp-drag.time)))
    drag.x=event.clientX
    drag.y=event.clientY
    drag.time=event.timeStamp
    request()
  })
  const release=event=>{
    if (event.pointerId!==drag?.id) return
    if (event.timeStamp-drag.time>90 || event.type!=='pointerup') inertia=0
    drag=null
    request()
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(type,release)
  canvas.addEventListener('keydown',event=>{
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(event.key)) return
    event.preventDefault()
    inertia=0
    if (event.key==='Home') return reset()
    angle+=event.key==='ArrowRight'?.17:event.key==='ArrowLeft'?-.17:0
    tilt+=event.key==='ArrowUp'?.11:event.key==='ArrowDown'?-.11:0
    request()
  })
  canvas.addEventListener('webglcontextlost',()=>{
    lost=true
    node.classList.remove('rendered')
  })
  canvas.addEventListener('webglcontextrestored',()=>{ lost=false; request() })
  new ResizeObserver(request).observe(canvas)
  document.addEventListener('visibilitychange',request)
  window.addEventListener('pageshow',request)
  return {select}
}
