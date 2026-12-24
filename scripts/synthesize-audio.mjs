// Nine effects written as code: seeded noise, resonators and envelopes. No
// samples, services or licences are involved, and every run gives the same take.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from './build.mjs'

const RATE=44100, TAU=Math.PI*2
function take(seconds,seed,paint) {
  let s=seed>>>0
  const noise=()=>{ s=(s+0x6d2b79f5)>>>0; let t=Math.imul(s^s>>>15,1|s); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/2147483648-1 }
  const out=new Float32Array(Math.round(seconds*RATE))
  paint(out,noise)
  // Gentle saturation, then a fixed peak so the in-game levels mean something.
  let peak=0
  for (let i=0;i<out.length;i++) { out[i]=Math.tanh(out[i]*1.3); peak=Math.max(peak,Math.abs(out[i])) }
  const tail=Math.round(0.02*RATE)
  for (let i=0;i<out.length;i++) out[i]*=0.89/peak*Math.min(1,(out.length-i)/tail)
  return out
}
// A two-pole band-pass over a source, with a centre that may sweep.
const band=(freq,q)=>{ let a=0,b=0; return (x,t)=>{ const f=2*Math.sin(Math.PI*Math.min(9000,freq(t))/RATE); a+=f*b; b+=f*(x-a-b/q); return b } }
const low=freq=>{ let y=0; return (x,t)=>y+=(1-Math.exp(-TAU*freq(t)/RATE))*(x-y) }
const add=(out,at,seconds,voice)=>{ const from=Math.round(at*RATE); for (let i=0;i<seconds*RATE && from+i<out.length;i++) out[from+i]+=voice(i/RATE) }
const sweep=(from,to,speed)=>{ let phase=0; return t=>{ phase+=TAU*(to+(from-to)*Math.exp(-t*speed))/RATE; return Math.sin(phase) } }
const strike=(out,at,parts)=>{ for (const [f,g,d] of parts) add(out,at,Math.min(3,7/d),t=>g*Math.sin(TAU*f*t)*Math.exp(-d*t)*Math.min(1,t*3000)) }

