import {Action as A, State as S, SAVE, dayNumber} from '../lib/bridge.js'
import {byId,notify} from './hud.js'
import {scoreText,setFullscreenIcon} from './menus.js'

function saveValue(game) { return JSON.stringify(Array.from(game.profile)) }
let offline=false
export function store(game) {
  try { localStorage.setItem(SAVE,saveValue(game)) }
  catch {
    if (!offline) notify('Can’t save on this device. Export a copy from Settings before you leave.')
    offline=true
  }
}
export function load(game) {
  try {
    const prior=localStorage.getItem(SAVE)
    if (prior && !game.load(JSON.parse(prior))) notify('This save uses a different version.')
    if (!prior && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const p=game.profile.slice()
      p[24]=1
      p[27]=1
      game.load(p)
    }
  } catch { notify('Local saves are unavailable. Settings has a manual export option.') }
}

export class Controls {
  constructor(game,point,canvas,audio,enter) {
    this.game=game
    this.point=point
    this.canvas=canvas
    this.audio=audio
    this.mode='flat'
    this.keys=new Set()
    this.taps=[]
    this.live={u:point.u,v:point.v,touch:false,visible:false}
    this.sampled=null
    this.pointer=null
    this.volume=game.profile[28]||8
    this.wheel=0
    point.visible=false
    this.bind(enter)
  }
  clear() {
    this.taps.length=0
    this.sampled=null
    this.pointer=null
    this.live.visible=false
    this.keys.clear()
    Object.assign(this.point,{down:false,dx:0,dz:0,visible:false})
  }
  sample() {
    const keys=this.keys,p=this.point
    // Each press gets its own rising and falling edge. A slow display can
    // receive an entire pair of taps (and mouse moves) between two paints.
    if (this.sampled) {
      Object.assign(p,this.sampled.end||this.live)
      p.down=!this.sampled.end
      if (!p.down) this.sampled=null
    } else if (this.taps.length) {
      this.sampled=this.taps.shift()
      Object.assign(p,this.sampled.start)
      p.down=true
    } else {
      Object.assign(p,this.live)
      p.down=false
    }
    p.dx=(keys.has('KeyD')||keys.has('ArrowRight'))-(keys.has('KeyA')||keys.has('ArrowLeft'))
    p.dz=(keys.has('KeyS')||keys.has('ArrowDown'))-(keys.has('KeyW')||keys.has('ArrowUp'))
  }
  run(code,value=0,quiet=false) {
    const g=this.game
    if (!code) return
    if (code===A.begin || code===A.resume || code===A.series || code===A.retry) g.action(A.today,dayNumber())
    if (!quiet && code!==A.reload && code!==A.focus) this.audio.play(8,0.45,1.14)
    const before=g.status[0]
    g.action(code,value)
    if (g.read()) store(g)
    if (before!==g.status[0]) this.clear()
  }
  start() {
    const start=new URL(location.href).searchParams.get('go')
    if (start==='campaign' || start==='1') this.run(A.resume)
    if (['arcade','survival','daily'].includes(start)) this.run(A.series,['','arcade','survival','daily'].indexOf(start))
  }
  suspend() {
    this.clear()
    if (this.game.status[0]===S.play) this.run(A.pause,0,true)
  }
  position(e) {
    const p=this.live,r=this.canvas.getBoundingClientRect()
    p.u=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))
    p.v=Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))
    p.touch=e.pointerType==='touch'
    p.visible=true
  }
  mute() {
    const now=this.game.profile[28]
    if (now) this.volume=now
    this.run(A.sound,now?0:this.volume,true)
    notify(now?'Sound off':'Sound on')
  }
  async screen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen({navigationUI:'hide'})
    } catch { notify('Fullscreen is unavailable in this browser.') }
  }
  async copyScore() {
    const text=scoreText(this.game)
    try {
      await navigator.clipboard.writeText(text)
      notify('Score and play link copied.')
    } catch {
      // Embedded browsers and offline file hosts can deny clipboard access.
      const box=byId('menus').querySelector('.result-panel')
      if (!box) return
      let field=box.querySelector('textarea')
      if (!field) {
        field=document.createElement('textarea')
        field.setAttribute('aria-label','Score and play link')
        field.readOnly=true
        field.rows=5
        box.append(field)
      }
      field.value=text
      field.focus()
      field.select()
      notify('Select Copy to share your result.')
    }
  }
  exportSave() {
    const a=document.createElement('a')
    const href=URL.createObjectURL(new Blob([saveValue(this.game)],{type:'application/json'}))
    a.href=href
    a.download='veinshot-save-'+new Date().toISOString().slice(0,10)+'.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(href),3000)
  }
  async importSave(el) {
    const file=el.files[0]
    el.value=''
    if (!file || this.game.status[31]!==S.lobby) return
    try {
      if (file.size > 4096) throw new Error()
      const data=JSON.parse(await file.text())
      if (!Array.isArray(data)||data.length!==128||data[0]!==0x56530101||data.some(n=>!Number.isInteger(n)||n<0||n>4294967295)) throw new Error()
      if (!confirm('Replace your progress and settings with the selected Veinshot save?')) return
      this.run(A.home)
      if (!this.game.load(data)) throw new Error()
      store(this.game)
      notify('Progress restored.')
    } catch { notify('Couldn’t read this Veinshot save. Your progress is unchanged.') }
  }
  bind(enter) {
    const world=this.canvas
    const wake=()=>this.audio.unlock()
    document.addEventListener('pointerdown',wake,{capture:true,passive:true})
    document.addEventListener('keydown',wake,true)
    world.addEventListener('contextmenu',e=>e.preventDefault())
    world.addEventListener('pointermove',e=>{
      if (this.pointer===null ? e.isPrimary : e.pointerId===this.pointer.id) this.position(e)
    })
    world.addEventListener('pointerleave',e=>{
      if (!this.pointer && e.pointerType!=='touch') this.live.visible=false
    })
    world.addEventListener('pointerdown',e=>{
      if (this.mode!=='flat'||this.game.status[0]!==S.play) return
      if (e.button===2) { this.run(A.focus); return }
      if (e.button!==0 || !e.isPrimary || this.pointer!==null) return
      e.preventDefault()
      world.setPointerCapture(e.pointerId)
      this.position(e)
      this.pointer={id:e.pointerId,start:{...this.live},end:null}
      // Never play out a long tail of stale input after a stalled frame.
      if (this.taps.length===2) this.taps.pop()
      this.taps.push(this.pointer)
    })
    const release=e=>{
      if (this.pointer?.id!==e.pointerId) return
      if (e.type==='pointerup') {
        this.position(e)
        this.pointer.end={...this.live}
      } else if (this.sampled===this.pointer) {
        // An interrupted drag or charged shot must not become a throw or fire.
        this.suspend()
      } else this.taps.pop()
      this.pointer=null
    }
    world.addEventListener('pointerup',release)
    world.addEventListener('pointercancel',release)
    world.addEventListener('lostpointercapture',release)
    world.addEventListener('wheel',e=>{
      if (this.mode!=='flat'||this.game.status[0]!==S.play) return
      e.preventDefault()
      if (performance.now()-this.wheel<185 || !e.deltaY) return
      this.wheel=performance.now()
      this.run(A.cycle,e.deltaY<0?1:0)
    },{passive:false})
    document.addEventListener('click',e=>{
      const button=e.target.closest('button[data-act]')
      if (!button || button.disabled || this.mode!=='flat') return
      const action=button.dataset.act
      if (action==='copy') return this.copyScore()
      if (action==='export') return this.exportSave()
      if (action==='import') return byId('restore').click()
      this.run(A[action],Number(button.dataset.id || 0))
    })
    byId('restore').addEventListener('change',e=>this.importSave(e.target))
    byId('menus').addEventListener('change',e=>{
      if (e.target.dataset.option!==undefined) this.run(A.option,+e.target.dataset.option*100+Number(e.target.value))
    })
    byId('sound').addEventListener('click',()=>this.mute())
    byId('enter').addEventListener('click',enter)
    const screen=byId('screen')
    screen.hidden=!document.fullscreenEnabled
    screen.addEventListener('click',()=>this.screen())
    document.addEventListener('fullscreenchange',()=>setFullscreenIcon(screen))
    window.addEventListener('resize',()=>{this.point.resize=true})
    window.addEventListener('keyup',e=>this.keys.delete(e.code))
    window.addEventListener('keydown',e=>{
      if (this.mode!=='flat'||e.altKey||e.metaKey||e.ctrlKey||e.target.matches?.('select,input,textarea')) return
      const s=this.game.status
      if (e.code==='Escape' && !e.repeat) {
        e.preventDefault()
        return this.run(s[0]===S.play?A.pause:A.back)
      }
      if (!e.repeat && e.code==='KeyM') return this.mute()
      if (!e.repeat && e.code==='KeyF') return this.screen()
      if (s[0]!==S.play) {
        const counts={[S.map]:6,[S.armory]:8,[S.trophies]:4,[S.settings]:3,[S.help]:4}
        const count=counts[s[0]]
        if (count && (e.code==='ArrowLeft'||e.code==='ArrowRight')) {
          e.preventDefault()
          this.run(A.page,(s[30]+count+(e.code==='ArrowLeft'?-1:1))%count)
        }
        return
      }
      if (['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowLeft','ArrowRight','ArrowDown'].includes(e.code)) {
        this.keys.add(e.code)
        e.preventDefault()
      }
      if (e.code==='Space') e.preventDefault()
      if (e.repeat) return
      if (e.code==='Space') this.run(A.focus)
      if (e.code==='KeyP') this.run(A.pause)
      if (e.code==='KeyR') this.run(A.reload)
      if (e.code==='KeyE') this.run(A.cycle)
      if (e.code==='KeyQ') this.run(A.cycle,1)
      if (e.code==='KeyC') this.run(A.center)
      if (/^Digit[1-8]$/.test(e.code)) this.run(A.equip,Number(e.code.at(-1))-1)
    })
  }
}
