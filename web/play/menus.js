import { State as S } from '../lib/bridge.js'
import { icon } from '../lib/icons.js'

const modes = ['Campaign','Arcade','Survival','Daily challenge']
const modeIcons = ['play','arcade','survival','daily']
const counts = [36,6,0,5]
const modesInfo = ['Clear 36 chambers','Six rooms on the clock','Endless waves, one life','Five rooms, fixed gear']
const groups = [
  ['Combat',[0,14,5,8,4,13]],
  ['Comfort',[1,2,3,16,17,18]],
  ['Picture',[12,15,6,7,9]],
  ['Sound & save',[10,11]],
]
// The last two options share the final word of a save. Older saves hold zero.
const optionAt = (p,k) => k<17 ? p[18+k] : (p[127]>>((k-17)*2))&3
export const dared = (p,room) => (p[76+room]&2)!==0
const help = [
  ['Shoot & survive',[
    ['target','Find the eyes','Shoot the red targets and destroy every enemy. The clock and enemy fire start with your first shot or grab. Golden chalices are optional.'],
    ['armory','Control your weapon','Aim and click, tap or hold to shoot. Hold and release the Penance lance to charge it. Press R to reload or tap your ammo. Use E, the mouse wheel or keys 1–8 to swap unlocked guns.'],
    ['focus','Defend yourself','Shoot glowing bolts out of the air. After room 3, slow time with Space, right click or the Focus button. Land hits to fill the meter again. Escape pauses the game.']
  ]],
  ['Solve & upgrade',[
    ['settings','Work the machinery','Shoot amber switches and ring bells in numerical order. Hold and drag a weight to its matching socket. Shoot a hanging block to drop it on the targets below.'],
    ['bolt','Find another angle','Bank a round off a blue mirror or explode a nearby barrel to break a shield. Brass wheels rotate mirrors. Shatter glass, wait for moving gates and avoid spiked mines.'],
    ['star','Earn your keep','Earn a star for clearing a chamber, one for meeting its shot budget and one for taking no damage with at least 85% accuracy. Spend ichor in the armory. Drafted gifts last for the current run.'],
    ['target','Take the dare','Every chamber hides a second challenge. The pause menu tells you what it is. Some need a gun you find much later.']
  ]],
  ['In the headset',[
    ['vr','Play seated','On a supported browser, choose Enter VR. Pull the trigger or pinch to shoot and select. Use grip on a weight to drag it.'],
    ['reload','Load by hand','Take a blood charge from the bowl beside your free hand and touch it to the gun. Grip, A or X on your firing hand also reloads on a timer. Choose another style in Settings.'],
    ['swap','Use the rail','Reach down for another gun on the rack, or press a stick to swap. The other hand triggers focus. B, Y or an open palm facing you pauses play.'],
    ['turn','Move if you choose','Recenter with the pause menu. Use the right stick sideways to turn. When enabled, push it forward and release to teleport. Walk with the left stick. Every puzzle works from your seat.']
  ]],
  ['Blood arts',[
    ['focus','Focus  /  Room 3','Slow time for 3.8 seconds. Each successful hit helps refill the meter. Finish room 24 to gain an extra 1.4 seconds outside the daily challenge.'],
    ['bolt','Blood ward  /  Room 6','Shoot an incoming bolt to destroy the entire volley and reclaim one round. Look for an amber flash before an enemy fires.'],
    ['swap','Reversal  /  Room 18','Send the intercepted bolt back at its attacker. Keeper seals can still block it. Both defensive abilities start unlocked in Arcade, Survival and Daily.']
  ]]
]

