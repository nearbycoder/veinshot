// The host speaks the ABI in the vendored Blood sources. Specialize exactly
// the same set of shaders as WebGL, using the game's material table as input.
import {join} from 'node:path'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {root,blood} from '../scripts/build.mjs'
import {Experience} from '../vendor/blood-xr/host/core.js'
import * as a from '../vendor/blood-xr/host/abi.js'
import {programSource,normalizeKey,shadeKey,SHADE_SKY,KEY_TEXTURE,KEY_FOG,KEY_TWO_SIDED,
        KEY_DISSOLVE,KEY_BLEND,KEY_ROUND,KEY_TUBE,KEY_MULTIVIEW} from '../vendor/blood-xr/host/gl/shaders.js'

const preamble='/* Generated from the Blood XR ABI and Veinshot material table. */\n#pragma once\n'
const cstr = s=>s.split('\n').map(line=>JSON.stringify(line+'\n')).join('\n')

function specialize(m) {
  const shade=m[a.MAT_SHADE],flags=m[a.MAT_FLAGS],tex=m[a.MAT_TEXTURE]
  if (![a.SHADE_LIT,a.SHADE_TEXT,a.SHADE_GLOW,a.SHADE_UNLIT,a.SHADE_GRID].includes(shade))
    throw Error('Unsupported native surface '+shade)
  const additive=flags&a.MATF_ADDITIVE
  const translucent=additive || flags&a.MATF_BLEND || shade===a.SHADE_TEXT || shade===a.SHADE_GRID
  return normalizeKey(shadeKey(shade) | KEY_FOG | (tex ? KEY_TEXTURE:0) |
    (flags&a.MATF_TWO_SIDED ? KEY_TWO_SIDED:0) | (additive ? KEY_DISSOLVE:0) | (translucent ? KEY_BLEND:0) |
    (flags&a.MATF_ROUND ? KEY_ROUND:0) | (flags&a.MATF_TUBE ? KEY_TUBE:0))
}

export async function generate(out) {
  mkdirSync(out,{recursive:true})
  const constants=readFileSync(join(root,'vendor/blood-xr/engine/abi/abi.blood'),'utf8')
  const entries=[...constants.matchAll(/^pub const (\w+): (u32|u64|f32) = (-?[\d.]+)$/gm)]
  for (const [,name,,value] of entries)
    if (name in a && a[name]!==Number(value)) throw Error('Host ABI mismatch on '+name)
  writeFileSync(join(out,'abi.h'),preamble+entries.map(([,name,type,v])=>'#define BXR_'+name+' '+v+(type==='f32'?'f':v[0]==='-'?'':'u')+'\n').join(''))
  const wasm=join(out,'reference.wasm')
  blood('build','game','--emit','cdylib','--target','wasm32-unknown-unknown','--release','-o',wasm)
  const x=await Experience.load(readFileSync(wasm))
  x.input[a.IN_MODE]=a.MODE_VR
  x.input[a.IN_HEAD+6]=1
  x.input[a.IN_HEAD+1]=1.55
  x.input[a.IN_VIEW_COUNT]=2
  x.frame()
  x.e.bxr_copy_materials(x.h,x.at.materials,x.size.materials)
  x.refresh()
  const programs=[SHADE_SKY]
  const table=[]
  for (let i=0;i<x.out[a.OUT_MATERIAL_COUNT];i++) {
    const mat=x.materials.subarray(i*a.MATERIAL_STRIDE,(i+1)*a.MATERIAL_STRIDE)
    const key=specialize(mat)
    if (!programs.includes(key)) programs.push(key)
    table.push(programs.indexOf(key))
  }
  x.e.bxr_free(x.h)
  // OpenXR swapchains are linear or apply the sRGB transfer function on write.
  // Retain Blood's exposure and filmic compression, let the GPU encode once.
  const compile=k=>{
    const {vertex,fragment}=programSource(k)
    const linear=fragment.replace(/return mix\(1\.055 .*?;/,'return c;')
    if (linear===fragment) throw Error('Color transfer contract changed')
    return [vertex,linear].map(cstr).join(',\n')
  }
  const source=preamble+
    '#define SHADER_COUNT '+programs.length+'\n'+
    'static const unsigned char surface_shader[] = {'+table.join(',')+'};\n'+
    'static const char *const sources[SHADER_COUNT][4] = {\n'+programs.map(k=>'{'+compile(k)+',\n'+compile(k|KEY_MULTIVIEW)+'}').join(',\n')+'};\n'
  writeFileSync(join(out,'shaders.h'),source)
}

// The included recordings are the source of truth on both platforms. PCM
// allows the Android audio path to run directly from read-only asset pages.
export async function pcm(out) {
  const {execFileSync}=await import('node:child_process')
  const {existsSync,statSync}=await import('node:fs')
  const files=readFileSync(join(root,'web/lib/audio.js'),'utf8').match(/export const clips = \[(.+)\]/)[1]
    .split(',').map(name=>name.slice(1,-1))
  if (files.length!==35 || !files.every(name=>/^[a-z]+$/.test(name))) throw Error('Check audio table')
  mkdirSync(join(out,'pcm'),{recursive:true})
  for (const [n,name] of files.entries()) {
    const src=join(root,'assets/audio',name+'.mp3'), dest=join(out,'pcm',n+'.pcm')
    if (existsSync(dest) && statSync(dest).mtimeMs>statSync(src).mtimeMs && statSync(dest).size>1000) continue
    execFileSync('ffmpeg',['-loglevel','error','-y','-i',src,'-ar','24000','-ac','2','-f','s16le',dest])
  }
}
