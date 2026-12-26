// Deterministic binary replay. Every native action and input also runs through
// the compiled WebAssembly module. Only floating point round-off is tolerated.
import { readFileSync, mkdirSync, existsSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { blood, root } from '../scripts/build.mjs'
import { generate, pcm } from './generate.mjs'
import { GameBridge, Action as A, flatInput, STATUS } from '../dist/lib/bridge.js'
import { emulatedFrame } from '../scripts/bench.mjs'

export const out=join(root,'.work/native')
const work=path=>join(out,path)
export async function compile() {
  if (!process.env.REUSE_NATIVE) {
    await generate(out)
    blood('build','game','--emit','cdylib','--release','-o',work('libveinshot.so'))
  }
  mkdirSync(work('assets'),{recursive:true})
  for (const [name,source] of [['art','assets/art'],['font','vendor/blood-xr/assets/font']]) {
    if (!existsSync(work('assets/'+name))) symlinkSync(join(root,source),work('assets/'+name))
  }
  await pcm(work('assets'))
  execFileSync(process.env.CC||'cc',['-Wall','-Wextra','-Werror','-std=gnu11','-O3','-I'+out,
    'native/check.c','native/audio.c','native/engine.c','native/renderer.c','-Wl,-rpath,$ORIGIN','-L'+out,
    '-lveinshot','-lEGL','-lGLESv2','-lwebp','-lpng','-lm','-o',work('check')],{stdio:'inherit',cwd:root})
}

const buf=typed=>Buffer.from(typed.buffer.slice(typed.byteOffset,typed.byteOffset+typed.byteLength))
export class Trace {
  constructor(game) {
    this.game=game
    this.steps=[]
    this.records=[]
    this.input=game.x.input
  }
  static async open() {
    const trace=new Trace(await GameBridge.create(readFileSync(work('reference.wasm'))))
    trace.command(A.today,20600)
    return trace
  }
  packet(action,value) {
    this.steps.push(buf(Uint32Array.of(action,value)))
  }
  command(action,value=0) {
    this.packet(action,value)
    this.game.action(action,value)
    this.input=this.game.x.input
  }
  load(configure) {
    const p=this.game.profile.slice()
    p.fill(3,40,76)
    p.fill(1,76,112)
    p[2]=500
    configure?.(p)
    this.packet(0xffffffff,0)
    this.steps.push(buf(p))
    assert.equal(this.game.load(p),true)
    this.input=this.game.x.input
  }
  frame(id=0) {
    this.packet(0,id)
    this.steps.push(buf(this.input))
    this.game.frame()
    this.input=this.game.x.input
    this.records.push(this.game.status.slice())
  }
  run(width,height,rawOutput) {
    const args=[String(width),String(height)]
    if (rawOutput) args.push(rawOutput)
    execFileSync(work('check'),args,{cwd:out,env:{...process.env,EGL_PLATFORM:'surfaceless'},
      input:Buffer.concat(this.steps),stdio:['pipe','inherit','inherit']})
    const bytes=readFileSync(work('status.bin'))
    const rows=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4)
    assert.equal(rows.length,this.records.length*STATUS)
    for (let k=0;k<this.records.length;k++) for (let j=0;j<STATUS;j++) {
      const value=rows[k*STATUS+j], want=this.records[k][j]
      if (Math.abs(value-want)<0.0002) continue
      assert.fail('Frame '+k+' field '+j+' expected '+want+' got '+value)
    }
    this.game.x.e.bxr_free(this.game.x.h)
    console.log(this.records.length+' complete HUD snapshots agreed between WebAssembly and native Blood.')
  }
}

async function test() {
  await compile()
  const t=await Trace.open()
  t.load()
  for (let k=0;k<20;k++) {
    emulatedFrame(t.input,k,true)
    t.frame(k===19?1:0)
  }
  for (let id=0;id<36;id++) {
    t.command(A.home)
    t.command(A.begin,id)
    const vr=id%6===3
    for (let k=0;k<55;k++) {
      if (vr) emulatedFrame(t.input,k+55*(id+1),true)
      else flatInput(t.input,16/9,{u:id===0?.294:.52,v:id===0?.554:.5,down:k===24},(k+55*(id+1))/90,1/90)
      t.frame(k===29 && [0,3,5,14,17,25,35].includes(id)?id+10:0)
      if (id===0 && k===29) assert.equal(t.game.status[9],120)
    }
  }
  t.run(1280,720)
  const image=id=>readFileSync(work('0001-'+id+'.png'))
  assert.ok(!image(0).equals(image(1)),'Stereo eyes should differ')
  writeFileSync(work('tested'),String(Date.now()))
}
if (process.argv[1]===fileURLToPath(import.meta.url)) await test()
