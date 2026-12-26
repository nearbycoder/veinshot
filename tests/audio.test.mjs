import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { GameBridge, Action as A, State as S, flatInput } from '../dist/lib/bridge.js'
import { clips } from '../dist/lib/audio.js'
import * as a from '../dist/xr/host/abi.js'

const wasm=readFileSync(new URL('../dist/veinshot.wasm',import.meta.url))
async function chamber(t,room,gun=0) {
  const g=await GameBridge.create(wasm)
  const {x}=g
  t.after(()=>x.e.bxr_free(x.h))
  const p=g.profile.slice()
  p.fill(3,40,76)
  p[1]=gun
  assert.ok(g.load(p))
  g.action(A.begin,room)
  let time=0
  function frame(target) {
    const [u,y,d]=target??[0,1.55,6], c=Math.cos(.099), s=Math.sin(.099)
    const z=(d*c+(y-1.55)*s)*.9
    flatInput(x.input,1.6,{u:.5+u/(1.6*z),v:.5-((y-1.55)*c-d*s)/z,down:!!target},time+=.05,.05)
    g.frame()
    const sounds=[]
    for (let i=0;i<x.out[a.OUT_EVENTS];i++) {
      const offset=i*a.EVENT_STRIDE
      if (x.events[offset]===a.EVENT_SOUND) sounds.push(clips[x.events[offset+1]])
    }
    return sounds
  }
  const rest=n=>{for(let i=0;i<n;i++) frame()}
  return {g,frame,rest}
}

test('the same reflected shot has a panel contact, a hit and one bank call, with no hit on spent glass',async t=>{
  const {g,frame,rest}=await chamber(t,4)
  assert.deepEqual(frame(),['mirror'])
  assert.equal(g.label(14,g.status[73]),'Bank it off the mirror.')
  rest(50)
  assert.deepEqual(frame([2.12,2.12,8.8]),['vesper','switch'])
  rest(12)
  const panel=[-2.74,2.28,6.5]
  assert.deepEqual(frame(panel),['clean','vesper','ricochetlow','crush','break','chime'])
  assert.equal(g.status[43],1)
  for (const ping of ['ricochetmid','ricochethigh']) {
    rest(12)
    assert.deepEqual(frame(panel),['vesper',ping])
  }
  rest(67)
  assert.deepEqual(frame(panel),['vesper','ricochetlow'])
  assert.equal(g.status[43],1)
  rest(12)
  assert.ok(frame([0,3.45,8.5]).includes('cylinder'),'the sixth shot starts a flat reload')
  rest(35)
  assert.ok(frame([-.4,1.16,7]).includes('clear'))
  assert.equal(g.status[0],S.won)
  assert.deepEqual(frame(),[])
})

test('Choir pellets share one contact, chime and hit confirmation',async t=>{
  const {g,frame,rest}=await chamber(t,4,1)
  rest(50)
  const shot=frame([-2.74,2.28,6.5])
  assert.ok(g.status[43]>1)
  for(const clip of ['ricochetlow','chime','crush']) assert.equal(shot.filter(id=>id===clip).length,1)
  assert.equal(shot.includes('clean'),false,'clear takes priority')
  assert.equal(shot.includes('clear'),true)
})

test('reflection music follows layout across modes, with Keeper priority independent of mirror count',async t=>{
  const {g,frame}=await chamber(t,0)
  const rooms=[]
  for(let i=0;i<36;i++) {
    g.action(A.home)
    g.action(A.begin,i)
    frame()
    if(g.status[72]) rooms.push(i)
    assert.equal(g.status[41]>0,i%6===5)
  }
  assert.deepEqual(rooms,[4,16,18,19,20,21,22,23,30,31,32,34,35])
  for (const mode of [1,2,3]) {
    g.action(A.home)
    g.action(A.series,mode)
    frame()
    assert.equal(!!g.status[72],rooms.includes(g.status[2]))
  }
})
