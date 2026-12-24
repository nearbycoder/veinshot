import {icon,icons} from './lib/icons.js'
icons()
const byId=id=>document.getElementById(id)
const all=selector=>[...document.querySelectorAll(selector)]
const label=(id,text)=>{byId(id).textContent=text}
const pad=n=>String(n).padStart(2,'0')
const narrow=matchMedia('(max-width:940px)')
const header=byId('top')
const menu=byId('menu-toggle')
const links=all('.main-nav a')
const nav=links.map(a=>byId(a.hash.slice(1)))
function toggle(open) {
  menu.setAttribute('aria-expanded',String(open))
  menu.setAttribute('aria-label',open?'Close navigation':'Open navigation')
  menu.innerHTML=icon(open?'close':'menu')
}
menu.onclick=e=>{
  const open=menu.getAttribute('aria-expanded')!=='true'
  toggle(open)
  if (open && !e.detail) links[0].focus()
}
narrow.addEventListener('change',()=>toggle(false))
document.addEventListener('keydown',e=>{
  if (e.key==='Escape' && menu.getAttribute('aria-expanded')==='true') { toggle(false);menu.focus() }
})
document.addEventListener('click',e=>{if (menu.getAttribute('aria-expanded')==='true' && !e.composedPath().includes(menu)) toggle(false)})
header.addEventListener('focusout',e=>{if(!header.contains(e.relatedTarget) && e.relatedTarget) toggle(false)})
let active=0,pending=false
function position() {
  pending=false
  header.classList.toggle('scrolled',scrollY>36)
  let index=0
  for (let i=1;i<nav.length;i++) {
    if (nav[i].getBoundingClientRect().top<=innerHeight*.39) index=i
  }
  if (scrollY+innerHeight>=document.documentElement.scrollHeight-8) index=links.length-1
  if (index!==active) {
    links[active].removeAttribute('aria-current')
    links[index].setAttribute('aria-current','location')
    active=index
  }
}
function update() { if (!pending) {pending=true;requestAnimationFrame(position)} }
window.addEventListener('scroll',update,{passive:true})
window.addEventListener('resize',update)
position()

// A few drifting embers pick up the diagonal brush strokes of the key art.
const embers=document.querySelector('.embers')
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  for (let i=0;i<49;i++) {
    const spark=document.createElement('i')
    spark.style.cssText='left:'+((i*43.263)%103-4)+'%;width:'+(1+i%3*.43)+'px;height:'+
      (2+i%4*1.39)+'px;--life:'+(6.81+i%9*1.37)+'s;--offset:-'+(i*4.21%19).toFixed(2)+
      's;--drift:'+(8+i%8*1.7)+'vw'
    embers.append(spark)
  }
}
new IntersectionObserver(entries=>{
  for (const entry of entries) embers.hidden=!entry.isIntersecting
}).observe(byId('overview'))

// Audio only starts following an explicit click. A trailer temporarily takes
// the foreground and resumes an opted-in soundtrack when it is dismissed.
const button=byId('atmosphere')
const theater=byId('theater')
const video=theater.querySelector('video')
const lightbox=byId('lightbox')
let music=null,enabled=false
function paintAudio() {
  button.setAttribute('aria-pressed',String(enabled))
  button.lastElementChild.textContent=enabled?'Sound on':'Sound off'
}
function musicState() {
  paintAudio()
  if (!music) return
  if (document.hidden || !enabled || theater.open) return music.pause()
  music.play().catch(error=>{
    if (error.name==='AbortError') return
    enabled=false
    paintAudio()
    button.lastElementChild.textContent='Audio unavailable'
  })
}
button.onclick=()=>{
  if (!music) {
    music=new Audio('assets/audio/dusk.mp3')
    music.loop=true
    music.volume=.56
  }
  enabled=!enabled
  musicState()
}
for(const dialog of [theater,lightbox]) dialog.addEventListener('click',e=>{
  if(e.target!==dialog) return
  const r=dialog.getBoundingClientRect()
  if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) dialog.close()
})
for (const watch of all('[data-watch]')) watch.onclick=()=>{
  theater.showModal()
  musicState()
  if (!video.getAttribute('src')) video.src=video.canPlayType('video/mp4; codecs="avc1.64002a, mp4a.40.2"')?'assets/trailer.mp4':'assets/trailer.webm'
  video.currentTime=0
  video.play().catch(()=>{})
}
video.addEventListener('error',()=>{
  if (video.src.endsWith('.mp4')) {
    video.src='assets/trailer.webm'
    if (theater.open) video.play().catch(()=>{})
  }
})
theater.addEventListener('close',()=>{video.pause();musicState()})
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) video.pause()
  musicState()
})
window.addEventListener('pagehide',()=>{music?.pause();video.pause()})
window.addEventListener('pageshow',musicState)

