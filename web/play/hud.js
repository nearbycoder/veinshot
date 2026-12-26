import {State as S,STATUS} from '../lib/bridge.js'
import {drawMenu,number,padded,originLabel,cleared} from './menus.js'
import {icon,icons} from '../lib/icons.js'

export const byId = id => document.getElementById(id)
const nodes = Object.fromEntries([...document.querySelectorAll('[id]')].map(el=>[el.id,el]))
const bossFill = nodes.boss.firstElementChild
const nameByMode = ['lobby','play','menu','results','results','results','menu','menu','menu','menu','menu']
function display(el,on) { if (el.hidden===on) el.hidden=!on }
function set(el,v) { if (el.textContent!==v) el.textContent=v }

export function notify(message) {
  const el=nodes.toast
  el.hidden=false
  el.textContent=message
  clearTimeout(notify.timer)
  notify.timer=setTimeout(()=>{el.hidden=true},4000)
}

export class Display {
  constructor() {
    icons()
    this.before = new Float32Array(STATUS)
    this.before.fill(-1000)
    this.seen = false
    this.x = -1
    this.y = -1
    this.frozen = 0
  }
  update(game,point) {
    const s=game.status,p=game.profile,b=this.before
    const play=s[0]===S.play, state=s[0], change=state!==b[0]
    const room=s[2], fresh=change || s[28]!==b[28]
    if (change) {
      document.body.dataset.mode=nameByMode[state]
      display(nodes.hud,play)
      display(nodes.pause,play)
      display(nodes.menus,!play)
      display(nodes.tools,true)
      if (play) {
        nodes.menus.replaceChildren()
        nodes.world.focus({preventScroll:true})
      }
      const finale=b[0]===S.play && s[41]>0 && (state===S.won||state===S.finished) && !p[27]
      document.body.classList.toggle('keeper-down',finale)
      if (state>=S.won && state<=S.finished) {
        this.frozen=performance.now()+(finale?1950:p[27]?360:620)
        nodes.menus.inert=true
      } else nodes.menus.inert=false
    }
    if (nodes.menus.inert && performance.now()>=this.frozen) nodes.menus.inert=false
    if (this.volume!==p[28]) {
      this.volume=p[28]
      nodes.sound.innerHTML=icon(p[28]?'volume':'mute')
      nodes.sound.title=p[28]?'Mute sound (M)':'Turn on sound (M)'
      nodes.sound.setAttribute('aria-label',nodes.sound.title)
    }
    if (this.size!==p[30]) {
      this.size=p[30]
      document.body.classList.toggle('large',!!p[30])
    }
    if (this.still!==p[27]) {
      this.still=p[27]
      document.body.classList.toggle('still',!!p[27])
    }
    if (!play) {
      if (change || s[30]!==b[30] || s[29]!==b[29] || s[48]!==b[48]) {
        const active=document.activeElement
        const previous=active?.dataset.option
        const trigger=active?.dataset.act
        const key=active?.dataset.id
        const scroll=nodes.menus.scrollTop
        nodes.menus.innerHTML=drawMenu(game)
        nodes.menus.scrollTop=change || state===S.pause?0:scroll
        if (previous!=null && !change) {
          nodes.menus.querySelector('[data-option="'+previous+'"]')?.focus({preventScroll:true})
        } else if (!change && trigger) {
          nodes.menus.querySelector('[data-act="'+trigger+'"][data-id="'+key+'"]')?.focus({preventScroll:true})
        }
      }
      b.set(s)
      return
    }
    if (fresh) {
      const district=game.label(2,Math.floor(room/6))
      nodes.district.textContent=s[1] ? originLabel(s) : padded(room+1)+'   /   '+district
      if (s[64]) nodes.district.textContent='Lesson '+Math.min(6,s[64])+' of 6'
      nodes.title.textContent=s[64]?game.label(27,s[64]):game.label(0,room)
      nodes.cycle.disabled=s[1]===3 || cleared(p)<2
      display(nodes.focus,s[46]!==3 && (s[1]!==0||cleared(p)>=3))
      display(nodes.clock,s[51]>0)
      nodes.health.setAttribute('aria-valuemax',s[5])
      this.seen=false
    }
    const sentries=s[41]>0 && s[40]===0 && s[11]>0
    if (fresh || s[65]!==b[65] || (s[16]>0)!==(b[16]>0) || (s[40]>0)!==(b[40]>0)) {
      const lesson=s[64]
      set(nodes.hint,sentries ? game.label(14,31) : !lesson ? game.label(1,room) : s[65] ? (lesson===2?'Loaded.':'Good.') :
        lesson===2 && s[16]>0 ? 'Loading…' : game.label(26,lesson))
    }
    if (fresh || s[8]!==b[8]) set(nodes.gun,game.label(4,s[8]))
    if (fresh || s[6]!==b[6] || s[7]!==b[7] || (s[16]>0)!==(b[16]>0)) {
      set(nodes.rounds,padded(s[6]))
      set(nodes.capacity,'/ '+padded(s[7]))
      nodes.ammo.classList.toggle('empty',s[6]===0)
      nodes.ammo.classList.toggle('loading',s[16]>0)
      nodes.ammo.setAttribute('aria-label',(s[16]>0?'Reloading, ':'Reload, ')+s[6]+' of '+s[7]+' rounds')
    }
    if (fresh || s[60]!==b[60] || s[16]!==b[16] || s[6]!==b[6]) {
      const ready=s[60]===0 && s[16]===0 && s[6]>0
      if (fresh || this.ready!==ready) {
        this.ready=ready
        nodes.ammo.dataset.ready=String(ready)
      }
      if (s[60]>0 && !s[16] && !p[27]) {
        if (fresh || s[60]>b[60] || !this.interval) this.interval=s[60]
        nodes.ammo.style.setProperty('--cycle',(1-s[60]/this.interval)*100+'%')
      } else if (b[60] || fresh) nodes.ammo.style.removeProperty('--cycle')
    }
    if (s[16]!==b[16]) nodes.ammo.style.setProperty('--load',(s[16]>0?(1-s[16]/s[62])*100:0)+'%')
    if (fresh || s[4]!==b[4] || s[5]!==b[5]) {
      nodes.health.innerHTML=Array.from({length:s[5]},(_,i)=>'<i class="'+(i<s[4]?'filled':'')+'"></i>').join('')
      nodes.health.setAttribute('aria-valuenow',s[4])
    }
    if (fresh || s[9]!==b[9]) set(nodes.score,number(s[9]))
    if (fresh || s[11]!==b[11] || s[12]!==b[12]) set(nodes.count,Math.max(0,s[12]-s[11])+' / '+s[12])
    if (fresh || s[13]!==b[13]) set(nodes.chain,s[13]>=2?'×'+Math.min(3,1+(s[13]-1)/10).toFixed(1):'')
    if (s[51]>0 && (fresh || Math.ceil(s[10])!==Math.ceil(b[10]))) {
      const n=Math.ceil(s[10])
      nodes.clock.innerHTML=icon('clock')+Math.floor(n/60)+':'+padded(n%60)
      nodes.clock.classList.toggle('urgent',n<=8)
    }
    if (fresh || s[40]!==b[40]) {
      display(nodes.boss,s[40]>0)
      if (s[41]) bossFill.style.transform='scaleX('+s[40]/s[41]+')'
    }
    if (fresh || s[42]!==b[42]) {
      display(nodes.wards,s[42]>0)
      set(nodes.wards,s[42]+(s[42]===1?' seal':' seals'))
    }
    if (fresh || s[35]!==b[35]) {
      display(nodes.note,s[35]!==0 && !(sentries && s[35]===31))
      set(nodes.note,s[35]?game.label(14,s[35]):'')
    }
    if (fresh || s[73]!==b[73] || s[35]!==b[35]) {
      display(nodes.spotter,s[73]!==0 && !s[35])
      set(nodes.spotter,s[73]?game.label(14,s[73]):'')
    }
    if (fresh || s[36]!==b[36]) {
      display(nodes.badge,s[36]!==0)
      nodes.badge.innerHTML=s[36]?icon('trophy')+game.label(12,s[36]-1):''
    }
    if (fresh || s[14]!==b[14] || (s[15]>0)!==(b[15]>0)) {
      const slowed=s[15]>0
      nodes.focus.classList.toggle('ready',s[14]>=0.999)
      nodes.focus.classList.toggle('running',slowed)
      nodes.focus.style.setProperty('--focus',s[14]*100+'%')
      document.body.classList.toggle('slowed',slowed)
    }
    if (fresh || s[18]!==b[18]) nodes.hit.style.opacity=p[24]||p[27]?0:Math.min(0.8,s[18]*0.92)
    const show=point.visible && (!point.touch||point.down||s[19]>0)
    display(nodes.sight,!!show)
    if (show) {
      if (this.x!==point.u || this.y!==point.v || point.resize || !this.seen) {
        this.seen=true
        this.x=point.u
        this.y=point.v
        nodes.sight.style.transform='translate('+Math.round(point.u*innerWidth)+'px,'+Math.round(point.v*innerHeight)+'px)'
        point.resize=false
      }
      nodes.sight.classList.toggle('over',!!s[61])
      nodes.sight.classList.toggle('hit',s[19]>0)
      nodes.sight.classList.toggle('grab',s[45]!==999 || s[61]===13)
      if (s[17]!==b[17]) nodes.sight.style.setProperty('--heat',s[17]*360+'deg')
    }
    b.set(s)
  }
}