export function cleared(p) {
  let n=0
  while (n<36 && p[40+n]) n++
  return n
}
export const padded = n => String(n).padStart(2,'0')
export const number = n => n.toLocaleString('en-US')
export const originLabel = s => s[1] === 0 ? 'Chamber '+padded(s[2]+1) : modes[s[1]]+'  /  '+(s[3]+1)+(counts[s[1]] ? ' of '+counts[s[1]] : '')
const sum = (p,a,b) => p.slice(a,b).reduce((n,v)=>n+v,0)
const cups = p => p.slice(76,112).reduce((n,v)=>n+(v&1),0)
const key = (action, id=0) => 'data-act="'+action+'" data-id="'+id+'"'
const button = (action,text,glyph='',id=0,style='outline',disabled=false) =>
  `<button class="${style}" ${key(action,id)} ${disabled ? 'disabled' : ''}>${glyph ? icon(glyph) : ''}${text}</button>`
const small = (action,label,glyph,id=0,disabled=false) =>
  `<button class="square" title="${label}" aria-label="${label}" ${key(action,id)} ${disabled ? 'disabled' : ''}>${icon(glyph)}</button>`
const stars = n => `<span class="stars" aria-label="${n} of 3 stars">${[1,2,3].map(i=>icon('star',i<=n?'earned':'')).join('')}</span>`
const cash = (p) => `<div class="ichor">${icon('drop')}${number(p[2])} <span>Ichor</span></div>`
function tabs(names, current) {
  return `<div class="tabs">${names.map((name,i)=>`<button ${key('page',i)} aria-pressed="${i === current}">${name}</button>`).join('')}</div>`
}
const frame = (title, sub, body, aside='', className='') =>
  `<section class="menu-panel ${className}">
    <div class="menu-heading">${small('back','Back','back')}<div><span class="micro">${sub}</span><h1>${title}</h1></div>${aside}</div>
    ${body}
  </section>`

function lobby(g) {
  const p=g.profile, n=cleared(p), room = Math.min(n,35)
  const stats = ['','Best  '+number(p[7]),p[5]+' waves',p[4]===g.status[48] ? 'Best  '+number(p[9]) : 'UTC']
  const sub = n===36 ? 'Play finale' : p[39]>=512 ? 'Claim gift' : n ? 'Continue campaign' : 'Start campaign'
  return `<section class="lobby">
    <a class="home-link micro" href="../">${icon('back')} Back to site</a>
    <div class="wordmark"><img width="1012" height="232" src="../assets/wordmark.svg" alt="Veinshot"></div>
    <div class="campaign-line">
      <button class="primary-run" ${key('resume')}>
        ${icon('play')}<span><b>${sub}</b><span class="micro">${padded(room+1)} &nbsp;/&nbsp; ${g.label(0,room)}</span></span>
      </button>
      <button ${key('open',S.map)} title="Choose a chamber">${icon('map')}<span>Rooms</span><small>${n} / 36</small></button>
    </div>
    <div class="mode-list">${modes.slice(1).map((name,j)=>{
      const i=j+1
      return `<button ${key('series',i)}>${icon(modeIcons[i])}<span><b>${name}</b><small>${modesInfo[i]}</small></span><span class="micro">${stats[i]}</span>${icon('next')}</button>`
    }).join('')}</div>
    <div class="quick-list">
      ${button('open','Armory','armory',S.armory,'quick')}
      ${button('open','Awards','trophy',S.trophies,'quick')}
      ${button('open','Settings','settings',S.settings,'quick')}
      ${button('open','Guide','guide',S.help,'quick')}
    </div>
  </section>`
}

const giftIcons=['reload','armory','drop','focus','swap','clock','cross','bolt','star','heart','target']

function gifts(g) {
  const s=g.status
  const oath=s[46]?g.label(16,1400+s[46]):'No oath'
  const sub=g.label(16,s[47])+' &nbsp; / &nbsp; '+oath
  return frame('Run gifts',sub,`
    <div class="carried">${giftIcons.slice(0,8).map((name,i)=>`
      <div class="${s[52+i]?'active':''}">${icon(name)}
        <div><b>${g.label(10,i)} &nbsp; ×${s[52+i]}</b><p>${g.label(11,i)}</p></div>
      </div>`).join('')}</div>
    <p class="subtext">Choose one gift after each room. Effects stack for the rest of this run.</p>
    <div class="row-buttons">${button('back','Back to pause','back')}</div>`,'','gifts-panel')
}