function device(mode) {
  for (const item of all('.device-tabs button')) {
    item.setAttribute('aria-pressed',String(item.dataset.device===mode))
  }
  for (const panel of all('.instructions')) panel.hidden=panel.id!==mode
}
for (const control of all('[data-device]')) control.onclick=()=>device(control.dataset.device)
let touched=false
for(const item of all('[data-device]')) item.addEventListener('click',()=>{touched=true})
const status=byId('compatibility')
const support=async()=>{
  const canvas=document.createElement('canvas')
  const gl=canvas.getContext('webgl2',{antialias:false})
  if (!gl || !window.WebAssembly) {
    status.textContent='WebGL 2 or WebAssembly is unavailable. Check your graphics settings.'
    return
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  let vr=false
  try { vr=await navigator.xr?.isSessionSupported('immersive-vr') } catch {}
  if (!touched) device(vr?'headset':matchMedia('(pointer:coarse)').matches?'touch':'keyboard')
  status.dataset.ok='true'
  status.textContent=vr?'Your browser reports immersive WebXR support.':'This browser supports screen play. Immersive VR needs a compatible WebXR headset.'
}
if ('requestIdleCallback' in window) requestIdleCallback(support,{timeout:2400})
else support()

function weapons(items) {
  const shelf=byId('gun-picker'),bench=byId('turntable'),image=byId('gun-still')
  let id=0,model
  const tiles=items.map((gun,i)=>{
    const node=document.createElement('button')
    const thumb=new Image(920,430)
    thumb.src='assets/previews/weapon-'+i+'.webp'
    thumb.loading='lazy'
    thumb.alt=''
    node.append(thumb,document.createTextNode(gun.name))
    node.addEventListener('click',()=>select(i))
    shelf.append(node)
    return node
  })
  function select(index) {
    id=(index+items.length)%items.length
    const gun=items[id]
    tiles.forEach((btn,i)=>btn.setAttribute('aria-pressed',String(i===id)))
    image.src='assets/previews/weapon-'+id+'.webp'
    image.alt=gun.name+' in profile'
    label('weapon-name',gun.name)
    label('weapon-type',gun.type)
    label('weapon-story',gun.story)
    label('capacity',String(gun.rounds))
    label('reload',gun.reload/1000+'s')
    label('unlock',gun.at?'Room '+pad(gun.at):'Starter')
    byId('gun-count').innerHTML='<b>'+pad(id+1)+'</b> / '+pad(items.length)
    byId('traits').replaceChildren(...[gun.first,gun.second].map((upgrade,i)=>{
      const p=document.createElement('p'),rank=document.createElement('b')
      rank.textContent=pad(i+1)
      p.append(rank,document.createTextNode(upgrade.replace(/\s+\/\s+/,' · ')))
      return p
    }))
    model?.select(id)
  }
  byId('next-gun').onclick=()=>select(id+1)
  byId('prev-gun').onclick=()=>select(id-1)
  select(0)
  const near=new IntersectionObserver(async entries=>{
    if (!entries.some(e=>e.isIntersecting)) return
    near.disconnect()
    try {
      const {turntable}=await import('./lib/showcase.js')
      model=await turntable(bench,id)
      model.select(id)
    } catch {
      // The static renders remain a complete gallery without WebGL 2.
      byId('model').hidden=true
      byId('reset-view').hidden=true
      bench.style.cursor='default'
      byId('rotate-label').parentNode.hidden=true
    }
  },{rootMargin:'220px'})
  near.observe(bench)
}

function worlds(list,rooms) {
  let id=0
  const pane=byId('vista'),full=lightbox.querySelector('img')
  const buttons=list.map((district,i)=>{
    const button=document.createElement('button')
    const rank=document.createElement('span')
    rank.textContent=pad(i+1)
    button.append(rank,document.createTextNode(district.name))
    button.insertAdjacentHTML('beforeend',icon('right'))
    button.onclick=()=>show(i*6)
    byId('districts').append(button)
    return button
  })
  function show(index) {
    id=(index+rooms.length)%rooms.length
    const zone=Math.floor(id/6),level=rooms[id],district=list[zone]
    const name=district.name+' · '+level.name
    buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===zone)))
    pane.src='assets/previews/room-'+id+'.webp'
    pane.alt=name+' gameplay'
    label('world-story',district.story)
    label('seal',(id%6===5?'Keeper':'Room')+' '+pad(id+1)+' / 36')
    label('room-name',level.name)
    label('challenge',level.hint.replace(/\.$/,'')+' · Par '+level.par)
    label('caption',name)
    if (lightbox.open) {
      full.src=pane.src
      full.alt=pane.alt
    }
  }
  byId('prev-room').onclick=byId('light-prev').onclick=()=>show(id-1)
  byId('next-room').onclick=byId('light-next').onclick=()=>show(id+1)
  byId('enlarge').onclick=()=>{
    full.src=pane.src
    full.alt=pane.alt
    lightbox.showModal()
  }
  lightbox.onkeydown=e=>{
    if (e.key==='ArrowLeft' || e.key==='ArrowRight') {
      e.preventDefault()
      show(id+(e.key==='ArrowLeft'?-1:1))
    }
  }
  let start
  const swipe=e=>{
    if (e.pointerType==='touch') start=[e.clientX,e.clientY]
  }
  const end=e=>{
    if (!start) return
    const dx=e.clientX-start[0],dy=e.clientY-start[1]
    if(Math.abs(dx)>48 && Math.abs(dx)>Math.abs(dy)*1.2) show(id+(dx>0?-1:1))
    start=null
  }
  for (const node of [pane,full]) {
    node.style.touchAction='pan-y pinch-zoom'
    node.onpointerdown=swipe
    node.onpointerup=end
    node.onpointercancel=()=>{start=null}
  }
  show(0)
}
try {
  const response=await fetch('catalog.json')
  if (!response.ok) throw Error('Catalog unavailable')
  const data=await response.json()
  weapons(data.weapons)
  worlds(data.districts,data.rooms)
} catch (error) {
  console.warn(error)
  const retry=document.createElement('a')
  retry.href=location.href
  retry.textContent='Reload the gallery'
  byId('gun-picker').append(retry)
  byId('districts').append(retry.cloneNode(true))
  for(const pager of all('section .pager')) pager.hidden=true
}
position()
