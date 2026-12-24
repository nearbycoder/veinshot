// Optional native GLES throughput check. Two full draws and two GPU fences
// per frame. Includes driver and submission, excludes simulation and readback.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Trace, compile, out } from './check.mjs'
import { Action as A, State as S } from '../dist/lib/bridge.js'
import { emulatedFrame } from '../scripts/bench.mjs'
import * as a from '../dist/xr/host/abi.js'

const pixels=Number(process.env.EYE_SIZE||1440)
const frames=Number(process.env.EYE_FRAMES||36)
assert.ok(Number.isInteger(pixels)&&pixels>=100&&pixels<=4096)
assert.ok(Number.isInteger(frames)&&frames>=8&&frames<=180)
const warm=8
await compile()
const t=await Trace.open()
t.load()
let now=0, sampleCount=0
for(let room=0;room<36;room++) {
  t.command(A.home)
  t.command(A.begin,room)
  // Put Keepers near their first attack before timing. Do not pad the
  // samples with title screens, transitions or already won encounters.
  const skip=room%6===5?195:0
  for(let i=0;i<skip+warm+frames;i++) {
    emulatedFrame(t.input,now++)
    const trigger=a.IN_HANDS+a.HAND_STRIDE+a.HAND_TRIGGER
    if (i===3 || (i-skip)===warm+1) t.input[trigger]=1
    const draw=i>=skip
    const measure=i>=skip+warm
    t.frame(draw?(measure?room+1:99):0)
    assert.equal(t.game.status[0],S.play,'Room '+(room+1)+' left play during profiling')
    if (measure) sampleCount++
  }
}
t.run(pixels,pixels,'--benchmark')
const rows=readFileSync(join(out,'pairs.csv'),'utf8').trim().split('\n')
const samples=rows.map(r=>r.split(',').map(Number)).filter(([id])=>id!==99)
assert.equal(samples.length,sampleCount)
assert.ok(samples.every(([id,ms])=>id>=1&&id<=36&&Number.isFinite(ms)&&ms>0))
const sorted=samples.map(row=>row[1]).sort((a,b)=>a-b)
const percentile=(data,p)=>data[Math.floor(p*(data.length-1))].toFixed(3)
let worst=0, heavy=0
for(let id=1;id<=36;id++){
  const data=samples.filter(([n])=>n===id).map(([,ms])=>ms).sort((a,b)=>a-b)
  assert.equal(data.length,frames)
  const median=Number(percentile(data,.5))
  if (median>worst) { worst=median; heavy=id }
}
console.log(sampleCount,'stereo frames at',pixels+'×'+pixels,'per eye')
console.log('GLES pair p50, p95, p99 (ms)', ...[.50,.95,.99].map(p=>percentile(sorted,p)))
console.log('Highest room median',worst,'ms in chamber',heavy)
console.log('Local renderer only. Measure the headset separately.')