function pause(g) {
  const s=g.status, p=g.profile
  if (s[30]===1) return gifts(g)
  const count=s.slice(52,60).reduce((n,v)=>n+v,0)
  return frame('Paused',originLabel(s),`
    <div class="pause-sub"><h2>${g.label(0,s[2])}</h2><p>${s[64]?g.label(26,s[64]):g.label(1,s[2])}</p>
      ${s[1]===0 && !s[64] ? `<p class="dare ${dared(p,s[2])?'met':''}">${icon(dared(p,s[2])?'check':'target')} ${dared(p,s[2])?'Dare met':'Dare'} &nbsp;/&nbsp; ${g.label(25,s[2])}</p>`:''}
      <div class="pause-stats"><span>${s[22]} / ${s[27]} shots</span><span>${number(s[9])} points</span>${s[25] ? icon('trophy') : ''}</div>
      <button class="gift-button" ${key('page',1)}>${g.label(16,s[47])} &nbsp; / &nbsp; ${count} run gift${count===1?'':'s'} ${icon('next')}</button>
    </div>
    <div class="pause-buttons">
      ${button('back','Resume','play',0,'btn')}
      ${button('retry',s[64] ? 'Skip lesson' : s[1] ? 'Restart run' : 'Retry room','reload')}
      ${button('open',s[1]===3 ? 'Fixed gear' : 'Armory','armory',S.armory,'outline',s[1]===3)}
      ${button('open','Settings','settings',S.settings)}
      ${button('open','How to play','guide',S.help)}
      ${button('home','Main menu','back')}
    </div>
    <p class="subtext">${s[1]===0 && s[2]===cleared(p)?'Your next visit starts at the beginning of this room. Earned gifts and earlier points are safe.':'Leaving ends this run. Your permanent unlocks are safe.'}</p>`,cash(p),'pause-panel')
}
function map(g) {
  const page=g.status[30], p=g.profile, n=cleared(p)
  return frame(g.label(2,page),'District '+padded(page+1)+' / 06',`
    <div class="page-nav">
      ${small('page','Previous district','prev',(page+5)%6)}<p>${g.label(3,page)}</p>${small('page','Next district','next',(page+1)%6)}
    </div>
    <div class="rooms">${Array.from({length:6},(_,i)=>{
      const id=page*6+i
      return `<button class="room ${id===n?'new':''}" ${key('begin',id)} ${id>n?'disabled':''}>
        <span class="num">${padded(id+1)}</span>
        <span><b>${g.label(0,id)}</b><small>${i===5?'Keeper':'Par '+g.label(19,id)} ${p[id+76]&1?icon('trophy'):''}${dared(p,id)?icon('target'):''}</small></span>
        ${id>n?icon('lock'):p[40+id]?stars(p[40+id]):icon('play')}
      </button>`
    }).join('')}</div>
    <div class="district-dots">${Array.from({length:6},(_,i)=>`<button ${key('page',i)} aria-label="${g.label(2,i)}" aria-pressed="${i===page}">${padded(i+1)}</button>`).join('')}</div>`,
    `<div class="ichor gold">${icon('star')}${sum(p,40,76)} / 108</div>`,'map-panel')
}

function armory(g) {
  const p=g.profile, id=g.status[30]
  const free=cleared(p)>=Number(g.label(9,id)), rank=p[10+id], price=rank ? 9:5
  const on=id===p[1]
  return frame('Armory','Weapon '+padded(id+1)+' / 08',`
    <div class="weapon-nav">
      ${small('page','Previous weapon','prev',(id+7)%8)}
      <div class="weapon-art"><img src="../assets/previews/weapon-${id}.webp" width="920" height="430" alt="${g.label(4,id)}"></div>
      ${small('page','Next weapon','next',(id+1)%8)}
    </div>
    <h2>${g.label(4,id)} <span class="micro">${g.label(5,id)} &nbsp;/&nbsp; ${g.label(18,id)} rounds</span></h2>
    <p class="description">${g.label(6,id)}</p>
    <div class="ranks">${[0,1].map(i=>`<div class="${rank>i?'paid':''}">${icon(rank>i?'check':'bolt')}<span>${g.label(i+7,id)}</span></div>`).join('')}</div>
    <div class="row-buttons">
    ${free ? button('equip',on?'Equipped':'Equip',on?'check':'armory',id,'btn',on)+
      button('buy',rank===2?'Max rank':'Upgrade · '+price+' ichor','drop',id,'outline',rank===2||p[2]<price)
      : `<p class="locked">${icon('lock')} Clear room ${g.label(9,id)} to unlock</p>`}
    </div>`,cash(p),'armory-panel')
}

