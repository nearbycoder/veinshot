// Optional asset import step. The encoded clips in assets/audio are the game
// sources. A release build does not require the original Sound session.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './build.mjs'

const takes = [
  ['vesper', 'iron', 0, 1.14, 6],
  ['choir', 'iron', 1.989, 1.89, 4],
  ['needle', 'iron', 3.971, 0.49, 9],
  ['volta', 'iron', 5.977, 0.7, 4],
  ['cylinder', 'iron', 7.98, 1.36, 6, 1.4],
  ['bank', 'ricochet', 0, 1.14, 0],
  ['glass', 'glass', 0, 1.4, 0],
  ['rupture', 'rupture', 0, 2.2, -1],
  ['switch', 'iron', 16.004, 0.51, 13],
  ['break', 'impact', 0, 0.76, 3],
  ['bell', 'bell', 0, 3.4, 8],
  ['bolt', 'bolt', 0.05, 1.5, 8],
  ['forge', 'forge', 0, 30, 12],
  ['dusk', 'dusk', 0, 75, 4],
  ['lament', 'lament', 0, 64, -1],
]
const out = join(root,'assets/audio')
mkdirSync(out,{recursive:true})
for (const [i, [name,src,start,seconds,db,speed = 1]] of takes.entries()) {
  const loop = i >= 12
  const ease = loop ? 0.48 : Math.min(0.08, seconds * 0.16)
  const fx = ['volume='+db+'dB','afade=t=out:st='+(seconds-ease)+':d='+ease]
  if (loop) fx.push('afade=t=in:d=0.35')
  if (speed !== 1) fx.push('atempo='+speed)
  execFileSync('ffmpeg', ['-loglevel','error','-y','-ss',String(start),'-t',String(seconds),'-i',
    join(process.argv[2] || join(root,'.work/audio'),src+'.wav'),'-af',fx.join(','),'-ac',loop?'2':'1',
    '-ar',loop?'44100':'32000','-codec:a','libmp3lame','-b:a',loop?'128k':'96k','-map_metadata','-1',
    join(out,name+'.mp3')],{stdio:'inherit'})
}
