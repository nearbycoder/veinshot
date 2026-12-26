import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, eyes, project } from './browser.mjs'

const site={path:'',instrument:false}
const instantly=page=>page.emulateMedia({reducedMotion:'reduce'})

test('the gallery uses real 3D weapons and all districts and previews are navigable',async t=>{
  const {page,clean,url}=await fixture(t,site)
  await instantly(page)
  await page.getByRole('link',{name:'Arsenal',exact:true}).click()
  await page.waitForSelector('#turntable.rendered')
  const canvas=page.locator('#model')
  const gun=page.locator('#weapon-name')
  const tiles=page.locator('#gun-picker button')
  assert.equal(await tiles.count(),8)
  const still=await canvas.screenshot()
  const box=await canvas.boundingBox()
  const middle=[box.x+box.width/2,box.y+box.height/2]
  await page.mouse.move(...middle)
  await page.mouse.down()
  await page.mouse.move(middle[0]+box.width*.19,middle[1]+30,{steps:5})
  await page.mouse.up()
  const turned=await canvas.screenshot()
  assert.ok(!turned.equals(still),'dragging the weapon must change its projection')
  await page.locator('#reset-view').click()
  await canvas.focus()
  await page.keyboard.press('ArrowLeft')
  assert.ok(!(await canvas.screenshot()).equals(turned))
  for(let i=1;i<=8;i++) {
    await page.locator('#next-gun').click()
    assert.equal(await gun.innerText(),await tiles.nth(i%8).innerText())
    assert.equal(await tiles.nth(i%8).getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('#traits p').count(),2)
  }
  await tiles.nth(3).click()
  assert.equal((await gun.textContent()).toLowerCase(),'hornet')
  await page.getByRole('link',{name:'Worlds',exact:true}).click()
  const district=page.locator('#districts button')
  assert.equal(await district.count(),6)
  for(let i=5;i>=0;i--) {
    await district.nth(i).click()
    assert.equal(await page.locator('#vista').getAttribute('src'),'assets/previews/room-'+(6*i)+'.webp')
  }
  await page.locator('#prev-room').click()
  assert.match(await page.locator('#seal').innerText(),/36 \/ 36/)
  await page.locator('#enlarge').click()
  const enlarged=page.locator('#lightbox img')
  const titles=new Set()
  for(let i=0;i<36;i++) {
    await page.keyboard.press('ArrowRight')
    await enlarged.evaluate(img=>img.decode())
    assert.equal(await enlarged.getAttribute('src'),url+'assets/previews/room-'+i+'.webp')
    titles.add(await page.locator('#caption').textContent())
  }
  assert.equal(titles.size,36)
  await page.keyboard.press('Escape')
  await page.locator('#lightbox').waitFor({state:'hidden'})
  await page.getByRole('link',{name:'How to play',exact:true}).click()
  await page.locator('#compatibility[data-ok=true]').waitFor()
  for (const id of ['headset','touch','keyboard']) {
    await page.locator('.device-tabs [data-device='+id+']').click()
    await page.locator('#'+id).waitFor()
  }
  assert.equal(await page.locator('#top .source').getAttribute('href'),'https://github.com/nearbycoder/veinshot')
  clean()
})

test('the trailer starts on request, plays captions and returns audio to the site',async t=>{
  const {page,clean}=await fixture(t,site)
  const sound=page.locator('#atmosphere')
  await page.waitForFunction(()=>document.querySelectorAll('#gun-picker button').length===8)
  assert.equal(await page.locator('video').getAttribute('src'),null)
  assert.equal(await sound.getAttribute('aria-pressed'),'false')
  await sound.click()
  assert.equal(await sound.getAttribute('aria-pressed'),'true')
  await page.locator('[data-watch]').first().click()
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.15)
  const result=await page.locator('video').evaluate(async video=>{
    video.textTracks[0].mode='showing'
    video.currentTime=24
    await new Promise(ok=>video.addEventListener('seeked',ok,{once:true}))
    return [video.duration,video.currentTime,video.videoWidth]
  })
  assert.ok(result[0]>40 && result[0]<41.5 && result[1]>=24 && result[2]>=1280)
  await page.waitForFunction(()=>document.querySelector('video').textTracks[0].cues?.length>3)
  await page.getByRole('button',{name:'Close trailer'}).click()
  await page.waitForFunction(()=>document.querySelector('video').paused)
  assert.equal(await sound.getAttribute('aria-pressed'),'true')
  await sound.click()
  assert.equal(await sound.getAttribute('aria-pressed'),'false')
  clean()
})