function settings(g) {
  const page=g.status[30], p=g.profile
  const tips = ['New runs use these settings. Start from Rooms to change a saved campaign’s difficulty or oath. Oaths add 50% score.',
    'For seated play, choose Seated and Room scale. Every chamber can be solved without moving.',
    'Reduced motion stills decorative effects. Moving hazards stay active.',
    'Sound controls the master volume. Every cue also has a light or a shape.']
  return frame('Settings','Preferences',tabs(groups.map(q=>q[0]),page)+`
    <div class="settings-list">${groups[page][1].map(k=>{
      const label=g.label(15,k)
      return `<label><span>${label}</span><select aria-label="${label}" data-option="${k}">
        ${Array.from({length:+g.label(17,k)},(_,j)=>`<option value="${j}" ${j===optionAt(p,k)?'selected':''}>${g.label(16,k*100+j)}</option>`).join('')}
      </select></label>`
    }).join('')}</div>
    <p class="subtext">${tips[page]}</p>
    ${page===3 ? `<div class="row-buttons saves">${button('export','Export save','download')}${button('import','Import save','upload',0,'outline',g.status[31]!==S.lobby)}</div>
      <p class="subtext">Import from the main menu. Saves stay in this browser.</p>` : ''}`,'','settings-panel')
}
function achievements(g) {
  const page=g.status[30], p=g.profile
  const total = p[3].toString(2).split('1').length-1
  return frame('Achievements',total+' / 16 unlocked',tabs(['01–04','05–08','09–12','13–16'],page)+`
    <div class="badge-list">${[0,1,2,3].map(j=>{
      const id=page*4+j, earned=p[3] & (1<<id)
      return `<div class="${earned?'earned':''}">${icon(earned?'trophy':'lock')}<span><b>${g.label(12,id)}</b><small>${g.label(13,id)}</small></span></div>`
    }).join('')}</div>
    <div class="totals"><span>${icon('star')}${sum(p,40,76)} / 108 stars</span><span>${icon('trophy')}${cups(p)} / 36 chalices</span><span>${icon('target')}${g.status[71]} / 36 dares</span></div>`,
    cash(p),'awards-panel')
}

function guide(g) {
  const page=g.status[30]
  return frame('Field guide','How to play',tabs(help.map(x=>x[0]),page)+`
    <div class="chapters">${help[page][1].map(([glyph,t,b])=>`<div>${icon(glyph)}<div><h2>${t}</h2><p>${b}</p></div></div>`).join('')}</div>
    ${g.status[31]===S.lobby ? `<div class="row-buttons">${button('practice','Play the lesson','target')}</div>`:''}`,'','guide-panel')
}

export function scoreText(g) {
  const s=g.status,mode=s[1],day=g.profile[4]
  const date=mode===3?' · '+new Date(day*86400000).toISOString().slice(0,10)+' UTC':''
  const url=new URL('./',location.href)
  url.searchParams.set('go',['campaign','arcade','survival','daily'][mode])
  const room=g.label(0,s[2])
  const outcome=s[0]===S.lost?'Fell at '+room:'Cleared '+room+' '+('★'.repeat(s[20]))
  const stage=mode===2?'Wave '+(s[3]+1):mode===0?'Chamber '+padded(s[2]+1):'Room '+(s[3]+1)+'/'+counts[mode]
  const oath=s[46]?' · '+g.label(16,1400+s[46]):''
  const play=mode===3?'Play today’s draw':'Play'
  return ['VEINSHOT · '+modes[mode]+date,number(s[9])+' pts · '+g.label(16,s[47])+oath,
    stage+' · '+outcome+' · '+g.label(4,s[8]),play+' '+url.href].join('\n')
}

