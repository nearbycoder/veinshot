import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {GameBridge, Action as A, State as S, flatInput} from '../dist/lib/bridge.js'
import * as a from '../dist/xr/host/abi.js'
import {emulatedFrame} from '../scripts/bench.mjs'

const wasm=readFileSync(new URL('../dist/veinshot.wasm',import.meta.url))
const full=async ()=>{
  const g=await GameBridge.create(wasm)
  const p=g.profile.slice()
  p.fill(3,40,76)
  p[2]=500
  assert.ok(g.load(p))
  return g
}
const frame=(game,n,vr=false)=>{
  emulatedFrame(game.x.input,n,vr)
  game.frame()
}
test('Blood WASM uses no imports and boots the XR contract at 90 Hz',async ()=>{
  assert.deepEqual(WebAssembly.Module.imports(await WebAssembly.compile(wasm)),[])
  const g=await GameBridge.create(wasm)
  assert.equal(g.x.targetHz,90)
  assert.ok(g.x.wants & a.WANT_VR)
  assert.ok(g.x.wants & a.WANT_HANDS)
  assert.equal(g.status[0],S.lobby)
  assert.equal(g.profile[0],0x56530101)
  assert.equal(g.label(0,0),'The offering')
  assert.equal(g.label(0,35),'Saint Vey')
  assert.equal(new Set(Array.from({length:36},(_,i)=>g.label(0,i))).size,36)
  for (let id=0;id<8;id++) for (let field=4;field<=9;field++) assert.ok(g.label(field,id))
  g.x.e.bxr_free(g.x.h)
})

test('two tours through the level and XR menu renderers keep draws bounded and WASM memory stable',async ()=>{
  const g=await full()
  const {x}=g
  let memory=0
  for (let pass=0;pass<2;pass++) {
    for (let room=0;room<36;room++) {
      g.action(A.home)
      g.action(A.begin,room)
      for (let i=0;i<16;i++) {
        frame(g,i,i>6)
        assert.equal(g.status[2],room)
        assert.equal(g.status[0],S.play)
        assert.equal(g.status[41]>0,room%6===5)
        assert.ok(g.status[11]>0)
        const draws=x.out[a.OUT_DRAWS], instances=x.out[a.OUT_INSTANCES]
        assert.ok(draws>0 && draws<100)
        assert.ok(instances>0 && instances<1700)
        assert.ok(x.out[a.OUT_TRIANGLES]<135000)
        for (let j=0;j<draws*a.DRAW_STRIDE;j+=a.DRAW_STRIDE) {
          assert.ok(x.draws[j+a.DRAW_MESH]<x.out[a.OUT_MESH_COUNT])
          assert.ok(x.draws[j+a.DRAW_MATERIAL]<x.out[a.OUT_MATERIAL_COUNT])
          assert.ok(x.draws[j+a.DRAW_FIRST]+x.draws[j+a.DRAW_COUNT]<=instances)
        }
      }
      g.action(A.pause)
      frame(g,20,true)
      g.action(A.open,S.settings)
      g.action(A.page,1)
      frame(g,21,true)
      g.action(A.back)
      frame(g,22,true)
    }
    if (pass) assert.equal(x.buffer.byteLength,memory)
    memory=x.buffer.byteLength
  }
  x.e.bxr_free(x.h)
})

test('a trigger press produces spatial glass, near gun, and hand-specific haptic events',async ()=>{
  const g=await full()
  g.action(A.begin,1)
  const p={u:.29,v:.47,down:false}
  for (let i=0;i<3;i++) {
    p.down=i===2
    flatInput(g.x.input,1.6,p,i/90,1/90)
    g.frame()
  }
  const {events:u,eventFloats:f,out}=g.x
  const events=Array.from({length:out[a.OUT_EVENTS]},(_,j)=>{
    const i=j*a.EVENT_STRIDE
    return {kind:u[i],id:u[i+1],pos:f[i+4],gain:f[i+2]}
  })
  assert.equal(g.status[22],1)
  assert.ok(events.some(v=>v.kind===a.EVENT_HAPTIC && v.id===1))
  assert.ok(events.some(v=>v.kind===a.EVENT_SOUND && Number.isNaN(v.pos) && v.id===0))
  assert.ok(events.some(v=>v.kind===a.EVENT_SOUND && Number.isFinite(v.pos) && v.id===6))
  g.x.e.bxr_free(g.x.h)
})

test('saves reject malformed records and cannot overwrite a running game',async ()=>{
  const g=await full()
  const p=g.profile.slice()
  assert.equal(g.load({}),false)
  assert.equal(g.load(p.slice(2)),false)
  assert.equal(g.load([...p.slice(0,127),-2]),false)
  g.action(A.begin,0)
  g.read()
  assert.equal(g.load(p),false)
  g.x.e.bxr_free(g.x.h)
})

test('each weapon renders in the independent turntable without starting gameplay',async ()=>{
  const g=await GameBridge.create(wasm)
  for (let id=0;id<8;id++) {
    g.action(A.inspect,id)
    g.action(A.angle,92000+1000*id)
    flatInput(g.x.input,2.2,{},1,1/90,true)
    g.frame()
    assert.equal(g.status[0],S.viewer)
    assert.equal(g.status[8],id)
    assert.ok(g.x.out[a.OUT_INSTANCES]>25)
    assert.ok(g.x.out[a.OUT_INSTANCES]<150)
  }
  g.x.e.bxr_free(g.x.h)
})