test('mobile navigation, touch input guide and Play now reach a playable game',async t=>{
  const {page,loaded,url,clean}=await fixture(t,{...site,mobile:true,scale:1})
  await instantly(page)
  for(const [width,height] of [[320,568],[360,740],[844,390],[768,1024],[390,844]]) {
    await page.setViewportSize({width,height})
    const metrics=await page.evaluate(()=>[innerWidth,document.documentElement.scrollWidth,document.getElementById('menu-toggle').getBoundingClientRect().right])
    assert.equal(metrics[0],width)
    assert.equal(metrics[1],width)
    assert.ok(metrics[2]<width)
  }
  await page.locator('#menu-toggle').tap()
  await page.getByRole('link',{name:'How to play',exact:true}).tap()
  await page.locator('#navigation').waitFor({state:'hidden'})
  await page.locator('#touch').waitFor()
  assert.equal(await page.locator('.device-tabs [data-device=touch]').getAttribute('aria-pressed'),'true')
  await page.locator('#top .btn').tap()
  await loaded()
  await page.getByRole('heading',{name:'The offering'}).waitFor()
  // No instrumentation here. Wait for the hit counter and ready indicator between taps.
  for(const [i,target] of eyes.entries()) {
    await page.touchscreen.tap(...project(...target,page.viewportSize()))
    if (i<2) await page.waitForFunction(n=>document.getElementById('count').textContent.startsWith(n)
      && document.getElementById('ammo').dataset.ready==='true',String(i+1))
  }
  await page.getByRole('heading',{name:'Room cleared'}).waitFor()
  const offers=await page.locator('.gifts b').allTextContents()
  const score=await page.locator('.result-stats b').last().textContent()
  await page.goto(url+'play/?go=campaign')
  await loaded()
  await page.getByRole('heading',{name:'Room cleared'}).waitFor()
  assert.deepEqual(await page.locator('.gifts b').allTextContents(),offers)
  assert.equal(await page.locator('.result-stats b').last().textContent(),score)
  await page.waitForFunction(()=>!document.getElementById('menus').inert)
  await page.locator('.gifts button').first().tap()
  await page.getByRole('heading',{name:'Under glass'}).waitFor()
  await page.locator('#pause').tap()
  await page.getByRole('button',{name:'Armory',exact:true}).tap()
  await page.getByRole('button',{name:/Upgrade.*5 ichor/i}).tap()
  await page.getByRole('button',{name:/Upgrade.*9 ichor/i}).waitFor()
  await page.goto(url+'play/?go=campaign')
  await loaded()
  await page.getByRole('heading',{name:'Under glass'}).waitFor()
  assert.equal(await page.locator('#score').textContent(),score)
  await page.locator('#pause').tap()
  await page.getByRole('button',{name:/1 run gift/}).tap()
  assert.ok((await page.locator('.carried .active b').textContent()).startsWith(offers[0]))
  await page.getByRole('button',{name:'Back to pause'}).tap()
  await page.getByRole('button',{name:'Armory',exact:true}).tap()
  assert.ok(await page.getByRole('button',{name:/Upgrade.*9 ichor/i}).isDisabled())
  clean()
})

test('a cold install caches the full game, handles audio byte ranges and survives an offline reload',async t=>{
  const {page,loaded,url,errors}=await fixture(t,{path:'play/?offline&go=campaign',instrument:false,listen:true})
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  const cacheKeys=await page.evaluate(async()=>await caches.keys())
  assert.ok(cacheKeys.some(key=>key.startsWith('veinshot-'+new URL('../',page.url()).href)))
  await page.context().setOffline(true)
  await page.goto(url+'play/?go=daily')
  await loaded()
  await page.locator('#hud').waitFor()
  const check=await page.evaluate(async()=>{
    const req=await fetch('../assets/audio/dusk.mp3',{headers:{Range:'bytes=144-162'}})
    const bad=await fetch('../assets/audio/dusk.mp3',{headers:{Range:'bytes=99999999-'}})
    return [req.status,(await req.arrayBuffer()).byteLength,bad.status]
  })
  assert.deepEqual(check,[206,19,416])
  const offline=await page.evaluate(async()=>{
    const {clips,clipURL}=await import('../lib/audio.js')
    const decoder=new OfflineAudioContext(2,1,24000)
    const lengths=[]
    for (let id=24;id<clips.length;id++) {
      const res=await fetch(clipURL(id))
      lengths.push((await decoder.decodeAudioData(await res.arrayBuffer())).duration)
    }
    return lengths
  })
  assert.equal(offline.length,11)
  assert.ok(offline.every(seconds=>seconds>.2))
  assert.ok(Math.abs(offline[0]-40)<.05)
  // The invalid byte range is the only expected HTTP error.
  assert.ok(errors.some(line=>line==='416 '+url+'assets/audio/dusk.mp3'))
  await page.locator('#pause').click()
  await page.waitForFunction(()=>soundTrace.filter(v=>v.loop).length===4 && outputPeak()>.001)
  await page.getByRole('button',{name:'Main menu'}).click()
  await page.getByRole('button',{name:/Start campaign/}).waitFor()
  assert.deepEqual(errors.filter(line=>line!=='416 '+url+'assets/audio/dusk.mp3' && !line.includes('status of 416')),[])
})