function result(g) {
  const s=g.status
  const win=s[0]!==S.lost, cleared=s[0]===S.won
  const title=cleared?(s[41]?'Keeper slain':'Room cleared'):win?(s[1]===0?'Last rites':'Run complete'):(s[26]?'Time ran out':'Bled dry')
  const score=s[9]-s[39]
  const accuracy=s[22] ? Math.min(100,Math.floor(s[21]*100/s[22])) : 0
  let bonus = []
  if (s[36]) bonus.push(g.label(12,s[36]-1))
  if (s[25]) bonus.push('Chalice')
  if (s[24]) bonus.push('+'+s[24]+' ichor')
  if (win && s[63]) {
    const unlock=g.label(23,s[2])
    if (unlock) bonus.push(...unlock.split('  /  '))
  }
  return `<section class="result-panel">
    <div class="copy-score">${small('copy','Copy score and play link','copy')}</div>
    <p class="micro">${originLabel(s)} &nbsp; / &nbsp; ${g.label(0,s[2])}</p>
    <h1>${title}</h1>
    ${cleared && s[41]?`<p class="epitaph">${g.label(24,s[2])}</p>`:''}
    ${win ? stars(s[20]) : ''}
    <div class="result-stats">
      <div><b>${number(score)}</b>Room score</div>
      <div class="${s[22]<=s[27]?'good':''}"><b>${s[22]}<small> / ${s[27]}</small></b>Shots / par</div>
      <div class="${accuracy>=85 && !s[44]?'good':''}"><b>${accuracy}%</b>Accuracy</div>
      <div><b>${number(s[9])}</b>Run score</div>
    </div>
    ${win && s[1]===0?`<p class="dare ${s[66]?'met':''}">${icon(s[66]?'check':'target')} ${s[67]?'Dare met  +2 ichor':s[66]?'Dare met':dared(g.profile,s[2])?'Dare already met':'Next time'} &nbsp;/&nbsp; ${g.label(25,s[2])}</p>`:''}
    ${bonus.length?`<div class="bonus">${bonus.map(t=>'<span>'+t+'</span>').join('')}</div>`:''}
    ${cleared ? `<h2>Choose a gift to continue</h2>
      <div class="gifts">${[0,1,2].map(i=>{
        const id=s[32+i]
        const glyph=giftIcons[id]
        return `<button ${key('next',i)}>${icon(glyph)}<span><b>${g.label(10,id)}</b><small>${g.label(11,id)}</small></span>${icon('next')}</button>`
      }).join('')}</div>` :
      `<p class="ending">${win?(s[1]===0?'Saint Vey is silent. No refunds.':'The city owes you a drink.') : g.label(14,s[35])}</p>`
    }
    <div class="row-buttons">
      ${button('retry',s[1]===0?'Retry room':win&&!cleared?'Play again':'Restart run','reload',0,cleared?'link':'btn')}
      ${s[1]===3?'':button('open','Armory','armory',S.armory,'link',!win)}
      ${button('home','Main menu','back',0,'link')}
    </div>
  </section>`
}

const pages = { [S.lobby]:lobby,[S.pause]:pause,[S.map]:map,[S.armory]:armory,[S.settings]:settings,
  [S.won]:result,[S.finished]:result,[S.lost]:result,[S.help]:guide,[S.trophies]:achievements }
export function drawMenu(game) {
  return pages[game.status[0]](game)
}
export function setFullscreenIcon(button) {
  const open=!!document.fullscreenElement
  button.innerHTML=icon(open?'exit':'full')
  button.title=(open?'Exit':'Enter')+' fullscreen (F)'
  button.setAttribute('aria-label',button.title)
}
