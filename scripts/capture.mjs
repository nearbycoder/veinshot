// Record frames through the production Blood and OpenGL ES pipeline. The
// saved profile only opens the gallery, it doesn't modify any room geometry.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root } from './build.mjs'
import { Trace, compile, out } from '../native/check.mjs'
import { flatInput, Action as A } from '../dist/lib/bridge.js'

const previews=join(root,'assets/previews')
export const roomCount=36
export const weaponCount=8
export const shotPath=n=>join(out,String(n).padStart(4,'0')+'-0.png')
export function convert(n,base,width,quality=85) {
  execFileSync('ffmpeg',['-y','-loglevel','error','-i',shotPath(n),'-vf','scale='+width+':-2:flags=lanczos',
    '-frames:v','1','-pix_fmt','yuv420p','-quality',String(quality),'-c:v','libwebp',join(previews,base+'.webp')])
}

async function guns() {
  const trace=await Trace.open()
  for (let id=0;id<weaponCount;id++) {
    trace.command(A.inspect,id)
    trace.command(A.angle,95400)
    trace.command(A.tilt,99700)
    flatInput(trace.input,920/430,{},0,1/90,true,{tanY:.302})
    trace.frame(100+id)
  }
  trace.run(1840,860)
  for (let id=0;id<weaponCount;id++) convert(100+id,'weapon-'+id,920,91)
}

async function rooms() {
  const trace=await Trace.open()
  trace.load()
  let index=0
  for (let id=0;id<roomCount;id++) {
    trace.command(A.home)
    trace.command(A.open,6)
    trace.command(A.equip,Math.floor(id/5))
    trace.command(A.back)
    trace.command(A.begin,id)
    for (let k=0;k<62;k++) {
      const point={u:.46+.14*Math.cos(id*4.7),v:.42+.17*Math.sin(id*3.72)}
      const camera={x:.29*Math.sin(id*3.89),y:1.52+.11*Math.cos(id*3.14),z:-.19,pitch:.101,tanY:.437}
      flatInput(trace.input,16/9,point,index++/60,1/60,false,camera)
      trace.frame(k===61?200+id:0)
    }
    if (trace.game.status[2]!==id || trace.game.status[0]!==1) throw Error('Capture failed in '+id)
  }
  trace.run(2560,1440)
  for (let id=0;id<roomCount;id++) convert(200+id,'room-'+id,1280,85)
}
export async function capture() {
  await compile()
  mkdirSync(previews,{recursive:true})
  if (!process.argv.includes('--worlds')) await guns()
  if (!process.argv.includes('--guns')) await rooms()
}
if (process.argv[1]===fileURLToPath(import.meta.url)) await capture()
