// The trailer replays real inputs. Shots, chains, debris and sound positions
// all come from Blood. --check exercises the edit without writing a video.
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {mkdirSync,rmSync,statSync} from 'node:fs'
import {Trace,compile,out} from '../native/check.mjs'
import {flatInput,Action as A,State as S} from '../dist/lib/bridge.js'
import * as abi from '../dist/xr/host/abi.js'
import {headset,smooth} from './headset.mjs'
import {root} from './build.mjs'

const fps=30, width=2304, height=1296
const scratch=join(out,'play.rgba'), mix=join(out,'mix.f32')
const film=join(root,'assets/trailer.mp4')
const fixed={x:0,y:1.55,z:0,pitch:.096,tanY:.456}
const dolly=(from,to)=>t=>Object.fromEntries(Object.keys(from).map(key=>[key,from[key]+(to[key]-from[key])*t]))
const intro=dolly({x:-.46,y:1.04,z:.58,pitch:.249,tanY:.487},{x:0,y:1.55,z:-.1,pitch:.095,tanY:.405})
const glide=dolly({x:.35,y:1.42,z:0,pitch:.085,tanY:.489},{x:-.29,y:1.69,z:-.36,pitch:.116,tanY:.417})
const vault=dolly({x:-.18,y:1.63,z:.1,pitch:.16,tanY:.45},{x:.22,y:1.68,z:-.87,pitch:.17,tanY:.347})
const boss=dolly({x:-.53,y:1.52,z:-.09,pitch:.146,tanY:.44},{x:.22,y:1.71,z:-.91,pitch:.114,tanY:.34})
const final=dolly({x:.27,y:1.59,z:-.32,pitch:.14,tanY:.4},{x:-.12,y:1.72,z:-1.59,pitch:.18,tanY:.297})
// Each cue is a frame, x, y, positive depth in metres, and trigger duration.
// A held weight uses the same path as its cursor.
const scenes=[
  {room:0,frames:95,camera:intro,from:59,cues:[[0,-3.9,1.124,8],[65,-2.15,1.88,6.5,2],[84,0,3.13,7.3,2],[94,2.15,1.88,6.5]]},
  {room:1,gun:2,frames:65,camera:glide,cues:[[0,-.78,1.27,6.8],[15,-2.25,2.45,7.5,2],[39,2.25,2.45,7.5,2],[57,0,1.12,6.4,2]]},
  {room:2,frames:83,cues:[[0,-.31,2.46,7],[10,-3.05,1.31,6.8,2],[26,3.05,1.31,6.8,2],[47,1.35,2.31,8.9,2],[61,0,3.4,8.9,2],[75,-1.35,2.31,8.9,2]]},
  {room:0,frames:112,lead:66,vr:true,shots:[-60,-50,-40,-30,-20,-10,66,83,100],grab:[21,46],
    look:[[0,-.4],[40,-.36],[62,-.13]],
    gunhand:[[-66,.17,1.29,-.42,0,5,8],[0,.17,1.29,-.42,.6,2.2,8],[46,.15,1.31,-.42,.5,2,8],[62,.16,1.3,-.44,-2.15,1.88,6.5],[69,.16,1.3,-.44,-2.15,1.88,6.5],[80,.16,1.3,-.44,0,3.13,7.3],[86,.16,1.3,-.44,0,3.13,7.3],[97,.16,1.3,-.44,2.15,1.88,6.5]],
    free:[[0,-.3,1.2,-.42,-.3,1.2,4],[16,-.6,1.03,-.5,-.6,.8,4],[23,-.6,1.03,-.5,-.6,.8,4],[43,.12,1.31,-.47,.4,1.4,4],[48,.12,1.31,-.47,.4,1.4,4],[62,-.27,1.17,-.43,-.2,1.2,4]]},
  {room:7,gun:7,frames:103,camera:glide,cues:[[0,-.47,2.28,5.8],[13,-2.35,1.25,5.8,47],[18,-2.35,1.25,5.8],[36,-.29,1.87,5.8],[53,2.35,1.25,5.8],[62,2.35,1.25,5.8],[76,1.52,2.81,8.5,2],[93,0,3.92,8.5,2]]},
  {room:18,frames:85,cues:[[0,.55,1.94,6.5],[12,-2.7,1.68,6.5],[24,-2.7,1.68,6.5,2],[54,2.7,1.68,6.5,2],[76,0,1.17,6.9,2]]},
  {room:12,gun:3,frames:94,cues:[[0,-2.3,2.5,6.8],[17,0,1.14,6.8,2],[31,-2.7,1.14,6.8,2],[49,2.7,1.14,6.8,2],[68,2.18,3.26,8.7,2],[78,0,3.26,8.7,2],[86,-2.18,3.26,8.7,2]]},
  {room:8,gun:1,frames:74,camera:glide,cues:[[0,1.6,1.54,7.5],[11,2.24,3.75,7.5,2],[34,-2.24,3.75,7.5,2],[54,-2.4,1.05,7.5]]},
  {room:3,gun:4,frames:44,camera:glide,cues:[[0,3.3,2.5,7.5],[12,1.1,1.5,7.5,1],[39,-1.1,1.5,7.5]]},
  {room:14,gun:5,frames:61,lead:78,camera:glide,cues:[[0,-3.1,1.34,7.5],[8,0,2.53,7.5,2],[23,3.19,2.54,7.88,2],[38,3.12,2.77,7.89,2]]},
  {room:5,frames:82,camera:glide,cues:[[0,0,2.59,9.2],[9,2.57,2.71,8.4,2],[23,-2.49,2.1,8.4,2],[39,0,2.59,9.21,19]]},
  {room:11,frames:34,camera:vault,from:50},
  {room:17,frames:43,camera:boss,from:50},
  {room:23,frames:34,camera:vault,from:50},
  {room:29,frames:39,camera:boss,from:50},
  {room:35,frames:86,gun:6,camera:final,from:24,cues:[[0,0,2.98,8.5],[24,1.16,3.74,8.57,44],[57,2.45,3.51,8.57],[70,2.45,3.51,8.57],[80,0,2.62,9.21]]},
  {room:0,frames:92,camera:glide,from:100,end:true},
]
const total=scenes.reduce((n,s)=>n+s.frames,0)
const point=(cues,k,camera)=>{
  let before=cues[0],after=cues.at(-1)
  let down=false
  for(const q of cues){
    if(k>=q[0] && k<q[0]+(q[4]||0)) down=true
    if(k<q[0]) { after=q; break }
    before=q
  }
  const f=smooth((k-before[0])/Math.max(1,after[0]-before[0]))
  const at=i=>before[i]+f*(after[i]-before[i])
  const x=at(1)-camera.x,y=at(2)-camera.y,z=at(3)+camera.z
  const c=Math.cos(camera.pitch),s=Math.sin(camera.pitch),depth=z*c+y*s
  return {u:.5+.5*x/(depth*camera.tanY*16/9),v:.5-.5*(y*c-z*s)/(depth*camera.tanY),down}
}
async function record(check=false) {
  const t=await Trace.open()
  t.load(p=>{p.fill(0,76,112);p[28]=9;p[29]=0})
  let index=0
  for (const scene of scenes) {
    t.command(A.home)
    t.command(A.open,S.armory)
    t.command(A.equip,scene.gun||0)
    t.command(A.back)
    t.command(A.begin,scene.room)
    let work=[],grab=0
    // A new room fades up from black. Let that pass unseen, so cuts stay sharp.
    for (let k=-(scene.lead??(index?16:0));k<0;k++) {
      if (scene.vr) headset(t.input,scene,k,(index+k)/fps,1/fps)
      else flatInput(t.input,16/9,{...point(scene.cues||[[0,0,2.6,8]],0,scene.camera?scene.camera(0):fixed),down:false},(index+k)/fps,1/fps,false,scene.camera?scene.camera(0):fixed)
      t.frame(0)
    }
    for (let k=0;k<scene.frames;k++) {
      const camera=scene.camera?scene.camera(k/scene.frames):fixed
      const hand=point(scene.cues||[[0,0,2.6,8]],k,camera)
      if (scene.vr) headset(t.input,scene,k,index/fps,1/fps)
      else flatInput(t.input,16/9,hand,index/fps,1/fps,false,camera)
      if (k<(scene.from||0)) t.input.fill(0,abi.IN_HANDS,abi.IN_POINTERS)
      t.frame(++index)
      const {x,status:s}=t.game
      for(let n=0;n<x.out[abi.OUT_EVENTS];n++) {
        const offset=n*abi.EVENT_STRIDE
        if (x.events[offset]===abi.EVENT_SOUND) work.push(x.events[offset+1])
      }
      if (s[45]!==999) grab++
      if (![S.play,S.won,S.finished].includes(s[0])) throw Error('Could not play room '+scene.room)
    }
    const s=t.game.status
    console.log(String(scene.room+1).padStart(2,'0'),(index/fps).toFixed(2)+'s',s[21]+'/'+s[22]+' hits',
      s[43]+' banks',s[11]+'/'+s[12]+' remain',grab?'held '+grab:'',work.join(','))
  }
  if (!check) t.run(width,height,scratch)
}

