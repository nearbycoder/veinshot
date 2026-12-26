// One wide eye of a headset with a controller in each hand, for the trailer and
// the site's stills. Blood sees the same input a real session sends.
import {emulatedFrame} from './bench.mjs'
import * as abi from '../dist/xr/host/abi.js'

export const smooth=x=>Math.max(0,Math.min(1,x))**2*(3-2*Math.max(0,Math.min(1,x)))
// Keys are a frame number followed by the values to pass through. Positions are
// in metres from the seat and targets are absolute.
const between=(keys,k)=>{
  const j=Math.max(0,keys.findLastIndex(q=>q[0]<=k)), a=keys[j], b=keys[Math.min(j+1,keys.length-1)]
  const f=smooth((k-a[0])/Math.max(1,b[0]-a[0]))
  return a.slice(1).map((v,i)=>v+(b[i+1]-v)*f)
}
export function headset(input,scene,k,now,dt) {
  emulatedFrame(input,0,true)
  input[abi.IN_TIME]=now
  input[abi.IN_DT]=dt
  input[abi.IN_VIEW_COUNT]=1
  const [pitch]=between(scene.look,k), c=Math.cos(pitch), s=Math.sin(pitch), eye=abi.IN_VIEWS
  input[abi.IN_HEAD+3]=Math.sin(pitch/2)
  input[abi.IN_HEAD+6]=Math.cos(pitch/2)
  input.set([c,-s],eye+5)
  input.set([s,c],eye+9)
  input.set([0,-1.55*c,1.55*s],eye+12)
  input[eye+16]=1.52*9/16
  input[eye+21]=1.52
  controllers(input,scene,k)
}
export function controllers(input,scene,k) {
  const hold=(id,pose,trigger,squeeze)=>{
    const h=abi.IN_HANDS+id*abi.HAND_STRIDE, [x,y,z,tx,ty,depth]=pose
    input[h]=abi.HAND_CONTROLLER
    input[h+abi.HAND_TRACKED]=abi.TRACKED_GRIP|abi.TRACKED_AIM
    input[h+abi.HAND_TRIGGER]=trigger
    input[h+abi.HAND_SQUEEZE]=squeeze
    const d=[tx-x,ty-y,-depth-z], w=Math.hypot(...d)-d[2], n=Math.hypot(d[0],d[1],w)
    for (const o of [abi.HAND_AIM,abi.HAND_GRIP]) input.set([x,y,z,d[1]/n,-d[0]/n,0,w/n],h+o)
  }
  hold(0,between(scene.free,k),0,k>=scene.grab[0]&&k<scene.grab[1]?1:0)
  hold(1,between(scene.gunhand,k),scene.shots.some(q=>k>=q&&k<q+2)?1:0,0)
}
