import {boot,resize} from '../lib/renderer.js'
import {Action as A, State as S, flatInput, dayNumber} from '../lib/bridge.js'
import {AudioRack} from '../lib/audio.js'
import * as a from '../xr/host/abi.js'
import {supportedModes,openSession} from '../xr/host/xr/session.js'
import {createXRInput} from '../xr/host/xr/input.js'
import {createQuality} from '../xr/host/xr/adapt.js'
import {Controls,load,store} from './controls.js'
import {byId,Display,notify} from './hud.js'

const canvas=byId('world')
const enterButton=byId('enter')
const params=new URL(location.href).searchParams
const debug=params.has('stats')
let stopped=false

function fail(error) {
  console.error(error)
  stopped=true
  document.body.dataset.mode='loading'
  byId('start').hidden=false
  byId('loading').textContent=error.message || 'The abbey could not open.'
  byId('loading-bar').hidden=true
  const button=document.createElement('button')
  button.className='btn'
  button.textContent='Try again'
  button.onclick=()=>location.reload()
  const link=document.createElement('a')
  link.className='outline'
  link.href='../'
  link.textContent='Back to site'
  byId('start').append(button,link)
}

async function launch() {
  resize(canvas)
  const audio=new AudioRack()
  audio.warm()
  const modes=supportedModes().catch(()=>({vr:false}))
  const {graphics,game,point}=await boot(canvas)
  const {x,status:s,profile:p}=game
  const display=new Display()
  const controls=new Controls(game,point,canvas,audio,enter)
  load(game)
  controls.start()
  let xr=null, input=null, quality=null, qualityLevel=-1, tracking=false
  let raf=0, last=0, time=0, modeTicks=0, lastModeTime=0, slow=0
  let lastDay=0
  let info
  if (debug) {
    info=document.createElement('output')
    info.id='stats'
    info.className='micro'
    document.body.append(info)
  }

  function step(now,frame,pose) {
    const dt=last?Math.max(0,Math.min(0.075,(now-last)/1000)):0
    time+=dt
    last=now
    if (now-lastDay>15000) {
      lastDay=now
      game.action(A.today,dayNumber())
    }
    if (xr) {
      input.write(frame,pose,x.input)
      x.input[a.IN_TIME]=time
      x.input[a.IN_DT]=dt
      x.input[a.IN_BEAT]=-1
    } else {
      controls.sample()
      const dpr=p[33]===1?1:p[33]===2?2:1.65
      if (s[0]===S.play && p[33]===0 && dt>0) {
        slow=Math.max(0,Math.min(50,slow+(dt>0.029?1:dt<0.02?-0.28:0)))
      }
      resize(canvas,slow>26&&p[33]===0?1:dpr)
      flatInput(x.input,canvas.width/canvas.height,point,time,dt)
    }
    if (game.frame()) store(game)
    x.sync(graphics)
    graphics.begin(x)
    if (xr) {
      if (qualityLevel!==p[33]) {
        qualityLevel=p[33]
        quality.use([0,1,3][qualityLevel],x.targetHz)
      }
      quality.reading=s[0]!==S.play
      quality.update(now,pose)
      graphics.drawXR(x,frame,pose)
    } else {
      graphics.drawFlat(x)
      display.update(game,point)
    }
    audio.tick(game,input)
    if (debug) {
      modeTicks++
      if (now-lastModeTime>500) {
        const ms=now-lastModeTime
        lastModeTime=now
        const fps=Math.round(1000*modeTicks/ms)
        modeTicks=0
        info.textContent=(xr?'XR':'Web')+' · '+fps+' fps · '+graphics.stats.draws+' draws · '+graphics.stats.triangles+' tris · '+(x.buffer.byteLength/1048576).toFixed(1)+' MiB'
      }
    }
  }

  function flat(now) {
    if (stopped || xr) return
    // A static menu should not cost a headset frame budget on a phone.
    if (s[0]!==S.play && now>=display.frozen && last && now-last<29 && s[0]===display.before[0]) {
      raf=requestAnimationFrame(flat)
      return
    }
    try { step(now,null,null) } catch (e) { fail(e); return }
    raf=requestAnimationFrame(flat)
  }
  function immersive(now,frame) {
    if (!xr || xr.ended || stopped) return
    xr.session.requestAnimationFrame(immersive)
    const pose=frame.getViewerPose(xr.space)
    if (!pose || !xr.visible) {
      if (tracking) {
        controls.suspend()
        input.clear(x.input)
        audio.setSilent(true)
        tracking=false
      }
      last=0
      return
    }
    if (!tracking) {
      audio.setSilent(false)
      tracking=true
    }
    try { step(now,frame,pose) }
    catch (e) { xr.end(); fail(e) }
  }
  function leave() {
    if (controls.mode==='flat') return
    controls.mode='flat'
    controls.suspend()
    input?.clear(x.input)
    qualityLevel=-1
    tracking=false
    input=null
    quality=null
    xr=null
    last=0
    audio.reset()
    audio.setSilent(document.hidden)
    document.body.classList.remove('immersive')
    enterButton.disabled=false
    cancelAnimationFrame(raf)
    raf=requestAnimationFrame(flat)
  }
  async function enter() {
    if (controls.mode!=='flat') return
    controls.mode='entering'
    enterButton.disabled=true
    const started=s[0]===S.play&&s[38]
    if (started) controls.suspend()
    else controls.clear()
    try {
      const opening=openSession({
        wants:x.wants,renderer:graphics,targetHz:x.targetHz,
        onEnd:leave,
        onVisibility:visible=>{
          if (!visible) controls.suspend()
          audio.setSilent(!visible)
          last=0
        },
      })
      audio.reset()
      audio.unlock()
      const session=await opening
      if (session.ended) return leave()
      xr=session
      cancelAnimationFrame(raf)
      x.input.fill(0)
      input=createXRInput(xr.session,xr.space,xr)
      quality=createQuality(xr,graphics)
      controls.mode='xr'
      document.body.classList.add('immersive')
      last=0
      xr.session.requestAnimationFrame(immersive)
    } catch (e) {
      if (xr) await xr.end()
      leave()
      notify(e.message)
    }
  }
  window.addEventListener('blur',()=>{
    if (controls.mode==='flat') { controls.suspend(); audio.setSilent(true) }
  })
  window.addEventListener('focus',()=>{
    if (controls.mode==='flat' && !document.hidden) audio.setSilent(false)
  })
  document.addEventListener('visibilitychange',()=>{
    if (controls.mode!=='flat') return
    if (document.hidden) controls.suspend()
    audio.setSilent(document.hidden)
    last=0
  })
  window.addEventListener('pagehide',()=>{controls.suspend(); audio.setSilent(true)})
  window.addEventListener('pageshow',()=>{if (!document.hidden) audio.setSilent(false)})
  canvas.addEventListener('webglcontextlost',()=>{
    controls.suspend()
    notify('Restoring graphics. Your game is paused.')
  })
  canvas.addEventListener('webglcontextrestored',()=>{last=0})
  modes.then(({vr})=>{enterButton.hidden=!vr})
  flat(performance.now())
  if (!stopped) byId('start').hidden=true
  if ('serviceWorker' in navigator && (location.protocol==='https:' || params.has('offline'))) {
    navigator.serviceWorker.register(new URL('../sw.js',import.meta.url)).catch(()=>{})
  }
}
launch().catch(fail)
