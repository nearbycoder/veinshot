// Headless frame times include WASM, tracking, gameplay, world transforms,
// both-eye culling, draw list creation and the HUD read. There is no GPU here.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { cpus } from 'node:os'
import { bin } from './build.mjs'
import { GameBridge, flatInput, Action as A } from '../dist/lib/bridge.js'
import * as a from '../dist/xr/host/abi.js'

export function emulatedFrame(input,frame,stereo=true) {
  const t=frame/90, point={u:0.5+Math.sin(t*1.65)*0.34,v:0.5+Math.cos(t*2.27)*0.27,down:false}
  flatInput(input,16/9,point,t,1/90)
  if (!stereo) return
  input[a.IN_MODE]=a.MODE_VR
  input[a.IN_DEVICE]=a.DEVICE_QUEST
  input[a.IN_REFRESH_HZ]=90
  input[a.IN_VIEW_COUNT]=2
  input[a.IN_HEAD+3]=0
  input[a.IN_HEAD+6]=1
  const left=a.IN_VIEWS, right=left+a.VIEW_STRIDE
  input[left+5]=input[left+10]=1
  input[left+6]=input[left+9]=input[left+14]=0
  input[left+16]=input[left+21]=0.965
  input[left+13]=-1.55
  input.copyWithin(right,left,right)
  input[left+12]=0.032
  input[right+12]=-0.032
  const hand=a.IN_HANDS+a.HAND_STRIDE
  for (const offset of [a.HAND_AIM,a.HAND_GRIP]) {
    input[hand+offset]=.2
    input[hand+offset+1]=1.25
    input[hand+offset+2]=-.4
  }
}
function percentile(times,p) { return times[Math.floor((times.length-1)*p)].toFixed(3) }
async function bench() {
  const wasm=readFileSync(join(bin,'veinshot.wasm'))
  console.log(cpus()[0].model,process.version)
  for (const vr of [false,true]) {
    const game=await GameBridge.create(wasm)
    const profile=game.profile.slice()
    profile.fill(3,40,76)
    game.load(profile)
    const samples=[], changes=[], {x}=game
    let draws=0,tris=0,entities=0,inst=0,total=0,stable=0
    const round=Number(process.env.BENCH_FRAMES||100)
    for (let pass=0;pass<2;pass++) {
      for (let id=0;id<36;id++) {
        game.action(A.home)
        game.action(A.begin,id)
        for (let i=0;i<(pass?round:22);i++) {
          emulatedFrame(x.input,total++,vr)
          const start=performance.now()
          game.frame()
          if (pass) (i===0?changes:samples).push(performance.now()-start)
          draws=Math.max(draws,x.out[a.OUT_DRAWS])
          tris=Math.max(tris,x.out[a.OUT_TRIANGLES])
          inst=Math.max(inst,x.out[a.OUT_INSTANCES])
          entities=Math.max(entities,x.out[a.OUT_ENTITIES])
        }
      }
      if (!pass) stable=x.buffer.byteLength
    }
    samples.sort((x,y)=>x-y)
    changes.sort((x,y)=>x-y)
    console.log(vr?'Stereo':'Flat',samples.length,'live frames')
    console.log('frame p50, p95, p99 (ms)',...[.50,.95,.99].map(q=>percentile(samples,q)))
    console.log('room build p95 (ms)',percentile(changes,.95))
    console.log('peak entities, instances, draws, triangles',entities,inst,draws,tris)
    console.log('WASM memory after warmup and tour (MiB)',stable/1048576,x.buffer.byteLength/1048576)
    if (samples.some(n=>!Number.isFinite(n))||!inst||!draws||!tris) throw Error('Invalid benchmark')
    x.e.bxr_free(x.h)
  }
}
if (process.argv[1]===new URL(import.meta.url).pathname) await bench()
