// Original procedural noise for fire, smoke, blood, light shafts and liquid.
// One lossless tile feeds them all. Red is cloud, green is cells, blue is veins.
// Each channel is stored with the sRGB curve, because both hosts decode it.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { root } from './build.mjs'

const N=256
const hash=(x,y,s)=>{ let h=(x*374761393+y*668265263+s*2246822519)|0; h=Math.imul(h^h>>>13,1274126177); return ((h^h>>>16)>>>0)/4294967296 }
const fade=t=>t*t*t*(t*(t*6-15)+10)
const mod=(a,n)=>(a%n+n)%n
// Value noise that repeats every `period` cells.
function value(u,v,period,seed) {
  const x=u*period,y=v*period,i=Math.floor(x),j=Math.floor(y),f=fade(x-i),g=fade(y-j)
  const at=(a,b)=>hash(mod(a,period),mod(b,period),seed)
  return (at(i,j)*(1-f)+at(i+1,j)*f)*(1-g)+(at(i,j+1)*(1-f)+at(i+1,j+1)*f)*g
}
function cloud(u,v,seed,first=4,octaves=5) {
  let sum=0,all=0,gain=1
  for (let o=0;o<octaves;o++) { sum+=gain*value(u,v,first<<o,seed+o); all+=gain; gain*=0.55 }
  return sum/all
}
function cells(u,v,period,seed) {
  const x=u*period,y=v*period,i=Math.floor(x),j=Math.floor(y)
  let a=9,b=9
  for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
    const cx=mod(i+dx,period),cy=mod(j+dy,period)
    const d=Math.hypot(i+dx+hash(cx,cy,seed)-x,j+dy+hash(cx,cy,seed+1)-y)
    if (d<a) { b=a; a=d } else if (d<b) b=d
  }
  return [a,b]
}
const planes=[new Float32Array(N*N),new Float32Array(N*N),new Float32Array(N*N)]
for (let y=0;y<N;y++) for (let x=0;x<N;x++) {
  const u=x/N,v=y/N,k=y*N+x
  const wu=u+0.05*(cloud(u,v,31)-0.5),wv=v+0.05*(cloud(u,v,47)-0.5)
  planes[0][k]=cloud(u,v,3)
  planes[1][k]=1-cells(wu,wv,7,11)[0]
  const [a,b]=cells(u+0.09*(cloud(u,v,71)-0.5),v+0.09*(cloud(u,v,83)-0.5),6,23)
  planes[2][k]=Math.pow(1-Math.min(1,(b-a)*1.5),2.4)
}
const out=Buffer.alloc(N*N*3)
for (const [c,p] of planes.entries()) {
  const lo=p.reduce((a,b)=>Math.min(a,b)),hi=p.reduce((a,b)=>Math.max(a,b))
  for (let k=0;k<N*N;k++) {
    const l=(p[k]-lo)/(hi-lo)
    out[k*3+c]=Math.round(255*(l<=0.0031308?l*12.92:1.055*Math.pow(l,1/2.4)-0.055))
  }
}
execFileSync('magick',['-size',N+'x'+N,'-depth','8','rgb:-','-define','webp:lossless=true','-define','webp:method=6',join(root,'assets/art/smoke.webp')],{input:out})
console.log('Wrote assets/art/smoke.webp')
