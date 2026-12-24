import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { bin } from '../scripts/build.mjs'
import { clips } from '../dist/lib/audio.js'

const src=path=>readFileSync(join(bin,path),'utf8')
const root='https://example.invalid/games/veinshot/'
const available=path=>{
  const file=join(bin,path)
  assert.ok(existsSync(file) && statSync(file).isFile() && statSync(file).size>0,path)
}
test('all site assets and internal links resolve when the web build is hosted under a subpath',()=>{
  for(const page of ['index.html','play/index.html']) {
    const html=src(page)
    const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(([,id])=>id)
    assert.equal(new Set(ids).size,ids.length)
    for(const [,href] of html.matchAll(/(?:href|src|poster|srcset)="([^"]+)"/g)) {
      const addr=new URL(href,new URL(page,root))
      if (addr.origin!==new URL(root).origin) continue
      assert.ok(addr.href.startsWith(root),href)
      let path=addr.pathname.slice(new URL(root).pathname.length)
      if (!path || path.endsWith('/')) path+='index.html'
      available(path)
      if(addr.hash) assert.ok(src(path).includes('id="'+addr.hash.slice(1)+'"'),addr.href)
    }
    assert.ok(!html.includes('<script>'),'No inline script needed')
  }
  const manifest=JSON.parse(src('manifest.webmanifest'))
  assert.equal(manifest.start_url,'./play/')
  for (const icon of manifest.icons) available(icon.src)
  for (const clip of clips) available('assets/audio/'+clip+'.mp3')
  for (const format of ['mp4','webm','en.vtt']) available('assets/trailer.'+format)
})

test('every showcase item has a unique name and a corresponding game capture',()=>{
  const {weapons,rooms,districts}=JSON.parse(src('catalog.json'))
  for(const [items,len] of [[weapons,8],[rooms,36],[districts,6]]) {
    assert.equal(items.length,len)
    assert.equal(new Set(items.map(it=>it.name)).size,len)
  }
  for(const [i,level] of rooms.entries()) {
    available('assets/previews/room-'+i+'.webp')
    assert.ok(level.par>0 && level.hint)
  }
  for(const [i,gun] of weapons.entries()) {
    available('assets/previews/weapon-'+i+'.webp')
    assert.ok(gun.rounds>0 && gun.first && gun.second && gun.reload>0 && gun.delay>0)
  }
})

test('only public assets are shipped, offline play excludes the film and the module stays small',()=>{
  const worker=src('sw.js')
  const core=JSON.parse(/const core = (\[.*\])\.map/.exec(worker)[1])
  assert.equal(new Set(core).size,core.length)
  for(const path of core) {
    available(path)
    assert.doesNotMatch(path,/\.(mp4|webm|apk)$/)
  }
  const files=readdirSync(bin,{recursive:true,withFileTypes:true}).filter(dirent=>dirent.isFile())
  for (const file of files) {
    assert.doesNotMatch(file.name,/\.(test|e2e)\.mjs$|\.(keystore|pem|dat|wav|apk|so|p12|log)$/)
    if (file.name.endsWith('.js') && file.name!=='sw.js') {
      const relative=join(file.parentPath,file.name).slice(bin.length+1).replaceAll('\\','/')
      assert.ok(core.includes(relative),relative)
    }
  }
  for(const path of ['play/index.html','veinshot.wasm','xr/assets/font/atlas.png',...clips.map(id=>'assets/audio/'+id+'.mp3')])
    assert.ok(core.includes(path),path)
  assert.ok(gzipSync(readFileSync(join(bin,'veinshot.wasm'))).length<320*1024)
  const bytes=core.reduce((a,f)=>a+statSync(join(bin,f)).size,0)
  assert.ok(bytes<10*1024*1024,'Keep the complete offline experience under 10 MiB')
})
