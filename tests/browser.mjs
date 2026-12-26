import { chromium } from 'playwright-core'
import { readFileSync, mkdirSync } from 'node:fs'
import { serve } from '../scripts/serve.mjs'
import { join } from 'node:path'
import { root } from '../scripts/build.mjs'
import assert from 'node:assert/strict'

export const report = join(root,'reports')
mkdirSync(report,{recursive:true})

export async function launch() {
  return chromium.launch({headless:true, args:['--use-angle=swiftshader','--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required']})
}

export async function fixture(t,{path='play/', mobile=false, viewport, scale=0.4, headset=false, listen=false, instrument=true}={}) {
  const {server,url}=process.env.LIVE_URL ? {url:new URL('./',process.env.LIVE_URL).href} : await serve()
  if (server) t.after(()=>server.close())
  const browser=await launch()
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:viewport||(mobile?{width:390,height:844}:{width:1280,height:800}),
    // A production service worker can satisfy a reload from its unmodified
    // cache, bypassing the test-only frame observer below. The uninstrumented
    // site and offline tests keep the real worker for the entire session.
    serviceWorkers:instrument?'block':'allow',
    deviceScaleFactor:scale,hasTouch:mobile,isMobile:mobile})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.stack||String(e)))
  page.on('console',msg=>{
    if (msg.type()==='error' && !msg.location().url.endsWith('/favicon.ico')) errors.push(msg.text())
    if (process.env.VERBOSE_TESTS && msg.type()!=='debug') console.log(msg.type(),msg.text().slice(0,220))
  })
  page.on('response',res=>{ if (res.status()>=400) errors.push(res.status()+' '+res.url()) })
  page.setDefaultTimeout(process.env.LIVE_URL?45000:25000)
  if (listen) {
    await page.addInitScript(()=>{
      window.soundTrace=[]
      const connect=AudioNode.prototype.connect
      AudioNode.prototype.connect=function(to,...args){
        if (to===this.context.destination) {
          const meter=this.context.createAnalyser()
          meter.fftSize=8192
          const samples=new Float32Array(meter.fftSize)
          connect.call(this,meter)
          window.outputPeak=()=>{
            meter.getFloatTimeDomainData(samples)
            return samples.reduce((peak,sample)=>Math.max(peak,Math.abs(sample)),0)
          }
        }
        return connect.call(this,to,...args)
      }
      const play=AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start=function(...args){
        const clip=window.audioClips?.[window.rack.buffers.indexOf(this.buffer)]
        const event={clip,loop:this.loop,duration:this.buffer.duration,channels:this.buffer.numberOfChannels}
        soundTrace.push(event)
        this.addEventListener('ended',()=>event.ended=true,{once:true})
        return play.call(this,...args)
      }
    })
    if (instrument) await page.route('**/lib/audio.js',async route=>{
      const response=await route.fetch()
      const body=await response.text()+`
        const warm=AudioRack.prototype.warm
        AudioRack.prototype.warm=function(){
          window.rack=this
          window.audioClips=clips
          return warm.call(this)
        }`
      await route.fulfill({response,body})
    })
  }
  if (headset) {
    const iwer=readFileSync(join(root,'node_modules/iwer/build/iwer.min.js'),'utf8')
    await page.addInitScript({content:iwer+`;
      window.device = new IWER.XRDevice(IWER.metaQuest3)
      device.installRuntime({forceInstall:true})
      device.position.set(0,1.25,0)
      const request = navigator.xr.requestSession.bind(navigator.xr)
      navigator.xr.requestSession=async (mode, opts)=>{
        window.initFeatures = opts.optionalFeatures
        const session = await request(mode,opts)
        window.testSession=session
        return session
      }`})
  }
  if (instrument) {
    // The instrument only lives inside this test's response, never on the site.
    await page.route('**/lib/bridge.js',async route=>{
      const response=await route.fetch()
      const body=await response.text()+`
        const step = GameBridge.prototype.frame
        GameBridge.prototype.frame = function(){
          const changed = step.call(this)
          window.observed = this
          window.frameCounter = (window.frameCounter || 0) + 1
          return changed
        }`
      await route.fulfill({response,body})
    })
  }
  const shot = async name=>{ if (process.env.CAPTURE) await page.screenshot({path:join(report,name+'.png')}) }
  const loaded = async ()=>{
    await page.waitForFunction(()=>document.body.dataset.mode!=='loading')
    await page.evaluate(()=>document.fonts.ready)
  }
  try {
    await page.goto(url+path)
    await loaded()
  } catch(e) {
    throw new Error([e.message,...errors].join('\n'))
  }
  const clean=()=>assert.deepEqual(errors,[])
  const progress=async n=>{
    const goal=await page.evaluate(n=>(window.frameCounter||0)+n,n)
    await page.waitForFunction(goal=>window.frameCounter>=goal,goal)
  }
  return {browser,page,url,shot,loaded,clean,progress,errors}
}

// Coordinates of a room point projected through the default seated camera.
export function project(x,y,depth,{width,height}) {
  const tanY=Math.max(.45,.648*height/width), c=Math.cos(.099), s=Math.sin(.099)
  const focal=height/(2*tanY)
  const z=depth*c+(y-1.55)*s
  return [width/2+x*focal/z,height/2-((y-1.55)*c-depth*s)*focal/z]
}
export const eyes=[[-2.15,1.88,6.5],[0,3.13,7.3],[2.15,1.88,6.5]]
export async function shoot(page,target,touch=false) {
  await page.waitForFunction(()=>window.observed.status[60]===0&&window.observed.status[16]===0)
  const shots=await page.evaluate(()=>window.observed.status[22])
  const pos=project(...target,page.viewportSize())
  if (touch) await page.touchscreen.tap(...pos)
  else await page.mouse.click(...pos)
  await page.waitForFunction(n=>window.observed.status[22]>n,shots)
}
