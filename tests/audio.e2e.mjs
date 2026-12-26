import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, shoot, eyes } from './browser.mjs'

async function mapSave(page,loaded) {
  await page.evaluate(()=>{
    const p=observed.profile.slice()
    p.fill(1,40,45)
    localStorage.setItem('veinshot.profile.v1',JSON.stringify([...p]))
  })
  await page.reload()
  await loaded()
}
async function mirrorRoom(page) {
  await page.getByRole('button',{name:/Rooms/}).click()
  await page.waitForFunction(()=>rack.buffers.filter(Boolean).length===audioClips.length)
  await page.locator('.room[data-id="4"]').click()
  await page.getByRole('heading',{name:'Second opinion'}).waitFor()
}
const volume=(page,label,value)=>page.getByLabel(label,{exact:true}).selectOption(String(value))
const soundMenu=async page=>{
  await page.getByRole('button',{name:'Settings'}).click()
  await page.getByRole('button',{name:'Sound & save'}).click()
}
const spoken=page=>page.evaluate(()=>soundTrace.filter(e=>['mirror','clean','clear','keeper'].includes(e.clip)).map(e=>e.clip))

test('a real mirror room plays the score, coaching, bank and clear once, and drops speech on restart',async t=>{
  const {page,loaded,clean}=await fixture(t,{listen:true})
  await mapSave(page,loaded)
  assert.equal(await page.evaluate(()=>rack.context),null,'silent until a gesture')
  await mirrorRoom(page)
  const decoded=await page.evaluate(()=>rack.buffers.map(b=>[b.duration,b.numberOfChannels]))
  assert.equal(decoded.length,35)
  assert.ok(decoded.every(([duration,channels])=>duration>0 && (channels===1 || channels===2)))
  assert.ok(Math.abs(decoded[24][0]-40)<.05)
  assert.equal(decoded[24][1],2)
  assert.ok(decoded.slice(25).every(([,channels])=>channels===1))
  assert.equal(await page.locator('#spotter').textContent(),'Bank it off the mirror.')
  await page.waitForFunction(()=>outputPeak()>.03 && rack.targets[3]>0 && !rack.targets[1])
  await shoot(page,[2.12,2.12,8.8])
  await page.waitForFunction(()=>observed.status[23]>2.4)
  await shoot(page,[-2.74,2.28,6.5])
  assert.equal(await page.locator('#spotter').textContent(),'Clean bank.')
  assert.deepEqual(await spoken(page),['mirror','clean'])
  const when=await page.evaluate(()=>observed.status[23])
  await page.waitForFunction(time=>observed.status[23]>time+2.4,when)
  await shoot(page,[0,3.45,8.5])
  await shoot(page,[-.4,1.16,7])
  await page.getByRole('heading',{name:'Room cleared'}).waitFor()
  assert.deepEqual(await spoken(page),['mirror','clean','clear'])
  await page.getByRole('button',{name:'Retry room'}).click()
  await page.waitForFunction(()=>observed.status[0]===1 && !rack.speaker && rack.targets[3]>0)
  assert.equal(await page.evaluate(()=>soundTrace.filter(v=>v.loop).length),4)
  assert.equal(await page.evaluate(()=>soundTrace.filter(v=>v.clip==='ricochetlow').length),1)
  assert.deepEqual(await spoken(page),['mirror','clean','clear'])
  clean()
})

test('muting effects and music isolates speech, focus loss discards it and silent captions survive',async t=>{
  const {page,loaded,progress,clean}=await fixture(t,{listen:true,mobile:true})
  await soundMenu(page)
  await volume(page,'Effects',0)
  await volume(page,'Music',0)
  await mapSave(page,loaded)
  await mirrorRoom(page)
  await page.waitForFunction(()=>rack.speaker && outputPeak()>.05)
  assert.ok(await page.evaluate(()=>rack.voiceLevel===1 && rack.fxLevel===0 && rack.targets.every(x=>x===0)))
  assert.deepEqual(await page.evaluate(()=>soundTrace.filter(v=>!v.loop).map(v=>v.clip)),['mirror'])
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
  await page.waitForFunction(()=>rack.context.state==='suspended' && !rack.speaker && !rack.waiting.size)
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await page.waitForFunction(()=>rack.context.state==='running' && observed.status[0]===2 && outputPeak()<.0001)
  await soundMenu(page)
  await volume(page,'Spotter',0)
  await volume(page,'Effects',8)
  await volume(page,'Music',4)
  await page.getByRole('button',{name:'Back',exact:true}).tap()
  await page.getByRole('button',{name:'Retry room'}).tap()
  await progress(2)
  await shoot(page,[2.12,2.12,8.8],true)
  await page.waitForFunction(()=>observed.status[23]>2.4)
  await shoot(page,[-2.74,2.28,6.5],true)
  await page.getByText('Clean bank.',{exact:true}).waitFor()
  assert.deepEqual(await spoken(page),['mirror'])
  assert.ok(await page.evaluate(()=>!rack.voiceLevel && rack.fxLevel===.8 && rack.targets[3]>0 && soundTrace.some(v=>v.clip==='crush')))
  await page.locator('#sound').tap()
  await page.waitForFunction(()=>!rack.audible && outputPeak()<.0001)
  await page.locator('#sound').tap()
  await page.waitForFunction(()=>rack.audible && outputPeak()>.001)
  assert.equal(await page.evaluate(()=>soundTrace.filter(v=>v.loop).length),4)
  clean()
})

test('an unavailable audio device leaves touch play and written cues intact',async t=>{
  const {page,clean,loaded}=await fixture(t,{path:'play/?go=campaign',mobile:true})
  await page.addInitScript(()=>{window.AudioContext=undefined;window.OfflineAudioContext=undefined})
  await page.reload()
  await loaded()
  for (const target of eyes) await shoot(page,target,true)
  await page.getByRole('heading',{name:'Room cleared'}).waitFor()
  assert.equal(await page.evaluate(()=>observed.status[73]),39)
  clean()
})

test('the browser mixer caps simultaneous blasts, keeps one spotter and leaves headroom',async t=>{
  const {page,clean}=await fixture(t,{listen:true})
  await page.getByRole('button',{name:/Start campaign/}).click()
  await page.waitForFunction(()=>rack.buffers.filter(Boolean).length===audioClips.length)
  const mix=await page.evaluate(async()=>{
    // Render through the production graph without sending the stress case to speakers.
    const {AudioRack}=await import('../lib/audio.js')
    const offline=new OfflineAudioContext(2,48000,48000)
    const testRack=new AudioRack()
    testRack.buffers=rack.buffers.slice()
    const live=window.AudioContext
    try {
      window.AudioContext=function(){return offline}
      testRack.unlock()
    } finally { window.AudioContext=live }
    const profile=observed.profile.slice()
    profile[28]=10
    testRack.tick({x:observed.x,status:observed.status,profile})
    for(let i=0;i<30;i++) testRack.play(7,1)
    testRack.play(34,1)
    testRack.play(33,1)
    const count=testRack.voices.size
    const lines=[...testRack.voices].filter(src=>testRack.buffers.indexOf(src.buffer)>=31)
    const rendered=await offline.startRendering()
    const peak=rendered.getChannelData(0).reduce((p,x)=>Math.max(p,Math.abs(x)),0)
    return {count,peak,spoken:lines.map(src=>testRack.buffers.indexOf(src.buffer))}
  })
  assert.equal(mix.count,18)
  assert.deepEqual(mix.spoken,[34])
  assert.ok(mix.peak>.6 && mix.peak<.96)
  clean()
})