function encode(){
  const duration=total/fps,end=duration-scenes.at(-1).frames/fps
  if (statSync(scratch).size!==total*width*height*4 || statSync(mix).size!==total*1600*8) throw Error('Recording length mismatch')
  mkdirSync(join(root,'assets'),{recursive:true})
  const caption=(text,start,stop,y)=>'drawtext=fontfile=assets/fonts/anton.woff2:text='+text+
    ':fontcolor=0xfff4e4:fontsize=47:shadowx=1:shadowy=3:shadowcolor=0x16060c@0.8:x=70:y='+y+
    ":alpha='min(1,min((t-"+start+")*5,("+stop+"-t)*6))':enable='between(t,"+start+','+stop+")'"
  const filters=[
    '[0:v]vflip,scale=1536:864:flags=lanczos,setsar=1,format=yuv444p,fade=t=in:d=0.75',
    'vignette=angle=0.47:eval=init',
    "drawbox=x=48:y=707:w=6:h=58:color=0xff2039:t=fill:enable='between(t,0.5,2.1)+between(t,8.5,11.3)+between(t,12.1,14.9)+between(t,15.7,17.7)+between(t,28.6,31.9)'",
    caption('THE BLOOD TITHE ENDS TONIGHT',.5,2.1,711),
    caption('LOAD IT BY HAND IN VR',8.5,11.3,711),
    caption('MOVE THE MACHINERY',12.1,14.9,711),
    caption('BANK THE IMPOSSIBLE SHOT',15.7,17.7,711),
    caption('SIX KEEPERS. ONE CITY.',28.6,31.9,711),
    "drawbox=color=0x08060a@0.89:t=fill:enable='gte(t,"+end+")'[scene]",
  ].join(',')
  const logo="[2:v]format=rgba,scale=820:-2[title];[scene][title]overlay=x=(main_w-overlay_w)/2:y=(main_h-overlay_h)/2-37:enable='gte(t,"+end+")',"+
     "drawtext=fontfile=assets/fonts/barlow-condensed.woff2:text=PLAY FREE  /  WEBXR  +  DESKTOP  +  MOBILE:fontsize=34:fontcolor=0xff2b41:x=(w-tw)/2:y=h/2+99:enable='gte(t,"+end+")',"+
     'fade=t=out:st='+(duration-.42)+':d=0.42,format=yuv420p[v]'
  // Mix only the recorded game sound and the included original Sound take.
  const sound='[1:a]volume=0.87[fx];[3:a]aresample=48000,atrim=duration='+duration+',volume=0.83[m];'+
    '[fx][m]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.91:latency=1,afade=t=out:st='+(duration-1.6)+':d=1.5[a]'
  execFileSync('ffmpeg',['-loglevel','warning','-y','-f','rawvideo','-pix_fmt','rgba','-s',width+'x'+height,
    '-r',String(fps),'-i',scratch,'-f','f32le','-ar','48000','-ac','2','-i',mix,
    '-i','assets/wordmark.svg','-i','assets/audio/lament.mp3','-filter_complex',filters+';'+logo+';'+sound,
    '-map','[v]','-map','[a]','-t',String(duration),'-c:v','libx264','-pix_fmt','yuv420p','-profile:v','high',
    '-crf','21','-maxrate','5M','-bufsize','9M','-preset','medium','-threads','6','-c:a','aac','-b:a','160k',
    '-movflags','+faststart','-metadata','title=Veinshot | Gameplay trailer',film],{cwd:root,stdio:'inherit'})
  execFileSync('ffmpeg',['-v','error','-y','-i',film,'-vf','scale=1280:720:flags=lanczos',
    '-c:v','libvpx-vp9','-row-mt','1','-threads','5','-b:v','0','-crf','33','-cpu-used','4',
    '-c:a','libopus','-b:a','128k',join(root,'assets/trailer.webm')],{cwd:root,stdio:'inherit'})
  console.log('Encoded',duration.toFixed(2)+' seconds',statSync(film).size+' bytes')
}
if(!process.argv.includes('--encode')) {
  await compile()
  await record(process.argv.includes('--check'))
}
if(!process.argv.includes('--check')) {
  encode()
  if(!process.env.KEEP_RECORDING) rmSync(scratch)
}