const sounds={
  // Hornet: a dry pneumatic snap with a wasp of a tail.
  dart:take(0.24,11,(o,n)=>{
    const snap=band(t=>3900-9000*t,2.2),body=band(()=>760,3)
    add(o,0,0.2,t=>{const x=n();return snap(x,t)*2.1*Math.exp(-62*t)+body(x,t)*1.2*Math.exp(-38*t)})
    const buzz=sweep(420,190,26); add(o,0.004,0.18,t=>Math.sign(buzz(t))*0.24*Math.exp(-30*t))
  }),
  // Censer: a mortar. Chest first, crack second, a long roll after it.
  thump:take(1.5,12,(o,n)=>{
    const sub=sweep(118,34,9),roll=low(t=>520*Math.exp(-2*t)+70),crack=band(t=>1300-900*t,0.9)
    add(o,0,1.3,t=>sub(t)*1.5*Math.exp(-3.6*t))
    add(o,0,1.5,t=>{const x=n();return roll(x,t)*2.6*Math.exp(-3.1*t)+crack(x,t)*1.5*Math.exp(-34*t)})
    strike(o,0.012,[[212,0.24,9],[347,0.16,13]])
  }),
  // Penance: the charge lets go along the barrel, then the blade rings.
  lance:take(1.1,13,(o,n)=>{
    const air=band(t=>5200*Math.exp(-7*t)+260,1.4),fall=sweep(1700,92,13)
    add(o,0,0.8,t=>air(n(),t)*2.4*Math.exp(-6.5*t)*Math.min(1,t*500))
    add(o,0,0.7,t=>fall(t)*0.85*Math.exp(-6*t))
    strike(o,0.03,[[1187,0.17,4.4],[1904,0.12,5.8],[3121,0.08,8]])
  }),
  // Afterlife: a pistol that inhales. The reversed swell is the echo's promise.
  revenant:take(0.86,14,(o,n)=>{
    const hit=band(t=>1500-1800*t,1.1),ghost=band(t=>420+1500*t,5)
    add(o,0,0.3,t=>hit(n(),t)*2.2*Math.exp(-27*t))
    const thud=sweep(190,58,22); add(o,0,0.4,t=>thud(t)*Math.exp(-12*t))
    add(o,0.16,0.62,t=>ghost(n(),t)*1.3*Math.pow(t/0.62,2.3))
  }),
  // A charge pushed home: glass into brass, a latch, a small wet settle.
  seat:take(0.42,15,(o,n)=>{
    strike(o,0,[[2310,0.2,42],[3720,0.13,55],[930,0.2,38]])
    strike(o,0.085,[[640,0.5,46],[1490,0.36,60],[2870,0.16,80]])
    const click=band(()=>2400,1.3); add(o,0.085,0.06,t=>click(n(),t)*1.7*Math.exp(-120*t))
    const wet=band(t=>330+260*t,6); add(o,0.12,0.24,t=>wet(n(),t)*0.8*Math.exp(-15*t))
  }),
  dry:take(0.13,16,(o,n)=>{
    const click=band(()=>3100,2); add(o,0,0.05,t=>click(n(),t)*2*Math.exp(-190*t))
    strike(o,0.002,[[1240,0.34,95],[2080,0.24,120]])
    add(o,0.052,0.05,t=>click(n(),t)*0.8*Math.exp(-240*t))
  }),
  // Leather, then the weight of a different gun landing in the glove.
  draw:take(0.4,17,(o,n)=>{
    const hide=band(t=>900+2600*t,1.6); add(o,0,0.22,t=>hide(n(),t)*0.8*Math.sin(Math.PI*Math.min(1,t/0.22)))
    strike(o,0.2,[[410,0.36,34],[1130,0.26,46],[1960,0.14,60]])
    const thud=sweep(150,70,30); add(o,0.2,0.18,t=>thud(t)*0.6*Math.exp(-24*t))
  }),
  // A Keeper draws breath. Rises for 0.8 s and stops dead as the volley leaves.
  dread:take(0.86,18,(o,n)=>{
    const air=band(t=>260+1700*(t/0.86)**2,4); add(o,0,0.86,t=>air(n(),t)*1.5*(t/0.86)**1.6)
    let a=0,b=0; add(o,0,0.86,t=>{const f=88*Math.pow(2,t/0.86*1.5);a+=TAU*f/RATE;b+=TAU*f*1.498/RATE;return (Math.sin(a)+0.6*Math.sin(b))*0.4*(t/0.86)**1.2})
  }),
  // A struck wine glass for a clean bank shot.
  chime:take(1.25,19,(o,n)=>{
    strike(o,0,[[1318.5,0.5,3.6],[2637.6,0.24,5],[3955,0.13,7.6],[5320,0.07,11],[1322.1,0.3,3.4]])
    const tick=band(()=>6200,1.5); add(o,0,0.02,t=>tick(n(),t)*0.7*Math.exp(-300*t))
  }),
}

function wav(data) {
  const b=Buffer.alloc(44+data.length*2)
  b.write('RIFF',0);b.writeUInt32LE(36+data.length*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22)
  b.writeUInt32LE(RATE,24);b.writeUInt32LE(RATE*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(data.length*2,40)
  data.forEach((x,i)=>b.writeInt16LE(Math.round(Math.max(-1,Math.min(1,x))*32767),44+i*2))
  return b
}
const out=join(root,'assets/audio'),dir=mkdtempSync(join(tmpdir(),'veinshot-audio-'))
mkdirSync(out,{recursive:true})
try {
  for (const [name,data] of Object.entries(sounds)) {
    writeFileSync(join(dir,name+'.wav'),wav(data))
    execFileSync('ffmpeg',['-loglevel','error','-y','-i',join(dir,name+'.wav'),'-ac','1','-ar','32000','-codec:a','libmp3lame',
      '-b:a','96k','-map_metadata','-1',join(out,name+'.mp3')],{stdio:'inherit'})
    console.log(name,(data.length/RATE).toFixed(2)+' s')
  }
} finally { rmSync(dir,{recursive:true,force:true}) }
